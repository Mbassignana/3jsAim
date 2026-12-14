import { Buffer } from 'buffer';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import net from 'net';
import os from 'os';
import path from 'path';

import { describe, it, expect } from 'vitest';

import { parseDedicatedCliArgs } from '../../../scripts/dedicated-server.js';
import { discoverLanServers } from '../../../server/lan-discovery.js';
import { createLanServer } from '../../../server/lan-server.js';

function httpRequest({ port, urlPath = '/info', method = 'GET', headers = {} }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers,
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
            body,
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
  const mask = Buffer.from([0x19, 0x37, 0x5b, 0x7d]);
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

function connectRawWs(port, { urlPath = '/', headers = {} } = {}) {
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
      const extraHeaders = Object.entries(headers).map(([k, v]) => `${k}: ${v}`);
      socket.write(
        [
          `GET ${urlPath} HTTP/1.1`,
          `Host: 127.0.0.1:${port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
          ...extraHeaders,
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
        const statusLine = rxBuf.subarray(0, headerEnd).toString('utf8').split('\r\n')[0];
        if (!statusLine.includes('101')) {
          const codeMatch = /HTTP\/1\.1\s+(\d+)/.exec(statusLine);
          const statusCode = codeMatch ? Number(codeMatch[1]) : 400;
          socket.destroy();
          const err = new Error(`WebSocket upgrade rejected: ${statusLine}`);
          err.statusCode = statusCode;
          reject(err);
          return;
        }
        upgraded = true;
        rxBuf = rxBuf.subarray(headerEnd + 4);
        resolve({
          socket,
          messages,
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
                  const seen = messages.slice(fromIndex).map((m) => m.type);
                  rej(new Error(`Timed out waiting for WS message; seen: [${seen.join(', ')}]`));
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

describe('Dedicated 24/7 Server Live WS Integration', () => {
  it('replaces NPC on human drop-in, swaps NPC on team switch, handles hit_bot ack, and backfills NPC on disconnect', async () => {
    const server = createLanServer({
      getIps: () => ['127.0.0.1'],
      dedicated: true,
      lobbyName: 'Mac mini 24/7',
      dedicatedTickRate: 10,
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    const opened = [];
    try {
      const { port } = server.address();

      // Starts with 5 CT + 5 T = 10 NPCs with 0 humans
      expect(server.engine.getBotsSnapshot()).toHaveLength(10);

      // Human 1 drops in -> balanced onto CT, replaces 1 CT NPC -> 9 NPCs total
      const p1 = await connectRawWs(port);
      opened.push(p1);
      const w1 = await p1.waitFor((m) => m.type === 'welcome');
      expect(w1.isDedicated).toBe(true);
      expect(w1.isHost).toBe(false);
      expect(w1.team).toBe('CT');
      expect(w1.bots).toHaveLength(9);
      expect(w1.matchState.mapId).toBe('de_dustline');
      expect(w1.spawnPos).toBeDefined();
      expect(typeof w1.aliveNow).toBe('boolean');
      expect(w1.lobby.isDedicated).toBe(true);
      expect(w1.lobby.mapRotation).toEqual(['de_dustline', 'de_temple', 'de_mirage']);

      // Human 2 drops in -> balanced onto T, replaces 1 T NPC -> 8 NPCs total (4 CT, 4 T)
      const p2 = await connectRawWs(port);
      opened.push(p2);
      const w2 = await p2.waitFor((m) => m.type === 'welcome');
      expect(w2.team).toBe('T');
      expect(w2.bots).toHaveLength(8);
      expect(w2.bots.filter((b) => b.team === 'CT')).toHaveLength(4);
      expect(w2.bots.filter((b) => b.team === 'T')).toHaveLength(4);

      // Human 1 hits an enemy T bot -> receives authoritative bot_hit_ack
      const enemyBot = w2.bots.find((b) => b.team === 'T' && b.alive);
      expect(enemyBot).toBeDefined();
      const ackMark = p1.mark();
      p1.send({
        type: 'hit_bot',
        botId: enemyBot.id,
        weaponId: 'ak47',
        damage: 42,
        armorDamage: 0,
        isHeadshot: false,
      });
      const ack = await p1.waitFor((m) => m.type === 'bot_hit_ack' && m.botId === enemyBot.id, {
        fromIndex: ackMark,
      });
      expect(ack.ok).toBe(true);
      expect(ack.remainingHp).toBeLessThan(100);

      // Human 1 switches to SPEC -> CT immediately backfills 1 NPC -> 9 NPCs total (5 CT, 4 T)
      const specMark = p2.mark();
      p1.send({ type: 'select_team', team: 'SPEC' });
      const botsAfterSpec = await p2.waitFor((m) => m.type === 'bots_sync' && m.bots.length === 9, {
        fromIndex: specMark,
      });
      expect(botsAfterSpec.bots.filter((b) => b.team === 'CT')).toHaveLength(5);
      expect(botsAfterSpec.bots.filter((b) => b.team === 'T')).toHaveLength(4);

      // Human 2 disconnects -> T immediately backfills 1 NPC -> 10 NPCs total (5 CT, 5 T)
      const dropMark = p1.mark();
      await p2.close();
      const botsAfterDrop = await p1.waitFor(
        (m) => m.type === 'bots_sync' && m.bots.length === 10,
        { fromIndex: dropMark }
      );
      expect(botsAfterDrop.bots.filter((b) => b.team === 'CT')).toHaveLength(5);
      expect(botsAfterDrop.bots.filter((b) => b.team === 'T')).toHaveLength(5);
    } finally {
      await closeServerCleanly(server, opened);
    }
  });

  it('enforces WAN token auth on proxied cf-connecting-ip, bypasses LAN, and never leaks wanInviteUrl to unauthenticated WAN', async () => {
    const token = 'top_secret_wan_token_99';
    const server = createLanServer({
      getIps: () => ['192.168.1.50'],
      dedicated: true,
      requireWanToken: true,
      accessToken: token,
      dedicatedTickRate: 10,
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    const opened = [];
    try {
      const { port } = server.address();
      const published = server.setWanUrl('https://mac-mini-arena.trycloudflare.com');
      expect(published).toBe(`https://mac-mini-arena.trycloudflare.com/?autojoin=1&token=${token}`);

      // 1. Proxied WAN GET /lobby WITHOUT token -> 403 Forbidden (never exposes wanInviteUrl)
      const blockedLobby = await httpRequest({
        port,
        urlPath: '/lobby',
        headers: { 'cf-connecting-ip': '203.0.113.42' },
      });
      expect(blockedLobby.statusCode).toBe(403);
      expect(blockedLobby.body).not.toContain(token);

      // 2. Proxied WAN GET /lobby WITH wrong token -> 403 Forbidden
      const wrongLobby = await httpRequest({
        port,
        urlPath: '/lobby?token=wrong_token',
        headers: { 'cf-connecting-ip': '203.0.113.42' },
      });
      expect(wrongLobby.statusCode).toBe(403);

      // 3. Proxied WAN GET /lobby WITH valid token -> 200 OK + wanInviteUrl
      const authedWanLobby = await httpRequest({
        port,
        urlPath: `/lobby?token=${token}`,
        headers: { 'cf-connecting-ip': '203.0.113.42' },
      });
      expect(authedWanLobby.statusCode).toBe(200);
      expect(JSON.parse(authedWanLobby.body).wanInviteUrl).toBe(published);

      // 4. Local LAN GET /lobby (no proxy headers) -> 200 OK WITHOUT token + includes wanInviteUrl!
      const lanLobby = await httpRequest({ port, urlPath: '/lobby' });
      expect(lanLobby.statusCode).toBe(200);
      const lanJson = JSON.parse(lanLobby.body);
      expect(lanJson.wanInviteUrl).toBe(published);
      expect(lanJson.lobby.wanInviteUrl).toBe(published);

      // 5. Proxied WAN WS upgrade WITHOUT token -> 403 rejected
      await expect(
        connectRawWs(port, { headers: { 'cf-connecting-ip': '203.0.113.42' } })
      ).rejects.toMatchObject({ statusCode: 403 });

      // 6. Proxied WAN WS upgrade WITH ?token=... -> succeeds!
      const wanClient = await connectRawWs(port, {
        urlPath: `/?token=${token}`,
        headers: { 'cf-connecting-ip': '203.0.113.42' },
      });
      opened.push(wanClient);
      const wanWelcome = await wanClient.waitFor((m) => m.type === 'welcome');
      expect(wanWelcome.isDedicated).toBe(true);
      expect(wanWelcome.lobby.wanInviteUrl).toBe(published);

      // 7. Local LAN WS upgrade WITHOUT token -> succeeds (auto-bypassed for private LAN)
      const lanClient = await connectRawWs(port);
      opened.push(lanClient);
      const lanWelcome = await lanClient.waitFor((m) => m.type === 'welcome');
      expect(lanWelcome.lobby.wanInviteUrl).toBe(published);

      // 8. Single-port GET /api/lan/discover:
      //    - Unauthenticated proxied WAN -> 403 Forbidden (never leaks token or LAN peers)
      const blockedDiscover = await httpRequest({
        port,
        urlPath: '/api/lan/discover',
        headers: { 'cf-connecting-ip': '203.0.113.42' },
      });
      expect(blockedDiscover.statusCode).toBe(403);
      expect(blockedDiscover.body).not.toContain(token);

      //    - Authorized proxied WAN -> 200 OK with ONLY sanitized WAN self entry (no private 192.168 IP!)
      const authedDiscover = await httpRequest({
        port,
        urlPath: `/api/lan/discover?token=${token}`,
        headers: { 'cf-connecting-ip': '203.0.113.42' },
      });
      expect(authedDiscover.statusCode).toBe(200);
      const authedServers = JSON.parse(authedDiscover.body).servers;
      expect(authedServers).toHaveLength(1);
      expect(authedServers[0]).toMatchObject({
        isDedicated: true,
        wsUrl: 'wss://mac-mini-arena.trycloudflare.com',
        hostnameLocal: null,
        wanInviteUrl: published,
      });
      expect(authedDiscover.body).not.toContain('192.168.1.50');

      //    - Private LAN -> 200 OK including this server's own entry + wanInviteUrl
      const lanDiscover = await httpRequest({ port, urlPath: '/api/lan/discover' });
      expect(lanDiscover.statusCode).toBe(200);
      const lanServers = JSON.parse(lanDiscover.body).servers;
      const selfDiscovered = lanServers.find((s) => s.serverId === server.lobby.serverId);
      expect(selfDiscovered).toBeDefined();
      expect(selfDiscovered).toMatchObject({
        isDedicated: true,
        port,
        wanInviteUrl: published,
      });
    } finally {
      await closeServerCleanly(server, opened);
    }

    // 8. Even if requireWanToken is false while accessToken is set, unauthenticated WAN /lobby must redact wanInviteUrl
    const softServer = createLanServer({
      getIps: () => ['192.168.1.50'],
      requireWanToken: false,
      accessToken: token,
      wanBaseUrl: 'https://open-test.trycloudflare.com',
    });
    await new Promise((resolve) => softServer.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = softServer.address();
      const unauthedWan = await httpRequest({
        port,
        urlPath: '/lobby',
        headers: { 'x-forwarded-for': '198.51.100.7' },
      });
      expect(unauthedWan.statusCode).toBe(200);
      const parsed = JSON.parse(unauthedWan.body);
      expect(parsed.wanInviteUrl).toBeNull();
      expect(parsed.lobby.wanInviteUrl).toBeNull();
    } finally {
      await closeServerCleanly(softServer);
    }
  });

  it('serves built static dist/ on single port, blocks directory traversal, and keeps exact 9-key GET /info', async () => {
    const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), '3jsaim-dist-'));
    fs.mkdirSync(path.join(tmpDist, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(tmpDist, 'index.html'), '<!doctype html><h1>3jsAim Dedicated</h1>');
    fs.writeFileSync(path.join(tmpDist, 'assets', 'app.js'), 'console.log("ok");');

    const server = createLanServer({
      getIps: () => ['192.168.1.90'],
      staticDistDir: tmpDist,
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const { port } = server.address();

      // GET / serves dist/index.html with strict security headers
      const rootRes = await httpRequest({ port, urlPath: '/' });
      expect(rootRes.statusCode).toBe(200);
      expect(rootRes.headers['content-type']).toContain('text/html');
      expect(rootRes.headers['x-content-type-options']).toBe('nosniff');
      expect(rootRes.headers['x-frame-options']).toBe('DENY');
      expect(rootRes.body).toContain('3jsAim Dedicated');

      // GET /assets/app.js serves static JS bundle
      const jsRes = await httpRequest({ port, urlPath: '/assets/app.js' });
      expect(jsRes.statusCode).toBe(200);
      expect(jsRes.headers['content-type']).toContain('application/javascript');

      // Directory traversal blocked with 403
      const trav1 = await httpRequest({ port, urlPath: '/../package.json' });
      expect(trav1.statusCode).toBe(403);
      const trav2 = await httpRequest({ port, urlPath: '/%2e%2e/package.json' });
      expect(trav2.statusCode).toBe(403);

      // GET /info preserves exact 9-key JSON shape
      const infoRes = await httpRequest({ port, urlPath: '/info' });
      expect(infoRes.statusCode).toBe(200);
      expect(Object.keys(JSON.parse(infoRes.body)).sort()).toEqual([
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
    } finally {
      await closeServerCleanly(server);
      fs.rmSync(tmpDist, { recursive: true, force: true });
    }
  });

  it('isolates team game_chat, handles /votemap kasbah + vote_cast live map rotation, and announces dedicated UDP metadata', async () => {
    const server = createLanServer({
      getIps: () => ['192.168.1.77'],
      dedicated: true,
      enableDiscovery: true,
      discoveryPort: 0,
      serverId: 'srv_dedicated_vote',
      lobbyName: 'Mac mini 5v5',
      accessToken: 'tok_disc_123',
      wanBaseUrl: 'https://disc-arena.trycloudflare.com',
      dedicatedTickRate: 10,
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    const opened = [];
    try {
      const { port } = server.address();

      // UDP discovery preserves isDedicated, mapRotation, and wanInviteUrl
      await server.discoveryReady;
      const found = await discoverLanServers({
        udpPort: server.discoveryResponder.port,
        timeoutMs: 160,
        extraTargets: ['127.0.0.1'],
      });
      const entry = found.find((s) => s.serverId === 'srv_dedicated_vote');
      expect(entry).toBeDefined();
      expect(entry.isDedicated).toBe(true);
      expect(entry.mapRotation).toEqual(['de_dustline', 'de_temple', 'de_mirage']);
      expect(entry.wanInviteUrl).toBe(
        'https://disc-arena.trycloudflare.com/?autojoin=1&token=tok_disc_123'
      );

      // Connect 3 humans: balanced 2 on one side (T: p2 & p3) and 1 on the other (CT: p1)
      const p1 = await connectRawWs(port);
      const p2 = await connectRawWs(port);
      const p3 = await connectRawWs(port);
      opened.push(p1, p2, p3);

      const w1 = await p1.waitFor((m) => m.type === 'welcome');
      const w2 = await p2.waitFor((m) => m.type === 'welcome');
      const w3 = await p3.waitFor((m) => m.type === 'welcome');
      expect(w1.team).toBe('CT');
      expect(w2.team).toBe('T');
      expect(w3.team).toBe('T');

      p1.send({ type: 'hello', name: 'Alpha' });
      p2.send({ type: 'hello', name: 'Bravo' });
      p3.send({ type: 'hello', name: 'Charlie' });

      // Team chat from T player p2 -> received by p2 & p3 (T), NEVER by p1 (CT)
      const m1 = p1.mark();
      const m2 = p2.mark();
      const m3 = p3.mark();
      p2.send({ type: 'game_chat', channel: 'team', text: 'Rush Site B' });
      const teamOnP2 = await p2.waitFor((m) => m.type === 'game_chat' && m.text === 'Rush Site B', {
        fromIndex: m2,
      });
      const teamOnP3 = await p3.waitFor((m) => m.type === 'game_chat' && m.text === 'Rush Site B', {
        fromIndex: m3,
      });
      expect(teamOnP2.channel).toBe('team');
      expect(teamOnP3.channel).toBe('team');

      // All-chat from p1 -> received by everyone, and confirms p1 never received T team chat
      p1.send({ type: 'game_chat', channel: 'all', text: 'glhf all!' });
      await p1.waitFor((m) => m.type === 'game_chat' && m.text === 'glhf all!', { fromIndex: m1 });
      await p2.waitFor((m) => m.type === 'game_chat' && m.text === 'glhf all!', { fromIndex: m2 });
      expect(p1.messages.some((m) => m.type === 'game_chat' && m.text === 'Rush Site B')).toBe(
        false
      );

      // Slash info command /help returns system chat to caller including /name <callsign>
      const helpMark = p1.mark();
      p1.send({ type: 'game_chat', channel: 'all', text: '/help' });
      const helpReply = await p1.waitFor(
        (m) => m.type === 'game_chat' && m.isSystem && m.text.includes('/votemap'),
        { fromIndex: helpMark }
      );
      expect(helpReply.isSystem).toBe(true);
      expect(helpReply.text).toContain('/name <callsign>');

      // Slash vote: p1 calls `/votemap kasbah` across 3 players (needs 2 Yes)
      const vMark1 = p1.mark();
      const vMark2 = p2.mark();
      p1.send({ type: 'game_chat', channel: 'all', text: '/votemap kasbah' });

      const voteStarted = await p2.waitFor(
        (m) => m.type === 'vote_update' && m.vote && m.vote.target === 'de_mirage',
        { fromIndex: vMark2 }
      );
      expect(voteStarted.vote).toMatchObject({
        kind: 'map',
        target: 'de_mirage',
        yesCount: 1,
        neededYes: 2,
        totalEligible: 3,
      });

      // p2 presses F5 (`vote_cast` yes) -> majority reached -> vote_result + map_rotate + match_start!
      p2.send({ type: 'vote_cast', choice: 'yes' });

      const result = await p1.waitFor((m) => m.type === 'vote_result', { fromIndex: vMark1 });
      expect(result.passed).toBe(true);
      expect(result.kind).toBe('map');
      expect(result.target).toBe('de_mirage');

      const clearedVote = await p2.waitFor((m) => m.type === 'vote_update' && m.vote === null, {
        fromIndex: vMark2,
      });
      expect(clearedVote.vote).toBeNull();

      const rotated = await p1.waitFor((m) => m.type === 'map_rotate', { fromIndex: vMark1 });
      expect(rotated.mapId).toBe('de_mirage');

      const started = await p2.waitFor(
        (m) => m.type === 'match_start' && m.settings?.mapId === 'de_mirage',
        { fromIndex: vMark2 }
      );
      expect(started.isDedicated).toBe(true);
      expect(server.engine.mapId).toBe('de_mirage');
    } finally {
      await closeServerCleanly(server, opened);
    }
  });

  it('renames players live via /name, /nick, and mid-match set_profile across peer_info, lobby_state, and dedicated human roster', async () => {
    const server = createLanServer({
      getIps: () => ['127.0.0.1'],
      dedicated: true,
      lobbyName: 'Callsign Sync Arena',
      dedicatedTickRate: 10,
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    const opened = [];
    try {
      const { port } = server.address();
      const p1 = await connectRawWs(port);
      const p2 = await connectRawWs(port);
      opened.push(p1, p2);

      const w1 = await p1.waitFor((m) => m.type === 'welcome');
      const w2 = await p2.waitFor((m) => m.type === 'welcome');

      const helloMark = p1.mark();
      p1.send({ type: 'hello', name: 'Alpha' });
      p2.send({ type: 'hello', name: 'Bravo' });
      await p1.waitFor(
        (m) =>
          m.type === 'lobby_state' &&
          m.lobby.players.find((p) => p.id === w1.id)?.name === 'Alpha' &&
          m.lobby.players.find((p) => p.id === w2.id)?.name === 'Bravo',
        { fromIndex: helloMark }
      );

      // 1. `/name ViperOne` in game_chat updates peer_info, profile_updated, lobby_state, dedicated roster, and emits 1 system notice
      const m1 = p1.mark();
      const m2 = p2.mark();
      p1.send({ type: 'game_chat', channel: 'all', text: '/name ViperOne' });

      const peerInfoOnP2 = await p2.waitFor(
        (m) => m.type === 'peer_info' && m.id === w1.id && m.name === 'ViperOne',
        { fromIndex: m2 }
      );
      expect(peerInfoOnP2.team).toBe(w1.team);
      expect(typeof peerInfoOnP2.weaponId).toBe('string');

      const profileUpdatedOnP1 = await p1.waitFor(
        (m) => m.type === 'profile_updated' && m.id === w1.id && m.name === 'ViperOne',
        { fromIndex: m1 }
      );
      expect(profileUpdatedOnP1.oldName).toBe('Alpha');

      const lobbyOnP1 = await p1.waitFor(
        (m) =>
          m.type === 'lobby_state' &&
          m.lobby.players.find((p) => p.id === w1.id)?.name === 'ViperOne',
        { fromIndex: m1 }
      );
      const lobbyOnP2 = await p2.waitFor(
        (m) =>
          m.type === 'lobby_state' &&
          m.lobby.players.find((p) => p.id === w1.id)?.name === 'ViperOne',
        { fromIndex: m2 }
      );
      expect(lobbyOnP1.lobby.players.find((p) => p.id === w1.id)?.name).toBe('ViperOne');
      expect(lobbyOnP2.lobby.players.find((p) => p.id === w1.id)?.name).toBe('ViperOne');

      const sysOnP1 = await p1.waitFor(
        (m) =>
          m.type === 'game_chat' && m.isSystem && m.text === 'Alpha changed callsign to ViperOne',
        { fromIndex: m1 }
      );
      const sysOnP2 = await p2.waitFor(
        (m) =>
          m.type === 'game_chat' && m.isSystem && m.text === 'Alpha changed callsign to ViperOne',
        { fromIndex: m2 }
      );
      expect(sysOnP1.isSystem).toBe(true);
      expect(sysOnP2.isSystem).toBe(true);
      expect(server.engine.humans.get(w1.id)?.name).toBe('ViperOne');
      expect(server.engine.getHumansSnapshot().find((h) => h.id === w1.id)?.name).toBe('ViperOne');

      // Ensure no duplicate system notice was emitted by lan-server + dedicated-engine
      const p1Notices = p1.messages
        .slice(m1)
        .filter((m) => m.type === 'game_chat' && m.text === 'Alpha changed callsign to ViperOne');
      expect(p1Notices).toHaveLength(1);

      // 2. Empty `/name` returns usage error without changing callsign
      const emptyMark = p1.mark();
      p1.send({ type: 'game_chat', channel: 'all', text: '/name   ' });
      const usageMsg = await p1.waitFor(
        (m) => m.type === 'game_chat' && m.isSystem && m.text === 'Usage: /name <Callsign>',
        { fromIndex: emptyMark }
      );
      expect(usageMsg.text).toBe('Usage: /name <Callsign>');
      expect(server.engine.humans.get(w1.id)?.name).toBe('ViperOne');

      // 3. `/nick` inside lobby_chat also renames cleanly across peer_info, lobby_state, and dedicated roster
      const nickM1 = p1.mark();
      const nickM2 = p2.mark();
      p2.send({ type: 'lobby_chat', text: '/nick   Ghost   Unit  ' });

      await p1.waitFor((m) => m.type === 'peer_info' && m.id === w2.id && m.name === 'Ghost Unit', {
        fromIndex: nickM1,
      });
      await p2.waitFor(
        (m) =>
          m.type === 'lobby_state' &&
          m.lobby.players.find((p) => p.id === w2.id)?.name === 'Ghost Unit',
        { fromIndex: nickM2 }
      );
      await p1.waitFor(
        (m) =>
          m.type === 'game_chat' && m.isSystem && m.text === 'Bravo changed callsign to Ghost Unit',
        { fromIndex: nickM1 }
      );
      expect(server.engine.humans.get(w2.id)?.name).toBe('Ghost Unit');

      // 4. Mid-match `set_profile` updates peer_info, profile_updated, lobby_state, dedicated roster, and broadcasts 1 system notice
      const profM1 = p1.mark();
      const profM2 = p2.mark();
      p1.send({ type: 'set_profile', name: '  ShadowAce  ' });

      const peerAfterProfile = await p2.waitFor(
        (m) => m.type === 'peer_info' && m.id === w1.id && m.name === 'ShadowAce',
        { fromIndex: profM2 }
      );
      expect(peerAfterProfile.team).toBe(w1.team);
      expect(typeof peerAfterProfile.weaponId).toBe('string');

      const profAck = await p1.waitFor(
        (m) => m.type === 'profile_updated' && m.id === w1.id && m.name === 'ShadowAce',
        { fromIndex: profM1 }
      );
      expect(profAck.oldName).toBe('ViperOne');

      await p1.waitFor(
        (m) =>
          m.type === 'lobby_state' &&
          m.lobby.players.find((p) => p.id === w1.id)?.name === 'ShadowAce',
        { fromIndex: profM1 }
      );
      await p2.waitFor(
        (m) =>
          m.type === 'game_chat' &&
          m.isSystem &&
          m.text === 'ViperOne changed callsign to ShadowAce',
        { fromIndex: profM2 }
      );
      expect(server.engine.humans.get(w1.id)?.name).toBe('ShadowAce');
      expect(server.engine.getHumansSnapshot().find((h) => h.id === w1.id)?.name).toBe('ShadowAce');
      const profNotices = p2.messages
        .slice(profM2)
        .filter(
          (m) => m.type === 'game_chat' && m.text === 'ViperOne changed callsign to ShadowAce'
        );
      expect(profNotices).toHaveLength(1);

      // 5. GET /info 9-key schema stays 100% intact
      const infoRes = await httpRequest({ port, urlPath: '/info' });
      expect(infoRes.statusCode).toBe(200);
      expect(Object.keys(JSON.parse(infoRes.body)).sort()).toEqual([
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
    } finally {
      await closeServerCleanly(server, opened);
    }

    // 6. Non-dedicated LAN server: /name and set_profile mid-match broadcast peer_info, lobby_state, and 1 system notice
    const lanServer = createLanServer({
      getIps: () => ['127.0.0.1'],
      dedicated: false,
      countdownSeconds: 0,
    });
    await new Promise((resolve) => lanServer.listen(0, '127.0.0.1', resolve));
    const lanOpened = [];
    try {
      const { port } = lanServer.address();
      const host = await connectRawWs(port);
      const guest = await connectRawWs(port);
      lanOpened.push(host, guest);

      const wHost = await host.waitFor((m) => m.type === 'welcome');
      const wGuest = await guest.waitFor((m) => m.type === 'welcome');

      const readyMark = host.mark();
      host.send({ type: 'hello', name: 'HostAlpha' });
      guest.send({ type: 'hello', name: 'GuestBeta' });
      await host.waitFor(
        (m) =>
          m.type === 'lobby_state' &&
          m.lobby.players.find((p) => p.id === wGuest.id)?.name === 'GuestBeta',
        { fromIndex: readyMark }
      );

      // Launch match so lobby.phase === 'playing'
      const launchMark = guest.mark();
      host.send({ type: 'launch_match', skipCountdown: true });
      await guest.waitFor((m) => m.type === 'match_start', { fromIndex: launchMark });

      // Guest sends /name Nova mid-match -> host sees peer_info + lobby_state + 1 system game_chat
      const hm = host.mark();
      const gm = guest.mark();
      guest.send({ type: 'game_chat', channel: 'all', text: '/name Nova' });
      await host.waitFor((m) => m.type === 'peer_info' && m.id === wGuest.id && m.name === 'Nova', {
        fromIndex: hm,
      });
      await guest.waitFor(
        (m) =>
          m.type === 'lobby_state' &&
          m.lobby.players.find((p) => p.id === wGuest.id)?.name === 'Nova',
        { fromIndex: gm }
      );
      await host.waitFor(
        (m) =>
          m.type === 'game_chat' && m.isSystem && m.text === 'GuestBeta changed callsign to Nova',
        { fromIndex: hm }
      );
      expect(
        host.messages
          .slice(hm)
          .filter((m) => m.type === 'game_chat' && m.text === 'GuestBeta changed callsign to Nova')
      ).toHaveLength(1);

      // Host sends set_profile mid-match -> guest sees peer_info + lobby_state + 1 system game_chat
      const gm2 = guest.mark();
      host.send({ type: 'set_profile', name: 'CaptainZero' });
      await guest.waitFor(
        (m) => m.type === 'peer_info' && m.id === wHost.id && m.name === 'CaptainZero',
        { fromIndex: gm2 }
      );
      await guest.waitFor(
        (m) =>
          m.type === 'game_chat' &&
          m.isSystem &&
          m.text === 'HostAlpha changed callsign to CaptainZero',
        { fromIndex: gm2 }
      );
    } finally {
      await closeServerCleanly(lanServer, lanOpened);
    }
  });

  it('parses dedicated CLI flags and env vars cleanly with auto-generated WAN token', () => {
    const cfg = parseDedicatedCliArgs(
      [
        '--port=9090',
        '--wan=cloudflare',
        '--maps=de_mirage,de_dustline',
        '--mr=12',
        '--difficulty=veteran',
        '--name=Home Mini Arena',
      ],
      {}
    );

    expect(cfg.port).toBe(9090);
    expect(cfg.wanProvider).toBe('cloudflare');
    expect(cfg.wanEnabled).toBe(true);
    expect(cfg.requireWanToken).toBe(true);
    expect(typeof cfg.accessToken).toBe('string');
    expect(cfg.accessToken.length).toBeGreaterThanOrEqual(16);
    expect(cfg.mapRotation).toEqual(['de_mirage', 'de_dustline']);
    expect(cfg.mrFormat).toBe(12);
    expect(cfg.difficulty).toBe('veteran');
    expect(cfg.lobbyName).toBe('Home Mini Arena');
  });
});
