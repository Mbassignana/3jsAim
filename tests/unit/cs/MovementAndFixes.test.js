import * as THREE from 'three';
import { describe, it, expect } from 'vitest';

import {
  BOT_DIFFICULTY,
  DEFAULT_CS_SETTINGS,
  GAME_MODE,
  HITBOX_ZONE,
  PHYSICS,
  ROUND_PHASE,
  TEAM,
} from '@/cs/constants.js';
import { TextureFactory } from '@/cs/engine/TextureFactory.js';
import { MapBuilder } from '@/cs/maps/MapBuilder.js';
import { MAPS } from '@/cs/maps/mapsData.js';
import { AimRangeManager } from '@/cs/modes/AimRangeManager.js';
import { MatchManager } from '@/cs/modes/MatchManager.js';
import { PlayerController } from '@/cs/player/PlayerController.js';
import { getWeaponSvg, WEAPON_SVGS } from '@/cs/ui/WeaponIcons.js';
import { WEAPONS } from '@/cs/weapons/WeaponCatalog.js';

function createFlatOpenMapBuilder() {
  return {
    currentMap: { bounds: { minX: -200, maxX: 200, minZ: -200, maxZ: 200 } },
    colliders: [],
    resolveHorizontalCollision: () => {},
    getFloorHeightAt: () => 0,
  };
}

function overlapsAnyGroundCollider(x, z, radius, colliders) {
  for (const c of colliders) {
    if (c.maxY <= 0.25 || c.minY >= 2.1) {
      continue;
    }
    const closestX = Math.max(c.minX, Math.min(x, c.maxX));
    const closestZ = Math.max(c.minZ, Math.min(z, c.maxZ));
    const dx = x - closestX;
    const dz = z - closestZ;
    if (dx * dx + dz * dz < radius * radius) {
      return c;
    }
  }
  return null;
}

describe('MatchManager Freeze Grace Protection', () => {
  it('blocks skipFreeze() during first 1.5s grace window and allows skipping after 1.5s', () => {
    const match = new MatchManager();
    match.startMatch({ mode: GAME_MODE.COMPETITIVE, mrFormat: 6 });

    expect(match.phase).toBe(ROUND_PHASE.FREEZE);
    const initialTimer = match.phaseTimer;

    // Immediately at t=0: blocked
    expect(match.skipFreeze()).toBe(false);
    expect(match.phase).toBe(ROUND_PHASE.FREEZE);
    expect(match.phaseTimer).toBe(initialTimer);

    // Step to 1.4s: still blocked
    for (let i = 0; i < 14; i++) {
      expect(match.update(0.1)).toBeNull();
    }
    expect(match.freezeElapsed).toBeCloseTo(1.4, 2);
    expect(match.skipFreeze()).toBe(false);
    expect(match.phase).toBe(ROUND_PHASE.FREEZE);

    // Cross 1.5s grace window -> skipFreeze succeeds and transitions to LIVE
    match.update(0.15);
    expect(match.freezeElapsed).toBeGreaterThanOrEqual(1.5);
    expect(match.skipFreeze()).toBe(true);
    expect(match.phaseTimer).toBeLessThanOrEqual(0.05);

    const evt = match.update(0.06);
    expect(evt).toBe('round_live');
    expect(match.phase).toBe(ROUND_PHASE.LIVE);

    // Calling skipFreeze outside FREEZE always returns false
    expect(match.skipFreeze()).toBe(false);
  });

  it('resets freezeElapsed on subsequent rounds so new rounds also enforce the 1.5s grace window', () => {
    const match = new MatchManager();
    match.startMatch({ mode: GAME_MODE.COMPETITIVE, mrFormat: 6 });

    match.update(2.0);
    expect(match.skipFreeze()).toBe(true);
    expect(match.update(0.1)).toBe('round_live');

    match.endCompetitiveRound(TEAM.CT, 'elimination', []);
    expect(match.update(5.0)).toBe('new_round');
    expect(match.phase).toBe(ROUND_PHASE.FREEZE);
    expect(match.freezeElapsed).toBe(0);
    expect(match.skipFreeze()).toBe(false);

    match.update(1.6);
    expect(match.skipFreeze()).toBe(true);
  });
});

describe('AimRangeManager Obstacle-Aware Dummies & Chickens', () => {
  it('keeps all dummies and chickens strictly clear of fy_aimyard colliders across 15s of strafing and respawns', () => {
    const scene = new THREE.Scene();
    const textures = new TextureFactory();
    const mapBuilder = new MapBuilder(scene, textures);
    mapBuilder.build(MAPS.fy_aimyard, false);

    const range = new AimRangeManager(scene);
    range.start(mapBuilder);

    expect(range.dummies.length).toBe(5);
    expect(range.chickens.length).toBe(3);

    // Initial spawn positions must be obstacle-free
    for (const d of range.dummies) {
      const hit = overlapsAnyGroundCollider(
        d.model.group.position.x,
        d.model.group.position.z,
        0.55,
        mapBuilder.colliders
      );
      expect(hit).toBeNull();
    }
    for (const c of range.chickens) {
      const hit = overlapsAnyGroundCollider(
        c.group.position.x,
        c.group.position.z,
        0.36,
        mapBuilder.colliders
      );
      expect(hit).toBeNull();
    }

    const initialDummyX = range.dummies.map((d) => d.model.group.position.x);
    let anyDummyMoved = false;

    // Simulate 15 seconds (300 steps at 50ms) with periodic dummy & chicken respawns
    const dt = 0.05;
    for (let step = 0; step < 300; step++) {
      range.update(dt, mapBuilder);

      for (let i = 0; i < range.dummies.length; i++) {
        const d = range.dummies[i];
        const pos = d.model.group.position;
        if (Math.abs(pos.x - initialDummyX[i]) > 0.4) {
          anyDummyMoved = true;
        }
        const hit = overlapsAnyGroundCollider(pos.x, pos.z, 0.55, mapBuilder.colliders);
        expect(hit).toBeNull();
      }

      for (const c of range.chickens) {
        const pos = c.group.position;
        const hit = overlapsAnyGroundCollider(pos.x, pos.z, 0.36, mapBuilder.colliders);
        expect(hit).toBeNull();
      }

      // Trigger kill-respawns every 15 steps to stress-test respawn placement
      if (step > 0 && step % 15 === 0) {
        const dummy = range.dummies[step % range.dummies.length];
        const headHitbox =
          dummy.model.hitboxMeshes.find((m) => m.userData.hitboxZone === HITBOX_ZONE.HEAD) ||
          dummy.model.hitboxMeshes[0];
        const res = range.handleHit(headHitbox, { hpDamage: 120 });
        expect(res?.killed).toBe(true);
        expect(
          overlapsAnyGroundCollider(
            dummy.model.group.position.x,
            dummy.model.group.position.z,
            0.55,
            mapBuilder.colliders
          )
        ).toBeNull();

        const chicken = range.chickens[step % range.chickens.length];
        const chRes = range.handleHit(chicken.meshes[0], { hpDamage: 50 });
        expect(chRes?.kind).toBe('chicken');
        expect(
          overlapsAnyGroundCollider(
            chicken.group.position.x,
            chicken.group.position.z,
            0.36,
            mapBuilder.colliders
          )
        ).toBeNull();
      }
    }

    expect(anyDummyMoved).toBe(true);
    range.clear();
  });

  it('reverses dummy strafe direction cleanly before hitting an adjacent crate collider', () => {
    const scene = new THREE.Scene();
    const syntheticMap = {
      currentMap: { bounds: { minX: -28, maxX: 28, minZ: -28, maxZ: 28 } },
      colliders: [{ minX: 1.0, maxX: 3.0, minY: 0, maxY: 2.0, minZ: -6.0, maxZ: -4.0 }],
      resolveHorizontalCollision: () => {},
    };
    const range = new AimRangeManager(scene);
    range.start(syntheticMap);

    // Place dummy 0 right next to the crate moving toward +X
    const d = range.dummies[0];
    d.baseX = 0;
    d.baseZ = -5;
    d.x = 0.2;
    d.strafeDir = 1;
    d.model.group.position.set(0.2, 0, -5);

    for (let i = 0; i < 40; i++) {
      range.update(0.05, syntheticMap);
      expect(overlapsAnyGroundCollider(d.x, d.baseZ, 0.55, syntheticMap.colliders)).toBeNull();
    }
    expect(d.x).toBeLessThan(1.0 - 0.55);
    range.clear();
  });
});

describe('Original Tactical Arsenal & Map Rebranding', () => {
  it('sets Talon Blade moveSpeedRatio to 1.12 and rebrands all 16 weapons + Satchel C4 + Sandstorm', () => {
    expect(WEAPONS.knife.moveSpeedRatio).toBe(1.12);
    expect(WEAPONS.knife.moveSpeedRatio).toBeGreaterThan(WEAPONS.usps.moveSpeedRatio);
    expect(WEAPONS.usps.moveSpeedRatio).toBeGreaterThan(WEAPONS.ak47.moveSpeedRatio);

    const expectedNames = {
      knife: ['Talon Blade', 'TALON'],
      usps: ['Spectre-9S', 'SPEC-9S'],
      glock: ['Viper-18', 'VIPER-18'],
      p250: ['Kestrel .40', 'KESTREL'],
      deagle: ['Monarch .50', 'MONARCH'],
      mp9: ['Wasp-9', 'WASP-9'],
      mac10: ['Rattler-10', 'RATTLER'],
      p90: ['PDW-50', 'PDW-50'],
      nova: ['Breacher 12G', 'BREACHER'],
      famas: ['Valkyrie-B', 'VALKYRIE'],
      galil: ['Nomad-556', 'NOMAD'],
      ak47: ['Korsak-47', 'KORSAK'],
      m4a4: ['Sentinel-4', 'SENTINEL'],
      m4a1s: ['Phantom-4S', 'PHANTOM'],
      ssg08: ['Ranger .308', 'RANGER'],
      awp: ['Apex .338', 'APEX .338'],
      c4: ['Satchel C4', 'C4'],
    };

    for (const [id, [name, shortName]] of Object.entries(expectedNames)) {
      expect(WEAPONS[id]).toBeDefined();
      expect(WEAPONS[id].name).toBe(name);
      expect(WEAPONS[id].shortName).toBe(shortName);
    }

    const forbiddenOldNames = [
      'AK-47',
      'M4A4',
      'M4A1-S',
      'AWP',
      'Desert Eagle',
      'Karambit',
      'USP-S',
      'Glock-18',
      'FAMAS',
      'Galil',
      'MP9',
      'MAC-10',
      'P90',
      'Nova',
      'SSG 08',
      'P250',
      'Kevlar',
      'Global Elite',
    ];

    for (const weapon of Object.values(WEAPONS)) {
      const displayBlob = `${weapon.name} | ${weapon.shortName} | ${weapon.description || ''}`;
      for (const oldName of forbiddenOldNames) {
        expect(displayBlob).not.toContain(oldName);
      }
    }

    expect(BOT_DIFFICULTY.elite.name).toBe('Elite');
    for (const tier of Object.values(BOT_DIFFICULTY)) {
      for (const oldName of forbiddenOldNames) {
        expect(tier.name).not.toContain(oldName);
      }
    }

    expect(getWeaponSvg('toString')).toBe(WEAPON_SVGS.ak47);
    expect(getWeaponSvg('constructor')).toBe(WEAPON_SVGS.ak47);
    expect(getWeaponSvg('__proto__')).toBe(WEAPON_SVGS.ak47);

    expect(MAPS.de_dustline.displayName).toBe('Sandstorm');
    expect(DEFAULT_CS_SETTINGS.graphicsQuality).toBe('ultra');
  });
});

describe('PlayerController Talon Blade Speed & Skill-Based Bunny Hopping', () => {
  it('runs faster with Talon Blade (~280 u/s) than pistols (~240 u/s) and rifles (~215 u/s)', () => {
    const map = createFlatOpenMapBuilder();

    const measureTopSpeed = (speedRatio) => {
      const ctrl = new PlayerController(new THREE.PerspectiveCamera());
      ctrl.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 });
      ctrl.keys.forward = true;
      for (let i = 0; i < 60; i++) {
        ctrl.update(1 / 60, map, speedRatio);
      }
      return ctrl.getSpeedUnits();
    };

    const knifeSpeed = measureTopSpeed(WEAPONS.knife.moveSpeedRatio);
    const pistolSpeed = measureTopSpeed(WEAPONS.usps.moveSpeedRatio);
    const rifleSpeed = measureTopSpeed(WEAPONS.ak47.moveSpeedRatio);

    expect(knifeSpeed).toBeGreaterThanOrEqual(278);
    expect(knifeSpeed).toBeLessThanOrEqual(282);
    expect(pistolSpeed).toBeGreaterThanOrEqual(238);
    expect(pistolSpeed).toBeLessThanOrEqual(242);
    expect(rifleSpeed).toBeGreaterThanOrEqual(213);
    expect(rifleSpeed).toBeLessThanOrEqual(217);
    expect(knifeSpeed).toBeGreaterThan(pistolSpeed + 30);
    expect(pistolSpeed).toBeGreaterThan(rifleSpeed + 20);
  });

  it('does NOT auto-bhop when Space is held continuously, and slows down on mistimed landings', () => {
    const map = createFlatOpenMapBuilder();
    const ctrl = new PlayerController(new THREE.PerspectiveCamera());
    ctrl.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 });

    // Accelerate to Talon Blade top speed, then jump while continuously holding Space
    ctrl.keys.forward = true;
    for (let i = 0; i < 45; i++) {
      ctrl.update(1 / 60, map, WEAPONS.knife.moveSpeedRatio);
    }

    ctrl.keys.jump = true;
    ctrl.bufferJump();
    ctrl.update(1 / 60, map, WEAPONS.knife.moveSpeedRatio);
    expect(ctrl.isGrounded).toBe(false);

    // Boost velocity artificially to simulate mid-air strafe gain while Space remains held (no fresh tap)
    ctrl.velocity.z = -9.6;
    let landed = false;
    for (let i = 0; i < 70; i++) {
      ctrl.update(1 / 60, map, WEAPONS.knife.moveSpeedRatio);
      if (ctrl.isGrounded) {
        landed = true;
        break;
      }
    }
    expect(landed).toBe(true);

    // Subsequent grounded ticks with Space still held must NOT auto-jump and must apply friction
    const speedAtLanding = ctrl.getHorizontalSpeed();
    ctrl.keys.forward = false;
    ctrl.update(1 / 60, map, WEAPONS.knife.moveSpeedRatio);
    expect(ctrl.isGrounded).toBe(true);
    expect(ctrl.hopChain).toBe(0);
    expect(ctrl.getHorizontalSpeed()).toBeLessThan(speedAtLanding - 0.5);
  });

  it('skips ground friction on a timed landing jump buffer and preserves momentum + increments hopChain', () => {
    const map = createFlatOpenMapBuilder();
    const ctrl = new PlayerController(new THREE.PerspectiveCamera());
    ctrl.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 });

    // Simulate descending right before touching down at elevated b-hop speed (~325 u/s)
    ctrl.position.set(0, 0.08, 0);
    ctrl.velocity.set(0, -3.5, -9.6);
    ctrl.isGrounded = false;
    ctrl.bufferJump(); // Fresh Space tap inside 95ms landing window!

    ctrl.update(1 / 60, map, WEAPONS.knife.moveSpeedRatio);
    ctrl.update(1 / 60, map, WEAPONS.knife.moveSpeedRatio);

    expect(ctrl.isGrounded).toBe(false);
    expect(ctrl.velocity.y).toBeGreaterThan(5.0);
    expect(ctrl.hopChain).toBe(1);
    expect(ctrl.getHorizontalSpeed()).toBeGreaterThanOrEqual(9.55);
  });

  it('increases speed via mid-air strafe + mouse yaw turn, NOT by holding W straight, and respects max speed cap', () => {
    const map = createFlatOpenMapBuilder();
    const dt = 1 / 60;

    // 1. Holding W straight in mid-air must NOT gain speed above base knife speed
    const straightCtrl = new PlayerController(new THREE.PerspectiveCamera());
    straightCtrl.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 });
    straightCtrl.velocity.set(0, PHYSICS.JUMP_VELOCITY, -PHYSICS.BASE_MAX_SPEED * 1.12);
    straightCtrl.isGrounded = false;
    straightCtrl.keys.forward = true;
    const baseSpeed = straightCtrl.getHorizontalSpeed();

    for (let i = 0; i < 38; i++) {
      straightCtrl.update(dt, map, WEAPONS.knife.moveSpeedRatio);
    }
    expect(straightCtrl.getHorizontalSpeed()).toBeCloseTo(baseSpeed, 3);

    // 2. Smooth right air-strafe (D + turning mouse RIGHT) genuinely adds tangential speed!
    const strafeCtrl = new PlayerController(new THREE.PerspectiveCamera());
    strafeCtrl.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 });
    strafeCtrl.velocity.set(0, PHYSICS.JUMP_VELOCITY, -PHYSICS.BASE_MAX_SPEED * 1.12);
    strafeCtrl.isGrounded = false;
    strafeCtrl.keys.right = true;

    for (let i = 0; i < 38; i++) {
      strafeCtrl.yaw -= 1.8 * dt; // smooth mouse right turn
      strafeCtrl.update(dt, map, WEAPONS.knife.moveSpeedRatio);
    }
    expect(strafeCtrl.getHorizontalSpeed()).toBeGreaterThan(baseSpeed + 1.0);
    expect(strafeCtrl.getSpeedUnits()).toBeGreaterThan(310);

    // 3. Chaining timed hops with alternating A/D air-strafes reaches and respects the ~360 u/s soft cap
    const chainCtrl = new PlayerController(new THREE.PerspectiveCamera());
    chainCtrl.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 });
    chainCtrl.keys.forward = true;
    for (let i = 0; i < 45; i++) {
      chainCtrl.update(dt, map, WEAPONS.knife.moveSpeedRatio);
    }
    chainCtrl.keys.forward = false;
    chainCtrl.bufferJump();
    chainCtrl.update(dt, map, WEAPONS.knife.moveSpeedRatio);

    const maxAllowedSpeed = PHYSICS.BASE_MAX_SPEED * PHYSICS.BHOP_MAX_SPEED_MULT;
    let peakUnits = 0;
    let dir = 1;
    for (let step = 0; step < 260; step++) {
      // Predict imminent landing and tap Space inside 95ms grace window
      if (!chainCtrl.isGrounded && chainCtrl.velocity.y < 0 && chainCtrl.position.y < 0.28) {
        chainCtrl.bufferJump();
        dir *= -1;
      }
      chainCtrl.keys.right = dir === 1;
      chainCtrl.keys.left = dir === -1;
      chainCtrl.yaw -= dir * 1.7 * dt;
      chainCtrl.update(dt, map, WEAPONS.knife.moveSpeedRatio);

      const hSpeed = chainCtrl.getHorizontalSpeed();
      expect(hSpeed).toBeLessThanOrEqual(maxAllowedSpeed + 0.001);
      peakUnits = Math.max(peakUnits, chainCtrl.getSpeedUnits());
    }

    expect(chainCtrl.hopChain).toBeGreaterThanOrEqual(3);
    expect(peakUnits).toBeGreaterThanOrEqual(345);
    expect(peakUnits).toBeLessThanOrEqual(361);
  });
});
