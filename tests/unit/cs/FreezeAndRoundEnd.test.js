import * as THREE from 'three';
import { describe, it, expect, vi } from 'vitest';

import { GAME_MODE, ROUND_PHASE, TEAM } from '@/cs/constants.js';
import { CSGame } from '@/cs/CSGame.js';
import { EffectsManager } from '@/cs/engine/EffectsManager.js';
import { BOMB_STATE, BombSystem } from '@/cs/entities/BombSystem.js';
import { BotAgent, BotManager } from '@/cs/entities/BotAI.js';
import { GrenadeManager } from '@/cs/entities/GrenadeManager.js';
import { EconomySystem } from '@/cs/modes/EconomySystem.js';
import { MatchManager } from '@/cs/modes/MatchManager.js';

function countScenePointLights(scene) {
  let total = 0;
  let visible = 0;
  scene.traverse((obj) => {
    if (obj.isPointLight) {
      total++;
      if (obj.visible) {
        visible++;
      }
    }
  });
  return { total, visible };
}

function createSilentAudio() {
  return {
    playGrenadeBounce: vi.fn(),
    playSmokeDeploy: vi.fn(),
    playMolotovBreak: vi.fn(),
    playExplosion: vi.fn(),
    playFlashbang: vi.fn(),
    playBombBeep: vi.fn(),
    playBombPlantKey: vi.fn(),
    playFootstep: vi.fn(),
    playWeaponFire: vi.fn(),
    announce: vi.fn(),
    updateListener: vi.fn(),
  };
}

function createFlatMapBuilder() {
  return {
    currentMap: {
      id: 'de_dustline',
      displayName: 'Sandstorm',
      bounds: { minX: -54, maxX: 54, minZ: -54, maxZ: 54 },
      bombsites: {
        A: { id: 'A', x: 26, y: 0, z: -22, radius: 7.5 },
        B: { id: 'B', x: -26, y: 0, z: -22, radius: 7.5 },
      },
      waypoints: [],
      theme: { surfaceType: 'sand' },
    },
    colliders: [],
    ramps: [],
    worldMeshes: [],
    waypointMap: new Map(),
    getFloorHeightAt: () => 0,
    resolveHorizontalCollision: () => {},
    getBombsiteAt(pos) {
      for (const site of Object.values(this.currentMap.bombsites)) {
        const d = Math.hypot(pos.x - site.x, pos.z - site.z);
        if (d <= site.radius) {
          return site;
        }
      }
      return null;
    },
    findPath: (_a, b) => [b],
  };
}

describe('EffectsManager Constant PointLight Pool & Shader Prewarm', () => {
  it('keeps exact constant PointLight count in scene across explosions, fires, smokes, updates, and clearRoundEffects', () => {
    const scene = new THREE.Scene();
    const effects = new EffectsManager(scene);

    // Pre-allocated permanent pool of 4 visible PointLights at intensity = 0
    expect(effects.pointLightPool.length).toBe(4);
    expect(countScenePointLights(scene)).toEqual({ total: 4, visible: 4 });
    for (const slot of effects.pointLightPool) {
      expect(slot.light.intensity).toBe(0);
      expect(slot.inUse).toBe(false);
    }

    // Spawn 3 fires + 3 explosions (HE, Flashbang, C4) — exceeding pool size 4 to stress-test recycling!
    effects.spawnFireZone({ x: 4, y: 0, z: 0 }, 7.0, 'player', TEAM.T);
    expect(countScenePointLights(scene)).toEqual({ total: 4, visible: 4 });

    effects.spawnFireZone({ x: 14, y: 0, z: 0 }, 7.0, 'player', TEAM.T);
    effects.spawnFireZone({ x: 24, y: 0, z: 0 }, 7.0, 'player', TEAM.T);
    expect(countScenePointLights(scene)).toEqual({ total: 4, visible: 4 });

    effects.spawnExplosion({ x: -10, y: 0, z: 5 }, 6.2); // HE
    effects.spawnExplosion({ x: -15, y: 0, z: 5 }, 2.2, { isFlash: true }); // Flashbang
    effects.spawnExplosion({ x: -20, y: 0, z: 5 }, 16.0); // C4
    expect(countScenePointLights(scene)).toEqual({ total: 4, visible: 4 });

    // Active pooled lights have positive intensity during detonation
    const activeCount = effects.pointLightPool.filter((s) => s.light.intensity > 0).length;
    expect(activeCount).toBe(4);

    // Debris chunks reuse shared pre-allocated MeshStandardMaterials (no per-chunk PBR compiles!)
    const debrisParticles = effects.particles.filter(
      (p) => p.mesh.isMesh && p.mesh.geometry === effects.debrisGeo
    );
    expect(debrisParticles.length).toBeGreaterThan(0);
    for (const dp of debrisParticles) {
      expect(
        dp.mesh.material === effects.debrisDarkMat || dp.mesh.material === effects.debrisStoneMat
      ).toBe(true);
    }

    // Spawn smoke overlapping fire (extinguishes fire & spawns steam) + tracers + impact particles
    effects.spawnSmokeCloud({ x: 4, y: 0, z: 0 }, 18.0);
    effects.spawnTracer({ x: 0, y: 1.5, z: 0 }, { x: 10, y: 1.5, z: -10 });
    effects.spawnImpactParticles(
      new THREE.Vector3(2, 1, 2),
      new THREE.Vector3(0, 1, 0),
      'headshot'
    );
    effects.spawnImpactParticles(new THREE.Vector3(2, 1, 2), new THREE.Vector3(0, 1, 0), 'blood');
    effects.spawnImpactParticles(new THREE.Vector3(2, 1, 2), new THREE.Vector3(0, 1, 0), 'wood');
    effects.spawnImpactParticles(new THREE.Vector3(2, 1, 2), new THREE.Vector3(0, 1, 0), 'metal');
    expect(countScenePointLights(scene)).toEqual({ total: 4, visible: 4 });

    // Advance simulation past all explosion & fire lifetimes
    for (let i = 0; i < 160; i++) {
      effects.update(0.05);
      expect(countScenePointLights(scene)).toEqual({ total: 4, visible: 4 });
    }
    expect(effects.explosions.length).toBe(0);
    expect(effects.fires.length).toBe(0);
    for (const slot of effects.pointLightPool) {
      expect(slot.light.intensity).toBe(0);
      expect(slot.inUse).toBe(false);
    }

    // Spawn again, then clearRoundEffects() — lights reset to 0 WITHOUT being removed!
    effects.spawnFireZone({ x: 30, y: 0, z: 10 }, 7.0);
    effects.spawnExplosion({ x: 32, y: 0, z: 10 }, 6.2);
    expect(effects.pointLightPool.some((s) => s.light.intensity > 0)).toBe(true);

    effects.clearRoundEffects();
    expect(countScenePointLights(scene)).toEqual({ total: 4, visible: 4 });
    expect(effects.fires.length).toBe(0);
    expect(effects.explosions.length).toBe(0);
    expect(effects.smokes.length).toBe(0);
    for (const slot of effects.pointLightPool) {
      expect(slot.light.intensity).toBe(0);
      expect(slot.inUse).toBe(false);
    }
  });

  it('prewarms VFX shaders and textures cleanly without changing PointLight count or leaving temp meshes', () => {
    const scene = new THREE.Scene();
    const effects = new EffectsManager(scene);
    const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.08, 360);
    const childCountBefore = scene.children.length;

    const mockRenderer = {
      initTexture: vi.fn(),
      compile: vi.fn(),
    };

    effects.prewarm(mockRenderer, camera);

    expect(mockRenderer.compile).toHaveBeenCalledTimes(1);
    expect(mockRenderer.compile).toHaveBeenCalledWith(scene, camera);
    expect(scene.children.length).toBe(childCountBefore);
    expect(countScenePointLights(scene)).toEqual({ total: 4, visible: 4 });
  });
});

describe('GrenadeManager Shared Geometry/Materials & Zero PointLight Churn', () => {
  it('reuses shared grenade geometry & materials across all throws and keeps scene PointLight count constant on detonation', () => {
    const scene = new THREE.Scene();
    const effects = new EffectsManager(scene);
    const audio = createSilentAudio();
    const grenades = new GrenadeManager(scene, effects, audio);
    const mapBuilder = createFlatMapBuilder();

    const origin = new THREE.Vector3(0, 1.5, 0);
    const dir = new THREE.Vector3(0, 0, -1);

    const types = ['flash', 'he', 'molotov', 'smoke'];
    for (const type of types) {
      grenades.throwGrenade({ type, origin, dir, ownerId: 'player', ownerTeam: TEAM.T });
    }
    expect(grenades.activeGrenades.length).toBe(4);

    // Every thrown grenade shares the exact pre-allocated geometry & type material
    for (const g of grenades.activeGrenades) {
      expect(g.mesh.geometry).toBe(grenades.grenadeGeo);
      expect(g.mesh.material).toBe(grenades.materials[g.type]);
    }

    // Step until all 4 grenades detonate — PointLight count must stay strictly 4!
    let flashBlasts = 0;
    let heBlasts = 0;
    for (let step = 0; step < 90; step++) {
      grenades.update(0.05, mapBuilder, {
        onFlashBlast: () => {
          flashBlasts++;
        },
        onHEDamage: () => {
          heBlasts++;
        },
      });
      effects.update(0.05);
      expect(countScenePointLights(scene)).toEqual({ total: 4, visible: 4 });
    }

    expect(flashBlasts).toBe(1);
    expect(heBlasts).toBe(1);
    expect(grenades.activeGrenades.length).toBe(0);

    // Throwing again after detonation still reuses exact same geometry/material instances
    grenades.throwGrenade({ type: 'flash', origin, dir, ownerId: 'player', ownerTeam: TEAM.T });
    expect(grenades.activeGrenades[0].mesh.geometry).toBe(grenades.grenadeGeo);
    expect(grenades.activeGrenades[0].mesh.material).toBe(grenades.materials.flash);
    grenades.clear();
    expect(grenades.activeGrenades.length).toBe(0);
    expect(countScenePointLights(scene)).toEqual({ total: 4, visible: 4 });
  });

  it('prewarms shared grenade materials via renderer.compile without leaving meshes in scene', () => {
    const scene = new THREE.Scene();
    const effects = new EffectsManager(scene);
    const grenades = new GrenadeManager(scene, effects, createSilentAudio());
    const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.08, 360);
    const before = scene.children.length;

    const mockRenderer = { compile: vi.fn() };
    grenades.prewarm(mockRenderer, camera);

    expect(mockRenderer.compile).toHaveBeenCalledTimes(1);
    expect(scene.children.length).toBe(before);
  });
});

describe('MatchManager & CSGame Round-End Invariants (Defender Elimination Always Ends Round)', () => {
  it('MatchManager.onBombPlanted ONLY transitions from LIVE and never overwrites ROUND_END / HALFTIME / MATCH_END / FREEZE', () => {
    const match = new MatchManager();
    match.startMatch({ mode: GAME_MODE.COMPETITIVE, mrFormat: 6 });

    // FREEZE -> rejected
    expect(match.phase).toBe(ROUND_PHASE.FREEZE);
    expect(match.onBombPlanted('bot_t_0')).toBe(false);
    expect(match.phase).toBe(ROUND_PHASE.FREEZE);

    // LIVE -> accepted
    match.phase = ROUND_PHASE.LIVE;
    expect(match.onBombPlanted('bot_t_0')).toBe(true);
    expect(match.phase).toBe(ROUND_PHASE.BOMB_PLANTED);
    expect(match.roundPlanterId).toBe('bot_t_0');

    // Already BOMB_PLANTED -> rejected
    expect(match.onBombPlanted('bot_t_1')).toBe(false);
    expect(match.phase).toBe(ROUND_PHASE.BOMB_PLANTED);

    // ROUND_END -> rejected (must NEVER revert to BOMB_PLANTED!)
    match.endCompetitiveRound(TEAM.T, 'elimination', []);
    expect(match.phase).toBe(ROUND_PHASE.ROUND_END);
    expect(match.onBombPlanted('bot_t_0')).toBe(false);
    expect(match.phase).toBe(ROUND_PHASE.ROUND_END);

    // HALFTIME -> rejected
    match.phase = ROUND_PHASE.HALFTIME;
    expect(match.onBombPlanted('bot_t_0')).toBe(false);
    expect(match.phase).toBe(ROUND_PHASE.HALFTIME);

    // MATCH_END -> rejected
    match.phase = ROUND_PHASE.MATCH_END;
    expect(match.onBombPlanted('bot_t_0')).toBe(false);
    expect(match.phase).toBe(ROUND_PHASE.MATCH_END);
  });

  it('checkElimination ALWAYS triggers immediate T win when ctAlive === 0 in both LIVE and BOMB_PLANTED (including 0v0 post-plant)', () => {
    const match = new MatchManager();
    match.startMatch({ mode: GAME_MODE.COMPETITIVE, mrFormat: 6 });

    // LIVE phase: 0 Defenders alive -> immediate T win (even if 0 Strikers alive too)
    match.phase = ROUND_PHASE.LIVE;
    expect(match.checkElimination({ ctAlive: 0, tAlive: 3, bombPlanted: false })).toEqual({
      winner: TEAM.T,
      reason: 'elimination',
    });
    expect(match.checkElimination({ ctAlive: 0, tAlive: 0, bombPlanted: false })).toEqual({
      winner: TEAM.T,
      reason: 'elimination',
    });
    expect(match.checkElimination({ ctAlive: 2, tAlive: 0, bombPlanted: false })).toEqual({
      winner: TEAM.CT,
      reason: 'elimination',
    });

    // BOMB_PLANTED phase: 0 Defenders alive -> ALWAYS immediate T win (both tAlive > 0 AND tAlive === 0!)
    match.phase = ROUND_PHASE.BOMB_PLANTED;
    expect(match.checkElimination({ ctAlive: 0, tAlive: 2, bombPlanted: true })).toEqual({
      winner: TEAM.T,
      reason: 'elimination',
    });
    expect(match.checkElimination({ ctAlive: 0, tAlive: 0, bombPlanted: true })).toEqual({
      winner: TEAM.T,
      reason: 'elimination',
    });
    // Still requires defuse when Defenders remain alive after T wipe
    expect(match.checkElimination({ ctAlive: 1, tAlive: 0, bombPlanted: true })).toBeNull();
  });

  it('CSGame._stepSimulation immediately ends round when all Defenders die even with C4 planted, and cancels active plant/defuse', () => {
    const scene = new THREE.Scene();
    const match = new MatchManager();
    match.startMatch({ mode: GAME_MODE.COMPETITIVE, mrFormat: 6 });
    match.phase = ROUND_PHASE.LIVE;

    const bomb = new BombSystem(scene, null);
    bomb.reset('bot_t_0');
    // Plant C4
    bomb.advancePlant('bot_t_0', new THREE.Vector3(26, 0, -22), 'A', 4.0);
    expect(bomb.state).toBe(BOMB_STATE.PLANTED);

    const economy = new EconomySystem();
    const audio = createSilentAudio();
    const effects = new EffectsManager(scene);
    const mapBuilder = createFlatMapBuilder();

    const mockGame = {
      selectedMode: GAME_MODE.COMPETITIVE,
      state: 'playing',
      match,
      bomb,
      economy,
      audio,
      effects,
      mapBuilder,
      camera: new THREE.PerspectiveCamera(75, 16 / 9, 0.08, 360),
      grenades: { update: vi.fn() },
      droppedWeapons: { update: vi.fn(), findNearest: () => null },
      aimRange: { update: vi.fn() },
      lan: { update: vi.fn(), peers: new Map() },
      hud: {
        showBanner: vi.fn(),
        setBuyMenuOpen: vi.fn(),
        renderScoreboard: vi.fn(),
        update: vi.fn(),
        buyMenuOpen: false,
      },
      weapons: {
        getActiveWeapon: () => ({ id: 'ak47', ammo: 30, def: { moveSpeedRatio: 0.88 } }),
        getZoomFov: (fov) => fov,
        setTrigger: vi.fn(),
        update: vi.fn(),
        slots: {},
      },
      viewmodel: { update: vi.fn() },
      playerCtrl: {
        position: new THREE.Vector3(26, 0, -22),
        yaw: 0,
        pitch: 0,
        isCrouching: false,
        isGrounded: true,
        frozen: false,
        update: () => ({ speedRatio: 0, madeFootstep: false }),
        getEyePosition: () => new THREE.Vector3(26, 1.68, -22),
      },
      settings: { fov: 75 },
      fps: 60,
      lastMoveSpeedRatio: 0,
      interactHeld: false,
      spectateIndex: 0,
      player: {
        id: 'player',
        name: 'Player',
        team: TEAM.T,
        alive: true,
        hp: 100,
        money: 800,
        mvps: 0,
      },
      bots: {
        bots: [
          { id: 'bot_ct_0', name: 'Bot_CT', team: TEAM.CT, alive: true, money: 800, mvps: 0 },
          { id: 'bot_t_0', name: 'Bot_T', team: TEAM.T, alive: true, money: 800, mvps: 0 },
        ],
        update: vi.fn(),
      },
      isWeaponFiringLocked: CSGame.prototype.isWeaponFiringLocked,
      _checkCompetitiveRoundEnd: CSGame.prototype._checkCompetitiveRoundEnd,
      _concludeCompetitiveRound: CSGame.prototype._concludeCompetitiveRound,
      _onBombPlanted: CSGame.prototype._onBombPlanted,
      _onBombDefused: CSGame.prototype._onBombDefused,
      _onBombExploded: CSGame.prototype._onBombExploded,
      _stepSimulation: CSGame.prototype._stepSimulation,
    };

    // Transition into BOMB_PLANTED via _onBombPlanted
    expect(mockGame._onBombPlanted(mockGame.bots.bots[1], 'A')).toBe(true);
    expect(match.phase).toBe(ROUND_PHASE.BOMB_PLANTED);

    // Eliminate the last Defender directly (without even going through _onActorKilled!)
    mockGame.bots.bots[0].alive = false;
    mockGame._stepSimulation(0.05, 1000);

    // Round MUST immediately end in T victory — NEVER waiting for the 40s C4 fuse!
    expect(match.phase).toBe(ROUND_PHASE.ROUND_END);
    expect(match.lastRoundWinner).toBe(TEAM.T);
    expect(match.lastRoundReason).toBe('elimination');
    expect(match.score[TEAM.T]).toBe(1);

    // Calling _onBombPlanted during ROUND_END must NOT revert phase to BOMB_PLANTED
    expect(mockGame._onBombPlanted(mockGame.bots.bots[1], 'A')).toBe(false);
    expect(match.phase).toBe(ROUND_PHASE.ROUND_END);

    // Calling _onBombExploded during ROUND_END must be a safe no-op (no double score!)
    mockGame._onBombExploded();
    expect(match.score[TEAM.T]).toBe(1);
    expect(effects.explosions.length).toBe(0);

    // Bots receive roundEnded: true, canPlant: false, canDefuse: false on next tick
    mockGame._stepSimulation(0.05, 1050);
    const botCtx = mockGame.bots.update.mock.calls.at(-1)[1];
    expect(botCtx.roundEnded).toBe(true);
    expect(botCtx.canPlant).toBe(false);
    expect(botCtx.canDefuse).toBe(false);
  });

  it('BotManager stops planting and defusing immediately when roundEnded is true', () => {
    const scene = new THREE.Scene();
    const mapBuilder = createFlatMapBuilder();
    const bomb = new BombSystem(scene, null);
    const bots = new BotManager(scene);

    const tBot = new BotAgent({
      id: 'bot_t_0',
      name: 'Bot_Viper',
      team: TEAM.T,
      difficultyId: 'regular',
      scene,
    });
    tBot.spawnAt({ x: 26, y: 0, z: -22, yaw: 0 }, false);
    const ctBot = new BotAgent({
      id: 'bot_ct_0',
      name: 'Bot_Falcon',
      team: TEAM.CT,
      difficultyId: 'regular',
      scene,
    });
    ctBot.spawnAt({ x: 26, y: 0, z: -22, yaw: 0 }, false);
    bots.bots.push(tBot, ctBot);

    // Start T carrier planting during LIVE, then flip roundEnded = true -> must cancel immediately!
    bomb.reset(tBot.id);
    bomb.advancePlant(tBot.id, tBot.position, 'A', 2.5);
    expect(bomb.plantingEntityId).toBe(tBot.id);

    const onBotBombPlanted = vi.fn();
    bots.update(1.0, {
      frozen: false,
      isDeathmatch: false,
      roundEnded: true,
      canPlant: false,
      canDefuse: false,
      mapBuilder,
      effects: { isLineBlockedBySmoke: () => false },
      bombSystem: bomb,
      audio: createSilentAudio(),
      playerActor: null,
      onBotBombPlanted,
    });
    expect(bomb.plantingEntityId).toBeNull();
    expect(bomb.state).toBe(BOMB_STATE.CARRIED);
    expect(onBotBombPlanted).not.toHaveBeenCalled();

    // Start CT defusing planted C4, then flip roundEnded = true -> must cancel immediately!
    bomb.advancePlant(tBot.id, tBot.position, 'A', 4.0);
    expect(bomb.state).toBe(BOMB_STATE.PLANTED);
    bomb.advanceDefuse(ctBot.id, true, 4.0);
    expect(bomb.defusingEntityId).toBe(ctBot.id);

    const onBotBombDefused = vi.fn();
    bots.update(2.0, {
      frozen: false,
      isDeathmatch: false,
      roundEnded: true,
      canPlant: false,
      canDefuse: false,
      mapBuilder,
      effects: { isLineBlockedBySmoke: () => false },
      bombSystem: bomb,
      audio: createSilentAudio(),
      playerActor: null,
      onBotBombDefused,
    });
    expect(bomb.defusingEntityId).toBeNull();
    expect(bomb.state).toBe(BOMB_STATE.PLANTED);
    expect(onBotBombDefused).not.toHaveBeenCalled();
  });

  it('CSGame._prewarmShaders compiles world + viewmodel scenes against active HDR render target and restores state', () => {
    const hdrTarget = { isWebGLRenderTarget: true };
    let currentTarget = null;
    const renderer = {
      toneMapping: THREE.ACESFilmicToneMapping,
      getRenderTarget: vi.fn(() => currentTarget),
      setRenderTarget: vi.fn((rt) => {
        currentTarget = rt;
      }),
      compile: vi.fn(),
    };
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.08, 360);
    const vmScene = new THREE.Scene();
    const vmCam = new THREE.PerspectiveCamera(62, 16 / 9, 0.015, 20);

    const mockGame = {
      renderer,
      scene,
      camera,
      viewmodel: { scene: vmScene, camera: vmCam },
      effects: { prewarm: vi.fn() },
      grenades: { prewarm: vi.fn() },
      postProcess: { isActive: () => true, hdrWorldTarget: hdrTarget },
    };

    CSGame.prototype._prewarmShaders.call(mockGame);

    expect(mockGame.effects.prewarm).toHaveBeenCalledWith(renderer, camera);
    expect(mockGame.grenades.prewarm).toHaveBeenCalledWith(renderer, camera);
    expect(renderer.compile).toHaveBeenCalledWith(scene, camera);
    expect(renderer.compile).toHaveBeenCalledWith(vmScene, vmCam);
    // Bound HDR target during compile, then restored original target & tone mapping!
    expect(renderer.setRenderTarget).toHaveBeenNthCalledWith(1, hdrTarget);
    expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(null);
    expect(renderer.toneMapping).toBe(THREE.ACESFilmicToneMapping);
  });

  it('CSGame.startMatch clears stale bots/range/effects BEFORE _loadMap({ skipPrewarm: true }) and prewarms shaders once', () => {
    const order = [];
    const mockGame = {
      selectedMode: GAME_MODE.AIM_RANGE,
      selectedMapId: 'fy_aimyard',
      selectedTeam: TEAM.CT,
      selectedDifficulty: 'regular',
      selectedMR: 6,
      audio: { init: vi.fn() },
      bots: {
        clear: vi.fn(() => order.push('bots.clear')),
        spawnRoster: vi.fn(() => order.push('bots.spawnRoster')),
      },
      aimRange: {
        clear: vi.fn(() => order.push('aimRange.clear')),
        start: vi.fn(() => order.push('aimRange.start')),
      },
      effects: { clearRoundEffects: vi.fn(() => order.push('effects.clear')) },
      grenades: { clear: vi.fn(() => order.push('grenades.clear')) },
      droppedWeapons: { clear: vi.fn(() => order.push('droppedWeapons.clear')) },
      economy: { resetMatch: vi.fn() },
      player: {
        team: TEAM.CT,
        kills: 0,
        deaths: 0,
        assists: 0,
        damageDealt: 0,
        headshots: 0,
        mvps: 0,
        money: 800,
        armor: 0,
        hasHelmet: false,
        hasDefuseKit: false,
        armsRaceTier: 0,
        armsRaceKillsOnTier: 0,
        alive: true,
        hp: 100,
      },
      viewmodel: { setTeam: vi.fn(), update: vi.fn(() => order.push('viewmodel.update')) },
      match: { startMatch: vi.fn() },
      weapons: { setTrigger: vi.fn(), resetForTeam: vi.fn(), giveWeapon: vi.fn() },
      mapBuilder: {
        currentMap: {
          spawns: {
            T: [
              { x: 0, y: 0, z: 0 },
              { x: 0, y: 0, z: 10 },
            ],
          },
        },
      },
      playerCtrl: { spawnAt: vi.fn(), frozen: false, keys: {} },
      hud: { showBanner: vi.fn(), showScreen: vi.fn() },
      _clearMovementKeys: vi.fn(),
      requestPointerLock: vi.fn(),
      _loadMap: vi.fn((mapId, opts) =>
        order.push(`_loadMap:${mapId}:skip=${Boolean(opts?.skipPrewarm)}`)
      ),
      _prewarmShaders: vi.fn(() => order.push('_prewarmShaders')),
    };

    CSGame.prototype.startMatch.call(mockGame);

    const loadIdx = order.indexOf('_loadMap:fy_aimyard:skip=true');
    expect(loadIdx).toBeGreaterThan(-1);
    expect(order.indexOf('bots.clear')).toBeLessThan(loadIdx);
    expect(order.indexOf('aimRange.clear')).toBeLessThan(loadIdx);
    expect(order.indexOf('effects.clear')).toBeLessThan(loadIdx);
    expect(order.indexOf('grenades.clear')).toBeLessThan(loadIdx);
    expect(order.indexOf('droppedWeapons.clear')).toBeLessThan(loadIdx);
    expect(order.indexOf('aimRange.start')).toBeGreaterThan(loadIdx);
    expect(order.indexOf('_prewarmShaders')).toBeGreaterThan(order.indexOf('viewmodel.update'));
    expect(mockGame._prewarmShaders).toHaveBeenCalledTimes(1);
  });
});
