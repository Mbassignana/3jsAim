/**
 * Pure Node.js RFC 6455 WebSocket LAN & 24/7 Dedicated Multiplayer Server for 3jsAim: Tactical Strike
 * Zero external dependencies! Provides authoritative LAN Lobby state, 24/7 headless 5v5 Dedicated
 * Match Engine with 3-map rotation & NPC auto-backfill, single-port static `dist/` serving,
 * constant-time WAN token security, UDP LAN discovery responder, in-game typed chat, and slash voting.
 */

import { Buffer } from 'buffer';
import crypto from 'crypto';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

import { DedicatedMatchEngine, DEFAULT_MAP_ROTATION } from './dedicated-engine.js';
import {
  createDiscoveryResponder,
  DISCOVERY_MULTICAST,
  DISCOVERY_PORT,
  discoverLanServers,
  getLocalHostname,
  normalizeDiscoveredServer,
  selectPreferredServerEntry,
} from './lan-discovery.js';
import {
  MAP_LABELS,
  MODE_LABELS,
  parseSlashCommand,
  sanitizeCallsign,
  SLASH_HELP_TEXT,
  VoteManager,
} from './vote-manager.js';
import {
  buildPublicInviteUrl,
  createStaticAssetHandler,
  isPrivateLanAddress,
  RateLimiter,
  verifyAccessToken,
} from './wan-security.js';

const DEFAULT_PORT = 8085;
const DEFAULT_CLIENT_PORT = 3000;
const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const SERVICE_NAME = '3jsAim Tactical Strike LAN Server';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Server-Token',
};

const VALID_MODES = new Set(['competitive', 'deathmatch', 'armsRace']);
const VALID_MAPS = new Set(['de_dustline', 'de_temple', 'de_mirage', 'fy_aimyard']);
const VALID_BOT_MODES = new Set(['pvp_only', 'fill_teams', 'custom_bots']);
const VALID_DIFFICULTIES = new Set(['recruit', 'regular', 'veteran', 'elite']);
const VALID_MR_FORMATS = new Set([3, 6, 12]);
const VALID_DM_TARGETS = new Set([15, 25, 50]);
const VALID_START_MONEY = new Set([800, 3500, 16000]);
const VALID_FREEZE_DURATIONS = new Set([3, 6, 10]);
const VALID_ROUND_TIMES = new Set([60, 90, 115]);
const VALID_TEAMS = new Set(['CT', 'T', 'SPEC']);

export const DEFAULT_LOBBY_SETTINGS = Object.freeze({
  lobbyName: 'Tactical Strike LAN Lobby',
  mode: 'competitive',
  mapId: 'de_dustline',
  botMode: 'pvp_only',
  teamSize: 5,
  botsPerTeam: 2,
  difficulty: 'regular',
  mrFormat: 6,
  dmTargetKills: 25,
  startMoney: 800,
  freezeDuration: 6,
  roundTime: 115,
  friendlyFire: false,
  allowMidMatchJoin: true,
});

function parseStrictNumber(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function sanitizeLobbyName(value, fallback) {
  if (typeof value !== 'string') {
    return fallback;
  }
  const cleaned = value
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 32)
    .trim();
  return cleaned || fallback;
}

function sanitizePlayerName(value, fallback) {
  const cleaned = sanitizeCallsign(value, 16);
  return cleaned || fallback;
}

/**
 * Strictly validates and merges a partial settings update against the current lobby settings.
 */
export function sanitizeLobbySettings(partial = {}, current = DEFAULT_LOBBY_SETTINGS) {
  const baseSource = current && typeof current === 'object' ? current : DEFAULT_LOBBY_SETTINGS;
  const base = {
    lobbyName: sanitizeLobbyName(baseSource.lobbyName, DEFAULT_LOBBY_SETTINGS.lobbyName),
    mode: VALID_MODES.has(baseSource.mode) ? baseSource.mode : DEFAULT_LOBBY_SETTINGS.mode,
    mapId: VALID_MAPS.has(baseSource.mapId) ? baseSource.mapId : DEFAULT_LOBBY_SETTINGS.mapId,
    botMode: VALID_BOT_MODES.has(baseSource.botMode)
      ? baseSource.botMode
      : DEFAULT_LOBBY_SETTINGS.botMode,
    teamSize: (() => {
      const n = parseStrictNumber(baseSource.teamSize);
      return n !== null ? Math.max(1, Math.min(5, Math.round(n))) : DEFAULT_LOBBY_SETTINGS.teamSize;
    })(),
    botsPerTeam: (() => {
      const n = parseStrictNumber(baseSource.botsPerTeam);
      return n !== null
        ? Math.max(0, Math.min(5, Math.round(n)))
        : DEFAULT_LOBBY_SETTINGS.botsPerTeam;
    })(),
    difficulty: VALID_DIFFICULTIES.has(baseSource.difficulty)
      ? baseSource.difficulty
      : DEFAULT_LOBBY_SETTINGS.difficulty,
    mrFormat: (() => {
      const n = parseStrictNumber(baseSource.mrFormat);
      return n !== null && VALID_MR_FORMATS.has(n) ? n : DEFAULT_LOBBY_SETTINGS.mrFormat;
    })(),
    dmTargetKills: (() => {
      const n = parseStrictNumber(baseSource.dmTargetKills);
      return n !== null && VALID_DM_TARGETS.has(n) ? n : DEFAULT_LOBBY_SETTINGS.dmTargetKills;
    })(),
    startMoney: (() => {
      const n = parseStrictNumber(baseSource.startMoney);
      return n !== null && VALID_START_MONEY.has(n) ? n : DEFAULT_LOBBY_SETTINGS.startMoney;
    })(),
    freezeDuration: (() => {
      const n = parseStrictNumber(baseSource.freezeDuration);
      return n !== null && VALID_FREEZE_DURATIONS.has(n)
        ? n
        : DEFAULT_LOBBY_SETTINGS.freezeDuration;
    })(),
    roundTime: (() => {
      const n = parseStrictNumber(baseSource.roundTime);
      return n !== null && VALID_ROUND_TIMES.has(n) ? n : DEFAULT_LOBBY_SETTINGS.roundTime;
    })(),
    friendlyFire:
      typeof baseSource.friendlyFire === 'boolean'
        ? baseSource.friendlyFire
        : DEFAULT_LOBBY_SETTINGS.friendlyFire,
    allowMidMatchJoin:
      typeof baseSource.allowMidMatchJoin === 'boolean'
        ? baseSource.allowMidMatchJoin
        : DEFAULT_LOBBY_SETTINGS.allowMidMatchJoin,
  };

  if (!partial || typeof partial !== 'object') {
    return base;
  }

  const next = { ...base };

  if (Object.prototype.hasOwnProperty.call(partial, 'lobbyName')) {
    next.lobbyName = sanitizeLobbyName(partial.lobbyName, base.lobbyName);
  }
  if (VALID_MODES.has(partial.mode)) {
    next.mode = partial.mode;
  }
  if (VALID_MAPS.has(partial.mapId)) {
    next.mapId = partial.mapId;
  }
  if (VALID_BOT_MODES.has(partial.botMode)) {
    next.botMode = partial.botMode;
  }
  if (Object.prototype.hasOwnProperty.call(partial, 'teamSize')) {
    const n = parseStrictNumber(partial.teamSize);
    if (n !== null) {
      next.teamSize = Math.max(1, Math.min(5, Math.round(n)));
    }
  }
  if (Object.prototype.hasOwnProperty.call(partial, 'botsPerTeam')) {
    const n = parseStrictNumber(partial.botsPerTeam);
    if (n !== null) {
      next.botsPerTeam = Math.max(0, Math.min(5, Math.round(n)));
    }
  }
  if (VALID_DIFFICULTIES.has(partial.difficulty)) {
    next.difficulty = partial.difficulty;
  }
  if (Object.prototype.hasOwnProperty.call(partial, 'mrFormat')) {
    const n = parseStrictNumber(partial.mrFormat);
    if (n !== null && VALID_MR_FORMATS.has(n)) {
      next.mrFormat = n;
    }
  }
  if (Object.prototype.hasOwnProperty.call(partial, 'dmTargetKills')) {
    const n = parseStrictNumber(partial.dmTargetKills);
    if (n !== null && VALID_DM_TARGETS.has(n)) {
      next.dmTargetKills = n;
    }
  }
  if (Object.prototype.hasOwnProperty.call(partial, 'startMoney')) {
    const n = parseStrictNumber(partial.startMoney);
    if (n !== null && VALID_START_MONEY.has(n)) {
      next.startMoney = n;
    }
  }
  if (Object.prototype.hasOwnProperty.call(partial, 'freezeDuration')) {
    const n = parseStrictNumber(partial.freezeDuration);
    if (n !== null && VALID_FREEZE_DURATIONS.has(n)) {
      next.freezeDuration = n;
    }
  }
  if (Object.prototype.hasOwnProperty.call(partial, 'roundTime')) {
    const n = parseStrictNumber(partial.roundTime);
    if (n !== null && VALID_ROUND_TIMES.has(n)) {
      next.roundTime = n;
    }
  }
  if (typeof partial.friendlyFire === 'boolean') {
    next.friendlyFire = partial.friendlyFire;
  }
  if (typeof partial.allowMidMatchJoin === 'boolean') {
    next.allowMidMatchJoin = partial.allowMidMatchJoin;
  }

  return next;
}

const CRITICAL_MESSAGE_TYPES = new Set([
  'hello',
  'set_profile',
  'select_team',
  'set_ready',
  'update_settings',
  'balance_teams',
  'launch_match',
  'cancel_launch',
  'return_to_lobby',
  'round_start',
  'round_end',
  'match_end',
  'player_killed',
  'bomb_event',
  'grenade_throw',
  'hit_peer',
  'hit_bot',
  'bot_hit_ack',
  'vote_cast',
]);

function encodeControlFrame(opcode, payloadBuf = Buffer.alloc(0)) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf || '');
  const len = Math.min(125, payload.length);
  const header = Buffer.alloc(2);
  header[0] = 0x80 | (opcode & 0x0f);
  header[1] = len;
  return len > 0 ? Buffer.concat([header, payload.subarray(0, len)]) : header;
}

function encodeFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81; // FIN + text opcode
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendJSON(socket, data) {
  if (!socket || socket.destroyed) {
    return;
  }
  try {
    socket.write(encodeFrame(JSON.stringify(data)));
  } catch {
    // ignore closed socket
  }
}

function parseFrames(buffer, maxFrameBytes = 131072, fragState = null) {
  const messages = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const b0 = buffer[offset];
    const b1 = buffer[offset + 1];
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let cursor = offset + 2;

    if (payloadLen === 126) {
      if (cursor + 2 > buffer.length) {
        break;
      }
      payloadLen = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLen === 127) {
      if (cursor + 8 > buffer.length) {
        break;
      }
      payloadLen = Number(buffer.readBigUInt64BE(cursor));
      cursor += 8;
    }

    if (payloadLen > maxFrameBytes) {
      return { messages, remaining: Buffer.alloc(0), error: 'FRAME_TOO_LARGE' };
    }

    const maskLen = masked ? 4 : 0;
    if (cursor + maskLen + payloadLen > buffer.length) {
      break;
    }

    let payload = buffer.subarray(cursor + maskLen, cursor + maskLen + payloadLen);
    if (masked) {
      const mask = buffer.subarray(cursor, cursor + 4);
      const unmasked = Buffer.alloc(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        unmasked[i] = payload[i] ^ mask[i % 4];
      }
      payload = unmasked;
    } else {
      payload = Buffer.from(payload);
    }

    offset = cursor + maskLen + payloadLen;

    // Control frames (Close 0x8, Ping 0x9, Pong 0xA) may arrive interleaved with fragments
    if (opcode >= 0x8) {
      messages.push({ opcode, payload, text: payload.toString('utf8') });
      continue;
    }

    // Reassemble fragmented data frames (FIN === 0 followed by continuation opcode 0x0)
    if (fragState) {
      if (opcode === 0x0) {
        if (!fragState.active) {
          continue;
        }
        fragState.totalBytes += payload.length;
        if (fragState.totalBytes > maxFrameBytes) {
          fragState.active = false;
          fragState.opcode = 0;
          fragState.chunks = [];
          fragState.totalBytes = 0;
          return { messages, remaining: Buffer.alloc(0), error: 'FRAME_TOO_LARGE' };
        }
        fragState.chunks.push(payload);
        if (fin) {
          const assembled = Buffer.concat(fragState.chunks);
          const resolvedOpcode = fragState.opcode;
          fragState.active = false;
          fragState.opcode = 0;
          fragState.chunks = [];
          fragState.totalBytes = 0;
          messages.push({
            opcode: resolvedOpcode,
            payload: assembled,
            text: assembled.toString('utf8'),
          });
        }
        continue;
      }

      if (!fin) {
        fragState.active = true;
        fragState.opcode = opcode;
        fragState.chunks = [payload];
        fragState.totalBytes = payload.length;
        continue;
      }

      // Fresh complete unfragmented data frame resets any stale partial buffer
      fragState.active = false;
      fragState.opcode = 0;
      fragState.chunks = [];
      fragState.totalBytes = 0;
    }

    messages.push({ opcode, payload, text: payload.toString('utf8') });
  }
  return { messages, remaining: buffer.subarray(offset), error: null };
}

function extractRequestToken(req) {
  const headerVal = req?.headers?.['x-server-token'];
  if (typeof headerVal === 'string' && headerVal.trim()) {
    return headerVal.trim();
  }
  if (Array.isArray(headerVal) && typeof headerVal[0] === 'string' && headerVal[0].trim()) {
    return headerVal[0].trim();
  }
  try {
    const parsed = new URL(req?.url || '/', 'http://localhost');
    const q = parsed.searchParams.get('token');
    return typeof q === 'string' && q.trim() ? q.trim() : '';
  } catch {
    return '';
  }
}

function extractRateLimitKey(req) {
  const headers = req?.headers || {};
  const cfIp = headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) {
    return cfIp.trim();
  }
  const xff = headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    const first = xff.split(',')[0].trim();
    if (first) {
      return first;
    }
  }
  return req?.socket?.remoteAddress || 'unknown';
}

function getIpv4LanPriority(ip) {
  if (ip.startsWith('192.168.')) {
    return 0;
  }
  if (ip.startsWith('10.')) {
    return 1;
  }
  const match172 = /^172\.(\d+)\./.exec(ip);
  if (match172) {
    const secondOctet = Number(match172[1]);
    if (secondOctet >= 16 && secondOctet <= 31) {
      return 2;
    }
  }
  if (ip.startsWith('169.254.')) {
    return 4;
  }
  return 3;
}

/**
 * Returns non-internal IPv4 addresses on this machine, prioritizing standard LAN ranges.
 * @param {() => Record<string, Array<{ family: string|number, internal: boolean, address: string }>>} [networkInterfacesFn]
 * @returns {string[]}
 */
export function getLocalIPs(networkInterfacesFn = os.networkInterfaces) {
  const ifaces = typeof networkInterfacesFn === 'function' ? networkInterfacesFn() || {} : {};
  const seen = new Set();
  const ips = [];

  for (const list of Object.values(ifaces)) {
    for (const addr of list || []) {
      const isIpv4 = addr && (addr.family === 'IPv4' || addr.family === 4);
      if (isIpv4 && !addr.internal && typeof addr.address === 'string' && addr.address.trim()) {
        const clean = addr.address.trim();
        if (!seen.has(clean)) {
          seen.add(clean);
          ips.push(clean);
        }
      }
    }
  }

  return ips.sort((a, b) => getIpv4LanPriority(a) - getIpv4LanPriority(b));
}

/**
 * Builds the canonical 9-key JSON payload returned by GET / and GET /info.
 * Falls back primaryIp to '127.0.0.1' if no external IPv4 interfaces are available.
 */
export function buildServerInfo({ port = DEFAULT_PORT, ips = null, players = 0 } = {}) {
  const numericPort = Number(port);
  const resolvedPort =
    Number.isInteger(numericPort) && numericPort >= 0 ? numericPort : DEFAULT_PORT;

  const rawIps = Array.isArray(ips) ? ips : getLocalIPs();
  const resolvedIps = [];
  const seen = new Set();
  for (const ip of rawIps) {
    if (typeof ip === 'string' && ip.trim() && !seen.has(ip.trim())) {
      seen.add(ip.trim());
      resolvedIps.push(ip.trim());
    }
  }

  const primaryIp = resolvedIps[0] || '127.0.0.1';
  const hostPort = `${primaryIp}:${resolvedPort}`;
  const wsUrl = `ws://${hostPort}`;
  const localWsUrl = `ws://localhost:${resolvedPort}`;
  const numericPlayers = Number(players);
  const resolvedPlayers = Number.isFinite(numericPlayers)
    ? Math.max(0, Math.floor(numericPlayers))
    : 0;

  return {
    service: SERVICE_NAME,
    status: 'ready',
    port: resolvedPort,
    ips: resolvedIps,
    primaryIp,
    hostPort,
    wsUrl,
    localWsUrl,
    players: resolvedPlayers,
  };
}

/**
 * Creates a standalone HTTP + RFC 6455 WebSocket LAN / Dedicated server instance (not yet listening).
 * Call `server.listen(port, host)` to bind.
 */
export function createLanServer({
  port = DEFAULT_PORT,
  clientPort = DEFAULT_CLIENT_PORT,
  getIps = getLocalIPs,
  enableDiscovery = false,
  discoveryPort = DISCOVERY_PORT,
  multicastAddress = DISCOVERY_MULTICAST,
  countdownSeconds = 3,
  countdownIntervalMs = 1000,
  serverId = null,
  initialSettings = null,
  dedicated = false,
  mapRotation = DEFAULT_MAP_ROTATION,
  staticDistDir = null,
  requireWanToken = false,
  accessToken = null,
  wanBaseUrl = null,
  lobbyName = null,
  mrFormat = 6,
  difficulty = 'regular',
  maxPlayers = 16,
  maxFrameBytes = 131072,
  voteDurationMs = 20000,
  voteCooldownMs = 15000,
  intermissionDuration = 6,
  dedicatedTickRate = 20,
} = {}) {
  /** @type {Map<string, any>} */
  const clients = new Map();
  let nextClientNum = 1;
  let countdownTimer = null;
  let voteExpiryTimer = null;

  const isDedicated = Boolean(dedicated);
  const resolvedAccessToken =
    typeof accessToken === 'string' && accessToken.trim() ? accessToken.trim() : null;
  const enforceWanToken = Boolean(requireWanToken && resolvedAccessToken);
  const resolvedMaxPlayers =
    Number.isInteger(Number(maxPlayers)) && Number(maxPlayers) >= 1
      ? Math.min(64, Number(maxPlayers))
      : 16;
  const resolvedMaxFrameBytes =
    Number.isInteger(Number(maxFrameBytes)) && Number(maxFrameBytes) >= 512
      ? Number(maxFrameBytes)
      : 131072;

  const resolvedServerId =
    typeof serverId === 'string' && serverId.trim()
      ? serverId.trim()
      : `srv_${crypto.randomBytes(5).toString('hex')}`;

  const resolvedCountdownSeconds =
    Number.isInteger(countdownSeconds) && countdownSeconds >= 0
      ? Math.min(10, countdownSeconds)
      : 3;
  const resolvedCountdownIntervalMs =
    Number.isFinite(countdownIntervalMs) && countdownIntervalMs >= 10
      ? Math.round(countdownIntervalMs)
      : 1000;

  const mergedInitialSettings = {
    ...(initialSettings && typeof initialSettings === 'object' ? initialSettings : {}),
    ...(lobbyName ? { lobbyName } : {}),
    ...(isDedicated
      ? { botMode: 'fill_teams', allowMidMatchJoin: true, mrFormat, difficulty }
      : {}),
  };

  let hasCustomLobbyName = Boolean(
    mergedInitialSettings.lobbyName && String(mergedInitialSettings.lobbyName).trim()
  );

  let activeWanBaseUrl = null;
  let activeWanInviteUrl = null;
  if (typeof wanBaseUrl === 'string' && wanBaseUrl.trim()) {
    const built = buildPublicInviteUrl({
      publicBaseUrl: wanBaseUrl.trim(),
      token: resolvedAccessToken,
      autojoin: true,
    });
    if (built) {
      activeWanBaseUrl = wanBaseUrl.trim();
      activeWanInviteUrl = built;
    }
  }

  const staticAssetHandler = staticDistDir
    ? createStaticAssetHandler({ distDir: staticDistDir })
    : null;

  const connectLimiter = new RateLimiter({ windowMs: 10000, maxHits: 100 });
  const messageLimiter = new RateLimiter({ windowMs: 1000, maxHits: 400 });
  const criticalLimiter = new RateLimiter({ windowMs: 1000, maxHits: 2000 });
  const chatLimiter = new RateLimiter({ windowMs: 5000, maxHits: 12 });
  const voteManager = new VoteManager({
    durationMs: voteDurationMs,
    cooldownMs: voteCooldownMs,
  });

  const lobby = {
    serverId: resolvedServerId,
    hostId: null,
    isDedicated,
    mapRotation: isDedicated ? [...DEFAULT_MAP_ROTATION] : [],
    phase: isDedicated ? 'playing' : 'lobby', // 'lobby' | 'countdown' | 'playing' | 'ended'
    countdown: 0,
    settings: sanitizeLobbySettings(
      mergedInitialSettings,
      isDedicated
        ? {
            ...DEFAULT_LOBBY_SETTINGS,
            lobbyName: lobbyName || 'Tactical Strike 24/7 Dedicated',
            botMode: 'fill_teams',
            allowMidMatchJoin: true,
          }
        : DEFAULT_LOBBY_SETTINGS
    ),
    matchState: null,
  };

  /** @type {DedicatedMatchEngine | null} */
  let engine = null;

  function clearCountdown() {
    if (countdownTimer !== null) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
  }

  function clearVoteExpiryTimer() {
    if (voteExpiryTimer !== null) {
      clearTimeout(voteExpiryTimer);
      voteExpiryTimer = null;
    }
  }

  function recomputeSpawnSlots() {
    if (isDedicated && engine) {
      syncClientsFromEngine();
      return;
    }
    let ctSlot = 0;
    let tSlot = 0;
    for (const c of clients.values()) {
      if (c.team === 'CT') {
        c.spawnSlot = ctSlot++;
      } else if (c.team === 'T') {
        c.spawnSlot = tSlot++;
      } else {
        c.spawnSlot = -1;
      }
    }
  }

  function syncClientsFromEngine() {
    if (!engine) {
      return;
    }
    for (const [id, c] of clients.entries()) {
      const h = engine.humans.get(id);
      if (h) {
        c.team = h.team;
        c.spawnSlot = h.spawnSlot;
        c.hp = h.hp;
        c.alive = h.alive;
        c.kills = h.kills;
        c.deaths = h.deaths;
        c.mvps = h.mvps;
        c.weaponId = h.weaponId;
        c.pos = { ...h.pos };
        c.yaw = h.yaw;
      }
    }
  }

  function pickBalancedDefaultTeam() {
    if (lobby.phase === 'playing' && !lobby.settings.allowMidMatchJoin) {
      return 'SPEC';
    }
    let ctCount = 0;
    let tCount = 0;
    for (const c of clients.values()) {
      if (c.team === 'CT') {
        ctCount += 1;
      } else if (c.team === 'T') {
        tCount += 1;
      }
    }
    return ctCount <= tCount ? 'CT' : 'T';
  }

  function getLobbyPlayers() {
    return Array.from(clients.values()).map((c) => ({
      id: c.id,
      name: c.name,
      team: c.team,
      isHost: !isDedicated && c.id === lobby.hostId,
      ready: Boolean(c.ready),
      spawnSlot: c.spawnSlot,
      kills: c.kills,
      deaths: c.deaths,
      assists: c.assists,
      mvps: c.mvps,
      hp: c.hp,
      alive: c.alive,
      weaponId: c.weaponId,
    }));
  }

  function getLobbySnapshot({ includeWanInvite = false } = {}) {
    return {
      serverId: lobby.serverId,
      hostId: isDedicated ? null : lobby.hostId,
      isDedicated,
      mapRotation: isDedicated && engine ? [...engine.mapRotation] : [...lobby.mapRotation],
      wanInviteUrl: includeWanInvite ? activeWanInviteUrl : null,
      phase: lobby.phase,
      countdown: lobby.countdown,
      settings: { ...lobby.settings },
      players: getLobbyPlayers(),
      matchState: lobby.matchState ? { ...lobby.matchState } : null,
      activeVote: voteManager.getSnapshot(),
    };
  }

  function broadcast(data, exceptId = null) {
    const frame = encodeFrame(JSON.stringify(data));
    for (const [id, c] of clients.entries()) {
      if (id !== exceptId && !c.socket.destroyed) {
        try {
          c.socket.write(frame);
        } catch {
          // ignore
        }
      }
    }
  }

  function broadcastLobbyState(exceptId = null) {
    let frameWithWan = null;
    let frameWithoutWan = null;
    for (const [id, c] of clients.entries()) {
      if (id === exceptId || c.socket.destroyed) {
        continue;
      }
      const allowWan = Boolean(c.canSeeWanInvite);
      let frame;
      if (allowWan) {
        if (!frameWithWan) {
          frameWithWan = encodeFrame(
            JSON.stringify({
              type: 'lobby_state',
              lobby: getLobbySnapshot({ includeWanInvite: true }),
            })
          );
        }
        frame = frameWithWan;
      } else {
        if (!frameWithoutWan) {
          frameWithoutWan = encodeFrame(
            JSON.stringify({
              type: 'lobby_state',
              lobby: getLobbySnapshot({ includeWanInvite: false }),
            })
          );
        }
        frame = frameWithoutWan;
      }
      try {
        c.socket.write(frame);
      } catch {
        // ignore
      }
    }
  }

  function sendSystemChatToClient(client, text) {
    sendJSON(client.socket, {
      type: 'game_chat',
      fromId: 'server',
      fromName: 'SERVER',
      team: null,
      channel: 'all',
      isSystem: true,
      text: String(text || '').slice(0, 240),
      ts: Date.now(),
    });
  }

  function broadcastSystemChat(text) {
    broadcast({
      type: 'game_chat',
      fromId: 'server',
      fromName: 'SERVER',
      team: null,
      channel: 'all',
      isSystem: true,
      text: String(text || '').slice(0, 240),
      ts: Date.now(),
    });
  }

  function requireHost(client, action) {
    if (isDedicated) {
      sendJSON(client.socket, {
        type: 'lobby_error',
        code: 'HOST_ONLY',
        action,
        message: 'Dedicated server settings are managed via /votemap and /votemode.',
      });
      return false;
    }
    if (client.id !== lobby.hostId) {
      sendJSON(client.socket, {
        type: 'lobby_error',
        code: 'HOST_ONLY',
        action,
        message: 'Only the lobby host can perform this action.',
      });
      return false;
    }
    return true;
  }

  function executeMatchLaunch() {
    clearCountdown();
    lobby.phase = 'playing';
    lobby.countdown = 0;
    lobby.matchState = null;

    recomputeSpawnSlots();
    for (const c of clients.values()) {
      c.kills = 0;
      c.deaths = 0;
      c.assists = 0;
      c.mvps = 0;
      c.hp = 100;
      c.alive = c.team !== 'SPEC';
      c.isCrouching = false;
    }

    const players = getLobbyPlayers();
    const settings = { ...lobby.settings };
    broadcast({
      type: 'match_start',
      settings,
      players,
      hostId: lobby.hostId,
      roundNumber: 1,
    });
    broadcastLobbyState();
  }

  function getEligibleVoterIds() {
    return Array.from(clients.keys());
  }

  function scheduleVoteExpiry() {
    clearVoteExpiryTimer();
    const active = voteManager.activeVote;
    if (!active) {
      return;
    }
    const delayMs = Math.max(50, active.expiresAt - Date.now() + 25);
    voteExpiryTimer = setTimeout(() => {
      voteExpiryTimer = null;
      const expired = voteManager.checkExpiry(getEligibleVoterIds());
      if (expired) {
        finalizeVoteResult(expired);
      }
    }, delayMs);
    voteExpiryTimer.unref?.();
  }

  function finalizeVoteResult(result) {
    clearVoteExpiryTimer();
    broadcast({
      type: 'vote_result',
      ...result,
    });
    broadcast({
      type: 'vote_update',
      vote: null,
    });

    if (result.passed) {
      broadcastSystemChat(
        `Vote PASSED: Switching ${result.kind} to ${result.targetLabel} (${result.yesCount}/${result.totalEligible}).`
      );
      if (isDedicated && engine) {
        if (result.kind === 'map') {
          engine.switchMap(result.target, { reason: 'vote' });
        } else if (result.kind === 'mode') {
          engine.switchMode(result.target, { reason: 'vote' });
        }
      } else {
        if (result.kind === 'map') {
          lobby.settings = sanitizeLobbySettings({ mapId: result.target }, lobby.settings);
        } else if (result.kind === 'mode') {
          lobby.settings = sanitizeLobbySettings({ mode: result.target }, lobby.settings);
        }
        if (lobby.phase === 'playing') {
          executeMatchLaunch();
        } else {
          broadcastLobbyState();
        }
      }
    } else {
      broadcastSystemChat(
        `Vote FAILED for ${result.targetLabel} (${result.yesCount} Yes / ${result.noCount} No).`
      );
      broadcastLobbyState();
    }
  }

  function handleVoteCast(client, choice) {
    const res = voteManager.castVote({
      voterId: client.id,
      choice,
      eligibleIds: getEligibleVoterIds(),
    });
    if (!res.ok) {
      if (res.resolved && res.result) {
        finalizeVoteResult(res.result);
      } else {
        sendSystemChatToClient(client, res.reason || 'Unable to cast vote right now.');
      }
      return;
    }
    if (res.resolved) {
      finalizeVoteResult(res.result);
    } else {
      broadcast({ type: 'vote_update', vote: res.snapshot });
      broadcastLobbyState();
    }
  }

  function applyClientRename(client, rawName, { announceInMatch = true } = {}) {
    const cleanName = sanitizeCallsign(rawName, 16);
    if (!cleanName) {
      return {
        ok: false,
        changed: false,
        announced: false,
        oldName: client.name,
        newName: client.name,
      };
    }

    const oldName = client.name;
    const changed = oldName !== cleanName;
    client.name = cleanName;

    let announced = false;
    if (isDedicated && engine) {
      const renameRes = engine.renameHumanPlayer(client.id, cleanName);
      if (renameRes && renameRes.ok && renameRes.changed) {
        announced = true;
      }
    }

    broadcast(
      {
        type: 'peer_info',
        id: client.id,
        name: client.name,
        team: client.team,
        spawnSlot: client.spawnSlot,
        weaponId: client.weaponId,
      },
      client.id
    );
    sendJSON(client.socket, {
      type: 'profile_updated',
      id: client.id,
      oldName,
      name: client.name,
      team: client.team,
      spawnSlot: client.spawnSlot,
      weaponId: client.weaponId,
    });
    broadcastLobbyState();

    if (changed && announceInMatch && !announced && lobby.phase === 'playing') {
      broadcastSystemChat(`${oldName} changed callsign to ${cleanName}`);
      announced = true;
    }

    return {
      ok: true,
      changed,
      announced,
      oldName,
      newName: cleanName,
    };
  }

  function handleSlashCommand(client, rawText) {
    const parsed = parseSlashCommand(rawText);
    if (!parsed) {
      return false;
    }

    if (!parsed.ok) {
      sendSystemChatToClient(client, parsed.error || 'Invalid command. Type /help for commands.');
      return true;
    }

    if (parsed.command === 'name') {
      const res = applyClientRename(client, parsed.name, { announceInMatch: true });
      if (!res.ok) {
        sendSystemChatToClient(client, 'Usage: /name <Callsign>');
      } else if (!res.changed) {
        sendSystemChatToClient(client, `Callsign is already ${res.newName}.`);
      } else if (!res.announced) {
        sendSystemChatToClient(client, `Callsign changed to ${res.newName}.`);
      }
      return true;
    }

    if (parsed.command === 'help') {
      sendSystemChatToClient(client, SLASH_HELP_TEXT);
      return true;
    }

    if (parsed.command === 'maps') {
      sendSystemChatToClient(client, `Available maps: ${Object.values(MAP_LABELS).join(', ')}`);
      return true;
    }

    if (parsed.command === 'modes') {
      sendSystemChatToClient(client, `Available modes: ${Object.values(MODE_LABELS).join(', ')}`);
      return true;
    }

    if (parsed.command === 'status') {
      if (isDedicated && engine) {
        const mapLabel = MAP_LABELS[engine.mapId] || engine.mapId;
        const modeLabel = MODE_LABELS[engine.mode] || engine.mode;
        const nextLabel = MAP_LABELS[engine.getNextMapId()] || engine.getNextMapId();
        sendSystemChatToClient(
          client,
          `24/7 Dedicated | Map: ${mapLabel} | Mode: ${modeLabel} | Score CT ${engine.match.score.CT}:${engine.match.score.T} T | Humans: ${clients.size} | Next: ${nextLabel}`
        );
      } else {
        const mapLabel = MAP_LABELS[lobby.settings.mapId] || lobby.settings.mapId;
        const modeLabel = MODE_LABELS[lobby.settings.mode] || lobby.settings.mode;
        sendSystemChatToClient(
          client,
          `Lobby: ${lobby.settings.lobbyName} | Map: ${mapLabel} | Mode: ${modeLabel} | Phase: ${lobby.phase} | Players: ${clients.size}`
        );
      }
      return true;
    }

    if (parsed.command === 'votemap' || parsed.command === 'votemode') {
      const startRes = voteManager.startVote({
        initiatorId: client.id,
        initiatorName: client.name,
        kind: parsed.kind,
        target: parsed.target,
        targetLabel: parsed.targetLabel,
        eligibleIds: getEligibleVoterIds(),
      });
      if (!startRes.ok) {
        sendSystemChatToClient(client, startRes.reason || 'Unable to start vote.');
        return true;
      }
      if (startRes.resolved) {
        finalizeVoteResult(startRes.result);
      } else {
        scheduleVoteExpiry();
        broadcast({ type: 'vote_update', vote: startRes.snapshot });
        broadcastLobbyState();
        broadcastSystemChat(
          `${client.name} called a vote to change ${parsed.kind} to ${parsed.targetLabel}. Press F5 (Yes) or F6 (No) — ${startRes.snapshot.yesCount}/${startRes.snapshot.neededYes} needed.`
        );
      }
      return true;
    }

    if (parsed.command === 'vote') {
      handleVoteCast(client, parsed.choice);
      return true;
    }

    return true;
  }

  function handleEngineEvent(evt) {
    if (!engine || !evt || typeof evt !== 'object') {
      return;
    }
    const { type, ...rest } = evt;

    if (type === 'bots_sync') {
      broadcast({ type: 'bots_sync', bots: rest.bots });
    } else if (type === 'bot_shoot') {
      broadcast({ ...rest, type: 'bot_shoot' });
    } else if (type === 'take_damage') {
      const target = rest.targetId ? clients.get(rest.targetId) : null;
      if (target) {
        sendJSON(target.socket, { ...rest, type: 'take_damage' });
      }
    } else if (type === 'player_killed') {
      syncClientsFromEngine();
      broadcast({ ...rest, type: 'player_killed' });
      broadcastLobbyState();
    } else if (type === 'bomb_event') {
      broadcast({ ...rest, type: 'bomb_event', event: rest.action });
    } else if (type === 'match_sync') {
      syncClientsFromEngine();
      lobby.matchState = { ...rest };
      broadcast({ ...rest, type: 'match_sync' });
    } else if (type === 'round_start') {
      syncClientsFromEngine();
      lobby.matchState = engine.getMatchSnapshot();
      broadcast({ ...rest, type: 'round_start', players: getLobbyPlayers() });
      broadcastLobbyState();
    } else if (type === 'round_end') {
      syncClientsFromEngine();
      lobby.matchState = engine.getMatchSnapshot();
      broadcast({ ...rest, type: 'round_end' });
      broadcastLobbyState();
    } else if (type === 'match_end') {
      lobby.matchState = engine.getMatchSnapshot();
      broadcast({ ...rest, type: 'match_end' });
    } else if (type === 'map_rotate') {
      syncClientsFromEngine();
      lobby.settings = sanitizeLobbySettings(
        { mapId: rest.mapId, mode: rest.mode },
        lobby.settings
      );
      lobby.mapRotation = [...engine.mapRotation];
      lobby.matchState = rest.match || engine.getMatchSnapshot();
      const players = getLobbyPlayers();
      const settings = { ...lobby.settings };
      broadcast({
        ...rest,
        type: 'map_rotate',
        settings,
        players,
      });
      broadcast({
        type: 'match_start',
        settings,
        players,
        hostId: null,
        isDedicated: true,
        roundNumber: 1,
        bots: rest.bots || engine.getBotsSnapshot(),
        matchState: lobby.matchState,
      });
      broadcastLobbyState();
    } else if (type === 'system_chat') {
      broadcastSystemChat(rest.text || '');
    }
  }

  if (isDedicated) {
    engine = new DedicatedMatchEngine({
      mapRotation,
      mode: lobby.settings.mode,
      teamSize: lobby.settings.teamSize,
      mrFormat: lobby.settings.mrFormat,
      difficulty: lobby.settings.difficulty,
      freezeDuration: lobby.settings.freezeDuration,
      roundTime: lobby.settings.roundTime,
      dmTargetKills: lobby.settings.dmTargetKills,
      intermissionDuration,
      tickRate: dedicatedTickRate,
      onEvent: handleEngineEvent,
    });
    lobby.mapRotation = [...engine.mapRotation];
    lobby.settings = sanitizeLobbySettings(
      {
        mapId: engine.mapId,
        mode: engine.mode,
        botMode: 'fill_teams',
        allowMidMatchJoin: true,
      },
      lobby.settings
    );
    lobby.matchState = engine.getMatchSnapshot();
  }

  function setWanUrl(publicBaseUrl) {
    if (typeof publicBaseUrl === 'string' && publicBaseUrl.trim()) {
      const built = buildPublicInviteUrl({
        publicBaseUrl: publicBaseUrl.trim(),
        token: resolvedAccessToken,
        autojoin: true,
      });
      activeWanBaseUrl = built ? publicBaseUrl.trim() : null;
      activeWanInviteUrl = built || null;
    } else {
      activeWanBaseUrl = null;
      activeWanInviteUrl = null;
    }
    broadcastLobbyState();
    return activeWanInviteUrl;
  }

  function getInfo() {
    const addr = server.address();
    const activePort = addr && typeof addr === 'object' ? addr.port : port;
    return buildServerInfo({
      port: activePort,
      ips: getIps(),
      players: clients.size,
    });
  }

  function getDiscoveryPayload() {
    const info = getInfo();
    const hostClient = !isDedicated && lobby.hostId ? clients.get(lobby.hostId) : null;
    const maxP = isDedicated ? resolvedMaxPlayers : Math.max(2, lobby.settings.teamSize * 2);
    return {
      serverId: lobby.serverId,
      lobbyName: lobby.settings.lobbyName,
      hostName: isDedicated ? '24/7 Dedicated' : hostClient ? hostClient.name : 'Open Lobby',
      mapId: isDedicated && engine ? engine.mapId : lobby.settings.mapId,
      mode: isDedicated && engine ? engine.mode : lobby.settings.mode,
      botMode: lobby.settings.botMode,
      teamSize: lobby.settings.teamSize,
      botsPerTeam: lobby.settings.botsPerTeam,
      playerCount: clients.size,
      maxPlayers: maxP,
      phase: lobby.phase,
      port: info.port,
      clientPort: staticAssetHandler ? info.port : clientPort,
      primaryIp: info.primaryIp,
      hostnameLocal: getLocalHostname(),
      isDedicated,
      mapRotation: isDedicated && engine ? [...engine.mapRotation] : [],
      wanInviteUrl: activeWanInviteUrl || null,
    };
  }

  function buildSelfDiscoveredEntry({
    includeWanInvite = false,
    forWan = false,
    reqHost = null,
    isHttps = false,
  } = {}) {
    const raw = getDiscoveryPayload();
    const info = getInfo();
    const sanitizedWanInvite = includeWanInvite ? activeWanInviteUrl || null : null;

    if (forWan) {
      let hostPort = typeof reqHost === 'string' && reqHost.trim() ? reqHost.trim() : info.hostPort;
      let hostname = hostPort;
      let resolvedPort = info.port;
      let wsProto = isHttps ? 'wss:' : 'ws:';

      if (activeWanBaseUrl) {
        try {
          const parsed = new URL(activeWanBaseUrl);
          hostPort = parsed.host;
          hostname = parsed.hostname;
          wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
          resolvedPort = Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80);
        } catch {
          // keep fallback
        }
      } else if (hostPort) {
        try {
          const parsed = new URL(`${isHttps ? 'https' : 'http'}://${hostPort}`);
          hostPort = parsed.host;
          hostname = parsed.hostname;
          resolvedPort = Number(parsed.port) || (isHttps ? 443 : 80);
        } catch {
          // keep fallback
        }
      }

      const entry = normalizeDiscoveredServer(
        {
          ...raw,
          port: resolvedPort,
          clientPort: resolvedPort,
          wsProto,
          hostnameLocal: null,
          wanInviteUrl: sanitizedWanInvite,
        },
        hostname,
        0
      );
      if (entry) {
        entry.hostPort = hostPort;
        entry.wsUrl = `${wsProto}//${hostPort}`;
        entry.hostnameLocal = null;
      }
      return entry;
    }

    return normalizeDiscoveredServer(
      {
        ...raw,
        wanInviteUrl: sanitizedWanInvite,
      },
      info.primaryIp,
      0
    );
  }

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS_HEADERS);
      res.end();
      return;
    }

    // Preserve exact 9-key GET /info (and GET / when no staticDistDir is configured)
    if (req.method === 'GET' && (urlPath === '/info' || (urlPath === '/' && !staticAssetHandler))) {
      res.writeHead(200, {
        ...CORS_HEADERS,
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(getInfo()));
      return;
    }

    if (req.method === 'GET' && urlPath === '/api/lan/discover') {
      const isPrivate = isPrivateLanAddress(req);
      const providedToken = extractRequestToken(req);
      const tokenValid = Boolean(
        resolvedAccessToken && verifyAccessToken(providedToken, resolvedAccessToken)
      );

      if (enforceWanToken && !isPrivate && !tokenValid) {
        res.writeHead(403, {
          ...CORS_HEADERS,
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify({ error: 'Forbidden: valid access token required' }));
        return;
      }

      const includeWanInvite = isPrivate || (resolvedAccessToken ? tokenValid : true);
      if (!isPrivate) {
        const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
        const isHttps = Boolean(
          forwardedProto.includes('https') ||
          (activeWanBaseUrl && activeWanBaseUrl.startsWith('https:'))
        );
        const wanSelf = buildSelfDiscoveredEntry({
          includeWanInvite,
          forWan: true,
          reqHost: req.headers.host,
          isHttps,
        });
        res.writeHead(200, {
          ...CORS_HEADERS,
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify({ servers: wanSelf ? [wanSelf] : [] }));
        return;
      }

      const scanPort = discoveryResponder?.port || discoveryPort;
      let scanned = [];
      try {
        scanned = await discoverLanServers({
          timeoutMs: 260,
          udpPort: scanPort,
          multicastAddress,
        });
      } catch {
        scanned = [];
      }

      const merged = new Map();
      for (const entry of scanned) {
        merged.set(entry.serverId, selectPreferredServerEntry(merged.get(entry.serverId), entry));
      }
      const selfEntry = buildSelfDiscoveredEntry({ includeWanInvite, forWan: false });
      if (selfEntry) {
        merged.set(
          selfEntry.serverId,
          selectPreferredServerEntry(merged.get(selfEntry.serverId), selfEntry)
        );
      }

      const servers = Array.from(merged.values()).sort(
        (a, b) =>
          a.pingMs - b.pingMs ||
          b.playerCount - a.playerCount ||
          a.lobbyName.localeCompare(b.lobbyName)
      );

      res.writeHead(200, {
        ...CORS_HEADERS,
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify({ servers }));
      return;
    }

    if (req.method === 'GET' && urlPath === '/lobby') {
      const isPrivate = isPrivateLanAddress(req);
      const providedToken = extractRequestToken(req);
      const tokenValid = Boolean(
        resolvedAccessToken && verifyAccessToken(providedToken, resolvedAccessToken)
      );

      if (enforceWanToken && !isPrivate && !tokenValid) {
        res.writeHead(403, {
          ...CORS_HEADERS,
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify({ error: 'Forbidden: valid access token required' }));
        return;
      }

      const includeWanInvite = isPrivate || (resolvedAccessToken ? tokenValid : true);
      res.writeHead(200, {
        ...CORS_HEADERS,
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(
        JSON.stringify({
          ...getInfo(),
          hostnameLocal: getLocalHostname(),
          wanInviteUrl: includeWanInvite ? activeWanInviteUrl : null,
          lobby: getLobbySnapshot({ includeWanInvite }),
        })
      );
      return;
    }

    if (staticAssetHandler && (req.method === 'GET' || req.method === 'HEAD')) {
      const handled = staticAssetHandler(req, res);
      if (handled) {
        return;
      }
    }

    res.writeHead(404, {
      ...CORS_HEADERS,
      'Content-Type': 'application/json',
    });
    res.end(JSON.stringify({ error: 'Not Found' }));
  });

  server.on('upgrade', (req, socket, head) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }

    const rateKey = extractRateLimitKey(req);
    if (!connectLimiter.allow(rateKey)) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const isPrivate = isPrivateLanAddress(req);
    const providedToken = extractRequestToken(req);
    const tokenValid = Boolean(
      resolvedAccessToken && verifyAccessToken(providedToken, resolvedAccessToken)
    );

    if (enforceWanToken && !isPrivate && !tokenValid) {
      socket.write(
        'HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nForbidden: valid access token required'
      );
      socket.destroy();
      return;
    }

    if (clients.size >= resolvedMaxPlayers) {
      socket.write(
        'HTTP/1.1 503 Service Unavailable\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nServer is full'
      );
      socket.destroy();
      return;
    }

    // Disable Node HTTP idle timeouts & Nagle buffering on live gameplay WebSockets
    try {
      socket.setTimeout(0);
      socket.setNoDelay(true);
      socket.setKeepAlive(true, 15000);
    } catch {
      // Safe fallback for mock sockets in unit tests
    }

    const accept = crypto
      .createHash('sha1')
      .update(key + WS_MAGIC)
      .digest('base64');
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n',
      ].join('\r\n')
    );

    const clientId = `p_${nextClientNum++}`;
    const canSeeWanInvite = isPrivate || (resolvedAccessToken ? tokenValid : true);
    let client;
    let dedicatedJoinInfo = null;

    if (isDedicated && engine) {
      dedicatedJoinInfo = engine.addHumanPlayer({
        id: clientId,
        name: `Player_${clientId}`,
      });
      lobby.matchState = engine.getMatchSnapshot();
      client = {
        id: clientId,
        socket,
        canSeeWanInvite,
        name: `Player_${clientId}`,
        team: dedicatedJoinInfo.team,
        ready: false,
        spawnSlot: dedicatedJoinInfo.spawnSlot,
        pos: { ...dedicatedJoinInfo.spawnPos },
        yaw: dedicatedJoinInfo.yaw || 0,
        pitch: 0,
        weaponId:
          dedicatedJoinInfo.weaponId || (dedicatedJoinInfo.team === 'CT' ? 'usps' : 'glock'),
        hp: dedicatedJoinInfo.hp,
        alive: Boolean(dedicatedJoinInfo.aliveNow),
        isCrouching: false,
        kills: 0,
        deaths: 0,
        assists: 0,
        mvps: 0,
      };
      clients.set(clientId, client);
    } else {
      const defaultTeam = pickBalancedDefaultTeam();
      client = {
        id: clientId,
        socket,
        canSeeWanInvite,
        name: `Player_${clientId}`,
        team: defaultTeam,
        ready: false,
        spawnSlot: 0,
        pos: { x: 0, y: 0, z: 0 },
        yaw: 0,
        pitch: 0,
        weaponId: 'ak47',
        hp: 100,
        alive: defaultTeam !== 'SPEC',
        isCrouching: false,
        kills: 0,
        deaths: 0,
        assists: 0,
        mvps: 0,
      };
      clients.set(clientId, client);

      if (!lobby.hostId || !clients.has(lobby.hostId)) {
        lobby.hostId = clientId;
      }
      recomputeSpawnSlots();
    }

    const peersSnapshot = Array.from(clients.values())
      .filter((c) => c.id !== clientId)
      .map(({ socket: _s, canSeeWanInvite: _w, ...pub }) => pub);

    const welcomePayload = {
      type: 'welcome',
      id: clientId,
      team: client.team,
      isHost: !isDedicated && clientId === lobby.hostId,
      peers: peersSnapshot,
      lobby: getLobbySnapshot({ includeWanInvite: canSeeWanInvite }),
      vote: voteManager.getSnapshot(),
    };

    if (isDedicated && engine && dedicatedJoinInfo) {
      welcomePayload.isDedicated = true;
      welcomePayload.spawnSlot = client.spawnSlot;
      welcomePayload.spawnPos = { ...dedicatedJoinInfo.spawnPos };
      welcomePayload.yaw = dedicatedJoinInfo.yaw || 0;
      welcomePayload.hp = dedicatedJoinInfo.hp;
      welcomePayload.weaponId = client.weaponId;
      welcomePayload.aliveNow = Boolean(dedicatedJoinInfo.aliveNow);
      welcomePayload.replacedBotId = dedicatedJoinInfo.replacedBotId || null;
      welcomePayload.bots = engine.getBotsSnapshot();
      welcomePayload.matchState = engine.getMatchSnapshot();
      welcomePayload.worldEffects = engine.getActiveWorldEffects?.() || null;
    }

    sendJSON(socket, welcomePayload);

    broadcast(
      {
        type: 'peer_join',
        peer: {
          id: client.id,
          name: client.name,
          team: client.team,
          spawnSlot: client.spawnSlot,
        },
      },
      clientId
    );
    broadcastLobbyState(clientId);

    let rxBuf = Buffer.alloc(0);
    const fragState = { active: false, opcode: 0, chunks: [], totalBytes: 0 };

    const cleanup = () => {
      if (!clients.has(clientId)) {
        return;
      }
      const departedName = client.name || clientId;
      const wasHost = !isDedicated && lobby.hostId === clientId;
      let promotedHostName = null;
      clients.delete(clientId);

      if (isDedicated && engine) {
        engine.removeHumanPlayer(clientId);
        lobby.matchState = engine.getMatchSnapshot();
      } else if (clients.size === 0) {
        clearCountdown();
        lobby.hostId = null;
        lobby.phase = 'lobby';
        lobby.countdown = 0;
        lobby.matchState = null;
      } else if (wasHost) {
        const nextHost = clients.values().next().value || null;
        lobby.hostId = nextHost ? nextHost.id : null;
        promotedHostName = nextHost ? nextHost.name : null;
        if (lobby.phase === 'countdown') {
          clearCountdown();
          lobby.phase = 'lobby';
          lobby.countdown = 0;
          broadcast({ type: 'lobby_countdown', seconds: 0, cancelled: true });
        }
      }

      if (!isDedicated) {
        recomputeSpawnSlots();
      }

      const voteDrop = voteManager.removeVoter(clientId, getEligibleVoterIds());
      if (voteDrop.resolved && voteDrop.result) {
        finalizeVoteResult(voteDrop.result);
      } else if (voteDrop.snapshot) {
        broadcast({ type: 'vote_update', vote: voteDrop.snapshot });
      }

      broadcast({ type: 'peer_leave', id: clientId });
      if (clients.size > 0) {
        broadcastLobbyState();
        if (wasHost && promotedHostName && lobby.phase === 'playing') {
          broadcastSystemChat(`${departedName} disconnected — ${promotedHostName} is now Host.`);
        }
      }
    };

    const processChunk = (chunk) => {
      if (!chunk || chunk.length === 0) {
        return;
      }
      rxBuf = Buffer.concat([rxBuf, chunk]);
      if (rxBuf.length > resolvedMaxFrameBytes * 4) {
        try {
          socket.write(Buffer.from([0x88, 0x02, 0x03, 0xf1]));
        } catch {
          // ignore
        }
        cleanup();
        socket.destroy();
        return;
      }

      const { messages, remaining, error } = parseFrames(rxBuf, resolvedMaxFrameBytes, fragState);
      if (error === 'FRAME_TOO_LARGE') {
        try {
          socket.write(Buffer.from([0x88, 0x02, 0x03, 0xf1]));
        } catch {
          // ignore
        }
        cleanup();
        socket.destroy();
        return;
      }
      rxBuf = remaining;

      for (const m of messages) {
        if (m.opcode === 0x8) {
          try {
            socket.write(Buffer.from([0x88, 0x00]));
          } catch {
            // ignore
          }
          cleanup();
          if (!socket.destroyed) {
            socket.end();
          }
          return;
        }
        if (m.opcode === 0x9) {
          // RFC 6455 §5.5.3: reply Pong (0xA) echoing Ping payload immediately
          try {
            if (!socket.destroyed) {
              socket.write(encodeControlFrame(0x0a, m.payload));
            }
          } catch {
            // ignore
          }
          continue;
        }
        if (m.opcode === 0x0a) {
          // Pong reply from client heartbeat
          continue;
        }
        if (m.opcode !== 0x1) {
          continue;
        }
        let msg;
        try {
          msg = JSON.parse(m.text);
        } catch {
          continue;
        }
        if (!msg || typeof msg !== 'object') {
          continue;
        }
        const isCritical = CRITICAL_MESSAGE_TYPES.has(msg.type);
        if (isCritical) {
          if (!criticalLimiter.allow(clientId)) {
            continue;
          }
        } else if (!messageLimiter.allow(clientId)) {
          continue;
        }

        try {
          if (msg.type === 'hello') {
            client.name = sanitizePlayerName(msg.name, client.name);
            if (isDedicated && engine) {
              const h = engine.humans.get(clientId);
              if (h) {
                h.name = client.name;
              }
            } else {
              if (VALID_TEAMS.has(msg.team)) {
                client.team = msg.team;
                if (client.team === 'SPEC') {
                  client.ready = false;
                  client.alive = false;
                }
              }
              recomputeSpawnSlots();

              if (
                client.id === lobby.hostId &&
                !hasCustomLobbyName &&
                lobby.settings.lobbyName === DEFAULT_LOBBY_SETTINGS.lobbyName &&
                client.name &&
                !client.name.startsWith('Player_p_')
              ) {
                lobby.settings = sanitizeLobbySettings(
                  { lobbyName: `${client.name}'s Lobby` },
                  lobby.settings
                );
              }
            }

            broadcast(
              {
                type: 'peer_info',
                id: client.id,
                name: client.name,
                team: client.team,
                spawnSlot: client.spawnSlot,
              },
              clientId
            );
            broadcastLobbyState();
          } else if (msg.type === 'set_profile') {
            applyClientRename(client, msg.name, { announceInMatch: true });
          } else if (msg.type === 'select_team') {
            if (!VALID_TEAMS.has(msg.team)) {
              sendJSON(client.socket, {
                type: 'lobby_error',
                code: 'INVALID_TEAM',
                action: 'select_team',
                message: 'Team must be CT, T, or SPEC.',
              });
              continue;
            }
            if (isDedicated && engine) {
              const res = engine.switchHumanTeam(client.id, msg.team);
              if (!res.ok) {
                sendJSON(client.socket, {
                  type: 'lobby_error',
                  code: 'TEAM_SWITCH_FAILED',
                  action: 'select_team',
                  message: res.reason || 'Unable to switch team.',
                });
                continue;
              }
              syncClientsFromEngine();
              lobby.matchState = engine.getMatchSnapshot();
            } else {
              client.team = msg.team;
              if (client.team === 'SPEC') {
                client.ready = false;
                client.alive = false;
              } else if (lobby.phase === 'lobby' || lobby.phase === 'countdown') {
                client.alive = true;
              }
              recomputeSpawnSlots();
            }
            broadcast(
              {
                type: 'peer_info',
                id: client.id,
                name: client.name,
                team: client.team,
                spawnSlot: client.spawnSlot,
              },
              clientId
            );
            broadcastLobbyState();
          } else if (msg.type === 'set_ready') {
            client.ready = client.team === 'SPEC' ? false : Boolean(msg.ready);
            broadcastLobbyState();
          } else if (msg.type === 'game_chat') {
            if (!chatLimiter.allow(clientId)) {
              sendSystemChatToClient(client, 'You are sending chat messages too quickly.');
              continue;
            }
            const text = String(msg.text || '')
              .replace(/[\r\n]+/g, ' ')
              .trim()
              .slice(0, 160);
            if (!text) {
              continue;
            }
            if (text.startsWith('/')) {
              handleSlashCommand(client, text);
              continue;
            }
            const channel = msg.channel === 'team' ? 'team' : 'all';
            const payload = {
              type: 'game_chat',
              fromId: client.id,
              fromName: client.name,
              team: client.team,
              channel,
              isSystem: false,
              text,
              ts: Date.now(),
            };
            if (channel === 'team') {
              const frame = encodeFrame(JSON.stringify(payload));
              for (const c of clients.values()) {
                if (c.team === client.team && !c.socket.destroyed) {
                  try {
                    c.socket.write(frame);
                  } catch {
                    // ignore
                  }
                }
              }
            } else {
              broadcast(payload);
            }
          } else if (msg.type === 'lobby_chat') {
            if (!chatLimiter.allow(clientId)) {
              continue;
            }
            const text = String(msg.text || '')
              .replace(/[\r\n]+/g, ' ')
              .trim()
              .slice(0, 160);
            if (!text) {
              continue;
            }
            if (text.startsWith('/')) {
              handleSlashCommand(client, text);
              continue;
            }
            broadcast({
              type: 'lobby_chat',
              fromId: client.id,
              fromName: client.name,
              team: client.team,
              text,
              ts: Date.now(),
            });
          } else if (msg.type === 'vote_cast') {
            handleVoteCast(client, msg.choice);
          } else if (msg.type === 'update_settings') {
            if (!requireHost(client, 'update_settings')) {
              continue;
            }
            const patch = msg.settings && typeof msg.settings === 'object' ? msg.settings : msg;
            if (typeof patch.lobbyName === 'string' && patch.lobbyName.trim()) {
              hasCustomLobbyName = true;
            }
            lobby.settings = sanitizeLobbySettings(patch, lobby.settings);
            broadcastLobbyState();
          } else if (msg.type === 'balance_teams') {
            if (!requireHost(client, 'balance_teams')) {
              continue;
            }
            const active = Array.from(clients.values()).filter((c) => c.team !== 'SPEC');
            const ctList = active.filter((c) => c.team === 'CT');
            const tList = active.filter((c) => c.team === 'T');
            const changed = [];

            while (ctList.length > tList.length + 1) {
              const moved = ctList.pop();
              moved.team = 'T';
              tList.push(moved);
              changed.push(moved);
            }
            while (tList.length > ctList.length + 1) {
              const moved = tList.pop();
              moved.team = 'CT';
              ctList.push(moved);
              changed.push(moved);
            }

            recomputeSpawnSlots();
            for (const moved of changed) {
              broadcast({
                type: 'peer_info',
                id: moved.id,
                name: moved.name,
                team: moved.team,
                spawnSlot: moved.spawnSlot,
              });
            }
            broadcastLobbyState();
          } else if (msg.type === 'launch_match') {
            if (!requireHost(client, 'launch_match')) {
              continue;
            }
            if (msg.cancel === true) {
              if (lobby.phase === 'countdown') {
                clearCountdown();
                lobby.phase = 'lobby';
                lobby.countdown = 0;
                broadcast({ type: 'lobby_countdown', seconds: 0, cancelled: true });
                broadcastLobbyState();
              }
              continue;
            }
            if (lobby.phase === 'countdown') {
              continue;
            }

            const requestedSeconds =
              msg.skipCountdown === true
                ? 0
                : Number.isInteger(msg.countdownSeconds) && msg.countdownSeconds >= 0
                  ? Math.min(10, msg.countdownSeconds)
                  : resolvedCountdownSeconds;

            if (requestedSeconds === 0) {
              executeMatchLaunch();
            } else {
              clearCountdown();
              lobby.phase = 'countdown';
              lobby.countdown = requestedSeconds;
              broadcast({
                type: 'lobby_countdown',
                seconds: lobby.countdown,
                settings: { ...lobby.settings },
              });
              broadcastLobbyState();

              countdownTimer = setInterval(() => {
                if (clients.size === 0 || !clients.has(lobby.hostId)) {
                  clearCountdown();
                  lobby.phase = 'lobby';
                  lobby.countdown = 0;
                  broadcastLobbyState();
                  return;
                }
                lobby.countdown -= 1;
                if (lobby.countdown <= 0) {
                  executeMatchLaunch();
                } else {
                  broadcast({
                    type: 'lobby_countdown',
                    seconds: lobby.countdown,
                    settings: { ...lobby.settings },
                  });
                  broadcastLobbyState();
                }
              }, resolvedCountdownIntervalMs);
            }
          } else if (msg.type === 'cancel_launch') {
            if (!requireHost(client, 'cancel_launch')) {
              continue;
            }
            if (lobby.phase === 'countdown') {
              clearCountdown();
              lobby.phase = 'lobby';
              lobby.countdown = 0;
              broadcast({ type: 'lobby_countdown', seconds: 0, cancelled: true });
              broadcastLobbyState();
            }
          } else if (msg.type === 'return_to_lobby') {
            if (!requireHost(client, 'return_to_lobby')) {
              continue;
            }
            clearCountdown();
            lobby.phase = 'lobby';
            lobby.countdown = 0;
            lobby.matchState = null;
            for (const c of clients.values()) {
              c.ready = false;
              c.hp = 100;
              c.alive = c.team !== 'SPEC';
              c.isCrouching = false;
            }
            recomputeSpawnSlots();
            const snap = getLobbySnapshot();
            broadcast({ type: 'return_to_lobby', lobby: snap });
            broadcastLobbyState();
          } else if (msg.type === 'match_sync') {
            if (!requireHost(client, 'match_sync')) {
              continue;
            }
            const { type: _type, ...statePayload } = msg;
            lobby.matchState = { ...statePayload, updatedAt: Date.now() };
            broadcast({ ...msg, type: 'match_sync', hostId: client.id }, clientId);
          } else if (msg.type === 'round_start') {
            if (!requireHost(client, 'round_start')) {
              continue;
            }
            lobby.phase = 'playing';
            for (const c of clients.values()) {
              c.hp = 100;
              c.alive = c.team !== 'SPEC';
              c.isCrouching = false;
            }
            const { type: _type, ...roundPayload } = msg;
            lobby.matchState = {
              ...(lobby.matchState || {}),
              ...roundPayload,
              phase: roundPayload.phase || 'freeze',
              updatedAt: Date.now(),
            };
            broadcast({ ...msg, type: 'round_start', hostId: client.id }, clientId);
          } else if (msg.type === 'round_end') {
            if (!requireHost(client, 'round_end')) {
              continue;
            }
            if (msg.mvpId && clients.has(msg.mvpId)) {
              clients.get(msg.mvpId).mvps += 1;
            }
            const { type: _type, ...endPayload } = msg;
            lobby.matchState = {
              ...(lobby.matchState || {}),
              ...endPayload,
              phase: endPayload.phase || 'roundEnd',
              updatedAt: Date.now(),
            };
            broadcast({ ...msg, type: 'round_end', hostId: client.id }, clientId);
          } else if (msg.type === 'match_end') {
            if (!requireHost(client, 'match_end')) {
              continue;
            }
            lobby.phase = 'ended';
            const { type: _type, ...matchEndPayload } = msg;
            lobby.matchState = {
              ...(lobby.matchState || {}),
              ...matchEndPayload,
              phase: 'matchEnd',
              updatedAt: Date.now(),
            };
            broadcast({ ...msg, type: 'match_end', hostId: client.id }, clientId);
            broadcastLobbyState();
          } else if (msg.type === 'bots_sync') {
            if (!requireHost(client, 'bots_sync')) {
              continue;
            }
            broadcast({ ...msg, type: 'bots_sync', hostId: client.id }, clientId);
          } else if (msg.type === 'bot_shoot') {
            if (!requireHost(client, 'bot_shoot')) {
              continue;
            }
            broadcast({ ...msg, type: 'bot_shoot', hostId: client.id }, clientId);
          } else if (msg.type === 'bot_hit_ack') {
            if (!requireHost(client, 'bot_hit_ack')) {
              continue;
            }
            const targetId = msg.targetClientId || msg.targetId;
            const target = targetId ? clients.get(targetId) : null;
            if (target) {
              sendJSON(target.socket, {
                ...msg,
                type: 'bot_hit_ack',
                hostId: client.id,
              });
            }
          } else if (msg.type === 'player_killed') {
            if (isDedicated && engine) {
              engine.recordHumanKilled({
                killerId: msg.killerId,
                killerName: msg.killerName,
                killerTeam: msg.killerTeam,
                victimId: msg.victimId,
                victimName: msg.victimName,
                victimTeam: msg.victimTeam,
                weaponId: msg.weaponId,
                isHeadshot: Boolean(msg.isHeadshot),
                isWallbang: Boolean(msg.isWallbang),
                isNoScope: Boolean(msg.isNoScope),
              });
            } else {
              const killer = msg.killerId ? clients.get(msg.killerId) : null;
              const victim = msg.victimId ? clients.get(msg.victimId) : null;
              const isSameTeamKill =
                Boolean(msg.isTeamKill) ||
                (Boolean(msg.killerTeam && msg.victimTeam) &&
                  msg.killerTeam === msg.victimTeam &&
                  lobby.settings.mode !== 'armsRace');

              if (killer && msg.killerId !== msg.victimId && !isSameTeamKill) {
                killer.kills += 1;
              }
              if (victim) {
                victim.deaths += 1;
                victim.alive = false;
                victim.hp = 0;
                victim.isCrouching = false;
              }
              if (
                msg.assistId &&
                clients.has(msg.assistId) &&
                msg.assistId !== msg.killerId &&
                msg.assistId !== msg.victimId
              ) {
                clients.get(msg.assistId).assists += 1;
              }
              broadcast({ ...msg, type: 'player_killed', reportedBy: client.id }, clientId);
              broadcastLobbyState();
            }
          } else if (msg.type === 'bomb_event') {
            if (isDedicated && engine) {
              engine.handleHumanBombEvent({
                actorId: client.id,
                action: msg.action || msg.event,
                siteId: msg.siteId || msg.site || null,
                pos: msg.pos || null,
              });
            } else {
              broadcast({ ...msg, type: 'bomb_event', actorId: client.id }, clientId);
            }
          } else if (msg.type === 'grenade_throw') {
            if (isDedicated && engine) {
              engine.recordGrenadeThrow?.(msg);
            }
            broadcast(
              { ...msg, type: 'grenade_throw', ownerId: client.id, ownerTeam: client.team },
              clientId
            );
          } else if (msg.type === 'hit_bot') {
            if (isDedicated && engine) {
              const hitRes = engine.applyHumanHitOnBot({
                fromId: client.id,
                fromName: client.name,
                fromTeam: client.team,
                botId: msg.botId,
                weaponId: msg.weaponId,
                damage: msg.damage,
                armorDamage: msg.armorDamage || 0,
                isHeadshot: Boolean(msg.isHeadshot),
                isWallbang: Boolean(msg.isWallbang),
                isNoScope: Boolean(msg.isNoScope),
                clientTimeMs: msg.clientTimeMs ?? null,
                hitPoint: msg.hitPoint || null,
              });
              sendJSON(client.socket, {
                type: 'bot_hit_ack',
                targetClientId: client.id,
                botId: msg.botId,
                ok: hitRes.ok,
                killed: hitRes.killed,
                remainingHp: hitRes.hpRemaining,
                hpRemaining: hitRes.hpRemaining,
                bot: hitRes.bot,
              });
            } else {
              const hostClient = lobby.hostId ? clients.get(lobby.hostId) : null;
              if (hostClient) {
                sendJSON(hostClient.socket, {
                  ...msg,
                  type: 'hit_bot',
                  fromId: client.id,
                  fromName: client.name,
                  fromTeam: client.team,
                });
              }
            }
          } else if (msg.type === 'state') {
            client.pos = msg.pos || client.pos;
            client.yaw = msg.yaw || 0;
            client.pitch = msg.pitch || 0;
            client.weaponId = msg.weaponId || client.weaponId;
            client.hp = msg.hp ?? client.hp;
            client.alive = msg.alive ?? true;
            client.isCrouching = Boolean(msg.isCrouching);
            if (isDedicated && engine) {
              engine.updateHumanState(client.id, {
                pos: msg.pos,
                yaw: msg.yaw,
                pitch: msg.pitch,
                weaponId: msg.weaponId,
                hp: msg.hp,
                alive: msg.alive,
                isCrouching: client.isCrouching,
                armor: msg.armor,
                hasHelmet: msg.hasHelmet,
                hasDefuseKit: msg.hasDefuseKit,
              });
            }
            broadcast(
              {
                type: 'peer_state',
                id: client.id,
                name: client.name,
                team: client.team,
                pos: client.pos,
                yaw: client.yaw,
                pitch: client.pitch,
                weaponId: client.weaponId,
                hp: client.hp,
                alive: client.alive,
                isCrouching: client.isCrouching,
              },
              clientId
            );
          } else if (msg.type === 'shoot') {
            if (msg.weaponId) {
              client.weaponId = msg.weaponId;
            }
            broadcast({ ...msg, type: 'peer_shoot', id: client.id }, clientId);
          } else if (msg.type === 'hit_peer') {
            const target = clients.get(msg.targetId);
            if (target) {
              sendJSON(target.socket, {
                type: 'take_damage',
                fromId: client.id,
                fromName: client.name,
                fromTeam: client.team,
                weaponId: msg.weaponId,
                damage: msg.damage,
                armorDamage: msg.armorDamage || 0,
                isHeadshot: Boolean(msg.isHeadshot),
                isBackstab: Boolean(msg.isBackstab),
              });
            }
          } else if (msg.type === 'chat') {
            const text = String(msg.text || '').slice(0, 140);
            if (text.trim().startsWith('/')) {
              handleSlashCommand(client, text);
            } else {
              broadcast({
                type: 'chat',
                fromId: client.id,
                fromName: client.name,
                team: client.team,
                text,
              });
            }
          }
        } catch (err) {
          console.error('[LAN Server] Error processing message:', msg?.type, err?.message || err);
        }
      }
    };

    socket.on('data', processChunk);
    if (head && head.length > 0) {
      processChunk(head);
    }

    socket.on('end', () => {
      cleanup();
      if (!socket.destroyed) {
        socket.end();
      }
    });
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  // Periodic WebSocket Ping keepalive so Wi-Fi routers & browsers never drop idle sockets
  const pingFrame = encodeControlFrame(0x09, Buffer.from('hb'));
  const heartbeatTimer = setInterval(() => {
    for (const c of clients.values()) {
      if (c.socket && !c.socket.destroyed) {
        try {
          c.socket.write(pingFrame);
        } catch {
          // ignore closed socket
        }
      }
    }
  }, 20000);
  heartbeatTimer.unref?.();

  let discoveryResponder = null;
  let resolveDiscoveryReady = null;
  const discoveryReady = enableDiscovery
    ? new Promise((resolve) => {
        resolveDiscoveryReady = resolve;
      })
    : Promise.resolve(null);

  server.once('listening', () => {
    if (isDedicated && engine) {
      engine.start();
    }
    if (enableDiscovery) {
      discoveryResponder = createDiscoveryResponder({
        getPayload: getDiscoveryPayload,
        udpPort: discoveryPort,
        multicastAddress,
      });
      server.discoveryResponder = discoveryResponder;
      discoveryResponder.ready.then((status) => {
        if (resolveDiscoveryReady) {
          resolveDiscoveryReady(status);
        }
      });
    }
  });

  server.on('close', () => {
    clearCountdown();
    clearVoteExpiryTimer();
    clearInterval(heartbeatTimer);
    if (engine) {
      engine.stop();
    }
    if (discoveryResponder) {
      discoveryResponder.close();
      discoveryResponder = null;
      server.discoveryResponder = null;
    } else if (resolveDiscoveryReady) {
      resolveDiscoveryReady(null);
    }
  });

  server.clients = clients;
  server.lobby = lobby;
  server.engine = engine;
  server.voteManager = voteManager;
  server.getInfo = getInfo;
  server.getLobbySnapshot = getLobbySnapshot;
  server.getDiscoveryPayload = getDiscoveryPayload;
  server.setWanUrl = setWanUrl;
  server.getWanUrl = () => activeWanBaseUrl;
  server.getWanInviteUrl = () => activeWanInviteUrl;
  server.discoveryResponder = null;
  server.discoveryReady = discoveryReady;
  return server;
}

function isMainModule() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const port = Number(process.env.PORT || DEFAULT_PORT);
  const clientPort = Number(process.env.CLIENT_PORT || DEFAULT_CLIENT_PORT);
  const discoveryPort = Number(process.env.DISCOVERY_PORT || DISCOVERY_PORT);
  const server = createLanServer({ port, clientPort, enableDiscovery: true, discoveryPort });

  server.listen(port, '0.0.0.0', async () => {
    const info = server.getInfo();
    const hostnameLocal = getLocalHostname();
    const portPart = clientPort === 80 ? '' : `:${clientPort}`;
    const inviteUrl = `http://${info.primaryIp}${portPart}/?lan=${encodeURIComponent(info.wsUrl)}`;
    const localHostUrl = `http://${hostnameLocal}${portPart}`;
    const discoveryStatus = await server.discoveryReady;
    const udpLine = discoveryStatus?.port
      ? `Active (UDP ${discoveryStatus.port}, multicast ${DISCOVERY_MULTICAST})`
      : 'Unavailable (manual IP / Invite URL still works)';

    // eslint-disable-next-line no-console
    console.log(`\n=================================================================`);
    // eslint-disable-next-line no-console
    console.log(` 3jsAim: Tactical Strike LAN Server running on port ${info.port}`);
    // eslint-disable-next-line no-console
    console.log(` Server IP   : ${info.hostPort}`);
    // eslint-disable-next-line no-console
    console.log(` Local WS    : ${info.localWsUrl}`);
    for (const ip of info.ips) {
      // eslint-disable-next-line no-console
      console.log(` Wi-Fi WS    : ws://${ip}:${info.port}`);
    }
    // eslint-disable-next-line no-console
    console.log(` Info JSON   : http://${info.hostPort}/info`);
    // eslint-disable-next-line no-console
    console.log(` Lobby JSON  : http://${info.hostPort}/lobby`);
    // eslint-disable-next-line no-console
    console.log(` .local URL  : ${localHostUrl}`);
    // eslint-disable-next-line no-console
    console.log(` Invite URL  : ${inviteUrl}`);
    // eslint-disable-next-line no-console
    console.log(` UDP Discover: ${udpLine}`);
    // eslint-disable-next-line no-console
    console.log(`=================================================================\n`);
  });

  const shutdown = () => {
    for (const c of server.clients.values()) {
      c.socket?.destroy();
    }
    server.closeAllConnections?.();
    server.close(() => {
      process.exit(0);
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
