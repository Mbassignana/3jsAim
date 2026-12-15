/**
 * LanClient - Connects to local/LAN WebSocket multiplayer server (npm run host / npm run server)
 * Handles UDP Server Browser discovery, shared Lobby protocol, synchronized match relays,
 * remote human SoldierModels, and host-authoritative shared remote bot puppets.
 */

import * as THREE from 'three';

import { TEAM } from '../constants.js';
import { SnapshotBuffer } from '../core/SnapshotBuffer.js';
import { SoldierModel } from '../entities/SoldierModel.js';

const DEFAULT_LAN_PORT = 8085;
const DEFAULT_DETECT_TIMEOUT_MS = 2000;

/**
 * Formats a hostname/IP safely for URL authority placement (brackets raw IPv6 literals).
 */
function formatHostForUrl(host) {
  const trimmed = String(host || '').trim();
  if (trimmed.includes(':') && !trimmed.startsWith('[')) {
    return `[${trimmed}]`;
  }
  return trimmed;
}

/**
 * Converts a ws:// or wss:// WebSocket URL into its corresponding HTTP(S) /info discovery endpoint.
 * Returns null for invalid or non-WebSocket URLs.
 */
export function wsUrlToHttpInfoUrl(wsUrl) {
  if (typeof wsUrl !== 'string') {
    return null;
  }
  const trimmed = wsUrl.trim();
  if (!trimmed) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    return null;
  }
  if (!parsed.hostname || parsed.username || parsed.password) {
    return null;
  }
  const httpProto = parsed.protocol === 'wss:' ? 'https:' : 'http:';
  return `${httpProto}//${parsed.host}/info`;
}

/**
 * Builds default candidate LAN WebSocket URLs from the current browser location and optional input URL.
 * Prioritizes same-origin WebSocket authority when served directly by a single-port LAN/dedicated server
 * (non-Vite ports) so pages served on custom ports (e.g. :8086) or HTTPS tunnels auto-detect immediately
 * without probing closed :8085 ports.
 */
export function getDefaultLanCandidates(
  currentWsUrl = '',
  locationObj = typeof window !== 'undefined' ? window.location : null
) {
  const candidates = [];
  const trimmedCurrent = typeof currentWsUrl === 'string' ? currentWsUrl.trim() : '';
  const defaultLocalWs = `ws://localhost:${DEFAULT_LAN_PORT}`;
  const hasExplicitCustomUrl = Boolean(trimmedCurrent && trimmedCurrent !== defaultLocalWs);

  if (hasExplicitCustomUrl) {
    candidates.push(trimmedCurrent);
  }

  const locationHost = typeof locationObj?.host === 'string' ? locationObj.host.trim() : '';
  const locationPort =
    locationObj?.port !== undefined && locationObj?.port !== null
      ? String(locationObj.port).trim()
      : '';
  const isViteDevPort = locationPort === '3000' || locationPort === '5173';
  const sameOriginWs = locationHost
    ? `${locationObj?.protocol === 'https:' ? 'wss:' : 'ws:'}//${locationHost}`
    : '';

  if (sameOriginWs && !isViteDevPort) {
    candidates.push(sameOriginWs);
  }

  if (trimmedCurrent && !hasExplicitCustomUrl) {
    candidates.push(trimmedCurrent);
  }

  const host = locationObj?.hostname;
  if (typeof host === 'string' && host.trim() && host !== 'localhost' && host !== '127.0.0.1') {
    candidates.push(`ws://${formatHostForUrl(host)}:${DEFAULT_LAN_PORT}`);
  }
  candidates.push(defaultLocalWs);
  candidates.push(`ws://127.0.0.1:${DEFAULT_LAN_PORT}`);

  return [...new Set(candidates)];
}

/**
 * Probes candidate LAN server /info endpoints with an AbortController timeout (default 2000ms).
 * Returns the parsed server info object for the first reachable server, or null if none respond.
 */
export async function detectLanServer(candidateWsUrls = [], options = {}) {
  const { timeoutMs = DEFAULT_DETECT_TIMEOUT_MS, fetchImpl = globalThis.fetch } = options || {};
  if (typeof fetchImpl !== 'function') {
    return null;
  }

  const candidates =
    Array.isArray(candidateWsUrls) && candidateWsUrls.length > 0
      ? candidateWsUrls
      : getDefaultLanCandidates();

  const seenInfoUrls = new Set();

  for (const wsUrl of candidates) {
    const infoUrl = wsUrlToHttpInfoUrl(wsUrl);
    if (!infoUrl || seenInfoUrls.has(infoUrl)) {
      continue;
    }
    seenInfoUrls.add(infoUrl);

    const AbortControllerCtor = globalThis.AbortController;
    const controller = typeof AbortControllerCtor === 'function' ? new AbortControllerCtor() : null;
    let timerId = null;

    const timeoutPromise = new Promise((_, reject) => {
      timerId = setTimeout(() => {
        controller?.abort();
        reject(new Error('LAN server detection timed out'));
      }, timeoutMs);
    });

    try {
      const fetchPromise = Promise.resolve().then(() =>
        fetchImpl(infoUrl, {
          method: 'GET',
          mode: 'cors',
          cache: 'no-store',
          signal: controller?.signal,
        })
      );
      // Prevent unhandled rejection if fetch rejects after timeout wins the race
      fetchPromise.catch(() => {});

      const res = await Promise.race([fetchPromise, timeoutPromise]);
      if (!res || !res.ok) {
        continue;
      }
      const data = await res.json();
      if (!data || typeof data !== 'object') {
        continue;
      }
      const port = Number(data.port);
      if (!Number.isInteger(port) || port <= 0 || port > 65535) {
        continue;
      }

      const ips = Array.isArray(data.ips)
        ? [
            ...new Set(
              data.ips.filter((ip) => typeof ip === 'string' && ip.trim()).map((ip) => ip.trim())
            ),
          ]
        : [];
      const primaryIp =
        typeof data.primaryIp === 'string' && data.primaryIp.trim()
          ? data.primaryIp.trim()
          : ips[0] || '127.0.0.1';
      const wsProto = infoUrl.startsWith('https://') ? 'wss:' : 'ws:';
      const formattedPrimary = formatHostForUrl(primaryIp);
      const hostPort =
        typeof data.hostPort === 'string' && data.hostPort.trim()
          ? data.hostPort.trim()
          : `${formattedPrimary}:${port}`;
      const normalizedWsUrl =
        typeof data.wsUrl === 'string' && wsUrlToHttpInfoUrl(data.wsUrl)
          ? data.wsUrl.trim()
          : `${wsProto}//${formattedPrimary}:${port}`;
      const localWsUrl =
        typeof data.localWsUrl === 'string' && wsUrlToHttpInfoUrl(data.localWsUrl)
          ? data.localWsUrl.trim()
          : `${wsProto}//localhost:${port}`;
      const players = Number.isFinite(Number(data.players))
        ? Math.max(0, Math.floor(Number(data.players)))
        : 0;

      return {
        service:
          typeof data.service === 'string' && data.service.trim()
            ? data.service.trim()
            : '3jsAim Tactical Strike LAN Server',
        status:
          typeof data.status === 'string' && data.status.trim() ? data.status.trim() : 'ready',
        port,
        ips,
        primaryIp,
        hostPort,
        wsUrl: normalizedWsUrl,
        localWsUrl,
        players,
      };
    } catch {
      // Unreachable, timed out, or malformed response — try next candidate
    } finally {
      if (timerId !== null) {
        clearTimeout(timerId);
      }
    }
  }

  return null;
}

/**
 * Queries the Vite dev/preview server's UDP LAN discovery endpoint (GET /api/lan/discover).
 * Returns `{ servers, supported }` without throwing when the endpoint is unavailable.
 */
export async function discoverLanServersViaApi({
  endpoint = '/api/lan/discover',
  fetchImpl = globalThis.fetch,
  timeoutMs = 1500,
} = {}) {
  if (typeof fetchImpl !== 'function' || typeof endpoint !== 'string' || !endpoint.trim()) {
    return { servers: [], supported: false };
  }

  const AbortControllerCtor = globalThis.AbortController;
  const controller = typeof AbortControllerCtor === 'function' ? new AbortControllerCtor() : null;
  let timerId = null;

  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      controller?.abort();
      reject(new Error('LAN API discovery timed out'));
    }, timeoutMs);
  });

  try {
    const fetchPromise = Promise.resolve().then(() =>
      fetchImpl(endpoint.trim(), {
        method: 'GET',
        cache: 'no-store',
        signal: controller?.signal,
      })
    );
    fetchPromise.catch(() => {});

    const res = await Promise.race([fetchPromise, timeoutPromise]);
    if (!res || !res.ok) {
      return { servers: [], supported: false };
    }
    const data = await res.json();
    if (!data || !Array.isArray(data.servers)) {
      return { servers: [], supported: false };
    }
    return { servers: data.servers, supported: true };
  } catch {
    return { servers: [], supported: false };
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

/**
 * Builds a full shareable browser invite URL that auto-configures the friend's LAN tab:
 * e.g. http://192.168.1.42:3000/?lan=ws%3A%2F%2F192.168.1.42%3A8085
 */
export function buildShareInviteUrl(
  serverInfo,
  locationObj = typeof window !== 'undefined' ? window.location : null,
  selectedIp = null
) {
  if (!serverInfo || typeof serverInfo !== 'object') {
    return '';
  }

  const chosenIp =
    (typeof selectedIp === 'string' && selectedIp.trim()) ||
    (typeof serverInfo.primaryIp === 'string' && serverInfo.primaryIp.trim()) ||
    (Array.isArray(serverInfo.ips) &&
      typeof serverInfo.ips[0] === 'string' &&
      serverInfo.ips[0].trim()) ||
    '';

  if (!chosenIp) {
    return '';
  }

  const formattedHost = formatHostForUrl(chosenIp);
  const wsProto =
    typeof serverInfo.wsUrl === 'string' && serverInfo.wsUrl.trim().startsWith('wss://')
      ? 'wss:'
      : 'ws:';
  const portNum = Number(serverInfo.port) || DEFAULT_LAN_PORT;
  const wsUrl =
    typeof selectedIp === 'string' && selectedIp.trim()
      ? `${wsProto}//${formattedHost}:${portNum}`
      : typeof serverInfo.wsUrl === 'string' && wsUrlToHttpInfoUrl(serverInfo.wsUrl)
        ? serverInfo.wsUrl.trim()
        : `${wsProto}//${formattedHost}:${portNum}`;

  const protocol = locationObj?.protocol === 'https:' ? 'https:' : 'http:';
  const rawPort =
    locationObj?.port !== undefined && locationObj?.port !== null
      ? String(locationObj.port).trim()
      : '';
  const isDefaultPort =
    !rawPort ||
    (protocol === 'http:' && rawPort === '80') ||
    (protocol === 'https:' && rawPort === '443');
  const portSegment = isDefaultPort ? '' : `:${rawPort}`;

  const rawPath = locationObj?.pathname;
  const pathname = typeof rawPath === 'string' && rawPath.startsWith('/') ? rawPath : '/';

  return `${protocol}//${formattedHost}${portSegment}${pathname}?lan=${encodeURIComponent(wsUrl)}`;
}

/**
 * Extracts and validates the ?lan=ws://... or ?lan=wss://... invite query parameter.
 * Returns a sanitized WebSocket URL string or null if absent/invalid.
 */
export function parseLanInviteFromLocation(
  search = typeof window !== 'undefined' ? window.location.search : ''
) {
  if (typeof search !== 'string' || !search.trim()) {
    return null;
  }

  let rawParam = null;
  try {
    const query = search.trim().startsWith('?') ? search.trim() : `?${search.trim()}`;
    const locationUrl = new URL(`http://localhost/${query}`);
    rawParam = locationUrl.searchParams.get('lan');
  } catch {
    return null;
  }

  if (!rawParam || !rawParam.trim()) {
    return null;
  }

  let parsed;
  try {
    parsed = new URL(rawParam.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    return null;
  }
  if (!parsed.hostname || parsed.username || parsed.password) {
    return null;
  }
  if (parsed.port) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return null;
    }
  }

  const pathname = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
  return `${parsed.protocol}//${parsed.host}${pathname}`;
}

/**
 * Extracts and sanitizes an optional `?token=...` WAN access token from a query string.
 * Returns the trimmed token string or null if absent/empty.
 */
export function parseLanTokenFromLocation(
  search = typeof window !== 'undefined' ? window.location.search : ''
) {
  if (typeof search !== 'string' || !search.trim()) {
    return null;
  }
  try {
    const query = search.trim().startsWith('?') ? search.trim() : `?${search.trim()}`;
    const locationUrl = new URL(`http://localhost/${query}`);
    const raw = locationUrl.searchParams.get('token');
    if (typeof raw === 'string' && raw.trim()) {
      return raw.trim();
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Detects `?autojoin=1` (single-port dedicated/WAN server invite) and resolves the matching
 * same-origin `wss://` or `ws://` WebSocket URL from `locationObj`.
 * Returns the WebSocket URL string or null if not an auto-join URL.
 */
export function parseAutoJoinFromLocation(
  search = typeof window !== 'undefined' ? window.location.search : '',
  locationObj = typeof window !== 'undefined' ? window.location : null
) {
  if (typeof search !== 'string' || !search.trim()) {
    return null;
  }
  let autojoin = null;
  try {
    const query = search.trim().startsWith('?') ? search.trim() : `?${search.trim()}`;
    const locationUrl = new URL(`http://localhost/${query}`);
    autojoin = locationUrl.searchParams.get('autojoin');
  } catch {
    return null;
  }
  if (autojoin !== '1' && autojoin !== 'true') {
    return null;
  }
  const host = typeof locationObj?.host === 'string' ? locationObj.host.trim() : '';
  if (!host) {
    return null;
  }
  const wsProto = locationObj?.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProto}//${host}`;
}

/**
 * Copies text to the clipboard using navigator.clipboard with an off-screen textarea +
 * document.execCommand('copy') fallback so copying works over plain HTTP LAN IPs.
 */
export async function copyTextToClipboard(text) {
  const value = typeof text === 'string' ? text : String(text ?? '');
  if (!value) {
    return false;
  }

  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fall through to execCommand fallback on insecure HTTP origins or denied clipboard API
    }
  }

  if (typeof document === 'undefined' || !document.body) {
    return false;
  }

  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.setAttribute('readonly', '');
  textarea.setAttribute('aria-hidden', 'true');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);

  let copied = false;
  try {
    textarea.focus();
    textarea.select();
    if (typeof textarea.setSelectionRange === 'function') {
      textarea.setSelectionRange(0, value.length);
    }
    copied = typeof document.execCommand === 'function' && Boolean(document.execCommand('copy'));
  } catch {
    copied = false;
  } finally {
    textarea.remove();
  }
  return copied;
}

export class LanClient {
  constructor(scene) {
    this.scene = scene;
    this.ws = null;
    this.connected = false;
    this.connectedUrl = null;
    this.localId = null;
    this.localTeam = null;
    this.lobbyState = null;
    this.isHost = false;
    this.isDedicated = false;
    this.wanInviteUrl = null;
    this.activeVote = null;
    this.localVoteChoice = null;
    this.dedicatedWelcomeData = null;
    this.peers = new Map(); // id -> { id, name, team, weaponId, pos, targetPos, yaw, targetYaw, pitch, hp, alive, isCrouching, model }
    this.remoteBots = new Map(); // id -> { id, name, team, weaponId, pos, position, targetPos, yaw, targetYaw, hp, alive, hasBomb, isCrouching, isBlinded, kills, deaths, assists, damageDealt, headshots, mvps, money, model }
    this.sendTimer = 0;
    this._lastSentWeaponId = null;
    this._lastSentCrouching = false;

    // Callbacks set by CSGame
    this.onStatusChange = null;
    this.onTakeDamage = null;
    this.onPeerShoot = null;
    this.onChat = null;

    // Lobby & synchronized match callbacks
    this.onWelcome = null;
    this.onDedicatedWelcome = null;
    this.onLobbyState = null;
    this.onLobbyCountdown = null;
    this.onMatchStart = null;
    this.onReturnToLobby = null;
    this.onLobbyChat = null;
    this.onLobbyError = null;
    this.onMatchSync = null;
    this.onRoundStart = null;
    this.onRoundEnd = null;
    this.onMatchEnd = null;
    this.onPlayerKilled = null;
    this.onBombEvent = null;
    this.onGrenadeThrow = null;
    this.onBotsSync = null;
    this.onBotShoot = null;
    this.onGuestHitBot = null;
    this.onBotHitAck = null;
    this.onMapRotate = null;
    this.onGameChat = null;
    this.onVoteUpdate = null;
    this.onVoteResult = null;
    this.onPeerJoin = null;
    this.onPeerLeave = null;
    this.onHostChanged = null;
    this._manualDisconnect = false;
  }

  setLocalTeam(team) {
    this.localTeam = team || null;
    for (const peer of this.peers.values()) {
      peer.model?.setIsAlly?.(
        Boolean(this.localTeam && this.localTeam !== TEAM.SPECTATOR && peer.team === this.localTeam)
      );
    }
    for (const rBot of this.remoteBots.values()) {
      rBot.model?.setIsAlly?.(
        Boolean(this.localTeam && this.localTeam !== TEAM.SPECTATOR && rBot.team === this.localTeam)
      );
    }
  }

  connect(url, playerName, team = null, token = null) {
    this.disconnect();
    this._manualDisconnect = false;
    let targetUrl = typeof url === 'string' ? url.trim() : '';
    const cleanToken = typeof token === 'string' ? token.trim() : '';
    if (targetUrl && cleanToken) {
      let alreadyHasToken = false;
      try {
        const parsed = new URL(targetUrl);
        alreadyHasToken = parsed.searchParams.has('token');
      } catch {
        alreadyHasToken = /[?&]token=/.test(targetUrl);
      }
      if (!alreadyHasToken) {
        const sep = targetUrl.includes('?') ? '&' : '?';
        targetUrl = `${targetUrl}${sep}token=${encodeURIComponent(cleanToken)}`;
      }
    }
    this.connectedUrl = targetUrl || null;
    if (team) {
      this.localTeam = team;
    }
    const WebSocketCtor = typeof window !== 'undefined' ? window.WebSocket : globalThis.WebSocket;
    if (!WebSocketCtor) {
      if (this.onStatusChange) {
        this.onStatusChange('error', 'WebSocket unsupported');
      }
      return;
    }

    try {
      this.ws = new WebSocketCtor(targetUrl);
    } catch (err) {
      if (this.onStatusChange) {
        this.onStatusChange('error', err.message);
      }
      return;
    }

    if (this.onStatusChange) {
      this.onStatusChange('connecting', `Connecting to ${url}...`);
    }

    this.ws.onopen = () => {
      this.connected = true;
      const helloPayload = { type: 'hello', name: playerName };
      if (team === TEAM.CT || team === TEAM.T || team === TEAM.SPECTATOR) {
        helloPayload.team = team;
      }
      this.send(helloPayload);
      if (this.onStatusChange) {
        this.onStatusChange('connected', `Connected (${url})`);
      }
    };

    this.ws.onmessage = (evt) => {
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }
      try {
        this._handleMessage(msg);
      } catch (err) {
        console.error('[LAN] Error handling server message:', msg?.type, err);
      }
    };

    this.ws.onclose = (evt) => {
      const hadLobby = Boolean(this.lobbyState);
      const hadVote = Boolean(this.activeVote);
      const unexpected = !this._manualDisconnect;
      const code = Number(evt?.code) || 0;
      const reason = typeof evt?.reason === 'string' ? evt.reason.trim() : '';
      this.connected = false;
      this.lobbyState = null;
      this.isHost = false;
      this.isDedicated = false;
      this.wanInviteUrl = null;
      this.activeVote = null;
      this.localVoteChoice = null;
      this.dedicatedWelcomeData = null;
      this._clearPeers();
      this.clearRemoteBots();
      if (this.onStatusChange) {
        const statusMsg =
          unexpected && code && code !== 1000 && code !== 1005
            ? `Disconnected (code ${code}${reason ? `: ${reason}` : ''})`
            : 'Offline';
        this.onStatusChange('disconnected', statusMsg, { code, reason, unexpected });
      }
      if (hadVote && this.onVoteUpdate) {
        this.onVoteUpdate(null, null);
      }
      if (hadLobby && this.onLobbyState) {
        this.onLobbyState(null);
      }
    };

    this.ws.onerror = () => {
      if (this.onStatusChange) {
        this.onStatusChange('error', 'Could not reach LAN server (run: npm run host)');
      }
    };
  }

  disconnect() {
    this._manualDisconnect = true;
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.connected = false;
    this.connectedUrl = null;
    this.localId = null;
    this.lobbyState = null;
    this.isHost = false;
    this.isDedicated = false;
    this.wanInviteUrl = null;
    this.activeVote = null;
    this.localVoteChoice = null;
    this.dedicatedWelcomeData = null;
    this._lastSentWeaponId = null;
    this._lastSentCrouching = false;
    this._clearPeers();
    this.clearRemoteBots();
  }

  _clearPeers() {
    for (const p of this.peers.values()) {
      if (this.scene) {
        this.scene.remove(p.model.group);
      }
      p.model.dispose();
    }
    this.peers.clear();
  }

  clearRemoteBots() {
    for (const rBot of this.remoteBots.values()) {
      if (this.scene) {
        this.scene.remove(rBot.model.group);
      }
      rBot.model.dispose();
    }
    this.remoteBots.clear();
  }

  _ensurePeer(id, name, team, weaponId = null) {
    let peer = this.peers.get(id);
    const resolvedTeam = team || peer?.team || TEAM.T;
    const isSpec = resolvedTeam === TEAM.SPECTATOR;
    const modelTeam = resolvedTeam === TEAM.T ? TEAM.T : TEAM.CT;
    const fallbackWeapon = modelTeam === TEAM.CT ? 'usps' : 'glock';

    if (!peer) {
      const initialWeaponId = weaponId || fallbackWeapon;
      const model = new SoldierModel(id, modelTeam, true);
      model.setWeapon(initialWeaponId);
      if (this.localTeam && this.localTeam !== TEAM.SPECTATOR) {
        model.setIsAlly(resolvedTeam === this.localTeam);
      }
      model.group.visible = !isSpec;
      for (const hm of model.hitboxMeshes) {
        hm.userData.isRemotePeer = true;
      }
      if (this.scene) {
        this.scene.add(model.group);
      }
      const pos = new THREE.Vector3();
      peer = {
        id,
        name: name || id,
        team: resolvedTeam,
        weaponId: initialWeaponId,
        pos,
        position: pos,
        targetPos: new THREE.Vector3(),
        yaw: 0,
        targetYaw: 0,
        pitch: 0,
        hp: isSpec ? 0 : 100,
        alive: !isSpec,
        isCrouching: false,
        _hasInitialPos: false,
        interp: new SnapshotBuffer(),
        model,
      };
      this.peers.set(id, peer);
    } else {
      if (name) {
        peer.name = name;
      }
      if (team && peer.team !== team) {
        const prevModelTeam = peer.team === TEAM.T ? TEAM.T : TEAM.CT;
        peer.team = team;
        if (team === TEAM.SPECTATOR) {
          peer.alive = false;
          peer.model.group.visible = false;
        } else if (prevModelTeam !== modelTeam) {
          const prevPos = peer.model.group.position.clone();
          const prevRotY = peer.model.group.rotation.y;
          const prevDead = !peer.alive;
          if (this.scene) {
            this.scene.remove(peer.model.group);
          }
          peer.model.dispose();
          const nextModel = new SoldierModel(id, modelTeam, true);
          nextModel.group.position.copy(prevPos);
          nextModel.group.rotation.y = prevRotY;
          nextModel.setDead(prevDead);
          nextModel.group.visible = true;
          for (const hm of nextModel.hitboxMeshes) {
            hm.userData.isRemotePeer = true;
          }
          if (this.scene) {
            this.scene.add(nextModel.group);
          }
          peer.model = nextModel;
          peer.weaponId = weaponId || peer.weaponId || (modelTeam === TEAM.CT ? 'usps' : 'glock');
          peer.model.setWeapon(peer.weaponId);
        } else {
          peer.model.group.visible = true;
        }
      }
      if (weaponId) {
        peer.weaponId = weaponId;
        if (peer.model.currentWeaponId !== weaponId) {
          peer.model.setWeapon(weaponId);
        }
      } else if (peer.weaponId && peer.model.currentWeaponId !== peer.weaponId) {
        peer.model.setWeapon(peer.weaponId);
      }
      if (this.localTeam && this.localTeam !== TEAM.SPECTATOR) {
        peer.model.setIsAlly(peer.team === this.localTeam);
      }
      if (peer.team === TEAM.SPECTATOR) {
        peer.model.group.visible = false;
      }
    }
    return peer;
  }

  _ensureRemoteBot(botData) {
    if (!botData || !botData.id) {
      return null;
    }
    const id = botData.id;
    let rBot = this.remoteBots.get(id);
    const resolvedTeam = botData.team === TEAM.CT ? TEAM.CT : TEAM.T;
    const fallbackWeapon = resolvedTeam === TEAM.CT ? 'usps' : 'glock';
    const weaponId = botData.weaponId || rBot?.weaponId || fallbackWeapon;

    if (!rBot) {
      const model = new SoldierModel(id, resolvedTeam, false);
      model.setWeapon(weaponId);
      if (this.localTeam && this.localTeam !== TEAM.SPECTATOR) {
        model.setIsAlly(resolvedTeam === this.localTeam);
      }
      for (const hm of model.hitboxMeshes) {
        hm.userData.isRemoteBot = true;
        hm.userData.entityId = id;
      }
      if (this.scene) {
        this.scene.add(model.group);
      }
      const posX = Number.isFinite(Number(botData.pos?.x))
        ? Number(botData.pos.x)
        : Number.isFinite(Number(botData.x))
          ? Number(botData.x)
          : 0;
      const posY = Number.isFinite(Number(botData.pos?.y))
        ? Number(botData.pos.y)
        : Number.isFinite(Number(botData.y))
          ? Number(botData.y)
          : 0;
      const posZ = Number.isFinite(Number(botData.pos?.z))
        ? Number(botData.pos.z)
        : Number.isFinite(Number(botData.z))
          ? Number(botData.z)
          : 0;
      const pos = new THREE.Vector3(posX, posY, posZ);
      const yaw = typeof botData.yaw === 'number' ? botData.yaw : 0;
      model.group.position.copy(pos);
      model.group.rotation.y = yaw;
      rBot = {
        id,
        name: botData.name || id,
        team: resolvedTeam,
        weaponId,
        pos,
        position: pos,
        targetPos: pos.clone(),
        yaw,
        targetYaw: yaw,
        hp: botData.hp ?? 100,
        alive: botData.alive ?? true,
        hasBomb: Boolean(botData.hasBomb),
        isCrouching: Boolean(botData.isCrouching || botData.planting),
        isBlinded: Boolean(botData.isBlinded),
        kills: botData.kills || 0,
        deaths: botData.deaths || 0,
        assists: botData.assists || 0,
        damageDealt: botData.damageDealt || 0,
        headshots: botData.headshots || 0,
        mvps: botData.mvps || 0,
        money: botData.money ?? 800,
        interp: new SnapshotBuffer(),
        model,
      };
      rBot.interp.push(typeof performance !== 'undefined' ? performance.now() : Date.now(), {
        x: pos.x,
        y: pos.y,
        z: pos.z,
        yaw,
        isCrouching: rBot.isCrouching,
      });
      rBot.model.setDead(!rBot.alive);
      rBot.model.setHasBomb(rBot.hasBomb);
      this.remoteBots.set(id, rBot);
      return rBot;
    }

    if (botData.name) {
      rBot.name = botData.name;
    }
    if (rBot.team !== resolvedTeam) {
      const prevPos = rBot.model.group.position.clone();
      const prevRotY = rBot.model.group.rotation.y;
      if (this.scene) {
        this.scene.remove(rBot.model.group);
      }
      rBot.model.dispose();
      rBot.team = resolvedTeam;
      const nextModel = new SoldierModel(id, resolvedTeam, false);
      nextModel.group.position.copy(prevPos);
      nextModel.group.rotation.y = prevRotY;
      for (const hm of nextModel.hitboxMeshes) {
        hm.userData.isRemoteBot = true;
        hm.userData.entityId = id;
      }
      if (this.scene) {
        this.scene.add(nextModel.group);
      }
      rBot.model = nextModel;
    }

    if (botData.pos) {
      rBot.targetPos.set(botData.pos.x || 0, botData.pos.y || 0, botData.pos.z || 0);
    } else if (Number.isFinite(Number(botData.x)) && Number.isFinite(Number(botData.z))) {
      rBot.targetPos.set(
        Number(botData.x),
        Number.isFinite(Number(botData.y)) ? Number(botData.y) : 0,
        Number(botData.z)
      );
    }
    if (typeof botData.yaw === 'number') {
      rBot.targetYaw = botData.yaw;
    }
    if (rBot.interp) {
      rBot.interp.push(typeof performance !== 'undefined' ? performance.now() : Date.now(), {
        x: rBot.targetPos.x,
        y: rBot.targetPos.y,
        z: rBot.targetPos.z,
        yaw: rBot.targetYaw,
        isCrouching: Boolean(botData.isCrouching || botData.planting),
      });
    }
    if (typeof botData.hp === 'number') {
      rBot.hp = botData.hp;
    }
    if (typeof botData.alive === 'boolean') {
      rBot.alive = botData.alive;
    }
    if (typeof botData.hasBomb === 'boolean') {
      rBot.hasBomb = botData.hasBomb;
    }
    rBot.isCrouching = Boolean(botData.isCrouching || botData.planting);
    if (typeof botData.isBlinded === 'boolean') {
      rBot.isBlinded = botData.isBlinded;
    }
    if (typeof botData.kills === 'number') {
      rBot.kills = botData.kills;
    }
    if (typeof botData.deaths === 'number') {
      rBot.deaths = botData.deaths;
    }
    if (typeof botData.assists === 'number') {
      rBot.assists = botData.assists;
    }
    if (typeof botData.damageDealt === 'number') {
      rBot.damageDealt = botData.damageDealt;
    }
    if (typeof botData.headshots === 'number') {
      rBot.headshots = botData.headshots;
    }
    if (typeof botData.mvps === 'number') {
      rBot.mvps = botData.mvps;
    }
    if (typeof botData.money === 'number') {
      rBot.money = botData.money;
    }

    rBot.weaponId = weaponId;
    if (rBot.model.currentWeaponId !== weaponId) {
      rBot.model.setWeapon(weaponId);
    }
    if (this.localTeam && this.localTeam !== TEAM.SPECTATOR) {
      rBot.model.setIsAlly(rBot.team === this.localTeam);
    }
    rBot.model.setDead(!rBot.alive);
    rBot.model.setHasBomb(rBot.hasBomb);
    return rBot;
  }

  _applyBotsSync(botsList) {
    const incoming = Array.isArray(botsList) ? botsList : [];
    const activeIds = new Set();
    for (const botData of incoming) {
      if (botData && botData.id) {
        activeIds.add(botData.id);
        this._ensureRemoteBot(botData);
      }
    }
    for (const [id, rBot] of this.remoteBots.entries()) {
      if (!activeIds.has(id)) {
        if (this.scene) {
          this.scene.remove(rBot.model.group);
        }
        rBot.model.dispose();
        this.remoteBots.delete(id);
      }
    }
  }

  _syncPlayersFromLobby(lobby) {
    if (!lobby || !Array.isArray(lobby.players)) {
      return;
    }
    for (const p of lobby.players) {
      if (!p || !p.id) {
        continue;
      }
      if (p.id === this.localId) {
        if (p.team && p.team !== this.localTeam) {
          this.setLocalTeam(p.team);
        }
      } else {
        const peer = this._ensurePeer(p.id, p.name, p.team, p.weaponId);
        if (typeof p.alive === 'boolean' && p.team !== TEAM.SPECTATOR) {
          peer.alive = p.alive;
          peer.model.setDead(!peer.alive);
        }
      }
    }
  }

  _handleMessage(msg) {
    if (!msg || typeof msg !== 'object') {
      return;
    }

    if (msg.type === 'welcome') {
      this.localId = msg.id;
      if (msg.team) {
        this.setLocalTeam(msg.team);
      }
      this.lobbyState = msg.lobby || null;
      this.isDedicated = Boolean(msg.isDedicated || this.lobbyState?.isDedicated);
      this.isHost = this.isDedicated
        ? false
        : typeof msg.isHost === 'boolean'
          ? msg.isHost
          : Boolean(this.lobbyState && this.lobbyState.hostId === this.localId);
      this.wanInviteUrl = msg.wanInviteUrl || this.lobbyState?.wanInviteUrl || null;

      for (const p of msg.peers || []) {
        const peer = this._ensurePeer(p.id, p.name, p.team, p.weaponId);
        if (p.pos) {
          peer.pos.set(p.pos.x || 0, p.pos.y || 0, p.pos.z || 0);
          peer.targetPos.copy(peer.pos);
          peer.model.group.position.copy(peer.pos);
          peer._hasInitialPos = true;
        }
        if (typeof p.yaw === 'number') {
          peer.yaw = p.yaw;
          peer.targetYaw = p.yaw;
          peer.model.group.rotation.y = peer.yaw;
        }
        if (typeof p.pitch === 'number') {
          peer.pitch = p.pitch;
        }
        if (typeof p.hp === 'number') {
          peer.hp = p.hp;
        }
        peer.isCrouching = Boolean(p.isCrouching);
        if (typeof p.alive === 'boolean' && peer.team !== TEAM.SPECTATOR) {
          peer.alive = p.alive;
          peer.model.setDead(!peer.alive);
        }
      }
      if (Array.isArray(msg.bots)) {
        this._applyBotsSync(msg.bots);
      }
      if (this.isDedicated) {
        this.dedicatedWelcomeData = {
          spawnPos: msg.spawnPos || null,
          aliveNow: msg.aliveNow !== false,
          matchState: msg.matchState || this.lobbyState?.matchState || null,
          bots: msg.bots || null,
          worldEffects: msg.worldEffects || null,
        };
      }
      if (this.lobbyState) {
        this._syncPlayersFromLobby(this.lobbyState);
      }
      this.onWelcome?.(msg);
      if (this.isDedicated) {
        this.onDedicatedWelcome?.(msg);
      }
      if (this.lobbyState) {
        this.onLobbyState?.(this.lobbyState);
      }
    } else if (msg.type === 'lobby_state') {
      const lobby = msg.lobby && typeof msg.lobby === 'object' ? msg.lobby : msg;
      const prevIsHost = this.isHost;
      this.lobbyState = lobby;
      this.isDedicated = Boolean(lobby.isDedicated);
      if (this.isDedicated) {
        this.isHost = false;
      } else if (this.localId && lobby.hostId) {
        this.isHost = lobby.hostId === this.localId;
      }
      if (lobby.wanInviteUrl !== undefined) {
        this.wanInviteUrl = lobby.wanInviteUrl || null;
      }
      this._syncPlayersFromLobby(lobby);
      if (!this.isDedicated && prevIsHost !== this.isHost) {
        this.onHostChanged?.(this.isHost, prevIsHost, this.lobbyState);
      }
      this.onLobbyState?.(this.lobbyState);
    } else if (msg.type === 'map_rotate') {
      if (this.lobbyState) {
        const nextSettings = {
          ...(this.lobbyState.settings || {}),
          ...(msg.settings || {}),
        };
        if (msg.mapId) {
          nextSettings.mapId = msg.mapId;
        }
        if (msg.mode) {
          nextSettings.mode = msg.mode;
        }
        this.lobbyState = {
          ...this.lobbyState,
          settings: nextSettings,
          players: Array.isArray(msg.players) ? msg.players : this.lobbyState.players,
        };
      }
      if (Array.isArray(msg.bots)) {
        this._applyBotsSync(msg.bots);
      }
      this.onMapRotate?.(msg);
    } else if (msg.type === 'game_chat') {
      this.onGameChat?.(msg);
    } else if (msg.type === 'vote_update') {
      const nextVote = msg.vote || null;
      if (!nextVote) {
        this.activeVote = null;
        this.localVoteChoice = null;
      } else {
        const isNewVote = !this.activeVote || this.activeVote.id !== nextVote.id;
        if (isNewVote) {
          this.localVoteChoice =
            nextVote.initiatorId && this.localId && nextVote.initiatorId === this.localId
              ? 'yes'
              : null;
        }
        this.activeVote = nextVote;
      }
      this.onVoteUpdate?.(this.activeVote, this.localVoteChoice);
    } else if (msg.type === 'vote_result') {
      this.activeVote = null;
      this.localVoteChoice = null;
      this.onVoteResult?.(msg);
      this.onVoteUpdate?.(null, null);
    } else if (msg.type === 'lobby_countdown') {
      if (this.lobbyState && typeof msg.seconds === 'number') {
        this.lobbyState.countdown = msg.seconds;
      }
      this.onLobbyCountdown?.(msg);
    } else if (msg.type === 'match_start') {
      if (this.localId && msg.hostId) {
        this.isHost = msg.hostId === this.localId;
      }
      if (this.lobbyState) {
        this.lobbyState = {
          ...this.lobbyState,
          phase: 'playing',
          hostId: msg.hostId || this.lobbyState.hostId,
          settings: msg.settings || this.lobbyState.settings,
          players: msg.players || this.lobbyState.players,
        };
      }
      this._syncPlayersFromLobby(msg);
      this.onMatchStart?.(msg);
    } else if (msg.type === 'return_to_lobby') {
      this.clearRemoteBots();
      if (msg.lobby && typeof msg.lobby === 'object') {
        this.lobbyState = msg.lobby;
        if (this.localId && msg.lobby.hostId) {
          this.isHost = msg.lobby.hostId === this.localId;
        }
        this._syncPlayersFromLobby(msg.lobby);
      } else if (this.lobbyState) {
        this.lobbyState = { ...this.lobbyState, phase: 'lobby', countdown: 0 };
      }
      this.onReturnToLobby?.(msg);
      if (this.lobbyState) {
        this.onLobbyState?.(this.lobbyState);
      }
    } else if (msg.type === 'lobby_chat') {
      this.onLobbyChat?.(msg);
    } else if (msg.type === 'lobby_error') {
      this.onLobbyError?.(msg);
    } else if (msg.type === 'match_sync') {
      this.onMatchSync?.(msg);
    } else if (msg.type === 'round_start') {
      this.onRoundStart?.(msg);
    } else if (msg.type === 'round_end') {
      this.onRoundEnd?.(msg);
    } else if (msg.type === 'match_end') {
      this.onMatchEnd?.(msg);
    } else if (msg.type === 'player_killed') {
      this.onPlayerKilled?.(msg);
    } else if (msg.type === 'bomb_event') {
      this.onBombEvent?.(msg);
    } else if (msg.type === 'grenade_throw') {
      this.onGrenadeThrow?.(msg);
    } else if (msg.type === 'bots_sync') {
      this._applyBotsSync(msg.bots || []);
      this.onBotsSync?.(msg);
    } else if (msg.type === 'bot_shoot') {
      const rBot = this.remoteBots.get(msg.botId);
      if (rBot) {
        if (msg.weaponId) {
          rBot.weaponId = msg.weaponId;
          if (rBot.model.currentWeaponId !== msg.weaponId) {
            rBot.model.setWeapon(msg.weaponId);
          }
        }
        rBot.model.triggerMuzzleFlash();
      }
      this.onBotShoot?.(msg);
    } else if (msg.type === 'hit_bot') {
      this.onGuestHitBot?.(msg);
    } else if (msg.type === 'bot_hit_ack') {
      this.onBotHitAck?.(msg);
    } else if (msg.type === 'peer_join') {
      if (msg.peer && msg.peer.id) {
        const peer = this._ensurePeer(msg.peer.id, msg.peer.name, msg.peer.team, msg.peer.weaponId);
        this.onPeerJoin?.(peer);
      }
    } else if (msg.type === 'peer_info') {
      if (msg.id) {
        this._ensurePeer(msg.id, msg.name, msg.team, msg.weaponId);
      }
    } else if (msg.type === 'peer_state') {
      if (!msg.id) {
        return;
      }
      const peer = this._ensurePeer(msg.id, msg.name, msg.team, msg.weaponId);
      if (msg.pos) {
        peer.targetPos.set(msg.pos.x || 0, msg.pos.y || 0, msg.pos.z || 0);
        if (!peer._hasInitialPos) {
          peer.pos.copy(peer.targetPos);
          peer.model.group.position.copy(peer.pos);
          peer._hasInitialPos = true;
        }
        peer.interp?.push(typeof performance !== 'undefined' ? performance.now() : Date.now(), {
          x: peer.targetPos.x,
          y: peer.targetPos.y,
          z: peer.targetPos.z,
          yaw: Number.isFinite(msg.yaw) ? msg.yaw : peer.yaw,
          pitch: Number.isFinite(msg.pitch) ? msg.pitch : peer.pitch,
          isCrouching: Boolean(msg.isCrouching),
        });
      }
      peer.yaw = msg.yaw || 0;
      peer.targetYaw = peer.yaw;
      peer.pitch = msg.pitch || 0;
      peer.hp = msg.hp ?? 100;
      peer.alive = peer.team === TEAM.SPECTATOR ? false : (msg.alive ?? true);
      peer.isCrouching = Boolean(msg.isCrouching);
      if (msg.weaponId) {
        peer.weaponId = msg.weaponId;
        if (peer.model.currentWeaponId !== msg.weaponId) {
          peer.model.setWeapon(msg.weaponId);
        }
      }
      peer.model.setDead(!peer.alive);
    } else if (msg.type === 'peer_leave') {
      const peer = this.peers.get(msg.id);
      const departedInfo = {
        id: msg.id,
        name: peer?.name || msg.id,
        team: peer?.team || null,
      };
      if (peer) {
        if (this.scene) {
          this.scene.remove(peer.model.group);
        }
        peer.model.dispose();
        this.peers.delete(msg.id);
      }
      this.onPeerLeave?.(departedInfo);
    } else if (msg.type === 'peer_shoot') {
      const peer = this.peers.get(msg.id);
      if (peer) {
        if (msg.weaponId) {
          peer.weaponId = msg.weaponId;
          if (peer.model.currentWeaponId !== msg.weaponId) {
            peer.model.setWeapon(msg.weaponId);
          }
        }
        peer.model.triggerMuzzleFlash();
      }
      if (this.onPeerShoot) {
        this.onPeerShoot(msg);
      }
    } else if (msg.type === 'take_damage' && this.onTakeDamage) {
      this.onTakeDamage(msg);
    } else if (msg.type === 'chat' && this.onChat) {
      this.onChat(msg);
    }
  }

  send(data) {
    if (this.ws && this.connected && this.ws.readyState === 1) {
      try {
        this.ws.send(JSON.stringify(data));
      } catch {
        // ignore
      }
    }
  }

  // Lobby senders
  setProfile(name) {
    this.send({ type: 'set_profile', name });
  }

  selectTeam(team) {
    this.send({ type: 'select_team', team });
  }

  setReady(ready) {
    this.send({ type: 'set_ready', ready: Boolean(ready) });
  }

  updateSettings(settings) {
    this.send({ type: 'update_settings', settings });
  }

  balanceTeams() {
    this.send({ type: 'balance_teams' });
  }

  launchMatch(opts = {}) {
    this.send({ ...opts, type: 'launch_match' });
  }

  returnToLobby() {
    this.send({ type: 'return_to_lobby' });
  }

  sendLobbyChat(text) {
    this.send({ type: 'lobby_chat', text });
  }

  sendGameChat(text, channel = 'all') {
    const ch = channel === 'team' ? 'team' : 'all';
    this.send({ type: 'game_chat', text, channel: ch });
  }

  sendVoteCast(choice) {
    const normalized = choice === 'no' ? 'no' : 'yes';
    this.localVoteChoice = normalized;
    this.send({ type: 'vote_cast', choice: normalized });
  }

  // Synchronized match & shared bot senders
  sendMatchSync(data) {
    this.send({ ...data, type: 'match_sync' });
  }

  sendRoundStart(data) {
    this.send({ ...data, type: 'round_start' });
  }

  sendRoundEnd(data) {
    this.send({ ...data, type: 'round_end' });
  }

  sendMatchEnd(data) {
    this.send({ ...data, type: 'match_end' });
  }

  sendPlayerKilled(data) {
    this.send({ ...data, type: 'player_killed' });
  }

  sendBombEvent(data) {
    this.send({ ...data, type: 'bomb_event' });
  }

  sendGrenadeThrow(data) {
    this.send({ ...data, type: 'grenade_throw' });
  }

  sendBotsSync(bots) {
    this.send({ type: 'bots_sync', bots });
  }

  sendBotShoot(data) {
    this.send({ ...data, type: 'bot_shoot' });
  }

  sendBotHit(data) {
    this.send({ ...data, clientTimeMs: Date.now(), type: 'hit_bot' });
  }

  sendBotHitAck(data) {
    this.send({ ...data, type: 'bot_hit_ack' });
  }

  sendHit(targetId, weaponId, damage, armorDamage, isHeadshot, extra = null) {
    const payload = {
      type: 'hit_peer',
      targetId,
      weaponId,
      damage,
      armorDamage,
      isHeadshot,
      clientTimeMs: Date.now(),
    };
    if (extra && typeof extra === 'object') {
      Object.assign(payload, extra);
    }
    this.send(payload);
  }

  sendShoot(origin, end, weaponId) {
    this.send({ type: 'shoot', origin, end, weaponId });
  }

  getPeerHitboxMeshes() {
    const list = [];
    for (const p of this.peers.values()) {
      if (p.alive && p.team !== TEAM.SPECTATOR) {
        list.push(...p.model.hitboxMeshes);
      }
    }
    return list;
  }

  getPeerById(id) {
    return this.peers.get(id) || null;
  }

  getRemoteBotHitboxMeshes() {
    const list = [];
    for (const b of this.remoteBots.values()) {
      if (b.alive) {
        list.push(...b.model.hitboxMeshes);
      }
    }
    return list;
  }

  getRemoteBotById(id) {
    return this.remoteBots.get(id) || null;
  }

  getBoostableEntities() {
    const list = [];
    for (const p of this.peers.values()) {
      if (p.alive && p.team !== TEAM.SPECTATOR) {
        list.push({
          id: p.id,
          x: p.pos.x,
          y: p.pos.y,
          z: p.pos.z,
          isCrouching: Boolean(p.isCrouching),
        });
      }
    }
    for (const b of this.remoteBots.values()) {
      if (b.alive) {
        list.push({
          id: b.id,
          x: b.pos.x,
          y: b.pos.y,
          z: b.pos.z,
          isCrouching: Boolean(b.isCrouching),
        });
      }
    }
    return list;
  }

  update(dt, localState) {
    const lerpFactor = Math.min(1, dt * 16);
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    // Interpolate remote peer positions smoothly via ~80ms WAN snapshot buffer
    for (const p of this.peers.values()) {
      if (p.team === TEAM.SPECTATOR) {
        p.model.group.visible = false;
        continue;
      }
      p.model.group.visible = true;
      const prevX = p.pos.x;
      const prevZ = p.pos.z;
      const bufSpanMs =
        p.interp?.samples?.length >= 2
          ? p.interp.samples[p.interp.samples.length - 1].t - p.interp.samples[0].t
          : 0;
      const sampled = bufSpanMs >= 25 ? p.interp.sample(nowMs) : null;
      if (sampled) {
        p.pos.set(sampled.x, sampled.y, sampled.z);
        p.yaw = sampled.yaw;
        p.pitch = sampled.pitch;
      } else {
        const dist = p.pos.distanceTo(p.targetPos);
        if (dist > 8) {
          p.pos.copy(p.targetPos);
        } else {
          p.pos.lerp(p.targetPos, lerpFactor);
        }
      }
      const movedDist = Math.hypot(p.pos.x - prevX, p.pos.z - prevZ);
      const estSpeed = dt > 0.0001 && movedDist < 4 ? movedDist / dt : 0;
      p.model.group.position.copy(p.pos);
      p.model.group.rotation.y = p.yaw;
      p.model.update(dt, {
        speed: estSpeed > 0.15 ? estSpeed : 0,
        aimPitch: p.pitch || 0,
        isCrouching: Boolean(p.isCrouching),
      });
    }

    // Interpolate host-authoritative remote bot puppets smoothly via ~80ms snapshot buffer
    for (const b of this.remoteBots.values()) {
      const prevX = b.pos.x;
      const prevZ = b.pos.z;
      const bufSpanMs =
        b.interp?.samples?.length >= 2
          ? b.interp.samples[b.interp.samples.length - 1].t - b.interp.samples[0].t
          : 0;
      const sampled = bufSpanMs >= 25 ? b.interp.sample(nowMs) : null;
      if (sampled) {
        b.pos.set(sampled.x, sampled.y, sampled.z);
        b.yaw = sampled.yaw;
      } else {
        const dist = b.pos.distanceTo(b.targetPos);
        if (dist > 8) {
          b.pos.copy(b.targetPos);
        } else {
          b.pos.lerp(b.targetPos, lerpFactor);
        }
        let yawDiff = b.targetYaw - b.yaw;
        while (yawDiff > Math.PI) {
          yawDiff -= Math.PI * 2;
        }
        while (yawDiff < -Math.PI) {
          yawDiff += Math.PI * 2;
        }
        b.yaw += yawDiff * lerpFactor;
      }
      const movedDist = Math.hypot(b.pos.x - prevX, b.pos.z - prevZ);
      const estSpeed = dt > 0.0001 && movedDist < 4 ? movedDist / dt : 0;
      b.model.group.position.copy(b.pos);
      b.model.group.rotation.y = b.yaw;
      b.model.update(dt, {
        speed: b.alive && estSpeed > 0.15 ? estSpeed : 0,
        isCrouching: Boolean(b.isCrouching),
        isBlinded: Boolean(b.isBlinded),
      });
    }

    if (!this.connected || !localState) {
      return;
    }
    const weaponChanged = Boolean(
      localState.weaponId && localState.weaponId !== this._lastSentWeaponId
    );
    const localCrouching = Boolean(localState.isCrouching);
    const crouchChanged = localCrouching !== this._lastSentCrouching;
    this.sendTimer += dt;
    if (this.sendTimer >= 0.05 || weaponChanged || crouchChanged) {
      this.sendTimer = 0;
      this._lastSentWeaponId = localState.weaponId || null;
      this._lastSentCrouching = localCrouching;
      this.send({
        type: 'state',
        pos: localState.pos,
        yaw: localState.yaw,
        pitch: localState.pitch,
        weaponId: localState.weaponId,
        hp: localState.hp,
        alive: localState.alive,
        isCrouching: localCrouching,
      });
    }
  }
}
