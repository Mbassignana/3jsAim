/**
 * BotAI & BotManager - Tactical 5v5 Squad AI
 * Supports economy buys, obstacle-sliding steering, multi-stage stuck recovery,
 * aggressive C4 carrier planting & escort, dropped C4 retrieval, CT site spread
 * & post-plant defusal rotations, smoke/flash/sound awareness, and humanized
 * burst-fire gunplay with gradual target acquisition.
 */

import * as THREE from 'three';

import { BOT_DIFFICULTY, BOT_NAMES, ECONOMY, PHYSICS, TEAM } from '../constants.js';
import { WEAPON_SLOT, WEAPONS } from '../weapons/WeaponCatalog.js';

import { BOMB_STATE } from './BombSystem.js';
import { SoldierModel } from './SoldierModel.js';

const STEER_CANDIDATE_ANGLES = [
  0, 0.38, -0.38, 0.78, -0.78, 1.18, -1.18, 1.62, -1.62, 2.12, -2.12, 2.55, -2.55,
];

const CT_DEFEND_ROLES = ['A', 'B', 'MID', 'A', 'B'];
const WORLD_UP = new THREE.Vector3(0, 1, 0);

export class BotAgent {
  constructor({ id, name, team, difficultyId = 'regular', scene }) {
    this.id = id;
    this.name = name;
    this.team = team;
    this.difficulty = BOT_DIFFICULTY[difficultyId] || BOT_DIFFICULTY.regular;

    // Combat stats
    this.hp = 100;
    this.armor = 0;
    this.hasHelmet = false;
    this.hasDefuseKit = false;
    this.money = ECONOMY.START_MONEY;
    this.alive = true;

    // Match scoreboard stats
    this.kills = 0;
    this.deaths = 0;
    this.assists = 0;
    this.damageDealt = 0;
    this.headshots = 0;
    this.mvps = 0;
    this.armsRaceTier = 0;
    this.armsRaceKillsOnTier = 0;

    // Weapon state
    this.weaponId = team === TEAM.CT ? 'usps' : 'glock';
    this.ammo = WEAPONS[this.weaponId].clipSize;
    this.reloadTimer = 0;
    this.fireCooldown = 0;
    this.burstShotsRemaining = 0;
    this.burstPauseTimer = 0;
    this.grenades = []; // ['smoke', 'flashbang']
    this.grenadeCooldown = 4.0;

    // Physics & transform
    this.position = new THREE.Vector3(0, 0, 0);
    this.spawnPos = new THREE.Vector3(0, 0, 0);
    this.yaw = 0;
    this.targetYaw = 0;
    this.isCrouching = false;
    this.speed = 0;

    // AI brain & tactical role state
    this.path = [];
    this.pathIndex = 0;
    this.repathTimer = 0;
    this.targetSite = 'A';
    this.defendRole = 'A'; // 'A' | 'B' | 'MID' (for CTs)
    this.escortCarrier = true; // T teammates push & escort toward carrier's site
    this.spotSeed = 0;
    this.assignedGoal = null;
    this.lastBombState = null;

    // Steering & stuck recovery state
    this.avoidSide = Math.random() > 0.5 ? 1 : -1;
    this.avoidTimer = 0;
    this.detourTarget = null;
    this.detourTimer = 0;
    this.blockedWaypoints = new Map(); // waypointId -> remaining penalty seconds
    this.lastPos = new THREE.Vector3();
    this.progressCheckPos = new THREE.Vector3();
    this.bestWpDist = Infinity;
    this.lastGoalPos = null;
    this.stuckTimer = 0;
    this.stuckCount = 0;

    // Combat awareness, pursuit memory & humanized aim state
    this.radioOrder = null; // { type, pos, timer }
    this.spottedEnemyId = null;
    this.spottedTimer = 0;
    this.reactionTimer = 0;
    this.sightlineDuration = 0;
    this.recentDamageTimer = 0;
    this.lastSeenPos = null;
    this.huntTargetPos = null;
    this.huntTargetId = null;
    this.huntTimer = 0;
    this.idleHoldTimer = 0;
    this._onAlertSquad = null;
    this.strafeDir = Math.random() > 0.5 ? 1 : -1;
    this.strafeTimer = 0.8;
    this.blindTimer = 0;
    this.investigatePos = null;
    this.investigateTimer = 0;
    this.footstepDist = 0;
    this.respawnTimer = 0;

    // 3D articulated soldier mesh
    this.model = new SoldierModel(id, team, false);
    this.model.setWeapon(this.weaponId);
    if (scene) {
      scene.add(this.model.group);
    }
  }

  setDifficulty(difficultyId) {
    this.difficulty = BOT_DIFFICULTY[difficultyId] || BOT_DIFFICULTY.regular;
  }

  getEyePosition() {
    return new THREE.Vector3(
      this.position.x,
      this.position.y + (this.isCrouching ? 1.15 : 1.56),
      this.position.z
    );
  }

  /**
   * Current angular aim spread incorporating gradual ~0.85s sightline lock-in,
   * moderate movement penalty, and crouch stability.
   */
  getEffectiveSpread() {
    const lockIn = Math.min(1, Math.max(0, this.sightlineDuration) / 0.85);
    const acquisitionMult = 1.4 - 0.4 * lockIn;
    const movingMult =
      this.speed > 1.2 ? 1.0 + (1.0 - (this.difficulty.moveAccuracy ?? 0.56)) * 0.45 : 1.0;
    const crouchMult = this.isCrouching ? 0.85 : 1.0;
    return this.difficulty.aimSpread * acquisitionMult * movingMult * crouchMult;
  }

  spawnAt(spawn, keepGear = false) {
    this.alive = true;
    this.hp = 100;
    if (!keepGear) {
      this.armor = 0;
      this.hasHelmet = false;
      this.hasDefuseKit = false;
      this.weaponId = this.team === TEAM.CT ? 'usps' : 'glock';
      this.grenades = [];
    }
    this.ammo = WEAPONS[this.weaponId]?.clipSize || 12;
    this.reloadTimer = 0;
    this.fireCooldown = 0.35;
    this.burstShotsRemaining = 0;
    this.burstPauseTimer = 0;
    this.blindTimer = 0;
    this.spottedEnemyId = null;
    this.reactionTimer = 0;
    this.sightlineDuration = 0;
    this.recentDamageTimer = 0;
    this.lastSeenPos = null;
    this.huntTargetPos = null;
    this.huntTargetId = null;
    this.huntTimer = 0;
    this.idleHoldTimer = 0;
    this.path = [];
    this.pathIndex = 0;
    this.repathTimer = 0;
    this.assignedGoal = null;
    this.lastGoalPos = null;
    this.bestWpDist = Infinity;
    this.lastBombState = null;
    this.detourTarget = null;
    this.detourTimer = 0;
    this.avoidTimer = 0;
    this.stuckTimer = 0;
    this.stuckCount = 0;
    this.blockedWaypoints.clear();
    this.radioOrder = null;
    this.investigatePos = null;
    this.investigateTimer = 0;
    this.isCrouching = false;
    this.speed = 0;

    this.position.set(spawn.x, spawn.y || 0, spawn.z);
    this.spawnPos.copy(this.position);
    this.lastPos.copy(this.position);
    this.progressCheckPos.copy(this.position);
    this.yaw = spawn.yaw || 0;
    this.targetYaw = this.yaw;

    this.model.setDead(false);
    this.model.setWeapon(this.weaponId);
    this.model.group.position.copy(this.position);
    this.model.group.rotation.y = this.yaw;
    this.model.group.visible = true;
  }

  /**
   * Smart tactical freeze-time shopping using actual bot economy
   */
  buyEquipment(roundNumber, isDeathmatch = false) {
    if (isDeathmatch) {
      const dmPool =
        this.team === TEAM.CT
          ? ['m4a4', 'm4a1s', 'awp', 'mp9', 'famas']
          : ['ak47', 'ak47', 'awp', 'galil', 'p90'];
      this.weaponId = dmPool[Math.floor(Math.random() * dmPool.length)];
      this.ammo = WEAPONS[this.weaponId].clipSize;
      this.armor = 100;
      this.hasHelmet = true;
      this.model?.setWeapon?.(this.weaponId);
      return;
    }

    // Pistol round (Round 1) -> buy Tactical Vest
    if (roundNumber === 1) {
      if (this.money >= ECONOMY.KEVLAR_PRICE) {
        this.money -= ECONOMY.KEVLAR_PRICE;
        this.armor = 100;
      }
      this.model?.setWeapon?.(this.weaponId);
      return;
    }

    // Already holding a good primary? Just top up armor & utility
    const curDef = WEAPONS[this.weaponId];
    const hasPrimary = curDef && curDef.slot === WEAPON_SLOT.PRIMARY;

    if (this.money >= 3700) {
      // Full buy: Helmet + Rifle (or occasional Apex .338)
      if (this.armor < 100 || !this.hasHelmet) {
        const cost = this.armor >= 100 ? ECONOMY.HELMET_PRICE : ECONOMY.FULL_ARMOR_PRICE;
        if (this.money >= cost) {
          this.money -= cost;
          this.armor = 100;
          this.hasHelmet = true;
        }
      }
      if (!hasPrimary) {
        const wantsAwp = this.money >= 4750 && Math.random() < 0.16;
        const choice = wantsAwp
          ? 'awp'
          : this.team === TEAM.CT
            ? Math.random() < 0.5
              ? 'm4a4'
              : 'm4a1s'
            : 'ak47';
        if (this.money >= WEAPONS[choice].price) {
          this.money -= WEAPONS[choice].price;
          this.weaponId = choice;
        }
      }
    } else if (this.money >= 2200 && !hasPrimary) {
      // Force buy SMG or budget rifle + Tactical Vest
      if (this.armor < 50 && this.money >= ECONOMY.KEVLAR_PRICE + 1250) {
        this.money -= ECONOMY.KEVLAR_PRICE;
        this.armor = 100;
      }
      const budget = this.team === TEAM.CT ? ['famas', 'mp9', 'nova'] : ['galil', 'mac10', 'nova'];
      for (const w of budget) {
        if (this.money >= WEAPONS[w].price) {
          this.money -= WEAPONS[w].price;
          this.weaponId = w;
          break;
        }
      }
    } else if (this.money >= 700 && !hasPrimary && Math.random() < 0.35) {
      // Occasional eco Monarch .50
      this.money -= WEAPONS.deagle.price;
      this.weaponId = 'deagle';
    }

    // CT Defuse Kit
    if (
      this.team === TEAM.CT &&
      !this.hasDefuseKit &&
      this.money >= ECONOMY.DEFUSE_KIT_PRICE + 400
    ) {
      if (Math.random() < 0.55) {
        this.money -= ECONOMY.DEFUSE_KIT_PRICE;
        this.hasDefuseKit = true;
      }
    }

    // Utility grenades (Regular+ bots)
    if (this.difficulty.useUtility && this.grenades.length < 2) {
      if (this.money >= 300 && !this.grenades.includes('smoke') && Math.random() < 0.55) {
        this.money -= 300;
        this.grenades.push('smoke');
      }
      if (this.money >= 200 && !this.grenades.includes('flashbang') && Math.random() < 0.55) {
        this.money -= 200;
        this.grenades.push('flashbang');
      }
    }

    this.ammo = WEAPONS[this.weaponId]?.clipSize || 12;
    this.model?.setWeapon?.(this.weaponId);
  }

  applyDamage(hpDamage, armorDamage) {
    if (!this.alive) {
      return false;
    }
    this.armor = Math.max(0, this.armor - armorDamage);
    this.hp = Math.max(0, this.hp - hpDamage);
    this.recentDamageTimer = 1.6;
    this.model.flashHit();
    if (this.hp <= 0) {
      this.alive = false;
      this.model.setDead(true);
      this.model.setHasBomb(false);
      return true; // killed!
    }
    return false;
  }

  applyFlash(intensity) {
    if (intensity > 0.25) {
      this.blindTimer = Math.max(this.blindTimer, intensity * 3.2);
    }
  }

  /**
   * Instant damage aggro & retaliation: snaps aim toward attacker, enters active
   * 7s pursuit, cuts reaction delay to <= 0.14s, and alerts nearby squadmates.
   */
  onDamagedBy(attackerPos, attackerId = null) {
    if (!this.alive || !attackerPos) {
      return;
    }
    const dx = attackerPos.x - this.position.x;
    const dz = attackerPos.z - this.position.z;
    if (dx * dx + dz * dz > 1e-4) {
      this.targetYaw = Math.atan2(-dx, -dz);
      let diff = this.targetYaw - this.yaw;
      while (diff > Math.PI) {
        diff -= Math.PI * 2;
      }
      while (diff < -Math.PI) {
        diff += Math.PI * 2;
      }
      this.yaw += diff * 0.65;
    }
    const posCopy = { x: attackerPos.x, y: attackerPos.y || 0, z: attackerPos.z };
    this.lastSeenPos = posCopy;
    this.huntTargetPos = { ...posCopy };
    this.huntTargetId = attackerId;
    this.huntTimer = Math.max(this.huntTimer, 7.0);
    this.investigatePos = { ...posCopy };
    this.investigateTimer = Math.max(this.investigateTimer, 7.0);
    this.recentDamageTimer = 2.0;
    this.reactionTimer = Math.min(this.reactionTimer > 0 ? this.reactionTimer : 0.14, 0.14);
    if (attackerId && !this.spottedEnemyId) {
      this.spottedEnemyId = attackerId;
    }
    this.repathTimer = 0;
    this.path = [];
    this.detourTarget = null;
    this._onAlertSquad?.(posCopy, attackerId);
  }

  alertSound(worldPos, maxRadius = 28) {
    if (!this.alive || this.spottedEnemyId || !worldPos) {
      return;
    }
    const distSq = (worldPos.x - this.position.x) ** 2 + (worldPos.z - this.position.z) ** 2;
    if (distSq < maxRadius * maxRadius) {
      const posCopy = { x: worldPos.x, y: worldPos.y || 0, z: worldPos.z };
      this.investigatePos = posCopy;
      this.investigateTimer = Math.max(this.investigateTimer, 5.5);
      // Nearby gunfire or footsteps (< 18m) pull bots directly into active hunt
      if (distSq < 18 * 18) {
        this.huntTargetPos = { ...posCopy };
        this.huntTimer = Math.max(this.huntTimer, 5.0);
        this.repathTimer = 0;
      }
    }
  }
}

export class BotManager {
  constructor(scene) {
    this.scene = scene;
    this.bots = [];
    this.raycaster = new THREE.Raycaster();
    this.roundTacticSite = 'A';
    this.teamIntel = { [TEAM.CT]: null, [TEAM.T]: null };
    this._edgeClearCacheMapRef = null;
    this._edgeClearCache = new Map();
  }

  clear() {
    for (const bot of this.bots) {
      if (this.scene) {
        this.scene.remove(bot.model.group);
      }
      bot.model.dispose();
    }
    this.bots = [];
    this.teamIntel = { [TEAM.CT]: null, [TEAM.T]: null };
  }

  /**
   * Populate bot roster for solo 5v5 or flexible LAN counts (Strict PvP 0 bots, Fill Teams, Custom Bots).
   */
  spawnRoster({
    playerTeam,
    difficultyId = 'regular',
    teamSize = 5,
    ctCount = null,
    tCount = null,
  } = {}) {
    this.clear();
    const resolvedCtCount =
      ctCount !== null && ctCount !== undefined
        ? Math.max(0, Math.floor(Number(ctCount) || 0))
        : Math.max(0, playerTeam === TEAM.CT ? teamSize - 1 : teamSize);
    const resolvedTCount =
      tCount !== null && tCount !== undefined
        ? Math.max(0, Math.floor(Number(tCount) || 0))
        : Math.max(0, playerTeam === TEAM.T ? teamSize - 1 : teamSize);

    for (let i = 0; i < resolvedCtCount; i++) {
      const bot = new BotAgent({
        id: `bot_ct_${i}`,
        name: `Bot_${BOT_NAMES.CT[i % BOT_NAMES.CT.length]}`,
        team: TEAM.CT,
        difficultyId,
        scene: this.scene,
      });
      bot.model?.setIsAlly?.(bot.team === playerTeam);
      bot._onAlertSquad = (pos, attackerId) => this.alertSquadmates(bot, pos, attackerId, 16);
      this.bots.push(bot);
    }
    for (let i = 0; i < resolvedTCount; i++) {
      const bot = new BotAgent({
        id: `bot_t_${i}`,
        name: `Bot_${BOT_NAMES.T[i % BOT_NAMES.T.length]}`,
        team: TEAM.T,
        difficultyId,
        scene: this.scene,
      });
      bot.model?.setIsAlly?.(bot.team === playerTeam);
      bot._onAlertSquad = (pos, attackerId) => this.alertSquadmates(bot, pos, attackerId, 16);
      this.bots.push(bot);
    }
  }

  /**
   * Dynamically adjust active CT / T bot counts in-place (preserving surviving bots' economy & stats)
   * when human players disconnect or drop in during hosted LAN matches (Fill Teams / Custom Bots).
   * @returns {{ added: BotAgent[], removed: BotAgent[] }}
   */
  reconcileRoster({ playerTeam, difficultyId = 'regular', ctCount = 0, tCount = 0 } = {}) {
    const targetByTeam = {
      [TEAM.CT]: Math.max(0, Math.floor(Number(ctCount) || 0)),
      [TEAM.T]: Math.max(0, Math.floor(Number(tCount) || 0)),
    };
    const added = [];
    const removed = [];
    const usedIds = new Set(this.bots.map((b) => b.id));

    for (const team of [TEAM.CT, TEAM.T]) {
      const target = targetByTeam[team];
      const prefix = team === TEAM.CT ? 'bot_ct_' : 'bot_t_';
      const namePool = team === TEAM.CT ? BOT_NAMES.CT : BOT_NAMES.T;
      const teamBots = this.bots.filter((b) => b.team === team);

      // Trim surplus bots (prefer dead bots first, then lowest score)
      while (teamBots.length > target) {
        teamBots.sort((a, b) => {
          if (a.alive !== b.alive) {
            return a.alive ? 1 : -1;
          }
          return a.kills - a.deaths - (b.kills - b.deaths);
        });
        const victim = teamBots.shift();
        const idx = this.bots.indexOf(victim);
        if (idx !== -1) {
          this.bots.splice(idx, 1);
        }
        if (this.scene && victim.model?.group) {
          this.scene.remove(victim.model.group);
        }
        victim.model?.dispose?.();
        usedIds.delete(victim.id);
        removed.push(victim);
      }

      // Add replacement bots cleanly with unique IDs
      let seq = 0;
      while (teamBots.length < target) {
        while (usedIds.has(`${prefix}${seq}`)) {
          seq++;
        }
        const id = `${prefix}${seq}`;
        usedIds.add(id);
        const bot = new BotAgent({
          id,
          name: `Bot_${namePool[seq % namePool.length]}`,
          team,
          difficultyId,
          scene: this.scene,
        });
        bot.model?.setIsAlly?.(bot.team === playerTeam);
        bot._onAlertSquad = (pos, attackerId) => this.alertSquadmates(bot, pos, attackerId, 16);
        this.bots.push(bot);
        teamBots.push(bot);
        added.push(bot);
        seq++;
      }
    }

    return { added, removed };
  }

  /**
   * Promote host-synced remote bot puppets into live simulated BotAgents during mid-match
   * LAN Host Migration so AI simulation continues seamlessly with zero frozen puppets or instant round ends.
   * @param {Iterable<Object>} remoteBots
   * @returns {string|null} adopted C4 carrier bot id if any bot carried the bomb
   */
  adoptRemoteBots(remoteBots, { playerTeam, difficultyId = 'regular' } = {}) {
    this.clear();
    let carrierBotId = null;
    let ctRoleIdx = 0;
    let tRoleIdx = 0;

    for (const rb of remoteBots || []) {
      if (!rb || !rb.id) {
        continue;
      }
      const team = rb.team === TEAM.CT ? TEAM.CT : TEAM.T;
      const bot = new BotAgent({
        id: rb.id,
        name: rb.name || rb.id,
        team,
        difficultyId,
        scene: this.scene,
      });

      const pos = rb.pos || rb.position || { x: 0, y: 0, z: 0 };
      bot.position.set(pos.x || 0, pos.y || 0, pos.z || 0);
      bot.spawnPos.copy(bot.position);
      bot.lastPos.copy(bot.position);
      bot.progressCheckPos.copy(bot.position);
      bot.yaw = Number.isFinite(Number(rb.yaw)) ? Number(rb.yaw) : 0;
      bot.targetYaw = bot.yaw;
      bot.hp = Number.isFinite(Number(rb.hp)) ? Math.max(0, Number(rb.hp)) : 100;
      bot.alive = Boolean(rb.alive) && bot.hp > 0;
      bot.isCrouching = Boolean(rb.isCrouching);
      bot.kills = Number(rb.kills) || 0;
      bot.deaths = Number(rb.deaths) || 0;
      bot.assists = Number(rb.assists) || 0;
      bot.damageDealt = Number(rb.damageDealt) || 0;
      bot.headshots = Number(rb.headshots) || 0;
      bot.mvps = Number(rb.mvps) || 0;
      bot.money = Number.isFinite(Number(rb.money)) ? Number(rb.money) : ECONOMY.START_MONEY;

      const resolvedWeapon =
        rb.weaponId && WEAPONS[rb.weaponId] ? rb.weaponId : team === TEAM.CT ? 'usps' : 'glock';
      bot.weaponId = resolvedWeapon;
      bot.ammo = WEAPONS[resolvedWeapon]?.clipSize || 12;

      if (team === TEAM.CT) {
        const role = CT_DEFEND_ROLES[ctRoleIdx % CT_DEFEND_ROLES.length];
        bot.defendRole = role;
        bot.targetSite = role === 'MID' ? (ctRoleIdx % 2 === 0 ? 'A' : 'B') : role;
        bot.spotSeed = ctRoleIdx++;
      } else {
        bot.targetSite = this.roundTacticSite || 'A';
        bot.escortCarrier = tRoleIdx < 3;
        bot.spotSeed = tRoleIdx++;
      }

      if (rb.hasBomb && bot.alive && team === TEAM.T) {
        carrierBotId = bot.id;
      }

      bot.model?.group?.position?.copy(bot.position);
      if (bot.model?.group?.rotation) {
        bot.model.group.rotation.y = bot.yaw;
      }
      bot.model?.setWeapon?.(bot.weaponId);
      bot.model?.setIsAlly?.(bot.team === playerTeam);
      bot.model?.setHasBomb?.(carrierBotId === bot.id);
      bot.model?.setDead?.(!bot.alive);
      bot._onAlertSquad = (p, attackerId) => this.alertSquadmates(bot, p, attackerId, 16);
      this.bots.push(bot);
    }

    return carrierBotId;
  }

  setDifficulty(difficultyId) {
    for (const bot of this.bots) {
      bot.setDifficulty(difficultyId);
    }
  }

  /**
   * Sync ally chevron indicators on all bot models relative to playerTeam
   */
  syncAllyIndicators(playerTeam) {
    for (const bot of this.bots) {
      bot.model?.setIsAlly?.(bot.team === playerTeam);
    }
  }

  /**
   * Choose fresh round tactic ("Execute A" or "Execute B"), spread CT defenders
   * across Site A, Mid, and Site B, and position bots cleanly at spawns.
   */
  setupRound(
    mapData,
    roundNumber,
    isDeathmatch = false,
    preserveSurvivors = false,
    bombCarrierId = null,
    options = {}
  ) {
    this.roundTacticSite = Math.random() < 0.5 ? 'A' : 'B';
    this.teamIntel = { [TEAM.CT]: null, [TEAM.T]: null };
    const ctSpawns = mapData.spawns.CT;
    const tSpawns = mapData.spawns.T;
    let ctSpawnIdx = Number.isInteger(options?.ctSpawnOffset)
      ? Math.max(0, options.ctSpawnOffset)
      : 1; // index 0 reserved for human if CT
    let tSpawnIdx = Number.isInteger(options?.tSpawnOffset) ? Math.max(0, options.tSpawnOffset) : 1; // index 0 reserved for human if T
    let ctRoleIdx = 0;
    let tRoleIdx = 0;

    for (const bot of this.bots) {
      const isCT = bot.team === TEAM.CT;
      const spList = isCT ? ctSpawns : tSpawns;
      const spawnIdx = isCT ? ctSpawnIdx++ : tSpawnIdx++;
      const sp = spList[spawnIdx % spList.length];
      const keepGear = preserveSurvivors && bot.alive;
      bot.spawnAt(sp, keepGear);
      bot.buyEquipment(roundNumber, isDeathmatch);
      bot.avoidSide = spawnIdx % 2 === 0 ? 1 : -1;

      if (bot.team === TEAM.T) {
        const isCarrier = bombCarrierId !== null && bot.id === bombCarrierId;
        bot.spotSeed = tRoleIdx;
        // Carrier + majority of T teammates execute & escort toward roundTacticSite;
        // at most 1 lurker watches the opposite lane.
        if (isCarrier || tRoleIdx < 3) {
          bot.targetSite = this.roundTacticSite;
          bot.escortCarrier = true;
        } else {
          bot.targetSite = this.roundTacticSite === 'A' ? 'B' : 'A';
          bot.escortCarrier = false;
        }
        tRoleIdx++;
      } else {
        // CTs spread reliably across Site A, Site B, and Mid!
        const role = CT_DEFEND_ROLES[ctRoleIdx % CT_DEFEND_ROLES.length];
        bot.defendRole = role;
        bot.targetSite = role === 'MID' ? (ctRoleIdx % 2 === 0 ? 'A' : 'B') : role;
        bot.spotSeed = ctRoleIdx;
        ctRoleIdx++;
      }
    }
  }

  issueRadioCommand(team, commandId, playerPos, mapData) {
    for (const bot of this.bots) {
      if (!bot.alive || bot.team !== team) {
        continue;
      }
      if (commandId === 'go_a') {
        bot.targetSite = 'A';
        bot.defendRole = 'A';
        bot.radioOrder = { type: 'site', pos: mapData.bombsites.A, timer: 25 };
      } else if (commandId === 'go_b') {
        bot.targetSite = 'B';
        bot.defendRole = 'B';
        bot.radioOrder = { type: 'site', pos: mapData.bombsites.B, timer: 25 };
      } else if (commandId === 'follow') {
        bot.radioOrder = { type: 'follow', pos: playerPos, timer: 18 };
      } else if (commandId === 'hold') {
        bot.radioOrder = {
          type: 'hold',
          pos: { x: bot.position.x, y: bot.position.y, z: bot.position.z },
          timer: 20,
        };
      } else if (commandId === 'backup') {
        bot.radioOrder = {
          type: 'backup',
          pos: { x: playerPos.x, y: playerPos.y, z: playerPos.z },
          timer: 16,
        };
      }
      bot.path = [];
      bot.repathTimer = 0;
    }
  }

  _recordTeamIntel(team, pos, targetId = null, duration = 5.5) {
    if (!pos || (team !== TEAM.CT && team !== TEAM.T)) {
      return;
    }
    this.teamIntel[team] = {
      pos: { x: pos.x, y: pos.y || 0, z: pos.z },
      targetId,
      timer: duration,
    };
  }

  alertSquadmates(victimBot, attackerPos, attackerId = null, radius = 16) {
    if (!victimBot || !attackerPos) {
      return;
    }
    const posCopy = { x: attackerPos.x, y: attackerPos.y || 0, z: attackerPos.z };
    this._recordTeamIntel(victimBot.team, posCopy, attackerId, 6.0);
    const rSq = radius * radius;
    for (const ally of this.bots) {
      if (!ally.alive || ally.id === victimBot.id || ally.team !== victimBot.team) {
        continue;
      }
      const dx = ally.position.x - victimBot.position.x;
      const dz = ally.position.z - victimBot.position.z;
      if (dx * dx + dz * dz <= rSq && !ally.spottedEnemyId) {
        ally.huntTargetPos = { ...posCopy };
        ally.huntTargetId = attackerId;
        ally.huntTimer = Math.max(ally.huntTimer, 6.0);
        ally.investigatePos = { ...posCopy };
        ally.investigateTimer = Math.max(ally.investigateTimer, 6.0);
        const adx = posCopy.x - ally.position.x;
        const adz = posCopy.z - ally.position.z;
        if (adx * adx + adz * adz > 1e-4) {
          ally.targetYaw = Math.atan2(-adx, -adz);
        }
        ally.repathTimer = 0;
        ally.path = [];
      }
    }
  }

  alertNearbyBots(worldPos, shooterTeam, maxRadius = 28) {
    for (const bot of this.bots) {
      if (bot.alive && bot.team !== shooterTeam) {
        bot.alertSound(worldPos, maxRadius);
      }
    }
    if (worldPos && maxRadius >= 20) {
      const enemyTeam = shooterTeam === TEAM.CT ? TEAM.T : TEAM.CT;
      this._recordTeamIntel(enemyTeam, worldPos, null, 4.5);
    }
  }

  getAllHitboxMeshes() {
    const meshes = [];
    for (const bot of this.bots) {
      if (bot.alive) {
        meshes.push(...bot.model.hitboxMeshes);
      }
    }
    return meshes;
  }

  getBotById(id) {
    return this.bots.find((b) => b.id === id) || null;
  }

  /**
   * Check clean line of sight between two 3D points (blocked by map geometry AND smoke clouds)
   */
  hasLineOfSight(fromEye, toEye, mapBuilder, effects) {
    if (effects?.isLineBlockedBySmoke?.(fromEye, toEye)) {
      return false;
    }
    const dir = new THREE.Vector3().subVectors(toEye, fromEye);
    const dist = dir.length();
    if (dist < 0.05) {
      return true;
    }
    dir.divideScalar(dist);
    this.raycaster.set(fromEye, dir);
    this.raycaster.far = dist - 0.15;
    const hits = this.raycaster.intersectObjects(mapBuilder.worldMeshes || [], false);
    return hits.length === 0;
  }

  /**
   * Per-frame AI simulation for all bots
   */
  update(dt, context) {
    const {
      frozen,
      isDeathmatch,
      roundEnded = false,
      canPlant = true,
      canDefuse = true,
      mapBuilder,
      effects,
      bombSystem,
      audio,
      playerActor, // { id, team, alive, position, getEyePosition }
      remotePeers = null, // Optional Map or Array of remote human LAN peers
      onBotShoot,
      onBotThrowGrenade,
      onBotBombPlanted,
      onBotBombDefused,
    } = context;

    const allowPlant = !isDeathmatch && !roundEnded && canPlant;
    const allowDefuse = !isDeathmatch && !roundEnded && canDefuse;

    const allActors = [];
    const actorById = new Map();
    if (playerActor && playerActor.team !== TEAM.SPECTATOR) {
      allActors.push(playerActor);
      actorById.set(playerActor.id, playerActor);
    }
    if (remotePeers) {
      const peerIterable =
        typeof remotePeers.values === 'function' ? remotePeers.values() : remotePeers;
      for (const peer of peerIterable) {
        if (!peer || !peer.id || (peer.team !== TEAM.CT && peer.team !== TEAM.T)) {
          continue;
        }
        const peerPos = peer.position || peer.pos;
        if (!peerPos) {
          continue;
        }
        const peerRec = {
          id: peer.id,
          team: peer.team,
          alive: Boolean(peer.alive),
          position: peerPos,
          getEyePosition:
            typeof peer.getEyePosition === 'function'
              ? () => peer.getEyePosition()
              : () =>
                  new THREE.Vector3(
                    peerPos.x || 0,
                    (peerPos.y || 0) + (peer.isCrouching ? 1.15 : 1.56),
                    peerPos.z || 0
                  ),
          isRemotePeer: true,
          peer,
        };
        allActors.push(peerRec);
        actorById.set(peer.id, peerRec);
      }
    }
    for (const b of this.bots) {
      if (!b._onAlertSquad) {
        b._onAlertSquad = (pos, attackerId) => this.alertSquadmates(b, pos, attackerId, 16);
      }
      const actorRec = {
        id: b.id,
        team: b.team,
        alive: b.alive,
        position: b.position,
        getEyePosition: () => b.getEyePosition(),
        bot: b,
      };
      allActors.push(actorRec);
      actorById.set(b.id, actorRec);
    }

    // Decay shared team intel and clear stale callouts on eliminated targets
    for (const teamKey of [TEAM.CT, TEAM.T]) {
      const intel = this.teamIntel[teamKey];
      if (!intel) {
        continue;
      }
      intel.timer -= dt;
      const deadTarget = intel.targetId && actorById.get(intel.targetId)?.alive === false;
      if (intel.timer <= 0 || deadTarget) {
        this.teamIntel[teamKey] = null;
      }
    }

    // Track living T bomb carrier and nearest dropped-C4 retriever across squad
    let carrierBot = null;
    if (!isDeathmatch && bombSystem?.state === BOMB_STATE.CARRIED && bombSystem.carrierId) {
      carrierBot = this.bots.find((b) => b.alive && b.id === bombSystem.carrierId) || null;
      if (carrierBot) {
        this.roundTacticSite = carrierBot.targetSite || this.roundTacticSite;
      }
    }

    let droppedRetrieverId = null;
    if (!isDeathmatch && bombSystem?.state === BOMB_STATE.DROPPED) {
      let bestDropDistSq = Infinity;
      for (const b of this.bots) {
        if (!b.alive || b.team !== TEAM.T) {
          continue;
        }
        const dSq =
          (b.position.x - bombSystem.position.x) ** 2 + (b.position.z - bombSystem.position.z) ** 2;
        if (dSq < bestDropDistSq) {
          bestDropDistSq = dSq;
          droppedRetrieverId = b.id;
        }
      }
    }

    for (const bot of this.bots) {
      if (!bot.alive) {
        bot.model.update(dt, { speed: 0 });
        if (isDeathmatch) {
          bot.respawnTimer -= dt;
          if (bot.respawnTimer <= 0 && mapBuilder.currentMap) {
            const list = mapBuilder.currentMap.spawns[bot.team];
            const sp = list[Math.floor(Math.random() * list.length)];
            bot.spawnAt(sp, false);
            bot.buyEquipment(2, true);
          }
        }
        continue;
      }

      const isBombCarrier =
        !isDeathmatch &&
        bombSystem?.state === BOMB_STATE.CARRIED &&
        bombSystem.carrierId === bot.id;
      bot.model.setHasBomb(isBombCarrier);

      if (frozen) {
        if (bot.model.currentWeaponId !== bot.weaponId) {
          bot.model.setWeapon?.(bot.weaponId);
        }
        bot.model.update(dt, { speed: 0 });
        continue;
      }

      // Tick timers
      if (bot.blindTimer > 0) {
        bot.blindTimer = Math.max(0, bot.blindTimer - dt);
      }
      if (bot.fireCooldown > 0) {
        bot.fireCooldown = Math.max(0, bot.fireCooldown - dt);
      }
      if (bot.burstPauseTimer > 0) {
        bot.burstPauseTimer = Math.max(0, bot.burstPauseTimer - dt);
      }
      if (bot.grenadeCooldown > 0) {
        bot.grenadeCooldown = Math.max(0, bot.grenadeCooldown - dt);
      }
      if (bot.avoidTimer > 0) {
        bot.avoidTimer = Math.max(0, bot.avoidTimer - dt);
      }
      if (bot.detourTimer > 0) {
        bot.detourTimer = Math.max(0, bot.detourTimer - dt);
        if (bot.detourTimer <= 0) {
          bot.detourTarget = null;
        }
      }
      if (bot.recentDamageTimer > 0) {
        bot.recentDamageTimer = Math.max(0, bot.recentDamageTimer - dt);
      }
      if (bot.blockedWaypoints.size > 0) {
        for (const [wpId, ttl] of bot.blockedWaypoints.entries()) {
          if (ttl - dt <= 0) {
            bot.blockedWaypoints.delete(wpId);
          } else {
            bot.blockedWaypoints.set(wpId, ttl - dt);
          }
        }
      }
      if (bot.reloadTimer > 0) {
        bot.reloadTimer -= dt;
        if (bot.reloadTimer <= 0) {
          bot.ammo = WEAPONS[bot.weaponId]?.clipSize || 30;
        }
      }
      if (bot.radioOrder) {
        bot.radioOrder.timer -= dt;
        if (bot.radioOrder.timer <= 0) {
          bot.radioOrder = null;
        }
      }
      if (bot.investigateTimer > 0) {
        bot.investigateTimer -= dt;
        if (bot.investigateTimer <= 0) {
          bot.investigatePos = null;
        }
      }
      if (bot.huntTimer > 0) {
        bot.huntTimer = Math.max(0, bot.huntTimer - dt);
        const huntedDead = bot.huntTargetId && actorById.get(bot.huntTargetId)?.alive === false;
        if (bot.huntTimer <= 0 || huntedDead) {
          bot.huntTimer = 0;
          bot.huntTargetPos = null;
          bot.huntTargetId = null;
        }
      }

      // Trigger instant repath when bomb state transitions (e.g., PLANTED or DROPPED)
      const currentBombState = bombSystem?.state || null;
      if (bot.lastBombState !== currentBombState) {
        bot.lastBombState = currentBombState;
        if (
          currentBombState === BOMB_STATE.PLANTED ||
          (currentBombState === BOMB_STATE.DROPPED && bot.team === TEAM.T)
        ) {
          bot.path = [];
          bot.repathTimer = 0;
          bot.assignedGoal = null;
          bot.investigatePos = null;
          bot.detourTarget = null;
          if (currentBombState === BOMB_STATE.PLANTED && bot.team === TEAM.CT) {
            bot.huntTargetPos = null;
            bot.huntTimer = 0;
          }
        }
      }

      // Keep escorting T teammates aligned with the active carrier's target site
      if (
        !isDeathmatch &&
        bot.team === TEAM.T &&
        !isBombCarrier &&
        carrierBot &&
        bot.escortCarrier &&
        bot.targetSite !== carrierBot.targetSite
      ) {
        bot.targetSite = carrierBot.targetSite;
        bot.assignedGoal = null;
        bot.repathTimer = 0;
      }

      const eye = bot.getEyePosition();

      // 1. Target Acquisition (if not flash-blinded)
      const activeWeaponDef = WEAPONS[bot.weaponId];
      let bestTarget = null;
      let bestDist = activeWeaponDef?.hasScope ? 82 : 58;
      const botFwdX = -Math.sin(bot.yaw);
      const botFwdZ = -Math.cos(bot.yaw);
      if (bot.blindTimer <= 0.1) {
        for (const actor of allActors) {
          if (!actor.alive || actor.team === bot.team || actor.id === bot.id) {
            continue;
          }
          const targetEye = actor.getEyePosition();
          const dist = eye.distanceTo(targetEye);
          if (dist >= bestDist) {
            continue;
          }
          // Beyond 8m, use a wide forward/flank vision arc unless already alerted, damaged, or hunting this target
          if (
            dist > 8.0 &&
            bot.recentDamageTimer <= 0 &&
            bot.huntTargetId !== actor.id &&
            bot.spottedEnemyId !== actor.id
          ) {
            const hDist = Math.hypot(targetEye.x - eye.x, targetEye.z - eye.z);
            const dot =
              hDist > 0.01
                ? ((targetEye.x - eye.x) * botFwdX + (targetEye.z - eye.z) * botFwdZ) / hDist
                : 1;
            if (dot < -0.15) {
              continue;
            }
          }
          if (this.hasLineOfSight(eye, targetEye, mapBuilder, effects)) {
            bestDist = dist;
            bestTarget = actor;
          }
        }
      }

      // 2. Dropped C4 Pickup (nearest living T sprints to it; any T touching it grabs it)
      if (!isDeathmatch && bot.team === TEAM.T && bombSystem?.state === BOMB_STATE.DROPPED) {
        const horizDistToBomb = Math.hypot(
          bot.position.x - bombSystem.position.x,
          bot.position.z - bombSystem.position.z
        );
        const vertDistToBomb = Math.abs(bot.position.y - bombSystem.position.y);
        if (horizDistToBomb < 2.1 && vertDistToBomb < 2.2) {
          if (bombSystem.pickup(bot.id)) {
            bot.model.setHasBomb(true);
            bot.targetSite = this.roundTacticSite;
            bot.path = [];
            bot.repathTimer = 0;
            bot.assignedGoal = null;
          }
        }
      }

      const activeIsCarrier =
        !isDeathmatch &&
        bombSystem?.state === BOMB_STATE.CARRIED &&
        bombSystem.carrierId === bot.id;

      // 3. Aggressive C4 Planting (only while round is LIVE; stops immediately on round end!)
      if (activeIsCarrier && allowPlant) {
        const site = mapBuilder.getBombsiteAt(bot.position);
        const closeThreat = Boolean(
          bestTarget && (bestDist < 6.5 || (bestDist < 10.0 && bot.recentDamageTimer > 0))
        );
        const onSiteLevel = site ? Math.abs(bot.position.y - site.y) < 1.15 : false;
        const alreadyPlanting = bombSystem.plantingEntityId === bot.id;
        const insidePlantMargin =
          site &&
          Math.hypot(bot.position.x - site.x, bot.position.z - site.z) <= site.radius * 0.94;

        if (site && onSiteLevel && (insidePlantMargin || alreadyPlanting) && !closeThreat) {
          bot.isCrouching = true;
          bot.speed = 0;
          if (bestTarget) {
            const tEye = bestTarget.getEyePosition();
            bot.targetYaw = Math.atan2(-(tEye.x - bot.position.x), -(tEye.z - bot.position.z));
          }
          const finished = bombSystem.advancePlant(bot.id, bot.position, site.id, dt);
          if (finished) {
            bot.model.setHasBomb(false);
            if (onBotBombPlanted) {
              onBotBombPlanted(bot, site.id);
            }
          }
          // Display Satchel C4 in carrier's hands while planting, then restore equipped gun immediately
          this._syncBotTransformAndModel(bot, dt, finished ? bot.weaponId : 'c4');
          continue;
        } else if (bombSystem.plantingEntityId === bot.id) {
          bombSystem.cancelPlant(bot.id);
        }
      } else if (bombSystem?.plantingEntityId === bot.id) {
        bombSystem.cancelPlant(bot.id);
      }

      // 4. CT C4 Defusal (only while C4 is planted and round has not ended!)
      if (
        allowDefuse &&
        bot.team === TEAM.CT &&
        bombSystem?.state === BOMB_STATE.PLANTED &&
        Math.hypot(bot.position.x - bombSystem.position.x, bot.position.z - bombSystem.position.z) <
          2.4 &&
        Math.abs(bot.position.y - bombSystem.position.y) < 1.8
      ) {
        const anotherDefusing =
          bombSystem.defusingEntityId && bombSystem.defusingEntityId !== bot.id;
        const mustStick = bombSystem.fuseRemaining < (bot.hasDefuseKit ? 8.5 : 13.5);
        const closeThreat = Boolean(bestTarget && bestDist < 11.0);
        if (!anotherDefusing && (!closeThreat || mustStick)) {
          bot.isCrouching = true;
          bot.speed = 0;
          const defused = bombSystem.advanceDefuse(bot.id, bot.hasDefuseKit, dt);
          if (defused && onBotBombDefused) {
            onBotBombDefused(bot);
          }
          this._syncBotTransformAndModel(bot, dt);
          continue;
        }
      }
      if (bombSystem?.defusingEntityId === bot.id) {
        bombSystem.cancelDefuse(bot.id);
      }

      // 5. Combat Engagement vs Objective Navigation
      if (bestTarget) {
        if (bot.spottedEnemyId !== bestTarget.id) {
          bot.spottedEnemyId = bestTarget.id;
          const baseReact = bot.difficulty.reactionMs / 1000;
          if (
            bot.recentDamageTimer > 0 ||
            (bot.huntTimer > 0 && bot.huntTargetId === bestTarget.id)
          ) {
            bot.reactionTimer = Math.min(baseReact, 0.14);
          } else if (bot.huntTimer > 0) {
            bot.reactionTimer = Math.min(baseReact, baseReact * 0.65);
          } else {
            bot.reactionTimer = baseReact;
          }
          bot.sightlineDuration = 0;
          bot.burstShotsRemaining = 0;
          bot.burstPauseTimer = 0;
        }

        // Continuously refresh combat memory & squad intel while enemy is visible
        bot.lastSeenPos = {
          x: bestTarget.position.x,
          y: bestTarget.position.y || 0,
          z: bestTarget.position.z,
        };
        bot.huntTargetPos = { ...bot.lastSeenPos };
        bot.huntTargetId = bestTarget.id;
        bot.huntTimer = Math.max(bot.huntTimer, 6.5);
        bot.idleHoldTimer = 0;
        this._recordTeamIntel(bot.team, bestTarget.position, bestTarget.id, 5.5);

        if (bot.reactionTimer > 0) {
          bot.reactionTimer = Math.max(0, bot.reactionTimer - dt);
        } else {
          // Sightline gradually tightens accuracy over ~0.85s after reaction
          bot.sightlineDuration += dt;
        }

        const targetEye = bestTarget.getEyePosition();
        const dx = targetEye.x - bot.position.x;
        const dz = targetEye.z - bot.position.z;

        // Tactical utility throw when engaging at medium range
        if (
          bot.grenades.length > 0 &&
          bot.grenadeCooldown <= 0 &&
          bestDist > 11 &&
          bestDist < 30 &&
          Math.random() < 0.035
        ) {
          const nadeId = bot.grenades.pop();
          bot.grenadeCooldown = 8.5;
          const throwDir = new THREE.Vector3().subVectors(targetEye, eye).normalize();
          throwDir.y += 0.14;
          if (onBotThrowGrenade) {
            onBotThrowGrenade(bot, WEAPONS[nadeId].grenadeType, eye, throwDir);
          }
        }

        // Priority push-through:
        // - Bomb carrier keeps pushing into bombsite while returning fire (only halts for < 5.5m!)
        // - Dropped-bomb retriever or rotating CT post-plant with enemy >= 12m keeps moving toward C4!
        // - Any bot still exiting spawn (< 8.5m from spawn) continues advancing cleanly out of spawn!
        const isRetriever = droppedRetrieverId === bot.id;
        const isUrgentRotate =
          !isDeathmatch && bot.team === TEAM.CT && bombSystem?.state === BOMB_STATE.PLANTED;
        const leavingSpawn =
          !isDeathmatch &&
          Math.hypot(bot.position.x - bot.spawnPos.x, bot.position.z - bot.spawnPos.z) < 8.5 &&
          bestDist >= 8.0;
        const keepAdvancing =
          (activeIsCarrier && bestDist >= 5.5) ||
          ((isRetriever || isUrgentRotate) && bestDist >= 12.0) ||
          leavingSpawn;

        if (keepAdvancing) {
          bot.isCrouching = false;
          this._navigateObjective(
            bot,
            dt,
            mapBuilder,
            bombSystem,
            playerActor,
            isDeathmatch,
            audio,
            { isBombCarrier: activeIsCarrier, isRetriever, carrierBot, allActors }
          );
          // Aim toward enemy while pushing
          bot.targetYaw = Math.atan2(-dx, -dz);
        } else {
          bot.targetYaw = Math.atan2(-dx, -dz);
          const horizDist = Math.max(0.01, Math.hypot(dx, dz));
          const toEnemyX = dx / horizDist;
          const toEnemyZ = dz / horizDist;
          const rightX = -toEnemyZ;
          const rightZ = toEnemyX;
          const keepElevated = bot.position.y > 0.6;

          bot.strafeTimer -= dt;
          if (bot.strafeTimer <= 0) {
            bot.strafeTimer =
              bestDist > 9.5 ? 0.55 + Math.random() * 0.7 : 0.42 + Math.random() * 0.58;
            bot.strafeDir = -bot.strafeDir;
            bot.isCrouching = bestDist <= 9.5 && Math.random() < 0.25;
          }

          let moveDirX;
          let moveDirZ;
          let combatSpeed;

          if (bestDist > 9.5 && !activeWeaponDef?.hasScope) {
            // Advance diagonally / pressure forward while firing to actively close distance!
            bot.isCrouching = false;
            const fwdWeight = bestDist > 16 ? 0.86 : 0.78;
            const sideWeight = 0.52 * bot.strafeDir;
            const rawX = toEnemyX * fwdWeight + rightX * sideWeight;
            const rawZ = toEnemyZ * fwdWeight + rightZ * sideWeight;
            const mag = Math.max(0.01, Math.hypot(rawX, rawZ));
            const steered = this._computeSteeredDirection(
              bot,
              rawX / mag,
              rawZ / mag,
              mapBuilder,
              keepElevated
            );
            moveDirX = steered.x;
            moveDirZ = steered.z;
            combatSpeed = 3.75;
          } else {
            // Sharp counter-strafing inside 9.5m (with Catwalk ledge-drop guard!)
            const fwdWeight = activeWeaponDef?.hasScope
              ? 0
              : bestDist > 5.2
                ? 0.22
                : bestDist < 2.8
                  ? -0.25
                  : 0;
            const rawX = toEnemyX * fwdWeight + rightX * bot.strafeDir;
            const rawZ = toEnemyZ * fwdWeight + rightZ * bot.strafeDir;
            const mag = Math.max(0.01, Math.hypot(rawX, rawZ));
            moveDirX = rawX / mag;
            moveDirZ = rawZ / mag;
            combatSpeed = bot.isCrouching ? 1.25 : 3.15;
          }

          this._moveBot(
            bot,
            moveDirX * combatSpeed,
            moveDirZ * combatSpeed,
            dt,
            mapBuilder,
            audio,
            true
          );
        }

        // Humanized burst-fire cadence with snappy pauses & balanced spread
        this._tryBotFire(bot, targetEye, eye, onBotShoot, Boolean(bestTarget.bot));
      } else {
        // When LOS breaks on a living enemy, immediately pivot into active pursuit toward lastSeenPos!
        if (bot.spottedEnemyId) {
          const prevActor = actorById.get(bot.spottedEnemyId);
          if (prevActor?.alive && bot.lastSeenPos) {
            bot.huntTargetPos = { ...bot.lastSeenPos };
            bot.huntTargetId = bot.spottedEnemyId;
            bot.huntTimer = Math.max(bot.huntTimer, 6.5);
            bot.repathTimer = 0;
            bot.path = [];
          }
        }
        bot.spottedEnemyId = null;
        bot.sightlineDuration = 0;
        bot.burstShotsRemaining = 0;
        bot.isCrouching = false;

        // Clear pursuit memory once we reach and clear the last-seen corner with no contact
        if (bot.huntTargetPos && bot.huntTimer > 0) {
          const dHunt = Math.hypot(
            bot.huntTargetPos.x - bot.position.x,
            bot.huntTargetPos.z - bot.position.z
          );
          const vHunt = Math.abs((bot.huntTargetPos.y || 0) - bot.position.y);
          if (dHunt < 1.8 && vHunt < 1.35) {
            bot.huntTargetPos = null;
            bot.huntTargetId = null;
            bot.huntTimer = 0;
            bot.repathTimer = 0;
          }
        }

        // If blinded by flashbang, stumble & fire blindly occasionally
        if (bot.blindTimer > 0.2) {
          bot.targetYaw += dt * 1.4;
          if (bot.fireCooldown <= 0 && bot.ammo > 0 && Math.random() < 0.06) {
            bot.ammo--;
            bot.fireCooldown = 0.3;
            const wildDir = new THREE.Vector3(
              -Math.sin(bot.yaw) + (Math.random() - 0.5) * 0.45,
              (Math.random() - 0.5) * 0.22,
              -Math.cos(bot.yaw) + (Math.random() - 0.5) * 0.45
            ).normalize();
            bot.model?.triggerMuzzleFlash?.();
            if (onBotShoot) {
              onBotShoot(bot, WEAPONS[bot.weaponId], eye, wildDir);
            }
          }
          bot.speed = 0;
        } else {
          this._navigateObjective(
            bot,
            dt,
            mapBuilder,
            bombSystem,
            playerActor,
            isDeathmatch,
            audio,
            {
              isBombCarrier: activeIsCarrier,
              isRetriever: droppedRetrieverId === bot.id,
              carrierBot,
              allActors,
            }
          );
        }
      }

      this._syncBotTransformAndModel(bot, dt);
    }
  }

  _syncBotTransformAndModel(bot, dt, displayWeaponId = bot.weaponId) {
    let diff = bot.targetYaw - bot.yaw;
    while (diff > Math.PI) {
      diff -= Math.PI * 2;
    }
    while (diff < -Math.PI) {
      diff += Math.PI * 2;
    }
    const turnRate = bot.spottedEnemyId || bot.recentDamageTimer > 0 ? 15 : 11;
    bot.yaw += diff * Math.min(1, dt * turnRate);

    const targetWeaponId = displayWeaponId || bot.weaponId;
    if (targetWeaponId && bot.model.currentWeaponId !== targetWeaponId) {
      bot.model.setWeapon?.(targetWeaponId);
    }

    bot.model.group.position.copy(bot.position);
    bot.model.group.rotation.y = bot.yaw;
    bot.model.update(dt, {
      speed: bot.speed,
      isCrouching: bot.isCrouching,
      isBlinded: bot.blindTimer > 0.25,
    });
  }

  _tryBotFire(bot, targetEye, eye, onBotShoot, isTargetBot = false) {
    if (
      bot.reactionTimer > 0 ||
      bot.fireCooldown > 0 ||
      bot.burstPauseTimer > 0 ||
      bot.reloadTimer > 0
    ) {
      return;
    }

    if (bot.ammo <= 0) {
      bot.reloadTimer = WEAPONS[bot.weaponId]?.reloadTime || 2.3;
      bot.burstShotsRemaining = 0;
      return;
    }

    const def = WEAPONS[bot.weaponId];
    if (!def) {
      return;
    }

    // Start a fresh 3-4 shot burst (single shot for bolt-action/pump weapons)
    if (bot.burstShotsRemaining <= 0) {
      if ((def.fireRate || 100) >= 800) {
        bot.burstShotsRemaining = 1;
      } else {
        const baseBurst = bot.difficulty.burstLength || 3;
        const variance =
          baseBurst <= 3 ? (Math.random() < 0.4 ? 1 : 0) : Math.random() < 0.4 ? -1 : 0;
        bot.burstShotsRemaining = Math.max(3, Math.min(4, baseBurst + variance));
      }
    }

    bot.ammo--;
    bot.burstShotsRemaining--;
    bot.fireCooldown = Math.max(0.1, (def.fireRate / 1000) * (1.15 + Math.random() * 0.3));

    // Snappy 0.26s-0.44s burst pauses vs human players; brisk 0.20s-0.34s in bot-vs-bot duels
    if (bot.burstShotsRemaining <= 0) {
      bot.burstPauseTimer = isTargetBot ? 0.2 + Math.random() * 0.14 : 0.26 + Math.random() * 0.18;
    }

    // Aim primarily at upper torso, aiming for head on headshotChance rolls
    const aimForHead = Math.random() < bot.difficulty.headshotChance;
    const aimPoint = new THREE.Vector3(
      targetEye.x,
      aimForHead ? targetEye.y - 0.04 : targetEye.y - 0.34,
      targetEye.z
    );
    const aimDir = aimPoint.sub(eye).normalize();
    // Isotropic tangent/bitangent spread so accuracy is consistent at every compass angle
    const spread = bot.getEffectiveSpread() * (isTargetBot ? 0.66 : 1.0);
    const right = new THREE.Vector3().crossVectors(aimDir, WORLD_UP);
    if (right.lengthSq() < 1e-6) {
      right.set(1, 0, 0);
    } else {
      right.normalize();
    }
    const up = new THREE.Vector3().crossVectors(right, aimDir).normalize();
    const errH = (Math.random() - 0.5) * 2 * spread;
    const errV = (Math.random() - 0.5) * 2 * spread * 0.68;
    aimDir.addScaledVector(right, errH).addScaledVector(up, errV).normalize();

    bot.model?.triggerMuzzleFlash?.();
    if (onBotShoot) {
      onBotShoot(bot, def, eye, aimDir);
    }
  }

  // =========================================================================
  // Geometry Clearance, Open Site Spots & A* Pathfinding
  // =========================================================================

  _isPointClear(x, y, z, mapBuilder, radius = PHYSICS.PLAYER_RADIUS) {
    const bounds = mapBuilder.currentMap?.bounds;
    if (bounds) {
      if (
        x < bounds.minX + 1.1 ||
        x > bounds.maxX - 1.1 ||
        z < bounds.minZ + 1.1 ||
        z > bounds.maxZ - 1.1
      ) {
        return false;
      }
    }

    const rSq = radius * radius;
    for (const b of mapBuilder.colliders || []) {
      if (b.maxY <= y + PHYSICS.STEP_HEIGHT || b.minY >= y + PHYSICS.PLAYER_HEIGHT_STAND) {
        continue;
      }
      const closestX = Math.max(b.minX, Math.min(x, b.maxX));
      const closestZ = Math.max(b.minZ, Math.min(z, b.maxZ));
      const dx = x - closestX;
      const dz = z - closestZ;
      if (dx * dx + dz * dz < rSq) {
        return false;
      }
    }
    return true;
  }

  _isSegmentClear(fromPos, toPos, mapBuilder, radius = PHYSICS.PLAYER_RADIUS * 0.9) {
    const dist = Math.hypot(toPos.x - fromPos.x, toPos.z - fromPos.z);
    const steps = Math.max(2, Math.min(80, Math.ceil(dist / 0.55)));
    let feetY = fromPos.y || 0;

    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = fromPos.x + (toPos.x - fromPos.x) * t;
      const z = fromPos.z + (toPos.z - fromPos.z) * t;
      const nextFloor = mapBuilder.getFloorHeightAt(x, z, feetY, PHYSICS.STEP_HEIGHT);
      if (nextFloor > feetY + PHYSICS.STEP_HEIGHT + 0.35) {
        return false;
      }
      feetY = nextFloor;
      if (!this._isPointClear(x, feetY, z, mapBuilder, radius)) {
        return false;
      }
    }
    return true;
  }

  _isWaypointEdgeClear(wpA, wpB, mapBuilder) {
    if (this._edgeClearCacheMapRef !== mapBuilder.currentMap) {
      this._edgeClearCacheMapRef = mapBuilder.currentMap;
      this._edgeClearCache.clear();
    }
    const key = wpA.id < wpB.id ? `${wpA.id}|${wpB.id}` : `${wpB.id}|${wpA.id}`;
    if (this._edgeClearCache.has(key)) {
      return this._edgeClearCache.get(key);
    }
    const clear =
      this._isSegmentClear(wpA, wpB, mapBuilder) || this._isSegmentClear(wpB, wpA, mapBuilder);
    this._edgeClearCache.set(key, clear);
    return clear;
  }

  /**
   * Find a guaranteed open, collider-free spot inside a bombsite on the site's floor elevation.
   */
  _findOpenSiteSpot(siteObj, mapBuilder, seedIndex = 0) {
    const candidates = [];
    if (seedIndex === 0) {
      candidates.push({ x: siteObj.x, z: siteObj.z });
    }
    const radii = [2.4, 3.6, 1.4, Math.max(1.2, siteObj.radius * 0.72)];
    const angleCount = 8;
    const baseAngle = ((seedIndex % angleCount) * Math.PI * 2) / angleCount;

    for (const r of radii) {
      if (r >= siteObj.radius - 0.6) {
        continue;
      }
      for (let i = 0; i < angleCount; i++) {
        const ang = baseAngle + (i * Math.PI * 2) / angleCount;
        candidates.push({
          x: siteObj.x + Math.cos(ang) * r,
          z: siteObj.z + Math.sin(ang) * r,
        });
      }
    }
    if (seedIndex !== 0) {
      candidates.push({ x: siteObj.x, z: siteObj.z });
    }

    for (const c of candidates) {
      const floorY = mapBuilder.getFloorHeightAt(
        c.x,
        c.z,
        (siteObj.y || 0) + 0.3,
        PHYSICS.STEP_HEIGHT
      );
      if (Math.abs(floorY - (siteObj.y || 0)) > 0.9) {
        continue;
      }
      const pt = { x: c.x, y: floorY, z: c.z };
      const siteHit = mapBuilder.getBombsiteAt(pt);
      if (!siteHit || siteHit.id !== siteObj.id) {
        continue;
      }
      if (this._isPointClear(pt.x, pt.y, pt.z, mapBuilder, PHYSICS.PLAYER_RADIUS + 0.24)) {
        return pt;
      }
    }

    return { x: siteObj.x, y: siteObj.y || 0, z: siteObj.z };
  }

  /**
   * Find a clean Mid defense position for CT mid control.
   */
  _findMidDefendSpot(mapData, mapBuilder) {
    const preferredIds = [
      'catwalk_mid',
      'center_north',
      'ct_mid',
      'mid_doors',
      'mid_cat_south',
      'mid_center',
      'mid_plaza',
      'mid_window',
      'mid_arch',
      'mid_connector',
      'mid_short',
      'mid_main',
      'sun_plaza',
    ];
    const waypoints = mapData.waypoints || [];
    for (const id of preferredIds) {
      const wp = waypoints.find((w) => w.id === id);
      if (
        wp &&
        this._isPointClear(wp.x, wp.y || 0, wp.z, mapBuilder, PHYSICS.PLAYER_RADIUS + 0.12)
      ) {
        return { x: wp.x, y: wp.y || 0, z: wp.z };
      }
    }
    const anyMid = waypoints.find(
      (w) => w.id.includes('mid') || w.id.includes('center') || w.id.includes('plaza')
    );
    if (anyMid) {
      return { x: anyMid.x, y: anyMid.y || 0, z: anyMid.z };
    }
    return { x: 0, y: 0, z: -8 };
  }

  /**
   * Clearance-aware A* / Dijkstra waypoint pathfinder with start-backtrack pruning.
   */
  _computePath(fromPos, toPos, mapBuilder, blockedWaypoints = null) {
    const waypoints = mapBuilder.currentMap?.waypoints || [];
    const goalPoint = {
      x: toPos.x,
      y: toPos.y ?? 0,
      z: toPos.z,
    };

    if (waypoints.length === 0) {
      return [goalPoint];
    }

    // Direct short-circuit if close and completely unobstructed on same elevation
    const directDist = Math.hypot(goalPoint.x - fromPos.x, goalPoint.z - fromPos.z);
    if (
      directDist <= 13.5 &&
      Math.abs((fromPos.y || 0) - goalPoint.y) < 1.1 &&
      this._isSegmentClear(fromPos, goalPoint, mapBuilder)
    ) {
      return [goalPoint];
    }

    const pickBestWaypoint = (pos, respectBlocked) => {
      let best = waypoints[0];
      let bestScore = Infinity;
      for (const wp of waypoints) {
        const horiz = Math.hypot(wp.x - pos.x, wp.z - pos.z);
        const vert = Math.abs((wp.y || 0) - (pos.y || 0));
        const clear = this._isSegmentClear(pos, wp, mapBuilder);
        const blockedPen = respectBlocked && blockedWaypoints?.has(wp.id) ? 35 : 0;
        const score = horiz + vert * 2.5 + (clear ? 0 : 55) + blockedPen;
        if (score < bestScore) {
          bestScore = score;
          best = wp;
        }
      }
      return best;
    };

    const startWp = pickBestWaypoint(fromPos, true);
    const goalWp = pickBestWaypoint(goalPoint, false);

    if (startWp.id === goalWp.id) {
      return [goalPoint];
    }

    // Dijkstra / A* shortest path over waypoint graph
    const wpMap = mapBuilder.waypointMap;
    const gScore = new Map([[startWp.id, 0]]);
    const fScore = new Map([[startWp.id, Math.hypot(goalWp.x - startWp.x, goalWp.z - startWp.z)]]);
    const cameFrom = new Map();
    const open = new Set([startWp.id]);
    const closed = new Set();

    while (open.size > 0) {
      let currentId = null;
      let lowestF = Infinity;
      for (const id of open) {
        const f = fScore.get(id) ?? Infinity;
        if (f < lowestF) {
          lowestF = f;
          currentId = id;
        }
      }

      if (!currentId) {
        break;
      }

      if (currentId === goalWp.id) {
        const ids = [currentId];
        while (cameFrom.has(ids[ids.length - 1])) {
          ids.push(cameFrom.get(ids[ids.length - 1]));
        }
        ids.reverse();

        const pts = ids.map((id) => {
          const wp = wpMap.get(id);
          return { id: wp.id, x: wp.x, y: wp.y || 0, z: wp.z };
        });
        pts.push(goalPoint);

        // Prune initial waypoint if we already have a clear forward line to pts[1]
        if (pts.length >= 2) {
          const p0 = pts[0];
          const p1 = pts[1];
          const toP0X = p0.x - fromPos.x;
          const toP0Z = p0.z - fromPos.z;
          const toP1X = p1.x - fromPos.x;
          const toP1Z = p1.z - fromPos.z;
          const distToP0 = Math.hypot(toP0X, toP0Z);
          const behindForward = toP0X * toP1X + toP0Z * toP1Z <= 0;
          if (
            (distToP0 < 2.1 || behindForward) &&
            Math.abs((fromPos.y || 0) - p1.y) < 1.2 &&
            this._isSegmentClear(fromPos, p1, mapBuilder)
          ) {
            pts.shift();
          }
        }
        return pts;
      }

      open.delete(currentId);
      closed.add(currentId);

      const curNode = wpMap.get(currentId);
      const curG = gScore.get(currentId) ?? Infinity;
      for (const nxtId of curNode?.links || []) {
        if (closed.has(nxtId) || !wpMap.has(nxtId)) {
          continue;
        }
        const nxtNode = wpMap.get(nxtId);
        const edgeDist =
          Math.hypot(nxtNode.x - curNode.x, nxtNode.z - curNode.z) +
          Math.abs((nxtNode.y || 0) - (curNode.y || 0)) * 1.5;
        const edgeClear = this._isWaypointEdgeClear(curNode, nxtNode, mapBuilder);
        const blockedPen = blockedWaypoints?.has(nxtId) ? 35 : 0;
        const tentativeG = curG + edgeDist + (edgeClear ? 0 : 55) + blockedPen;

        if (tentativeG < (gScore.get(nxtId) ?? Infinity)) {
          cameFrom.set(nxtId, currentId);
          gScore.set(nxtId, tentativeG);
          const h = Math.hypot(goalWp.x - nxtNode.x, goalWp.z - nxtNode.z);
          fScore.set(nxtId, tentativeG + h);
          open.add(nxtId);
        }
      }
    }

    // Fallback to mapBuilder BFS if disconnected
    return mapBuilder.findPath(fromPos, goalPoint);
  }

  // =========================================================================
  // Objective Selection, Obstacle-Sliding Steering & Stuck Recovery
  // =========================================================================

  _findActiveHuntPatrolSpot(bot, mapData, mapBuilder) {
    const waypoints = mapData.waypoints || [];
    const candidates = waypoints.filter((w) => {
      const dist = Math.hypot(w.x - bot.position.x, w.z - bot.position.z);
      if (dist < 10) {
        return false;
      }
      return this._isPointClear(w.x, w.y || 0, w.z, mapBuilder, PHYSICS.PLAYER_RADIUS + 0.1);
    });
    if (candidates.length > 0) {
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      return { x: pick.x, y: pick.y || 0, z: pick.z };
    }
    return this._findMidDefendSpot(mapData, mapBuilder);
  }

  _selectObjectiveGoal(bot, mapBuilder, bombSystem, playerActor, isDeathmatch, roles) {
    const mapData = mapBuilder.currentMap;
    const { isBombCarrier, isRetriever, carrierBot, allActors = [] } = roles;

    if (bot.radioOrder) {
      return bot.radioOrder.type === 'follow' && playerActor?.alive
        ? {
            x: playerActor.position.x,
            y: playerActor.position.y,
            z: playerActor.position.z,
          }
        : bot.radioOrder.pos;
    }

    // Team Deathmatch & Arms Race: actively hunt last-seen foe or nearest living enemy (preferring the player!)
    if (isDeathmatch) {
      if (bot.huntTargetPos && bot.huntTimer > 0) {
        return bot.huntTargetPos;
      }
      let bestEnemy = null;
      let bestScore = Infinity;
      for (const actor of allActors) {
        if (!actor.alive || actor.team === bot.team || actor.id === bot.id) {
          continue;
        }
        const dist = Math.hypot(
          actor.position.x - bot.position.x,
          actor.position.z - bot.position.z
        );
        // Slightly prioritize hunting human players so action stays intense & responsive
        const score = dist * (actor.id === 'player' || actor.isRemotePeer ? 0.78 : 1.0);
        if (score < bestScore) {
          bestScore = score;
          bestEnemy = actor;
        }
      }
      if (bestEnemy) {
        return {
          x: bestEnemy.position.x,
          y: bestEnemy.position.y || 0,
          z: bestEnemy.position.z,
        };
      }
      const wps = mapData.waypoints || [];
      if (wps.length > 0) {
        const pick = wps[Math.floor(Math.random() * wps.length)];
        return { x: pick.x, y: pick.y || 0, z: pick.z };
      }
      return { x: 0, y: 0, z: 0 };
    }

    // Planted C4: CTs converge directly on bomb to defuse; Ts defend planted site (or hunt nearby defuser)
    if (bombSystem?.state === BOMB_STATE.PLANTED) {
      if (bot.team === TEAM.CT) {
        return {
          x: bombSystem.position.x,
          y: bombSystem.position.y,
          z: bombSystem.position.z,
        };
      }
      if (bot.huntTargetPos && bot.huntTimer > 0) {
        const dBomb = Math.hypot(
          bot.huntTargetPos.x - bombSystem.position.x,
          bot.huntTargetPos.z - bombSystem.position.z
        );
        if (dBomb < 28) {
          return bot.huntTargetPos;
        }
      }
      const plantedSiteObj = mapData.bombsites[bombSystem.plantedSite] || mapData.bombsites.A;
      return this._findOpenSiteSpot(plantedSiteObj, mapBuilder, bot.spotSeed + 2);
    }

    // Dropped C4: nearest living T immediately routes to retrieve it!
    if (bombSystem?.state === BOMB_STATE.DROPPED && bot.team === TEAM.T && isRetriever) {
      return {
        x: bombSystem.position.x,
        y: bombSystem.position.y,
        z: bombSystem.position.z,
      };
    }

    // Bomb Carrier: aggressively route to a clean open spot inside target bombsite!
    if (isBombCarrier) {
      const siteObj = mapData.bombsites[bot.targetSite] || mapData.bombsites.A;
      if (!bot.assignedGoal || mapBuilder.getBombsiteAt(bot.assignedGoal)?.id !== siteObj.id) {
        bot.assignedGoal = this._findOpenSiteSpot(siteObj, mapBuilder, bot.spotSeed);
      }
      return bot.assignedGoal;
    }

    // Active combat pursuit (chase last-seen enemy or damage attacker!)
    if (bot.huntTargetPos && bot.huntTimer > 0 && !isBombCarrier && !isRetriever) {
      return bot.huntTargetPos;
    }

    // Sound investigation: gunfire & footsteps (skip for carrier/retriever/post-plant CT)
    if (bot.investigatePos && !isBombCarrier && !isRetriever) {
      return bot.investigatePos;
    }

    // Competitive 5v5 roving hunters: Lurker/Entry T bots & roving/Mid CT bots hunt shared squad intel
    const leftSpawn =
      Math.hypot(bot.position.x - bot.spawnPos.x, bot.position.z - bot.spawnPos.z) > 8.5;
    const squadIntel = this.teamIntel[bot.team];
    const isLurkerOrEntryT = bot.team === TEAM.T && (!bot.escortCarrier || bot.spotSeed === 1);
    const isRovingCT =
      bot.team === TEAM.CT && (bot.defendRole === 'MID' || bot.idleHoldTimer > 2.5);
    if (squadIntel?.pos && (isLurkerOrEntryT || isRovingCT)) {
      const intelDist = Math.hypot(
        squadIntel.pos.x - bot.position.x,
        squadIntel.pos.z - bot.position.z
      );
      if (leftSpawn || intelDist < 36) {
        return squadIntel.pos;
      }
    }

    // Striker teammates: push & escort toward carrier's target site (Lurker probes when idle)
    if (bot.team === TEAM.T) {
      if (isLurkerOrEntryT && bot.idleHoldTimer > 3.5) {
        bot.assignedGoal = this._findActiveHuntPatrolSpot(bot, mapData, mapBuilder);
        bot.idleHoldTimer = 0;
        return bot.assignedGoal;
      }
      const siteKey = bot.escortCarrier && carrierBot ? carrierBot.targetSite : bot.targetSite;
      const siteObj = mapData.bombsites[siteKey] || mapData.bombsites.A;
      if (!bot.assignedGoal || mapBuilder.getBombsiteAt(bot.assignedGoal)?.id !== siteObj.id) {
        bot.assignedGoal = this._findOpenSiteSpot(siteObj, mapBuilder, bot.spotSeed + 1);
      }
      return bot.assignedGoal;
    }

    // CT Defenders: spread across Site A, Mid, and Site B! Mid CT actively patrols when quiet
    if (bot.defendRole === 'MID' && bot.idleHoldTimer > 3.5) {
      bot.assignedGoal = this._findActiveHuntPatrolSpot(bot, mapData, mapBuilder);
      bot.idleHoldTimer = 0;
      return bot.assignedGoal;
    }
    if (!bot.assignedGoal) {
      if (bot.defendRole === 'MID') {
        bot.assignedGoal = this._findMidDefendSpot(mapData, mapBuilder);
      } else {
        const siteObj = mapData.bombsites[bot.defendRole] || mapData.bombsites.A;
        bot.assignedGoal = this._findOpenSiteSpot(siteObj, mapBuilder, bot.spotSeed);
      }
    }
    return bot.assignedGoal;
  }

  _navigateObjective(
    bot,
    dt,
    mapBuilder,
    bombSystem,
    playerActor,
    isDeathmatch,
    audio,
    roles = {}
  ) {
    bot.repathTimer -= dt;
    const mapData = mapBuilder.currentMap;
    if (!mapData) {
      return;
    }

    // Refresh path when empty, exhausted, or when the actual objective goal has shifted
    const isHunting = Boolean(bot.huntTargetPos && bot.huntTimer > 0);
    const urgentObjective =
      roles.isBombCarrier ||
      roles.isRetriever ||
      isHunting ||
      isDeathmatch ||
      (!isDeathmatch && bombSystem?.state === BOMB_STATE.PLANTED && bot.team === TEAM.CT);

    const hasActivePath = bot.path.length > 0 && bot.pathIndex < bot.path.length;
    if (!hasActivePath || bot.repathTimer <= 0) {
      bot.repathTimer =
        isDeathmatch || isHunting
          ? 0.85 + Math.random() * 0.4
          : urgentObjective
            ? 1.5 + Math.random() * 0.5
            : 2.5 + Math.random() * 1.0;
      const goal = this._selectObjectiveGoal(
        bot,
        mapBuilder,
        bombSystem,
        playerActor,
        isDeathmatch,
        roles
      );
      if (goal) {
        const goalShifted =
          !bot.lastGoalPos ||
          Math.hypot(goal.x - bot.lastGoalPos.x, goal.z - bot.lastGoalPos.z) > 2.4 ||
          Math.abs((goal.y || 0) - (bot.lastGoalPos.y || 0)) > 1.2;

        if (!hasActivePath || goalShifted) {
          const distToGoal = Math.hypot(goal.x - bot.position.x, goal.z - bot.position.z);
          const alreadyAtGoal = distToGoal < 1.25 && Math.abs((goal.y || 0) - bot.position.y) < 1.2;
          if (alreadyAtGoal && !isDeathmatch) {
            bot.path = [];
            bot.pathIndex = 0;
            bot.lastGoalPos = { x: goal.x, y: goal.y || 0, z: goal.z };
          } else {
            bot.path = this._computePath(bot.position, goal, mapBuilder, bot.blockedWaypoints);
            bot.pathIndex = 0;
            bot.bestWpDist = Infinity;
            bot.lastGoalPos = { x: goal.x, y: goal.y || 0, z: goal.z };
          }
        }
      }
    }

    // Consume reached waypoints and look ahead to next clear waypoint
    while (bot.pathIndex < bot.path.length) {
      const wp = bot.path[bot.pathIndex];
      const dist = Math.hypot(wp.x - bot.position.x, wp.z - bot.position.z);
      const vertDiff = Math.abs((wp.y ?? bot.position.y) - bot.position.y);
      const reachRadius = bot.pathIndex === bot.path.length - 1 ? 1.05 : 1.55;

      if (dist < reachRadius && vertDiff < 1.65) {
        bot.pathIndex++;
        bot.detourTarget = null;
        bot.detourTimer = 0;
        bot.bestWpDist = Infinity;
        bot.stuckTimer = 0;
        bot.stuckCount = 0;
        continue;
      }

      // Smooth corner-cutting lookahead: advance to next waypoint if close & clear line exists
      if (bot.pathIndex + 1 < bot.path.length && dist < 3.0) {
        const nextWp = bot.path[bot.pathIndex + 1];
        if (
          Math.abs((nextWp.y ?? bot.position.y) - bot.position.y) < 1.2 &&
          this._isSegmentClear(bot.position, nextWp, mapBuilder)
        ) {
          bot.pathIndex++;
          bot.bestWpDist = Infinity;
          continue;
        }
      }
      break;
    }

    if (bot.pathIndex < bot.path.length) {
      bot.idleHoldTimer = 0;
      let wp = bot.path[bot.pathIndex];

      // Proactive local A* bypass if a wall/container blocks the segment to the current waypoint
      if (
        !wp.isLocalBypass &&
        !bot.detourTarget &&
        !this._isSegmentClear(bot.position, wp, mapBuilder)
      ) {
        const bypass = this._findLocalBypass(bot.position, wp, mapBuilder);
        if (bypass && bypass.length > 0) {
          bot.path.splice(bot.pathIndex, 0, ...bypass);
          wp = bot.path[bot.pathIndex];
          bot.bestWpDist = Infinity;
        }
      }

      // Follow active temporary detour point around an obstacle if set
      let activeTarget = wp;
      if (bot.detourTarget) {
        const dDetour = Math.hypot(
          bot.detourTarget.x - bot.position.x,
          bot.detourTarget.z - bot.position.z
        );
        if (dDetour < 0.85 || this._isSegmentClear(bot.position, wp, mapBuilder)) {
          bot.detourTarget = null;
          bot.detourTimer = 0;
        } else {
          activeTarget = bot.detourTarget;
        }
      }

      const dx = activeTarget.x - bot.position.x;
      const dz = activeTarget.z - bot.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.01) {
        const def = WEAPONS[bot.weaponId];
        const speedMult = urgentObjective ? 0.88 : 0.82;
        const moveSpeed = PHYSICS.BASE_MAX_SPEED * (def?.moveSpeedRatio || 0.88) * speedMult;
        const desiredX = dx / dist;
        const desiredZ = dz / dist;

        const keepElevated = bot.position.y > 0.6 && (activeTarget.y ?? 0) >= bot.position.y - 0.5;
        const steered = this._computeSteeredDirection(
          bot,
          desiredX,
          desiredZ,
          mapBuilder,
          keepElevated
        );
        bot.targetYaw = Math.atan2(-steered.x, -steered.z);
        this._moveBot(
          bot,
          steered.x * moveSpeed,
          steered.z * moveSpeed,
          dt,
          mapBuilder,
          audio,
          keepElevated
        );
      }

      // Robust target-progress stuck detection (catches both dead stops AND wall-pacing!)
      const wpDistNow = Math.hypot(wp.x - bot.position.x, wp.z - bot.position.z);
      if (wpDistNow < bot.bestWpDist - 0.45) {
        bot.bestWpDist = wpDistNow;
        bot.stuckTimer = 0;
        bot.stuckCount = 0;
        bot.progressCheckPos.copy(bot.position);
      } else {
        bot.stuckTimer += dt;
        if (bot.stuckTimer >= 0.55) {
          this._recoverFromStuck(bot, wp, mapBuilder);
        }
      }
    } else {
      bot.speed = 0;
      bot.stuckTimer = 0;
      bot.bestWpDist = Infinity;
      bot.idleHoldTimer += dt;
      bot.progressCheckPos.copy(bot.position);
      // Watch toward map center / opposing lane while holding an angle
      const watchX = 0 - bot.position.x;
      const watchZ = (bot.team === TEAM.CT ? 8 : -8) - bot.position.z;
      const baseWatchYaw = Math.atan2(-watchX, -watchZ);
      bot.targetYaw =
        baseWatchYaw + Math.sin(performance.now() * 0.0014 + bot.spotSeed * 1.7) * 0.55;
    }
  }

  /**
   * Fast local 2D grid A* bypass around walls, crates, containers, or doorways
   * blocking the direct segment between `fromPos` and `toPos`.
   */
  _findLocalBypass(fromPos, toPos, mapBuilder) {
    const CELL = 1.6;
    const sx = Math.round(fromPos.x / CELL);
    const sz = Math.round(fromPos.z / CELL);
    const gx = Math.round(toPos.x / CELL);
    const gz = Math.round(toPos.z / CELL);
    if (sx === gx && sz === gz) {
      return null;
    }

    const bounds = mapBuilder.currentMap?.bounds;
    const minBoundX = bounds ? Math.floor((bounds.minX + 1.0) / CELL) : -Infinity;
    const maxBoundX = bounds ? Math.ceil((bounds.maxX - 1.0) / CELL) : Infinity;
    const minBoundZ = bounds ? Math.floor((bounds.minZ + 1.0) / CELL) : -Infinity;
    const maxBoundZ = bounds ? Math.ceil((bounds.maxZ - 1.0) / CELL) : Infinity;

    const minX = Math.max(minBoundX, Math.min(sx, gx) - 16);
    const maxX = Math.min(maxBoundX, Math.max(sx, gx) + 16);
    const minZ = Math.max(minBoundZ, Math.min(sz, gz) - 16);
    const maxZ = Math.min(maxBoundZ, Math.max(sz, gz) + 16);

    const key = (cx, cz) => `${cx},${cz}`;
    const startKey = key(sx, sz);

    const gScore = new Map([[startKey, 0]]);
    const fScore = new Map([[startKey, Math.hypot(gx - sx, gz - sz)]]);
    const floorMap = new Map([[startKey, fromPos.y || 0]]);
    const cameFrom = new Map();
    const coordMap = new Map([[startKey, [sx, sz]]]);
    const open = new Set([startKey]);
    const closed = new Set();

    const dirs = [
      [1, 0, 1],
      [-1, 0, 1],
      [0, 1, 1],
      [0, -1, 1],
      [1, 1, 1.414],
      [1, -1, 1.414],
      [-1, 1, 1.414],
      [-1, -1, 1.414],
    ];

    let expansions = 0;
    const MAX_EXPANSIONS = 480;
    let reachedKey = null;

    while (open.size > 0 && expansions < MAX_EXPANSIONS) {
      expansions++;
      let curKey = null;
      let bestF = Infinity;
      for (const k of open) {
        const f = fScore.get(k) ?? Infinity;
        if (f < bestF) {
          bestF = f;
          curKey = k;
        }
      }
      if (!curKey) {
        break;
      }

      const [cx, cz] = coordMap.get(curKey);
      const curY = floorMap.get(curKey) ?? 0;

      if (
        Math.abs(cx - gx) <= 1 &&
        Math.abs(cz - gz) <= 1 &&
        Math.abs(curY - (toPos.y || 0)) < 1.45
      ) {
        reachedKey = curKey;
        break;
      }

      open.delete(curKey);
      closed.add(curKey);
      const curG = gScore.get(curKey) ?? Infinity;

      for (const [dx, dz, stepCost] of dirs) {
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < minX || nx > maxX || nz < minZ || nz > maxZ) {
          continue;
        }
        const nKey = key(nx, nz);
        if (closed.has(nKey)) {
          continue;
        }

        const wx = nx * CELL;
        const wz = nz * CELL;
        const midX = (cx * CELL + wx) * 0.5;
        const midZ = (cz * CELL + wz) * 0.5;
        const midY = mapBuilder.getFloorHeightAt(midX, midZ, curY, PHYSICS.STEP_HEIGHT);
        const ny = mapBuilder.getFloorHeightAt(wx, wz, midY, PHYSICS.STEP_HEIGHT);
        const stepDist = stepCost * CELL;
        if (ny > curY + PHYSICS.STEP_HEIGHT + stepDist * 0.55) {
          continue;
        }
        if (!this._isPointClear(wx, ny, wz, mapBuilder, PHYSICS.PLAYER_RADIUS + 0.08)) {
          continue;
        }

        // Prevent corner clipping on diagonal steps
        if (dx !== 0 && dz !== 0) {
          const ax = (cx + dx) * CELL;
          const az = cz * CELL;
          const bx = cx * CELL;
          const bz = (cz + dz) * CELL;
          const ay = mapBuilder.getFloorHeightAt(ax, az, curY, PHYSICS.STEP_HEIGHT);
          const by = mapBuilder.getFloorHeightAt(bx, bz, curY, PHYSICS.STEP_HEIGHT);
          if (
            !this._isPointClear(ax, ay, az, mapBuilder, PHYSICS.PLAYER_RADIUS) ||
            !this._isPointClear(bx, by, bz, mapBuilder, PHYSICS.PLAYER_RADIUS)
          ) {
            continue;
          }
        }

        const tentG = curG + stepCost;
        if (tentG < (gScore.get(nKey) ?? Infinity)) {
          cameFrom.set(nKey, curKey);
          coordMap.set(nKey, [nx, nz]);
          floorMap.set(nKey, ny);
          gScore.set(nKey, tentG);
          fScore.set(nKey, tentG + Math.hypot(gx - nx, gz - nz));
          open.add(nKey);
        }
      }
    }

    if (!reachedKey) {
      return null;
    }

    // Reconstruct raw grid centers
    const rawPts = [];
    let trace = reachedKey;
    while (trace && trace !== startKey) {
      const [rx, rz] = coordMap.get(trace);
      rawPts.push({
        x: rx * CELL,
        y: floorMap.get(trace) ?? 0,
        z: rz * CELL,
        isLocalBypass: true,
      });
      trace = cameFrom.get(trace);
    }
    rawPts.reverse();
    if (rawPts.length === 0) {
      return null;
    }

    // String-pull smoothing so bots take clean straight diagonal lines around corners
    const smoothed = [];
    let anchor = { x: fromPos.x, y: fromPos.y || 0, z: fromPos.z };
    let idx = 0;
    while (idx < rawPts.length) {
      let farthest = idx;
      for (let j = rawPts.length - 1; j > idx; j--) {
        if (
          Math.abs(rawPts[j].y - anchor.y) < 0.8 &&
          this._isSegmentClear(anchor, rawPts[j], mapBuilder)
        ) {
          farthest = j;
          break;
        }
      }
      smoothed.push(rawPts[farthest]);
      anchor = rawPts[farthest];
      idx = farthest + 1;
    }

    return smoothed;
  }

  /**
   * Feeler-based obstacle-sliding steering + friendly bot separation.
   */
  _computeSteeredDirection(bot, desiredX, desiredZ, mapBuilder, keepElevated = false) {
    const baseY = bot.position.y;
    const probeClear = (ux, uz, dist) => {
      const px = bot.position.x + ux * dist;
      const pz = bot.position.z + uz * dist;
      const py = mapBuilder.getFloorHeightAt(px, pz, baseY, PHYSICS.STEP_HEIGHT);
      if (py > baseY + PHYSICS.STEP_HEIGHT + 0.35) {
        return false;
      }
      if (keepElevated && py < baseY - 0.6) {
        return false;
      }
      return this._isPointClear(px, py, pz, mapBuilder, PHYSICS.PLAYER_RADIUS * 0.98);
    };

    let steerX = desiredX;
    let steerZ = desiredZ;

    const straightClearNear = probeClear(desiredX, desiredZ, 0.72);
    const straightClearFar = straightClearNear && probeClear(desiredX, desiredZ, 1.45);

    if (!straightClearFar) {
      let bestScore = -Infinity;
      let bestX = desiredX;
      let bestZ = desiredZ;
      let bestAng = 0;

      for (const ang of STEER_CANDIDATE_ANGLES) {
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);
        const cx = desiredX * cosA - desiredZ * sinA;
        const cz = desiredX * sinA + desiredZ * cosA;

        let clearProbes = 0;
        if (probeClear(cx, cz, 0.65)) {
          clearProbes++;
          if (probeClear(cx, cz, 1.3)) {
            clearProbes++;
            if (probeClear(cx, cz, 2.05)) {
              clearProbes++;
            }
          }
        }

        const align = cx * desiredX + cz * desiredZ;
        const sideSign = ang === 0 ? 0 : Math.sign(ang);
        const commitBonus = bot.avoidTimer > 0 && sideSign === bot.avoidSide ? 1.45 : 0;
        const score = clearProbes * 2.3 + align * 1.4 + commitBonus;

        if (score > bestScore) {
          bestScore = score;
          bestX = cx;
          bestZ = cz;
          bestAng = ang;
        }
      }

      steerX = bestX;
      steerZ = bestZ;
      if (Math.abs(bestAng) > 0.25) {
        bot.avoidSide = Math.sign(bestAng);
        bot.avoidTimer = 0.85;
      }
    }

    // Gentle separation from nearby living bots so teammates don't jam doorways
    let sepX = 0;
    let sepZ = 0;
    const minSep = 0.95;
    for (const other of this.bots) {
      if (!other.alive || other.id === bot.id) {
        continue;
      }
      const ox = bot.position.x - other.position.x;
      const oz = bot.position.z - other.position.z;
      const dSq = ox * ox + oz * oz;
      if (dSq > 0.0001 && dSq < minSep * minSep) {
        const d = Math.sqrt(dSq);
        const weight = ((minSep - d) / minSep) * 0.65;
        sepX += (ox / d) * weight;
        sepZ += (oz / d) * weight;
      }
    }

    const totalX = steerX + sepX;
    const totalZ = steerZ + sepZ;
    const mag = Math.hypot(totalX, totalZ);
    if (mag > 0.001) {
      const ux = totalX / mag;
      const uz = totalZ / mag;
      if (keepElevated && !probeClear(ux, uz, 0.55)) {
        return { x: steerX, z: steerZ };
      }
      return { x: ux, z: uz };
    }
    return { x: desiredX, z: desiredZ };
  }

  /**
   * Multi-stage stuck recovery:
   * 1) Pick a verified-clear lateral detour target around the blocker toward the next waypoint.
   * 2) On repeated stuck, temporarily penalize the jammed waypoint & advance/repath cleanly.
   */
  _recoverFromStuck(bot, currentWp, mapBuilder) {
    bot.stuckTimer = 0;
    bot.stuckCount += 1;
    bot.progressCheckPos.copy(bot.position);

    // First try local A* bypass around the obstacle toward the waypoint (or next waypoint)
    const targetForBypass =
      bot.stuckCount >= 2 && bot.pathIndex + 1 < bot.path.length
        ? bot.path[bot.pathIndex + 1]
        : currentWp;
    const bypass = this._findLocalBypass(bot.position, targetForBypass, mapBuilder);
    if (bypass && bypass.length > 0) {
      if (bot.stuckCount >= 2 && bot.pathIndex + 1 < bot.path.length) {
        bot.pathIndex++;
      }
      bot.path.splice(bot.pathIndex, 0, ...bypass);
      bot.detourTarget = null;
      bot.detourTimer = 0;
      bot.bestWpDist = Infinity;
      if (bot.stuckCount >= 2 && currentWp.id) {
        bot.blockedWaypoints.set(currentWp.id, 6.0);
        bot.stuckCount = 0;
      }
      return;
    }

    const dx = currentWp.x - bot.position.x;
    const dz = currentWp.z - bot.position.z;
    const dist = Math.max(0.01, Math.hypot(dx, dz));
    const fwdX = dx / dist;
    const fwdZ = dz / dist;
    const perpX = -fwdZ;
    const perpZ = fwdX;

    // Pick whichever lateral side has more open floor clearance (preferring corners that open onto currentWp!)
    let bestDetour = null;
    let bestClearance = -1;
    const sideOrder = [bot.avoidSide, -bot.avoidSide];
    for (const side of sideOrder) {
      for (const lateralDist of [2.2, 3.8, 5.6, 7.5]) {
        for (const fwdDist of [1.2, 0.0, -1.2]) {
          const tx = bot.position.x + perpX * side * lateralDist + fwdX * fwdDist;
          const tz = bot.position.z + perpZ * side * lateralDist + fwdZ * fwdDist;
          const ty = mapBuilder.getFloorHeightAt(tx, tz, bot.position.y, PHYSICS.STEP_HEIGHT);
          if (Math.abs(ty - bot.position.y) > 1.25) {
            continue;
          }
          if (this._isPointClear(tx, ty, tz, mapBuilder, PHYSICS.PLAYER_RADIUS + 0.14)) {
            const candidate = { x: tx, y: ty, z: tz };
            const segClear = this._isSegmentClear(bot.position, candidate, mapBuilder);
            const opensToTarget =
              segClear && this._isSegmentClear(candidate, currentWp, mapBuilder);
            const score =
              (segClear ? 5 : 1) +
              (opensToTarget ? 4.5 : 0) +
              (fwdDist > 0 ? 1.2 : 0) +
              (side === bot.avoidSide ? 0.3 : 0);
            if (score > bestClearance) {
              bestClearance = score;
              bestDetour = { x: tx, y: ty, z: tz, side };
            }
          }
        }
      }
    }

    if (bestDetour) {
      bot.detourTarget = { x: bestDetour.x, y: bestDetour.y, z: bestDetour.z };
      bot.detourTimer = 1.85;
      bot.avoidSide = bestDetour.side;
      bot.avoidTimer = 1.65;
    } else {
      bot.avoidSide = -bot.avoidSide;
      bot.avoidTimer = 1.1;
    }

    if (bot.stuckCount >= 2) {
      if (currentWp.id) {
        bot.blockedWaypoints.set(currentWp.id, 6.0);
      }
      if (bot.pathIndex + 1 < bot.path.length) {
        bot.pathIndex++;
      } else {
        bot.path = [];
        bot.repathTimer = 0;
      }
      bot.stuckCount = 0;
    }
  }

  /**
   * Horizontal collision resolution with smooth X/Z axis wall-sliding so bots
   * never snag on crate corners or doorway jambs, and optional ledge-drop guard
   * so combat strafing / elevated traversal never steps off Catwalk or platforms.
   */
  _moveBot(bot, vx, vz, dt, mapBuilder, audio, preventLedgeDrop = false) {
    const prevX = bot.position.x;
    const prevY = bot.position.y;
    const prevZ = bot.position.z;
    const stepX = vx * dt;
    const stepZ = vz * dt;
    const intendedDist = Math.hypot(stepX, stepZ);

    const isSafeFloor = (p) => {
      if (!preventLedgeDrop || prevY < 0.6) {
        return true;
      }
      const nextY = mapBuilder.getFloorHeightAt(p.x, p.z, prevY, PHYSICS.STEP_HEIGHT);
      return nextY >= prevY - 0.6;
    };

    // Primary combined move
    const tryMove = (tx, tz) => {
      const p = new THREE.Vector3(tx, prevY, tz);
      mapBuilder.resolveHorizontalCollision(
        p,
        PHYSICS.PLAYER_RADIUS,
        PHYSICS.PLAYER_HEIGHT_STAND,
        PHYSICS.STEP_HEIGHT
      );
      return p;
    };

    let bestPos = tryMove(prevX + stepX, prevZ + stepZ);
    let bestSafe = isSafeFloor(bestPos);
    let bestMoved = bestSafe ? Math.hypot(bestPos.x - prevX, bestPos.z - prevZ) : -1;

    // If blocked against a wall/corner or about to step off a ledge, test pure X-slide and Z-slide
    if (!bestSafe || (intendedDist > 0.004 && bestMoved < intendedDist * 0.45)) {
      const slideX = tryMove(prevX + stepX, prevZ);
      const slideZ = tryMove(prevX, prevZ + stepZ);
      const movedX = isSafeFloor(slideX) ? Math.hypot(slideX.x - prevX, slideX.z - prevZ) : -1;
      const movedZ = isSafeFloor(slideZ) ? Math.hypot(slideZ.x - prevX, slideZ.z - prevZ) : -1;

      if (movedX > bestMoved) {
        bestPos = slideX;
        bestMoved = movedX;
        bestSafe = true;
      }
      if (movedZ > bestMoved) {
        bestPos = slideZ;
        bestMoved = movedZ;
        bestSafe = true;
      }
    }

    if (!bestSafe) {
      // Hold position on the ledge and reverse strafe direction back onto the platform!
      bot.strafeDir = -bot.strafeDir;
      bot.speed = 0;
      return;
    }

    bot.position.x = bestPos.x;
    bot.position.z = bestPos.z;

    const floorY = mapBuilder.getFloorHeightAt(
      bot.position.x,
      bot.position.z,
      prevY,
      PHYSICS.STEP_HEIGHT
    );
    bot.position.y += (floorY - bot.position.y) * Math.min(1, dt * 22);

    const moved = Math.hypot(bot.position.x - prevX, bot.position.z - prevZ);
    bot.speed = moved / Math.max(0.001, dt);

    // Spatial bot footsteps
    if (moved > 0.01 && !bot.isCrouching) {
      bot.footstepDist += moved;
      if (bot.footstepDist >= 2.5) {
        bot.footstepDist = 0;
        audio?.playFootstep?.(mapBuilder.currentMap?.theme?.surfaceType || 'sand', bot.position);
      }
    }
  }
}
