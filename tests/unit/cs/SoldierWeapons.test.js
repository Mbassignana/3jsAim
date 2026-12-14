import * as THREE from 'three';
import { describe, it, expect, vi } from 'vitest';

import { GAME_MODE, HITBOX_ZONE, TEAM } from '@/cs/constants.js';
import { CSGame } from '@/cs/CSGame.js';
import { BOMB_STATE, BombSystem } from '@/cs/entities/BombSystem.js';
import { BotAgent, BotManager } from '@/cs/entities/BotAI.js';
import { SoldierModel, THIRD_PERSON_WEAPON_IDS } from '@/cs/entities/SoldierModel.js';
import { LanClient } from '@/cs/net/LanClient.js';
import { WEAPONS } from '@/cs/weapons/WeaponCatalog.js';

const ALL_WEAPON_IDS = Object.keys(WEAPONS);

const EXPECTED_STANCE_BY_WEAPON = {
  ak47: 'rifle',
  m4a4: 'rifle',
  m4a1s: 'rifle',
  famas: 'rifle',
  galil: 'rifle',
  awp: 'rifle',
  ssg08: 'rifle',
  mp9: 'rifle',
  mac10: 'rifle',
  p90: 'rifle',
  nova: 'rifle',
  usps: 'pistol',
  glock: 'pistol',
  p250: 'pistol',
  deagle: 'pistol',
  knife: 'melee',
  smoke: 'grenade',
  flashbang: 'grenade',
  hegrenade: 'grenade',
  molotov: 'grenade',
  c4: 'c4',
};

const NO_FLASH_WEAPONS = ['knife', 'smoke', 'flashbang', 'hegrenade', 'molotov', 'c4'];

function assertNoBoxGeometryAndNoNaN(root) {
  let meshCount = 0;
  let badVertCount = 0;
  let badNormCount = 0;
  let boxGeoCount = 0;

  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) {
      return;
    }
    meshCount++;
    if (obj.geometry.type === 'BoxGeometry' || obj.geometry instanceof THREE.BoxGeometry) {
      boxGeoCount++;
    }

    const pos = obj.geometry.attributes?.position;
    expect(pos).toBeDefined();
    expect(pos.count).toBeGreaterThan(0);
    for (let i = 0; i < pos.count; i++) {
      if (
        !Number.isFinite(pos.getX(i)) ||
        !Number.isFinite(pos.getY(i)) ||
        !Number.isFinite(pos.getZ(i))
      ) {
        badVertCount++;
      }
    }

    const norm = obj.geometry.attributes?.normal;
    if (norm) {
      for (let i = 0; i < norm.count; i++) {
        if (
          !Number.isFinite(norm.getX(i)) ||
          !Number.isFinite(norm.getY(i)) ||
          !Number.isFinite(norm.getZ(i))
        ) {
          badNormCount++;
        }
      }
    }
  });
  expect(meshCount).toBeGreaterThan(0);
  expect(boxGeoCount).toBe(0);
  expect(badVertCount).toBe(0);
  expect(badNormCount).toBe(0);
}

describe('SoldierModel Sculpted 21-Weapon Third-Person Arsenal & Stances', () => {
  it('supports every single weapon in WEAPONS (all 21) with 0 BoxGeometry, 0 NaN vertices, and intact hitboxes', () => {
    expect(ALL_WEAPON_IDS.length).toBe(21);
    expect(new Set(THIRD_PERSON_WEAPON_IDS)).toEqual(new Set(ALL_WEAPON_IDS));

    for (const team of [TEAM.CT, TEAM.T]) {
      const model = new SoldierModel(`test_${team}`, team, false);
      const initialHitboxCount = model.hitboxMeshes.length;
      const initialHitboxZones = new Set(model.hitboxMeshes.map((m) => m.userData.hitboxZone));

      expect(initialHitboxZones.has(HITBOX_ZONE.HEAD)).toBe(true);
      expect(initialHitboxZones.has(HITBOX_ZONE.CHEST)).toBe(true);
      expect(initialHitboxZones.has(HITBOX_ZONE.STOMACH)).toBe(true);
      expect(initialHitboxZones.has(HITBOX_ZONE.LIMB)).toBe(true);

      for (const id of ALL_WEAPON_IDS) {
        model.setWeapon(id);
        expect(model.currentWeaponId).toBe(id);
        expect(model.currentStance).toBe(EXPECTED_STANCE_BY_WEAPON[id]);
        expect(model.weaponHolder.children.length).toBe(1);

        // Idempotent no-op keeps exact same group reference
        const activeChild = model.weaponHolder.children[0];
        model.setWeapon(id);
        expect(model.weaponHolder.children[0]).toBe(activeChild);

        // Verify 0 BoxGeometry & 0 NaN vertices across entire soldier + active weapon
        assertNoBoxGeometryAndNoNaN(model.group);

        // Hitboxes stay 100% intact across all weapon swaps
        expect(model.hitboxMeshes.length).toBe(initialHitboxCount);

        // Update tick runs cleanly (including Molotov flicker & C4 blinking LED)
        model.update(0.016, { speed: 2.0, aimPitch: 0.12 });
      }

      model.dispose();
    }
  });

  it('applies distinct arm & weapon poses for all 5 stances (rifle, pistol, melee, grenade, c4)', () => {
    const model = new SoldierModel('pose_test', TEAM.T, false);
    const sampleByStance = {
      rifle: 'ak47',
      pistol: 'deagle',
      melee: 'knife',
      grenade: 'molotov',
      c4: 'c4',
    };

    const signatures = new Map();
    for (const [stance, weaponId] of Object.entries(sampleByStance)) {
      model.setWeapon(weaponId);
      expect(model.currentStance).toBe(stance);

      const sig = [
        model._armRig.leftGlove.position.x.toFixed(3),
        model._armRig.leftGlove.position.y.toFixed(3),
        model._armRig.leftGlove.position.z.toFixed(3),
        model._armRig.rightGlove.position.x.toFixed(3),
        model._armRig.rightGlove.position.y.toFixed(3),
        model._armRig.rightGlove.position.z.toFixed(3),
        model.rifleGroup.position.x.toFixed(3),
        model.rifleGroup.position.y.toFixed(3),
        model.rifleGroup.position.z.toFixed(3),
      ].join('|');
      signatures.set(stance, sig);
    }

    // All 5 stances must produce unique arm/hand/weapon poses
    expect(new Set(signatures.values()).size).toBe(5);
    model.dispose();
  });

  it('positions muzzleFlashGroup accurately per barrel length and suppresses/disables flash appropriately', () => {
    const model = new SoldierModel('muzzle_test', TEAM.CT, false);

    const getMuzzleZ = (id) => {
      model.setWeapon(id);
      return model.muzzleFlashGroup.position.z;
    };

    // Longer barrels extend further forward along -Z
    expect(getMuzzleZ('awp')).toBeLessThan(getMuzzleZ('ak47'));
    expect(getMuzzleZ('ssg08')).toBeLessThan(getMuzzleZ('m4a4'));
    expect(getMuzzleZ('m4a1s')).toBeLessThan(getMuzzleZ('m4a4')); // suppressor extends barrel
    expect(getMuzzleZ('ak47')).toBeLessThan(getMuzzleZ('mp9'));
    expect(getMuzzleZ('usps')).toBeLessThan(getMuzzleZ('glock')); // suppressor extends pistol
    expect(getMuzzleZ('deagle')).toBeLessThan(getMuzzleZ('p250'));

    // Non-firearms disable muzzle flash completely
    for (const id of NO_FLASH_WEAPONS) {
      model.setWeapon(id);
      model.triggerMuzzleFlash();
      expect(model.muzzleFlashGroup.visible).toBe(false);
    }

    // Suppressed firearms show a compact subtle flash strictly smaller than unsuppressed rifles & heavy weapons
    model.setWeapon('m4a1s');
    model.triggerMuzzleFlash();
    expect(model.muzzleFlashGroup.visible).toBe(true);
    const suppressedScale = model.muzzleFlashGroup.scale.x;

    model.setWeapon('ak47');
    model.triggerMuzzleFlash();
    expect(model.muzzleFlashGroup.visible).toBe(true);
    const rifleScale = model.muzzleFlashGroup.scale.x;

    model.setWeapon('awp');
    model.triggerMuzzleFlash();
    expect(model.muzzleFlashGroup.visible).toBe(true);
    const sniperScale = model.muzzleFlashGroup.scale.x;

    expect(suppressedScale).toBeLessThan(rifleScale);
    expect(rifleScale).toBeLessThan(sniperScale);

    // Hides duplicate back C4 pack when operator cradles C4 in hands, restores when switching back
    model.setWeapon('ak47');
    model.setHasBomb(true);
    expect(model.c4Mesh.visible).toBe(true);
    model.setWeapon('c4');
    expect(model.c4Mesh.visible).toBe(false);
    model.setWeapon('ak47');
    expect(model.c4Mesh.visible).toBe(true);

    model.dispose();
  });

  it('reuses shared cached geometries & PBR materials across soldiers and preserves them after one disposes', () => {
    const modelA = new SoldierModel('shared_a', TEAM.CT, false);
    const modelB = new SoldierModel('shared_b', TEAM.T, false);

    modelA.setWeapon('awp');
    modelB.setWeapon('awp');

    const meshesA = [];
    const meshesB = [];
    modelA.weaponHolder.traverse((o) => {
      if (o.isMesh) {
        meshesA.push(o);
      }
    });
    modelB.weaponHolder.traverse((o) => {
      if (o.isMesh) {
        meshesB.push(o);
      }
    });

    expect(meshesA.length).toBeGreaterThan(3);
    expect(meshesA.length).toBe(meshesB.length);
    for (let i = 0; i < meshesA.length; i++) {
      expect(meshesA[i].geometry).toBe(meshesB[i].geometry);
      expect(meshesA[i].material).toBe(meshesB[i].material);
    }

    // Disposing modelA must NOT dispose shared weapon geometries or materials used by modelB
    const matDisposeSpy = vi.spyOn(meshesB[0].material, 'dispose');
    const geoDisposeSpy = vi.spyOn(meshesB[0].geometry, 'dispose');
    modelA.dispose();
    expect(matDisposeSpy).not.toHaveBeenCalled();
    expect(geoDisposeSpy).not.toHaveBeenCalled();

    matDisposeSpy.mockRestore();
    geoDisposeSpy.mockRestore();
    modelB.dispose();
  });
});

describe('BotAgent & BotManager Equipped Weapon Sync', () => {
  it('syncs bot.model.currentWeaponId on construction, spawnAt, and buyEquipment across economy tiers', () => {
    const scene = new THREE.Scene();
    const ctBot = new BotAgent({ id: 'bot_ct_0', name: 'Bot_Vanguard', team: TEAM.CT, scene });
    const tBot = new BotAgent({ id: 'bot_t_0', name: 'Bot_Raider', team: TEAM.T, scene });

    expect(ctBot.model.currentWeaponId).toBe('usps');
    expect(tBot.model.currentWeaponId).toBe('glock');

    // Full-buy Competitive round
    ctBot.money = 5000;
    ctBot.buyEquipment(3, false);
    expect(ctBot.model.currentWeaponId).toBe(ctBot.weaponId);
    expect(['m4a4', 'm4a1s', 'awp']).toContain(ctBot.model.currentWeaponId);

    // Force-buy round
    tBot.money = 2400;
    tBot.buyEquipment(2, false);
    expect(tBot.model.currentWeaponId).toBe(tBot.weaponId);
    expect(['galil', 'mac10', 'nova']).toContain(tBot.model.currentWeaponId);

    // Deathmatch buy
    tBot.buyEquipment(2, true);
    expect(tBot.model.currentWeaponId).toBe(tBot.weaponId);

    // Fresh pistol-reset spawnAt reverts weapon and syncs model
    ctBot.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 }, false);
    expect(ctBot.weaponId).toBe('usps');
    expect(ctBot.model.currentWeaponId).toBe('usps');

    // Survivor spawnAt (keepGear = true) keeps weapon synced
    tBot.weaponId = 'ak47';
    tBot.spawnAt({ x: 2, y: 0, z: 2, yaw: 0 }, true);
    expect(tBot.model.currentWeaponId).toBe('ak47');

    ctBot.model.dispose();
    tBot.model.dispose();
  });

  it('shows Satchel C4 in a planting T carrier hands during active plant and restores primary gun afterward', () => {
    const scene = new THREE.Scene();
    const manager = new BotManager(scene);
    const carrier = new BotAgent({ id: 'bot_t_0', name: 'Bot_Planter', team: TEAM.T, scene });
    carrier.weaponId = 'ak47';
    carrier.spawnAt({ x: 10, y: 0, z: 10, yaw: 0 }, true);
    manager.bots.push(carrier);

    const bomb = new BombSystem(scene, null);
    bomb.reset(carrier.id);

    const siteA = { id: 'A', x: 10, y: 0, z: 10, radius: 5 };
    const flatMap = {
      currentMap: {
        bounds: { minX: -40, maxX: 40, minZ: -40, maxZ: 40 },
        bombsites: { A: siteA, B: { id: 'B', x: -20, y: 0, z: -20, radius: 5 } },
        waypoints: [],
      },
      colliders: [],
      worldMeshes: [],
      waypointMap: new Map(),
      getBombsiteAt: (pos) => (Math.hypot(pos.x - 10, pos.z - 10) <= 5 ? siteA : null),
      getFloorHeightAt: () => 0,
      resolveHorizontalCollision: () => {},
      findPath: () => [],
    };

    const context = {
      frozen: false,
      isDeathmatch: false,
      roundEnded: false,
      canPlant: true,
      canDefuse: false,
      mapBuilder: flatMap,
      effects: { isLineBlockedBySmoke: () => false },
      bombSystem: bomb,
      audio: null,
      playerActor: null,
      onBotBombPlanted: vi.fn(),
    };

    // Start planting (0.5s < 3.0s plant time) -> must cradle C4 in hands!
    manager.update(0.5, context);
    expect(bomb.plantingEntityId).toBe(carrier.id);
    expect(carrier.model.currentWeaponId).toBe('c4');
    expect(carrier.model.currentStance).toBe('c4');

    // Finish planting -> switches immediately back to Korsak-47 (ak47)!
    for (let i = 0; i < 10; i++) {
      manager.update(0.4, context);
    }
    expect(bomb.state).toBe(BOMB_STATE.PLANTED);
    expect(context.onBotBombPlanted).toHaveBeenCalledTimes(1);
    expect(carrier.model.currentWeaponId).toBe('ak47');
    expect(carrier.model.currentStance).toBe('rifle');

    // Also verifies external weaponId updates sync on next BotManager.update tick (even when frozen)
    carrier.weaponId = 'awp';
    manager.update(0.05, { ...context, frozen: true });
    expect(carrier.model.currentWeaponId).toBe('awp');

    manager.clear();
  });
});

describe('CSGame Bot Arms Race & Halftime Weapon Sync', () => {
  it('syncs bot weapon model on Arms Race tier-up and restores weapon + ally state after halftime swap', () => {
    const scene = new THREE.Scene();
    const bot = new BotAgent({ id: 'bot_ct_0', name: 'Bot_One', team: TEAM.CT, scene });
    bot.weaponId = 'awp';
    bot.model.setWeapon('awp');
    bot.model.setIsAlly(true);

    const lanSetLocalTeam = vi.fn();
    const mockGame = {
      scene,
      selectedMode: GAME_MODE.ARMS_RACE,
      player: { id: 'player', name: 'Player', team: TEAM.CT, kills: 0, headshots: 0 },
      viewmodel: { setTeam: vi.fn() },
      lan: { setLocalTeam: lanSetLocalTeam },
      bots: { bots: [bot] },
      economy: { resetMatch: vi.fn(), addMoney: vi.fn() },
      droppedWeapons: { dropWeapon: vi.fn() },
      bomb: { state: BOMB_STATE.CARRIED, carrierId: null, dropAt: vi.fn() },
      hud: { showBanner: vi.fn(), addKillfeed: vi.fn() },
      audio: { announce: vi.fn(), playBuyItem: vi.fn() },
      match: {
        recordKill: () => null,
        advanceArmsRace: () => ({ upgraded: true, won: false, weaponId: 'knife' }),
      },
      _prewarmShaders: vi.fn(),
    };

    // Arms Race tier-up updates killer.model to Talon Blade ('knife')
    const victim = {
      id: 'bot_t_0',
      name: 'Bot_Two',
      team: TEAM.T,
      weaponId: 'glock',
      position: new THREE.Vector3(),
    };
    CSGame.prototype._onActorKilled.call(mockGame, {
      killer: bot,
      victim,
      weaponDef: WEAPONS.awp,
      isHeadshot: false,
      isWallbang: false,
      isNoScope: false,
    });
    expect(bot.weaponId).toBe('knife');
    expect(bot.model.currentWeaponId).toBe('knife');

    // Halftime swap rebuilds bot model in new team uniform and preserves equipped weapon + ally marker + LAN localTeam
    CSGame.prototype._swapHalftimeTeams.call(mockGame);
    expect(mockGame.player.team).toBe(TEAM.T);
    expect(bot.team).toBe(TEAM.T);
    expect(bot.model.currentWeaponId).toBe('knife');
    expect(bot.model.isAlly).toBe(true);
    expect(lanSetLocalTeam).toHaveBeenCalledWith(TEAM.T);

    bot.model.dispose();
  });
});

describe('LanClient Remote Player Weapon, Stance & Muzzle Flash Sync', () => {
  it('syncs remote peer weapons on welcome, peer_join, peer_state switches, and fires muzzle flash on peer_shoot', () => {
    const scene = new THREE.Scene();
    const lan = new LanClient(scene);
    lan.setLocalTeam(TEAM.CT);

    // 1. Welcome snapshot spawns existing remote peer holding exact weapon & ally chevron
    lan._handleMessage({
      type: 'welcome',
      id: 'p_local',
      team: TEAM.CT,
      peers: [
        {
          id: 'p_ally',
          name: 'Wingman',
          team: TEAM.CT,
          weaponId: 'usps',
          pos: { x: 2, y: 0, z: -4 },
          yaw: 0.5,
          hp: 100,
          alive: true,
        },
        {
          id: 'p_enemy',
          name: 'Rival',
          team: TEAM.T,
          weaponId: 'ak47',
          pos: { x: -6, y: 0, z: -12 },
          yaw: 0,
          hp: 100,
          alive: true,
        },
      ],
    });

    const ally = lan.getPeerById('p_ally');
    const enemy = lan.getPeerById('p_enemy');
    expect(ally).not.toBeNull();
    expect(enemy).not.toBeNull();
    expect(ally.weaponId).toBe('usps');
    expect(ally.model.currentWeaponId).toBe('usps');
    expect(ally.model.currentStance).toBe('pistol');
    expect(ally.model.isAlly).toBe(true);

    expect(enemy.weaponId).toBe('ak47');
    expect(enemy.model.currentWeaponId).toBe('ak47');
    expect(enemy.model.isAlly).toBe(false);

    // 2. Remote player cycles weapons via peer_state: usps -> awp -> knife -> molotov -> c4
    const sequence = [
      ['awp', 'rifle'],
      ['knife', 'melee'],
      ['molotov', 'grenade'],
      ['c4', 'c4'],
    ];
    for (const [weaponId, expectedStance] of sequence) {
      lan._handleMessage({
        type: 'peer_state',
        id: 'p_ally',
        name: 'Wingman',
        team: TEAM.CT,
        pos: { x: 3, y: 0, z: -5 },
        yaw: 0.7,
        pitch: 0.1,
        weaponId,
        hp: 100,
        alive: true,
      });
      expect(ally.weaponId).toBe(weaponId);
      expect(ally.model.currentWeaponId).toBe(weaponId);
      expect(ally.model.currentStance).toBe(expectedStance);
    }

    // 3. Remote peer shoots with Phantom-4S (m4a1s) -> syncs weapon AND triggers 3D muzzle flash!
    const flashSpy = vi.spyOn(ally.model, 'triggerMuzzleFlash');
    const onPeerShoot = vi.fn();
    lan.onPeerShoot = onPeerShoot;

    lan._handleMessage({
      type: 'peer_shoot',
      id: 'p_ally',
      weaponId: 'm4a1s',
      origin: { x: 3, y: 1.5, z: -5 },
      end: { x: 3, y: 1.5, z: -20 },
    });

    expect(ally.weaponId).toBe('m4a1s');
    expect(ally.model.currentWeaponId).toBe('m4a1s');
    expect(flashSpy).toHaveBeenCalledTimes(1);
    expect(ally.model.muzzleFlashGroup.visible).toBe(true);
    expect(onPeerShoot).toHaveBeenCalledTimes(1);

    // 4. Local team switch updates ally indicators on all connected peers
    lan.setLocalTeam(TEAM.T);
    expect(ally.model.isAlly).toBe(false);
    expect(enemy.model.isAlly).toBe(true);

    // 5. Local weapon switch transmits state packet immediately (zero 50ms wait lag)
    const sentPayloads = [];
    lan.connected = true;
    lan.ws = { readyState: 1, send: (raw) => sentPayloads.push(JSON.parse(raw)) };
    lan.update(0.01, {
      pos: { x: 0, y: 0, z: 0 },
      yaw: 0,
      pitch: 0,
      weaponId: 'deagle',
      hp: 100,
      alive: true,
    });
    expect(sentPayloads.length).toBe(1);
    expect(sentPayloads[0].type).toBe('state');
    expect(sentPayloads[0].weaponId).toBe('deagle');

    lan.disconnect();
  });
});
