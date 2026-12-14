/**
 * Pure Node.js UDP LAN Discovery (broadcast + subnet broadcast + multicast + loopback).
 * Zero external dependencies! Lets browsers on the same Wi-Fi automatically discover
 * running 3jsAim: Tactical Strike LAN servers without typing IP addresses.
 */

import { Buffer } from 'buffer';
import crypto from 'crypto';
import dgram from 'dgram';
import os from 'os';

export const DISCOVERY_PORT = 41234;
export const DISCOVERY_MULTICAST = '239.255.77.77';

const MAX_PACKET_BYTES = 4096;

/**
 * Returns the machine's mDNS `.local` hostname (e.g. `MacBook-Pro.local`),
 * falling back to `localhost` when unavailable.
 * @param {() => string} [hostnameFn]
 * @returns {string}
 */
export function getLocalHostname(hostnameFn = os.hostname) {
  const raw = typeof hostnameFn === 'function' ? String(hostnameFn() || '').trim() : '';
  if (!raw) {
    return 'localhost';
  }
  const withoutLocal = raw.replace(/\.local\.?$/i, '');
  const firstLabel = withoutLocal.split('.')[0] || '';
  const cleaned = firstLabel.replace(/[^a-zA-Z0-9-]/g, '').replace(/^-+|-+$/g, '');
  if (!cleaned || cleaned.toLowerCase() === 'localhost') {
    return 'localhost';
  }
  return `${cleaned}.local`;
}

function parseIpv4Octets(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const parts = value.trim().split('.');
  if (parts.length !== 4) {
    return null;
  }
  const octets = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) {
      return null;
    }
    octets.push(n);
  }
  return octets;
}

function netmaskFromPrefix(prefixLength) {
  if (!Number.isInteger(prefixLength) || prefixLength < 0 || prefixLength > 32) {
    return null;
  }
  const mask = prefixLength === 0 ? 0 : (~0 << (32 - prefixLength)) >>> 0;
  return [(mask >>> 24) & 255, (mask >>> 16) & 255, (mask >>> 8) & 255, mask & 255];
}

function resolveMaskOctets(addr) {
  const fromNetmask = parseIpv4Octets(addr?.netmask);
  if (fromNetmask) {
    return fromNetmask;
  }
  if (typeof addr?.cidr === 'string' && addr.cidr.includes('/')) {
    const prefixStr = addr.cidr.split('/')[1];
    const prefix = Number(prefixStr);
    return netmaskFromPrefix(prefix);
  }
  return null;
}

/**
 * Calculates directed IPv4 subnet broadcast addresses for all non-internal interfaces.
 * @param {() => Record<string, Array<{ family: string|number, internal: boolean, address: string, netmask?: string, cidr?: string }>>} [networkInterfacesFn]
 * @returns {string[]}
 */
export function getSubnetBroadcastAddresses(networkInterfacesFn = os.networkInterfaces) {
  const ifaces = typeof networkInterfacesFn === 'function' ? networkInterfacesFn() || {} : {};
  const broadcasts = new Set();

  for (const list of Object.values(ifaces)) {
    for (const addr of list || []) {
      const isIpv4 = addr && (addr.family === 'IPv4' || addr.family === 4);
      if (!isIpv4 || addr.internal || typeof addr.address !== 'string') {
        continue;
      }
      const cleanIp = addr.address.trim();
      const ipOctets = parseIpv4Octets(cleanIp);
      const maskOctets = resolveMaskOctets(addr);
      if (!ipOctets || !maskOctets) {
        continue;
      }
      const bcast = ipOctets
        .map((octet, idx) => ((octet & maskOctets[idx]) | (255 ^ maskOctets[idx])) & 255)
        .join('.');

      if (bcast && bcast !== cleanIp && bcast !== '0.0.0.0' && bcast !== '255.255.255.255') {
        broadcasts.add(bcast);
      }
    }
  }

  return Array.from(broadcasts);
}

function cleanIpAddress(ip) {
  if (typeof ip !== 'string') {
    return '';
  }
  const trimmed = ip.trim();
  if (trimmed.startsWith('::ffff:')) {
    return trimmed.slice(7);
  }
  return trimmed;
}

export function isLoopbackIp(ip) {
  const clean = cleanIpAddress(ip);
  return clean === '127.0.0.1' || clean === '::1' || clean.startsWith('127.');
}

/**
 * Normalizes a raw `3JSAIM_ANNOUNCE` packet into the canonical server browser entry.
 */
export function normalizeDiscoveredServer(msg, rinfoAddress, pingMs = 0) {
  if (!msg || typeof msg !== 'object') {
    return null;
  }
  const port = Number(msg.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }

  const ip =
    cleanIpAddress(rinfoAddress) ||
    cleanIpAddress(msg.ip) ||
    cleanIpAddress(msg.primaryIp) ||
    '127.0.0.1';

  const clientPortNum = Number(msg.clientPort);
  const clientPort =
    Number.isInteger(clientPortNum) && clientPortNum >= 1 && clientPortNum <= 65535
      ? clientPortNum
      : 3000;

  const wsProto = msg.wsProto === 'wss:' ? 'wss:' : 'ws:';
  const hostPort = `${ip}:${port}`;
  const wsUrl = `${wsProto}//${hostPort}`;
  const mapRotation = Array.isArray(msg.mapRotation)
    ? msg.mapRotation.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim())
    : [];
  const wanInviteUrl =
    typeof msg.wanInviteUrl === 'string' && /^https?:\/\//i.test(msg.wanInviteUrl.trim())
      ? msg.wanInviteUrl.trim()
      : null;

  return {
    serverId:
      typeof msg.serverId === 'string' && msg.serverId.trim() ? msg.serverId.trim() : hostPort,
    lobbyName:
      typeof msg.lobbyName === 'string' && msg.lobbyName.trim()
        ? msg.lobbyName.trim().slice(0, 32)
        : 'Tactical Strike LAN Lobby',
    hostName:
      typeof msg.hostName === 'string' && msg.hostName.trim()
        ? msg.hostName.trim().slice(0, 24)
        : 'Open Lobby',
    mapId: typeof msg.mapId === 'string' && msg.mapId.trim() ? msg.mapId.trim() : 'de_dustline',
    mode: typeof msg.mode === 'string' && msg.mode.trim() ? msg.mode.trim() : 'competitive',
    botMode:
      typeof msg.botMode === 'string' && msg.botMode.trim() ? msg.botMode.trim() : 'pvp_only',
    teamSize: Number.isFinite(Number(msg.teamSize))
      ? Math.max(1, Math.min(5, Math.round(Number(msg.teamSize))))
      : 5,
    botsPerTeam: Number.isFinite(Number(msg.botsPerTeam))
      ? Math.max(0, Math.min(5, Math.round(Number(msg.botsPerTeam))))
      : 0,
    playerCount: Number.isFinite(Number(msg.playerCount))
      ? Math.max(0, Math.floor(Number(msg.playerCount)))
      : 0,
    maxPlayers: Number.isFinite(Number(msg.maxPlayers))
      ? Math.max(1, Math.floor(Number(msg.maxPlayers)))
      : 10,
    phase: typeof msg.phase === 'string' && msg.phase.trim() ? msg.phase.trim() : 'lobby',
    ip,
    port,
    clientPort,
    hostPort,
    wsUrl,
    hostnameLocal:
      typeof msg.hostnameLocal === 'string' && msg.hostnameLocal.trim()
        ? msg.hostnameLocal.trim()
        : null,
    isDedicated: Boolean(msg.isDedicated),
    mapRotation,
    wanInviteUrl,
    pingMs: Math.max(0, Math.round(Number(pingMs) || 0)),
  };
}

/**
 * Deduplicates two announcements for the same `serverId`, strongly preferring a non-loopback
 * LAN IP over `127.0.0.1` when the same server answers on both interfaces.
 */
export function selectPreferredServerEntry(existing, incoming) {
  if (!existing) {
    return incoming;
  }
  const existingLoopback = isLoopbackIp(existing.ip);
  const incomingLoopback = isLoopbackIp(incoming.ip);

  if (existingLoopback && !incomingLoopback) {
    return incoming;
  }
  if (!existingLoopback && incomingLoopback) {
    return existing;
  }
  return incoming.pingMs < existing.pingMs ? incoming : existing;
}

/**
 * Starts a UDP responder listening for `3JSAIM_DISCOVER` probes and replying immediately
 * with `3JSAIM_ANNOUNCE` + live lobby/server metadata from `getPayload()`.
 */
export function createDiscoveryResponder({
  getPayload,
  udpPort = DISCOVERY_PORT,
  multicastAddress = DISCOVERY_MULTICAST,
} = {}) {
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  let boundPort = Number.isInteger(udpPort) && udpPort > 0 ? udpPort : 0;
  let closed = false;
  let listening = false;
  let multicastJoined = false;
  let bindError = null;
  let readySettled = false;

  let resolveReady;
  const ready = new Promise((resolve) => {
    resolveReady = (value) => {
      if (!readySettled) {
        readySettled = true;
        resolve(value);
      }
    };
  });

  socket.on('error', (err) => {
    bindError = err;
    if (!listening) {
      resolveReady({ port: null, multicastJoined: false, error: err });
    }
  });

  socket.on('message', (msgBuf, rinfo) => {
    if (closed || !msgBuf || msgBuf.length === 0 || msgBuf.length > MAX_PACKET_BYTES) {
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(msgBuf.toString('utf8'));
    } catch {
      return;
    }
    if (!parsed || parsed.type !== '3JSAIM_DISCOVER') {
      return;
    }

    let payload = {};
    if (typeof getPayload === 'function') {
      try {
        payload = getPayload() || {};
      } catch {
        payload = {};
      }
    }

    const reply = Buffer.from(
      JSON.stringify({
        type: '3JSAIM_ANNOUNCE',
        nonce: parsed.nonce ?? null,
        ...payload,
      }),
      'utf8'
    );

    try {
      socket.send(reply, rinfo.port, rinfo.address, () => {});
    } catch {
      // ignore send errors on transient/closed sockets
    }
  });

  socket.on('listening', () => {
    listening = true;
    try {
      boundPort = socket.address().port;
    } catch {
      // keep fallback boundPort
    }
    try {
      socket.setBroadcast(true);
    } catch {
      // ignore if unsupported
    }
    if (typeof multicastAddress === 'string' && multicastAddress.trim()) {
      try {
        socket.addMembership(multicastAddress.trim());
        multicastJoined = true;
      } catch {
        multicastJoined = false;
      }
      try {
        socket.setMulticastLoopback(true);
      } catch {
        // ignore if unsupported
      }
    }
    resolveReady({ port: boundPort, multicastJoined, error: null });
  });

  try {
    socket.bind(udpPort, '0.0.0.0');
  } catch (err) {
    bindError = err;
    resolveReady({ port: null, multicastJoined: false, error: err });
  }

  function close() {
    if (closed) {
      return Promise.resolve();
    }
    closed = true;
    resolveReady({ port: boundPort || null, multicastJoined, error: bindError });
    return new Promise((resolve) => {
      if (multicastJoined && typeof multicastAddress === 'string' && multicastAddress.trim()) {
        try {
          socket.dropMembership(multicastAddress.trim());
        } catch {
          // ignore
        }
      }
      try {
        socket.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }

  return {
    socket,
    ready,
    get port() {
      return boundPort;
    },
    get multicastJoined() {
      return multicastJoined;
    },
    get error() {
      return bindError;
    },
    close,
  };
}

/**
 * Broadcasts a UDP `3JSAIM_DISCOVER` probe across limited broadcast, subnet broadcasts,
 * multicast, loopback, and any `extraTargets`, collecting and deduplicating announcements.
 */
export async function discoverLanServers({
  timeoutMs = 250,
  udpPort = DISCOVERY_PORT,
  multicastAddress = DISCOVERY_MULTICAST,
  extraTargets = [],
  networkInterfacesFn = os.networkInterfaces,
} = {}) {
  const resolvedTimeout = Math.max(20, Math.min(5000, Number(timeoutMs) || 250));
  const targetPort = Number(udpPort);
  if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
    return [];
  }

  const nonce = crypto.randomBytes(6).toString('hex');
  const probeBuf = Buffer.from(
    JSON.stringify({
      type: '3JSAIM_DISCOVER',
      nonce,
    }),
    'utf8'
  );

  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  const discovered = new Map();
  let timerId = null;

  try {
    await new Promise((resolve, reject) => {
      const onError = (err) => {
        socket.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        socket.off('error', onError);
        resolve();
      };
      socket.once('error', onError);
      socket.once('listening', onListening);
      socket.bind(0, '0.0.0.0');
    });

    socket.on('error', () => {
      // Ignore transient ICMP/network errors during scan
    });

    try {
      socket.setBroadcast(true);
    } catch {
      // ignore
    }
    try {
      socket.setMulticastLoopback(true);
    } catch {
      // ignore
    }

    const sentNs = process.hrtime.bigint();

    socket.on('message', (msgBuf, rinfo) => {
      if (!msgBuf || msgBuf.length === 0 || msgBuf.length > MAX_PACKET_BYTES) {
        return;
      }
      let msg;
      try {
        msg = JSON.parse(msgBuf.toString('utf8'));
      } catch {
        return;
      }
      if (!msg || msg.type !== '3JSAIM_ANNOUNCE') {
        return;
      }
      if (msg.nonce !== undefined && msg.nonce !== null && msg.nonce !== nonce) {
        return;
      }

      const elapsedMs = Number(process.hrtime.bigint() - sentNs) / 1e6;
      const entry = normalizeDiscoveredServer(msg, rinfo?.address, elapsedMs);
      if (!entry) {
        return;
      }

      const existing = discovered.get(entry.serverId);
      discovered.set(entry.serverId, selectPreferredServerEntry(existing, entry));
    });

    const targets = new Set(['255.255.255.255', '127.0.0.1']);
    for (const subnetBroadcast of getSubnetBroadcastAddresses(networkInterfacesFn)) {
      targets.add(subnetBroadcast);
    }
    if (typeof multicastAddress === 'string' && multicastAddress.trim()) {
      targets.add(multicastAddress.trim());
    }
    if (Array.isArray(extraTargets)) {
      for (const extra of extraTargets) {
        if (typeof extra === 'string' && extra.trim()) {
          targets.add(extra.trim());
        }
      }
    }

    for (const target of targets) {
      try {
        socket.send(probeBuf, targetPort, target, () => {});
      } catch {
        // ignore unreachable interface targets
      }
    }

    await new Promise((resolve) => {
      timerId = setTimeout(resolve, resolvedTimeout);
    });

    return Array.from(discovered.values()).sort(
      (a, b) =>
        a.pingMs - b.pingMs ||
        b.playerCount - a.playerCount ||
        a.lobbyName.localeCompare(b.lobbyName)
    );
  } catch {
    return [];
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
    await new Promise((resolve) => {
      try {
        socket.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }
}
