import { EventEmitter } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_MAP_ROTATION,
  DedicatedMatchEngine,
  hasLineOfSight,
} from '../../../server/dedicated-engine.js';
import {
  MAP_ALIASES,
  MODE_ALIASES,
  SLASH_HELP_TEXT,
  VoteManager,
  parseSlashCommand,
  sanitizeCallsign,
} from '../../../server/vote-manager.js';
import {
  RateLimiter,
  buildPublicInviteUrl,
  createStaticAssetHandler,
  generateAccessToken,
  isPrivateLanAddress,
  startWanTunnel,
  verifyAccessToken,
} from '../../../server/wan-security.js';
import {
  BOMB_CONFIG,
  BOT_DIFFICULTY,
  GAME_MODE,
  HITBOX_ZONE,
  ROUND_PHASE,
  TEAM,
} from '../../../src/cs/constants.js';
import { MAPS } from '../../../src/cs/maps/mapsData.js';
import { WEAPONS, calculateShotDamage } from '../../../src/cs/weapons/WeaponCatalog.js';

function createSeededRng(seed = 1337) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createMockResponse() {
  const res = {
    statusCode: 0,
    headers: {},
    body: null,
    ended: false,
    writeHead(code, hdrs = {}) {
      this.statusCode = code;
      this.headers = { ...hdrs };
    },
    end(chunk = null) {
      this.body = chunk;
      this.ended = true;
    },
  };
  return res;
}

describe('DedicatedMatchEngine', () => {
  it('boots an always-on 5v5 all-NPC Bomb Defusal match with 0 humans connected', () => {
    const events = [];
    const engine = new DedicatedMatchEngine({
      onEvent: (e) => events.push(e),
    });

    const snap = engine.getMatchSnapshot();
    const bots = engine.getBotsSnapshot();

    expect(DEFAULT_MAP_ROTATION).toEqual(['de_dustline', 'de_temple', 'de_mirage']);
    expect(snap.mapId).toBe('de_dustline');
    expect(snap.mode).toBe(GAME_MODE.COMPETITIVE);
    expect(snap.phase).toBe(ROUND_PHASE.FREEZE);
    expect(snap.humanCount).toBe(0);
    expect(snap.botCount).toBe(10);
    expect(snap.teams[TEAM.CT].bots).toBe(5);
    expect(snap.teams[TEAM.T].bots).toBe(5);
    expect(snap.bomb.state).toBe('carried');
    expect(snap.bomb.carrierId).toBeTruthy();

    expect(bots).toHaveLength(10);
    expect(bots.every((b) => b.alive && b.hp === 100 && typeof b.weaponId === 'string')).toBe(true);
    expect(events.some((e) => e.type === 'round_start')).toBe(true);
    expect(events.some((e) => e.type === 'bots_sync')).toBe(true);
  });

  it('computes accurate 3D slab-raycast line of sight against map geometry', () => {
    const dustBoxes = MAPS.de_dustline.boxes;
    // Direct spawn-to-spawn sightline must be blocked by spawn screen walls
    expect(hasLineOfSight({ x: 0, y: 1.68, z: 48 }, { x: 0, y: 1.68, z: -48 }, dustBoxes)).toBe(
      false
    );
    // Short unobstructed sightline inside T spawn courtyard
    expect(hasLineOfSight({ x: -4, y: 1.68, z: 47 }, { x: 4, y: 1.68, z: 47 }, dustBoxes)).toBe(
      true
    );
  });

  it('balances joining human players across CT and T by replacing NPCs and takes over alive NPC mid-round', () => {
    const events = [];
    const engine = new DedicatedMatchEngine({
      freezeDuration: 1,
      onEvent: (e) => events.push(e),
    });

    // Advance from FREEZE to LIVE and move a CT bot to a custom position & HP
    for (let i = 0; i < 25; i++) {
      engine.tick(0.05);
    }
    expect(engine.getMatchSnapshot().phase).toBe(ROUND_PHASE.LIVE);

    // Move all CT bots slightly so we can verify mid-round position/HP takeover
    for (const bot of engine.bots.values()) {
      if (bot.team === TEAM.CT) {
        bot.pos = { x: 12.5, y: 0, z: -24.0 };
        bot.hp = 77;
      }
    }

    const join1 = engine.addHumanPlayer({ id: 'h1', name: 'Alex' });
    expect(join1.ok).toBe(true);
    expect(join1.team).toBe(TEAM.CT);
    expect(join1.replacedBotId).toBeTruthy();
    expect(join1.aliveNow).toBe(true);
    expect(join1.hp).toBe(77);
    expect(join1.spawnPos.x).toBeCloseTo(12.5, 1);

    let snap = engine.getMatchSnapshot();
    expect(snap.teams[TEAM.CT].humans).toBe(1);
    expect(snap.teams[TEAM.CT].bots).toBe(4);
    expect(snap.teams[TEAM.CT].total).toBe(5);
    expect(snap.teams[TEAM.T].bots).toBe(5);

    // Second human automatically balances to T (even if they requested CT!)
    const join2 = engine.addHumanPlayer({ id: 'h2', name: 'Jordan', preferredTeam: TEAM.CT });
    expect(join2.ok).toBe(true);
    expect(join2.team).toBe(TEAM.T);
    expect(join2.replacedBotId).toBeTruthy();
    expect(join2.aliveNow).toBe(true);

    snap = engine.getMatchSnapshot();
    expect(snap.teams[TEAM.CT].total).toBe(5);
    expect(snap.teams[TEAM.T].total).toBe(5);
    expect(snap.teams[TEAM.T].humans).toBe(1);
    expect(snap.teams[TEAM.T].bots).toBe(4);
    expect(
      events.some(
        (e) => e.type === 'system_chat' && e.text.includes('Player Alex joined Defenders')
      )
    ).toBe(true);
  });

  it('swaps NPCs cleanly when a human switches teams or moves to spectators, and backfills on disconnect', () => {
    const events = [];
    const engine = new DedicatedMatchEngine({
      freezeDuration: 5,
      onEvent: (e) => events.push(e),
    });

    const join = engine.addHumanPlayer({ id: 'h1', name: 'Alex', preferredTeam: TEAM.CT });
    expect(join.team).toBe(TEAM.CT);
    expect(engine.getMatchSnapshot().teams[TEAM.CT].bots).toBe(4);
    expect(engine.getMatchSnapshot().teams[TEAM.T].bots).toBe(5);

    // Switch CT -> T: spawns 1 CT NPC, removes 1 T NPC
    const sw1 = engine.switchHumanTeam('h1', TEAM.T);
    expect(sw1.ok).toBe(true);
    expect(sw1.team).toBe(TEAM.T);
    expect(sw1.spawnedBotId).toBeTruthy();
    expect(sw1.replacedBotId).toBeTruthy();

    let snap = engine.getMatchSnapshot();
    expect(snap.teams[TEAM.CT].humans).toBe(0);
    expect(snap.teams[TEAM.CT].bots).toBe(5);
    expect(snap.teams[TEAM.T].humans).toBe(1);
    expect(snap.teams[TEAM.T].bots).toBe(4);

    // Switch T -> SPEC: spawns replacement T NPC so T is back to 5 bots
    const swSpec = engine.switchHumanTeam('h1', TEAM.SPECTATOR);
    expect(swSpec.ok).toBe(true);
    expect(swSpec.team).toBe(TEAM.SPECTATOR);
    snap = engine.getMatchSnapshot();
    expect(snap.teams[TEAM.T].humans).toBe(0);
    expect(snap.teams[TEAM.T].bots).toBe(5);

    // Switch back to CT then disconnect -> immediately backfills CT bot!
    engine.switchHumanTeam('h1', TEAM.CT);
    expect(engine.getMatchSnapshot().teams[TEAM.CT].bots).toBe(4);

    const rem = engine.removeHumanPlayer('h1');
    expect(rem.ok).toBe(true);
    expect(rem.team).toBe(TEAM.CT);
    expect(rem.backfillBotId).toBeTruthy();

    snap = engine.getMatchSnapshot();
    expect(snap.humanCount).toBe(0);
    expect(snap.botCount).toBe(10);
    expect(snap.teams[TEAM.CT].bots).toBe(5);
    expect(snap.teams[TEAM.T].bots).toBe(5);
    expect(
      events.some(
        (e) =>
          e.type === 'system_chat' &&
          e.text.includes('Player Alex left') &&
          e.text.includes('deployed to Defenders')
      )
    ).toBe(true);
  });

  it('runs headless NPC combat, C4 planting/defusal, and emits take_damage on humans', () => {
    const events = [];
    const engine = new DedicatedMatchEngine({
      freezeDuration: 0.5,
      teamSize: 2,
      difficulty: 'elite',
      rng: () => 0.1, // deterministic high-accuracy shots
      onEvent: (e) => events.push(e),
    });

    engine.addHumanPlayer({ id: 'h_ct', name: 'DefenderOne', preferredTeam: TEAM.CT });

    // Enter LIVE phase
    for (let i = 0; i < 15; i++) {
      engine.tick(0.05);
    }
    expect(engine.getMatchSnapshot().phase).toBe(ROUND_PHASE.LIVE);

    // Place a T bot and human CT in unobstructed LOS so bot shoots human
    const tBot = Array.from(engine.bots.values()).find((b) => b.team === TEAM.T);
    const otherT = Array.from(engine.bots.values()).find(
      (b) => b.team === TEAM.T && b.id !== tBot.id
    );
    const ctBot = Array.from(engine.bots.values()).find((b) => b.team === TEAM.CT);

    tBot.pos = { x: 0, y: 0, z: 47 };
    tBot.weaponId = 'ak47';
    engine.updateHumanState('h_ct', { pos: { x: 4, y: 0, z: 47 }, hp: 100, alive: true });

    // Place second T bot as carrier directly on Bombsite A to test headless C4 plant
    engine.bomb.state = 'carried';
    engine.bomb.carrierId = otherT.id;
    otherT.targetSite = 'A';
    otherT.pos = { x: 36, y: 2.0, z: -29 };
    // Keep CT bot far away until after plant
    ctBot.pos = { x: -35, y: 0, z: -31 };

    // Tick 4 seconds -> T bot shoots human AND carrier plants C4!
    for (let i = 0; i < 80; i++) {
      engine.tick(0.05);
    }

    expect(events.some((e) => e.type === 'bot_shoot')).toBe(true);
    expect(events.some((e) => e.type === 'take_damage' && e.targetId === 'h_ct')).toBe(true);
    expect(events.some((e) => e.type === 'bomb_event' && e.action === 'planted')).toBe(true);
    expect(engine.getMatchSnapshot().phase).toBe(ROUND_PHASE.BOMB_PLANTED);

    // Move living CT bot onto planted C4 and kill all T bots so CT defuses cleanly!
    for (const b of engine.bots.values()) {
      if (b.team === TEAM.T) {
        b.alive = false;
        b.hp = 0;
      }
    }
    ctBot.alive = true;
    ctBot.hp = 100;
    ctBot.hasDefuseKit = true;
    ctBot.pos = { ...engine.bomb.pos };

    for (let i = 0; i < Math.ceil((BOMB_CONFIG.DEFUSE_KIT_TIME + 0.5) / 0.05); i++) {
      engine.tick(0.05);
    }

    expect(events.some((e) => e.type === 'bomb_event' && e.action === 'defused')).toBe(true);
    expect(
      events.some(
        (e) => e.type === 'round_end' && e.winnerTeam === TEAM.CT && e.reason === 'bomb_defused'
      )
    ).toBe(true);
  });

  it('enforces immediate CT-wipe round end even after C4 is planted', () => {
    const events = [];
    const engine = new DedicatedMatchEngine({
      freezeDuration: 0.2,
      teamSize: 2,
      onEvent: (e) => events.push(e),
    });

    engine.addHumanPlayer({ id: 'h_t', name: 'StrikerOne', preferredTeam: TEAM.T });
    for (let i = 0; i < 10; i++) {
      engine.tick(0.05);
    }
    expect(engine.getMatchSnapshot().phase).toBe(ROUND_PHASE.LIVE);

    // Plant C4 authoritatively via human bomb event
    const plant = engine.handleHumanBombEvent({
      actorId: 'h_t',
      action: 'planted',
      siteId: 'A',
      pos: { x: 36, y: 2.0, z: -29 },
    });
    expect(plant.ok).toBe(true);
    expect(engine.getMatchSnapshot().phase).toBe(ROUND_PHASE.BOMB_PLANTED);

    // Eliminate every CT bot -> round MUST end immediately in T victory even though C4 is ticking!
    const ctBots = Array.from(engine.bots.values()).filter((b) => b.team === TEAM.CT);
    for (const ct of ctBots) {
      const hit = engine.applyHumanHitOnBot({
        fromId: 'h_t',
        fromName: 'StrikerOne',
        fromTeam: TEAM.T,
        botId: ct.id,
        weaponId: 'ak47',
        damage: 150,
        isHeadshot: true,
      });
      expect(hit.ok).toBe(true);
      expect(hit.killed).toBe(true);
    }

    const snap = engine.getMatchSnapshot();
    expect(snap.phase).toBe(ROUND_PHASE.ROUND_END);
    expect(snap.lastRoundWinner).toBe(TEAM.T);
    expect(snap.lastRoundReason).toBe('elimination');
    expect(snap.score[TEAM.T]).toBe(1);
    expect(events.filter((e) => e.type === 'player_killed')).toHaveLength(2);
  });

  it('rotates automatically through de_dustline -> de_temple -> de_mirage -> de_dustline after match completion', () => {
    const rotations = [];
    const engine = new DedicatedMatchEngine({
      mapRotation: DEFAULT_MAP_ROTATION,
      mrFormat: 3, // First to 4 wins
      teamSize: 1,
      freezeDuration: 0.2,
      intermissionDuration: 0.5,
      onEvent: (e) => {
        if (e.type === 'map_rotate') {
          rotations.push(e.mapId);
        }
      },
    });

    const finishCurrentMatch = () => {
      // MR3: 3 rounds per half, first to 4 wins (halftime swaps sides after round 3!)
      for (let round = 0; round < 7; round++) {
        // Wait through round_end (4.5s) + halftime (4.2s) + freeze (0.2s) until LIVE or MATCH_END
        for (let step = 0; step < 240; step++) {
          const ph = engine.getMatchSnapshot().phase;
          if (ph === ROUND_PHASE.LIVE || ph === ROUND_PHASE.MATCH_END) {
            break;
          }
          engine.tick(0.05);
        }
        const snap = engine.getMatchSnapshot();
        if (snap.phase === ROUND_PHASE.MATCH_END) {
          break;
        }
        // Before halftime wipe T so CT leads 3-0; after halftime swap CT score moved to T,
        // so wipe CT to give T the 4th winning round (4-0)!
        const victimTeam = snap.halfSwapped ? TEAM.CT : TEAM.T;
        const killerTeam = snap.halfSwapped ? TEAM.T : TEAM.CT;
        for (const bot of engine.bots.values()) {
          if (bot.team === victimTeam && bot.alive) {
            engine.applyHumanHitOnBot({
              fromId: 'admin_actor',
              fromName: 'Admin',
              fromTeam: killerTeam,
              botId: bot.id,
              weaponId: 'awp',
              damage: 200,
            });
          }
        }
      }
      expect(engine.getMatchSnapshot().phase).toBe(ROUND_PHASE.MATCH_END);
      // Step through intermission to trigger automatic map rotation
      for (let step = 0; step < 20; step++) {
        engine.tick(0.05);
      }
    };

    expect(engine.getMatchSnapshot().mapId).toBe('de_dustline');
    finishCurrentMatch();
    expect(engine.getMatchSnapshot().mapId).toBe('de_temple');

    finishCurrentMatch();
    expect(engine.getMatchSnapshot().mapId).toBe('de_mirage');

    finishCurrentMatch();
    expect(engine.getMatchSnapshot().mapId).toBe('de_dustline');

    expect(rotations).toEqual(['de_temple', 'de_mirage', 'de_dustline']);
  });

  it('supports immediate live switchMap and switchMode while preserving connected humans', () => {
    const events = [];
    const engine = new DedicatedMatchEngine({
      onEvent: (e) => events.push(e),
    });

    engine.addHumanPlayer({ id: 'h1', name: 'Alex', preferredTeam: TEAM.CT });

    const mapRes = engine.switchMap('de_mirage');
    expect(mapRes.ok).toBe(true);
    expect(mapRes.displayName).toBe('Kasbah');
    expect(engine.getMatchSnapshot().mapId).toBe('de_mirage');
    expect(engine.getMatchSnapshot().humanCount).toBe(1);
    expect(engine.getMatchSnapshot().teams[TEAM.CT].total).toBe(5);

    const modeRes = engine.switchMode(GAME_MODE.DEATHMATCH);
    expect(modeRes.ok).toBe(true);
    expect(engine.getMatchSnapshot().mode).toBe(GAME_MODE.DEATHMATCH);
    expect(engine.getMatchSnapshot().phase).toBe(ROUND_PHASE.LIVE);

    expect(engine.switchMap('nonexistent_map').ok).toBe(false);
    expect(engine.switchMode('invalid_mode').ok).toBe(false);
    expect(events.filter((e) => e.type === 'map_rotate')).toHaveLength(2);

    // Start/stop interval cleanly
    engine.start();
    engine.stop();
  });

  it('prevents pixel-stacking across 15s of live 5v5 de_dustline Bomb Defusal, fans out squad roles, and exposes isCrouching', () => {
    const engine = new DedicatedMatchEngine({
      mapRotation: ['de_dustline'],
      freezeDuration: 0.2,
      difficulty: 'regular',
      rng: createSeededRng(2026),
    });

    // Verify CT squad covers A, B, and MID with distinct collision-verified hold anchors
    const ctBots = Array.from(engine.bots.values()).filter((b) => b.team === TEAM.CT);
    const tBots = Array.from(engine.bots.values()).filter((b) => b.team === TEAM.T);
    expect(ctBots).toHaveLength(5);
    expect(tBots).toHaveLength(5);

    const ctRoles = new Set(ctBots.map((b) => b.defendRole));
    expect(ctRoles.has('A')).toBe(true);
    expect(ctRoles.has('B')).toBe(true);
    expect(ctRoles.has('MID')).toBe(true);

    for (let i = 0; i < ctBots.length; i++) {
      for (let j = i + 1; j < ctBots.length; j++) {
        const dAnchor = Math.hypot(
          ctBots[i].holdAnchor.x - ctBots[j].holdAnchor.x,
          ctBots[i].holdAnchor.z - ctBots[j].holdAnchor.z
        );
        expect(dAnchor).toBeGreaterThanOrEqual(2.8);
      }
    }

    // Verify T squad splits execute site + 1 lurker on opposite flank
    expect(tBots.filter((b) => b.isLurker)).toHaveLength(1);
    const tTargets = new Set(tBots.map((b) => b.targetSite));
    expect(tTargets.size).toBe(2);

    // Serialized bots expose isCrouching boolean
    const initSnap = engine.getBotsSnapshot();
    expect(initSnap.every((b) => typeof b.isCrouching === 'boolean')).toBe(true);

    // Advance from FREEZE into LIVE
    for (let i = 0; i < 6; i++) {
      engine.tick(0.05);
    }
    expect(engine.getMatchSnapshot().phase).toBe(ROUND_PHASE.LIVE);

    // Simulate 15 seconds (300 ticks) of live 5v5 Bomb Defusal and verify zero pixel-stacking every tick
    let minPairSeparation = Infinity;
    for (let step = 0; step < 300; step++) {
      engine.tick(0.05);
      const phase = engine.getMatchSnapshot().phase;
      if (phase !== ROUND_PHASE.LIVE && phase !== ROUND_PHASE.BOMB_PLANTED) {
        break;
      }
      const living = engine.getBotsSnapshot().filter((b) => b.alive);
      for (let i = 0; i < living.length; i++) {
        for (let j = i + 1; j < living.length; j++) {
          if (Math.abs(living[i].y - living[j].y) > 1.5) {
            continue;
          }
          const d = Math.hypot(living[i].x - living[j].x, living[i].z - living[j].z);
          if (d < minPairSeparation) {
            minPairSeparation = d;
          }
        }
      }
    }
    expect(minPairSeparation).toBeGreaterThanOrEqual(0.9);

    // Verify living bots fanned out across distinct map zones (not piled in spawn or on one pixel)
    const livingEnd = engine.getBotsSnapshot().filter((b) => b.alive);
    expect(livingEnd.length).toBeGreaterThanOrEqual(2);
    const xs = livingEnd.map((b) => b.x);
    const zs = livingEnd.map((b) => b.z);
    const span = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
    expect(span).toBeGreaterThan(25);

    // Verify _alertSquad spreads alerted teammates radially instead of assigning one shared pixel
    engine._alertSquad(TEAM.CT, { x: 0, y: 0, z: 0 }, 120);
    const alertedCt = ctBots.filter((b) => b.alive && b.alertPos);
    for (let i = 0; i < alertedCt.length; i++) {
      for (let j = i + 1; j < alertedCt.length; j++) {
        const dAlert = Math.hypot(
          alertedCt[i].alertPos.x - alertedCt[j].alertPos.x,
          alertedCt[i].alertPos.z - alertedCt[j].alertPos.z
        );
        expect(dAlert).toBeGreaterThan(1.5);
      }
    }

    // Verify forced overlap on identical pixel separates cleanly via deterministic tie-breaker
    const pair = livingEnd.slice(0, 2).map((s) => engine.bots.get(s.id));
    pair[0].pos = { x: 0, y: 0, z: 10 };
    pair[1].pos = { x: 0, y: 0, z: 10 };
    for (let i = 0; i < 6; i++) {
      engine._applyAllBotSeparations(0.05);
    }
    expect(
      Math.hypot(pair[0].pos.x - pair[1].pos.x, pair[0].pos.z - pair[1].pos.z)
    ).toBeGreaterThanOrEqual(0.95);
  });

  it('enforces fair human-like gunplay: forward vision cone, reaction delay, bounded bursts, Regular 0.65x diffScale, drop-in grace, and moving-target survivability', () => {
    // 1. Forward vision cone: bot does NOT spot or shoot an enemy standing quietly 180° behind at 12m
    const rearEvents = [];
    const rearEngine = new DedicatedMatchEngine({
      mapRotation: ['de_dustline'],
      freezeDuration: 0.1,
      teamSize: 1,
      difficulty: 'regular',
      rng: createSeededRng(101),
      onEvent: (e) => rearEvents.push(e),
    });
    rearEngine.addHumanPlayer({ id: 'h_ct', name: 'Flanker', preferredTeam: TEAM.CT });
    for (let i = 0; i < 4; i++) {
      rearEngine.tick(0.05);
    }
    expect(rearEngine.getMatchSnapshot().phase).toBe(ROUND_PHASE.LIVE);

    const rearHuman = rearEngine.humans.get('h_ct');
    rearHuman.spawnGraceTimer = 0;
    const rearBot = Array.from(rearEngine.bots.values()).find((b) => b.team === TEAM.T);
    rearBot.pos = { x: 0, y: 0, z: 22 };
    rearBot.holdAnchor = { x: 0, y: 0, z: 22 };
    rearBot.yaw = 0; // Facing -Z (away from +Z)
    rearBot.targetYaw = 0;
    rearBot.weaponId = 'ak47';
    rearEngine.updateHumanState('h_ct', { pos: { x: 0, y: 0, z: 34 }, hp: 100, alive: true });

    // Confirm unobstructed LOS so only the forward vision cone blocks instant spotting
    expect(
      hasLineOfSight({ x: 0, y: 1.68, z: 22 }, { x: 0, y: 1.68, z: 34 }, MAPS.de_dustline.boxes)
    ).toBe(true);

    for (let i = 0; i < 8; i++) {
      rearBot.yaw = 0;
      rearBot.targetYaw = 0;
      rearEngine.tick(0.05);
    }
    expect(rearBot.spottedEnemyId).not.toBe('h_ct');
    expect(rearEvents.filter((e) => e.type === 'bot_shoot')).toHaveLength(0);

    // 2. Drop-in spawnGraceTimer protects a newly joined human mid-round for 1.0s
    const graceEvents = [];
    const graceEngine = new DedicatedMatchEngine({
      mapRotation: ['de_dustline'],
      freezeDuration: 0.1,
      teamSize: 2,
      difficulty: 'elite',
      rng: () => 0.45,
      onEvent: (e) => graceEvents.push(e),
    });
    for (let i = 0; i < 4; i++) {
      graceEngine.tick(0.05);
    }
    graceEngine.addHumanPlayer({ id: 'h_join', name: 'DropIn', preferredTeam: TEAM.CT });
    const joinHuman = graceEngine.humans.get('h_join');
    expect(joinHuman.spawnGraceTimer).toBeCloseTo(1.0, 2);

    const graceT = Array.from(graceEngine.bots.values()).find((b) => b.team === TEAM.T);
    for (const b of graceEngine.bots.values()) {
      if (b.id !== graceT.id) {
        b.alive = false;
        b.hp = 0;
      }
    }
    graceT.pos = { x: 0, y: 0, z: 24 };
    graceT.holdAnchor = { x: 0, y: 0, z: 24 };
    graceT.yaw = 0;
    graceT.targetYaw = 0;
    graceT.weaponId = 'ak47';
    graceEngine.updateHumanState('h_join', { pos: { x: 0, y: 0, z: 14 }, hp: 100, alive: true });
    for (let i = 0; i < 12; i++) {
      graceEngine.tick(0.05); // 0.60s < 1.0s grace
    }
    expect(
      graceEvents.filter((e) => e.type === 'take_damage' && e.targetId === 'h_join')
    ).toHaveLength(0);

    // 3. Reaction delay, smooth yaw turn rate, bounded burst pause (>0.3s), and Regular 0.65x diffScale
    const duelEvents = [];
    const duelEngine = new DedicatedMatchEngine({
      mapRotation: ['de_dustline'],
      freezeDuration: 0.1,
      teamSize: 1,
      difficulty: 'regular',
      rng: () => 0.45, // deterministic dead-center chest hits (0.45 - 0.45 = 0; >= 0.12 headshotChance)
      onEvent: (e) => duelEvents.push(e),
    });
    duelEngine.addHumanPlayer({ id: 'h_duel', name: 'Duelist', preferredTeam: TEAM.CT });
    for (let i = 0; i < 4; i++) {
      duelEngine.tick(0.05);
    }
    const duelHuman = duelEngine.humans.get('h_duel');
    duelHuman.spawnGraceTimer = 0;
    const duelBot = Array.from(duelEngine.bots.values()).find((b) => b.team === TEAM.T);
    duelBot.pos = { x: 0, y: 0, z: 24 };
    duelBot.holdAnchor = { x: 0, y: 0, z: 24 };
    duelBot.yaw = 0;
    duelBot.targetYaw = 0;
    duelBot.weaponId = 'ak47';
    duelBot.ammo = 30;
    duelEngine.updateHumanState('h_duel', {
      pos: { x: 0, y: 0, z: 14 },
      hp: 100,
      armor: 0,
      hasHelmet: false,
      alive: true,
    });

    // Regular reactionMs is 400ms (with 0.45 rng -> ~414ms): must NOT fire within first 300ms
    for (let i = 0; i < 6; i++) {
      duelEngine.tick(0.05);
    }
    expect(duelBot.spottedEnemyId).toBe('h_duel');
    expect(duelEvents.filter((e) => e.type === 'bot_shoot')).toHaveLength(0);

    // Continue ticking until first burst completes and observe real burstPauseTimer > 0.3s
    let maxObservedBurstPause = 0;
    for (let i = 0; i < 24; i++) {
      duelEngine.tick(0.05);
      if (duelBot.burstPauseTimer > maxObservedBurstPause) {
        maxObservedBurstPause = duelBot.burstPauseTimer;
      }
      if (maxObservedBurstPause > 0) {
        break;
      }
    }
    expect(maxObservedBurstPause).toBeGreaterThan(0.3);
    const shotsInFirstBurst = duelEvents.filter((e) => e.type === 'bot_shoot').length;
    expect(shotsInFirstBurst).toBeGreaterThanOrEqual(3);
    expect(shotsInFirstBurst).toBeLessThanOrEqual(4);

    // Verify Regular 0.65x diffScale applied to human take_damage (vs unscaled AK47 chest hit)
    const firstDmg = duelEvents.find((e) => e.type === 'take_damage' && e.targetId === 'h_duel');
    expect(firstDmg).toBeDefined();
    expect(firstDmg.isHeadshot).toBe(false);
    const rawChest = calculateShotDamage({
      weapon: WEAPONS.ak47,
      zone: HITBOX_ZONE.CHEST,
      distance: 10,
      targetArmor: 0,
      targetHelmet: false,
    });
    expect(firstDmg.damage).toBe(Math.max(1, Math.round(rawChest.hpDamage * 0.65)));
    expect(firstDmg.damage).toBeLessThan(rawChest.hpDamage);

    // Verify smooth yaw turn speed (no instant 180° 1-tick snap on damage)
    duelBot.yaw = Math.PI;
    duelBot.targetYaw = 0;
    duelEngine._turnBotTowardTargetYaw(duelBot, 0.05, true);
    const remainingTurn = Math.abs(
      Math.atan2(Math.sin(0 - duelBot.yaw), Math.cos(0 - duelBot.yaw))
    );
    expect(remainingTurn).toBeGreaterThan(2.0);
    expect(BOT_DIFFICULTY.regular.reactionMs).toBe(400);

    // 4. Moving human at 18m is NOT instantly deleted within 0.5s by a Regular bot
    for (let trial = 1; trial <= 10; trial++) {
      const moveEngine = new DedicatedMatchEngine({
        mapRotation: ['de_dustline'],
        freezeDuration: 0.1,
        teamSize: 1,
        difficulty: 'regular',
        rng: createSeededRng(trial * 503),
      });
      moveEngine.addHumanPlayer({ id: 'h_mv', name: 'StrafePlayer', preferredTeam: TEAM.CT });
      for (let i = 0; i < 4; i++) {
        moveEngine.tick(0.05);
      }
      const mh = moveEngine.humans.get('h_mv');
      mh.spawnGraceTimer = 0;
      const mb = Array.from(moveEngine.bots.values()).find((b) => b.team === TEAM.T);
      mb.pos = { x: 0, y: 0, z: 24 };
      mb.yaw = 0;
      mb.targetYaw = 0;
      mb.weaponId = 'ak47';
      let hx = 0;
      moveEngine.updateHumanState('h_mv', {
        pos: { x: hx, y: 0, z: 6 },
        hp: 100,
        armor: 100,
        hasHelmet: true,
        alive: true,
      });

      for (let step = 0; step < 10; step++) {
        hx += (step < 5 ? 1 : -1) * 4.5 * 0.05;
        moveEngine.updateHumanState('h_mv', { pos: { x: hx, y: 0, z: 6 } });
        moveEngine.tick(0.05);
      }
      expect(mh.alive).toBe(true);
      expect(mh.hp).toBeGreaterThan(50);
    }
  });

  it('renames connected human players via renameHumanPlayer with sanitization, roster update, and single system_chat notice', () => {
    const events = [];
    const engine = new DedicatedMatchEngine({
      onEvent: (e) => events.push(e),
    });

    engine.addHumanPlayer({ id: 'h1', name: 'Alex', preferredTeam: TEAM.CT });
    events.length = 0;

    // Trims, collapses spaces, strips control chars, updates roster, and emits system_chat once
    const res1 = engine.renameHumanPlayer('h1', '  Viper\x00   One\t ');
    expect(res1).toMatchObject({
      ok: true,
      changed: true,
      oldName: 'Alex',
      newName: 'Viper One',
    });
    expect(engine.humans.get('h1').name).toBe('Viper One');
    expect(engine.getHumansSnapshot().find((h) => h.id === 'h1')?.name).toBe('Viper One');
    const renameChats = events.filter(
      (e) => e.type === 'system_chat' && e.text === 'Alex changed callsign to Viper One'
    );
    expect(renameChats).toHaveLength(1);

    // Renaming to the same callsign succeeds silently without emitting duplicate system_chat
    const countBeforeSame = events.length;
    const resSame = engine.renameHumanPlayer('h1', 'Viper One');
    expect(resSame).toMatchObject({
      ok: true,
      changed: false,
      oldName: 'Viper One',
      newName: 'Viper One',
    });
    expect(events).toHaveLength(countBeforeSame);

    // Truncates names longer than 16 characters cleanly
    const resLong = engine.renameHumanPlayer('h1', 'UltraLongCallsignName12345');
    expect(resLong).toMatchObject({
      ok: true,
      changed: true,
      oldName: 'Viper One',
      newName: 'UltraLongCallsig',
    });
    expect(resLong.newName.length).toBe(16);
    expect(
      events.some(
        (e) =>
          e.type === 'system_chat' && e.text === 'Viper One changed callsign to UltraLongCallsig'
      )
    ).toBe(true);

    // Rejects empty/control-only names and unknown player IDs without mutating or emitting chat
    const countBeforeInvalid = events.length;
    const resEmpty = engine.renameHumanPlayer('h1', '   \x00\x1b\t  ');
    expect(resEmpty.ok).toBe(false);
    expect(engine.humans.get('h1').name).toBe('UltraLongCallsig');

    const resMissing = engine.renameHumanPlayer('nonexistent_player', 'Ghost');
    expect(resMissing.ok).toBe(false);
    expect(events).toHaveLength(countBeforeInvalid);
  });
});

describe('parseSlashCommand and VoteManager', () => {
  it('parses map/mode vote commands, yes/no aliases, info commands, and rejects invalid arguments', () => {
    expect(MAP_ALIASES.kasbah).toBe('de_mirage');
    expect(MAP_ALIASES.mirage).toBeUndefined();
    expect(MODE_ALIASES.tdm).toBe(GAME_MODE.DEATHMATCH);

    expect(parseSlashCommand('hello everyone')).toBeNull();

    expect(parseSlashCommand('/votemap kasbah')).toEqual({
      command: 'votemap',
      ok: true,
      kind: 'map',
      target: 'de_mirage',
      targetLabel: 'Kasbah',
    });
    expect(parseSlashCommand('/votemap sandstorm').target).toBe('de_dustline');
    expect(parseSlashCommand('/votemap sunstone').target).toBe('de_temple');
    expect(parseSlashCommand('/votemap yard').target).toBe('fy_aimyard');

    expect(parseSlashCommand('/votemode tdm')).toEqual({
      command: 'votemode',
      ok: true,
      kind: 'mode',
      target: GAME_MODE.DEATHMATCH,
      targetLabel: 'Team Deathmatch',
    });
    expect(parseSlashCommand('/votemode bomb').target).toBe(GAME_MODE.COMPETITIVE);
    expect(parseSlashCommand('/votemode gungame').target).toBe(GAME_MODE.ARMS_RACE);

    expect(parseSlashCommand('/yes')).toEqual({ command: 'vote', ok: true, choice: 'yes' });
    expect(parseSlashCommand('/y')).toEqual({ command: 'vote', ok: true, choice: 'yes' });
    expect(parseSlashCommand('/f5')).toEqual({ command: 'vote', ok: true, choice: 'yes' });
    expect(parseSlashCommand('/no')).toEqual({ command: 'vote', ok: true, choice: 'no' });
    expect(parseSlashCommand('/n')).toEqual({ command: 'vote', ok: true, choice: 'no' });
    expect(parseSlashCommand('/f6')).toEqual({ command: 'vote', ok: true, choice: 'no' });

    expect(parseSlashCommand('/maps')).toEqual({ command: 'maps', ok: true });
    expect(parseSlashCommand('/modes')).toEqual({ command: 'modes', ok: true });
    expect(parseSlashCommand('/status')).toEqual({ command: 'status', ok: true });
    expect(parseSlashCommand('/help')).toEqual({ command: 'help', ok: true });

    const invalidMap = parseSlashCommand('/votemap mars');
    expect(invalidMap.ok).toBe(false);
    expect(invalidMap.error).toContain('Unknown map');
    expect(invalidMap.error).not.toContain('de_mirage');

    const invalidMode = parseSlashCommand('/votemode soccer');
    expect(invalidMode.ok).toBe(false);
    expect(invalidMode.error).toContain('Unknown mode');

    const unknownCmd = parseSlashCommand('/teleport');
    expect(unknownCmd.ok).toBe(false);
    expect(unknownCmd.command).toBe('unknown');
  });

  it('parses /name and /nick commands with trimming, control-char stripping, 16-char cap, empty usage error, and /help listing', () => {
    expect(parseSlashCommand('/name ViperOne')).toEqual({
      ok: true,
      command: 'name',
      name: 'ViperOne',
    });
    expect(parseSlashCommand('/nick   Ghost\t\tSquad  ')).toEqual({
      ok: true,
      command: 'name',
      name: 'Ghost Squad',
    });
    expect(parseSlashCommand('/NAME Shadow\x00\x07Fox')).toEqual({
      ok: true,
      command: 'name',
      name: 'ShadowFox',
    });

    const truncated = parseSlashCommand('/name SuperLongCallsignName999');
    expect(truncated).toEqual({
      ok: true,
      command: 'name',
      name: 'SuperLongCallsig',
    });
    expect(truncated.name.length).toBe(16);

    expect(parseSlashCommand('/name')).toEqual({
      ok: false,
      command: 'name',
      error: 'Usage: /name <Callsign>',
    });
    expect(parseSlashCommand('/nick    ')).toEqual({
      ok: false,
      command: 'name',
      error: 'Usage: /name <Callsign>',
    });
    expect(parseSlashCommand('/name \x00\x07\x1b')).toEqual({
      ok: false,
      command: 'name',
      error: 'Usage: /name <Callsign>',
    });

    expect(sanitizeCallsign('  Alpha   Bravo  ')).toBe('Alpha Bravo');
    expect(SLASH_HELP_TEXT).toContain('/name <callsign>');
  });

  it('passes immediately with 1 eligible player and resolves 3-player majority pass/fail with cooldown', () => {
    let clock = 1000;
    const vm = new VoteManager({
      durationMs: 20000,
      cooldownMs: 15000,
      nowFn: () => clock,
    });

    // 1-player solo server -> instant pass
    const solo = vm.startVote({
      initiatorId: 'p1',
      initiatorName: 'Alex',
      kind: 'map',
      target: 'de_mirage',
      targetLabel: 'Kasbah',
      eligibleIds: ['p1'],
    });
    expect(solo.ok).toBe(true);
    expect(solo.resolved).toBe(true);
    expect(solo.passed).toBe(true);
    expect(vm.getSnapshot()).toBeNull();

    // 3-player server -> start vote (p1 auto-votes YES), 1 concurrent vote enforced, p2 YES passes immediately
    const start3 = vm.startVote({
      initiatorId: 'p1',
      initiatorName: 'Alex',
      kind: 'mode',
      target: GAME_MODE.DEATHMATCH,
      eligibleIds: ['p1', 'p2', 'p3'],
    });
    expect(start3.ok).toBe(true);
    expect(start3.resolved).toBe(false);
    expect(vm.getSnapshot()).toMatchObject({
      kind: 'mode',
      target: GAME_MODE.DEATHMATCH,
      yesCount: 1,
      noCount: 0,
      neededYes: 2,
      totalEligible: 3,
      remainingSec: 20,
    });

    // Reject second simultaneous vote
    const dup = vm.startVote({
      initiatorId: 'p2',
      initiatorName: 'Jordan',
      kind: 'map',
      target: 'de_temple',
      eligibleIds: ['p1', 'p2', 'p3'],
    });
    expect(dup.ok).toBe(false);

    // p2 votes YES -> 2/3 passes immediately!
    const pass3 = vm.castVote({ voterId: 'p2', choice: 'yes', eligibleIds: ['p1', 'p2', 'p3'] });
    expect(pass3.ok).toBe(true);
    expect(pass3.resolved).toBe(true);
    expect(pass3.passed).toBe(true);
    expect(vm.getSnapshot()).toBeNull();

    // 3-player majority fail: p1 starts, p2 NO + p3 NO -> fails immediately and triggers cooldown on p1!
    vm.startVote({
      initiatorId: 'p1',
      initiatorName: 'Alex',
      kind: 'map',
      target: 'de_temple',
      eligibleIds: ['p1', 'p2', 'p3'],
    });
    const no1 = vm.castVote({ voterId: 'p2', choice: 'no', eligibleIds: ['p1', 'p2', 'p3'] });
    expect(no1.resolved).toBe(false);
    const no2 = vm.castVote({ voterId: 'p3', choice: 'no', eligibleIds: ['p1', 'p2', 'p3'] });
    expect(no2.resolved).toBe(true);
    expect(no2.passed).toBe(false);

    // Anti-spam cooldown blocks p1 immediately, allows p2, and unlocks p1 after 15s
    const blocked = vm.startVote({
      initiatorId: 'p1',
      initiatorName: 'Alex',
      kind: 'map',
      target: 'de_dustline',
      eligibleIds: ['p1', 'p2', 'p3'],
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSec).toBe(15);

    clock += 15000;
    const unblocked = vm.startVote({
      initiatorId: 'p1',
      initiatorName: 'Alex',
      kind: 'map',
      target: 'de_dustline',
      eligibleIds: ['p1', 'p2', 'p3'],
    });
    expect(unblocked.ok).toBe(true);
  });

  it('resolves vote expiration cleanly and handles voter disconnects', () => {
    let clock = 5000;
    const vm = new VoteManager({
      durationMs: 10000,
      cooldownMs: 5000,
      nowFn: () => clock,
    });

    // 4 players: 2 YES, 1 NO -> timeout passes (yes > no && yes >= ceil(4/2)=2)
    vm.startVote({
      initiatorId: 'p1',
      initiatorName: 'P1',
      kind: 'map',
      target: 'de_temple',
      eligibleIds: ['p1', 'p2', 'p3', 'p4'],
    });
    vm.castVote({ voterId: 'p2', choice: 'yes' });
    vm.castVote({ voterId: 'p3', choice: 'no' });
    expect(vm.checkExpiry()).toBeNull();

    clock += 10000;
    const expPass = vm.checkExpiry();
    expect(expPass.passed).toBe(true);
    expect(expPass.reason).toBe('timeout_passed');

    // 3 players: 1 YES, 0 NO -> timeout fails (1 < ceil(3/2)=2)
    vm.startVote({
      initiatorId: 'p2',
      initiatorName: 'P2',
      kind: 'map',
      target: 'de_mirage',
      eligibleIds: ['p1', 'p2', 'p3'],
    });
    clock += 10000;
    const expFail = vm.checkExpiry();
    expect(expFail.passed).toBe(false);
    expect(expFail.reason).toBe('timeout_failed');

    // Disconnect re-evaluation: 3 players -> p3 leaves, leaving p1(YES) & p2 -> then p2 leaves -> p1 passes!
    vm.startVote({
      initiatorId: 'p1',
      initiatorName: 'P1',
      kind: 'map',
      target: 'de_dustline',
      eligibleIds: ['p1', 'p2', 'p3'],
    });
    const rem1 = vm.removeVoter('p3', ['p1', 'p2']);
    expect(rem1.resolved).toBe(false);
    const rem2 = vm.removeVoter('p2', ['p1']);
    expect(rem2.resolved).toBe(true);
    expect(rem2.passed).toBe(true);
  });
});

describe('wan-security', () => {
  const tempDirs = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('generates URL-safe tokens and verifies them in constant time', () => {
    const tokenA = generateAccessToken(16);
    const tokenB = generateAccessToken(16);

    expect(tokenA).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(tokenA.length).toBeGreaterThanOrEqual(20);
    expect(tokenA).not.toBe(tokenB);

    expect(verifyAccessToken(tokenA, tokenA)).toBe(true);
    expect(verifyAccessToken(tokenA, tokenB)).toBe(false);
    expect(verifyAccessToken(tokenA.slice(0, 8), tokenA)).toBe(false);
    expect(verifyAccessToken('', tokenA)).toBe(false);
    expect(verifyAccessToken(null, tokenA)).toBe(false);
  });

  it('detects private LAN addresses and treats proxied localhost WAN traffic as external', () => {
    // Direct LAN & loopback
    expect(isPrivateLanAddress('127.0.0.1')).toBe(true);
    expect(isPrivateLanAddress('::1')).toBe(true);
    expect(isPrivateLanAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateLanAddress('192.168.1.42')).toBe(true);
    expect(isPrivateLanAddress('10.12.34.56')).toBe(true);
    expect(isPrivateLanAddress('172.16.0.1')).toBe(true);
    expect(isPrivateLanAddress('172.31.255.254')).toBe(true);
    expect(isPrivateLanAddress('fe80::1%en0')).toBe(true);

    // Public IPs
    expect(isPrivateLanAddress('8.8.8.8')).toBe(false);
    expect(isPrivateLanAddress('172.15.0.1')).toBe(false);
    expect(isPrivateLanAddress('172.32.0.1')).toBe(false);
    expect(isPrivateLanAddress('203.0.113.10')).toBe(false);

    // CRITICAL: localhost socket WITH Cloudflare / reverse-proxy headers is WAN, never LAN!
    expect(isPrivateLanAddress('127.0.0.1', { 'cf-connecting-ip': '203.0.113.45' })).toBe(false);
    expect(isPrivateLanAddress('127.0.0.1', { 'cf-connecting-ip': '127.0.0.1' })).toBe(false);
    expect(
      isPrivateLanAddress('::ffff:127.0.0.1', { 'x-forwarded-for': '198.51.100.22, 127.0.0.1' })
    ).toBe(false);
    expect(
      isPrivateLanAddress({
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'X-Forwarded-For': '8.8.4.4' },
      })
    ).toBe(false);
  });

  it('enforces sliding-window RateLimiter bursts and prunes stale keys', () => {
    let clock = 1000;
    const limiter = new RateLimiter({ windowMs: 5000, maxHits: 3, nowFn: () => clock });

    expect(limiter.allow('ip1')).toBe(true);
    expect(limiter.allow('ip1')).toBe(true);
    expect(limiter.allow('ip1')).toBe(true);
    expect(limiter.allow('ip1')).toBe(false);
    expect(limiter.remaining('ip1')).toBe(0);

    // Separate key unaffected
    expect(limiter.allow('ip2')).toBe(true);

    // Advance past window -> allowed again and stale keys pruned
    clock += 5001;
    expect(limiter.prune()).toBe(2);
    expect(limiter.allow('ip1')).toBe(true);
  });

  it('serves static assets with MIME types & security headers while blocking path traversal and symlink escapes', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), '3jsaim-dist-'));
    tempDirs.push(tmpRoot);
    const distDir = path.join(tmpRoot, 'dist');
    const assetsDir = path.join(distDir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><h1>OK</h1>');
    fs.writeFileSync(path.join(assetsDir, 'app.js'), 'console.log("ok");');
    fs.writeFileSync(path.join(tmpRoot, 'secret.json'), '{"secret":true}');
    fs.symlinkSync(path.join(tmpRoot, 'secret.json'), path.join(distDir, 'leak.json'));

    const handler = createStaticAssetHandler({ distDir });

    // Valid root request
    const resIndex = createMockResponse();
    expect(handler({ method: 'GET', url: '/?autojoin=1&token=abc' }, resIndex)).toBe(true);
    expect(resIndex.statusCode).toBe(200);
    expect(resIndex.headers['Content-Type']).toBe('text/html; charset=utf-8');
    expect(resIndex.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(resIndex.headers['X-Frame-Options']).toBe('DENY');
    expect(resIndex.headers['Referrer-Policy']).toBe('no-referrer');
    expect(String(resIndex.body)).toContain('<h1>OK</h1>');

    // Valid JS asset
    const resJs = createMockResponse();
    handler({ method: 'GET', url: '/assets/app.js' }, resJs);
    expect(resJs.statusCode).toBe(200);
    expect(resJs.headers['Content-Type']).toBe('application/javascript; charset=utf-8');

    // Traversal attacks blocked with 403
    for (const badUrl of [
      '/../package.json',
      '/../secret.json',
      '/%2e%2e/secret.json',
      '/assets/../../secret.json',
      '/index.html%00.js',
      '/leak.json',
    ]) {
      const resBad = createMockResponse();
      handler({ method: 'GET', url: badUrl }, resBad);
      expect(resBad.statusCode).toBe(403);
      expect(resBad.headers['X-Content-Type-Options']).toBe('nosniff');
    }

    // Missing file returns 404
    const res404 = createMockResponse();
    handler({ method: 'GET', url: '/does-not-exist.js' }, res404);
    expect(res404.statusCode).toBe(404);
  });

  it('builds clean public invite URLs and manages WAN tunnel providers cleanly', async () => {
    expect(
      buildPublicInviteUrl({
        publicBaseUrl: 'https://match-room.trycloudflare.com',
        token: 'abc_123',
      })
    ).toBe('https://match-room.trycloudflare.com/?autojoin=1&token=abc_123');
    expect(buildPublicInviteUrl({ publicBaseUrl: 'ftp://invalid.example' })).toBe('');

    // Custom publicUrl resolves immediately
    const custom = startWanTunnel({
      localPort: 8085,
      publicUrl: 'https://play.example.com/',
    });
    expect(custom.provider).toBe('custom');
    expect(custom.url).toBe('https://play.example.com');
    expect(await custom.urlPromise).toBe('https://play.example.com');

    // Mocked cloudflared tunnel parsing URL from stderr
    const fakeChild = new EventEmitter();
    fakeChild.stdout = new EventEmitter();
    fakeChild.stderr = new EventEmitter();
    fakeChild.kill = vi.fn();
    const onUrl = vi.fn();

    const cf = startWanTunnel({
      localPort: 8085,
      provider: 'cloudflare',
      onUrl,
      spawnFn: vi.fn(() => fakeChild),
    });
    fakeChild.stderr.emit('data', 'INF |  https://solar-sandstorm-99.trycloudflare.com  |\n');
    const cfUrl = await cf.urlPromise;
    expect(cfUrl).toBe('https://solar-sandstorm-99.trycloudflare.com');
    expect(onUrl).toHaveBeenCalledWith('https://solar-sandstorm-99.trycloudflare.com');
    cf.stop();
    expect(fakeChild.kill).toHaveBeenCalledWith('SIGTERM');

    // Missing cloudflared binary -> clear actionable error
    const missingChild = new EventEmitter();
    missingChild.stdout = new EventEmitter();
    missingChild.stderr = new EventEmitter();
    missingChild.kill = vi.fn();

    const missing = startWanTunnel({
      localPort: 8085,
      provider: 'cloudflare',
      spawnFn: () => missingChild,
    });
    const enoent = Object.assign(new Error('spawn cloudflared ENOENT'), { code: 'ENOENT' });
    missingChild.emit('error', enoent);
    await expect(missing.urlPromise).rejects.toThrow(
      'cloudflared not found. Install via: brew install cloudflared'
    );

    // Mocked tailscale funnel parsing *.ts.net URL
    const tsChild = new EventEmitter();
    tsChild.stdout = new EventEmitter();
    tsChild.stderr = new EventEmitter();
    tsChild.kill = vi.fn();
    const ts = startWanTunnel({
      localPort: 8085,
      provider: 'tailscale',
      spawnFn: () => tsChild,
    });
    tsChild.stdout.emit('data', 'Available on the internet: https://arena-host.tail9a2b.ts.net\n');
    expect(await ts.urlPromise).toBe('https://arena-host.tail9a2b.ts.net');
    ts.stop();
  });
});
