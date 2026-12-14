import { Buffer } from 'buffer';
import crypto from 'crypto';
import http from 'http';
import net from 'net';

import * as THREE from 'three';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import { buildServerInfo, createLanServer, getLocalIPs } from '../../../server/lan-server.js';

import { CSGame } from '@/cs/CSGame.js';
import {
  buildShareInviteUrl,
  copyTextToClipboard,
  detectLanServer,
  LanClient,
  parseLanInviteFromLocation,
  wsUrlToHttpInfoUrl,
} from '@/cs/net/LanClient.js';
import { HUDManager } from '@/cs/ui/HUDManager.js';

function httpRequest({ port, path = '/info', method = 'GET' }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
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

describe('LAN Server Helpers & HTTP /info Endpoint', () => {
  it('getLocalIPs filters out internal and IPv6 addresses and prioritizes LAN ranges', () => {
    const mockIfaces = () => ({
      lo0: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }],
      en0: [
        { family: 'IPv6', internal: false, address: 'fe80::1' },
        { family: 'IPv4', internal: false, address: '169.254.12.34' },
        { family: 'IPv4', internal: false, address: '10.0.0.15' },
        { family: 'IPv4', internal: false, address: '192.168.1.42' },
        { family: 'IPv4', internal: false, address: '192.168.1.42' }, // duplicate
      ],
    });

    expect(getLocalIPs(mockIfaces)).toEqual(['192.168.1.42', '10.0.0.15', '169.254.12.34']);
  });

  it('buildServerInfo falls back primaryIp to 127.0.0.1 when no external IPv4 exists', () => {
    const info = buildServerInfo({ port: 8085, ips: [], players: 0 });
    expect(info).toEqual({
      service: '3jsAim Tactical Strike LAN Server',
      status: 'ready',
      port: 8085,
      ips: [],
      primaryIp: '127.0.0.1',
      hostPort: '127.0.0.1:8085',
      wsUrl: 'ws://127.0.0.1:8085',
      localWsUrl: 'ws://localhost:8085',
      players: 0,
    });
  });

  it('createLanServer serves GET /info, GET /, and OPTIONS preflight with CORS headers on ephemeral port 0', async () => {
    const server = createLanServer({
      getIps: () => ['192.168.1.77', '10.0.0.9'],
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const { port } = server.address();
      expect(port).toBeGreaterThan(0);

      // GET /info via Node http.get
      const infoRes = await new Promise((resolve, reject) => {
        http
          .get(`http://127.0.0.1:${port}/info`, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => {
              body += chunk;
            });
            res.on('end', () =>
              resolve({ statusCode: res.statusCode, headers: res.headers, body })
            );
          })
          .on('error', reject);
      });

      expect(infoRes.statusCode).toBe(200);
      expect(infoRes.headers['access-control-allow-origin']).toBe('*');
      expect(infoRes.headers['access-control-allow-methods']).toBe('GET, OPTIONS');
      expect(infoRes.headers['content-type']).toContain('application/json');

      const data = JSON.parse(infoRes.body);
      expect(data).toEqual({
        service: '3jsAim Tactical Strike LAN Server',
        status: 'ready',
        port,
        ips: ['192.168.1.77', '10.0.0.9'],
        primaryIp: '192.168.1.77',
        hostPort: `192.168.1.77:${port}`,
        wsUrl: `ws://192.168.1.77:${port}`,
        localWsUrl: `ws://localhost:${port}`,
        players: 0,
      });

      // GET / returns the same info shape
      const rootRes = await httpRequest({ port, path: '/', method: 'GET' });
      expect(rootRes.statusCode).toBe(200);
      expect(JSON.parse(rootRes.body).hostPort).toBe(`192.168.1.77:${port}`);

      // OPTIONS preflight returns 204 + CORS headers
      const preflightRes = await httpRequest({ port, path: '/info', method: 'OPTIONS' });
      expect(preflightRes.statusCode).toBe(204);
      expect(preflightRes.headers['access-control-allow-origin']).toBe('*');
      expect(preflightRes.headers['access-control-allow-methods']).toBe('GET, OPTIONS');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('createLanServer relays shoot as type: "peer_shoot" preserving server client id and weaponId (and drives LanClient muzzle flash)', async () => {
    const server = createLanServer({ getIps: () => ['127.0.0.1'] });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    const sendMaskedTextFrame = (socket, payloadObj) => {
      const payload = Buffer.from(JSON.stringify(payloadObj), 'utf8');
      const mask = Buffer.from([0x12, 0x34, 0x56, 0x78]);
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
    };

    const connectRawWs = (port) =>
      new Promise((resolve, reject) => {
        const socket = net.createConnection({ host: '127.0.0.1', port });
        const messages = [];
        const waiters = [];
        let upgraded = false;
        let rxBuf = Buffer.alloc(0);

        const pushMsg = (msg) => {
          messages.push(msg);
          for (let i = waiters.length - 1; i >= 0; i--) {
            if (waiters[i].pred(msg)) {
              const { resolve: res } = waiters.splice(i, 1)[0];
              res(msg);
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
              send: (obj) => sendMaskedTextFrame(socket, obj),
              waitFor: (pred, timeoutMs = 2000) => {
                const existing = messages.find(pred);
                if (existing) {
                  return Promise.resolve(existing);
                }
                return new Promise((res, rej) => {
                  const entry = { pred, resolve: res };
                  waiters.push(entry);
                  setTimeout(() => {
                    const idx = waiters.indexOf(entry);
                    if (idx !== -1) {
                      waiters.splice(idx, 1);
                      rej(new Error('Timed out waiting for WS message'));
                    }
                  }, timeoutMs);
                });
              },
            });
          }
          parseServerFrames();
        });
      });

    let clientA = null;
    let clientB = null;
    try {
      const { port } = server.address();
      clientA = await connectRawWs(port);
      await clientA.waitFor((m) => m.type === 'welcome');

      clientB = await connectRawWs(port);
      const welcomeB = await clientB.waitFor((m) => m.type === 'welcome');
      await clientA.waitFor((m) => m.type === 'peer_join' && m.peer?.id === welcomeB.id);

      // Client B sends state + shoot (including an attempted spoofed id)
      clientB.send({
        type: 'state',
        pos: { x: 4, y: 0, z: -8 },
        yaw: 0.5,
        pitch: 0.05,
        weaponId: 'awp',
        hp: 100,
        alive: true,
      });
      const peerState = await clientA.waitFor(
        (m) => m.type === 'peer_state' && m.id === welcomeB.id
      );
      expect(peerState.weaponId).toBe('awp');

      clientB.send({
        type: 'shoot',
        id: 'spoofed_id',
        weaponId: 'm4a1s',
        origin: { x: 4, y: 1.5, z: -8 },
        end: { x: 4, y: 1.5, z: -25 },
      });
      const peerShoot = await clientA.waitFor((m) => m.type === 'peer_shoot');
      expect(peerShoot.type).toBe('peer_shoot');
      expect(peerShoot.id).toBe(welcomeB.id);
      expect(peerShoot.weaponId).toBe('m4a1s');
      expect(peerShoot.origin).toEqual({ x: 4, y: 1.5, z: -8 });
      expect(peerShoot.end).toEqual({ x: 4, y: 1.5, z: -25 });

      // Feed exact relayed frames into LanClient -> remote peer equips m4a1s & triggers 3D muzzle flash!
      const scene = new THREE.Scene();
      const lan = new LanClient(scene);
      lan._handleMessage(peerState);
      const peer = lan.getPeerById(welcomeB.id);
      expect(peer.model.currentWeaponId).toBe('awp');
      lan._handleMessage(peerShoot);
      expect(peer.model.currentWeaponId).toBe('m4a1s');
      expect(peer.model.muzzleFlashGroup.visible).toBe(true);
      lan.disconnect();
    } finally {
      clientA?.socket?.destroy();
      clientB?.socket?.destroy();
      for (const c of server.clients.values()) {
        c.socket?.destroy();
      }
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('LAN Client URL, Invite & Detection Utilities', () => {
  it('wsUrlToHttpInfoUrl converts ws:// and wss:// URLs and rejects invalid protocols', () => {
    expect(wsUrlToHttpInfoUrl('ws://192.168.1.42:8085')).toBe('http://192.168.1.42:8085/info');
    expect(wsUrlToHttpInfoUrl('  wss://lan.local:8443/match  ')).toBe(
      'https://lan.local:8443/info'
    );
    expect(wsUrlToHttpInfoUrl('ws://localhost:8085/')).toBe('http://localhost:8085/info');

    expect(wsUrlToHttpInfoUrl('http://192.168.1.42:8085')).toBeNull();
    expect(wsUrlToHttpInfoUrl('javascript:alert(1)')).toBeNull();
    expect(wsUrlToHttpInfoUrl('ws://user:pass@192.168.1.42:8085')).toBeNull();
    expect(wsUrlToHttpInfoUrl('')).toBeNull();
    expect(wsUrlToHttpInfoUrl(null)).toBeNull();
  });

  it('buildShareInviteUrl builds full invite links and handles non-empty, default, and alternate IP ports cleanly', () => {
    const serverInfo = {
      primaryIp: '192.168.1.42',
      ips: ['192.168.1.42', '10.0.0.8'],
      port: 8085,
      wsUrl: 'ws://192.168.1.42:8085',
    };

    expect(
      buildShareInviteUrl(serverInfo, { protocol: 'http:', port: '3000', pathname: '/' })
    ).toBe('http://192.168.1.42:3000/?lan=ws%3A%2F%2F192.168.1.42%3A8085');

    // Default ports 80/443 and empty port are omitted cleanly
    expect(
      buildShareInviteUrl(serverInfo, { protocol: 'http:', port: '80', pathname: '/index.html' })
    ).toBe('http://192.168.1.42/index.html?lan=ws%3A%2F%2F192.168.1.42%3A8085');

    expect(
      buildShareInviteUrl(serverInfo, { protocol: 'https:', port: '443', pathname: '/' })
    ).toBe('https://192.168.1.42/?lan=ws%3A%2F%2F192.168.1.42%3A8085');

    expect(
      buildShareInviteUrl(serverInfo, { protocol: 'http:', port: '', pathname: '/play/' })
    ).toBe('http://192.168.1.42/play/?lan=ws%3A%2F%2F192.168.1.42%3A8085');

    // Switching to an alternate interface IP updates both browser host and ?lan= wsUrl
    expect(
      buildShareInviteUrl(
        serverInfo,
        { protocol: 'http:', port: '3000', pathname: '/' },
        '10.0.0.8'
      )
    ).toBe('http://10.0.0.8:3000/?lan=ws%3A%2F%2F10.0.0.8%3A8085');
  });

  it('parseLanInviteFromLocation accepts valid ws:// and wss:// links and rejects unsafe URLs', () => {
    expect(parseLanInviteFromLocation('?lan=ws%3A%2F%2F192.168.1.42%3A8085')).toBe(
      'ws://192.168.1.42:8085'
    );
    expect(parseLanInviteFromLocation('?lan=ws://192.168.1.42:8085')).toBe(
      'ws://192.168.1.42:8085'
    );
    expect(parseLanInviteFromLocation('?foo=1&lan=wss://arena.local:8443/room')).toBe(
      'wss://arena.local:8443/room'
    );

    // Round-trip from buildShareInviteUrl
    const invite = buildShareInviteUrl(
      { primaryIp: '192.168.1.99', port: 8085, wsUrl: 'ws://192.168.1.99:8085' },
      { protocol: 'http:', port: '3000', pathname: '/' }
    );
    expect(parseLanInviteFromLocation(new URL(invite).search)).toBe('ws://192.168.1.99:8085');

    // Reject dangerous / non-WebSocket schemes and malformed inputs
    expect(parseLanInviteFromLocation('?lan=javascript:alert(1)')).toBeNull();
    expect(parseLanInviteFromLocation('?lan=javascript%3Aalert(1)')).toBeNull();
    expect(parseLanInviteFromLocation('?lan=http://192.168.1.42:8085')).toBeNull();
    expect(parseLanInviteFromLocation('?lan=https://evil.example/')).toBeNull();
    expect(parseLanInviteFromLocation('?lan=data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(parseLanInviteFromLocation('?lan=ws://user:pass@192.168.1.42:8085')).toBeNull();
    expect(parseLanInviteFromLocation('?lan=not-a-url')).toBeNull();
    expect(parseLanInviteFromLocation('?other=value')).toBeNull();
    expect(parseLanInviteFromLocation('')).toBeNull();
  });

  it('detectLanServer probes candidates and returns parsed server info on first healthy server', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          service: '3jsAim Tactical Strike LAN Server',
          status: 'ready',
          port: 8085,
          ips: ['192.168.1.42'],
          primaryIp: '192.168.1.42',
          hostPort: '192.168.1.42:8085',
          wsUrl: 'ws://192.168.1.42:8085',
          localWsUrl: 'ws://localhost:8085',
          players: 2,
        }),
      });

    const result = await detectLanServer(['ws://192.168.1.10:8085', 'ws://localhost:8085'], {
      fetchImpl: fetchMock,
      timeoutMs: 500,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe('http://192.168.1.10:8085/info');
    expect(fetchMock.mock.calls[1][0]).toBe('http://localhost:8085/info');
    expect(result).toEqual({
      service: '3jsAim Tactical Strike LAN Server',
      status: 'ready',
      port: 8085,
      ips: ['192.168.1.42'],
      primaryIp: '192.168.1.42',
      hostPort: '192.168.1.42:8085',
      wsUrl: 'ws://192.168.1.42:8085',
      localWsUrl: 'ws://localhost:8085',
      players: 2,
    });
  });

  it('detectLanServer aborts via AbortController on timeout and returns null when all candidates fail', async () => {
    let capturedSignal = null;
    const hangingFetch = vi.fn((_url, init) => {
      capturedSignal = init?.signal || null;
      return new Promise((_resolve, reject) => {
        if (capturedSignal) {
          capturedSignal.addEventListener('abort', () => reject(new Error('Aborted')));
        }
      });
    });

    const result = await detectLanServer(['ws://192.168.1.250:8085'], {
      fetchImpl: hangingFetch,
      timeoutMs: 35,
    });

    expect(result).toBeNull();
    expect(capturedSignal).not.toBeNull();
    expect(capturedSignal.aborted).toBe(true);
  });
});

describe('copyTextToClipboard', () => {
  const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const originalExecCommand = document.execCommand;

  afterEach(() => {
    if (originalClipboardDescriptor) {
      Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor);
    } else {
      delete navigator.clipboard;
    }
    document.execCommand = originalExecCommand;
  });

  it('uses navigator.clipboard.writeText when available', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const ok = await copyTextToClipboard(
      'http://192.168.1.42:3000/?lan=ws%3A%2F%2F192.168.1.42%3A8085'
    );
    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledWith(
      'http://192.168.1.42:3000/?lan=ws%3A%2F%2F192.168.1.42%3A8085'
    );
  });

  it('falls back cleanly to hidden textarea + document.execCommand("copy") on plain HTTP origins', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn().mockRejectedValue(new Error('NotAllowedError')),
      },
    });
    const execMock = vi.fn(() => true);
    document.execCommand = execMock;

    const beforeTextareas = document.querySelectorAll('textarea').length;
    const ok = await copyTextToClipboard('192.168.1.42:8085');

    expect(ok).toBe(true);
    expect(execMock).toHaveBeenCalledWith('copy');
    // Temporary hidden textarea must be removed after copying
    expect(document.querySelectorAll('textarea').length).toBe(beforeTextareas);
  });

  it('returns false when text is empty or both copy methods fail', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    document.execCommand = vi.fn(() => false);

    expect(await copyTextToClipboard('')).toBe(false);
    expect(await copyTextToClipboard('192.168.1.42:8085')).toBe(false);
  });
});

function buildLanDomFixture() {
  const el = (tag, attrs = {}, text = '') => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
    if (text) {
      node.textContent = text;
    }
    return node;
  };

  const tabs = el('div', { class: 'menu-tabs' });
  tabs.append(
    el('button', { class: 'tab-btn active', 'data-tab': 'play', type: 'button' }, 'Play Match'),
    el('button', { class: 'tab-btn', 'data-tab': 'lan', type: 'button' }, 'LAN Multiplayer')
  );

  const tabPlay = el('div', { id: 'tab-play', class: 'menu-tab-pane' });
  const tabLan = el('div', { id: 'tab-lan', class: 'menu-tab-pane hidden' });

  const hostCard = el('div', { id: 'lanHostCard' });
  const badge = el(
    'span',
    { id: 'lanDetectBadge', class: 'lan-status-pill is-missing' },
    'NO LOCAL SERVER RUNNING'
  );
  const detectBtn = el('button', { id: 'lanDetectBtn', type: 'button' }, 'Re-Detect Server');

  const detectedPanel = el('div', { id: 'lanDetectedPanel', class: 'hidden' });
  const ipSelectWrap = el('div', { id: 'lanIpSelectWrap', class: 'hidden' });
  const ipSelect = el('select', { id: 'lanIpSelect', class: 'hidden' });
  ipSelectWrap.appendChild(ipSelect);

  const hostPortEl = el('code', { id: 'lanDetectedHostPort' });
  const copyAddrBtn = el('button', { id: 'lanCopyAddressBtn', type: 'button' }, 'Copy IP:Port');
  const shareUrlEl = el('code', { id: 'lanShareUrl' });
  const copyLinkBtn = el('button', { id: 'lanCopyLinkBtn', type: 'button' }, 'Copy Invite Link');
  detectedPanel.append(ipSelectWrap, hostPortEl, copyAddrBtn, shareUrlEl, copyLinkBtn);

  const notDetectedHint = el('div', { id: 'lanNotDetectedHint' }, 'Run npm run server');
  hostCard.append(badge, detectBtn, detectedPanel, notDetectedHint);

  const nameInput = el('input', { id: 'lanNameInput', type: 'text', value: 'Player' });
  const urlInput = el('input', { id: 'lanUrlInput', type: 'text', value: 'ws://localhost:8085' });
  const connectBtn = el('button', { id: 'lanConnectBtn', type: 'button' }, 'Connect');
  const disconnectBtn = el('button', { id: 'lanDisconnectBtn', type: 'button' }, 'Disconnect');
  const statusEl = el('span', { id: 'lanStatus' }, 'Offline');

  tabLan.append(hostCard, nameInput, urlInput, connectBtn, disconnectBtn, statusEl);
  document.body.append(tabs, tabPlay, tabLan);
}

describe('HUDManager & CSGame LAN Host Card & Invite Flow', () => {
  beforeEach(() => {
    document.body.textContent = '';
    buildLanDomFixture();
  });

  it('renders detected server info, multi-IP selector, and 2-second Copied! flash safely', () => {
    vi.useFakeTimers();
    try {
      const onOpenLanTab = vi.fn();
      const onLanSelectIp = vi.fn();
      const hud = new HUDManager({
        onSelectMode: vi.fn(),
        onSelectMap: vi.fn(),
        onSelectTeam: vi.fn(),
        onSelectDifficulty: vi.fn(),
        onSelectMR: vi.fn(),
        onStartGame: vi.fn(),
        onResumeGame: vi.fn(),
        onQuitToMenu: vi.fn(),
        onBuyItem: vi.fn(),
        onAutobuy: vi.fn(),
        onRebuy: vi.fn(),
        onRequestPointerLock: vi.fn(),
        onSelectSkin: vi.fn(),
        onSettingChange: vi.fn(),
        onLanConnect: vi.fn(),
        onLanDisconnect: vi.fn(),
        onOpenLanTab,
        onLanSelectIp,
      });

      // Clicking LAN tab triggers auto-detection callback and activates tab
      document.querySelector('.tab-btn[data-tab="lan"]').click();
      expect(onOpenLanTab).toHaveBeenCalledTimes(1);
      expect(document.getElementById('tab-lan').classList.contains('hidden')).toBe(false);

      // Render multi-IP detected server
      const serverInfo = {
        port: 8085,
        ips: ['192.168.1.42', '10.0.0.5'],
        primaryIp: '192.168.1.42',
        hostPort: '192.168.1.42:8085',
        wsUrl: 'ws://192.168.1.42:8085',
        players: 0,
      };
      hud.renderLanServerInfo(serverInfo, (info, ip) =>
        buildShareInviteUrl(info, { protocol: 'http:', port: '3000', pathname: '/' }, ip)
      );

      expect(document.getElementById('lanDetectBadge').textContent).toBe(
        'SERVER DETECTED • 0 PLAYERS'
      );
      expect(document.getElementById('lanDetectedPanel').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('lanNotDetectedHint').classList.contains('hidden')).toBe(true);
      expect(document.getElementById('lanDetectedHostPort').textContent).toBe('192.168.1.42:8085');
      expect(document.getElementById('lanShareUrl').textContent).toBe(
        'http://192.168.1.42:3000/?lan=ws%3A%2F%2F192.168.1.42%3A8085'
      );

      // Switching IP in #lanIpSelect updates host:port and invite link
      const select = document.getElementById('lanIpSelect');
      expect(select.classList.contains('hidden')).toBe(false);
      expect(select.options.length).toBe(2);
      select.value = '10.0.0.5';
      select.dispatchEvent(new Event('change'));
      expect(onLanSelectIp).toHaveBeenCalledWith('10.0.0.5', serverInfo);
      expect(document.getElementById('lanDetectedHostPort').textContent).toBe('10.0.0.5:8085');
      expect(document.getElementById('lanShareUrl').textContent).toBe(
        'http://10.0.0.5:3000/?lan=ws%3A%2F%2F10.0.0.5%3A8085'
      );

      // Copy button flashes "Copied!" for 2 seconds then restores original label
      const copyBtn = document.getElementById('lanCopyLinkBtn');
      hud.flashLanButton('lanCopyLinkBtn', 'Copied!', 2000);
      expect(copyBtn.textContent).toBe('Copied!');
      expect(copyBtn.classList.contains('is-copied')).toBe(true);
      vi.advanceTimersByTime(2000);
      expect(copyBtn.textContent).toBe('Copy Invite Link');
      expect(copyBtn.classList.contains('is-copied')).toBe(false);

      // Passing null switches back to missing state
      hud.renderLanServerInfo(null);
      expect(document.getElementById('lanDetectBadge').textContent).toBe('NO LOCAL SERVER RUNNING');
      expect(document.getElementById('lanDetectedPanel').classList.contains('hidden')).toBe(true);
      expect(document.getElementById('lanNotDetectedHint').classList.contains('hidden')).toBe(
        false
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('CSGame._initLanDiscovery auto-fills URL, switches to LAN tab, and probes invite host when ?lan= is present', () => {
    const originalUrl = window.location.href;
    window.history.replaceState({}, '', '/?lan=ws%3A%2F%2F192.168.1.55%3A8085');

    try {
      const mockGame = {
        hud: {
          setLanUrlInput: vi.fn(),
          switchMenuTab: vi.fn(),
          setLanStatus: vi.fn(),
        },
        _detectAndRenderLanServer: vi.fn(),
      };

      CSGame.prototype._initLanDiscovery.call(mockGame);

      expect(mockGame.hud.setLanUrlInput).toHaveBeenCalledWith('ws://192.168.1.55:8085');
      expect(mockGame.hud.switchMenuTab).toHaveBeenCalledWith('lan');
      expect(mockGame.hud.setLanStatus).toHaveBeenCalledWith(
        'LAN invite link detected — enter your callsign and click Connect!',
        'info'
      );
      expect(mockGame._detectAndRenderLanServer).toHaveBeenCalledWith(['ws://192.168.1.55:8085'], {
        preserveUrlInput: true,
      });
    } finally {
      window.history.replaceState({}, '', originalUrl);
    }
  });
});
