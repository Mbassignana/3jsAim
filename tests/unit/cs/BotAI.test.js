import * as THREE from 'three';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { BOT_DIFFICULTY, GAME_MODE, ROUND_PHASE, TEAM } from '@/cs/constants.js';
import { CSGame } from '@/cs/CSGame.js';
import { BOMB_STATE, BombSystem } from '@/cs/entities/BombSystem.js';
import { BotAgent, BotManager } from '@/cs/entities/BotAI.js';
import { MapBuilder } from '@/cs/maps/MapBuilder.js';
import { MAPS } from '@/cs/maps/mapsData.js';
import { MatchManager } from '@/cs/modes/MatchManager.js';
import { WEAPON_SLOT, WEAPONS } from '@/cs/weapons/WeaponCatalog.js';
import { CSWeaponSystem } from '@/cs/weapons/WeaponSystem.js';

function createStubTextureFactory() {
  return {
    getMaterial: () => new THREE.MeshBasicMaterial(),
  };
}

function createSilentAudio() {
  return {
    playFootstep: vi.fn(),
    playWeaponFire: vi.fn(),
    playDryFire: vi.fn(),
    playReload: vi.fn(),
    playScopeZoom: vi.fn(),
    playBodyHit: vi.fn(),
    playHeadshot: vi.fn(),
  };
}

function createNoSmokeEffects() {
  return {
    isLineBlockedBySmoke: () => false,
    spawnTracer: vi.fn(),
    spawnImpactParticles: vi.fn(),
    spawnBulletHole: vi.fn(),
  };
}

function createMockGameForFreezeLock() {
  const weapons = new CSWeaponSystem();
  weapons.resetForTeam(TEAM.CT, false);
  weapons.equipTimer = 0;

  const match = new MatchManager();
  match.startMatch({ mode: GAME_MODE.COMPETITIVE, mrFormat: 6 });

  const audio = createSilentAudio();
  const grenades = { throwGrenade: vi.fn() };
  const viewmodel = { triggerShotEffects: vi.fn() };
  const playerCtrl = {
    position: new THREE.Vector3(0, 0, -32),
    pitch: 0,
    yaw: 0,
    punchPitch: 0,
    punchYaw: 0,
    isCrouching: false,
    isGrounded: true,
    getEyePosition: () => new THREE.Vector3(0, 1.68, -32),
    getForwardDirection: () => new THREE.Vector3(0, 0, 1),
    addCameraPunch: vi.fn(),
  };

  const game = {
    selectedMode: GAME_MODE.COMPETITIVE,
    match,
    weapons,
    audio,
    grenades,
    viewmodel,
    playerCtrl,
    player: { id: 'player', team: TEAM.CT, alive: true, hp: 100, armor: 0, hasHelmet: false },
    bots: { alertNearbyBots: vi.fn(), getAllHitboxMeshes: () => [], getBotById: () => null },
    aimRange: { getHitboxMeshes: () => [] },
    lan: { connected: false, getPeerHitboxMeshes: () => [] },
    mapBuilder: { worldMeshes: [] },
    effects: createNoSmokeEffects(),
    raycaster: new THREE.Raycaster(),
    lastMoveSpeedRatio: 0,
    _firePlayerRay: vi.fn(),
    _performKnifeSwing: vi.fn(),
    isWeaponFiringLocked: CSGame.prototype.isWeaponFiringLocked,
    _attemptPrimaryFire: CSGame.prototype._attemptPrimaryFire,
    _attemptSecondaryAction: CSGame.prototype._attemptSecondaryAction,
    _handlePlayerShot: CSGame.prototype._handlePlayerShot,
  };
  return game;
}

describe('Freeze-Time Firing Lock (CSGame)', () => {
  it('blocks firearm shots, knife primary/secondary attacks, and grenade throws during Competitive FREEZE', () => {
    const game = createMockGameForFreezeLock();
    expect(game.match.phase).toBe(ROUND_PHASE.FREEZE);
    expect(game.isWeaponFiringLocked()).toBe(true);

    // 1. Pistol firing locked — ammo stays full
    const pistol = game.weapons.getActiveWeapon();
    const initialAmmo = pistol.ammo;
    expect(game._attemptPrimaryFire(1000)).toBeNull();
    expect(pistol.ammo).toBe(initialAmmo);
    expect(game.weapons.triggerHeld).toBe(false);
    expect(game.audio.playWeaponFire).not.toHaveBeenCalled();

    // 2. Automatic rifle firing locked
    game.weapons.giveWeapon('ak47', true);
    game.weapons.equipTimer = 0;
    const rifle = game.weapons.getActiveWeapon();
    const rifleAmmo = rifle.ammo;
    expect(game._attemptPrimaryFire(2000)).toBeNull();
    expect(rifle.ammo).toBe(rifleAmmo);
    // Direct _handlePlayerShot guard also blocks any stray burst/auto shot
    game._handlePlayerShot({ type: 'bullet', weapon: WEAPONS.ak47, rays: [], ammoLeft: 29 });
    expect(game.audio.playWeaponFire).not.toHaveBeenCalled();

    // 3. Knife primary swing AND secondary stab locked
    game.weapons.equipSlot(WEAPON_SLOT.MELEE);
    game.weapons.equipTimer = 0;
    expect(game._attemptPrimaryFire(3000)).toBeNull();
    expect(game._attemptSecondaryAction(3100)).toBeNull();
    expect(game.weapons.visualKick).toBe(0);
    expect(game._performKnifeSwing).not.toHaveBeenCalled();

    // 4. Grenade throw locked — grenade remains in inventory
    game.weapons.giveWeapon('flashbang', true);
    game.weapons.equipSlot(WEAPON_SLOT.GRENADE);
    game.weapons.equipTimer = 0;
    expect(game.weapons.slots[WEAPON_SLOT.GRENADE].length).toBe(1);
    expect(game._attemptPrimaryFire(4000)).toBeNull();
    expect(game.weapons.slots[WEAPON_SLOT.GRENADE].length).toBe(1);
    expect(game.grenades.throwGrenade).not.toHaveBeenCalled();
  });

  it('still allows scope preview RMB, weapon inspect F, switching, and unlocks firing when round goes LIVE', () => {
    const game = createMockGameForFreezeLock();

    // Scope preview RMB works during freeze
    game.weapons.giveWeapon('awp', true);
    game.weapons.equipTimer = 0;
    const scopeRes = game._attemptSecondaryAction(1000);
    expect(scopeRes?.type).toBe('scope');
    expect(game.weapons.zoomLevel).toBe(1);
    expect(game.audio.playScopeZoom).toHaveBeenCalledTimes(1);

    // Weapon switching & inspect still work during freeze
    expect(game.weapons.equipSlot(WEAPON_SLOT.SECONDARY)).toBe(true);
    game.weapons.startInspect();
    expect(game.weapons.inspectTimer).toBeGreaterThan(0);

    // Skipping freeze is blocked during 1.5s grace period, then transitions to LIVE and unlocks firing
    expect(game.match.skipFreeze()).toBe(false);
    game.match.update(1.6);
    expect(game.match.skipFreeze()).toBe(true);
    const evt = game.match.update(0.1);
    expect(evt).toBe('round_live');
    expect(game.match.phase).toBe(ROUND_PHASE.LIVE);
    expect(game.isWeaponFiringLocked()).toBe(false);

    game.weapons.equipTimer = 0;
    const active = game.weapons.getActiveWeapon();
    const before = active.ammo;
    const shot = game._attemptPrimaryFire(2000);
    expect(shot?.type).toBe('bullet');
    expect(active.ammo).toBe(before - 1);
    expect(game.audio.playWeaponFire).toHaveBeenCalledTimes(1);
  });

  it('never locks firing in non-Competitive modes such as Deathmatch', () => {
    const game = createMockGameForFreezeLock();
    game.selectedMode = GAME_MODE.DEATHMATCH;
    game.match.phase = ROUND_PHASE.FREEZE;
    expect(game.isWeaponFiringLocked()).toBe(false);
  });
});

describe('Bot Navigation, Objective Spread & C4 Planting', () => {
  let scene;
  let mapBuilder;
  let bomb;
  let bots;
  let audio;
  let effects;

  beforeEach(() => {
    scene = new THREE.Scene();
    mapBuilder = new MapBuilder(scene, createStubTextureFactory());
    mapBuilder.build(MAPS.de_dustline, false);
    bomb = new BombSystem(scene, null);
    bots = new BotManager(scene);
    audio = createSilentAudio();
    effects = createNoSmokeEffects();
  });

  it('both CT and T bots reliably leave spawn and CT bots spread to defend Site A, Mid, and Site B', () => {
    let seed = 0x2f6e2b1;
    const randSpy = vi.spyOn(Math, 'random').mockImplementation(() => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    });
    try {
      bots.spawnRoster({ playerTeam: TEAM.T, difficultyId: 'regular', teamSize: 5 });
      const tCarrier = bots.bots.find((b) => b.team === TEAM.T);
      bomb.reset(tCarrier.id);
      bots.setupRound(MAPS.de_dustline, 1, false, false, tCarrier.id);

      // Verify CT defensive roles cover Site A, Mid, and Site B
      const ctBots = bots.bots.filter((b) => b.team === TEAM.CT);
      const ctRoles = new Set(ctBots.map((b) => b.defendRole));
      expect(ctRoles.has('A')).toBe(true);
      expect(ctRoles.has('B')).toBe(true);
      expect(ctRoles.has('MID')).toBe(true);

      // Verify ally indicators sync cleanly
      const allySpies = bots.bots.map((b) => {
        const spy = vi.fn();
        b.model.setIsAlly = spy;
        return { bot: b, spy };
      });
      bots.syncAllyIndicators(TEAM.T);
      for (const { bot, spy } of allySpies) {
        expect(spy).toHaveBeenCalledWith(bot.team === TEAM.T);
      }

      const startPositions = new Map(bots.bots.map((b) => [b.id, b.position.clone()]));
      const maxDistFromSpawn = new Map(bots.bots.map((b) => [b.id, 0]));
      const deadPlayer = {
        id: 'player',
        team: TEAM.T,
        alive: false,
        position: new THREE.Vector3(0, 0, 34),
        getEyePosition: () => new THREE.Vector3(0, 1.68, 34),
      };

      // Simulate 12 seconds of live round movement (240 steps @ 0.05s)
      for (let i = 0; i < 240; i++) {
        bots.update(0.05, {
          frozen: false,
          isDeathmatch: false,
          mapBuilder,
          effects,
          bombSystem: bomb,
          audio,
          playerActor: deadPlayer,
          onBotShoot: () => {},
        });
        for (const bot of bots.bots) {
          const d = bot.position.distanceTo(startPositions.get(bot.id));
          if (d > maxDistFromSpawn.get(bot.id)) {
            maxDistFromSpawn.set(bot.id, d);
          }
        }
      }

      // Every single CT and T bot must have left spawn cleanly (> 8m traveled from spawn)
      for (const bot of bots.bots) {
        expect(maxDistFromSpawn.get(bot.id)).toBeGreaterThan(8.0);
      }
    } finally {
      randSpy.mockRestore();
    }
  });

  it('Striker bomb carrier navigates from spawn to Bombsite A or B and plants C4', () => {
    for (const targetSite of ['A', 'B']) {
      const localScene = new THREE.Scene();
      const localBuilder = new MapBuilder(localScene, createStubTextureFactory());
      localBuilder.build(MAPS.de_dustline, false);
      const localBomb = new BombSystem(localScene, null);
      const localBots = new BotManager(localScene);
      localBots.spawnRoster({ playerTeam: TEAM.CT, difficultyId: 'regular', teamSize: 5 });

      const carrier = localBots.bots.find((b) => b.team === TEAM.T);
      localBomb.reset(carrier.id);
      localBots.setupRound(MAPS.de_dustline, 1, false, false, carrier.id);
      // Remove CTs to isolate T carrier navigation & planting deterministically
      for (const b of localBots.bots) {
        if (b.team === TEAM.CT) {
          b.alive = false;
        }
      }
      localBots.roundTacticSite = targetSite;
      carrier.targetSite = targetSite;

      let plantedSiteId = null;
      for (let step = 0; step < 600; step++) {
        localBots.update(0.05, {
          frozen: false,
          isDeathmatch: false,
          mapBuilder: localBuilder,
          effects,
          bombSystem: localBomb,
          audio,
          playerActor: {
            id: 'player',
            team: TEAM.CT,
            alive: false,
            position: new THREE.Vector3(0, 0, -32),
            getEyePosition: () => new THREE.Vector3(0, 1.68, -32),
          },
          onBotShoot: () => {},
          onBotBombPlanted: (_bot, siteId) => {
            plantedSiteId = siteId;
          },
        });
        if (plantedSiteId) {
          break;
        }
      }

      expect(localBomb.state).toBe(BOMB_STATE.PLANTED);
      expect(plantedSiteId).toBe(targetSite);
    }
  });

  it('carrier commits to planting inside site when enemy is far (>10m), but cancels for close threats (<10m)', () => {
    const carrier = new BotAgent({
      id: 'bot_t_0',
      name: 'Bot_Viper',
      team: TEAM.T,
      difficultyId: 'regular',
      scene,
    });
    bots.bots.push(carrier);
    const siteB = MAPS.de_dustline.bombsites.B;
    carrier.spawnAt({ x: siteB.x, y: siteB.y, z: siteB.z - 2.0, yaw: 0 }, false);
    bomb.reset(carrier.id);

    // Distant CT at 18m away (open line of sight, outside 10m threshold)
    const farEnemy = {
      id: 'player',
      team: TEAM.CT,
      alive: true,
      position: new THREE.Vector3(siteB.x, siteB.y, siteB.z + 16),
      getEyePosition: () => new THREE.Vector3(siteB.x, siteB.y + 1.68, siteB.z + 16),
    };
    const openMapBuilder = {
      currentMap: MAPS.de_dustline,
      colliders: [],
      ramps: [],
      worldMeshes: [],
      waypointMap: mapBuilder.waypointMap,
      getBombsiteAt: (p) => mapBuilder.getBombsiteAt(p),
      getFloorHeightAt: () => 0,
      resolveHorizontalCollision: () => {},
      findPath: (a, b) => [b],
    };

    let planted = false;
    for (let i = 0; i < 80; i++) {
      bots.update(0.05, {
        frozen: false,
        isDeathmatch: false,
        mapBuilder: openMapBuilder,
        effects,
        bombSystem: bomb,
        audio,
        playerActor: farEnemy,
        onBotShoot: () => {},
        onBotBombPlanted: () => {
          planted = true;
        },
      });
    }
    expect(planted).toBe(true);
    expect(bomb.state).toBe(BOMB_STATE.PLANTED);

    // Now test close-range enemy (<10m): carrier must abort plant and engage!
    bomb.reset(carrier.id);
    const closeEnemy = {
      id: 'player',
      team: TEAM.CT,
      alive: true,
      position: new THREE.Vector3(siteB.x, siteB.y, siteB.z + 4),
      getEyePosition: () => new THREE.Vector3(siteB.x, siteB.y + 1.68, siteB.z + 4),
    };
    for (let i = 0; i < 40; i++) {
      bots.update(0.05, {
        frozen: false,
        isDeathmatch: false,
        mapBuilder: openMapBuilder,
        effects,
        bombSystem: bomb,
        audio,
        playerActor: closeEnemy,
        onBotShoot: () => {},
      });
    }
    expect(bomb.state).toBe(BOMB_STATE.CARRIED);
    expect(bomb.plantingEntityId).toBeNull();
  });

  it('routes nearest living Striker to retrieve dropped C4 and CTs to rotate & defuse planted C4', () => {
    bots.spawnRoster({ playerTeam: TEAM.CT, difficultyId: 'regular', teamSize: 3 });
    bots.setupRound(MAPS.de_dustline, 1, false, false, null);

    // Disable CTs while testing dropped C4 retrieval
    for (const b of bots.bots) {
      if (b.team === TEAM.CT) {
        b.alive = false;
      }
    }
    const tBots = bots.bots.filter((b) => b.team === TEAM.T);
    tBots[0].spawnAt({ x: 0, y: 0, z: 20, yaw: 0 }, false);
    tBots[1].spawnAt({ x: 0, y: 0, z: 32, yaw: 0 }, false);

    bomb.reset('dead_carrier');
    bomb.dropAt(new THREE.Vector3(0, 0, 12));
    expect(bomb.state).toBe(BOMB_STATE.DROPPED);

    for (let i = 0; i < 120; i++) {
      bots.update(0.05, {
        frozen: false,
        isDeathmatch: false,
        mapBuilder,
        effects,
        bombSystem: bomb,
        audio,
        playerActor: {
          id: 'player',
          team: TEAM.CT,
          alive: false,
          position: new THREE.Vector3(0, 0, -32),
          getEyePosition: () => new THREE.Vector3(0, 1.68, -32),
        },
        onBotShoot: () => {},
      });
      if (bomb.state === BOMB_STATE.CARRIED) {
        break;
      }
    }
    expect(bomb.state).toBe(BOMB_STATE.CARRIED);
    expect(bomb.carrierId).toBe(tBots[0].id);

    // Now test CT aggressive rotation & defusal when C4 is planted at Site B
    for (const b of bots.bots) {
      b.alive = b.team === TEAM.CT;
    }
    const ctBot = bots.bots.find((b) => b.team === TEAM.CT);
    ctBot.spawnAt({ x: 0, y: 0, z: -21, yaw: Math.PI }, false);
    ctBot.hasDefuseKit = true;

    const siteB = MAPS.de_dustline.bombsites.B;
    bomb.reset('bot_t_0');
    bomb.advancePlant('bot_t_0', { x: siteB.x, y: siteB.y, z: siteB.z }, 'B', 4.0);
    expect(bomb.state).toBe(BOMB_STATE.PLANTED);

    let defusedBy = null;
    for (let i = 0; i < 400; i++) {
      bots.update(0.05, {
        frozen: false,
        isDeathmatch: false,
        mapBuilder,
        effects,
        bombSystem: bomb,
        audio,
        playerActor: {
          id: 'player',
          team: TEAM.T,
          alive: false,
          position: new THREE.Vector3(0, 0, 32),
          getEyePosition: () => new THREE.Vector3(0, 1.68, 32),
        },
        onBotShoot: () => {},
        onBotBombDefused: (bot) => {
          defusedBy = bot.id;
        },
      });
      if (defusedBy) {
        break;
      }
    }
    expect(bomb.state).toBe(BOMB_STATE.DEFUSED);
    expect(defusedBy).toBeTruthy();
    expect(bots.getBotById(defusedBy)?.team).toBe(TEAM.CT);
  });

  it('all bots cleanly exit spawn and advance on Sunstone and Kasbah', () => {
    let seed = 0x51a7c0de;
    const randSpy = vi.spyOn(Math, 'random').mockImplementation(() => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    });
    try {
      for (const mapId of ['de_temple', 'de_mirage']) {
        const mapData = MAPS[mapId];
        expect(mapData).toBeDefined();
        const mapScene = new THREE.Scene();
        const mapB = new MapBuilder(mapScene, createStubTextureFactory());
        mapB.build(mapData, false);
        const mapBomb = new BombSystem(mapScene, null);
        const mapBots = new BotManager(mapScene);
        mapBots.spawnRoster({ playerTeam: TEAM.CT, difficultyId: 'regular', teamSize: 5 });
        const carrier = mapBots.bots.find((b) => b.team === TEAM.T);
        mapBomb.reset(carrier.id);
        mapBots.setupRound(mapData, 1, false, false, carrier.id);

        const starts = new Map(mapBots.bots.map((b) => [b.id, b.position.clone()]));
        const maxDistFromSpawn = new Map(mapBots.bots.map((b) => [b.id, 0]));
        const ctSp0 = mapData.spawns.CT[0];
        for (let i = 0; i < 240; i++) {
          mapBots.update(0.05, {
            frozen: false,
            isDeathmatch: false,
            mapBuilder: mapB,
            effects,
            bombSystem: mapBomb,
            audio,
            playerActor: {
              id: 'player',
              team: TEAM.CT,
              alive: false,
              position: new THREE.Vector3(ctSp0.x, ctSp0.y || 0, ctSp0.z),
              getEyePosition: () => new THREE.Vector3(ctSp0.x, (ctSp0.y || 0) + 1.68, ctSp0.z),
            },
            onBotShoot: () => {},
          });
          for (const bot of mapBots.bots) {
            const d = bot.position.distanceTo(starts.get(bot.id));
            if (d > maxDistFromSpawn.get(bot.id)) {
              maxDistFromSpawn.set(bot.id, d);
            }
          }
        }

        for (const bot of mapBots.bots) {
          expect(maxDistFromSpawn.get(bot.id)).toBeGreaterThan(8.0);
        }
      }
    } finally {
      randSpy.mockRestore();
    }
  });

  it('Striker bomb carrier navigates and plants C4 at both A and B on Sunstone and Kasbah', () => {
    for (const mapId of ['de_temple', 'de_mirage']) {
      const mapData = MAPS[mapId];
      for (const targetSite of ['A', 'B']) {
        const localScene = new THREE.Scene();
        const localBuilder = new MapBuilder(localScene, createStubTextureFactory());
        localBuilder.build(mapData, false);
        const localBomb = new BombSystem(localScene, null);
        const localBots = new BotManager(localScene);
        localBots.spawnRoster({ playerTeam: TEAM.CT, difficultyId: 'regular', teamSize: 5 });

        const carrier = localBots.bots.find((b) => b.team === TEAM.T);
        localBomb.reset(carrier.id);
        localBots.setupRound(mapData, 1, false, false, carrier.id);
        for (const b of localBots.bots) {
          if (b.team === TEAM.CT) {
            b.alive = false;
          }
        }
        localBots.roundTacticSite = targetSite;
        carrier.targetSite = targetSite;

        const ctSp0 = mapData.spawns.CT[0];
        let plantedSiteId = null;
        for (let step = 0; step < 700; step++) {
          localBots.update(0.05, {
            frozen: false,
            isDeathmatch: false,
            mapBuilder: localBuilder,
            effects,
            bombSystem: localBomb,
            audio,
            playerActor: {
              id: 'player',
              team: TEAM.CT,
              alive: false,
              position: new THREE.Vector3(ctSp0.x, ctSp0.y || 0, ctSp0.z),
              getEyePosition: () => new THREE.Vector3(ctSp0.x, (ctSp0.y || 0) + 1.68, ctSp0.z),
            },
            onBotShoot: () => {},
            onBotBombPlanted: (_bot, siteId) => {
              plantedSiteId = siteId;
            },
          });
          if (plantedSiteId) {
            break;
          }
        }

        expect(localBomb.state).toBe(BOMB_STATE.PLANTED);
        expect(plantedSiteId).toBe(targetSite);
      }
    }
  });

  it('guards bots against strafing off elevated ledges such as Catwalk during combat duels', () => {
    const bot = new BotAgent({
      id: 'bot_t_0',
      name: 'Bot_Viper',
      team: TEAM.T,
      difficultyId: 'regular',
      scene,
    });
    bots.bots.push(bot);
    // Place bot on Sandstorm Catwalk elevated platform (x: 10..16, z: -20..2, y: 2.0) near east drop-off (x = 15.2)
    bot.spawnAt({ x: 15.2, y: 2.0, z: -7.0, yaw: 0 }, false);
    bot.strafeDir = 1; // Strafing right (+X) toward the drop-off at x > 16!

    const enemyOnCat = {
      id: 'player',
      team: TEAM.CT,
      alive: true,
      position: new THREE.Vector3(13.0, 2.0, -11.0),
      getEyePosition: () => new THREE.Vector3(13.0, 3.68, -11.0),
    };
    bomb.reset('other_bot');

    for (let i = 0; i < 60; i++) {
      bots.update(0.05, {
        frozen: false,
        isDeathmatch: true,
        mapBuilder,
        effects,
        bombSystem: bomb,
        audio,
        playerActor: enemyOnCat,
        onBotShoot: () => {},
      });
    }

    // Must remain on Catwalk elevation (y ~ 2.0) and never plummet to ground (y = 0)
    expect(bot.position.y).toBeGreaterThan(1.6);
  });

  it('plants C4 reliably within 30s in a live 5v5 Sandstorm round with active CT defenders', () => {
    bots.spawnRoster({ playerTeam: TEAM.CT, difficultyId: 'regular', teamSize: 5 });
    const tBots = bots.bots.filter((b) => b.team === TEAM.T);
    const carrier = tBots[0];
    bomb.reset(carrier.id);
    bots.setupRound(MAPS.de_dustline, 1, false, false, carrier.id);
    bots.roundTacticSite = 'B';
    for (const b of tBots) {
      if (b.id === carrier.id || b.escortCarrier) {
        b.targetSite = 'B';
      }
    }

    const raycaster = new THREE.Raycaster();
    let planted = false;
    let roundDecided = false;

    for (let step = 0; step < 600; step++) {
      bots.update(0.05, {
        frozen: false,
        isDeathmatch: false,
        mapBuilder,
        effects,
        bombSystem: bomb,
        audio,
        playerActor: {
          id: 'player',
          team: TEAM.CT,
          alive: false,
          position: new THREE.Vector3(0, 0, -32),
          getEyePosition: () => new THREE.Vector3(0, 1.68, -32),
        },
        onBotShoot: (shooter, def, eye, dir) => {
          scene.updateMatrixWorld(true);
          raycaster.set(eye, dir);
          raycaster.far = def.range || 100;
          const wh = raycaster.intersectObjects(mapBuilder.worldMeshes, false);
          const wallD = wh.length ? wh[0].distance : 90;
          const bh = raycaster.intersectObjects(bots.getAllHitboxMeshes(), false);
          for (const h of bh) {
            if (h.distance > wallD) {
              break;
            }
            const target = bots.getBotById(h.object.userData.entityId);
            if (target && target.alive && target.team !== shooter.team) {
              const killed = target.applyDamage(def.damage * 0.75, 4);
              if (killed && bomb.state === BOMB_STATE.CARRIED && bomb.carrierId === target.id) {
                bomb.dropAt(target.position);
              }
              break;
            }
          }
        },
        onBotBombPlanted: () => {
          planted = true;
          roundDecided = true;
        },
      });
      const ctAlive = bots.bots.filter((b) => b.team === TEAM.CT && b.alive).length;
      const tAlive = bots.bots.filter((b) => b.team === TEAM.T && b.alive).length;
      if (planted || ctAlive === 0 || tAlive === 0) {
        roundDecided = true;
        break;
      }
    }

    expect(roundDecided).toBe(true);
    expect(planted || bots.bots.filter((b) => b.team === TEAM.CT && b.alive).length === 0).toBe(
      true
    );
  });
});

describe('Balanced Bot Accuracy, Burst Cadence & Hit Cylinder', () => {
  it('rebalances BOT_DIFFICULTY reactionMs, aimSpread, and headshotChance across all tiers', () => {
    expect(BOT_DIFFICULTY.recruit.reactionMs).toBe(580);
    expect(BOT_DIFFICULTY.regular.reactionMs).toBe(400);
    expect(BOT_DIFFICULTY.veteran.reactionMs).toBe(270);
    expect(BOT_DIFFICULTY.elite.reactionMs).toBe(180);

    expect(BOT_DIFFICULTY.recruit.aimSpread).toBeCloseTo(0.095, 4);
    expect(BOT_DIFFICULTY.regular.aimSpread).toBeCloseTo(0.062, 4);
    expect(BOT_DIFFICULTY.veteran.aimSpread).toBeCloseTo(0.046, 4);
    expect(BOT_DIFFICULTY.elite.aimSpread).toBeCloseTo(0.036, 4);

    expect(BOT_DIFFICULTY.recruit.headshotChance).toBeCloseTo(0.05, 4);
    expect(BOT_DIFFICULTY.regular.headshotChance).toBeCloseTo(0.12, 4);
    expect(BOT_DIFFICULTY.veteran.headshotChance).toBeCloseTo(0.22, 4);
    expect(BOT_DIFFICULTY.elite.headshotChance).toBeCloseTo(0.34, 4);
  });

  it('enforces reaction delay, gradual sightline lock-in, 3-4 shot bursts with 0.26s-0.44s pause, and muzzle flash', () => {
    const scene = new THREE.Scene();
    const bots = new BotManager(scene);
    const bot = new BotAgent({
      id: 'bot_t_0',
      name: 'Bot_Viper',
      team: TEAM.T,
      difficultyId: 'regular',
      scene,
    });
    bot.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 }, false);
    bot.weaponId = 'ak47';
    bot.ammo = 30;
    bot.fireCooldown = 0;
    bot.model.triggerMuzzleFlash = vi.fn();
    bots.bots.push(bot);

    // Initial-acquisition spread is wider than settled 0.85s spread
    bot.sightlineDuration = 0;
    const initialSpread = bot.getEffectiveSpread();
    bot.sightlineDuration = 0.85;
    const settledSpread = bot.getEffectiveSpread();
    expect(initialSpread).toBeGreaterThan(settledSpread * 1.35);
    bot.sightlineDuration = 0;

    const openMapBuilder = {
      currentMap: MAPS.de_dustline,
      colliders: [],
      ramps: [],
      worldMeshes: [],
      waypointMap: new Map(),
      getBombsiteAt: () => null,
      getFloorHeightAt: () => 0,
      resolveHorizontalCollision: () => {},
      findPath: (_a, b) => [b],
    };
    const bomb = new BombSystem(null, null);
    bomb.reset('other_bot');

    const enemy = {
      id: 'player',
      team: TEAM.CT,
      alive: true,
      position: new THREE.Vector3(0, 0, -15),
      getEyePosition: () => new THREE.Vector3(0, 1.68, -15),
    };

    const shotTimes = [];
    let t = 0;
    const dt = 0.02;
    for (let step = 0; step < 120; step++) {
      t += dt;
      bots.update(dt, {
        frozen: false,
        isDeathmatch: true,
        mapBuilder: openMapBuilder,
        effects: createNoSmokeEffects(),
        bombSystem: bomb,
        audio: createSilentAudio(),
        playerActor: enemy,
        onBotShoot: () => {
          shotTimes.push(t);
        },
      });
    }

    // Must not fire before Regular reaction time (0.40s)
    expect(shotTimes.length).toBeGreaterThanOrEqual(4);
    expect(shotTimes[0]).toBeGreaterThanOrEqual(0.39);

    // Must call SoldierModel.triggerMuzzleFlash() on every shot
    expect(bot.model.triggerMuzzleFlash).toHaveBeenCalledTimes(shotTimes.length);

    // Must contain a burst-reset pause (>= 0.25s gap between bursts)
    const gaps = [];
    for (let i = 1; i < shotTimes.length; i++) {
      gaps.push(shotTimes[i] - shotTimes[i - 1]);
    }
    const maxGap = Math.max(...gaps);
    expect(maxGap).toBeGreaterThanOrEqual(0.25);
  });

  it('uses a fair 0.42m player hit cylinder in CSGame._handleBotShoot and scales Recruit < Regular < Elite damage', () => {
    const runShotAtOffsetX = (offsetX, difficultyId = 'regular') => {
      const damageCalls = [];
      const mockGame = {
        audio: createSilentAudio(),
        raycaster: new THREE.Raycaster(),
        mapBuilder: { worldMeshes: [] },
        effects: createNoSmokeEffects(),
        bots: { getAllHitboxMeshes: () => [], getBotById: () => null },
        player: { id: 'player', team: TEAM.CT, alive: true, hp: 100, armor: 0, hasHelmet: false },
        playerCtrl: {
          position: new THREE.Vector3(0, 0, -15),
          getEyePosition: () => new THREE.Vector3(0, 1.68, -15),
        },
        _damagePlayer: (hpDmg, armorDmg, meta) => {
          damageCalls.push({ hpDmg, armorDmg, meta });
          mockGame.player.hp -= hpDmg;
        },
      };

      const shooter = {
        id: 'bot_t_0',
        name: 'Bot_Viper',
        team: TEAM.T,
        position: new THREE.Vector3(0, 0, 0),
        difficulty: BOT_DIFFICULTY[difficultyId],
      };

      const eye = new THREE.Vector3(offsetX, 1.05, 0);
      const dir = new THREE.Vector3(0, 0, -1);

      // Pin Math.random to avoid random headshot variance in damage scaling comparison
      const randSpy = vi.spyOn(Math, 'random').mockReturnValue(0.99);
      try {
        CSGame.prototype._handleBotShoot.call(mockGame, shooter, WEAPONS.ak47, eye, dir);
      } finally {
        randSpy.mockRestore();
      }
      return damageCalls;
    };

    // 0.48m sideways cleanly misses outside 0.42m cylinder, while 0.39m hits inside 0.42m!
    expect(runShotAtOffsetX(0.48, 'regular').length).toBe(0);
    expect(runShotAtOffsetX(0.39, 'regular').length).toBe(1);

    // 0.20m sideways at chest height hits, and Recruit < Regular < Elite damage scaling!
    const recruitHits = runShotAtOffsetX(0.2, 'recruit');
    const regularHits = runShotAtOffsetX(0.2, 'regular');
    const eliteHits = runShotAtOffsetX(0.2, 'elite');
    expect(recruitHits.length).toBe(1);
    expect(regularHits.length).toBe(1);
    expect(eliteHits.length).toBe(1);
    expect(recruitHits[0].hpDmg).toBeLessThan(regularHits[0].hpDmg);
    expect(regularHits[0].hpDmg).toBeLessThan(eliteHits[0].hpDmg);
  });

  it('lands fair empirical hit rates at 15m (Regular 18%-55%, with Elite > Regular > Recruit)', () => {
    // Deterministic PRNG (Mulberry32) so empirical hit-rate verification is 100% flake-free
    let seed = 0x51a7f3c9;
    const nextRand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const measureHitRate = (difficultyId, shotCount = 60) => {
      const scene = new THREE.Scene();
      const bots = new BotManager(scene);
      const bot = new BotAgent({
        id: `bot_${difficultyId}`,
        name: 'Bot_Test',
        team: TEAM.T,
        difficultyId,
        scene,
      });
      bot.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 }, false);
      bot.weaponId = 'ak47';
      bot.speed = 2.8; // realistic active strafe/pressure movement speed
      bots.bots.push(bot);

      let hits = 0;
      const mockGame = {
        audio: createSilentAudio(),
        raycaster: new THREE.Raycaster(),
        mapBuilder: { worldMeshes: [] },
        effects: createNoSmokeEffects(),
        bots: { getAllHitboxMeshes: () => [], getBotById: () => null },
        player: { id: 'player', team: TEAM.CT, alive: true, hp: 10000, armor: 0, hasHelmet: false },
        playerCtrl: {
          position: new THREE.Vector3(0, 0, -15),
          getEyePosition: () => new THREE.Vector3(0, 1.68, -15),
        },
        _damagePlayer: () => {
          hits++;
        },
      };

      const targetEye = mockGame.playerCtrl.getEyePosition();
      const botEye = bot.getEyePosition();

      const randSpy = vi.spyOn(Math, 'random').mockImplementation(nextRand);
      try {
        for (let i = 0; i < shotCount; i++) {
          bot.ammo = 30;
          bot.reactionTimer = 0;
          bot.fireCooldown = 0;
          bot.burstPauseTimer = 0;
          bot.reloadTimer = 0;
          bot.sightlineDuration = Math.min(1.0, (i % 20) * 0.25);
          bots._tryBotFire(
            bot,
            targetEye,
            botEye,
            (shooter, def, eye, dir) => {
              CSGame.prototype._handleBotShoot.call(mockGame, shooter, def, eye, dir);
            },
            false
          );
        }
      } finally {
        randSpy.mockRestore();
      }
      return hits / shotCount;
    };

    const recruitRate = measureHitRate('recruit', 60);
    const regularRate = measureHitRate('regular', 60);
    const veteranRate = measureHitRate('veteran', 60);
    const eliteRate = measureHitRate('elite', 60);

    // Regular lands real fair hits (neither 0% blanks nor 95% aimbot)
    expect(regularRate).toBeGreaterThanOrEqual(0.18);
    expect(regularRate).toBeLessThanOrEqual(0.55);

    // Difficulty progression scales strictly upward
    expect(recruitRate).toBeLessThan(regularRate);
    expect(regularRate).toBeLessThan(veteranRate);
    expect(veteranRate).toBeLessThan(eliteRate);
    expect(eliteRate).toBeGreaterThanOrEqual(0.55);
    expect(eliteRate).toBeLessThanOrEqual(0.82);
  });
});

describe('Instant Retaliation, Pursuit Memory & Active Hunting AI', () => {
  it('immediately retaliates when shot from behind with a suppressed Spectre-9S and alerts squadmates within 16m', () => {
    const scene = new THREE.Scene();
    const bots = new BotManager(scene);
    const victim = new BotAgent({
      id: 'bot_t_0',
      name: 'Bot_Viper',
      team: TEAM.T,
      difficultyId: 'regular',
      scene,
    });
    const nearAlly = new BotAgent({
      id: 'bot_t_1',
      name: 'Bot_Ghost',
      team: TEAM.T,
      difficultyId: 'regular',
      scene,
    });
    const farAlly = new BotAgent({
      id: 'bot_t_2',
      name: 'Bot_Reaper',
      team: TEAM.T,
      difficultyId: 'regular',
      scene,
    });
    victim.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 }, false); // Facing -Z (away from player at +Z)
    victim.weaponId = 'ak47';
    victim.ammo = 30;
    victim.fireCooldown = 0;
    nearAlly.spawnAt({ x: 8, y: 0, z: 2, yaw: 0 }, false); // ~8.2m from victim (< 16m)
    farAlly.spawnAt({ x: 24, y: 0, z: 2, yaw: 0 }, false); // ~24.1m from victim (> 16m)
    bots.bots.push(victim, nearAlly, farAlly);

    const openMapBuilder = {
      currentMap: MAPS.de_dustline,
      colliders: [],
      ramps: [],
      worldMeshes: [],
      waypointMap: new Map(),
      getBombsiteAt: () => null,
      getFloorHeightAt: () => 0,
      resolveHorizontalCollision: () => {},
      findPath: (_a, b) => [b],
    };
    const bomb = new BombSystem(null, null);
    bomb.reset('other_bot');

    const playerBehind = {
      id: 'player',
      team: TEAM.CT,
      alive: true,
      position: new THREE.Vector3(0, 0, 14), // Directly behind victim (+Z)
      getEyePosition: () => new THREE.Vector3(0, 1.68, 14),
    };

    // Before being shot, bot faces away and does not have eyes in the back of its head
    bots.update(0.05, {
      frozen: false,
      isDeathmatch: true,
      mapBuilder: openMapBuilder,
      effects: createNoSmokeEffects(),
      bombSystem: bomb,
      audio: createSilentAudio(),
      playerActor: playerBehind,
      onBotShoot: () => {},
    });
    expect(victim.spottedEnemyId).toBeNull();

    // Shoot victim from behind with a suppressed Spectre-9S via CSGame._applyPlayerHitOnBot!
    const mockGame = {
      player: { id: 'player', team: TEAM.CT, damageDealt: 0 },
      playerCtrl: { position: playerBehind.position },
      bots,
      effects: createNoSmokeEffects(),
      hud: { triggerHitMarker: vi.fn() },
      audio: createSilentAudio(),
      _onActorKilled: vi.fn(),
    };
    CSGame.prototype._applyPlayerHitOnBot.call(
      mockGame,
      victim,
      WEAPONS.usps,
      { hpDamage: 28, armorDamage: 0, isHeadshot: false, dinkedHelmet: false },
      new THREE.Vector3(0, 1.2, 0),
      false,
      false
    );

    // Victim immediately snaps targetYaw toward +Z (Math.PI), sets 7s hunt & <=0.14s reaction
    expect(Math.abs(Math.abs(victim.targetYaw) - Math.PI)).toBeLessThan(0.15);
    expect(victim.huntTimer).toBeGreaterThanOrEqual(6.9);
    expect(victim.huntTargetPos.z).toBeCloseTo(14, 1);
    expect(victim.reactionTimer).toBeLessThanOrEqual(0.14);

    // Same-team squadmate within 16m is alerted; distant squadmate (>16m) stays unalerted
    expect(nearAlly.huntTimer).toBeGreaterThanOrEqual(5.9);
    expect(nearAlly.huntTargetPos.z).toBeCloseTo(14, 1);
    expect(farAlly.huntTimer).toBe(0);

    // Within 0.25s, victim acquires player and actively returns fire!
    let retaliationShots = 0;
    for (let i = 0; i < 6; i++) {
      bots.update(0.05, {
        frozen: false,
        isDeathmatch: true,
        mapBuilder: openMapBuilder,
        effects: createNoSmokeEffects(),
        bombSystem: bomb,
        audio: createSilentAudio(),
        playerActor: playerBehind,
        onBotShoot: (shooter) => {
          if (shooter.id === victim.id) {
            retaliationShots++;
          }
        },
      });
    }
    expect(victim.spottedEnemyId).toBe('player');
    expect(retaliationShots).toBeGreaterThanOrEqual(1);
  });

  it('pressures forward during mid-range gunfights and chases lastSeenPos when LOS breaks', () => {
    const scene = new THREE.Scene();
    const bots = new BotManager(scene);
    const hunter = new BotAgent({
      id: 'bot_t_0',
      name: 'Bot_Viper',
      team: TEAM.T,
      difficultyId: 'regular',
      scene,
    });
    hunter.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 }, false);
    hunter.weaponId = 'ak47';
    bots.bots.push(hunter);

    const openMapBuilder = {
      currentMap: { ...MAPS.de_dustline, waypoints: [] },
      colliders: [],
      ramps: [],
      worldMeshes: [],
      waypointMap: new Map(),
      getBombsiteAt: () => null,
      getFloorHeightAt: () => 0,
      resolveHorizontalCollision: () => {},
      findPath: (_a, b) => [b],
    };
    const bomb = new BombSystem(null, null);
    bomb.reset('other_bot');

    const enemy = {
      id: 'player',
      team: TEAM.CT,
      alive: true,
      position: new THREE.Vector3(0, 0, -18),
      getEyePosition: () => new THREE.Vector3(0, 1.68, -18),
    };

    // Phase 1: Visible enemy at 18m (> 9.5m) -> bot pressures forward instead of purely strafing sideways
    const initialDist = hunter.position.distanceTo(enemy.position);
    for (let i = 0; i < 24; i++) {
      bots.update(0.05, {
        frozen: false,
        isDeathmatch: false,
        mapBuilder: openMapBuilder,
        effects: createNoSmokeEffects(),
        bombSystem: bomb,
        audio: createSilentAudio(),
        playerActor: enemy,
        onBotShoot: () => {},
      });
    }
    const postEngageDist = hunter.position.distanceTo(enemy.position);
    expect(postEngageDist).toBeLessThan(initialDist - 2.0);
    expect(hunter.lastSeenPos).not.toBeNull();

    // Phase 2: LOS breaks (smoke/wall blocks sightline) -> bot actively chases lastSeenPos!
    const smokeBlockedEffects = {
      ...createNoSmokeEffects(),
      isLineBlockedBySmoke: () => true,
    };
    const lastSeen = { ...hunter.lastSeenPos };
    const distAtBreak = Math.hypot(hunter.position.x - lastSeen.x, hunter.position.z - lastSeen.z);

    for (let i = 0; i < 30; i++) {
      bots.update(0.05, {
        frozen: false,
        isDeathmatch: false,
        mapBuilder: openMapBuilder,
        effects: smokeBlockedEffects,
        bombSystem: bomb,
        audio: createSilentAudio(),
        playerActor: enemy,
        onBotShoot: () => {},
      });
    }

    expect(hunter.spottedEnemyId).toBeNull();
    expect(hunter.huntTimer).toBeGreaterThan(3.0);
    const distAfterChase = Math.hypot(
      hunter.position.x - lastSeen.x,
      hunter.position.z - lastSeen.z
    );
    expect(distAfterChase).toBeLessThan(distAtBreak - 4.0);
  });

  it('actively hunts the living player in Deathmatch instead of wandering random empty corners', () => {
    const scene = new THREE.Scene();
    const mapBuilder = new MapBuilder(scene, createStubTextureFactory());
    mapBuilder.build(MAPS.de_dustline, false);
    const bomb = new BombSystem(scene, null);
    const bots = new BotManager(scene);

    const dmBot = new BotAgent({
      id: 'bot_t_0',
      name: 'Bot_Ghost',
      team: TEAM.T,
      difficultyId: 'regular',
      scene,
    });
    // Start in T Spawn while the player holds Mid — bot must actively path toward player!
    dmBot.spawnAt({ x: 0, y: 0, z: 32, yaw: 0 }, false);
    dmBot.weaponId = 'ak47';
    bots.bots.push(dmBot);

    const playerInMid = {
      id: 'player',
      team: TEAM.CT,
      alive: true,
      position: new THREE.Vector3(0, 0, -6),
      getEyePosition: () => new THREE.Vector3(0, 1.68, -6),
    };

    const startDist = dmBot.position.distanceTo(playerInMid.position);
    let shotsFired = 0;
    for (let i = 0; i < 160; i++) {
      bots.update(0.05, {
        frozen: false,
        isDeathmatch: true,
        mapBuilder,
        effects: createNoSmokeEffects(),
        bombSystem: bomb,
        audio: createSilentAudio(),
        playerActor: playerInMid,
        onBotShoot: () => {
          shotsFired++;
        },
      });
    }

    const endDist = dmBot.position.distanceTo(playerInMid.position);
    expect(endDist).toBeLessThan(startDist - 15.0);
    expect(shotsFired).toBeGreaterThanOrEqual(1);
  });
});
