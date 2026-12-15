/**
 * Comprehensive verification suite for Tactical Strike Upgrades:
 *  - SharedSim (LOS, smoke blocking, wall occlusion count, horizontal backstab, wide melee sweep, lag rewind)
 *  - RadarIntel & TacticalRadar (no AFK spawn enemy leak, no spectator leak, smoke/wall blocking, firing reveal, fading '?')
 *  - Talon Blade melee overhaul (wide cleave, wall occlusion, remote human peer backstab = 185, backstab-ready stance)
 *  - WeaponSystem & ViewmodelRenderer (alternating slashes, stab, empty slide-lock, left-hand mirror, barrel heat)
 *  - CSAudioEngine wall occlusion (BiquadFilterNode lowpass) & playKnifeHit
 *  - DamageTracker breakdown & SnapshotBuffer (~80ms WAN interpolation + teleport guard)
 *  - MapBuilder static geometry batching & grounded crate contact shadows
 *  - HUDManager DOM interactions (damage summary, killfeed badges, crosshair customizer, buy menu, scoreboard)
 */

import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

import { CSAudioEngine } from '@/cs/audio/CSAudioEngine.js';
import { DEFAULT_CS_SETTINGS, ECONOMY, GAME_MODE, ROUND_PHASE, TEAM } from '@/cs/constants.js';
import { DamageTracker } from '@/cs/core/DamageTracker.js';
import { GUNSHOT_REVEAL_SEC, LAST_KNOWN_TTL_SEC, RadarIntel } from '@/cs/core/RadarIntel.js';
import { SnapshotBuffer } from '@/cs/core/SnapshotBuffer.js';
import { CSGame } from '@/cs/CSGame.js';
import { TextureFactory } from '@/cs/engine/TextureFactory.js';
import { ViewmodelRenderer } from '@/cs/engine/ViewmodelRenderer.js';
import { BOMB_STATE } from '@/cs/entities/BombSystem.js';
import { MapBuilder } from '@/cs/maps/MapBuilder.js';
import { MAPS } from '@/cs/maps/mapsData.js';
import {
  computeBackstabCheck,
  countOccludingWalls,
  hasLineOfSight,
  recordHitboxHistory,
  resolveMeleeSweepCandidate,
  sampleHitboxHistory,
} from '@/cs/sim/SharedSim.js';
import { renderCrosshair } from '@/cs/ui/CrosshairRenderer.js';
import { HUDManager } from '@/cs/ui/HUDManager.js';
import { renderTacticalRadar } from '@/cs/ui/TacticalRadar.js';
import { WEAPON_SLOT, WEAPONS } from '@/cs/weapons/WeaponCatalog.js';
import { CSWeaponSystem } from '@/cs/weapons/WeaponSystem.js';

describe('SharedSim: LOS, Audio Occlusion, Backstab, Melee Sweep & Rewind', () => {
  it('blocks line-of-sight cleanly across solid boxes and smoke clouds', () => {
    const wall = [{ x: 0, y: 0, z: 0, w: 6, h: 4, d: 1 }];
    expect(hasLineOfSight({ x: 0, y: 1.6, z: 5 }, { x: 0, y: 1.6, z: -5 }, wall)).toBe(false);
    expect(hasLineOfSight({ x: 8, y: 1.6, z: 5 }, { x: 8, y: 1.6, z: -5 }, wall)).toBe(true);

    // Smoke cloud blocks open-air LOS
    const smokes = [{ pos: { x: 8, y: 0, z: 0 }, radius: 4.2 }];
    expect(hasLineOfSight({ x: 8, y: 1.6, z: 5 }, { x: 8, y: 1.6, z: -5 }, wall, smokes)).toBe(
      false
    );
  });

  it('counts multiple occluding masonry walls for audio muffling', () => {
    const walls = [
      { x: 0, y: 0, z: 2, w: 8, h: 4, d: 0.8 },
      { x: 0, y: 0, z: -2, w: 8, h: 4, d: 0.8 },
    ];
    expect(countOccludingWalls({ x: 0, y: 1.6, z: 6 }, { x: 0, y: 1.6, z: -6 }, walls)).toBe(2);
    expect(countOccludingWalls({ x: 0, y: 1.6, z: 6 }, { x: 0, y: 1.6, z: 4 }, walls)).toBe(0);
  });

  it('evaluates backstabs horizontally (pitch-independent) with generous rear arc', () => {
    // Target at (0, 0, 0) facing -Z (yaw = 0); attacker stands behind at (0.3, 0, 1.5)
    expect(computeBackstabCheck({ x: 0.3, z: 1.5 }, { x: 0, z: 0 }, 0, { x: 0, z: -1 })).toBe(true);
    // Attacker directly in front at (0, 0, -1.5) -> NOT a backstab
    expect(computeBackstabCheck({ x: 0, z: -1.5 }, { x: 0, z: 0 }, 0, { x: 0, z: 1 })).toBe(false);
    // Angled rear flank (~50 deg off rear centerline) still counts as backstab
    expect(computeBackstabCheck({ x: 1.0, z: 1.2 }, { x: 0, z: 0 }, 0, { x: -0.6, z: -0.8 })).toBe(
      true
    );
  });

  it('resolves wide melee sweep hits on off-center close targets while respecting walls', () => {
    const eye = { x: 0, y: 1.68, z: 0 };
    const fwd = { x: 0, y: 0, z: -1 };
    // Enemy slightly left of center at 1.9m — a 0-width laser would whiff, wide cleave connects!
    const candidates = [{ id: 'e1', pos: { x: -0.65, y: 0, z: -1.8 }, yaw: 0 }];
    const hit = resolveMeleeSweepCandidate(eye, fwd, candidates, {
      range: 2.85,
      halfAngleRad: 0.5,
      boxes: [],
    });
    expect(hit).not.toBeNull();
    expect(hit.candidate.id).toBe('e1');

    // Solid wall between eye and target blocks melee hit completely
    const blockingWall = [{ x: 0, y: 0, z: -0.9, w: 6, h: 4, d: 0.4 }];
    const blocked = resolveMeleeSweepCandidate(eye, fwd, candidates, {
      range: 2.85,
      halfAngleRad: 0.5,
      boxes: blockingWall,
    });
    expect(blocked).toBeNull();
  });

  it('records and rewinds historical hitbox positions for WAN lag compensation', () => {
    const ring = [];
    recordHitboxHistory(ring, 1000, { x: 0, y: 0, z: 0, isCrouching: false }, 350);
    recordHitboxHistory(ring, 1100, { x: 10, y: 0, z: 0, isCrouching: false }, 350);
    recordHitboxHistory(ring, 1200, { x: 20, y: 0, z: 0, isCrouching: true }, 350);

    const mid = sampleHitboxHistory(ring, 1050);
    expect(mid.x).toBeCloseTo(5, 3);
    expect(mid.isCrouching).toBe(false);

    const later = sampleHitboxHistory(ring, 1175);
    expect(later.x).toBeCloseTo(17.5, 3);
    expect(later.isCrouching).toBe(true);
  });
});

describe('RadarIntel & TacticalRadar (Zero AFK / Wall / Spectator Leaks)', () => {
  const solidWall = [{ minX: -10, maxX: 10, minY: 0, maxY: 6, minZ: -1, maxZ: 1 }];

  it('never reveals AFK enemies in spawn, enemies behind walls/smoke, or spectators', () => {
    const intel = new RadarIntel();
    const enemies = [
      { id: 'afk_spawn', team: TEAM.T, alive: true, pos: { x: 0, y: 0, z: -45 } },
      { id: 'spec_guy', team: TEAM.SPECTATOR, alive: true, pos: { x: 0, y: 0, z: 4 } },
      { id: 'hidden_smoke', team: TEAM.T, alive: true, pos: { x: 0, y: 0, z: 14 } },
    ];
    const smokes = [{ pos: { x: 0, y: 0, z: 9 }, radius: 4.5 }];

    intel.update({
      nowSec: 10,
      localTeam: TEAM.CT,
      localAlive: true,
      localEye: { x: 0, y: 1.68, z: 5 },
      allies: [],
      enemies,
      mapBoxes: solidWall,
      smokes,
      force: true,
    });

    expect(intel.getContacts(10)).toHaveLength(0);
  });

  it('reveals enemies on LOS, retains fading ? marker after LOS breaks, and respects suppressors', () => {
    const intel = new RadarIntel();
    const enemy = { id: 'e_visible', team: TEAM.T, alive: true, pos: { x: 0, y: 0, z: 12 } };

    // 1. Direct unobstructed LOS -> visible immediately
    intel.update({
      nowSec: 10,
      localTeam: TEAM.CT,
      localAlive: true,
      localEye: { x: 0, y: 1.68, z: 5 },
      allies: [],
      enemies: [enemy],
      mapBoxes: solidWall,
      smokes: [],
      force: true,
    });
    let contacts = intel.getContacts(10);
    expect(contacts).toHaveLength(1);
    expect(contacts[0].state).toBe('visible');

    // 2. Enemy ducks behind solid wall -> transitions to fading '?' last_known marker
    enemy.pos = { x: 0, y: 0, z: -12 };
    intel.update({
      nowSec: 11.5,
      localTeam: TEAM.CT,
      localAlive: true,
      localEye: { x: 0, y: 1.68, z: 5 },
      allies: [],
      enemies: [enemy],
      mapBoxes: solidWall,
      smokes: [],
      force: true,
    });
    contacts = intel.getContacts(11.5);
    expect(contacts).toHaveLength(1);
    expect(contacts[0].state).toBe('last_known');
    expect(contacts[0].fade).toBeLessThan(1);
    expect(contacts[0].z).toBe(12); // stays at last-seen coordinate, NOT live position behind wall!

    // 3. Past LAST_KNOWN_TTL_SEC -> disappears completely
    intel.update({
      nowSec: 10 + LAST_KNOWN_TTL_SEC + 0.5,
      localTeam: TEAM.CT,
      localAlive: true,
      localEye: { x: 0, y: 1.68, z: 5 },
      allies: [],
      enemies: [enemy],
      mapBoxes: solidWall,
      smokes: [],
      force: true,
    });
    expect(intel.getContacts(10 + LAST_KNOWN_TTL_SEC + 0.5)).toHaveLength(0);

    // 4. Suppressed gunfire behind wall stays hidden; unsuppressed reveals briefly
    intel.recordGunshot(enemy.id, enemy.pos, 20, { suppressed: true, team: TEAM.T });
    expect(intel.getContacts(20)).toHaveLength(0);

    intel.recordGunshot(enemy.id, enemy.pos, 21, { suppressed: false, team: TEAM.T });
    intel.update({
      nowSec: 21.3,
      localTeam: TEAM.CT,
      localAlive: true,
      localEye: { x: 0, y: 1.68, z: 5 },
      allies: [],
      enemies: [enemy],
      mapBoxes: solidWall,
      smokes: [],
      force: true,
    });
    contacts = intel.getContacts(21.3);
    expect(contacts).toHaveLength(1);
    expect(contacts[0].state).toBe('visible');

    // Gunshot reveal expires after GUNSHOT_REVEAL_SEC
    intel.update({
      nowSec: 21 + GUNSHOT_REVEAL_SEC + 0.2,
      localTeam: TEAM.CT,
      localAlive: true,
      localEye: { x: 0, y: 1.68, z: 5 },
      allies: [],
      enemies: [enemy],
      mapBoxes: solidWall,
      smokes: [],
      force: true,
    });
    expect(intel.getContacts(21 + GUNSHOT_REVEAL_SEC + 0.2)[0].state).toBe('last_known');
  });

  it('renders circular tactical radar with allies, smokes, C4, and verified contacts without throwing', () => {
    const canvas = document.createElement('canvas');
    canvas.width = 174;
    canvas.height = 174;
    const ctx = canvas.getContext('2d');
    const arcSpy = vi.spyOn(ctx, 'arc');
    const fillTextSpy = vi.spyOn(ctx, 'fillText');

    renderTacticalRadar(ctx, canvas, {
      playerCtrl: { position: { x: 0, y: 0, z: 0 }, yaw: 0.4 },
      player: { team: TEAM.CT, alive: true },
      bots: [
        { id: 'ally1', team: TEAM.CT, alive: true, position: { x: 4, y: 2.5, z: -5 }, yaw: 0 },
      ],
      peers: new Map([
        [
          'enemy_afk',
          { id: 'enemy_afk', team: TEAM.T, alive: true, pos: { x: 0, y: 0, z: -40 }, yaw: 0 },
        ],
      ]),
      bomb: { state: BOMB_STATE.PLANTED, position: { x: 6, y: 0, z: -8 } },
      mapBuilder: { currentMap: MAPS.de_dustline },
      effects: { smokes: [{ pos: { x: 2, y: 0, z: -4 }, radius: 4.2 }] },
      radarContacts: [
        { id: 'spotted_t', team: TEAM.T, x: 3, y: 0, z: -7, state: 'visible', fade: 1 },
        { id: 'lost_t', team: TEAM.T, x: -5, y: 0, z: -6, state: 'last_known', fade: 0.6 },
      ],
    });

    expect(arcSpy).toHaveBeenCalled();
    expect(fillTextSpy).toHaveBeenCalledWith('?', 0, 0);
  });
});

describe('Talon Blade Melee Combat, Backstabs & Viewmodel Animations', () => {
  it('connects wide cleave slashes and delivers 185 backstab kills on remote human peers', () => {
    const sendHit = vi.fn();
    const triggerHitMarker = vi.fn();
    const playKnifeHit = vi.fn();
    const spawnImpactParticles = vi.fn();

    const fakeGame = {
      isLanMatch: true,
      lanSettings: { friendlyFire: false },
      player: { id: 'player', team: TEAM.CT, alive: true },
      playerCtrl: {
        position: new THREE.Vector3(0, 0, 0),
        getEyePosition: () => new THREE.Vector3(0, 1.68, 0),
        getForwardDirection: () => new THREE.Vector3(0, 0, -1),
        addCameraPunch: vi.fn(),
      },
      raycaster: new THREE.Raycaster(),
      aimRange: { getHitboxMeshes: () => [] },
      bots: { bots: [] },
      lan: {
        peers: new Map([
          [
            'peer_t1',
            {
              id: 'peer_t1',
              name: 'Son',
              team: TEAM.T,
              alive: true,
              pos: new THREE.Vector3(-0.45, 0, -1.7),
              yaw: 0, // Facing -Z, away from attacker -> backstab!
              isCrouching: false,
            },
          ],
        ]),
        remoteBots: new Map(),
        sendHit,
      },
      mapBuilder: { colliders: [], worldMeshes: [] },
      effects: { spawnImpactParticles },
      hud: { triggerHitMarker },
      audio: { playKnifeHit },
      damageTracker: new DamageTracker(),
    };

    CSGame.prototype._performKnifeSwing.call(fakeGame, WEAPONS.knife, true);

    expect(sendHit).toHaveBeenCalledTimes(1);
    expect(sendHit).toHaveBeenCalledWith(
      'peer_t1',
      'knife',
      WEAPONS.knife.backstabDamage,
      0,
      false,
      { isBackstab: true }
    );
    expect(WEAPONS.knife.backstabDamage).toBe(185);
    expect(playKnifeHit).toHaveBeenCalledWith({ isHeavy: true, isBackstab: true });
    expect(triggerHitMarker).toHaveBeenCalledWith(true, true);
  });

  it('alternates knife slash sides, tracks empty pistol slide-lock, and updates viewmodel springs & handedness', () => {
    const ws = new CSWeaponSystem();
    ws.resetForTeam(TEAM.CT, false);
    ws.equipSlot(WEAPON_SLOT.MELEE);
    ws.equipTimer = 0;

    const s1 = ws.tryFire(1000, 0, false, false);
    const s2 = ws.tryFire(1500, 0, false, false);
    expect(s1.type).toBe('knife_primary');
    expect(s1.slashSide).toBe('slash_left');
    expect(s2.slashSide).toBe('slash_right');

    const stab = ws.secondaryAction(2600);
    expect(stab.type).toBe('knife_alt');
    expect(ws.knifeAttackType).toBe('stab');

    // Empty pistol slide-lock
    ws.equipSlot(WEAPON_SLOT.SECONDARY);
    ws.equipTimer = 0;
    ws.getActiveWeapon().ammo = 0;
    expect(ws.isEmptySlideLock()).toBe(true);

    const vm = new ViewmodelRenderer();
    vm.setLeftHanded(true);
    expect(vm.root.scale.x).toBe(-1);
    vm.setLeftHanded(false);
    expect(vm.root.scale.x).toBe(1);

    vm.update(0.016, ws, 0.5, true, 1);
    // Landing transition triggers spring dip without throwing
    vm.update(0.016, ws, 0.5, false, -1);
    expect(vm.animParts.slide.position.z).toBeGreaterThan(vm.animParts.slideRestPos.z);

    // Backstab-ready stance on Talon Blade
    ws.equipSlot(WEAPON_SLOT.MELEE);
    ws.equipTimer = 0;
    ws.knifeSwingTimer = 0;
    ws.knifeBackstabReady = true;
    vm.update(0.05, ws, 0, false, 0);
    expect(vm._backstabBlend).toBeGreaterThan(0);
    vm.dispose();
  });
});

describe('Audio Occlusion, DamageTracker, SnapshotBuffer & MapBuilder Batching', () => {
  it('inserts a low-pass BiquadFilterNode when walls occlude 3D audio and synthesizes knife hit SFX', () => {
    const audio = new CSAudioEngine();
    const filtersCreated = [];
    const mockNode = () => ({
      connect: vi.fn(),
      gain: {
        value: 1,
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
        setTargetAtTime: vi.fn(),
      },
      pan: { value: 0 },
      frequency: { value: 1000, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      Q: { value: 1 },
      type: 'lowpass',
    });
    audio.ctx = {
      state: 'running',
      currentTime: 0,
      sampleRate: 44100,
      createGain: vi.fn(() => mockNode()),
      createStereoPanner: vi.fn(() => mockNode()),
      createBiquadFilter: vi.fn(() => {
        const f = mockNode();
        filtersCreated.push(f);
        return f;
      }),
      createOscillator: vi.fn(() => ({
        ...mockNode(),
        start: vi.fn(),
        stop: vi.fn(),
      })),
      createBufferSource: vi.fn(() => ({
        ...mockNode(),
        buffer: null,
        start: vi.fn(),
        stop: vi.fn(),
      })),
    };
    audio.masterGain = mockNode();
    audio.noiseBuffer = {};
    audio.updateListener({ x: 0, y: 1.6, z: 0 }, 0);
    audio.setOcclusionProvider(() => 2);

    const dest = audio._createSpatialNode({ x: 0, y: 1.6, z: -15 }, 65);
    expect(dest).not.toBeNull();
    expect(filtersCreated.length).toBe(1);
    expect(filtersCreated[0].type).toBe('lowpass');
    expect(filtersCreated[0].frequency.value).toBeLessThan(650);

    expect(() => audio.playKnifeHit({ isBackstab: true })).not.toThrow();
    expect(() => audio.playKnifeHit({ isWorld: true })).not.toThrow();
  });

  it('tracks dealt and taken damage per round and prioritizes the killer in the breakdown', () => {
    const tracker = new DamageTracker();
    tracker.recordDealt({ targetId: 'b1', targetName: 'Bot_A', damage: 45, isHeadshot: false });
    tracker.recordDealt({ targetId: 'b2', targetName: 'Bot_Viper', damage: 84, isHeadshot: true });
    tracker.recordTaken({
      attackerId: 'b2',
      attackerName: 'Bot_Viper',
      damage: 108,
      isHeadshot: true,
      weaponName: 'Korsak-47',
      killedLocal: true,
    });

    const summary = tracker.getBreakdown();
    expect(summary.killer.name).toBe('Bot_Viper');
    expect(summary.entries[0].id).toBe('b2');
    expect(summary.summaryText).toContain('Taken 108 in 1 hit from Bot_Viper (Headshot)');
    expect(summary.summaryText).toContain('Dealt 84 in 1 hit to Bot_Viper');
  });

  it('interpolates WAN snapshots smoothly at ~80ms delay and resets on respawn teleports', () => {
    const buf = new SnapshotBuffer(80);
    buf.push(1000, { x: 0, y: 0, z: 0, yaw: 0 });
    buf.push(1050, { x: 10, y: 0, z: 0, yaw: 1.0 });
    buf.push(1100, { x: 20, y: 0, z: 0, yaw: 2.0 });

    // renderTime = 1105 - 80 = 1025 -> halfway between t=1000 and t=1050
    const s = buf.sample(1105);
    expect(s.x).toBeCloseTo(5, 3);
    expect(s.yaw).toBeCloseTo(0.5, 3);

    // Teleport > 12m clears stale buffer immediately
    buf.push(1150, { x: 60, y: 0, z: -40, yaw: 0 });
    expect(buf.samples).toHaveLength(1);
    expect(buf.sample(1160).x).toBe(60);
  });

  it('batches static map geometry by material/wallbangable while adding grounded crate contact shadows', () => {
    const scene = new THREE.Scene();
    const builder = new MapBuilder(scene, new TextureFactory({ softwareWebGL: true }));
    builder.build(MAPS.de_dustline, false);

    // Static boxes (~70+ boxes) collapse into far fewer merged worldMeshes!
    expect(builder.worldMeshes.length).toBeLessThan(MAPS.de_dustline.boxes.length * 0.5);
    expect(builder.worldMeshes.some((m) => m.userData?.wallbangable === true)).toBe(true);
    expect(builder.worldMeshes.some((m) => m.userData?.surface === 'wood')).toBe(true);
    expect(builder.worldMeshes.some((m) => m.userData?.surface === 'sand')).toBe(true);
    expect(builder.mapGroup.getObjectByName('crate_contact_shadows')).toBeTruthy();
  });
});

describe('HUDManager UI Coverage (Damage Card, Crosshair Builder, Killfeed, Buy Menu, Scoreboard)', () => {
  it('renders damage summary card, rich killfeed badges, crosshair preview, buy menu, and scoreboard', () => {
    document.body.innerHTML = `
      <div id="hud"></div>
      <div id="menu">
        <button class="tab-btn active" data-tab="play">Play</button>
        <button class="tab-btn" data-tab="settings">Settings</button>
        <div id="tab-play" class="menu-tab-pane"></div>
        <div id="tab-settings" class="menu-tab-pane hidden">
          <canvas id="crosshairPreviewCanvas" width="132" height="78"></canvas>
          <select id="setLeftHanded"><option value="right">Right</option><option value="left">Left</option></select>
          <input id="setCrosshairGap" type="range" value="4" />
        </div>
      </div>
      <div id="pauseMenu" class="hidden"></div>
      <div id="endScreen" class="hidden"></div>
      <div id="damageSummaryCard" class="hidden"></div>
      <div id="killfeed"></div>
      <div id="buyMenu" class="hidden"><div id="buyGrid"></div><div id="buyCashDisplay"></div></div>
      <div id="scoreboard" class="hidden"><div id="sbTitle"></div><table><tbody id="sbCtRows"></tbody><tbody id="sbTRows"></tbody></table></div>
    `;

    const onBuyItem = vi.fn();
    const onSettingChange = vi.fn();
    const hud = new HUDManager({ softwareWebGL: true, onBuyItem, onSettingChange });

    // Damage summary card
    hud.showDamageSummary({
      killer: { name: 'Bot_Viper', weaponName: 'Korsak-47' },
      entries: [
        {
          name: 'Bot_Viper',
          dealtDamage: 84,
          dealtHits: 3,
          takenDamage: 108,
          takenHits: 1,
          isHeadshot: true,
        },
      ],
    });
    const card = document.getElementById('damageSummaryCard');
    expect(card.classList.contains('hidden')).toBe(false);
    expect(card.textContent).toContain('ELIMINATED BY BOT_VIPER');
    expect(card.textContent).toContain('-84 (3)');

    hud.hideDamageSummary();
    expect(card.classList.contains('hidden')).toBe(true);

    // Rich killfeed badges (Wallbang + Through Smoke + Blind + Backstab)
    hud.addKillfeed({
      killerName: 'Tim',
      killerTeam: TEAM.CT,
      victimName: 'Bot_Reaper',
      victimTeam: TEAM.T,
      weaponId: 'knife',
      isHeadshot: false,
      isWallbang: true,
      isThroughSmoke: true,
      isFlashed: true,
      isBackstab: true,
      involvesPlayer: true,
    });
    const kfText = document.getElementById('killfeed').textContent;
    expect(kfText).toContain('SMK');
    expect(kfText).toContain('FLSH');
    expect(kfText).toContain('BACK');

    // Settings sync + crosshair preview + left-hand toggle
    hud.syncSettingsUI({ ...DEFAULT_CS_SETTINGS, leftHanded: true, crosshairGap: 6 });
    expect(document.getElementById('setLeftHanded').value).toBe('left');
    const previewCanvas = document.getElementById('crosshairPreviewCanvas');
    expect(() =>
      renderCrosshair(previewCanvas.getContext('2d'), 132, 78, DEFAULT_CS_SETTINGS, {
        drawPreviewBg: true,
      })
    ).not.toThrow();

    // Buy menu rendering & click
    hud.renderBuyMenu(
      { team: TEAM.CT, money: 4800, armor: 0, hasHelmet: false, hasDefuseKit: false },
      {
        slots: {
          [WEAPON_SLOT.PRIMARY]: null,
          [WEAPON_SLOT.SECONDARY]: null,
          [WEAPON_SLOT.GRENADE]: [],
        },
      },
      GAME_MODE.COMPETITIVE
    );
    const firstBuyBtn = document.querySelector('#buyGrid button');
    expect(firstBuyBtn).not.toBeNull();
    firstBuyBtn.click();
    expect(onBuyItem).toHaveBeenCalled();

    // Scoreboard rendering
    hud.setScoreboardOpen(true);
    hud.renderScoreboard(
      {
        mode: GAME_MODE.COMPETITIVE,
        roundNumber: 3,
        score: { CT: 2, T: 1 },
        phase: ROUND_PHASE.LIVE,
      },
      'Sandstorm',
      [
        {
          id: 'player',
          name: 'Tim',
          team: TEAM.CT,
          kills: 5,
          deaths: 1,
          damageDealt: 420,
          headshots: 3,
          mvps: 1,
          money: ECONOMY.START_MONEY,
          alive: true,
        },
        {
          id: 'b1',
          name: 'Bot_Viper',
          team: TEAM.T,
          kills: 2,
          deaths: 3,
          damageDealt: 190,
          headshots: 0,
          mvps: 0,
          money: 1900,
          alive: false,
        },
      ],
      'player'
    );
    expect(document.getElementById('sbCtRows').textContent).toContain('Tim');
    expect(document.getElementById('sbTRows').textContent).toContain('Bot_Viper');
  });
});
