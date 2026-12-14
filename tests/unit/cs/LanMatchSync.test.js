import * as THREE from 'three';
import { describe, it, expect, vi } from 'vitest';

import { GAME_MODE, HITBOX_ZONE, ROUND_PHASE, TEAM } from '@/cs/constants.js';
import { CSGame } from '@/cs/CSGame.js';
import { BOMB_STATE, BombSystem } from '@/cs/entities/BombSystem.js';
import { BotManager } from '@/cs/entities/BotAI.js';
import { EconomySystem } from '@/cs/modes/EconomySystem.js';
import { MatchManager } from '@/cs/modes/MatchManager.js';
import {
  discoverLanServersViaApi,
  getDefaultLanCandidates,
  LanClient,
  parseAutoJoinFromLocation,
  parseLanTokenFromLocation,
} from '@/cs/net/LanClient.js';
import { WEAPONS } from '@/cs/weapons/WeaponCatalog.js';

function countBoxGeometries(root) {
  let count = 0;
  root.traverse((obj) => {
    if (obj.isMesh && obj.geometry?.type === 'BoxGeometry') {
      count += 1;
    }
  });
  return count;
}

function createFlatMapBuilder() {
  return {
    currentMap: {
      id: 'de_dustline',
      displayName: 'Sandstorm',
      bounds: { minX: -54, maxX: 54, minZ: -54, maxZ: 54 },
      spawns: {
        CT: [
          { x: -10, y: 0, z: -20, yaw: 0 },
          { x: -8, y: 0, z: -20, yaw: 0 },
          { x: -6, y: 0, z: -20, yaw: 0 },
          { x: -4, y: 0, z: -20, yaw: 0 },
          { x: -2, y: 0, z: -20, yaw: 0 },
        ],
        T: [
          { x: 10, y: 0, z: 20, yaw: Math.PI },
          { x: 8, y: 0, z: 20, yaw: Math.PI },
          { x: 6, y: 0, z: 20, yaw: Math.PI },
          { x: 4, y: 0, z: 20, yaw: Math.PI },
          { x: 2, y: 0, z: 20, yaw: Math.PI },
        ],
      },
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

function createSilentAudio() {
  return {
    init: vi.fn(),
    playWeaponFire: vi.fn(),
    playBodyHit: vi.fn(),
    playHeadshot: vi.fn(),
    playBuyItem: vi.fn(),
    playFootstep: vi.fn(),
    playExplosion: vi.fn(),
    announce: vi.fn(),
    updateListener: vi.fn(),
  };
}

describe('MatchManager Host-Tunable Rules & Remote Sync', () => {
  it('supports MR3, MR6, MR12 validation plus custom freezeDuration, liveDuration, and dmTargetKills', () => {
    const match = new MatchManager();

    // MR3 with custom durations
    match.startMatch({
      mode: GAME_MODE.COMPETITIVE,
      mrFormat: 3,
      freezeDuration: 3,
      liveDuration: 60,
      dmTargetKills: 15,
    });
    expect(match.mrFormat).toBe(3);
    expect(match.getHalftimeRound()).toBe(3);
    expect(match.getWinTarget()).toBe(4);
    expect(match.freezeDuration).toBe(3);
    expect(match.liveDuration).toBe(60);
    expect(match.dmTargetKills).toBe(15);
    expect(match.phase).toBe(ROUND_PHASE.FREEZE);
    expect(match.phaseTimer).toBe(3);

    // Transition freeze -> live uses custom 60s liveDuration
    expect(match.update(3.1)).toBe('round_live');
    expect(match.phase).toBe(ROUND_PHASE.LIVE);
    expect(match.phaseTimer).toBe(60);

    // MR12 & invalid fallback to MR6 with standard defaults
    match.startMatch({ mode: GAME_MODE.COMPETITIVE, mrFormat: 12 });
    expect(match.mrFormat).toBe(12);
    expect(match.getWinTarget()).toBe(13);
    expect(match.freezeDuration).toBe(10);
    expect(match.liveDuration).toBe(115);
    expect(match.dmTargetKills).toBe(50);

    match.startMatch({ mode: GAME_MODE.COMPETITIVE, mrFormat: 99 });
    expect(match.mrFormat).toBe(6);
    expect(match.getWinTarget()).toBe(7);

    // Custom Deathmatch kill target ends match at exactly 15 kills
    match.startMatch({ mode: GAME_MODE.DEATHMATCH, dmTargetKills: 15 });
    expect(match.dmTargetKills).toBe(15);
    for (let i = 0; i < 14; i++) {
      expect(match.recordKill('p_1', TEAM.CT)).toBeNull();
    }
    const winRes = match.recordKill('p_1', TEAM.CT);
    expect(winRes).toEqual({ event: 'match_end', winner: TEAM.CT });
    expect(match.phase).toBe(ROUND_PHASE.MATCH_END);
    expect(match.matchWinner).toBe(TEAM.CT);
  });

  it('applyRemoteSync mirrors host-authoritative phase, timer, round, halftime, score, and winner cleanly', () => {
    const guestMatch = new MatchManager();
    guestMatch.startMatch({ mode: GAME_MODE.COMPETITIVE, mrFormat: 6 });

    guestMatch.applyRemoteSync({
      phase: ROUND_PHASE.LIVE,
      phaseTimer: 47.25,
      roundNumber: 5,
      halfSwapped: true,
      score: { [TEAM.CT]: 3, [TEAM.T]: 1 },
      matchWinner: null,
    });

    expect(guestMatch.phase).toBe(ROUND_PHASE.LIVE);
    expect(guestMatch.phaseTimer).toBeCloseTo(47.25, 4);
    expect(guestMatch.roundNumber).toBe(5);
    expect(guestMatch.halfSwapped).toBe(true);
    expect(guestMatch.score[TEAM.CT]).toBe(3);
    expect(guestMatch.score[TEAM.T]).toBe(1);
    expect(guestMatch.matchWinner).toBeNull();

    // Final match sync locks in winner
    guestMatch.applyRemoteSync({
      phase: ROUND_PHASE.MATCH_END,
      phaseTimer: 0,
      roundNumber: 7,
      score: { [TEAM.CT]: 4, [TEAM.T]: 2 },
      matchWinner: TEAM.CT,
    });
    expect(guestMatch.phase).toBe(ROUND_PHASE.MATCH_END);
    expect(guestMatch.matchWinner).toBe(TEAM.CT);
    expect(guestMatch.score[TEAM.CT]).toBe(4);
    expect(guestMatch.score[TEAM.T]).toBe(2);

    // Null/invalid input is a safe no-op
    guestMatch.applyRemoteSync(null);
    expect(guestMatch.roundNumber).toBe(7);
  });
});

describe('BotManager Flexible Roster Counts & Remote Peer Targeting', () => {
  it('supports Strict PvP (0, 0), Fill Teams (3, 4), Custom Bots (2, 2), and preserves default single-player counts', () => {
    const scene = new THREE.Scene();
    const bots = new BotManager(scene);

    // Strict PvP -> 0 bots
    bots.spawnRoster({ playerTeam: TEAM.CT, difficultyId: 'regular', ctCount: 0, tCount: 0 });
    expect(bots.bots.length).toBe(0);

    // Fill Teams -> exact 3 CT + 4 T
    bots.spawnRoster({ playerTeam: TEAM.CT, difficultyId: 'veteran', ctCount: 3, tCount: 4 });
    expect(bots.bots.filter((b) => b.team === TEAM.CT).length).toBe(3);
    expect(bots.bots.filter((b) => b.team === TEAM.T).length).toBe(4);
    expect(bots.bots.length).toBe(7);

    // Custom Bots -> 2 CT + 2 T
    bots.spawnRoster({ playerTeam: TEAM.T, difficultyId: 'elite', ctCount: 2, tCount: 2 });
    expect(bots.bots.filter((b) => b.team === TEAM.CT).length).toBe(2);
    expect(bots.bots.filter((b) => b.team === TEAM.T).length).toBe(2);

    // Default single-player (ctCount & tCount omitted / null) -> 4 on playerTeam, 5 on enemy
    bots.spawnRoster({ playerTeam: TEAM.CT, difficultyId: 'regular', teamSize: 5 });
    expect(bots.bots.filter((b) => b.team === TEAM.CT).length).toBe(4);
    expect(bots.bots.filter((b) => b.team === TEAM.T).length).toBe(5);

    bots.spawnRoster({ playerTeam: TEAM.T, difficultyId: 'regular', teamSize: 5 });
    expect(bots.bots.filter((b) => b.team === TEAM.CT).length).toBe(5);
    expect(bots.bots.filter((b) => b.team === TEAM.T).length).toBe(4);

    bots.clear();
  });

  it('allows bots in LAN Host mode to acquire and fire at enemy remote human LAN peers', () => {
    const scene = new THREE.Scene();
    const bots = new BotManager(scene);
    const mapBuilder = createFlatMapBuilder();
    const audio = createSilentAudio();

    bots.spawnRoster({ playerTeam: TEAM.CT, difficultyId: 'elite', ctCount: 0, tCount: 1 });
    const tBot = bots.bots[0];
    tBot.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 }, false);
    tBot.weaponId = 'ak47';
    tBot.ammo = 30;
    tBot.fireCooldown = 0;

    // Local Host player is dead; only a remote CT human LAN peer stands in front of the T bot at z = -10!
    const remotePeers = new Map([
      [
        'p_guest',
        {
          id: 'p_guest',
          name: 'GuestCT',
          team: TEAM.CT,
          alive: true,
          pos: new THREE.Vector3(0, 0, -10),
        },
      ],
    ]);

    const onBotShoot = vi.fn();
    for (let i = 0; i < 15; i++) {
      bots.update(0.05, {
        frozen: false,
        isDeathmatch: true,
        mapBuilder,
        effects: { isLineBlockedBySmoke: () => false },
        bombSystem: null,
        audio,
        playerActor: {
          id: 'player',
          team: TEAM.CT,
          alive: false,
          position: new THREE.Vector3(40, 0, 40),
          getEyePosition: () => new THREE.Vector3(40, 1.68, 40),
        },
        remotePeers,
        onBotShoot,
      });
    }

    expect(tBot.spottedEnemyId).toBe('p_guest');
    expect(onBotShoot).toHaveBeenCalled();
    const [, , , shotDir] = onBotShoot.mock.calls[0];
    // Bot aimed toward the remote guest along -Z!
    expect(shotDir.z).toBeLessThan(-0.85);
    bots.clear();
  });
});

describe('LanClient Discovery API, Lobby Protocol & Sculpted Remote Bot Puppets', () => {
  it('discoverLanServersViaApi returns discovered servers and gracefully handles unavailable endpoints', async () => {
    const okFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        servers: [
          {
            serverId: 'srv_abc',
            lobbyName: "Alex's Lobby",
            mapId: 'de_dustline',
            mode: 'competitive',
            botMode: 'pvp_only',
            playerCount: 2,
            maxPlayers: 10,
            wsUrl: 'ws://192.168.1.42:8085',
            pingMs: 3,
          },
        ],
      }),
    });

    const found = await discoverLanServersViaApi({ fetchImpl: okFetch, timeoutMs: 500 });
    expect(found.supported).toBe(true);
    expect(found.servers).toHaveLength(1);
    expect(found.servers[0].serverId).toBe('srv_abc');

    const notFoundFetch = vi.fn().mockResolvedValue({ ok: false, status: 404 });
    const missing = await discoverLanServersViaApi({ fetchImpl: notFoundFetch, timeoutMs: 500 });
    expect(missing).toEqual({ servers: [], supported: false });

    const errorFetch = vi.fn().mockRejectedValue(new Error('Network down'));
    const failed = await discoverLanServersViaApi({ fetchImpl: errorFetch, timeoutMs: 500 });
    expect(failed).toEqual({ servers: [], supported: false });
  });

  it('handles lobby protocol messages (welcome, lobby_state, lobby_countdown, match_start, return_to_lobby) and senders', () => {
    const scene = new THREE.Scene();
    const lan = new LanClient(scene);
    const sent = [];
    lan.connected = true;
    lan.ws = { readyState: 1, send: (raw) => sent.push(JSON.parse(raw)) };

    const onLobbyState = vi.fn();
    const onLobbyCountdown = vi.fn();
    const onMatchStart = vi.fn();
    const onReturnToLobby = vi.fn();
    const onLobbyChat = vi.fn();
    const onLobbyError = vi.fn();

    lan.onLobbyState = onLobbyState;
    lan.onLobbyCountdown = onLobbyCountdown;
    lan.onMatchStart = onMatchStart;
    lan.onReturnToLobby = onReturnToLobby;
    lan.onLobbyChat = onLobbyChat;
    lan.onLobbyError = onLobbyError;

    // 1. welcome sets localId, isHost, lobbyState
    lan._handleMessage({
      type: 'welcome',
      id: 'p_1',
      team: TEAM.CT,
      isHost: true,
      peers: [],
      lobby: {
        serverId: 'srv_1',
        hostId: 'p_1',
        phase: 'lobby',
        settings: { mode: 'competitive', mapId: 'de_dustline', botMode: 'pvp_only' },
        players: [{ id: 'p_1', name: 'Host', team: TEAM.CT, isHost: true, ready: true }],
      },
    });
    expect(lan.localId).toBe('p_1');
    expect(lan.isHost).toBe(true);
    expect(lan.lobbyState.serverId).toBe('srv_1');
    expect(onLobbyState).toHaveBeenCalledTimes(1);

    // 2. lobby_state updates settings & host migration cleanly
    lan._handleMessage({
      type: 'lobby_state',
      lobby: {
        serverId: 'srv_1',
        hostId: 'p_2',
        phase: 'lobby',
        settings: { mode: 'deathmatch', mapId: 'de_mirage', botMode: 'fill_teams' },
        players: [
          { id: 'p_1', name: 'Host', team: TEAM.CT, isHost: false, ready: true },
          { id: 'p_2', name: 'NewHost', team: TEAM.T, isHost: true, ready: true },
        ],
      },
    });
    expect(lan.isHost).toBe(false);
    expect(lan.lobbyState.settings.mapId).toBe('de_mirage');
    expect(lan.getPeerById('p_2')).not.toBeNull();

    // 3. countdown, match_start, chat, error
    lan._handleMessage({ type: 'lobby_countdown', seconds: 3 });
    expect(onLobbyCountdown).toHaveBeenCalledWith({ type: 'lobby_countdown', seconds: 3 });

    lan._handleMessage({
      type: 'match_start',
      hostId: 'p_2',
      settings: { mode: 'competitive', mapId: 'de_mirage', botMode: 'custom_bots' },
      players: [
        { id: 'p_1', name: 'Host', team: TEAM.CT, spawnSlot: 0 },
        { id: 'p_2', name: 'NewHost', team: TEAM.T, spawnSlot: 0 },
      ],
    });
    expect(onMatchStart).toHaveBeenCalledTimes(1);
    expect(lan.lobbyState.phase).toBe('playing');

    lan._handleMessage({ type: 'lobby_chat', fromName: 'NewHost', team: TEAM.T, text: 'GLHF' });
    expect(onLobbyChat).toHaveBeenCalledTimes(1);

    lan._handleMessage({ type: 'lobby_error', message: 'Host only' });
    expect(onLobbyError).toHaveBeenCalledTimes(1);

    // 4. return_to_lobby clears remoteBots & restores lobby phase
    lan._handleMessage({
      type: 'bots_sync',
      bots: [
        {
          id: 'bot_t_0',
          name: 'Bot_Viper',
          team: TEAM.T,
          pos: { x: 2, y: 0, z: -5 },
          yaw: 0,
          hp: 100,
          alive: true,
          weaponId: 'ak47',
        },
      ],
    });
    expect(lan.remoteBots.size).toBe(1);

    lan._handleMessage({
      type: 'return_to_lobby',
      lobby: { serverId: 'srv_1', hostId: 'p_2', phase: 'lobby', settings: {}, players: [] },
    });
    expect(lan.remoteBots.size).toBe(0);
    expect(lan.lobbyState.phase).toBe('lobby');
    expect(onReturnToLobby).toHaveBeenCalledTimes(1);

    // 5. Verify clean sender payloads
    lan.setProfile('Viper');
    lan.selectTeam(TEAM.T);
    lan.setReady(true);
    lan.updateSettings({ botMode: 'pvp_only' });
    lan.balanceTeams();
    lan.launchMatch({ skipCountdown: true });
    lan.returnToLobby();
    lan.sendLobbyChat('Ready!');
    lan.sendBotHit({ botId: 'bot_t_0', damage: 45 });

    const types = sent.map((m) => m.type);
    expect(types).toEqual([
      'set_profile',
      'select_team',
      'set_ready',
      'update_settings',
      'balance_teams',
      'launch_match',
      'return_to_lobby',
      'lobby_chat',
      'hit_bot',
    ]);

    lan.disconnect();
  });

  it('bots_sync spawns sculpted remote bot puppets (0 BoxGeometry, setWeapon, hitboxes), bot_shoot flashes muzzle, and disposes cleanly', () => {
    const scene = new THREE.Scene();
    const lan = new LanClient(scene);
    lan.setLocalTeam(TEAM.CT);

    const onBotShoot = vi.fn();
    lan.onBotShoot = onBotShoot;

    lan._handleMessage({
      type: 'bots_sync',
      bots: [
        {
          id: 'bot_ct_0',
          name: 'Bot_Maverick',
          team: TEAM.CT,
          pos: { x: -5, y: 0, z: -12 },
          yaw: 0.4,
          hp: 100,
          alive: true,
          weaponId: 'm4a1s',
        },
        {
          id: 'bot_t_0',
          name: 'Bot_Viper',
          team: TEAM.T,
          pos: { x: 6, y: 0, z: 14 },
          yaw: 2.2,
          hp: 100,
          alive: true,
          weaponId: 'awp',
        },
      ],
    });

    expect(lan.remoteBots.size).toBe(2);
    const ctBot = lan.getRemoteBotById('bot_ct_0');
    const tBot = lan.getRemoteBotById('bot_t_0');
    expect(ctBot.model.currentWeaponId).toBe('m4a1s');
    expect(tBot.model.currentWeaponId).toBe('awp');

    // True sculpted operators — strictly 0 BoxGeometry!
    expect(countBoxGeometries(ctBot.model.group)).toBe(0);
    expect(countBoxGeometries(tBot.model.group)).toBe(0);

    // Hitbox meshes tagged isRemoteBot + entityId and returned by getRemoteBotHitboxMeshes()
    const hitboxes = lan.getRemoteBotHitboxMeshes();
    expect(hitboxes.length).toBeGreaterThan(0);
    for (const hm of hitboxes) {
      expect(hm.userData.isRemoteBot).toBe(true);
      expect(['bot_ct_0', 'bot_t_0']).toContain(hm.userData.entityId);
    }

    // bot_shoot updates weapon, activates muzzle flash, and fires onBotShoot callback
    lan._handleMessage({
      type: 'bot_shoot',
      botId: 'bot_t_0',
      weaponId: 'ak47',
      origin: { x: 6, y: 1.5, z: 14 },
      end: { x: -5, y: 1.5, z: -12 },
    });
    expect(tBot.model.currentWeaponId).toBe('ak47');
    expect(tBot.model.muzzleFlashGroup.visible).toBe(true);
    expect(onBotShoot).toHaveBeenCalledTimes(1);

    // Smooth position/yaw interpolation on update()
    lan._handleMessage({
      type: 'bots_sync',
      bots: [
        {
          id: 'bot_t_0',
          name: 'Bot_Viper',
          team: TEAM.T,
          pos: { x: 9, y: 0, z: 14 },
          yaw: 2.8,
          hp: 80,
          alive: true,
          weaponId: 'ak47',
        },
      ],
    });
    // bot_ct_0 omitted -> cleanly disposed & removed!
    expect(lan.remoteBots.size).toBe(1);
    expect(lan.getRemoteBotById('bot_ct_0')).toBeNull();
    lan.update(0.05, null);
    expect(tBot.pos.x).toBeGreaterThan(6);
    expect(tBot.pos.x).toBeLessThanOrEqual(9);

    lan.clearRemoteBots();
    expect(lan.remoteBots.size).toBe(0);
    expect(lan.getRemoteBotHitboxMeshes()).toHaveLength(0);
  });
});

describe('CSGame Synchronized LAN Match Start, Peer Elimination & hit_bot Routing', () => {
  function createMockLanGame({ isHost = true, localId = 'p_1', playerTeam = TEAM.CT } = {}) {
    const scene = new THREE.Scene();
    const mapBuilder = createFlatMapBuilder();
    const match = new MatchManager();
    const economy = new EconomySystem();
    const bomb = new BombSystem(scene, null);
    const bots = new BotManager(scene);
    const audio = createSilentAudio();

    const peers = new Map();
    const remoteBots = new Map();
    const lan = {
      connected: true,
      isHost,
      localId,
      localTeam: playerTeam,
      lobbyState: {
        hostId: isHost ? localId : 'p_host',
        phase: 'playing',
        players: [],
      },
      peers,
      remoteBots,
      setLocalTeam: vi.fn((t) => {
        lan.localTeam = t;
      }),
      clearRemoteBots: vi.fn(() => remoteBots.clear()),
      getPeerById: (id) => peers.get(id) || null,
      getRemoteBotById: (id) => remoteBots.get(id) || null,
      sendRoundStart: vi.fn(),
      sendRoundEnd: vi.fn(),
      sendMatchEnd: vi.fn(),
      sendMatchSync: vi.fn(),
      sendBotsSync: vi.fn(),
      sendBotShoot: vi.fn(),
      sendBotHitAck: vi.fn(),
      sendPlayerKilled: vi.fn(),
      sendBombEvent: vi.fn(),
      selectTeam: vi.fn(),
      update: vi.fn(),
    };

    const game = {
      scene,
      state: 'menu',
      isLanMatch: false,
      lanSettings: null,
      lanPlayerStats: new Map(),
      localSpawnSlot: 0,
      isSpectator: false,
      _lanBotsSyncTimer: 0,
      _lanMatchSyncTimer: 0,
      _pendingMatchEndTimer: null,
      _processedKillIds: new Set(),
      selectedMode: GAME_MODE.COMPETITIVE,
      selectedMapId: 'de_dustline',
      selectedTeam: playerTeam,
      selectedDifficulty: 'regular',
      selectedMR: 6,
      career: { xp: 0, matches: 0, wins: 0, kills: 0, headshots: 0 },
      activeSkinId: 'standard',
      audio,
      mapBuilder,
      match,
      economy,
      bomb,
      bots,
      lan,
      aimRange: { clear: vi.fn(), update: vi.fn() },
      effects: {
        clearRoundEffects: vi.fn(),
        spawnImpactParticles: vi.fn(),
        spawnTracer: vi.fn(),
        spawnExplosion: vi.fn(),
        update: vi.fn(),
      },
      grenades: { clear: vi.fn(), throwGrenade: vi.fn(), update: vi.fn() },
      droppedWeapons: {
        clear: vi.fn(),
        dropWeapon: vi.fn(),
        findNearest: () => null,
        update: vi.fn(),
      },
      raycaster: new THREE.Raycaster(),
      viewmodel: { setTeam: vi.fn(), update: vi.fn() },
      weapons: {
        setTrigger: vi.fn(),
        resetForTeam: vi.fn(),
        prepareNewRound: vi.fn(),
        giveWeapon: vi.fn(),
        equipSlot: vi.fn(),
        slots: {},
        getActiveWeapon: () => ({ id: 'ak47', ammo: 30, def: { moveSpeedRatio: 0.88 } }),
      },
      playerCtrl: {
        position: new THREE.Vector3(-10, 0, -20),
        yaw: 0,
        pitch: 0,
        frozen: false,
        keys: {},
        spawnAt: vi.fn(function (sp) {
          this.position.set(sp.x, sp.y || 0, sp.z);
        }),
        getEyePosition: () => new THREE.Vector3(-10, 1.68, -20),
      },
      hud: {
        showBanner: vi.fn(),
        showScreen: vi.fn(),
        hideLobbyCountdown: vi.fn(),
        setMatchEndLanMode: vi.fn(),
        addKillfeed: vi.fn(),
        triggerHitMarker: vi.fn(),
        renderScoreboard: vi.fn(),
        renderArmory: vi.fn(),
        showMatchEnd: vi.fn(),
        update: vi.fn(),
      },
      player: {
        id: 'player',
        name: 'HostPlayer',
        team: playerTeam,
        alive: true,
        hp: 100,
        armor: 0,
        hasHelmet: false,
        hasDefuseKit: false,
        money: 800,
        kills: 0,
        deaths: 0,
        assists: 0,
        damageDealt: 0,
        headshots: 0,
        mvps: 0,
        armsRaceTier: 0,
        armsRaceKillsOnTier: 0,
      },
      _loadMap: vi.fn(),
      _prewarmShaders: vi.fn(),
      _clearMovementKeys: vi.fn(),
      _saveJSON: vi.fn(),
      requestPointerLock: vi.fn(),
      _toNetId: CSGame.prototype._toNetId,
      _toLocalId: CSGame.prototype._toLocalId,
      _getLanBotCounts: CSGame.prototype._getLanBotCounts,
      _buildLanBotSnapshot: CSGame.prototype._buildLanBotSnapshot,
      _buildLanMatchSyncSnapshot: CSGame.prototype._buildLanMatchSyncSnapshot,
      _startLanMatch: CSGame.prototype._startLanMatch,
      _startNewRound: CSGame.prototype._startNewRound,
      _checkCompetitiveRoundEnd: CSGame.prototype._checkCompetitiveRoundEnd,
      _concludeCompetitiveRound: CSGame.prototype._concludeCompetitiveRound,
      _onActorKilled: CSGame.prototype._onActorKilled,
      _handleGuestHitBot: CSGame.prototype._handleGuestHitBot,
      _handleBotShoot: CSGame.prototype._handleBotShoot,
      _getScoreboardEntities: CSGame.prototype._getScoreboardEntities,
      _finishMatch: CSGame.prototype._finishMatch,
    };

    return game;
  }

  it('Strict PvP _startLanMatch spawns 0 bots on Host and applies MR3, freezeDuration, roundTime, startMoney, and spawnSlot', () => {
    const game = createMockLanGame({ isHost: true, localId: 'p_1', playerTeam: TEAM.CT });

    game._startLanMatch({
      hostId: 'p_1',
      settings: {
        mode: GAME_MODE.COMPETITIVE,
        mapId: 'de_dustline',
        botMode: 'pvp_only',
        teamSize: 5,
        mrFormat: 3,
        freezeDuration: 3,
        roundTime: 60,
        startMoney: 3500,
        friendlyFire: false,
      },
      players: [
        { id: 'p_1', name: 'HostA', team: TEAM.CT, spawnSlot: 1 },
        { id: 'p_2', name: 'GuestB', team: TEAM.T, spawnSlot: 0 },
      ],
    });

    expect(game.isLanMatch).toBe(true);
    expect(game.bots.bots.length).toBe(0);
    expect(game.match.mrFormat).toBe(3);
    expect(game.match.freezeDuration).toBe(3);
    expect(game.match.liveDuration).toBe(60);
    expect(game.player.money).toBe(3500);
    expect(game.localSpawnSlot).toBe(1);
    // Deterministic CT spawn slot 1 -> x = -8
    expect(game.playerCtrl.spawnAt).toHaveBeenCalledWith(game.mapBuilder.currentMap.spawns.CT[1]);
    expect(game.lan.sendRoundStart).toHaveBeenCalledTimes(1);
    expect(game.state).toBe('playing');
  });

  it('Fill Teams spawns exact teamSize - humanCount bots on Host and 0 local AI bots on Guest', () => {
    const hostGame = createMockLanGame({ isHost: true, localId: 'p_1', playerTeam: TEAM.CT });
    const players = [
      { id: 'p_1', name: 'HostCT', team: TEAM.CT, spawnSlot: 0 },
      { id: 'p_2', name: 'GuestCT', team: TEAM.CT, spawnSlot: 1 },
      { id: 'p_3', name: 'GuestT', team: TEAM.T, spawnSlot: 0 },
    ];
    hostGame._startLanMatch({
      hostId: 'p_1',
      settings: {
        mode: GAME_MODE.COMPETITIVE,
        mapId: 'de_dustline',
        botMode: 'fill_teams',
        teamSize: 5,
      },
      players,
    });
    expect(hostGame.bots.bots.filter((b) => b.team === TEAM.CT).length).toBe(3);
    expect(hostGame.bots.bots.filter((b) => b.team === TEAM.T).length).toBe(4);
    expect(hostGame.lan.sendBotsSync).toHaveBeenCalledTimes(1);

    const guestGame = createMockLanGame({ isHost: false, localId: 'p_3', playerTeam: TEAM.T });
    guestGame._startLanMatch({
      hostId: 'p_1',
      settings: {
        mode: GAME_MODE.COMPETITIVE,
        mapId: 'de_dustline',
        botMode: 'fill_teams',
        teamSize: 5,
      },
      players,
    });
    expect(guestGame.bots.bots.length).toBe(0);
    hostGame.bots.clear();
  });

  it('_checkCompetitiveRoundEnd includes remote human LAN peers and ends round immediately on CT wipe even post-plant', () => {
    const hostGame = createMockLanGame({ isHost: true, localId: 'p_1', playerTeam: TEAM.T });
    hostGame.isLanMatch = true;
    hostGame.state = 'playing';
    hostGame.match.startMatch({ mode: GAME_MODE.COMPETITIVE, mrFormat: 6 });
    hostGame.match.phase = ROUND_PHASE.BOMB_PLANTED;
    hostGame.bomb.state = BOMB_STATE.PLANTED;
    hostGame.bomb.plantedSite = 'A';

    // Strict PvP (0 bots): Local Host is T alive; Remote Guest is CT alive
    hostGame.player.team = TEAM.T;
    hostGame.player.alive = true;
    hostGame.lan.peers.set('p_2', {
      id: 'p_2',
      name: 'GuestCT',
      team: TEAM.CT,
      alive: true,
      pos: new THREE.Vector3(0, 0, 0),
    });

    // While remote CT peer is alive, round MUST stay in BOMB_PLANTED
    hostGame._checkCompetitiveRoundEnd();
    expect(hostGame.match.phase).toBe(ROUND_PHASE.BOMB_PLANTED);
    expect(hostGame.lan.sendRoundEnd).not.toHaveBeenCalled();

    // Remote CT peer dies -> ALL Defenders wiped -> MUST end round immediately even with C4 planted!
    hostGame.lan.peers.get('p_2').alive = false;
    hostGame._checkCompetitiveRoundEnd();

    expect(hostGame.match.phase).toBe(ROUND_PHASE.ROUND_END);
    expect(hostGame.match.lastRoundWinner).toBe(TEAM.T);
    expect(hostGame.match.lastRoundReason).toBe('elimination');
    expect(hostGame.match.score[TEAM.T]).toBe(1);
    expect(hostGame.lan.sendRoundEnd).toHaveBeenCalledTimes(1);

    // Non-host Guest must NEVER locally conclude competitive rounds
    const guestGame = createMockLanGame({ isHost: false, localId: 'p_2', playerTeam: TEAM.CT });
    guestGame.isLanMatch = true;
    guestGame.match.startMatch({ mode: GAME_MODE.COMPETITIVE, mrFormat: 6 });
    guestGame.match.phase = ROUND_PHASE.LIVE;
    guestGame.player.alive = false;
    guestGame._checkCompetitiveRoundEnd();
    expect(guestGame.match.phase).toBe(ROUND_PHASE.LIVE);
  });

  it('_handleGuestHitBot routes authoritative damage, alerts bot, sends bot_hit_ack, enforces friendlyFire, and broadcasts kill', () => {
    const hostGame = createMockLanGame({ isHost: true, localId: 'p_1', playerTeam: TEAM.CT });
    hostGame.isLanMatch = true;
    hostGame.lanSettings = { friendlyFire: false };
    hostGame.state = 'playing';
    hostGame.match.startMatch({ mode: GAME_MODE.DEATHMATCH, dmTargetKills: 25 });

    hostGame.bots.spawnRoster({
      playerTeam: TEAM.CT,
      difficultyId: 'regular',
      ctCount: 1,
      tCount: 1,
    });
    const ctBot = hostGame.bots.getBotById('bot_ct_0');
    const tBot = hostGame.bots.getBotById('bot_t_0');
    tBot.spawnAt({ x: 0, y: 0, z: -10, yaw: 0 }, false);
    ctBot.spawnAt({ x: -2, y: 0, z: -10, yaw: 0 }, false);

    hostGame.lan.peers.set('p_guest', {
      id: 'p_guest',
      name: 'GuestCT',
      team: TEAM.CT,
      alive: true,
      pos: new THREE.Vector3(0, 0, 0),
    });
    hostGame.lanPlayerStats.set('p_guest', {
      id: 'p_guest',
      name: 'GuestCT',
      team: TEAM.CT,
      kills: 0,
      deaths: 0,
      damageDealt: 0,
      headshots: 0,
      mvps: 0,
      money: 800,
    });

    // Friendly fire OFF -> CT guest hitting CT bot is rejected
    const ffBlocked = hostGame._handleGuestHitBot({
      fromId: 'p_guest',
      fromName: 'GuestCT',
      fromTeam: TEAM.CT,
      botId: ctBot.id,
      weaponId: 'ak47',
      zone: HITBOX_ZONE.CHEST,
      distance: 10,
    });
    expect(ffBlocked).toBe(false);
    expect(ctBot.hp).toBe(100);

    // Enemy hit (body shot) -> applies damage, alerts bot, sends non-fatal bot_hit_ack
    const onDamagedSpy = vi.spyOn(tBot, 'onDamagedBy');
    const bodyHit = hostGame._handleGuestHitBot({
      fromId: 'p_guest',
      fromName: 'GuestCT',
      fromTeam: TEAM.CT,
      botId: tBot.id,
      weaponId: 'ak47',
      zone: HITBOX_ZONE.CHEST,
      distance: 10,
    });
    expect(bodyHit).toBe(true);
    expect(tBot.hp).toBeLessThan(100);
    expect(tBot.alive).toBe(true);
    expect(onDamagedSpy).toHaveBeenCalled();
    expect(hostGame.lan.sendBotHitAck).toHaveBeenLastCalledWith(
      expect.objectContaining({
        targetClientId: 'p_guest',
        botId: tBot.id,
        killed: false,
      })
    );

    // Fatal headshot -> kills bot, sends killed:true ack, updates stats, broadcasts player_killed!
    const headHit = hostGame._handleGuestHitBot({
      fromId: 'p_guest',
      fromName: 'GuestCT',
      fromTeam: TEAM.CT,
      botId: tBot.id,
      weaponId: 'awp',
      zone: HITBOX_ZONE.HEAD,
      distance: 10,
    });
    expect(headHit).toBe(true);
    expect(tBot.alive).toBe(false);
    expect(hostGame.lan.sendBotHitAck).toHaveBeenLastCalledWith(
      expect.objectContaining({
        targetClientId: 'p_guest',
        botId: tBot.id,
        killed: true,
        isHeadshot: true,
      })
    );
    expect(hostGame.lanPlayerStats.get('p_guest').kills).toBe(1);
    expect(hostGame.lan.sendPlayerKilled).toHaveBeenCalledWith(
      expect.objectContaining({
        killerId: 'p_guest',
        victimId: tBot.id,
        weaponId: 'awp',
        isHeadshot: true,
      })
    );

    // Friendly fire ON -> CT guest hitting CT bot succeeds!
    hostGame.lanSettings.friendlyFire = true;
    const ffAllowed = hostGame._handleGuestHitBot({
      fromId: 'p_guest',
      fromName: 'GuestCT',
      fromTeam: TEAM.CT,
      botId: ctBot.id,
      weaponId: 'ak47',
      zone: HITBOX_ZONE.CHEST,
      distance: 10,
    });
    expect(ffAllowed).toBe(true);
    expect(ctBot.hp).toBeLessThan(100);

    hostGame.bots.clear();
  });

  it('_handleBotShoot hits remote enemy human LAN peers and broadcasts bot_shoot with damage payload', () => {
    const hostGame = createMockLanGame({ isHost: true, localId: 'p_1', playerTeam: TEAM.CT });
    hostGame.isLanMatch = true;
    hostGame.player.alive = false;
    hostGame.bots.spawnRoster({
      playerTeam: TEAM.CT,
      difficultyId: 'elite',
      ctCount: 0,
      tCount: 1,
    });
    const tBot = hostGame.bots.bots[0];
    tBot.spawnAt({ x: 0, y: 0, z: 0, yaw: 0 }, false);

    hostGame.lan.peers.set('p_guest', {
      id: 'p_guest',
      name: 'GuestCT',
      team: TEAM.CT,
      alive: true,
      pos: new THREE.Vector3(0, 0, -10),
    });

    const eye = new THREE.Vector3(0, 1.56, 0);
    const dir = new THREE.Vector3(0, -0.04, -1).normalize();
    hostGame._handleBotShoot(tBot, WEAPONS.ak47, eye, dir);

    expect(hostGame.lan.sendBotShoot).toHaveBeenCalledWith(
      expect.objectContaining({
        botId: tBot.id,
        botName: tBot.name,
        botTeam: TEAM.T,
        weaponId: 'ak47',
        targetPeerId: 'p_guest',
      })
    );
    const payload = hostGame.lan.sendBotShoot.mock.calls[0][0];
    expect(payload.damage).toBeGreaterThan(0);

    hostGame.bots.clear();
  });

  it('_getScoreboardEntities merges local player, remote human peers, and active/remote bots into unified Defenders vs Strikers table', () => {
    const game = createMockLanGame({ isHost: false, localId: 'p_2', playerTeam: TEAM.T });
    game.isLanMatch = true;
    game.lanSettings = { startMoney: 800 };
    game.player.name = 'GuestStriker';
    game.player.kills = 4;
    game.lan.lobbyState.players = [
      { id: 'p_1', name: 'HostDef', team: TEAM.CT, alive: true },
      { id: 'p_2', name: 'GuestStriker', team: TEAM.T, alive: true },
      { id: 'p_spec', name: 'Watcher', team: TEAM.SPECTATOR, alive: false },
    ];
    game.lanPlayerStats.set('p_1', {
      id: 'p_1',
      name: 'HostDef',
      team: TEAM.CT,
      kills: 7,
      deaths: 2,
      assists: 1,
      damageDealt: 650,
      headshots: 3,
      mvps: 2,
      money: 4200,
    });
    game.lan.remoteBots.set('bot_ct_0', {
      id: 'bot_ct_0',
      name: 'Bot_Maverick',
      team: TEAM.CT,
      alive: true,
      kills: 2,
      deaths: 1,
      damageDealt: 180,
      headshots: 0,
      mvps: 0,
      money: 2400,
    });

    const rows = game._getScoreboardEntities();
    // Spectators excluded; local player, remote human, and remote bot all merged!
    expect(rows.map((r) => r.id).sort()).toEqual(['bot_ct_0', 'p_1', 'p_2']);
    expect(rows.find((r) => r.id === 'p_1').kills).toBe(7);
    expect(rows.find((r) => r.id === 'p_2').kills).toBe(4);
    expect(rows.find((r) => r.id === 'bot_ct_0').team).toBe(TEAM.CT);
  });
});

describe('Phase 2: Auto-Join, WAN Token, Dedicated Client Mode, In-Game Chat & Vote Hotkeys', () => {
  it('parseLanTokenFromLocation and parseAutoJoinFromLocation parse query params and resolve same-origin WS/WSS cleanly', () => {
    expect(parseLanTokenFromLocation('?autojoin=1&token=secret_abc_123')).toBe('secret_abc_123');
    expect(parseLanTokenFromLocation('token=  tok99  ')).toBe('tok99');
    expect(parseLanTokenFromLocation('?lan=ws://192.168.1.5:8085')).toBeNull();
    expect(parseLanTokenFromLocation('')).toBeNull();

    expect(
      parseAutoJoinFromLocation('?autojoin=1&token=abc', {
        protocol: 'https:',
        host: 'arena-demo.trycloudflare.com',
      })
    ).toBe('wss://arena-demo.trycloudflare.com');

    expect(
      parseAutoJoinFromLocation('?autojoin=true', {
        protocol: 'http:',
        host: 'macmini.local:8085',
      })
    ).toBe('ws://macmini.local:8085');

    expect(
      parseAutoJoinFromLocation('?lan=ws://192.168.1.5:8085', {
        protocol: 'http:',
        host: '192.168.1.5:3000',
      })
    ).toBeNull();
  });

  it('getDefaultLanCandidates prioritizes same-origin single-port and HTTPS tunnel origins before :8085 while preserving Vite dev order', () => {
    // Single-port dedicated server on :8086 with default input -> same-origin FIRST (0 :8085 probes!)
    const dedCandidates = getDefaultLanCandidates('ws://localhost:8085', {
      protocol: 'http:',
      hostname: '127.0.0.1',
      host: '127.0.0.1:8086',
      port: '8086',
    });
    expect(dedCandidates[0]).toBe('ws://127.0.0.1:8086');

    // HTTPS WAN tunnel -> wss:// same-origin FIRST!
    const wanCandidates = getDefaultLanCandidates('', {
      protocol: 'https:',
      hostname: 'arena-demo.trycloudflare.com',
      host: 'arena-demo.trycloudflare.com',
      port: '',
    });
    expect(wanCandidates[0]).toBe('wss://arena-demo.trycloudflare.com');

    // Vite dev server (:3000) -> keeps ws://localhost:8085 first (no wasted HTML probe to :3000)
    const viteCandidates = getDefaultLanCandidates('ws://localhost:8085', {
      protocol: 'http:',
      hostname: '127.0.0.1',
      host: '127.0.0.1:3000',
      port: '3000',
    });
    expect(viteCandidates[0]).toBe('ws://localhost:8085');

    // Explicit custom URL typed by user -> always stays first
    const customCandidates = getDefaultLanCandidates('ws://192.168.1.99:9000', {
      protocol: 'http:',
      hostname: '127.0.0.1',
      host: '127.0.0.1:8086',
      port: '8086',
    });
    expect(customCandidates[0]).toBe('ws://192.168.1.99:9000');
    expect(customCandidates[1]).toBe('ws://127.0.0.1:8086');
  });

  it('LanClient.connect appends ?token= or &token= without duplicating existing token params', () => {
    const originalWs = window.WebSocket;
    const openedUrls = [];
    class FakeWebSocket {
      constructor(url) {
        openedUrls.push(url);
        this.readyState = 1;
        this.send = vi.fn();
        this.close = vi.fn();
      }
    }
    window.WebSocket = FakeWebSocket;

    try {
      const scene = new THREE.Scene();
      const lan = new LanClient(scene);

      lan.connect('wss://arena.example.com', 'Alex', null, 'my+tok/1');
      expect(openedUrls[0]).toBe('wss://arena.example.com?token=my%2Btok%2F1');

      lan.connect('wss://arena.example.com?room=1', 'Alex', null, 'tok2');
      expect(openedUrls[1]).toBe('wss://arena.example.com?room=1&token=tok2');

      // Already contains token -> do not duplicate
      lan.connect('wss://arena.example.com?token=existing', 'Alex', null, 'ignored');
      expect(openedUrls[2]).toBe('wss://arena.example.com?token=existing');

      lan.disconnect();
    } finally {
      window.WebSocket = originalWs;
    }
  });

  it('LanClient handles dedicated welcome, map_rotate, game_chat, vote_update, vote_result, and senders', () => {
    const scene = new THREE.Scene();
    const lan = new LanClient(scene);
    const sent = [];
    lan.connected = true;
    lan.ws = { readyState: 1, send: (raw) => sent.push(JSON.parse(raw)) };

    const onDedicatedWelcome = vi.fn();
    const onMapRotate = vi.fn();
    const onGameChat = vi.fn();
    const onVoteUpdate = vi.fn();
    const onVoteResult = vi.fn();

    lan.onDedicatedWelcome = onDedicatedWelcome;
    lan.onMapRotate = onMapRotate;
    lan.onGameChat = onGameChat;
    lan.onVoteUpdate = onVoteUpdate;
    lan.onVoteResult = onVoteResult;

    lan._handleMessage({
      type: 'welcome',
      id: 'p_5',
      team: TEAM.CT,
      isHost: true, // Even if set, dedicated forces isHost = false
      isDedicated: true,
      wanInviteUrl: 'https://demo.trycloudflare.com/?autojoin=1&token=abc',
      spawnPos: { x: -4, y: 0, z: -18, yaw: 0 },
      aliveNow: true,
      bots: [
        {
          id: 'bot_t_0',
          name: 'Bot_Viper',
          team: TEAM.T,
          pos: { x: 10, y: 0, z: 20 },
          yaw: 0,
          hp: 100,
          alive: true,
          weaponId: 'ak47',
        },
      ],
      lobby: {
        serverId: 'ded_1',
        isDedicated: true,
        phase: 'playing',
        settings: { mode: GAME_MODE.COMPETITIVE, mapId: 'de_dustline' },
        players: [{ id: 'p_5', name: 'Player5', team: TEAM.CT }],
      },
    });

    expect(lan.isDedicated).toBe(true);
    expect(lan.isHost).toBe(false);
    expect(lan.wanInviteUrl).toBe('https://demo.trycloudflare.com/?autojoin=1&token=abc');
    expect(lan.remoteBots.size).toBe(1);
    expect(lan.dedicatedWelcomeData.spawnPos).toEqual({ x: -4, y: 0, z: -18, yaw: 0 });
    expect(onDedicatedWelcome).toHaveBeenCalledTimes(1);

    // game_chat & vote_update / vote_cast / vote_result
    lan._handleMessage({
      type: 'game_chat',
      fromName: 'Ally',
      team: TEAM.CT,
      text: 'Push A',
      channel: 'team',
    });
    expect(onGameChat).toHaveBeenCalledTimes(1);

    lan._handleMessage({
      type: 'vote_update',
      vote: {
        id: 'v_1',
        kind: 'map',
        target: 'de_mirage',
        targetLabel: 'Kasbah',
        initiatorId: 'p_2',
        initiatorName: 'Voter',
        yesCount: 1,
        noCount: 0,
        neededYes: 2,
        totalEligible: 2,
        remainingSec: 20,
      },
    });
    expect(lan.activeVote.id).toBe('v_1');
    expect(lan.localVoteChoice).toBeNull();
    expect(onVoteUpdate).toHaveBeenLastCalledWith(lan.activeVote, null);

    lan.sendGameChat('Good shot', 'team');
    lan.sendVoteCast('yes');
    expect(lan.localVoteChoice).toBe('yes');
    expect(sent).toEqual([
      { type: 'game_chat', text: 'Good shot', channel: 'team' },
      { type: 'vote_cast', choice: 'yes' },
    ]);

    lan._handleMessage({
      type: 'vote_result',
      passed: true,
      kind: 'map',
      target: 'de_mirage',
      targetLabel: 'Kasbah',
    });
    expect(lan.activeVote).toBeNull();
    expect(lan.localVoteChoice).toBeNull();
    expect(onVoteResult).toHaveBeenCalledTimes(1);

    lan._handleMessage({
      type: 'map_rotate',
      mapId: 'de_mirage',
      mode: GAME_MODE.COMPETITIVE,
      reason: 'Vote passed',
    });
    expect(onMapRotate).toHaveBeenCalledTimes(1);
    expect(lan.lobbyState.settings.mapId).toBe('de_mirage');

    lan.disconnect();
  });

  it('CSGame dedicated client mode spawns 0 local bots, preserves remoteBots, never runs host round-end, and reloads cleanly on map_rotate', () => {
    const scene = new THREE.Scene();
    const mapBuilder = createFlatMapBuilder();
    const match = new MatchManager();
    const economy = new EconomySystem();
    const bomb = new BombSystem(scene, null);
    const bots = new BotManager(scene);
    const lan = new LanClient(scene);
    lan.connected = true;
    lan.localId = 'p_5';
    lan.isDedicated = true;
    lan.isHost = false;
    lan.sendRoundEnd = vi.fn();
    lan.sendBotsSync = vi.fn();
    lan._handleMessage({
      type: 'bots_sync',
      bots: [
        {
          id: 'bot_t_0',
          name: 'Bot_Viper',
          team: TEAM.T,
          pos: { x: 10, y: 0, z: 20 },
          yaw: 0,
          hp: 100,
          alive: true,
          weaponId: 'ak47',
        },
      ],
    });
    lan.lobbyState = {
      isDedicated: true,
      phase: 'playing',
      settings: {
        mode: GAME_MODE.COMPETITIVE,
        mapId: 'de_dustline',
        botMode: 'fill_teams',
        teamSize: 5,
      },
      players: [{ id: 'p_5', name: 'DropInPlayer', team: TEAM.CT, spawnSlot: 0 }],
    };
    lan.dedicatedWelcomeData = {
      spawnPos: { x: 3, y: 0, z: -12, yaw: 0.5 },
      aliveNow: true,
      matchState: {
        phase: ROUND_PHASE.LIVE,
        phaseTimer: 82,
        roundNumber: 3,
        score: { CT: 1, T: 1 },
      },
    };

    const mockGame = {
      scene,
      state: 'menu',
      isLanMatch: false,
      lanSettings: null,
      lanPlayerStats: new Map(),
      localSpawnSlot: 0,
      isSpectator: false,
      _lanBotsSyncTimer: 0,
      _lanMatchSyncTimer: 0,
      _lastDedicatedMapRotate: null,
      _pendingMatchEndTimer: null,
      _processedKillIds: new Set(),
      selectedMode: GAME_MODE.COMPETITIVE,
      selectedMapId: 'de_dustline',
      selectedTeam: TEAM.CT,
      selectedDifficulty: 'regular',
      selectedMR: 6,
      audio: createSilentAudio(),
      mapBuilder,
      match,
      economy,
      bomb,
      bots,
      lan,
      aimRange: { clear: vi.fn() },
      effects: { clearRoundEffects: vi.fn() },
      grenades: { clear: vi.fn() },
      droppedWeapons: { clear: vi.fn() },
      viewmodel: { setTeam: vi.fn(), update: vi.fn() },
      weapons: {
        setTrigger: vi.fn(),
        resetForTeam: vi.fn(),
        prepareNewRound: vi.fn(),
        giveWeapon: vi.fn(),
        slots: {},
      },
      playerCtrl: {
        position: new THREE.Vector3(),
        yaw: 0,
        pitch: 0,
        frozen: false,
        keys: {},
        spawnAt: vi.fn(function (sp) {
          this.position.set(sp.x, sp.y || 0, sp.z);
        }),
      },
      hud: {
        showBanner: vi.fn(),
        showScreen: vi.fn(),
        hideLobbyCountdown: vi.fn(),
        setMatchEndLanMode: vi.fn(),
      },
      player: {
        id: 'player',
        name: 'DropInPlayer',
        team: TEAM.CT,
        alive: true,
        hp: 100,
        armor: 0,
        hasHelmet: false,
        hasDefuseKit: false,
        money: 800,
        kills: 0,
        deaths: 0,
        assists: 0,
        damageDealt: 0,
        headshots: 0,
        mvps: 0,
        armsRaceTier: 0,
        armsRaceKillsOnTier: 0,
      },
      _loadMap: vi.fn(),
      _prewarmShaders: vi.fn(),
      _clearMovementKeys: vi.fn(),
      requestPointerLock: vi.fn(),
      _getModeDisplayLabel: CSGame.prototype._getModeDisplayLabel,
      _startLanMatch: CSGame.prototype._startLanMatch,
      _startNewRound: CSGame.prototype._startNewRound,
      _dropIntoDedicatedMatch: CSGame.prototype._dropIntoDedicatedMatch,
      _handleMapRotate: CSGame.prototype._handleMapRotate,
      _checkCompetitiveRoundEnd: CSGame.prototype._checkCompetitiveRoundEnd,
    };

    // Dropping into dedicated server -> 0 local bots, remoteBots preserved, custom spawnPos applied!
    mockGame._dropIntoDedicatedMatch();
    expect(mockGame.state).toBe('playing');
    expect(mockGame.bots.bots.length).toBe(0);
    expect(lan.remoteBots.size).toBe(1);
    expect(mockGame.playerCtrl.spawnAt).toHaveBeenLastCalledWith({ x: 3, y: 0, z: -12, yaw: 0.5 });
    expect(mockGame.match.roundNumber).toBe(3);

    // Even if local player dies, dedicated client MUST NOT locally conclude the round!
    mockGame.player.alive = false;
    mockGame._checkCompetitiveRoundEnd();
    expect(mockGame.match.phase).toBe(ROUND_PHASE.LIVE);
    expect(lan.sendRoundEnd).not.toHaveBeenCalled();

    // map_rotate seamlessly switches map & mode and shows banner
    mockGame._handleMapRotate({
      mapId: 'de_mirage',
      mode: GAME_MODE.DEATHMATCH,
      reason: 'Vote passed',
    });
    expect(mockGame.selectedMapId).toBe('de_mirage');
    expect(mockGame.selectedMode).toBe(GAME_MODE.DEATHMATCH);
    expect(mockGame._loadMap).toHaveBeenCalledWith('de_mirage', { skipPrewarm: true });
    expect(mockGame.bots.bots.length).toBe(0);
    expect(mockGame.hud.showBanner).toHaveBeenCalledWith(
      expect.stringContaining('MAP CHANGE:'),
      expect.stringContaining('Vote passed'),
      3.8,
      '#5cb3ff'
    );

    lan.disconnect();
  });

  it('CSGame in-game chat hotkeys (Y, U, /) open chat, block movement/fire while open, and F5/F6 cast live votes', () => {
    const mockGame = {
      state: 'playing',
      isLanMatch: true,
      selectedMode: GAME_MODE.COMPETITIVE,
      match: { phase: ROUND_PHASE.LIVE, isBuyAllowed: () => false },
      player: { alive: true, team: TEAM.CT },
      playerCtrl: {
        keys: { forward: true, backward: false, left: false, right: false, jump: false },
        isCrouching: false,
        isGrounded: true,
        bufferJump: vi.fn(),
      },
      weapons: {
        setTrigger: vi.fn(),
        tryFire: vi.fn(),
        equipSlot: vi.fn(),
        startReload: vi.fn(),
      },
      hud: {
        buyMenuOpen: false,
        radioMenuOpen: false,
        isGameChatOpen: false,
        openGameChat: vi.fn(function () {
          this.isGameChatOpen = true;
        }),
        renderVoteBanner: vi.fn(),
      },
      lan: {
        activeVote: { id: 'v_42', kind: 'map', target: 'de_temple' },
        sendVoteCast: vi.fn(),
      },
      _clearMovementKeys: CSGame.prototype._clearMovementKeys,
      isWeaponFiringLocked: CSGame.prototype.isWeaponFiringLocked,
      _attemptPrimaryFire: CSGame.prototype._attemptPrimaryFire,
      _handleKeyDown: CSGame.prototype._handleKeyDown,
    };

    // 1. KeyY opens All Chat, clears movement & trigger
    const yEvt = { code: 'KeyY', preventDefault: vi.fn() };
    mockGame._handleKeyDown(yEvt);
    expect(yEvt.preventDefault).toHaveBeenCalled();
    expect(mockGame.hud.openGameChat).toHaveBeenCalledWith('all', '');
    expect(mockGame.playerCtrl.keys.forward).toBe(false);
    expect(mockGame.weapons.setTrigger).toHaveBeenCalledWith(false);

    // 2. While isGameChatOpen === true, WASD movement, weapon keys, and primary fire are completely blocked!
    mockGame._handleKeyDown({ code: 'KeyW' });
    mockGame._handleKeyDown({ code: 'Digit1', key: '1' });
    expect(mockGame.playerCtrl.keys.forward).toBe(false);
    expect(mockGame.weapons.equipSlot).not.toHaveBeenCalled();
    expect(mockGame._attemptPrimaryFire(1000)).toBeNull();
    expect(mockGame.weapons.tryFire).not.toHaveBeenCalled();

    // 3. Close chat -> KeyU opens Team Chat, Slash opens '/' Command Chat
    mockGame.hud.isGameChatOpen = false;
    mockGame._handleKeyDown({ code: 'KeyU', preventDefault: vi.fn() });
    expect(mockGame.hud.openGameChat).toHaveBeenLastCalledWith('team', '');

    mockGame.hud.isGameChatOpen = false;
    mockGame._handleKeyDown({ code: 'Slash', preventDefault: vi.fn() });
    expect(mockGame.hud.openGameChat).toHaveBeenLastCalledWith('all', '/');

    // 4. Close chat -> F5 casts YES vote & F6 casts NO vote and refreshes HUD banner!
    mockGame.hud.isGameChatOpen = false;
    const f5Evt = { code: 'F5', preventDefault: vi.fn() };
    mockGame._handleKeyDown(f5Evt);
    expect(f5Evt.preventDefault).toHaveBeenCalled();
    expect(mockGame.lan.sendVoteCast).toHaveBeenCalledWith('yes');
    expect(mockGame.hud.renderVoteBanner).toHaveBeenCalledWith(mockGame.lan.activeVote, {
      localChoice: 'yes',
    });

    const f6Evt = { code: 'F6', preventDefault: vi.fn() };
    mockGame._handleKeyDown(f6Evt);
    expect(f6Evt.preventDefault).toHaveBeenCalled();
    expect(mockGame.lan.sendVoteCast).toHaveBeenCalledWith('no');
    expect(mockGame.hud.renderVoteBanner).toHaveBeenCalledWith(mockGame.lan.activeVote, {
      localChoice: 'no',
    });
  });

  it('CSGame._initLanDiscovery handles ?autojoin=1&token=... resolving same-origin WS URL and populating token input', () => {
    const originalUrl = window.location.href;
    window.history.replaceState({}, '', '/?autojoin=1&token=wan_tok_77');

    try {
      const mockGame = {
        hud: {
          setLanUrlInput: vi.fn(),
          setLanTokenInput: vi.fn(),
          switchMenuTab: vi.fn(),
          setLanStatus: vi.fn(),
          showLanInvitePrompt: vi.fn(),
        },
        _detectAndRenderLanServer: vi.fn(),
      };

      CSGame.prototype._initLanDiscovery.call(mockGame);

      const expectedWs = `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;
      expect(mockGame.hud.setLanTokenInput).toHaveBeenCalledWith('wan_tok_77');
      expect(mockGame.hud.setLanUrlInput).toHaveBeenCalledWith(expectedWs);
      expect(mockGame.hud.switchMenuTab).toHaveBeenCalledWith('lan');
      expect(mockGame.hud.showLanInvitePrompt).toHaveBeenCalledWith({
        wsUrl: expectedWs,
        serverInfo: null,
        token: 'wan_tok_77',
      });
    } finally {
      window.history.replaceState({}, '', originalUrl);
    }
  });
});

describe('Hosted LAN Resilience: Host Migration, Fill Teams Backfill & Empty-Team Guard', () => {
  it('promotes Guest to Host mid-match by adopting live remoteBots into simulated BotAgents and backfilling on next round', () => {
    const scene = new THREE.Scene();
    const mapBuilder = createFlatMapBuilder();
    const match = new MatchManager();
    const economy = new EconomySystem();
    const bomb = new BombSystem(scene, null);
    const bots = new BotManager(scene);
    const lan = new LanClient(scene);
    lan.connected = true;
    lan.localId = 'p_2';
    lan.isHost = false;
    lan.isDedicated = false;
    lan.sendMatchSync = vi.fn();
    lan.sendBotsSync = vi.fn();
    lan.sendRoundStart = vi.fn();
    lan.sendRoundEnd = vi.fn();

    // Guest starts with 0 local bots and 4 host-synced remoteBots (2 CT + 2 T) in 3v3 Fill Teams
    lan._handleMessage({
      type: 'bots_sync',
      bots: [
        {
          id: 'bot_ct_0',
          name: 'Bot_Viper',
          team: TEAM.CT,
          pos: { x: -8, y: 0, z: -18 },
          yaw: 0.2,
          hp: 85,
          alive: true,
          weaponId: 'm4a4',
          kills: 2,
          money: 3200,
        },
        {
          id: 'bot_ct_1',
          name: 'Bot_Hawk',
          team: TEAM.CT,
          pos: { x: -6, y: 0, z: -18 },
          yaw: 0.1,
          hp: 0,
          alive: false,
          weaponId: 'usps',
        },
        {
          id: 'bot_t_0',
          name: 'Bot_Reaper',
          team: TEAM.T,
          pos: { x: 8, y: 0, z: 18 },
          yaw: 3.1,
          hp: 100,
          alive: true,
          hasBomb: true,
          weaponId: 'ak47',
        },
        {
          id: 'bot_t_1',
          name: 'Bot_Ghost',
          team: TEAM.T,
          pos: { x: 6, y: 0, z: 18 },
          yaw: 3.1,
          hp: 100,
          alive: true,
          weaponId: 'galil',
        },
      ],
    });
    expect(lan.remoteBots.size).toBe(4);
    expect(bots.bots.length).toBe(0);

    match.startMatch({ mode: GAME_MODE.COMPETITIVE, mrFormat: 3, freezeDuration: 3 });
    match.phase = ROUND_PHASE.LIVE;

    const mockGame = {
      scene,
      state: 'playing',
      isLanMatch: true,
      isSpectator: false,
      localSpawnSlot: 0,
      selectedMode: GAME_MODE.COMPETITIVE,
      selectedDifficulty: 'regular',
      lanSettings: {
        mode: GAME_MODE.COMPETITIVE,
        botMode: 'fill_teams',
        teamSize: 3,
        startMoney: 800,
      },
      lanPlayerStats: new Map(),
      _waitingForOpponentShown: false,
      _pendingAutoReloadWeaponId: null,
      fastForward: false,
      mapBuilder,
      match,
      economy,
      bomb,
      bots,
      lan,
      audio: createSilentAudio(),
      effects: { clearRoundEffects: vi.fn() },
      grenades: { clear: vi.fn() },
      droppedWeapons: { clear: vi.fn() },
      weapons: { setTrigger: vi.fn(), resetForTeam: vi.fn(), prepareNewRound: vi.fn(), slots: {} },
      playerCtrl: { position: new THREE.Vector3(), yaw: 0, frozen: false, spawnAt: vi.fn() },
      hud: {
        showBanner: vi.fn(),
        setMatchEndLanMode: vi.fn(),
        addGameChatMessage: vi.fn(),
      },
      player: {
        id: 'player',
        name: 'Dad',
        team: TEAM.T,
        alive: true,
        hp: 100,
        armor: 0,
        hasHelmet: false,
        hasDefuseKit: false,
        money: 800,
        kills: 0,
        deaths: 0,
        assists: 0,
        damageDealt: 0,
        headshots: 0,
        mvps: 0,
      },
      _clearMovementKeys: vi.fn(),
      _startNewRound: CSGame.prototype._startNewRound,
      _checkCompetitiveRoundEnd: CSGame.prototype._checkCompetitiveRoundEnd,
      _concludeCompetitiveRound: CSGame.prototype._concludeCompetitiveRound,
      _getScoreboardEntities: CSGame.prototype._getScoreboardEntities,
    };

    // Original Host (p_1, CT) disconnects -> server promotes p_2 (Dad) to Host!
    const onHostChanged = vi.fn((nowIsHost, prevIsHost) => {
      if (nowIsHost && !prevIsHost) {
        CSGame.prototype._handleLanHostMigration.call(mockGame);
      }
    });
    lan.onHostChanged = onHostChanged;
    lan._handleMessage({
      type: 'lobby_state',
      lobby: {
        hostId: 'p_2',
        isDedicated: false,
        phase: 'playing',
        settings: mockGame.lanSettings,
        players: [{ id: 'p_2', name: 'Dad', team: TEAM.T }],
      },
    });

    expect(onHostChanged).toHaveBeenCalledWith(true, false, expect.any(Object));
    // Remote puppets cleared & promoted into live simulated BotAgents preserving exact combat state & C4!
    expect(lan.remoteBots.size).toBe(0);
    expect(bots.bots.length).toBe(4);
    expect(bots.getBotById('bot_ct_0').hp).toBe(85);
    expect(bots.getBotById('bot_ct_0').kills).toBe(2);
    expect(bots.getBotById('bot_ct_1').alive).toBe(false);
    expect(bomb.carrierId).toBe('bot_t_0');
    expect(lan.sendMatchSync).toHaveBeenCalled();
    expect(lan.sendBotsSync).toHaveBeenCalled();

    // Round MUST NOT end instantaneously since CT still has a living adopted bot!
    mockGame._checkCompetitiveRoundEnd();
    expect(match.phase).toBe(ROUND_PHASE.LIVE);

    // Next round starts -> Fill Teams (3v3) automatically backfills the departed CT host's slot (3 CT bots + 2 T bots + Dad = 3v3!)
    match.roundNumber = 2;
    match.phase = ROUND_PHASE.FREEZE;
    mockGame._startNewRound(false);
    expect(bots.bots.filter((b) => b.team === TEAM.CT).length).toBe(3);
    expect(bots.bots.filter((b) => b.team === TEAM.T).length).toBe(2);
    expect(bots.bots.every((b) => b.alive)).toBe(true);

    bots.clear();
    lan.disconnect();
  });

  it('pauses instant-victory elimination loops in Strict PvP when the opposing team empties after disconnect', () => {
    const scene = new THREE.Scene();
    const match = new MatchManager();
    match.startMatch({ mode: GAME_MODE.COMPETITIVE, mrFormat: 3 });
    match.phase = ROUND_PHASE.LIVE;

    const lan = new LanClient(scene);
    lan.connected = true;
    lan.localId = 'p_1';
    lan.isHost = true;
    lan.isDedicated = false;
    lan.sendRoundEnd = vi.fn();

    const onPeerLeave = vi.fn();
    lan.onPeerLeave = onPeerLeave;
    lan._handleMessage({
      type: 'peer_join',
      peer: { id: 'p_2', name: 'Son', team: TEAM.T },
    });
    expect(lan.peers.size).toBe(1);

    const mockGame = {
      isLanMatch: true,
      isSpectator: false,
      _waitingForOpponentShown: false,
      match,
      bomb: { state: BOMB_STATE.CARRIED },
      bots: { bots: [] },
      lan,
      player: { id: 'player', name: 'Dad', team: TEAM.CT, alive: true },
      hud: { showBanner: vi.fn() },
      _concludeCompetitiveRound: vi.fn(),
    };

    // Son disconnects -> peer_leave fires callback & empties T team
    lan._handleMessage({ type: 'peer_leave', id: 'p_2' });
    expect(onPeerLeave).toHaveBeenCalledWith({ id: 'p_2', name: 'Son', team: TEAM.T });
    expect(lan.peers.size).toBe(0);

    // _checkCompetitiveRoundEnd MUST NOT award instant CT victory while T has 0 total combatants!
    CSGame.prototype._checkCompetitiveRoundEnd.call(mockGame);
    expect(mockGame._concludeCompetitiveRound).not.toHaveBeenCalled();
    expect(match.phase).toBe(ROUND_PHASE.LIVE);
    expect(mockGame.hud.showBanner).toHaveBeenCalledWith(
      'WAITING FOR OPPONENT',
      expect.stringContaining('Return to Lobby'),
      5.0,
      '#f0b23a'
    );

    // Second tick does not spam the banner repeatedly
    CSGame.prototype._checkCompetitiveRoundEnd.call(mockGame);
    expect(mockGame.hud.showBanner).toHaveBeenCalledTimes(1);

    // Once an opponent joins and later dies (tTotal = 1, tAlive = 0), elimination concludes normally!
    lan._handleMessage({
      type: 'peer_join',
      peer: { id: 'p_3', name: 'SonRejoined', team: TEAM.T },
    });
    lan.peers.get('p_3').alive = false;
    CSGame.prototype._checkCompetitiveRoundEnd.call(mockGame);
    expect(mockGame._concludeCompetitiveRound).toHaveBeenCalledWith(TEAM.CT, 'elimination');

    lan.disconnect();
  });

  it('LanClient isolates unexpected handler exceptions and passes close code metadata on unexpected disconnects', () => {
    const originalWs = window.WebSocket;
    let fakeWs = null;
    class FakeWebSocket {
      constructor() {
        this.readyState = 1;
        this.send = vi.fn();
        this.close = vi.fn();
        fakeWs = this;
      }
    }
    window.WebSocket = FakeWebSocket;
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const scene = new THREE.Scene();
      const lan = new LanClient(scene);
      const statusCalls = [];
      lan.onStatusChange = (status, msg, meta) => statusCalls.push({ status, msg, meta });
      lan.onGameChat = () => {
        throw new Error('simulated consumer error');
      };

      lan.connect('ws://127.0.0.1:8085', 'Player1');
      fakeWs.onopen();

      // Consumer exception inside onmessage must NOT crash the socket loop
      expect(() =>
        fakeWs.onmessage({ data: JSON.stringify({ type: 'game_chat', text: 'hi' }) })
      ).not.toThrow();
      expect(errSpy).toHaveBeenCalled();

      // Unexpected close code 1006 surfaces diagnostic status & unexpected: true
      fakeWs.onclose({ code: 1006, reason: 'Abnormal Closure' });
      const last = statusCalls[statusCalls.length - 1];
      expect(last.status).toBe('disconnected');
      expect(last.msg).toContain('1006');
      expect(last.meta).toEqual({ code: 1006, reason: 'Abnormal Closure', unexpected: true });
    } finally {
      errSpy.mockRestore();
      window.WebSocket = originalWs;
    }
  });
});
