import * as THREE from 'three';
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { CSAudioEngine } from '@/cs/audio/CSAudioEngine.js';
import { GAME_MODE, HITBOX_ZONE, ROUND_PHASE, TEAM } from '@/cs/constants.js';
import { CSGame } from '@/cs/CSGame.js';
import { PlayerController } from '@/cs/player/PlayerController.js';
import {
  ARMS_RACE_LADDER,
  calculateShotDamage,
  getBuyableWeaponsForTeam,
  WEAPON_SLOT,
  WEAPONS,
} from '@/cs/weapons/WeaponCatalog.js';
import { CSWeaponSystem } from '@/cs/weapons/WeaponSystem.js';

describe('WeaponCatalog & Tactical Ballistics', () => {
  it('Korsak-47 scores a 1-tap kill headshot through helmet at medium range', () => {
    const res = calculateShotDamage({
      weapon: WEAPONS.ak47,
      zone: HITBOX_ZONE.HEAD,
      distance: 15,
      targetArmor: 100,
      targetHelmet: true,
    });
    expect(res.isHeadshot).toBe(true);
    expect(res.dinkedHelmet).toBe(true);
    expect(res.hpDamage).toBeGreaterThanOrEqual(100);
    expect(res.armorDamage).toBeGreaterThan(0);
  });

  it('Sentinel-4 dinks helmet for ~90 dmg (survives 1 headshot at full HP)', () => {
    const res = calculateShotDamage({
      weapon: WEAPONS.m4a4,
      zone: HITBOX_ZONE.HEAD,
      distance: 15,
      targetArmor: 100,
      targetHelmet: true,
    });
    expect(res.dinkedHelmet).toBe(true);
    expect(res.hpDamage).toBeGreaterThan(80);
    expect(res.hpDamage).toBeLessThan(100);
  });

  it('Apex .338 eliminates armored targets with a single chest shot', () => {
    const res = calculateShotDamage({
      weapon: WEAPONS.awp,
      zone: HITBOX_ZONE.CHEST,
      distance: 40,
      targetArmor: 100,
      targetHelmet: true,
    });
    expect(res.hpDamage).toBeGreaterThanOrEqual(100);
  });

  it('wallbang multiplier reduces shot damage cleanly', () => {
    const direct = calculateShotDamage({
      weapon: WEAPONS.ak47,
      zone: HITBOX_ZONE.CHEST,
      distance: 15,
      targetArmor: 0,
    });
    const wallbang = calculateShotDamage({
      weapon: WEAPONS.ak47,
      zone: HITBOX_ZONE.CHEST,
      distance: 15,
      targetArmor: 0,
      wallbangMultiplier: 0.4,
    });
    expect(wallbang.hpDamage).toBeLessThan(direct.hpDamage);
  });

  it('enforces CT vs T team weapon availability', () => {
    const ctIds = getBuyableWeaponsForTeam(TEAM.CT).map((w) => w.id);
    const tIds = getBuyableWeaponsForTeam(TEAM.T).map((w) => w.id);
    expect(ctIds).toContain('m4a4');
    expect(ctIds).not.toContain('ak47');
    expect(tIds).toContain('ak47');
    expect(tIds).not.toContain('m4a4');
    expect(ctIds).toContain('awp');
    expect(tIds).toContain('awp');
  });

  it('Arms Race ladder ends on knife and every weapon exists', () => {
    expect(ARMS_RACE_LADDER[ARMS_RACE_LADDER.length - 1]).toBe('knife');
    for (const id of ARMS_RACE_LADDER) {
      expect(WEAPONS[id]).toBeDefined();
    }
  });
});

describe('CSWeaponSystem', () => {
  let ws;

  beforeEach(() => {
    ws = new CSWeaponSystem();
    ws.resetForTeam(TEAM.T, true);
    ws.equipTimer = 0;
  });

  it('starts T with Viper-18, Talon Blade, and C4 when bomb carrier', () => {
    expect(ws.slots[WEAPON_SLOT.SECONDARY].id).toBe('glock');
    expect(ws.slots[WEAPON_SLOT.MELEE].id).toBe('knife');
    expect(ws.slots[WEAPON_SLOT.BOMB].id).toBe('c4');
  });

  it('spikes spread dramatically while moving vs standing still (counter-strafing)', () => {
    ws.giveWeapon('ak47', true);
    ws.equipTimer = 0;
    const stillSpread = ws.getCurrentSpread(0, false, false);
    const crouchSpread = ws.getCurrentSpread(0, true, false);
    const runSpread = ws.getCurrentSpread(0.95, false, false);
    const airSpread = ws.getCurrentSpread(0.5, false, true);

    expect(crouchSpread).toBeLessThan(stillSpread);
    expect(runSpread).toBeGreaterThan(stillSpread * 5);
    expect(airSpread).toBeGreaterThan(runSpread);
  });

  it('accumulates spray pattern recoil and recovers over time', () => {
    ws.giveWeapon('ak47', true);
    ws.equipTimer = 0;
    const shot1 = ws.tryFire(1000, 0, false, false);
    expect(shot1.type).toBe('bullet');
    expect(shot1.ammoLeft).toBe(29);

    ws.tryFire(1150, 0, false, false);
    expect(ws.recoilPitch).toBeGreaterThan(0);

    const prevPitch = ws.recoilPitch;
    ws.update(0.5, 0, false, false);
    expect(ws.recoilPitch).toBeLessThan(prevPitch);
  });

  it('supports Apex .338 2-stage zoom scope and unscopes after firing', () => {
    ws.giveWeapon('awp', true);
    ws.equipTimer = 0;
    expect(ws.zoomLevel).toBe(0);

    ws.secondaryAction(1000);
    expect(ws.zoomLevel).toBe(1);
    expect(ws.getZoomFov(80)).toBe(36);

    ws.secondaryAction(1100);
    expect(ws.zoomLevel).toBe(2);
    expect(ws.getZoomFov(80)).toBe(12);

    const shot = ws.tryFire(2000, 0, false, false);
    expect(shot.wasScoped).toBe(true);
    expect(ws.zoomLevel).toBe(0);
  });

  it('reloads depleted magazine cleanly from reserve ammo', () => {
    ws.giveWeapon('deagle', true);
    ws.equipTimer = 0;
    ws.tryFire(1000, 0, false, false);
    expect(ws.getActiveWeapon().ammo).toBe(6);

    expect(ws.startReload()).toBe(true);
    ws.update(2.5, 0, false, false);
    expect(ws.isReloading).toBe(false);
    expect(ws.getActiveWeapon().ammo).toBe(7);
    expect(ws.getActiveWeapon().reserve).toBe(34);
  });

  it('enforces grenade carry limit (max 4, max 2 flashes, max 1 smoke)', () => {
    ws.giveWeapon('smoke', false);
    ws.giveWeapon('smoke', false); // ignored
    ws.giveWeapon('flashbang', false);
    ws.giveWeapon('flashbang', false);
    ws.giveWeapon('flashbang', false); // ignored
    ws.giveWeapon('hegrenade', false);
    ws.giveWeapon('molotov', false); // ignored (already 4)
    expect(ws.slots[WEAPON_SLOT.GRENADE].length).toBe(4);
  });

  it('blocks reloading while aiming down sight (ADS) and allows reload only after unscoping', () => {
    for (const sniperId of ['awp', 'ssg08']) {
      ws.giveWeapon(sniperId, true);
      ws.equipTimer = 0;
      ws.lastFireTime = -Infinity;

      // Fire one shot and complete bolt cycle so mag is not full
      const shot = ws.tryFire(1000, 0, false, false);
      expect(shot.type).toBe('bullet');
      ws.setTrigger(false);
      ws.update(WEAPONS[sniperId].boltDuration + 0.1, 0, false, false);
      expect(ws.isCyclingBolt).toBe(false);

      // Zoom stage 1: reload must be blocked and zoom must remain active
      ws.secondaryAction(2500);
      expect(ws.zoomLevel).toBe(1);
      expect(ws.startReload()).toBe(false);
      expect(ws.isReloading).toBe(false);
      expect(ws.zoomLevel).toBe(1);

      // Zoom stage 2: reload must still be blocked and zoom must remain active
      ws.secondaryAction(2600);
      expect(ws.zoomLevel).toBe(2);
      expect(ws.startReload()).toBe(false);
      expect(ws.isReloading).toBe(false);
      expect(ws.zoomLevel).toBe(2);

      // Unscope back to 0: reload now succeeds
      ws.secondaryAction(2700);
      expect(ws.zoomLevel).toBe(0);
      expect(ws.startReload()).toBe(true);
      expect(ws.isReloading).toBe(true);

      // Scoping is blocked while reloading
      expect(ws.secondaryAction(2800)).toBeNull();
      expect(ws.zoomLevel).toBe(0);

      // Reload progress advances and finishes cleanly
      ws.update(WEAPONS[sniperId].reloadTime * 0.5, 0, false, false);
      expect(ws.reloadProgress).toBeGreaterThan(0.45);
      expect(ws.reloadProgress).toBeLessThan(0.55);

      ws.update(WEAPONS[sniperId].reloadTime, 0, false, false);
      expect(ws.isReloading).toBe(false);
      expect(ws.reloadProgress).toBe(0);
      expect(ws.getActiveWeapon().ammo).toBe(WEAPONS[sniperId].clipSize);
    }
  });

  it('cycles bolt action on Apex .338 & Ranger .308 and pump action on Breacher 12G with mid-cycle shell ejection', () => {
    const manualWeapons = [
      { id: 'awp', flag: 'isBoltAction', duration: 1.05, shellKind: 'sniper', scoped: true },
      { id: 'ssg08', flag: 'isBoltAction', duration: 0.92, shellKind: 'sniper', scoped: true },
      { id: 'nova', flag: 'isPumpAction', duration: 0.62, shellKind: 'shotgun', scoped: false },
    ];

    for (const cfg of manualWeapons) {
      const def = WEAPONS[cfg.id];
      expect(def[cfg.flag]).toBe(true);
      expect(def.boltDuration).toBeCloseTo(cfg.duration, 5);

      ws.giveWeapon(cfg.id, true);
      ws.equipTimer = 0;
      ws.lastFireTime = -Infinity;

      if (cfg.scoped) {
        ws.secondaryAction(100);
        expect(ws.zoomLevel).toBe(1);
      }

      const shot = ws.tryFire(1000, 0, false, false);
      expect(shot.type).toBe('bullet');
      expect(shot.ejectOnFire).toBe(false);
      expect(shot.shellKind).toBe(cfg.shellKind);
      expect(ws.zoomLevel).toBe(0);
      expect(ws.isCyclingBolt).toBe(true);
      expect(ws.boltDuration).toBeCloseTo(cfg.duration, 5);
      expect(ws.boltShellEjected).toBe(false);
      expect(ws.boltProgress).toBe(0);

      ws.setTrigger(false);

      // Firing, scoping, and reloading are all blocked during bolt/pump cycle
      const onBoltEject = vi.fn();
      ws.update(cfg.duration * 0.25, 0, false, false, null, onBoltEject);
      expect(ws.isCyclingBolt).toBe(true);
      expect(ws.boltShellEjected).toBe(false);
      expect(onBoltEject).not.toHaveBeenCalled();
      expect(ws.tryFire(5000, 0, false, false)).toBeNull();
      expect(ws.startReload()).toBe(false);
      if (cfg.scoped) {
        expect(ws.secondaryAction(5000)).toBeNull();
      }

      // Crossing ~42% progress ejects the spent casing exactly once
      ws.update(cfg.duration * 0.22, 0, false, false, null, onBoltEject);
      expect(ws.boltProgress).toBeGreaterThanOrEqual(0.42);
      expect(ws.boltShellEjected).toBe(true);
      expect(onBoltEject).toHaveBeenCalledTimes(1);
      expect(onBoltEject).toHaveBeenCalledWith(def);

      // Further updates before completion do not re-eject
      ws.update(cfg.duration * 0.25, 0, false, false, null, onBoltEject);
      expect(onBoltEject).toHaveBeenCalledTimes(1);
      expect(ws.isCyclingBolt).toBe(true);

      // Finishing the cycle unlocks firing, scoping, and reloading
      ws.update(cfg.duration * 0.35, 0, false, false, null, onBoltEject);
      expect(ws.isCyclingBolt).toBe(false);
      expect(ws.boltProgress).toBe(0);
      expect(onBoltEject).toHaveBeenCalledTimes(1);

      if (cfg.scoped) {
        const zoomRes = ws.secondaryAction(6000);
        expect(zoomRes?.type).toBe('scope');
        expect(ws.zoomLevel).toBe(1);
      }

      const nextShot = ws.tryFire(1000 + def.fireRate + 100, 0, false, false);
      expect(nextShot?.type).toBe('bullet');
    }
  });

  it('produces dead-center symmetric first shots with zero upward bias on Apex .338 (scoped & unscoped) and all firearms', () => {
    const firearmIds = Object.values(WEAPONS)
      .filter((w) => w.clipSize > 0 && !w.grenadeType && w.id !== 'c4')
      .map((w) => w.id);

    for (const id of firearmIds) {
      const def = WEAPONS[id];
      const samples = 250;
      let sumPitch = 0;
      let sumYaw = 0;
      let totalRays = 0;

      for (let i = 0; i < samples; i++) {
        ws.giveWeapon(id, true);
        ws.equipTimer = 0;
        ws.lastFireTime = 0;
        if (def.hasScope) {
          ws.zoomLevel = 1;
        }
        const shot = ws.tryFire(5000 + i * 2000, 0, false, false);
        expect(shot.type).toBe('bullet');
        expect(shot.ejectOnFire).toBe(!(def.isBoltAction || def.isPumpAction));
        for (const r of shot.rays) {
          sumPitch += r.pitchOffset;
          sumYaw += r.yawOffset;
          totalRays++;
        }
      }

      const maxAllowedMean = Math.max(0.004, (def.baseSpread + (def.pelletSpread || 0)) * 0.35);
      expect(Math.abs(sumPitch / totalRays)).toBeLessThan(maxAllowedMean);
      expect(Math.abs(sumYaw / totalRays)).toBeLessThan(maxAllowedMean);
    }

    // Verify unscoped Apex .338 & Ranger .308 hipfire spread is symmetric around reticle center (zero upward bias)
    for (const sniperId of ['awp', 'ssg08']) {
      const def = WEAPONS[sniperId];
      let sumPitch = 0;
      let sumYaw = 0;
      let maxRadius = 0;
      const samples = 400;
      for (let i = 0; i < samples; i++) {
        ws.giveWeapon(sniperId, true);
        ws.equipTimer = 0;
        ws.lastFireTime = 0;
        ws.zoomLevel = 0;
        const shot = ws.tryFire(5000 + i * 2000, 0, false, false);
        const r = shot.rays[0];
        sumPitch += r.pitchOffset;
        sumYaw += r.yawOffset;
        maxRadius = Math.max(maxRadius, Math.hypot(r.pitchOffset, r.yawOffset));
      }
      expect(Math.abs(sumPitch / samples)).toBeLessThan(0.008);
      expect(Math.abs(sumYaw / samples)).toBeLessThan(0.008);
      expect(maxRadius).toBeLessThanOrEqual(def.unscopedSpread + 1e-6);
    }
  });

  it('computes CSGame shot rays BEFORE applying addCameraPunch so Apex .338 and rifles hit dead-center on reticle', () => {
    const camera = new THREE.PerspectiveCamera(80, 16 / 9, 0.1, 200);
    const playerCtrl = new PlayerController(camera);
    playerCtrl.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 });

    const callOrder = [];
    const capturedDirs = [];
    const origAddPunch = playerCtrl.addCameraPunch.bind(playerCtrl);
    playerCtrl.addCameraPunch = vi.fn((p, y) => {
      callOrder.push('addCameraPunch');
      origAddPunch(p, y);
    });

    const viewmodel = { triggerShotEffects: vi.fn(), ejectShell: vi.fn() };
    const audio = {
      playWeaponFire: vi.fn(),
      playDryFire: vi.fn(),
      playReloadSound: vi.fn(),
      playBoltCycle: vi.fn(),
    };

    const mockGame = {
      selectedMode: GAME_MODE.AIM_RANGE,
      match: { phase: ROUND_PHASE.LIVE },
      weapons: ws,
      playerCtrl,
      viewmodel,
      audio,
      player: { id: 'player', team: TEAM.CT, alive: true },
      bots: { alertNearbyBots: vi.fn() },
      lastMoveSpeedRatio: 0,
      _pendingAutoReloadWeaponId: null,
      _firePlayerRay: vi.fn((eye, dir) => {
        callOrder.push('firePlayerRay');
        capturedDirs.push(dir.clone());
      }),
      isWeaponFiringLocked: CSGame.prototype.isWeaponFiringLocked,
      _attemptPrimaryFire: CSGame.prototype._attemptPrimaryFire,
      _handlePlayerShot: CSGame.prototype._handlePlayerShot,
    };

    // 1. Apex .338 scoped straight-ahead shot must aim along (0, 0, -1), NOT +0.072 rad upward!
    ws.giveWeapon('awp', true);
    ws.equipTimer = 0;
    ws.secondaryAction(100);
    expect(ws.zoomLevel).toBe(1);

    mockGame._attemptPrimaryFire(2000);
    expect(callOrder).toEqual(['firePlayerRay', 'addCameraPunch']);
    expect(capturedDirs).toHaveLength(1);
    expect(Math.abs(capturedDirs[0].y)).toBeLessThan(0.001);
    expect(Math.abs(capturedDirs[0].x)).toBeLessThan(0.001);
    expect(capturedDirs[0].z).toBeLessThan(-0.999);
    // Camera punch is applied AFTER the ray fired
    expect(playerCtrl.punchPitch).toBeGreaterThan(0.06);
    // Bolt-action Apex .338 must NOT eject a shell on trigger pull
    expect(viewmodel.triggerShotEffects).toHaveBeenCalledWith(false, {
      ejectShell: false,
      shellKind: 'sniper',
    });

    // 2. Korsak-47 first shot also fires dead-center before punch and ejects a rifle casing immediately
    callOrder.length = 0;
    capturedDirs.length = 0;
    playerCtrl.punchPitch = 0;
    playerCtrl.punchYaw = 0;
    ws.giveWeapon('ak47', true);
    ws.equipTimer = 0;
    ws.setTrigger(false);

    mockGame._attemptPrimaryFire(4000);
    expect(callOrder).toEqual(['firePlayerRay', 'addCameraPunch']);
    expect(Math.abs(capturedDirs[0].y)).toBeLessThan(0.006);
    expect(viewmodel.triggerShotEffects).toHaveBeenLastCalledWith(false, {
      ejectShell: true,
      shellKind: 'rifle',
    });

    // 3. Firing last Apex .338 round defers auto-reload until bolt finishes cycling (never while scoped)
    ws.giveWeapon('awp', true, 1, 30);
    ws.equipTimer = 0;
    ws.lastFireTime = -Infinity;
    ws.secondaryAction(4500);
    expect(ws.zoomLevel).toBe(1);

    mockGame._attemptPrimaryFire(6000);
    expect(ws.getActiveWeapon().ammo).toBe(0);
    expect(ws.zoomLevel).toBe(0);
    expect(ws.isCyclingBolt).toBe(true);
    expect(ws.isReloading).toBe(false);
    expect(mockGame._pendingAutoReloadWeaponId).toBe('awp');

    const onBoltEject = vi.fn((def) => {
      viewmodel.ejectShell(def.isPumpAction ? 'shotgun' : 'sniper');
      audio.playBoltCycle(Boolean(def.isPumpAction));
    });
    ws.update(0.5, 0, false, false, null, onBoltEject);
    expect(viewmodel.ejectShell).toHaveBeenCalledWith('sniper');
    expect(audio.playBoltCycle).toHaveBeenCalledWith(false);
    expect(ws.isReloading).toBe(false);

    ws.update(0.7, 0, false, false, null, onBoltEject);
    expect(ws.isCyclingBolt).toBe(false);
  });

  it('supports Viper-18 3-round burst, Breacher 12G 8-pellet blast, recoil recovery, and clean reload across all firearms', () => {
    // Viper-18 3-round burst
    ws.resetForTeam(TEAM.T, false);
    ws.equipTimer = 0;
    const toggle = ws.secondaryAction(500);
    expect(toggle).toEqual({ type: 'burst_toggle', burstMode: true });

    const burstShots = [];
    const first = ws.tryFire(1000, 0, false, false);
    expect(first.type).toBe('bullet');
    burstShots.push(first);
    for (let i = 0; i < 6; i++) {
      ws.update(0.04, 0, false, false, (s) => burstShots.push(s));
    }
    expect(burstShots).toHaveLength(3);
    expect(ws.getActiveWeapon().ammo).toBe(17);

    // Breacher 12G 8-pellet spread
    ws.giveWeapon('nova', true);
    ws.equipTimer = 0;
    ws.setTrigger(false);
    const novaShot = ws.tryFire(3000, 0, false, false);
    expect(novaShot.type).toBe('bullet');
    expect(novaShot.rays).toHaveLength(8);
    expect(novaShot.ejectOnFire).toBe(false);

    // Every firearm fires, recovers recoil, and reloads cleanly
    const firearms = Object.values(WEAPONS).filter(
      (w) => w.clipSize > 0 && !w.grenadeType && w.id !== 'c4'
    );
    let clock = 5000;
    for (const def of firearms) {
      ws.giveWeapon(def.id, true);
      ws.equipTimer = 0;
      ws.burstMode = false;
      ws.setTrigger(false);

      const s1 = ws.tryFire(clock, 0, false, false);
      expect(s1.type).toBe('bullet');
      expect(ws.getActiveWeapon().ammo).toBe(def.clipSize - 1);
      ws.setTrigger(false);

      if (def.isBoltAction || def.isPumpAction) {
        ws.update(def.boltDuration + 0.05, 0, false, false);
      } else {
        ws.update(1.2, 0, false, false);
      }
      expect(ws.recoilPitch).toBeLessThan(0.01);
      expect(ws.spreadBloom).toBeLessThan(0.01);

      expect(ws.startReload()).toBe(true);
      ws.update(def.reloadTime + 0.05, 0, false, false);
      expect(ws.isReloading).toBe(false);
      expect(ws.getActiveWeapon().ammo).toBe(def.clipSize);
      clock += 3000;
    }

    // CSAudioEngine bolt & tailored reload hooks exist and handle headless safely
    const audio = new CSAudioEngine();
    expect(() => audio.playBoltCycle(false)).not.toThrow();
    expect(() => audio.playBoltCycle(true)).not.toThrow();
    expect(() => audio.playReloadSound('ak47')).not.toThrow();
    expect(() => audio.playReloadSound('awp')).not.toThrow();
    expect(() => audio.playReloadSound('nova')).not.toThrow();
    expect(() => audio.playReloadSound('p90')).not.toThrow();
    expect(() => audio.playReloadSound('deagle')).not.toThrow();
  });
});
