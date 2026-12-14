import { Buffer } from 'buffer';
import crypto from 'crypto';
import http from 'http';
import net from 'net';

import { describe, it, expect, vi } from 'vitest';

vi.mock('vite', () => ({
  defineConfig: (cfg) => cfg,
}));

import {
  createDiscoveryResponder,
  DISCOVERY_MULTICAST,
  DISCOVERY_PORT,
  discoverLanServers,
  getLocalHostname,
  getSubnetBroadcastAddresses,
  normalizeDiscoveredServer,
  selectPreferredServerEntry,
} from '../../../server/lan-discovery.js';
import {
  createLanServer,
  DEFAULT_LOBBY_SETTINGS,
  sanitizeLobbySettings,
} from '../../../server/lan-server.js';
import viteConfig from '../../../vite.config.js';

function httpGetJson(port, urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method: 'GET',
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            json: JSON.parse(body),
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

function sendMaskedTextFrame(socket, payloadObj) {
  const payload = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  const mask = Buffer.from([0x21, 0x43, 0x65, 0x87]);
  let header;
  if (payload.length < 126) {
    header = Buffer.alloc(6);
    header[0] = 0x81;
    header[1] = 0x80 | payload.length;
    mask.copy(header, 2);
  } else {
    header = Buffer.alloc(8);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(payload.length, 2);
    mask.copy(header, 4);
  }
  const masked = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i++) {
    masked[i] = payload[i] ^ mask[i % 4];
  }
  socket.write(Buffer.concat([header, masked]));
}

function connectRawWs(port) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    const messages = [];
    const waiters = [];
    let upgraded = false;
    let rxBuf = Buffer.alloc(0);

    const pushMsg = (msg) => {
      const idx = messages.length;
      messages.push(msg);
      for (let i = waiters.length - 1; i >= 0; i--) {
        const w = waiters[i];
        if (idx >= w.fromIndex && w.pred(msg)) {
          waiters.splice(i, 1);
          clearTimeout(w.timer);
          w.resolve(msg);
        }
      }
    };

    const parseServerFrames = () => {
      while (rxBuf.length >= 2) {
        const opcode = rxBuf[0] & 0x0f;
        let len = rxBuf[1] & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (rxBuf.length < 4) {
            break;
          }
          len = rxBuf.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (rxBuf.length < 10) {
            break;
          }
          len = Number(rxBuf.readBigUInt64BE(2));
          offset = 10;
        }
        if (rxBuf.length < offset + len) {
          break;
        }
        const chunk = rxBuf.subarray(offset, offset + len);
        rxBuf = rxBuf.subarray(offset + len);
        if (opcode === 0x1) {
          pushMsg(JSON.parse(chunk.toString('utf8')));
        }
      }
    };

    socket.on('error', reject);
    socket.on('connect', () => {
      const key = crypto.randomBytes(16).toString('base64');
      socket.write(
        [
          'GET / HTTP/1.1',
          `Host: 127.0.0.1:${port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
          '\r\n',
        ].join('\r\n')
      );
    });

    socket.on('data', (data) => {
      rxBuf = Buffer.concat([rxBuf, data]);
      if (!upgraded) {
        const headerEnd = rxBuf.indexOf('\r\n\r\n');
        if (headerEnd === -1) {
          return;
        }
        upgraded = true;
        rxBuf = rxBuf.subarray(headerEnd + 4);
        resolve({
          socket,
          messages,
          mark: () => messages.length,
          send: (obj) => sendMaskedTextFrame(socket, obj),
          waitFor: (pred, { fromIndex = 0, timeoutMs = 2000, label = '' } = {}) => {
            for (let i = fromIndex; i < messages.length; i++) {
              if (pred(messages[i])) {
                return Promise.resolve(messages[i]);
              }
            }
            return new Promise((res, rej) => {
              const entry = {
                pred,
                fromIndex,
                resolve: res,
                timer: null,
              };
              entry.timer = setTimeout(() => {
                const idx = waiters.indexOf(entry);
                if (idx !== -1) {
                  waiters.splice(idx, 1);
                  const seenTypes = messages.slice(fromIndex).map((m) => m.type);
                  rej(
                    new Error(
                      `Timed out waiting for WS message${label ? ` (${label})` : ''}; seen since ${fromIndex}: [${seenTypes.join(', ')}]`
                    )
                  );
                }
              }, timeoutMs);
              waiters.push(entry);
            });
          },
          close: () =>
            new Promise((res) => {
              if (socket.destroyed) {
                res();
                return;
              }
              socket.once('close', () => res());
              socket.destroy();
            }),
        });
      }
      parseServerFrames();
    });
  });
}

async function closeServerCleanly(server, clients = []) {
  for (const c of clients) {
    if (c?.socket && !c.socket.destroyed) {
      c.socket.destroy();
    }
  }
  for (const c of server.clients.values()) {
    c.socket?.destroy();
  }
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
}

describe('LAN UDP Discovery (`server/lan-discovery.js`)', () => {
  it('exports expected discovery constants and normalizes local mDNS hostnames', () => {
    expect(DISCOVERY_PORT).toBe(41234);
    expect(DISCOVERY_MULTICAST).toBe('239.255.77.77');

    expect(getLocalHostname(() => 'MacBook-Pro.local')).toBe('MacBook-Pro.local');
    expect(getLocalHostname(() => 'gaming-rig')).toBe('gaming-rig.local');
    expect(getLocalHostname(() => 'arena.home.lan')).toBe('arena.local');
    expect(getLocalHostname(() => '')).toBe('localhost');
    expect(getLocalHostname(() => 'localhost')).toBe('localhost');
  });

  it('getSubnetBroadcastAddresses computes directed broadcasts across /24, /16, /20 and CIDR interfaces', () => {
    const mockIfaces = () => ({
      lo0: [{ family: 'IPv4', internal: true, address: '127.0.0.1', netmask: '255.0.0.0' }],
      en0: [
        { family: 'IPv6', internal: false, address: 'fe80::1', netmask: 'ffff:ffff:ffff:ffff::' },
        { family: 'IPv4', internal: false, address: '192.168.1.42', netmask: '255.255.255.0' },
        { family: 'IPv4', internal: false, address: '192.168.1.99', netmask: '255.255.255.0' }, // duplicate subnet
      ],
      en1: [{ family: 4, internal: false, address: '10.12.5.17', netmask: '255.255.240.0' }],
      en2: [{ family: 'IPv4', internal: false, address: '172.16.4.9', cidr: '172.16.4.9/16' }],
      utun0: [
        { family: 'IPv4', internal: false, address: '10.99.0.1', netmask: '255.255.255.255' },
      ], // /32 skipped
    });

    expect(getSubnetBroadcastAddresses(mockIfaces)).toEqual([
      '192.168.1.255',
      '10.12.15.255',
      '172.16.255.255',
    ]);
  });

  it('deduplicates same serverId preferring non-loopback LAN IP over 127.0.0.1', () => {
    const loopbackEntry = normalizeDiscoveredServer(
      {
        serverId: 'srv_abc',
        lobbyName: 'Office Scrim',
        hostName: 'Viper',
        mapId: 'de_mirage',
        mode: 'competitive',
        botMode: 'pvp_only',
        teamSize: 5,
        botsPerTeam: 0,
        playerCount: 2,
        maxPlayers: 10,
        phase: 'lobby',
        port: 8085,
        clientPort: 3000,
        hostnameLocal: 'viper-mac.local',
      },
      '127.0.0.1',
      1
    );

    const lanEntry = normalizeDiscoveredServer(
      {
        serverId: 'srv_abc',
        lobbyName: 'Office Scrim',
        hostName: 'Viper',
        mapId: 'de_mirage',
        mode: 'competitive',
        botMode: 'pvp_only',
        teamSize: 5,
        botsPerTeam: 0,
        playerCount: 2,
        maxPlayers: 10,
        phase: 'lobby',
        port: 8085,
        clientPort: 3000,
        hostnameLocal: 'viper-mac.local',
      },
      '192.168.1.42',
      3
    );

    expect(selectPreferredServerEntry(loopbackEntry, lanEntry).ip).toBe('192.168.1.42');
    expect(selectPreferredServerEntry(loopbackEntry, lanEntry).wsUrl).toBe(
      'ws://192.168.1.42:8085'
    );
    expect(selectPreferredServerEntry(lanEntry, loopbackEntry).ip).toBe('192.168.1.42');
  });

  it('performs full UDP discovery round-trip on ephemeral UDP port 0', async () => {
    const responder = createDiscoveryResponder({
      udpPort: 0,
      getPayload: () => ({
        serverId: 'srv_roundtrip',
        lobbyName: 'Basement LAN 5v5',
        hostName: 'Nova',
        mapId: 'de_temple',
        mode: 'deathmatch',
        botMode: 'fill_teams',
        teamSize: 4,
        botsPerTeam: 2,
        playerCount: 3,
        maxPlayers: 8,
        phase: 'lobby',
        port: 8085,
        clientPort: 3000,
        hostnameLocal: 'nova-laptop.local',
      }),
    });

    try {
      const status = await responder.ready;
      expect(status.error).toBeNull();
      expect(responder.port).toBeGreaterThan(0);

      const found = await discoverLanServers({
        udpPort: responder.port,
        timeoutMs: 180,
        extraTargets: ['127.0.0.1'],
      });

      const match = found.find((s) => s.serverId === 'srv_roundtrip');
      expect(match).toBeDefined();
      expect(match).toMatchObject({
        serverId: 'srv_roundtrip',
        lobbyName: 'Basement LAN 5v5',
        hostName: 'Nova',
        mapId: 'de_temple',
        mode: 'deathmatch',
        botMode: 'fill_teams',
        teamSize: 4,
        botsPerTeam: 2,
        playerCount: 3,
        maxPlayers: 8,
        phase: 'lobby',
        port: 8085,
        clientPort: 3000,
        hostnameLocal: 'nova-laptop.local',
      });
      expect(match.hostPort).toBe(`${match.ip}:8085`);
      expect(match.wsUrl).toBe(`ws://${match.ip}:8085`);
      expect(match.pingMs).toBeGreaterThanOrEqual(0);
    } finally {
      await responder.close();
    }
  });
});

describe('LAN Server Lobby Settings & HTTP /lobby Endpoint', () => {
  it('sanitizeLobbySettings enforces strict server-side bounds, enums, and strips unknown keys', () => {
    const sanitized = sanitizeLobbySettings(
      {
        lobbyName: '   A Very Long Tactical Lobby Name That Exceeds Thirty Two Characters   ',
        mode: 'armsRace',
        mapId: 'fy_aimyard',
        botMode: 'custom_bots',
        teamSize: 99,
        botsPerTeam: -4,
        difficulty: 'elite',
        mrFormat: 12,
        dmTargetKills: 50,
        startMoney: 16000,
        freezeDuration: 3,
        roundTime: 60,
        friendlyFire: true,
        allowMidMatchJoin: false,
        injectedEvilKey: 'hack',
      },
      DEFAULT_LOBBY_SETTINGS
    );

    expect(sanitized).toEqual({
      lobbyName: 'A Very Long Tactical Lobby Name',
      mode: 'armsRace',
      mapId: 'fy_aimyard',
      botMode: 'custom_bots',
      teamSize: 5,
      botsPerTeam: 0,
      difficulty: 'elite',
      mrFormat: 12,
      dmTargetKills: 50,
      startMoney: 16000,
      freezeDuration: 3,
      roundTime: 60,
      friendlyFire: true,
      allowMidMatchJoin: false,
    });
    expect(sanitized.injectedEvilKey).toBeUndefined();

    // Invalid enum / numeric values leave current values intact
    const rejected = sanitizeLobbySettings(
      {
        lobbyName: '   ',
        mode: 'invalid_mode',
        mapId: 'de_unknown',
        botMode: 'aimbot',
        difficulty: 'godlike',
        mrFormat: 7,
        dmTargetKills: 999,
        startMoney: 1234,
        freezeDuration: 99,
        roundTime: 45,
        friendlyFire: 'yes',
        allowMidMatchJoin: 0,
      },
      sanitized
    );
    expect(rejected).toEqual(sanitized);
  });

  it('serves GET /lobby with full lobby snapshot while preserving exact 9-key GET /info', async () => {
    const server = createLanServer({
      getIps: () => ['192.168.1.88'],
      enableDiscovery: true,
      discoveryPort: 0,
      serverId: 'srv_http_test',
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const { port } = server.address();
      const infoRes = await httpGetJson(port, '/info');
      expect(infoRes.statusCode).toBe(200);
      expect(Object.keys(infoRes.json).sort()).toEqual([
        'hostPort',
        'ips',
        'localWsUrl',
        'players',
        'port',
        'primaryIp',
        'service',
        'status',
        'wsUrl',
      ]);

      const lobbyRes = await httpGetJson(port, '/lobby');
      expect(lobbyRes.statusCode).toBe(200);
      expect(lobbyRes.headers['access-control-allow-origin']).toBe('*');
      expect(lobbyRes.json.port).toBe(port);
      expect(typeof lobbyRes.json.hostnameLocal).toBe('string');
      expect(lobbyRes.json.lobby).toMatchObject({
        serverId: 'srv_http_test',
        hostId: null,
        phase: 'lobby',
        countdown: 0,
        settings: DEFAULT_LOBBY_SETTINGS,
        players: [],
        matchState: null,
      });

      // Live discovery responder on server replies with matching lobby info
      const discoveryStatus = await server.discoveryReady;
      expect(discoveryStatus?.port).toBeGreaterThan(0);
      const found = await discoverLanServers({
        udpPort: server.discoveryResponder.port,
        timeoutMs: 160,
        extraTargets: ['127.0.0.1'],
      });
      const entry = found.find((s) => s.serverId === 'srv_http_test');
      expect(entry).toBeDefined();
      expect(entry.port).toBe(port);
      expect(entry.mode).toBe('competitive');
      expect(entry.botMode).toBe('pvp_only');
    } finally {
      await closeServerCleanly(server);
    }
  });
});

describe('Authoritative LAN Lobby Protocol & Match Relays', () => {
  it('assigns host, migrates host on disconnect, balances default teams, and enforces host-only actions', async () => {
    const server = createLanServer({ getIps: () => ['127.0.0.1'], countdownSeconds: 0 });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    const opened = [];
    try {
      const { port } = server.address();

      // Client 1 connects -> becomes host on CT slot 0
      const host = await connectRawWs(port);
      opened.push(host);
      const welcomeHost = await host.waitFor((m) => m.type === 'welcome');
      expect(welcomeHost.isHost).toBe(true);
      expect(welcomeHost.team).toBe('CT');
      expect(welcomeHost.lobby.hostId).toBe(welcomeHost.id);
      expect(welcomeHost.lobby.players[0].spawnSlot).toBe(0);

      // Host sends hello -> auto-names lobby from default
      const m1 = host.mark();
      host.send({ type: 'hello', name: 'Viper' });
      const afterHello = await host.waitFor((m) => m.type === 'lobby_state', { fromIndex: m1 });
      expect(afterHello.lobby.settings.lobbyName).toBe("Viper's Lobby");

      // Client 2 connects -> guest on T slot 0 (balanced!)
      const guest = await connectRawWs(port);
      opened.push(guest);
      const welcomeGuest = await guest.waitFor((m) => m.type === 'welcome');
      expect(welcomeGuest.isHost).toBe(false);
      expect(welcomeGuest.team).toBe('T');
      expect(welcomeGuest.lobby.players).toHaveLength(2);

      // Guest attempts host-only update_settings -> rejected with lobby_error
      const gm1 = guest.mark();
      guest.send({ type: 'update_settings', settings: { mapId: 'de_mirage' } });
      const errMsg = await guest.waitFor((m) => m.type === 'lobby_error', { fromIndex: gm1 });
      expect(errMsg.code).toBe('HOST_ONLY');
      expect(errMsg.action).toBe('update_settings');

      // Host updates settings -> sanitized & broadcast to both clients
      const gm2 = guest.mark();
      host.send({
        type: 'update_settings',
        settings: {
          lobbyName: 'Friday Scrim',
          mapId: 'de_mirage',
          botMode: 'fill_teams',
          teamSize: 4,
          mrFormat: 12,
          friendlyFire: true,
        },
      });
      const updated = await guest.waitFor((m) => m.type === 'lobby_state', { fromIndex: gm2 });
      expect(updated.lobby.settings).toMatchObject({
        lobbyName: 'Friday Scrim',
        mapId: 'de_mirage',
        botMode: 'fill_teams',
        teamSize: 4,
        mrFormat: 12,
        friendlyFire: true,
      });

      // Guest updates profile, switches teams, toggles ready, and sends lobby chat
      const hm1 = host.mark();
      guest.send({ type: 'set_profile', name: 'Ghost' });
      const peerRenamed = await host.waitFor(
        (m) => m.type === 'peer_info' && m.id === welcomeGuest.id && m.name === 'Ghost',
        { fromIndex: hm1 }
      );
      expect(peerRenamed.name).toBe('Ghost');

      const hm2 = host.mark();
      guest.send({ type: 'select_team', team: 'CT' });
      const afterTeam = await host.waitFor(
        (m) =>
          m.type === 'lobby_state' &&
          m.lobby.players.find((p) => p.id === welcomeGuest.id)?.team === 'CT',
        { fromIndex: hm2 }
      );
      const guestEntry = afterTeam.lobby.players.find((p) => p.id === welcomeGuest.id);
      expect(guestEntry.spawnSlot).toBe(1);

      const hm3 = host.mark();
      guest.send({ type: 'set_ready', ready: true });
      const afterReady = await host.waitFor(
        (m) =>
          m.type === 'lobby_state' &&
          m.lobby.players.find((p) => p.id === welcomeGuest.id)?.ready === true,
        { fromIndex: hm3 }
      );
      expect(afterReady.lobby.players.find((p) => p.id === welcomeGuest.id).ready).toBe(true);

      const gmChat = guest.mark();
      const hmChat = host.mark();
      guest.send({ type: 'lobby_chat', text: 'glhf everyone!' });
      const chatOnGuest = await guest.waitFor((m) => m.type === 'lobby_chat', {
        fromIndex: gmChat,
      });
      const chatOnHost = await host.waitFor((m) => m.type === 'lobby_chat', { fromIndex: hmChat });
      expect(chatOnGuest.fromName).toBe('Ghost');
      expect(chatOnGuest.text).toBe('glhf everyone!');
      expect(chatOnHost.fromId).toBe(welcomeGuest.id);

      // Host disconnects -> host automatically migrates to Guest!
      const gmMigrate = guest.mark();
      await host.close();
      const migrated = await guest.waitFor(
        (m) => m.type === 'lobby_state' && m.lobby.hostId === welcomeGuest.id,
        { fromIndex: gmMigrate }
      );
      expect(migrated.lobby.hostId).toBe(welcomeGuest.id);
      expect(migrated.lobby.players).toHaveLength(1);
      expect(migrated.lobby.players[0].isHost).toBe(true);

      // Migrated host can now update settings cleanly
      const gmNewHost = guest.mark();
      guest.send({ type: 'update_settings', settings: { mapId: 'de_temple' } });
      const newHostState = await guest.waitFor((m) => m.type === 'lobby_state', {
        fromIndex: gmNewHost,
      });
      expect(newHostState.lobby.settings.mapId).toBe('de_temple');
    } finally {
      await closeServerCleanly(server, opened);
    }
  });

  it('balances teams via balance_teams while keeping spectators untouched', async () => {
    const server = createLanServer({ getIps: () => ['127.0.0.1'], countdownSeconds: 0 });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    const opened = [];
    try {
      const { port } = server.address();
      const p1 = await connectRawWs(port);
      const p2 = await connectRawWs(port);
      const p3 = await connectRawWs(port);
      const p4 = await connectRawWs(port);
      opened.push(p1, p2, p3, p4);

      const w1 = await p1.waitFor((m) => m.type === 'welcome');
      const w2 = await p2.waitFor((m) => m.type === 'welcome');
      const w3 = await p3.waitFor((m) => m.type === 'welcome');
      const w4 = await p4.waitFor((m) => m.type === 'welcome');

      // Stack p1, p2, p3 onto CT and put p4 on SPEC
      p2.send({ type: 'select_team', team: 'CT' });
      p3.send({ type: 'select_team', team: 'CT' });
      p4.send({ type: 'select_team', team: 'SPEC' });

      await p1.waitFor(
        (m) =>
          m.type === 'lobby_state' &&
          m.lobby.players.filter((p) => p.team === 'CT').length === 3 &&
          m.lobby.players.find((p) => p.id === w4.id)?.team === 'SPEC'
      );

      // Guest p2 cannot call balance_teams
      const p2Mark = p2.mark();
      p2.send({ type: 'balance_teams' });
      const err = await p2.waitFor((m) => m.type === 'lobby_error', { fromIndex: p2Mark });
      expect(err.action).toBe('balance_teams');

      // Host p1 balances teams -> 2 CT, 1 T, 1 SPEC
      const p1Mark = p1.mark();
      p1.send({ type: 'balance_teams' });
      const balanced = await p1.waitFor((m) => m.type === 'lobby_state', { fromIndex: p1Mark });
      const ctPlayers = balanced.lobby.players.filter((p) => p.team === 'CT');
      const tPlayers = balanced.lobby.players.filter((p) => p.team === 'T');
      const specPlayers = balanced.lobby.players.filter((p) => p.team === 'SPEC');

      expect(ctPlayers).toHaveLength(2);
      expect(tPlayers).toHaveLength(1);
      expect(specPlayers).toHaveLength(1);
      expect(specPlayers[0].id).toBe(w4.id);
      expect(specPlayers[0].spawnSlot).toBe(-1);
      expect(ctPlayers.map((p) => p.spawnSlot).sort()).toEqual([0, 1]);
      expect(tPlayers.map((p) => p.spawnSlot)).toEqual([0]);
      expect([w1.id, w2.id, w3.id]).toContain(tPlayers[0].id);
    } finally {
      await closeServerCleanly(server, opened);
    }
  });

  it('runs countdown -> match_start -> match relays -> return_to_lobby and delivers late-join matchState', async () => {
    const server = createLanServer({
      getIps: () => ['127.0.0.1'],
      countdownSeconds: 2,
      countdownIntervalMs: 25,
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    const opened = [];
    try {
      const { port } = server.address();
      const host = await connectRawWs(port);
      const guestA = await connectRawWs(port);
      const guestB = await connectRawWs(port);
      opened.push(host, guestA, guestB);

      const wHost = await host.waitFor((m) => m.type === 'welcome');
      const wGuestA = await guestA.waitFor((m) => m.type === 'welcome');
      const wGuestB = await guestB.waitFor((m) => m.type === 'welcome');

      host.send({ type: 'hello', name: 'HostAce', team: 'CT' });
      guestA.send({ type: 'hello', name: 'GuestOne', team: 'T' });
      guestB.send({ type: 'hello', name: 'GuestTwo', team: 'CT' });
      guestA.send({ type: 'set_ready', ready: true });

      await host.waitFor(
        (m) =>
          m.type === 'lobby_state' &&
          m.lobby.players.find((p) => p.id === wGuestA.id)?.ready === true
      );

      // Launch with 2-tick fast countdown -> lobby_countdown(2) -> lobby_countdown(1) -> match_start
      const startMark = guestA.mark();
      host.send({ type: 'launch_match' });

      const tick2 = await guestA.waitFor((m) => m.type === 'lobby_countdown' && m.seconds === 2, {
        fromIndex: startMark,
      });
      expect(tick2.seconds).toBe(2);

      const tick1 = await guestA.waitFor((m) => m.type === 'lobby_countdown' && m.seconds === 1, {
        fromIndex: startMark,
      });
      expect(tick1.seconds).toBe(1);

      const matchStart = await guestA.waitFor((m) => m.type === 'match_start', {
        fromIndex: startMark,
      });
      expect(matchStart.hostId).toBe(wHost.id);
      expect(matchStart.roundNumber).toBe(1);
      expect(matchStart.players).toHaveLength(3);
      expect(matchStart.players.every((p) => p.kills === 0 && p.deaths === 0)).toBe(true);

      // Host sends match_sync -> guestA receives it AND server stores lobby.matchState
      const syncMark = guestA.mark();
      host.send({
        type: 'match_sync',
        phase: 'live',
        phaseTimer: 92.5,
        roundNumber: 3,
        halfSwapped: false,
        score: { CT: 2, T: 0 },
      });
      const synced = await guestA.waitFor((m) => m.type === 'match_sync', { fromIndex: syncMark });
      expect(synced.roundNumber).toBe(3);
      expect(synced.score).toEqual({ CT: 2, T: 0 });

      // Late-joiner connects while playing (allowMidMatchJoin: true) -> gets phase:'playing' + matchState
      const lateJoiner = await connectRawWs(port);
      opened.push(lateJoiner);
      const wLate = await lateJoiner.waitFor((m) => m.type === 'welcome');
      expect(wLate.lobby.phase).toBe('playing');
      expect(wLate.lobby.matchState).toMatchObject({
        phase: 'live',
        roundNumber: 3,
        score: { CT: 2, T: 0 },
      });
      expect(wLate.team).toBe('T');

      // GuestA sends hit_bot -> routed ONLY to host socket with fromId/fromName/fromTeam
      const hostHitMark = host.mark();
      guestA.send({
        type: 'hit_bot',
        botId: 'bot_ct_1',
        weaponId: 'ak47',
        damage: 36,
        armorDamage: 8,
        isHeadshot: false,
      });
      const hitOnHost = await host.waitFor((m) => m.type === 'hit_bot', { fromIndex: hostHitMark });
      expect(hitOnHost).toMatchObject({
        type: 'hit_bot',
        botId: 'bot_ct_1',
        damage: 36,
        fromId: wGuestA.id,
        fromName: 'GuestOne',
        fromTeam: 'T',
      });
      // GuestB must NOT receive hit_bot
      expect(guestB.messages.some((m) => m.type === 'hit_bot')).toBe(false);

      // Host sends bot_hit_ack -> routed directly to guestA (targetClientId)
      const ackMark = guestA.mark();
      host.send({
        type: 'bot_hit_ack',
        targetClientId: wGuestA.id,
        botId: 'bot_ct_1',
        remainingHp: 64,
        killed: false,
      });
      const ack = await guestA.waitFor((m) => m.type === 'bot_hit_ack', { fromIndex: ackMark });
      expect(ack.remainingHp).toBe(64);
      expect(guestB.messages.some((m) => m.type === 'bot_hit_ack')).toBe(false);

      // Host relays bots_sync & bot_shoot to guests
      const botsMark = guestA.mark();
      host.send({ type: 'bots_sync', bots: [{ id: 'bot_ct_1', team: 'CT', hp: 64, alive: true }] });
      const botsMsg = await guestA.waitFor((m) => m.type === 'bots_sync', { fromIndex: botsMark });
      expect(botsMsg.bots).toHaveLength(1);

      const shootMark = guestA.mark();
      host.send({ type: 'bot_shoot', botId: 'bot_ct_1', weaponId: 'm4a1s' });
      const botShootMsg = await guestA.waitFor((m) => m.type === 'bot_shoot', {
        fromIndex: shootMark,
      });
      expect(botShootMsg.botId).toBe('bot_ct_1');

      // Shared relays: player_killed (updates K/D/A), bomb_event, grenade_throw
      const killMark = host.mark();
      guestA.send({
        type: 'player_killed',
        killerId: wGuestA.id,
        victimId: wGuestB.id,
        assistId: wLate.id,
        killerTeam: 'T',
        victimTeam: 'CT',
        weaponId: 'ak47',
        isHeadshot: true,
      });
      const killRelay = await host.waitFor((m) => m.type === 'player_killed', {
        fromIndex: killMark,
      });
      expect(killRelay.weaponId).toBe('ak47');
      const postKillLobby = await host.waitFor(
        (m) =>
          m.type === 'lobby_state' && m.lobby.players.find((p) => p.id === wGuestA.id)?.kills === 1,
        { fromIndex: killMark }
      );
      expect(postKillLobby.lobby.players.find((p) => p.id === wGuestB.id)).toMatchObject({
        deaths: 1,
        alive: false,
      });
      expect(postKillLobby.lobby.players.find((p) => p.id === wLate.id).assists).toBe(1);

      const bombMark = guestB.mark();
      guestA.send({ type: 'bomb_event', event: 'planted', site: 'A', pos: { x: 10, y: 0, z: -5 } });
      const bombMsg = await guestB.waitFor((m) => m.type === 'bomb_event', { fromIndex: bombMark });
      expect(bombMsg).toMatchObject({
        type: 'bomb_event',
        event: 'planted',
        site: 'A',
        actorId: wGuestA.id,
      });

      const nadeMark = guestB.mark();
      guestA.send({
        type: 'grenade_throw',
        grenadeType: 'smoke',
        origin: { x: 1, y: 1.5, z: 2 },
        velocity: { x: 0, y: 4, z: -12 },
      });
      const nadeMsg = await guestB.waitFor((m) => m.type === 'grenade_throw', {
        fromIndex: nadeMark,
      });
      expect(nadeMsg).toMatchObject({
        type: 'grenade_throw',
        grenadeType: 'smoke',
        ownerId: wGuestA.id,
        ownerTeam: 'T',
      });

      // Host sends round_start & round_end (MVP tracking) -> relayed to guests
      const roundMark = guestA.mark();
      host.send({ type: 'round_start', roundNumber: 4, score: { CT: 2, T: 1 } });
      const rs = await guestA.waitFor((m) => m.type === 'round_start', { fromIndex: roundMark });
      expect(rs.roundNumber).toBe(4);

      const reMark = guestA.mark();
      host.send({
        type: 'round_end',
        roundNumber: 4,
        winner: 'T',
        mvpId: wGuestA.id,
        score: { CT: 2, T: 2 },
      });
      const re = await guestA.waitFor((m) => m.type === 'round_end', { fromIndex: reMark });
      expect(re.winner).toBe('T');
      expect(server.getLobbySnapshot().players.find((p) => p.id === wGuestA.id).mvps).toBe(1);

      // Host sends match_end -> phase becomes 'ended'
      const endMark = guestA.mark();
      host.send({ type: 'match_end', matchWinner: 'T', score: { CT: 2, T: 7 } });
      const endedState = await guestA.waitFor(
        (m) => m.type === 'lobby_state' && m.lobby.phase === 'ended',
        { fromIndex: endMark }
      );
      expect(endedState.lobby.phase).toBe('ended');

      // Host sends return_to_lobby -> resets phase, matchState, and ready flags
      const returnMark = guestA.mark();
      host.send({ type: 'return_to_lobby' });
      const retMsg = await guestA.waitFor((m) => m.type === 'return_to_lobby', {
        fromIndex: returnMark,
      });
      expect(retMsg.lobby.phase).toBe('lobby');
      expect(retMsg.lobby.matchState).toBeNull();
      expect(retMsg.lobby.players.every((p) => p.ready === false)).toBe(true);
    } finally {
      await closeServerCleanly(server, opened);
    }
  });

  it('assigns late joiners to SPEC when allowMidMatchJoin is false and supports skipCountdown', async () => {
    const server = createLanServer({ getIps: () => ['127.0.0.1'], countdownSeconds: 3 });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    const opened = [];
    try {
      const { port } = server.address();
      const host = await connectRawWs(port);
      opened.push(host);
      await host.waitFor((m) => m.type === 'welcome');

      host.send({ type: 'update_settings', settings: { allowMidMatchJoin: false } });
      await host.waitFor(
        (m) => m.type === 'lobby_state' && m.lobby.settings.allowMidMatchJoin === false
      );

      // Immediate launch with skipCountdown: true
      const mLaunch = host.mark();
      host.send({ type: 'launch_match', skipCountdown: true });
      const matchStart = await host.waitFor((m) => m.type === 'match_start', {
        fromIndex: mLaunch,
      });
      expect(matchStart.roundNumber).toBe(1);

      // Late joiner joins while allowMidMatchJoin is false -> placed in SPEC
      const late = await connectRawWs(port);
      opened.push(late);
      const wLate = await late.waitFor((m) => m.type === 'welcome');
      expect(wLate.team).toBe('SPEC');
      expect(wLate.lobby.phase).toBe('playing');
    } finally {
      await closeServerCleanly(server, opened);
    }
  });

  it('vite.config.js registers lanDiscoveryPlugin for dev and preview GET /api/lan/discover', async () => {
    const plugin = (viteConfig.plugins || []).find((p) => p && p.name === '3jsaim-lan-discovery');
    expect(plugin).toBeDefined();
    expect(typeof plugin.configureServer).toBe('function');
    expect(typeof plugin.configurePreviewServer).toBe('function');

    const routes = [];
    const mockServer = {
      middlewares: {
        use: (route, handler) => routes.push({ route, handler }),
      },
    };
    plugin.configureServer(mockServer);
    expect(routes).toHaveLength(1);
    expect(routes[0].route).toBe('/api/lan/discover');

    const headers = {};
    let body = '';
    const res = {
      statusCode: 0,
      setHeader: (k, v) => {
        headers[k.toLowerCase()] = v;
      },
      end: (chunk) => {
        body += chunk || '';
      },
    };
    await routes[0].handler({ method: 'GET', url: '/' }, res, () => {});
    expect(res.statusCode).toBe(200);
    expect(headers['content-type']).toBe('application/json');
    expect(headers['cache-control']).toBe('no-store');
    const parsed = JSON.parse(body);
    expect(Array.isArray(parsed.servers)).toBe(true);
  });

  it('handles coalesced upgrade head frames, RFC 6455 Ping->Pong, fragmented text frames, and never drops critical round events during high-rate firefight bursts', async () => {
    const server = createLanServer({ getIps: () => ['127.0.0.1'], countdownSeconds: 0 });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    const opened = [];
    const buildMaskedRawFrame = ({ fin = true, opcode = 0x1, payload }) => {
      const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
      const mask = Buffer.from([0x12, 0x34, 0x56, 0x78]);
      const b0 = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
      let header;
      if (buf.length < 126) {
        header = Buffer.alloc(6);
        header[0] = b0;
        header[1] = 0x80 | buf.length;
        mask.copy(header, 2);
      } else {
        header = Buffer.alloc(8);
        header[0] = b0;
        header[1] = 0x80 | 126;
        header.writeUInt16BE(buf.length, 2);
        mask.copy(header, 4);
      }
      const masked = Buffer.alloc(buf.length);
      for (let i = 0; i < buf.length; i++) {
        masked[i] = buf[i] ^ mask[i % 4];
      }
      return Buffer.concat([header, masked]);
    };

    try {
      const { port } = server.address();

      // 1. Coalesced upgrade request + hello frame sent in one TCP write -> server must process head!
      const host = await new Promise((resolve, reject) => {
        const socket = net.createConnection({ host: '127.0.0.1', port });
        const messages = [];
        const pongs = [];
        const waiters = [];
        let upgraded = false;
        let rxBuf = Buffer.alloc(0);

        const pushMsg = (msg) => {
          const idx = messages.length;
          messages.push(msg);
          for (let i = waiters.length - 1; i >= 0; i--) {
            const w = waiters[i];
            if (idx >= w.fromIndex && w.pred(msg)) {
              waiters.splice(i, 1);
              clearTimeout(w.timer);
              w.resolve(msg);
            }
          }
        };

        socket.on('error', reject);
        socket.on('connect', () => {
          const key = crypto.randomBytes(16).toString('base64');
          const upgradeReq = Buffer.from(
            [
              'GET / HTTP/1.1',
              `Host: 127.0.0.1:${port}`,
              'Upgrade: websocket',
              'Connection: Upgrade',
              `Sec-WebSocket-Key: ${key}`,
              'Sec-WebSocket-Version: 13',
              '\r\n',
            ].join('\r\n'),
            'utf8'
          );
          const helloFrame = buildMaskedRawFrame({
            fin: true,
            opcode: 0x1,
            payload: JSON.stringify({ type: 'hello', name: 'CoalescedHost' }),
          });
          socket.write(Buffer.concat([upgradeReq, helloFrame]));
        });

        socket.on('data', (chunk) => {
          rxBuf = Buffer.concat([rxBuf, chunk]);
          if (!upgraded) {
            const headerEnd = rxBuf.indexOf('\r\n\r\n');
            if (headerEnd === -1) {
              return;
            }
            upgraded = true;
            rxBuf = rxBuf.subarray(headerEnd + 4);
            resolve({
              socket,
              messages,
              pongs,
              mark: () => messages.length,
              send: (obj) => sendMaskedTextFrame(socket, obj),
              waitFor: (pred, { fromIndex = 0, timeoutMs = 2000 } = {}) => {
                for (let i = fromIndex; i < messages.length; i++) {
                  if (pred(messages[i])) {
                    return Promise.resolve(messages[i]);
                  }
                }
                return new Promise((res, rej) => {
                  const entry = { pred, fromIndex, resolve: res, timer: null };
                  entry.timer = setTimeout(() => {
                    const idx = waiters.indexOf(entry);
                    if (idx !== -1) {
                      waiters.splice(idx, 1);
                    }
                    rej(new Error('Timed out waiting for WS message'));
                  }, timeoutMs);
                  waiters.push(entry);
                });
              },
              close: () =>
                new Promise((res) => {
                  if (socket.destroyed) {
                    res();
                    return;
                  }
                  socket.once('close', () => res());
                  socket.destroy();
                }),
            });
          }

          while (rxBuf.length >= 2) {
            const opcode = rxBuf[0] & 0x0f;
            let len = rxBuf[1] & 0x7f;
            let offset = 2;
            if (len === 126) {
              if (rxBuf.length < 4) {
                break;
              }
              len = rxBuf.readUInt16BE(2);
              offset = 4;
            } else if (len === 127) {
              if (rxBuf.length < 10) {
                break;
              }
              len = Number(rxBuf.readBigUInt64BE(2));
              offset = 10;
            }
            if (rxBuf.length < offset + len) {
              break;
            }
            const payload = rxBuf.subarray(offset, offset + len);
            rxBuf = rxBuf.subarray(offset + len);
            if (opcode === 0x1) {
              pushMsg(JSON.parse(payload.toString('utf8')));
            } else if (opcode === 0x0a) {
              pongs.push(payload.toString('utf8'));
            }
          }
        });
      });
      opened.push(host);

      // Coalesced hello must have renamed the host cleanly
      const renamedLobby = await host.waitFor(
        (m) => m.type === 'lobby_state' && m.lobby.players.some((p) => p.name === 'CoalescedHost')
      );
      expect(renamedLobby.lobby.players[0].name).toBe('CoalescedHost');

      // 2. Client Ping (0x9) -> Server responds Pong (0xA) with exact payload!
      host.socket.write(buildMaskedRawFrame({ fin: true, opcode: 0x9, payload: 'ping42' }));
      await new Promise((r) => setTimeout(r, 80));
      expect(host.pongs).toContain('ping42');

      // 3. Fragmented text frame (FIN=0 opcode=0x1, followed by FIN=1 opcode=0x0) -> reassembled cleanly!
      const fragJson = JSON.stringify({
        type: 'update_settings',
        settings: { botMode: 'fill_teams', teamSize: 4 },
      });
      const splitIdx = Math.floor(fragJson.length / 2);
      const frag1 = buildMaskedRawFrame({
        fin: false,
        opcode: 0x1,
        payload: fragJson.slice(0, splitIdx),
      });
      const frag2 = buildMaskedRawFrame({
        fin: true,
        opcode: 0x0,
        payload: fragJson.slice(splitIdx),
      });
      const mFrag = host.mark();
      host.socket.write(frag1);
      host.socket.write(frag2);
      const updated = await host.waitFor(
        (m) =>
          m.type === 'lobby_state' &&
          m.lobby.settings.botMode === 'fill_teams' &&
          m.lobby.settings.teamSize === 4,
        { fromIndex: mFrag }
      );
      expect(updated.lobby.settings.teamSize).toBe(4);

      // 4. High-rate firefight burst (>120 bot_shoot packets in <50ms) + critical round_end/round_start -> NEVER dropped!
      const guest = await connectRawWs(port);
      opened.push(guest);
      await guest.waitFor((m) => m.type === 'welcome');
      host.send({ type: 'launch_match', skipCountdown: true });
      await guest.waitFor((m) => m.type === 'match_start');

      const gMark = guest.mark();
      for (let i = 0; i < 120; i++) {
        host.send({
          type: 'bot_shoot',
          botId: 'bot_ct_0',
          weaponId: 'm4a4',
          origin: { x: 0, y: 1.5, z: 0 },
          end: { x: 0, y: 1.5, z: 10 },
        });
      }
      host.send({
        type: 'round_end',
        winnerTeam: 'CT',
        reason: 'elimination',
        score: { CT: 1, T: 0 },
      });
      host.send({
        type: 'round_start',
        roundNumber: 2,
        phase: 'freeze',
        phaseTimer: 6,
        score: { CT: 1, T: 0 },
      });

      const guestRoundEnd = await guest.waitFor((m) => m.type === 'round_end', {
        fromIndex: gMark,
      });
      const guestRoundStart = await guest.waitFor(
        (m) => m.type === 'round_start' && m.roundNumber === 2,
        { fromIndex: gMark }
      );
      expect(guestRoundEnd.winnerTeam).toBe('CT');
      expect(guestRoundStart.roundNumber).toBe(2);
    } finally {
      await closeServerCleanly(server, opened);
    }
  });
});
