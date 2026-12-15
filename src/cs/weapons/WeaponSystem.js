/**
 * Tactical WeaponSystem - Full weapon loadout, spray pattern progression,
 * counter-strafe inaccuracy, reload state, scope zoom, burst fire, inspect & drop/pickup.
 */

import { TEAM } from '../constants.js';

import { WEAPON_CATEGORY, WEAPON_SLOT, WEAPONS } from './WeaponCatalog.js';

export class CSWeaponSystem {
  constructor() {
    this.slots = {
      [WEAPON_SLOT.PRIMARY]: null,
      [WEAPON_SLOT.SECONDARY]: null,
      [WEAPON_SLOT.MELEE]: this._createWeaponInstance('knife'),
      [WEAPON_SLOT.GRENADE]: [], // Array of grenade instances (up to 4)
      [WEAPON_SLOT.BOMB]: null,
    };
    this.activeSlot = WEAPON_SLOT.SECONDARY;
    this.activeGrenadeIndex = 0;
    this.previousSlot = WEAPON_SLOT.MELEE;

    // Firing & recoil state
    this.lastFireTime = -Infinity;
    this.shotsFiredInSpray = 0;
    this.recoilPitch = 0; // radians upward kick
    this.recoilYaw = 0; // radians horizontal offset
    this.visualKick = 0;
    this.spreadBloom = 0;

    // Reloading
    this.isReloading = false;
    this.reloadTimer = 0;
    this.reloadDuration = 0;

    // Bolt-action / pump-action cycling
    this.isCyclingBolt = false;
    this.boltTimer = 0;
    this.boltDuration = 0;
    this.boltShellEjected = false;

    // Equip animation
    this.equipTimer = 0;
    this.equipDuration = 0.35;

    // Scope & secondary fire
    this.zoomLevel = 0; // 0, 1, 2
    this.burstMode = false; // for Viper-18
    this.burstRemaining = 0;
    this.burstDelay = 0;

    // Inspect (F key)
    this.inspectTimer = 0;
    this.inspectDuration = 1.65;

    // Talon Blade melee choreography & backstab stance
    this.knifeAttackType = null; // 'slash_left' | 'slash_right' | 'stab'
    this.knifeSwingTimer = 0;
    this.knifeSwingDuration = 0;
    this.knifeSlashCombo = 0;
    this.knifeBackstabReady = false;

    // Sustained fire barrel heat (0..1) for subtle barrel heat glow & cooling smoke
    this.barrelHeat = 0;

    // Grenade pin-pull choreography
    this.grenadePinTimer = 0;
    this.grenadePinDuration = 0.28;

    // Trigger state for semi-auto
    this.triggerHeld = false;
    this.semiAutoLock = false;
  }

  /**
   * True when an equipped pistol has run dry (locks 3D slide open exposing chrome chamber).
   */
  isEmptySlideLock() {
    const active = this.getActiveWeapon();
    return Boolean(
      active &&
      active.def?.category === WEAPON_CATEGORY.PISTOL &&
      active.def.clipSize > 0 &&
      active.ammo === 0 &&
      !this.isReloading
    );
  }

  get knifeSwingProgress() {
    if (this.knifeSwingDuration <= 0 || this.knifeSwingTimer <= 0) {
      return 0;
    }
    return Math.max(0, Math.min(1, 1 - this.knifeSwingTimer / this.knifeSwingDuration));
  }

  get reloadProgress() {
    if (!this.isReloading || this.reloadDuration <= 0) {
      return 0;
    }
    return Math.max(0, Math.min(1, 1 - this.reloadTimer / this.reloadDuration));
  }

  get boltProgress() {
    if (!this.isCyclingBolt || this.boltDuration <= 0) {
      return 0;
    }
    return Math.max(0, Math.min(1, 1 - this.boltTimer / this.boltDuration));
  }

  _createWeaponInstance(weaponId) {
    const def = WEAPONS[weaponId];
    if (!def) {
      throw new Error(`Unknown weapon: ${weaponId}`);
    }
    return {
      id: def.id,
      def,
      ammo: def.clipSize,
      reserve: def.reserveAmmo,
    };
  }

  /**
   * Reset player loadout to default pistol-round kit for their team
   * @param {string} team
   * @param {boolean} hasBomb
   */
  resetForTeam(team, hasBomb = false) {
    this.slots[WEAPON_SLOT.PRIMARY] = null;
    this.slots[WEAPON_SLOT.SECONDARY] = this._createWeaponInstance(
      team === TEAM.CT ? 'usps' : 'glock'
    );
    this.slots[WEAPON_SLOT.MELEE] = this._createWeaponInstance('knife');
    this.slots[WEAPON_SLOT.GRENADE] = [];
    this.slots[WEAPON_SLOT.BOMB] = hasBomb ? this._createWeaponInstance('c4') : null;

    this.activeSlot = WEAPON_SLOT.SECONDARY;
    this.previousSlot = WEAPON_SLOT.MELEE;
    this.activeGrenadeIndex = 0;
    this._resetTransientState();
  }

  /**
   * Keep surviving weapons across rounds, refilling magazines and updating C4 ownership
   */
  prepareNewRound(team, hasBomb = false) {
    if (!this.slots[WEAPON_SLOT.SECONDARY]) {
      this.slots[WEAPON_SLOT.SECONDARY] = this._createWeaponInstance(
        team === TEAM.CT ? 'usps' : 'glock'
      );
    }
    // Top up ammo in surviving weapons
    for (const slot of [WEAPON_SLOT.PRIMARY, WEAPON_SLOT.SECONDARY]) {
      const inst = this.slots[slot];
      if (inst) {
        inst.ammo = inst.def.clipSize;
        inst.reserve = inst.def.reserveAmmo;
      }
    }
    this.slots[WEAPON_SLOT.BOMB] = hasBomb ? this._createWeaponInstance('c4') : null;
    this.activeSlot = this.slots[WEAPON_SLOT.PRIMARY] ? WEAPON_SLOT.PRIMARY : WEAPON_SLOT.SECONDARY;
    this._resetTransientState();
  }

  _clearActiveWeaponTransientState(equipDur = 0.34) {
    this.isReloading = false;
    this.reloadTimer = 0;
    this.reloadDuration = 0;
    this.isCyclingBolt = false;
    this.boltTimer = 0;
    this.boltDuration = 0;
    this.boltShellEjected = false;
    this.zoomLevel = 0;
    this.shotsFiredInSpray = 0;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.spreadBloom = 0;
    this.inspectTimer = 0;
    this.burstRemaining = 0;
    this.burstDelay = 0;
    this.semiAutoLock = false;
    this.equipDuration = equipDur;
    this.equipTimer = equipDur;
  }

  _resetTransientState() {
    this._clearActiveWeaponTransientState(0.25);
    this.visualKick = 0;
    this.lastFireTime = -Infinity;
  }

  /**
   * Give a weapon (bought or picked up). Returns displaced weapon instance if any.
   * @param {string} weaponId
   * @param {boolean} autoEquip
   * @param {number|null} customAmmo
   * @param {number|null} customReserve
   */
  giveWeapon(weaponId, autoEquip = true, customAmmo = null, customReserve = null) {
    const def = WEAPONS[weaponId];
    if (!def) {
      return null;
    }

    if (def.slot === WEAPON_SLOT.GRENADE) {
      const nades = this.slots[WEAPON_SLOT.GRENADE];
      // Max 4 total grenades, max 2 flashes, max 1 of any other grenade
      const sameCount = nades.filter((n) => n.id === weaponId).length;
      const maxSame = weaponId === 'flashbang' ? 2 : 1;
      if (nades.length >= 4 || sameCount >= maxSame) {
        return null;
      }
      nades.push(this._createWeaponInstance(weaponId));
      return null;
    }

    const inst = this._createWeaponInstance(weaponId);
    if (customAmmo !== null) {
      inst.ammo = customAmmo;
    }
    if (customReserve !== null) {
      inst.reserve = customReserve;
    }

    const displaced = this.slots[def.slot];
    this.slots[def.slot] = inst;

    if (autoEquip) {
      if (this.activeSlot === def.slot) {
        this._clearActiveWeaponTransientState(0.34);
      } else {
        this.equipSlot(def.slot);
      }
    } else if (this.activeSlot === def.slot) {
      this._clearActiveWeaponTransientState(0.25);
    }
    return displaced;
  }

  hasGrenadeRoom(weaponId) {
    const nades = this.slots[WEAPON_SLOT.GRENADE];
    const sameCount = nades.filter((n) => n.id === weaponId).length;
    const maxSame = weaponId === 'flashbang' ? 2 : 1;
    return nades.length < 4 && sameCount < maxSame;
  }

  getActiveWeapon() {
    if (this.activeSlot === WEAPON_SLOT.GRENADE) {
      const nades = this.slots[WEAPON_SLOT.GRENADE];
      if (nades.length === 0) {
        return this.slots[WEAPON_SLOT.MELEE];
      }
      const idx = Math.min(this.activeGrenadeIndex, nades.length - 1);
      return nades[idx];
    }
    return this.slots[this.activeSlot] || this.slots[WEAPON_SLOT.MELEE];
  }

  equipSlot(slot) {
    if (slot === WEAPON_SLOT.GRENADE) {
      const nades = this.slots[WEAPON_SLOT.GRENADE];
      if (nades.length === 0) {
        return false;
      }
      if (this.activeSlot === WEAPON_SLOT.GRENADE) {
        this.activeGrenadeIndex = (this.activeGrenadeIndex + 1) % nades.length;
      } else {
        this.previousSlot = this.activeSlot;
        this.activeSlot = WEAPON_SLOT.GRENADE;
        this.activeGrenadeIndex = 0;
      }
    } else {
      if (!this.slots[slot]) {
        return false;
      }
      if (this.activeSlot === slot) {
        return false;
      }
      this.previousSlot = this.activeSlot;
      this.activeSlot = slot;
    }

    this._clearActiveWeaponTransientState(0.34);
    return true;
  }

  /**
   * Quick-switch (Q key) between active and previous weapon
   */
  quickSwitch() {
    if (this.previousSlot && this.previousSlot !== this.activeSlot) {
      if (this.equipSlot(this.previousSlot)) {
        return true;
      }
    }
    // Fallback cycle: primary -> secondary -> knife
    if (this.activeSlot !== WEAPON_SLOT.PRIMARY && this.slots[WEAPON_SLOT.PRIMARY]) {
      return this.equipSlot(WEAPON_SLOT.PRIMARY);
    }
    if (this.activeSlot !== WEAPON_SLOT.SECONDARY && this.slots[WEAPON_SLOT.SECONDARY]) {
      return this.equipSlot(WEAPON_SLOT.SECONDARY);
    }
    return this.equipSlot(WEAPON_SLOT.MELEE);
  }

  /**
   * Drop currently equipped primary/secondary/c4 weapon
   */
  dropActiveWeapon() {
    if (this.activeSlot === WEAPON_SLOT.MELEE || this.activeSlot === WEAPON_SLOT.GRENADE) {
      return null;
    }
    const dropped = this.slots[this.activeSlot];
    if (!dropped) {
      return null;
    }
    this.slots[this.activeSlot] = null;
    // Equip best fallback
    if (this.slots[WEAPON_SLOT.PRIMARY]) {
      this.equipSlot(WEAPON_SLOT.PRIMARY);
    } else if (this.slots[WEAPON_SLOT.SECONDARY]) {
      this.equipSlot(WEAPON_SLOT.SECONDARY);
    } else {
      this.equipSlot(WEAPON_SLOT.MELEE);
    }
    return dropped;
  }

  /**
   * Consume currently equipped grenade after throwing
   */
  consumeActiveGrenade() {
    const nades = this.slots[WEAPON_SLOT.GRENADE];
    if (this.activeSlot !== WEAPON_SLOT.GRENADE || nades.length === 0) {
      return null;
    }
    const idx = Math.min(this.activeGrenadeIndex, nades.length - 1);
    const [removed] = nades.splice(idx, 1);
    if (nades.length === 0) {
      if (this.slots[WEAPON_SLOT.PRIMARY]) {
        this.equipSlot(WEAPON_SLOT.PRIMARY);
      } else if (this.slots[WEAPON_SLOT.SECONDARY]) {
        this.equipSlot(WEAPON_SLOT.SECONDARY);
      } else {
        this.equipSlot(WEAPON_SLOT.MELEE);
      }
    } else {
      this.activeGrenadeIndex = idx % nades.length;
      this.equipTimer = 0.25;
    }
    return removed;
  }

  startInspect() {
    if (this.isReloading || this.isCyclingBolt || this.zoomLevel > 0) {
      return;
    }
    this.inspectTimer = this.inspectDuration;
  }

  startReload() {
    const active = this.getActiveWeapon();
    if (!active || !active.def.clipSize || this.isReloading || this.isCyclingBolt) {
      return false;
    }
    // Block reloading while aiming down sight (ADS) — player must unscope first
    if (this.zoomLevel > 0) {
      return false;
    }
    if (active.ammo >= active.def.clipSize || active.reserve <= 0) {
      return false;
    }
    this.isReloading = true;
    this.reloadDuration = active.def.reloadTime;
    this.reloadTimer = this.reloadDuration;
    this.inspectTimer = 0;
    this.burstRemaining = 0;
    this.burstDelay = 0;
    return true;
  }

  /**
   * Secondary fire (Right click): Scope for Apex .338/Ranger .308, Burst toggle for Viper-18, Heavy stab for Talon Blade
   */
  secondaryAction(nowMs) {
    const active = this.getActiveWeapon();
    if (!active) {
      return null;
    }
    const def = active.def;

    if (def.hasScope) {
      if (this.isReloading || this.isCyclingBolt) {
        return null;
      }
      this.zoomLevel = (this.zoomLevel + 1) % 3;
      return { type: 'scope', zoomLevel: this.zoomLevel };
    }

    if (def.hasBurstMode) {
      this.burstMode = !this.burstMode;
      return { type: 'burst_toggle', burstMode: this.burstMode };
    }

    if (def.slot === WEAPON_SLOT.MELEE) {
      if (nowMs - this.lastFireTime < def.altFireRate) {
        return null;
      }
      this.lastFireTime = nowMs;
      this.visualKick = 1.0;
      this.inspectTimer = 0;
      this.knifeAttackType = 'stab';
      this.knifeSwingDuration = 0.44;
      this.knifeSwingTimer = this.knifeSwingDuration;
      return { type: 'knife_alt', weapon: def };
    }

    return null;
  }

  getZoomFov(baseFov) {
    const active = this.getActiveWeapon();
    if (!active || !active.def.hasScope || this.zoomLevel === 0) {
      return baseFov;
    }
    return active.def.zoomFovs[this.zoomLevel - 1] || baseFov;
  }

  /**
   * Compute current angular spread (radians) factoring in movement speed, crouch, airborne, and scope
   */
  getCurrentSpread(moveSpeedRatio, isCrouching, isAirborne) {
    const active = this.getActiveWeapon();
    if (!active) {
      return 0;
    }
    const def = active.def;
    let spread =
      def.hasScope && this.zoomLevel === 0 ? def.unscopedSpread || 0.06 : def.baseSpread || 0.005;

    if (isCrouching && !isAirborne) {
      spread *= def.crouchMult ?? 0.65;
    }

    // Counter-strafing mechanic: speed above ~25% max speed rapidly spikes inaccuracy!
    const excessSpeed = Math.max(0, moveSpeedRatio - 0.22);
    spread += excessSpeed * (def.moveSpread ?? 0.05);

    if (isAirborne) {
      spread += def.id === 'ssg08' ? 0.008 : 0.095;
    }

    spread += this.spreadBloom;
    return Math.min(0.24, spread);
  }

  /**
   * Attempt to fire primary weapon. Returns shot descriptor(s) or null if cannot fire.
   */
  tryFire(nowMs, moveSpeedRatio, isCrouching, isAirborne) {
    if (this.isReloading || this.isCyclingBolt || this.equipTimer > 0) {
      return null;
    }
    const active = this.getActiveWeapon();
    if (!active) {
      return null;
    }
    const def = active.def;

    if (def.slot === WEAPON_SLOT.BOMB || def.slot === WEAPON_SLOT.GRENADE) {
      return { type: def.slot === WEAPON_SLOT.BOMB ? 'bomb_action' : 'throw_grenade', weapon: def };
    }

    if (def.slot === WEAPON_SLOT.MELEE) {
      if (nowMs - this.lastFireTime < def.fireRate) {
        return null;
      }
      this.lastFireTime = nowMs;
      this.visualKick = 0.85;
      this.inspectTimer = 0;
      this.knifeAttackType = this.knifeSlashCombo % 2 === 0 ? 'slash_left' : 'slash_right';
      this.knifeSlashCombo++;
      this.knifeSwingDuration = 0.29;
      this.knifeSwingTimer = this.knifeSwingDuration;
      return { type: 'knife_primary', weapon: def, slashSide: this.knifeAttackType };
    }

    if (this.burstRemaining > 0) {
      return null;
    }

    if (!def.automatic && this.semiAutoLock) {
      return null;
    }

    const minInterval =
      def.hasBurstMode && this.burstMode ? Math.max(def.fireRate, 320) : def.fireRate;
    if (nowMs - this.lastFireTime < minInterval) {
      return null;
    }

    if (active.ammo <= 0) {
      this.lastFireTime = nowMs;
      this.semiAutoLock = true;
      return { type: 'dry_fire', weapon: def };
    }

    this.lastFireTime = nowMs;
    if (!def.automatic) {
      this.semiAutoLock = true;
    }
    this.inspectTimer = 0;

    // Trigger burst queue if Viper-18 in burst mode
    if (def.hasBurstMode && this.burstMode && this.burstRemaining === 0) {
      this.burstRemaining = Math.min(2, active.ammo - 1);
      this.burstDelay = 0.065;
    }

    return this._executeBulletShot(active, moveSpeedRatio, isCrouching, isAirborne);
  }

  _executeBulletShot(active, moveSpeedRatio, isCrouching, isAirborne) {
    const def = active.def;
    active.ammo = Math.max(0, active.ammo - 1);

    const spread = this.getCurrentSpread(moveSpeedRatio, isCrouching, isAirborne);
    const pattern = def.sprayPattern || [[0, 0]];
    const step = pattern[Math.min(this.shotsFiredInSpray, pattern.length - 1)];

    // Convert spray degrees to radians and accumulate recoil
    const pitchStep = (step[0] * Math.PI) / 180;
    const yawStep = (step[1] * Math.PI) / 180;

    const rays = [];
    const pellets = def.pellets || 1;
    const pelletJitter = def.pelletSpread || 0;
    const totalSpread = spread + pelletJitter;

    if (pellets === 1) {
      const randAngle = Math.random() * Math.PI * 2;
      const randRadius = Math.sqrt(Math.random()) * totalSpread;
      rays.push({
        pitchOffset: this.recoilPitch + Math.sin(randAngle) * randRadius,
        yawOffset: this.recoilYaw + Math.cos(randAngle) * randRadius,
      });
    } else {
      // Multi-pellet shotgun: 1 center-weighted pellet + evenly stratified symmetric ring
      const phase = Math.random() * Math.PI * 2;
      const centerAngle = Math.random() * Math.PI * 2;
      const centerRadius = Math.sqrt(Math.random()) * (spread + pelletJitter * 0.35);
      rays.push({
        pitchOffset: this.recoilPitch + Math.sin(centerAngle) * centerRadius,
        yawOffset: this.recoilYaw + Math.cos(centerAngle) * centerRadius,
      });
      const outerCount = pellets - 1;
      const sectorSpan = (Math.PI * 2) / outerCount;
      for (let i = 0; i < outerCount; i++) {
        const angle = phase + i * sectorSpan + (Math.random() - 0.5) * sectorSpan * 0.65;
        const radius = (0.35 + Math.sqrt(Math.random()) * 0.65) * totalSpread;
        rays.push({
          pitchOffset: this.recoilPitch + Math.sin(angle) * radius,
          yawOffset: this.recoilYaw + Math.cos(angle) * radius,
        });
      }
    }

    this.shotsFiredInSpray++;
    this.recoilPitch = Math.min(0.24, this.recoilPitch + pitchStep * 0.72);
    this.recoilYaw = Math.max(-0.14, Math.min(0.14, this.recoilYaw + yawStep * 0.52));
    this.visualKick = Math.min(1.3, this.visualKick + (def.recoilKick || 0.02) * 16);
    this.spreadBloom = Math.min(0.08, this.spreadBloom + (def.recoilKick || 0.02) * 0.48);
    if (
      def.automatic ||
      def.category === WEAPON_CATEGORY.RIFLE ||
      def.category === WEAPON_CATEGORY.SMG
    ) {
      this.barrelHeat = Math.min(1, this.barrelHeat + (def.automatic ? 0.095 : 0.065));
    }

    const isManualCycle = Boolean(def.isBoltAction || def.isPumpAction);
    const wasScoped = Boolean(def.hasScope && this.zoomLevel > 0);
    // Bolt-action snipers automatically exit zoom and require cocking before firing/scoping again
    if (def.hasScope && this.zoomLevel > 0) {
      this.zoomLevel = 0;
    }
    if (isManualCycle) {
      this.isCyclingBolt = true;
      this.boltDuration = def.boltDuration || (def.isPumpAction ? 0.62 : 1.0);
      this.boltTimer = this.boltDuration;
      this.boltShellEjected = false;
    }

    const shellKind =
      def.isPumpAction || def.soundProfile === 'shotgun'
        ? 'shotgun'
        : def.isBoltAction || def.hasScope
          ? 'sniper'
          : def.category === WEAPON_CATEGORY.PISTOL
            ? 'pistol'
            : 'rifle';

    return {
      type: 'bullet',
      weapon: def,
      rays,
      wasScoped,
      ejectOnFire: !isManualCycle,
      shellKind,
      cameraPunchPitch: (def.recoilKick || 0.02) * 0.85,
      cameraPunchYaw: yawStep * 0.25,
      ammoLeft: active.ammo,
    };
  }

  /**
   * Per-frame weapon simulation (recoil recovery, reload completion, bolt/pump cycling, burst queue, equip/inspect timers)
   */
  update(dt, moveSpeedRatio, isCrouching, isAirborne, onBurstShot = null, onBoltEject = null) {
    if (this.equipTimer > 0) {
      this.equipTimer = Math.max(0, this.equipTimer - dt);
    }

    if (this.inspectTimer > 0) {
      this.inspectTimer = Math.max(0, this.inspectTimer - dt);
    }

    if (this.knifeSwingTimer > 0) {
      this.knifeSwingTimer = Math.max(0, this.knifeSwingTimer - dt);
      if (this.knifeSwingTimer <= 0) {
        this.knifeAttackType = null;
        this.knifeSwingDuration = 0;
      }
    }

    if (this.grenadePinTimer > 0) {
      this.grenadePinTimer = Math.max(0, this.grenadePinTimer - dt);
    }

    if (this.barrelHeat > 0) {
      this.barrelHeat = Math.max(0, this.barrelHeat - dt * 0.24);
    }

    // Handle bolt-action sniper cocking & pump-action shotgun cycling + mid-cycle shell ejection
    if (this.isCyclingBolt) {
      this.boltTimer = Math.max(0, this.boltTimer - dt);
      const activeWeapon = this.getActiveWeapon();
      if (!this.boltShellEjected && this.boltProgress >= 0.42) {
        this.boltShellEjected = true;
        if (activeWeapon && onBoltEject) {
          onBoltEject(activeWeapon.def);
        }
      }
      if (this.boltTimer <= 0) {
        this.isCyclingBolt = false;
        this.boltTimer = 0;
        this.boltDuration = 0;
        this.boltShellEjected = false;
        this.recoilPitch = 0;
        this.recoilYaw = 0;
        this.spreadBloom = 0;
        this.shotsFiredInSpray = 0;
      }
    }

    // Handle reload progress
    if (this.isReloading) {
      this.reloadTimer = Math.max(0, this.reloadTimer - dt);
      if (this.reloadTimer <= 0) {
        const active = this.getActiveWeapon();
        if (active && active.def.clipSize) {
          const needed = active.def.clipSize - active.ammo;
          const taken = Math.min(needed, active.reserve);
          active.ammo += taken;
          active.reserve -= taken;
        }
        this.isReloading = false;
        this.reloadTimer = 0;
        this.reloadDuration = 0;
      }
    }

    // Handle burst follow-up shots
    if (this.burstRemaining > 0) {
      this.burstDelay -= dt;
      if (this.burstDelay <= 0) {
        this.burstRemaining--;
        this.burstDelay = 0.065;
        const active = this.getActiveWeapon();
        if (active && active.def.hasBurstMode && active.ammo > 0 && onBurstShot) {
          const shot = this._executeBulletShot(active, moveSpeedRatio, isCrouching, isAirborne);
          onBurstShot(shot);
        } else {
          this.burstRemaining = 0;
        }
      }
    }

    // Smooth recoil & bloom decay
    const active = this.getActiveWeapon();
    const recRate = active?.def?.recoilRecovery ?? 5.5;
    const decay = Math.exp(-recRate * dt);
    this.recoilPitch *= decay;
    this.recoilYaw *= decay;
    this.spreadBloom *= Math.exp(-recRate * 1.15 * dt);
    this.visualKick *= Math.exp(-14 * dt);

    if (this.recoilPitch < 0.001 && this.spreadBloom < 0.002 && !this.triggerHeld) {
      this.shotsFiredInSpray = 0;
    }
  }

  setTrigger(held) {
    this.triggerHeld = held;
    if (!held) {
      this.semiAutoLock = false;
    }
  }
}
