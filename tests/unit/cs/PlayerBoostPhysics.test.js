import { Buffer } from 'buffer';
import crypto from 'crypto';
import net from 'net';

import * as THREE from 'three';
import { describe, it, expect } from 'vitest';

import { createLanServer } from '../../../server/lan-server.js';

import { GAME_MODE, PHYSICS, ROUND_PHASE, TEAM } from '@/cs/constants.js';
import { CSGame } from '@/cs/CSGame.js';
import { LanClient } from '@/cs/net/LanClient.js';
import { PlayerController } from '@/cs/player/PlayerController.js';

function createFlatMapBuilder(colliders = []) {
  return {
    currentMap: { bounds: { minX: -120, maxX: 120, minZ: -120, maxZ: 120 } },
    colliders,
    ramps: [],
    resolveHorizontalCollision(pos, radius, height, stepHeight = 0.52) {
      for (let pass = 0; pass < 2; pass++) {
        for (const b of this.colliders) {
          if (b.maxY <= pos.y + stepHeight || b.minY >= pos.y + height) {
            continue;
          }
          const closestX = Math.max(b.minX, Math.min(pos.x, b.maxX));
          const closestZ = Math.max(b.minZ, Math.min(pos.z, b.maxZ));
          const dx = pos.x - closestX;
          const dz = pos.z - closestZ;
          const distSq = dx * dx + dz * dz;
          if (distSq < radius * radius) {
            if (distSq > 0.00001) {
              const dist = Math.sqrt(distSq);
              const push = radius - dist;
              pos.x += (dx / dist) * push;
              pos.z += (dz / dist) * push;
            } else {
              pos.x = b.minX - radius;
            }
          }
        }
      }
    },
    getFloorHeightAt(x, z, currentFeetY, stepHeight = 0.52) {
      let floorY = 0;
      for (const b of this.colliders) {
        if (x >= b.minX - 0.32 && x <= b.maxX + 0.32 && z >= b.minZ - 0.32 && z <= b.maxZ + 0.32) {
          if (b.maxY <= currentFeetY + stepHeight && b.maxY > floorY) {
            floorY = b.maxY;
          }
        }
      }
      return floorY;
    },
  };
}

function encodeClientTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const mask = crypto.randomBytes(4);
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = 0x80 | len;
  } else {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  }
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i++) {
    masked[i] = payload[i] ^ mask[i % 4];
  }
  return Buffer.concat([header, mask, masked]);
}

function parseServerFrames(buf) {
  const messages = [];
  let offset = 0;
  while (offset + 2 <= buf.length) {
    const b1 = buf[offset + 1];
    let payloadLen = b1 & 0x7f;
    let cursor = offset + 2;
    if (payloadLen === 126) {
      if (cursor + 2 > buf.length) {
        break;
      }
      payloadLen = buf.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLen === 127) {
      if (cursor + 8 > buf.length) {
        break;
      }
      payloadLen = Number(buf.readBigUInt64BE(cursor));
      cursor += 8;
    }
    if (cursor + payloadLen > buf.length) {
      break;
    }
    const text = buf.subarray(cursor, cursor + payloadLen).toString('utf8');
    try {
      messages.push(JSON.parse(text));
    } catch {
      // ignore non-JSON frames
    }
    offset = cursor + payloadLen;
  }
  return { messages, remaining: buf.subarray(offset) };
}

function connectRawWsClient(port) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    const key = crypto.randomBytes(16).toString('base64');
    let upgraded = false;
    let rxBuf = Buffer.alloc(0);
    const inbox = [];
    const waiters = [];

    const flushWaiters = () => {
      for (let i = waiters.length - 1; i >= 0; i--) {
        const w = waiters[i];
        const idx = inbox.findIndex(w.predicate);
        if (idx !== -1) {
          const [match] = inbox.splice(idx, 1);
          clearTimeout(w.timer);
          waiters.splice(i, 1);
          w.resolve(match);
        }
      }
    };

    socket.on('connect', () => {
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

    socket.on('data', (chunk) => {
      rxBuf = Buffer.concat([rxBuf, chunk]);
      if (!upgraded) {
        const headerEnd = rxBuf.indexOf('\r\n\r\n');
        if (headerEnd === -1) {
          return;
        }
        const headerText = rxBuf.subarray(0, headerEnd).toString('utf8');
        if (!headerText.includes('101 Switching Protocols')) {
          reject(new Error(`Unexpected handshake response: ${headerText}`));
          return;
        }
        upgraded = true;
        rxBuf = rxBuf.subarray(headerEnd + 4);
        const client = {
          send(obj) {
            socket.write(encodeClientTextFrame(JSON.stringify(obj)));
          },
          waitFor(predicate, timeoutMs = 2000) {
            const idx = inbox.findIndex(predicate);
            if (idx !== -1) {
              return Promise.resolve(inbox.splice(idx, 1)[0]);
            }
            return new Promise((res, rej) => {
              const timer = setTimeout(() => {
                rej(new Error('Timed out waiting for WebSocket message'));
              }, timeoutMs);
              waiters.push({ predicate, resolve: res, timer });
            });
          },
          close() {
            socket.destroy();
          },
        };
        if (rxBuf.length > 0) {
          const parsed = parseServerFrames(rxBuf);
          rxBuf = parsed.remaining;
          inbox.push(...parsed.messages);
        }
        resolve(client);
        flushWaiters();
        return;
      }

      const parsed = parseServerFrames(rxBuf);
      rxBuf = parsed.remaining;
      if (parsed.messages.length > 0) {
        inbox.push(...parsed.messages);
        flushWaiters();
      }
    });

    socket.on('error', reject);
  });
}

describe('PlayerBoostPhysics: Zero Horizontal Collision & Crouch-Boost Mechanics', () => {
  it('defines boost constants cleanly tuned around single-jump apex', () => {
    expect(PHYSICS.BOOST_HEAD_HEIGHT_CROUCH).toBe(1.12);
    expect(PHYSICS.BOOST_HEAD_HEIGHT_STAND).toBe(1.72);
    expect(PHYSICS.BOOST_HEAD_RADIUS).toBe(0.72);
    expect(PHYSICS.BOOST_LAND_TOLERANCE).toBe(0.24);
    expect(PHYSICS.BOOST_UNCROUCH_RATE).toBe(14);

    const analyticApex = (PHYSICS.JUMP_VELOCITY * PHYSICS.JUMP_VELOCITY) / (2 * PHYSICS.GRAVITY);
    expect(analyticApex).toBeGreaterThan(PHYSICS.BOOST_HEAD_HEIGHT_CROUCH + 0.15);
    expect(analyticApex).toBeLessThan(PHYSICS.BOOST_HEAD_HEIGHT_STAND - 0.35);
  });

  it('has ZERO horizontal collision when walking straight through standing or crouched players/bots', () => {
    const map = createFlatMapBuilder();
    const dt = 1 / 60;

    // Baseline trajectory with empty world
    const emptyCtrl = new PlayerController(new THREE.PerspectiveCamera());
    emptyCtrl.spawnAt({ x: 0, y: 0, z: 3, yaw: 0 });
    emptyCtrl.keys.forward = true;
    for (let i = 0; i < 60; i++) {
      emptyCtrl.update(dt, map, 1.0, []);
    }

    // Trajectory walking directly through BOTH a standing bot and a crouched teammate at z = 0 and z = -1.5
    const blockedCtrl = new PlayerController(new THREE.PerspectiveCamera());
    blockedCtrl.spawnAt({ x: 0, y: 0, z: 3, yaw: 0 });
    blockedCtrl.keys.forward = true;
    const entities = [
      { id: 'bot_standing', x: 0, y: 0, z: 0, isCrouching: false },
      { id: 'peer_crouched', x: 0, y: 0, z: -1.5, isCrouching: true },
    ];
    for (let i = 0; i < 60; i++) {
      blockedCtrl.update(dt, map, 1.0, entities);
    }

    expect(blockedCtrl.position.x).toBeCloseTo(emptyCtrl.position.x, 5);
    expect(blockedCtrl.position.y).toBeCloseTo(0, 5);
    expect(blockedCtrl.position.z).toBeCloseTo(emptyCtrl.position.z, 5);
    expect(blockedCtrl.position.z).toBeLessThan(-2.5);
    expect(blockedCtrl.standingOnEntityId).toBeNull();
  });

  it('cannot single-jump onto a standing player from flat ground, but CAN land on them from an elevated ledge', () => {
    const map = createFlatMapBuilder();
    const standingEntity = [{ id: 'p_stand', x: 0, y: 0, z: 0, isCrouching: false }];

    // Test at both 60Hz and worst-case clamped 20Hz timesteps
    for (const dt of [1 / 60, 0.05]) {
      const ctrl = new PlayerController(new THREE.PerspectiveCamera());
      ctrl.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 });
      ctrl.keys.jump = true;
      ctrl.bufferJump();

      let latched = false;
      const steps = Math.ceil(1.2 / dt);
      for (let i = 0; i < steps; i++) {
        ctrl.update(dt, map, 1.0, standingEntity);
        ctrl.keys.jump = false;
        if (ctrl.standingOnEntityId !== null) {
          latched = true;
        }
      }

      expect(latched).toBe(false);
      expect(ctrl.standingOnEntityId).toBeNull();
      expect(ctrl.isGrounded).toBe(true);
      expect(ctrl.position.y).toBeCloseTo(0, 4);
    }

    // Dropping/jumping from an elevated platform onto a standing entity's head DOES land cleanly at 1.72m
    const elevatedCtrl = new PlayerController(new THREE.PerspectiveCamera());
    elevatedCtrl.spawnAt({ x: 0, y: 2.1, z: 0, yaw: 0 });
    elevatedCtrl.isGrounded = false;
    elevatedCtrl.velocity.set(0, -1.0, 0);

    for (let i = 0; i < 40; i++) {
      elevatedCtrl.update(1 / 60, map, 1.0, standingEntity);
    }
    expect(elevatedCtrl.standingOnEntityId).toBe('p_stand');
    expect(elevatedCtrl.isGrounded).toBe(true);
    expect(elevatedCtrl.position.y).toBeCloseTo(PHYSICS.BOOST_HEAD_HEIGHT_STAND, 3);
  });

  it('jumps cleanly onto a crouched player head, rides uncrouch lift up to 1.72m, and reaches 3.0m+ on secondary jump', () => {
    const map = createFlatMapBuilder();
    const dt = 1 / 60;
    const ctrl = new PlayerController(new THREE.PerspectiveCamera());
    ctrl.spawnAt({ x: 0, y: 0, z: 0.25, yaw: 0 });

    const ally = { id: 'ally_boost', x: 0, y: 0, z: 0, isCrouching: true };

    // 1. Single normal jump onto crouched ally
    ctrl.keys.jump = true;
    ctrl.bufferJump();
    for (let i = 0; i < 60; i++) {
      ctrl.update(dt, map, 1.0, [ally]);
      ctrl.keys.jump = false;
    }

    expect(ctrl.standingOnEntityId).toBe('ally_boost');
    expect(ctrl.isGrounded).toBe(true);
    expect(ctrl.position.y).toBeCloseTo(PHYSICS.BOOST_HEAD_HEIGHT_CROUCH, 3);

    // 2. Bottom ally uncrouches -> top player smoothly lifts to 1.72m while staying grounded!
    ally.isCrouching = false;
    let midLiftY = 0;
    for (let i = 0; i < 45; i++) {
      ctrl.update(dt, map, 1.0, [ally]);
      expect(ctrl.standingOnEntityId).toBe('ally_boost');
      expect(ctrl.isGrounded).toBe(true);
      if (i === 3) {
        midLiftY = ctrl.position.y;
      }
    }

    expect(midLiftY).toBeGreaterThan(PHYSICS.BOOST_HEAD_HEIGHT_CROUCH + 0.1);
    expect(midLiftY).toBeLessThan(PHYSICS.BOOST_HEAD_HEIGHT_STAND - 0.05);
    expect(ctrl.position.y).toBeCloseTo(PHYSICS.BOOST_HEAD_HEIGHT_STAND, 2);

    // 3. Secondary jump from the standing boost head reaches > 3.0m (true tactical boost height!)
    ctrl.keys.jump = true;
    ctrl.bufferJump();
    let maxJumpY = ctrl.position.y;
    for (let i = 0; i < 30; i++) {
      ctrl.update(dt, map, 1.0, [ally]);
      ctrl.keys.jump = false;
      if (i === 0) {
        expect(ctrl.standingOnEntityId).toBeNull();
        expect(ctrl.isGrounded).toBe(false);
      }
      if (ctrl.position.y > maxJumpY) {
        maxJumpY = ctrl.position.y;
      }
    }
    expect(maxJumpY).toBeGreaterThan(3.0);
  });

  it('carries top player horizontally with bottom entity, detaches cleanly on walk-off and entity death', () => {
    const map = createFlatMapBuilder();
    const dt = 1 / 60;
    const ctrl = new PlayerController(new THREE.PerspectiveCamera());
    ctrl.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 });

    const ally = { id: 'runner', x: 0, y: 0, z: 0, isCrouching: true };

    // Jump onto crouched ally
    ctrl.keys.jump = true;
    ctrl.bufferJump();
    for (let i = 0; i < 50; i++) {
      ctrl.update(dt, map, 1.0, [ally]);
      ctrl.keys.jump = false;
    }
    expect(ctrl.standingOnEntityId).toBe('runner');

    // Bottom ally uncrouches and walks +2.4m along +X (run-boost carry)
    ally.isCrouching = false;
    for (let i = 0; i < 40; i++) {
      ally.x += 0.06;
      ctrl.update(dt, map, 1.0, [ally]);
    }
    expect(ctrl.standingOnEntityId).toBe('runner');
    expect(ctrl.isGrounded).toBe(true);
    expect(ctrl.position.x).toBeCloseTo(ally.x, 3);
    expect(ctrl.position.y).toBeCloseTo(PHYSICS.BOOST_HEAD_HEIGHT_STAND, 2);

    // Walking past BOOST_HEAD_RADIUS detaches and drops to floor y = 0
    ctrl.keys.forward = true;
    let detached = false;
    for (let i = 0; i < 90; i++) {
      ctrl.update(dt, map, 1.0, [ally]);
      if (ctrl.standingOnEntityId === null) {
        detached = true;
      }
    }
    ctrl.keys.forward = false;
    expect(detached).toBe(true);
    expect(ctrl.standingOnEntityId).toBeNull();
    expect(ctrl.isGrounded).toBe(true);
    expect(ctrl.position.y).toBeCloseTo(0, 3);

    // Re-mount crouched ally, then ally dies -> immediately detaches and falls smoothly to floor
    ally.x = 0;
    ally.z = 0;
    ally.isCrouching = true;
    ctrl.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 });
    ctrl.keys.jump = true;
    ctrl.bufferJump();
    for (let i = 0; i < 50; i++) {
      ctrl.update(dt, map, 1.0, [ally]);
      ctrl.keys.jump = false;
    }
    expect(ctrl.standingOnEntityId).toBe('runner');

    // Next tick: ally eliminated (omitted from boostEntities)
    ctrl.update(dt, map, 1.0, []);
    expect(ctrl.standingOnEntityId).toBeNull();
    expect(ctrl.isGrounded).toBe(false);

    for (let i = 0; i < 60; i++) {
      ctrl.update(dt, map, 1.0, []);
    }
    expect(ctrl.isGrounded).toBe(true);
    expect(ctrl.position.y).toBeCloseTo(0, 3);
  });

  it('clamps uncrouch boost lift safely below overhead doorway ceilings so top player never clips into roof', () => {
    const ceilingMinY = 3.15;
    const map = createFlatMapBuilder([
      { minX: -2.0, maxX: 2.0, minY: ceilingMinY, maxY: 4.0, minZ: -2.0, maxZ: 2.0 },
    ]);
    const dt = 1 / 60;
    const ctrl = new PlayerController(new THREE.PerspectiveCamera());
    ctrl.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 });

    const ally = { id: 'door_ally', x: 0, y: 0, z: 0, isCrouching: true };

    // Land on crouched ally beneath the 3.15m ceiling (1.12 + 1.85 = 2.97 < 3.15 fits cleanly)
    ctrl.keys.jump = true;
    ctrl.bufferJump();
    for (let i = 0; i < 50; i++) {
      ctrl.update(dt, map, 1.0, [ally]);
      ctrl.keys.jump = false;
    }
    expect(ctrl.standingOnEntityId).toBe('door_ally');
    expect(ctrl.position.y).toBeCloseTo(PHYSICS.BOOST_HEAD_HEIGHT_CROUCH, 3);

    // Ally uncrouches -> full 1.72 + 1.85 = 3.57 would clip ceiling 3.15, so clamp safely below 3.15 - 1.85 = 1.30
    ally.isCrouching = false;
    for (let i = 0; i < 50; i++) {
      ctrl.update(dt, map, 1.0, [ally]);
      expect(ctrl.position.y + PHYSICS.PLAYER_HEIGHT_STAND).toBeLessThanOrEqual(ceilingMinY);
    }

    expect(ctrl.standingOnEntityId).toBe('door_ally');
    expect(ctrl.isGrounded).toBe(true);
    expect(ctrl.position.y).toBeCloseTo(ceilingMinY - PHYSICS.PLAYER_HEIGHT_STAND, 2);
    expect(ctrl.position.y + PHYSICS.PLAYER_HEIGHT_STAND).toBeLessThanOrEqual(ceilingMinY);
  });
});

describe('LAN Crouch Sync & Boostable Entity Extraction', () => {
  it('LanClient sends isCrouching immediately on change, animates remote peers/bots, and exposes getBoostableEntities()', () => {
    const scene = new THREE.Scene();
    const lan = new LanClient(scene);
    lan.setLocalTeam(TEAM.CT);

    // 1. Welcome hydrates existing crouched peer and alive/dead/spec peers
    lan._handleMessage({
      type: 'welcome',
      id: 'p_local',
      team: TEAM.CT,
      peers: [
        {
          id: 'p_croucher',
          name: 'Booster',
          team: TEAM.CT,
          weaponId: 'usps',
          pos: { x: 4, y: 0, z: -2 },
          yaw: 0,
          hp: 100,
          alive: true,
          isCrouching: true,
        },
        {
          id: 'p_spec',
          name: 'Observer',
          team: TEAM.SPECTATOR,
          pos: { x: 0, y: 0, z: 0 },
          alive: false,
          isCrouching: true,
        },
      ],
      bots: [
        {
          id: 'bot_planter',
          name: 'Viper',
          team: TEAM.T,
          x: -3,
          y: 0,
          z: 5,
          yaw: 0,
          hp: 100,
          alive: true,
          planting: true,
        },
        {
          id: 'bot_dead',
          name: 'Ghost',
          team: TEAM.T,
          pos: { x: 1, y: 0, z: 1 },
          yaw: 0,
          hp: 0,
          alive: false,
          isCrouching: true,
        },
      ],
    });

    const peer = lan.getPeerById('p_croucher');
    const rBot = lan.getRemoteBotById('bot_planter');
    expect(peer.isCrouching).toBe(true);
    expect(rBot.isCrouching).toBe(true);

    // getBoostableEntities includes ONLY living non-spectator peers + living remote bots
    const boostables = lan.getBoostableEntities();
    expect(boostables).toHaveLength(2);
    expect(boostables).toContainEqual({
      id: 'p_croucher',
      x: 4,
      y: 0,
      z: -2,
      isCrouching: true,
    });
    expect(boostables).toContainEqual({
      id: 'bot_planter',
      x: -3,
      y: 0,
      z: 5,
      isCrouching: true,
    });

    // 2. Updating LanClient animates crouched 3D SoldierModel visibly
    for (let i = 0; i < 15; i++) {
      lan.update(0.05, null);
    }
    expect(peer.model.crouchAmount).toBeGreaterThan(0.85);
    expect(rBot.model.crouchAmount).toBeGreaterThan(0.85);

    // 3. peer_state uncrouches peer cleanly
    lan._handleMessage({
      type: 'peer_state',
      id: 'p_croucher',
      pos: { x: 4, y: 0, z: -2 },
      yaw: 0,
      pitch: 0,
      weaponId: 'usps',
      hp: 100,
      alive: true,
      isCrouching: false,
    });
    expect(peer.isCrouching).toBe(false);
    expect(lan.getBoostableEntities().find((e) => e.id === 'p_croucher')?.isCrouching).toBe(false);

    // 4. Local crouch toggle transmits state immediately without waiting 50ms
    const sent = [];
    lan.connected = true;
    lan.ws = { readyState: 1, send: (raw) => sent.push(JSON.parse(raw)) };

    // Initial tick with standing + same weapon triggers initial weapon sync
    lan.update(0.01, {
      pos: { x: 0, y: 0, z: 0 },
      yaw: 0,
      pitch: 0,
      weaponId: 'ak47',
      hp: 100,
      alive: true,
      isCrouching: false,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].isCrouching).toBe(false);

    // Standing still 10ms later -> no send yet (under 50ms interval)
    lan.update(0.01, {
      pos: { x: 0, y: 0, z: 0 },
      yaw: 0,
      pitch: 0,
      weaponId: 'ak47',
      hp: 100,
      alive: true,
      isCrouching: false,
    });
    expect(sent).toHaveLength(1);

    // Flip to crouching 10ms later -> IMMEDIATE send!
    lan.update(0.01, {
      pos: { x: 0, y: 0, z: 0 },
      yaw: 0,
      pitch: 0,
      weaponId: 'ak47',
      hp: 100,
      alive: true,
      isCrouching: true,
    });
    expect(sent).toHaveLength(2);
    expect(sent[1].type).toBe('state');
    expect(sent[1].isCrouching).toBe(true);

    // Flip back to standing 10ms later -> IMMEDIATE send!
    lan.update(0.01, {
      pos: { x: 0, y: 0, z: 0 },
      yaw: 0,
      pitch: 0,
      weaponId: 'ak47',
      hp: 100,
      alive: true,
      isCrouching: false,
    });
    expect(sent).toHaveLength(3);
    expect(sent[2].isCrouching).toBe(false);

    lan.disconnect();
  });

  it('lan-server relays isCrouching in peer_state broadcasts and includes it in welcome peer snapshots', async () => {
    const server = createLanServer({ getIps: () => ['127.0.0.1'] });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    let clientA;
    let clientB;
    let clientC;
    try {
      const { port } = server.address();
      clientA = await connectRawWsClient(port);
      const welcomeA = await clientA.waitFor((m) => m.type === 'welcome');

      clientB = await connectRawWsClient(port);
      await clientB.waitFor((m) => m.type === 'welcome');

      // Client A crouches -> Client B immediately receives peer_state with isCrouching: true
      clientA.send({
        type: 'state',
        pos: { x: 1, y: 0, z: 2 },
        yaw: 0.5,
        pitch: 0,
        weaponId: 'usps',
        hp: 100,
        alive: true,
        isCrouching: true,
      });

      const peerState = await clientB.waitFor(
        (m) => m.type === 'peer_state' && m.id === welcomeA.id
      );
      expect(peerState.isCrouching).toBe(true);

      // Client C joins while Client A is crouched -> welcome snapshot includes isCrouching: true
      clientC = await connectRawWsClient(port);
      const welcomeC = await clientC.waitFor((m) => m.type === 'welcome');
      const peerAInWelcome = welcomeC.peers.find((p) => p.id === welcomeA.id);
      expect(peerAInWelcome).toBeDefined();
      expect(peerAInWelcome.isCrouching).toBe(true);
    } finally {
      clientA?.close();
      clientB?.close();
      clientC?.close();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('CSGame._stepSimulation passes living bots + LAN boostables to PlayerController and syncs local isCrouching to LanClient', () => {
    const map = createFlatMapBuilder();
    const playerCtrl = new PlayerController(new THREE.PerspectiveCamera());
    playerCtrl.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 });
    playerCtrl.keys.crouch = true;

    let receivedBoostEntities = null;
    const origUpdate = playerCtrl.update.bind(playerCtrl);
    playerCtrl.update = (dt, mb, speedRatio, boostEntities) => {
      receivedBoostEntities = boostEntities;
      return origUpdate(dt, mb, speedRatio, boostEntities);
    };

    let receivedLanState = null;
    const mockGame = {
      isLanMatch: false,
      selectedMode: GAME_MODE.DEATHMATCH,
      settings: { fov: 80 },
      camera: playerCtrl.camera,
      mapBuilder: map,
      playerCtrl,
      player: {
        id: 'player',
        name: 'Player',
        team: TEAM.CT,
        hp: 100,
        alive: true,
        kills: 0,
        deaths: 0,
        assists: 0,
        mvps: 0,
      },
      match: {
        mode: GAME_MODE.DEATHMATCH,
        phase: ROUND_PHASE.LIVE,
        phaseTimer: 100,
        update: () => null,
      },
      weapons: {
        triggerHeld: false,
        burstRemaining: 0,
        isCyclingBolt: false,
        getActiveWeapon: () => ({ id: 'usps', def: { moveSpeedRatio: 0.96, automatic: false } }),
        getZoomFov: (fov) => fov,
        setTrigger: () => {},
        update: () => {},
      },
      viewmodel: { update: () => {} },
      bomb: {
        state: 'carried',
        carrierId: null,
        plantingEntityId: null,
        defusingEntityId: null,
        position: new THREE.Vector3(),
        update: () => null,
      },
      droppedWeapons: { findNearest: () => null, update: () => {} },
      grenades: { update: () => {} },
      effects: { update: () => {} },
      audio: { updateListener: () => {}, playFootstep: () => {} },
      bots: {
        bots: [
          {
            id: 'bot_ct_0',
            name: 'Kestrel',
            team: TEAM.CT,
            alive: true,
            hp: 100,
            yaw: 0,
            weaponId: 'm4a4',
            position: new THREE.Vector3(2, 0, 1),
            isCrouching: true,
            blindTimer: 0,
          },
          {
            id: 'bot_ct_dead',
            name: 'Fallen',
            team: TEAM.CT,
            alive: false,
            hp: 0,
            yaw: 0,
            weaponId: 'usps',
            position: new THREE.Vector3(3, 0, 1),
            isCrouching: true,
            blindTimer: 0,
          },
        ],
        alertNearbyBots: () => {},
        update: () => {},
      },
      lan: {
        peers: new Map(),
        remoteBots: new Map(),
        getBoostableEntities: () => [{ id: 'p_2', x: -1, y: 0, z: 2, isCrouching: true }],
        update: (_dt, localState) => {
          receivedLanState = localState;
        },
      },
      hud: {
        buyMenuOpen: false,
        isGameChatOpen: false,
        update: () => {},
        renderScoreboard: () => {},
      },
      isWeaponFiringLocked: () => false,
    };

    CSGame.prototype._stepSimulation.call(mockGame, 1 / 60, 1000);

    expect(receivedBoostEntities).toEqual([
      { id: 'bot_ct_0', x: 2, y: 0, z: 1, isCrouching: true },
      { id: 'p_2', x: -1, y: 0, z: 2, isCrouching: true },
    ]);
    expect(receivedLanState).not.toBeNull();
    expect(receivedLanState.isCrouching).toBe(true);

    // Host bots_sync serialization also preserves bot crouch state
    const botSnap = CSGame.prototype._buildLanBotSnapshot.call(mockGame);
    expect(botSnap[0].isCrouching).toBe(true);
  });
});
