/**
 * CSGame - Master Three.js Tactical Strike Engine Orchestrator
 * Unifies rendering, HDR post-processing, 3D viewmodels, procedural maps, tactical gunplay & spray patterns,
 * grenades, C4 Bomb Defusal, 5v5 tactical bots, Economy, Deathmatch, Arms Race,
 * 3jsAim Pro 3D Range, career progression, LAN multiplayer, and broadcast HUD.
 */

import * as THREE from 'three';

import { CSAudioEngine } from './audio/CSAudioEngine.js';
import {
  BOMB_CONFIG,
  DEFAULT_CS_SETTINGS,
  ECONOMY,
  GAME_MODE,
  HITBOX_ZONE,
  RADIO_COMMANDS,
  ROUND_PHASE,
  STORAGE_KEYS,
  TEAM,
} from './constants.js';
import { DamageTracker } from './core/DamageTracker.js';
import { RadarIntel } from './core/RadarIntel.js';
import { EffectsManager } from './engine/EffectsManager.js';
import { PostProcessPipeline } from './engine/PostProcessPipeline.js';
import { TextureFactory } from './engine/TextureFactory.js';
import { ViewmodelRenderer } from './engine/ViewmodelRenderer.js';
import { BOMB_STATE, BombSystem } from './entities/BombSystem.js';
import { BotManager } from './entities/BotAI.js';
import { DroppedWeaponManager } from './entities/DroppedWeaponManager.js';
import { GrenadeManager } from './entities/GrenadeManager.js';
import { MapBuilder } from './maps/MapBuilder.js';
import { MAPS } from './maps/mapsData.js';
import { AimRangeManager } from './modes/AimRangeManager.js';
import { EconomySystem } from './modes/EconomySystem.js';
import { MatchManager } from './modes/MatchManager.js';
import {
  buildShareInviteUrl,
  copyTextToClipboard,
  detectLanServer,
  discoverLanServersViaApi,
  getDefaultLanCandidates,
  LanClient,
  parseAutoJoinFromLocation,
  parseLanInviteFromLocation,
  parseLanTokenFromLocation,
  wsUrlToHttpInfoUrl,
} from './net/LanClient.js';
import { PlayerController } from './player/PlayerController.js';
import {
  computeBackstabCheck,
  countOccludingWalls,
  hasLineOfSight,
  resolveMeleeSweepCandidate,
} from './sim/SharedSim.js';
import { HUDManager } from './ui/HUDManager.js';
import {
  ARMS_RACE_LADDER,
  calculateShotDamage,
  WEAPON_SLOT,
  WEAPONS,
} from './weapons/WeaponCatalog.js';
import { CSWeaponSystem } from './weapons/WeaponSystem.js';

function playReloadAudio(audio, weaponId) {
  if (!audio) {
    return;
  }
  if (typeof audio.playReloadSound === 'function') {
    audio.playReloadSound(weaponId);
  } else if (typeof audio.playReload === 'function') {
    audio.playReload();
  }
}

function sanitizeCallsign(rawName, fallback = 'Player') {
  if (typeof rawName !== 'string') {
    return fallback;
  }
  let cleaned = '';
  for (let i = 0; i < rawName.length; i++) {
    const code = rawName.charCodeAt(i);
    if (code >= 32 && code !== 127) {
      cleaned += rawName[i];
    }
  }
  cleaned = cleaned.replace(/\s+/g, ' ').trim().slice(0, 16).trim();
  return cleaned || fallback;
}

export class CSGame {
  constructor() {
    this.canvas = document.getElementById('gameCanvas');
    this.state = 'menu'; // 'menu' | 'playing' | 'paused' | 'ended'
    this.selectedMode = GAME_MODE.COMPETITIVE;
    this.selectedMapId = 'de_dustline';
    this.selectedTeam = TEAM.CT;
    this.selectedDifficulty = 'regular';
    this.selectedMR = 6;

    // Persistent settings & career progression
    const hasSavedSettings = (() => {
      try {
        return Boolean(localStorage.getItem(STORAGE_KEYS.SETTINGS));
      } catch {
        return false;
      }
    })();
    this.settings = this._loadJSON(STORAGE_KEYS.SETTINGS, { ...DEFAULT_CS_SETTINGS });
    this.career = this._loadJSON(STORAGE_KEYS.CAREER, {
      xp: 0,
      matches: 0,
      wins: 0,
      kills: 0,
      headshots: 0,
    });
    this.activeSkinId = this._loadJSON(STORAGE_KEYS.SKIN, 'standard');
    const savedCallsign = this._loadCallsign();

    // Three.js Renderer, World Scene & Camera
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      this.settings.fov,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.08,
      360
    );
    const probedSoftwareWebGL = this._probeSoftwareWebGL();
    this.renderer = this._initRenderer({ softwareWebGL: probedSoftwareWebGL });
    this._isSoftwareWebGL = probedSoftwareWebGL || this._isSoftwareWebGLRenderer(this.renderer);
    if (this._isSoftwareWebGL && this.renderer?.setPixelRatio) {
      this.renderer.setPixelRatio(0.5);
    }
    if (!hasSavedSettings && this._isSoftwareWebGL) {
      this.settings.graphicsQuality = 'performance';
      this.settings.shadows = false;
      if (this.renderer?.shadowMap) {
        this.renderer.shadowMap.enabled = false;
      }
    }

    // Core Subsystems
    this.textures = new TextureFactory({ softwareWebGL: this._isSoftwareWebGL });
    this.mapBuilder = new MapBuilder(
      this.scene,
      this.textures,
      this._isSoftwareWebGL ? null : this.renderer
    );
    this.postProcess = new PostProcessPipeline(this.renderer, {
      quality: this.settings.graphicsQuality || 'ultra',
      width: window.innerWidth,
      height: window.innerHeight,
      exposure: 1.06,
    });
    this.viewmodel = new ViewmodelRenderer();
    this.viewmodel.setSkin(this.activeSkinId);
    this.viewmodel.setLeftHanded(Boolean(this.settings.leftHanded));
    this.effects = new EffectsManager(this.scene);
    this.audio = new CSAudioEngine();
    this.audio.setVolume(this.settings.volume);
    this.audio.setVoiceEnabled(this.settings.voiceAnnouncer);
    this.audio.setOcclusionProvider((listenerPos, soundPos) =>
      countOccludingWalls(listenerPos, soundPos, this.mapBuilder?.colliders || [])
    );
    this.radarIntel = new RadarIntel();
    this.damageTracker = new DamageTracker();
    this._killerCamPos = null;
    this._killerCamTimer = 0;

    this.playerCtrl = new PlayerController(this.camera);
    this.weapons = new CSWeaponSystem();
    this.economy = new EconomySystem();
    this.match = new MatchManager();
    this.bots = new BotManager(this.scene);
    this.grenades = new GrenadeManager(this.scene, this.effects, this.audio);
    this.bomb = new BombSystem(this.scene, this.audio);
    // Keep C4 LED PointLight permanently attached to scene at visible=true so showing/hiding
    // bomb.mesh on drop/plant never mutates NUM_POINT_LIGHTS or triggers GLSL shader recompiles!
    if (this.bomb.ledLight && this.bomb.ledLight.parent !== this.scene) {
      this.bomb.ledLight.parent?.remove(this.bomb.ledLight);
      this.bomb.ledLight.visible = true;
      this.bomb.ledLight.intensity = 0;
      this.bomb.ledLight.position.set(0, -100, 0);
      this.scene.add(this.bomb.ledLight);
    }
    this.droppedWeapons = new DroppedWeaponManager(this.scene);
    this.aimRange = new AimRangeManager(this.scene);
    this.lan = new LanClient(this.scene);

    // Local Player Entity Record
    this.player = {
      id: 'player',
      name: savedCallsign,
      team: TEAM.CT,
      hp: 100,
      armor: 0,
      hasHelmet: false,
      hasDefuseKit: false,
      money: ECONOMY.START_MONEY,
      alive: true,
      kills: 0,
      deaths: 0,
      assists: 0,
      damageDealt: 0,
      headshots: 0,
      mvps: 0,
      armsRaceTier: 0,
      armsRaceKillsOnTier: 0,
      respawnTimer: 0,
    };

    // Runtime trackers
    this.raycaster = new THREE.Raycaster();
    this.interactHeld = false;
    this.spectateIndex = 0;
    this.fastForward = false;
    this.menuFlyAngle = 0;
    this._menuShadowFocus = new THREE.Vector3(0, 0, -6);
    this.lastFrameTime = performance.now();
    this.fps = 60;
    this.fpsFrames = 0;
    this.fpsAccum = 0;
    this.lastMoveSpeedRatio = 0;
    this._pendingAutoReloadWeaponId = null;
    this.detectedLanServer = null;
    this._lanDetectRequestId = 0;
    this._lastAutoFilledLanUrl = 'ws://localhost:8085';

    // Synchronized LAN Lobby & Match state
    this.isLanMatch = false;
    this.lanSettings = null;
    this.lanPlayerStats = new Map();
    this.localSpawnSlot = 0;
    this.isSpectator = false;
    this._lanBotsSyncTimer = 0;
    this._lanMatchSyncTimer = 0;
    this._lanScanRequestId = 0;
    this._lanServers = [];
    this._lanHostnameLocal = null;
    this._activeInviteWsUrl = null;
    this._activeInviteToken = null;
    this._lastDedicatedMapRotate = null;
    this._pendingMatchEndTimer = null;
    this._processedKillIds = new Set();
    this._waitingForOpponentShown = false;

    // HUD & Menu Controller
    this.hud = new HUDManager({
      softwareWebGL: this._isSoftwareWebGL,
      onSelectMode: (mode) => {
        this.selectedMode = mode;
        if (mode === GAME_MODE.AIM_RANGE) {
          this.selectedMapId = 'fy_aimyard';
          document.querySelectorAll('.choice-card[data-map]').forEach((c) => {
            c.classList.toggle('active', c.dataset.map === 'fy_aimyard');
          });
        }
      },
      onSelectMap: (mapId) => {
        this.selectedMapId = mapId;
        if (this.state === 'menu') {
          this._loadMap(mapId);
        }
      },
      onSelectTeam: (team) => {
        this.selectedTeam = team;
      },
      onSelectDifficulty: (diff) => {
        this.selectedDifficulty = diff;
      },
      onSelectMR: (mr) => {
        this.selectedMR = mr;
      },
      onStartGame: () => this.startMatch(),
      onResumeGame: () => this.resumeGame(),
      onQuitToMenu: () => this.quitToMenu(),
      onBuyItem: (itemId) => this._handlePlayerBuy(itemId),
      onAutobuy: () => this._handleAutobuy(),
      onRebuy: () => this._handleRebuy(),
      onRequestPointerLock: () => this.requestPointerLock(),
      onSelectSkin: (skinId) => {
        this.activeSkinId = skinId;
        this._saveJSON(STORAGE_KEYS.SKIN, skinId);
        this.viewmodel.setSkin(skinId);
        this.hud.renderArmory(this.career, this.activeSkinId);
      },
      onSettingChange: (key, val) => this._updateSetting(key, val),
      onChangeCallsign: (name) => this._setPlayerCallsign(name),
      onLanConnect: (url, name, tokenArg) => {
        const cleanName = this._setPlayerCallsign(name || this.player.name || 'Player', {
          skipRemoteSync: true,
        });
        const token = tokenArg || this.hud.getLanTokenInput?.() || this._activeInviteToken || null;
        this.hud.hideLanInvitePrompt?.();
        this._fetchLobbyMeta(url);
        this.lan?.connect?.(url, cleanName, null, token);
      },
      onLanDisconnect: () => this._leaveLanLobby(),
      onOpenLanTab: () => {
        this._detectAndRenderLanServer();
        this._scanLanServers();
      },
      onLanDetect: () => this._detectAndRenderLanServer(),
      onLanSelectIp: (ip, info) => this._handleLanSelectIp(ip, info),
      onLanCopyAddress: (text, btnKey = 'lanCopyAddressBtn') => this._handleLanCopy(btnKey, text),
      onLanCopyLink: (text, btnKey = 'lanCopyLinkBtn') => this._handleLanCopy(btnKey, text),
      onLanCopyWanLink: (wanUrl, btnEl) => this._handleLanCopyWan(wanUrl, btnEl),
      onLanScan: () => this._scanLanServers(),
      onLanHostLobby: (name) => this._hostLanLobby(name),
      onLanJoinServer: (wsUrl, name, optsOrSrv) => this._joinLanServer(wsUrl, name, optsOrSrv),
      onLanLeaveLobby: () => this._leaveLanLobby(),
      onLanDropIn: () => this._dropIntoDedicatedMatch(),
      onLanProfileChange: (name) => this._handleLanProfileChange(name),
      onLanSelectTeam: (team) => {
        if (this.lan?.connected) {
          this.lan.selectTeam(team);
        }
      },
      onLanToggleReady: (readyArg) => this._handleLanToggleReady(readyArg),
      onLanUpdateSettings: (settings) => {
        if (this.lan?.connected && this.lan.isHost && !this.lan.isDedicated) {
          this.lan.updateSettings(settings);
        }
      },
      onLanBalanceTeams: () => {
        if (this.lan?.connected && this.lan.isHost && !this.lan.isDedicated) {
          this.lan.balanceTeams();
        }
      },
      onLanLaunchMatch: () => {
        if (this.lan?.connected && this.lan.isHost && !this.lan.isDedicated) {
          this.lan.launchMatch();
        }
      },
      onLanLobbyChat: (text) => {
        const trimmed = String(text || '').trim();
        if (trimmed && this.lan?.connected) {
          const nameMatch = trimmed.match(/^\/(?:name|nick)(?:\s+(.*))?$/i);
          if (nameMatch) {
            const sanitized = sanitizeCallsign(nameMatch[1] || '', '');
            if (sanitized) {
              this._setPlayerCallsign(sanitized, { skipRemoteSync: true });
            }
          }
          this.lan.sendLobbyChat(trimmed);
        }
      },
      onLanReturnToLobby: () => this._requestReturnToLobby(),
      onGameChatSubmit: (text, channel) => this._handleGameChatSubmit(text, channel),
      onGameChatClose: () => this._handleGameChatClose(),
    });

    this.hud.syncSettingsUI(this.settings);
    this.hud.setCallsign?.(this.player.name);
    this.hud.renderArmory(this.career, this.activeSkinId);

    this._bindLanEvents();
    this._bindInputs();

    // Load default sunlit desert map immediately for live 3D menu background!
    this._loadMap(this.selectedMapId);
    this.hud.showScreen('menu');

    // Auto-detect LAN server or handle shared ?lan= invite link on startup
    this._initLanDiscovery();

    // Expose safe debug/test handle
    window.tacticalStrikeGame = this;
    this._animate();
  }

  _isSoftwareWebGLContext(gl) {
    if (!gl) {
      return false;
    }
    const debugExt = gl.getExtension?.('WEBGL_debug_renderer_info');
    const unmasked = debugExt ? gl.getParameter?.(debugExt.UNMASKED_RENDERER_WEBGL) : '';
    const baseRenderer = gl.getParameter?.(gl.RENDERER) || '';
    return /swiftshader|llvmpipe|software\s+rasterizer|softpipe|subzero/i.test(
      `${String(unmasked || '')} ${String(baseRenderer)}`
    );
  }

  _probeSoftwareWebGL() {
    try {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
        return false;
      }
      const probe = document.createElement('canvas');
      probe.width = 1;
      probe.height = 1;
      const gl = probe.getContext?.('webgl2') || probe.getContext?.('webgl');
      const isSoft = this._isSoftwareWebGLContext(gl);
      gl?.getExtension?.('WEBGL_lose_context')?.loseContext?.();
      return isSoft;
    } catch {
      return false;
    }
  }

  _isSoftwareWebGLRenderer(renderer) {
    try {
      return this._isSoftwareWebGLContext(renderer?.getContext?.());
    } catch {
      return false;
    }
  }

  _initRenderer({ softwareWebGL = false } = {}) {
    try {
      const renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: !softwareWebGL,
        powerPreference: softwareWebGL ? 'low-power' : 'high-performance',
      });
      renderer.setPixelRatio(softwareWebGL ? 0.5 : Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(window.innerWidth, window.innerHeight);
      renderer.shadowMap.enabled = softwareWebGL ? false : Boolean(this.settings.shadows);
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
      renderer.autoClear = false;
      return renderer;
    } catch (err) {
      console.error('WebGL initialization failed:', err);
      return null;
    }
  }

  _loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) {
        return fallback;
      }
      const parsed = JSON.parse(raw);
      return typeof fallback === 'object' && fallback !== null
        ? { ...fallback, ...parsed }
        : parsed;
    } catch {
      return fallback;
    }
  }

  _saveJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // ignore quota/private mode errors
    }
  }

  _loadCallsign() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.CALLSIGN);
      if (!raw) {
        return 'Player';
      }
      let val = raw;
      if (raw.startsWith('"') && raw.endsWith('"')) {
        try {
          const parsed = JSON.parse(raw);
          if (typeof parsed === 'string') {
            val = parsed;
          }
        } catch {
          // keep raw string
        }
      }
      return sanitizeCallsign(val, 'Player');
    } catch {
      return 'Player';
    }
  }

  _saveCallsign(cleanName) {
    try {
      localStorage.setItem(STORAGE_KEYS.CALLSIGN, cleanName);
    } catch {
      // ignore quota/private mode errors
    }
  }

  _setPlayerCallsign(rawName, { skipRemoteSync = false } = {}) {
    const clean = sanitizeCallsign(rawName, 'Player');
    if (this.player) {
      this.player.name = clean;
    }
    CSGame.prototype._saveCallsign.call(this, clean);
    this.hud?.setCallsign?.(clean);

    const localNetId = this.lan?.localId;
    if (localNetId && this.lanPlayerStats?.has?.(localNetId)) {
      const stat = this.lanPlayerStats.get(localNetId);
      if (stat) {
        stat.name = clean;
      }
    }
    if (localNetId && Array.isArray(this.lan?.lobbyState?.players)) {
      const me = this.lan.lobbyState.players.find((p) => p && p.id === localNetId);
      if (me) {
        me.name = clean;
      }
    }

    if (!skipRemoteSync && this.lan?.connected && typeof this.lan.setProfile === 'function') {
      this.lan.setProfile(clean);
    }

    if (this.hud?.renderScoreboard && this.match) {
      const allEntities = CSGame.prototype._getScoreboardEntities.call(this);
      const localId = this.isLanMatch ? this.lan?.localId || 'player' : 'player';
      this.hud.renderScoreboard(
        this.match,
        this.mapBuilder?.currentMap?.displayName || '',
        allEntities,
        localId
      );
    }
    return clean;
  }

  _updateSetting(key, val) {
    this.settings[key] = val;
    this._saveJSON(STORAGE_KEYS.SETTINGS, this.settings);
    if (key === 'volume') {
      this.audio.setVolume(val);
    } else if (key === 'voiceAnnouncer') {
      this.audio.setVoiceEnabled(val);
    } else if (key === 'fov') {
      this.camera.fov = val;
      this.camera.updateProjectionMatrix();
    } else if (key === 'shadows' && this.renderer) {
      this.renderer.shadowMap.enabled = Boolean(val);
    } else if (key === 'graphicsQuality' && this.postProcess) {
      this.postProcess.setQuality(val);
      this.mapBuilder.setVolumetricsActive?.(this.postProcess.isVolumetricsActive());
      this._prewarmShaders?.();
    } else if (key === 'leftHanded') {
      this.viewmodel?.setLeftHanded?.(Boolean(val));
    }
    if (String(key).startsWith('crosshair')) {
      this.hud?.renderCrosshairPreview?.(this.settings);
    }
  }

  _bindLanEvents() {
    this.lan.onStatusChange = (status, msg, meta = null) => {
      this.hud.setLanStatus?.(msg, status === 'connected');
      if (status === 'connected') {
        this.hud.addRadioMessage?.('LAN', msg);
      } else if (status === 'disconnected') {
        this.hud.hideLobbyCountdown?.();
        const wasInMatch = Boolean(this.isLanMatch && this.state !== 'menu');
        if (wasInMatch) {
          this.isLanMatch = false;
          this.lanSettings = null;
          this.isSpectator = false;
          this._waitingForOpponentShown = false;
          this.quitToMenu();
          this.hud.switchMenuTab?.('lan');
          if (meta?.unexpected) {
            this.hud.setLobbyNotice?.(
              `Connection to LAN server lost (${msg || 'disconnected'}). Click Search LAN or Connect to rejoin.`,
              true
            );
          }
        }
        this.hud.renderLanLobby?.(null);
      } else if (status === 'error') {
        this.hud.setLobbyNotice?.(msg, true);
      }
    };

    this.lan.onWelcome = (msg) => {
      if (msg.lobby) {
        this._handleLobbyState(msg.lobby);
        if (
          !msg.lobby.isDedicated &&
          msg.lobby.phase === 'playing' &&
          msg.lobby.settings?.allowMidMatchJoin &&
          this.state === 'menu'
        ) {
          this._startLanMatch({
            settings: msg.lobby.settings,
            players: msg.lobby.players,
            hostId: msg.lobby.hostId,
            roundNumber: msg.lobby.matchState?.roundNumber || 1,
            matchState: msg.lobby.matchState || null,
          });
        }
      }
    };

    this.lan.onDedicatedWelcome = (msg) => {
      if (msg.lobby) {
        this._handleLobbyState(msg.lobby);
      }
    };

    this.lan.onLobbyState = (lobby) => {
      this._handleLobbyState(lobby);
    };

    this.lan.onLobbyCountdown = (msg) => {
      if (msg.cancelled || !Number.isFinite(Number(msg.seconds)) || Number(msg.seconds) <= 0) {
        this.hud.hideLobbyCountdown?.();
        return;
      }
      const settings = msg.settings || this.lan.lobbyState?.settings || {};
      const mapName = MAPS[settings.mapId]?.displayName || settings.mapId || 'Sandstorm';
      this.hud.showLobbyCountdown?.(Number(msg.seconds), {
        mapName,
        modeLabel: this._getModeDisplayLabel(settings.mode),
        botSummary: this._getBotModeSummary(settings),
      });
    };

    this.lan.onMatchStart = (msg) => {
      this.hud.hideLobbyCountdown?.();
      if (this.lan?.isDedicated) {
        // Stay in Dedicated Lobby until player explicitly clicks Drop Into Match
        if (this.state === 'menu') {
          if (this.lan.lobbyState) {
            this._handleLobbyState(this.lan.lobbyState);
          }
          return;
        }
        // Avoid duplicate map reload if map_rotate already reloaded this exact map+mode
        const targetMap = msg.settings?.mapId || this.selectedMapId;
        const targetMode = msg.settings?.mode || this.selectedMode;
        if (
          this._lastDedicatedMapRotate &&
          this._lastDedicatedMapRotate.mapId === targetMap &&
          this._lastDedicatedMapRotate.mode === targetMode &&
          Date.now() - this._lastDedicatedMapRotate.ts < 500
        ) {
          if (msg.matchState) {
            this.match.applyRemoteSync(msg.matchState);
          }
          return;
        }
      }
      this._startLanMatch(msg);
    };

    this.lan.onMapRotate = (msg) => {
      this._handleMapRotate(msg);
    };

    this.lan.onGameChat = (msg) => {
      this.hud.addGameChatMessage?.(msg);
    };

    this.lan.onVoteUpdate = (vote, localChoice) => {
      this.hud.renderVoteBanner?.(vote, { localChoice });
    };

    this.lan.onVoteResult = (msg) => {
      this.hud.renderVoteBanner?.(null);
      if (msg) {
        const text = msg.passed
          ? `Vote passed: ${msg.targetLabel || msg.target || 'applying change'}`
          : `Vote failed: ${msg.targetLabel || msg.target || 'not enough votes'}`;
        this.hud.addGameChatMessage?.({
          fromName: 'VOTE',
          text,
          isSystem: true,
        });
      }
    };

    this.lan.onReturnToLobby = (msg) => {
      this._handleReturnToLobby(msg);
    };

    this.lan.onLobbyChat = (msg) => {
      this.hud.appendLobbyChat?.(msg);
      if (this.state === 'playing') {
        this.hud.addRadioMessage?.(msg.fromName || 'Player', msg.text || '');
      }
    };

    this.lan.onLobbyError = (msg) => {
      this.hud.setLobbyNotice?.(msg.message || msg.error || 'Lobby action failed', true);
    };

    this.lan.onMatchSync = (msg) => {
      if (
        !this.isLanMatch ||
        (this.lan.isHost && !this.lan.isDedicated) ||
        this.state !== 'playing'
      ) {
        return;
      }
      const prevPhase = this.match.phase;
      this.match.applyRemoteSync(msg);
      if (prevPhase === ROUND_PHASE.FREEZE && this.match.phase === ROUND_PHASE.LIVE) {
        this.playerCtrl.frozen = false;
        this.hud.setBuyMenuOpen?.(false, true);
        this.hud.showBanner?.('LIVE!', 'Move out — secure the objective!', 1.8, '#2ed573');
      } else {
        this.playerCtrl.frozen =
          !this.isSpectator &&
          this.selectedMode === GAME_MODE.COMPETITIVE &&
          this.match.phase === ROUND_PHASE.FREEZE;
      }
      if (msg.bomb && this.selectedMode === GAME_MODE.COMPETITIVE) {
        if (
          msg.bomb.state === BOMB_STATE.PLANTED &&
          this.bomb.state === BOMB_STATE.PLANTED &&
          typeof msg.bomb.fuseRemaining === 'number' &&
          Math.abs(this.bomb.fuseRemaining - msg.bomb.fuseRemaining) > 0.45
        ) {
          this.bomb.fuseRemaining = Math.max(0, msg.bomb.fuseRemaining);
        }
      }
    };

    this.lan.onRoundStart = (msg) => {
      if (
        !this.isLanMatch ||
        (this.lan.isHost && !this.lan.isDedicated) ||
        this.state !== 'playing'
      ) {
        return;
      }
      if (msg.halftimeSwapped && !this.match.halfSwapped) {
        this._swapHalftimeTeams({ fromRemote: true });
      }
      this.match.applyRemoteSync(msg);
      if (Array.isArray(msg.players)) {
        const me = msg.players.find((p) => p.id === this.lan.localId);
        if (me) {
          if (me.team) {
            this.selectedTeam = me.team;
            this.player.team = me.team;
            this.isSpectator = me.team === TEAM.SPECTATOR;
            this.lan.setLocalTeam(me.team);
            this.viewmodel.setTeam(this.isSpectator ? TEAM.CT : me.team);
          }
          if (Number.isInteger(me.spawnSlot)) {
            this.localSpawnSlot = me.spawnSlot;
          }
        }
      }
      this._startNewRound(Boolean(msg.isPistolReset), {
        fromRemote: true,
        c4CarrierId: msg.c4CarrierId || null,
      });
    };

    this.lan.onRoundEnd = (msg) => {
      if (
        !this.isLanMatch ||
        (this.lan.isHost && !this.lan.isDedicated) ||
        this.state !== 'playing'
      ) {
        return;
      }
      this.match.applyRemoteSync(msg);
      this.bomb?.cancelPlant?.();
      this.bomb?.cancelDefuse?.();

      if (msg.mvp?.id) {
        if (msg.mvp.id === this.lan.localId || msg.mvp.id === 'player') {
          this.player.mvps = (this.player.mvps || 0) + 1;
        } else {
          const stat = this.lanPlayerStats.get(msg.mvp.id);
          if (stat) {
            stat.mvps = (stat.mvps || 0) + 1;
          }
        }
      }

      const payout = msg.payouts?.[this.player.team] || 0;
      if (!this.isSpectator && payout > 0) {
        this.economy.addMoney(this.player, payout);
      }

      const winnerTeam = msg.winnerTeam;
      const winnerLabel = winnerTeam === TEAM.CT ? 'DEFENDERS (CT) WIN' : 'STRIKERS (T) WIN';
      const mvpText = msg.mvp ? `★ MVP: ${msg.mvp.name} (${msg.mvp.reason})` : '';
      const cashNote = !this.isSpectator ? ` • +$${payout} next round` : '';
      this.hud.showBanner(
        winnerLabel,
        `${mvpText}${cashNote}`,
        4.2,
        winnerTeam === TEAM.CT ? '#5cb3ff' : '#f0b23a'
      );
      this.audio.announce(
        winnerTeam === TEAM.CT ? 'Defenders win the round' : 'Strikers win the round'
      );
    };

    this.lan.onMatchEnd = (msg) => {
      if (!this.isLanMatch || (this.lan.isHost && !this.lan.isDedicated)) {
        return;
      }
      this.match.applyRemoteSync({
        ...msg,
        phase: ROUND_PHASE.MATCH_END,
      });
      if (this.state === 'playing' || this.state === 'paused') {
        this._finishMatch({ fromRemote: true });
      }
    };

    this.lan.onPlayerKilled = (msg) => {
      this._handleRemotePlayerKilled(msg);
    };

    this.lan.onBombEvent = (msg) => {
      this._handleRemoteBombEvent(msg);
    };

    this.lan.onGrenadeThrow = (msg) => {
      if (this.state !== 'playing' || !msg?.origin || !msg?.dir) {
        return;
      }
      this.grenades.throwGrenade({
        type: msg.grenadeType || 'he',
        origin: new THREE.Vector3(msg.origin.x || 0, msg.origin.y || 0, msg.origin.z || 0),
        dir: new THREE.Vector3(msg.dir.x || 0, msg.dir.y || 0, msg.dir.z || 0),
        ownerId: msg.botId || msg.ownerId || 'remote',
        ownerTeam: msg.botTeam || msg.ownerTeam || TEAM.T,
      });
    };

    this.lan.onTakeDamage = (msg) => {
      if (this.state !== 'playing' || !this.player.alive) {
        return;
      }
      const peer = msg.fromId ? this.lan.getPeerById(msg.fromId) : null;
      const attackerTeam =
        msg.fromTeam || peer?.team || (this.player.team === TEAM.CT ? TEAM.T : TEAM.CT);
      const allowFriendly = Boolean(this.isLanMatch && this.lanSettings?.friendlyFire);
      if (this.isLanMatch && attackerTeam === this.player.team && !allowFriendly) {
        return;
      }
      this._damagePlayer(msg.damage, msg.armorDamage || 0, {
        attacker: {
          id: msg.fromId || 'remote_peer',
          name: msg.fromName || peer?.name || 'LAN Player',
          team: attackerTeam,
        },
        attackerName: msg.fromName || peer?.name || 'LAN Player',
        attackerTeam,
        weaponId: msg.weaponId || 'ak47',
        isHeadshot: msg.isHeadshot,
        isBackstab: Boolean(msg.isBackstab),
        attackerPos: peer?.pos || null,
      });
    };

    this.lan.onPeerShoot = (msg) => {
      if (msg.origin && msg.end) {
        const def = WEAPONS[msg.weaponId];
        if (!def?.suppressed) {
          this.effects.spawnTracer(msg.origin, msg.end);
        }
        this.audio.playWeaponFire(def?.soundProfile || 'ak47', msg.origin);
        const peer = msg.id ? this.lan.getPeerById?.(msg.id) : null;
        if (peer && peer.team !== this.player.team && peer.team !== TEAM.SPECTATOR) {
          this.radarIntel?.recordGunshot(
            peer.id,
            peer.pos || msg.origin,
            performance.now() / 1000,
            {
              suppressed: Boolean(def?.suppressed),
              team: peer.team,
            }
          );
        }
      }
    };

    this.lan.onBotShoot = (msg) => {
      if (this.state !== 'playing') {
        return;
      }
      const def = WEAPONS[msg.weaponId];
      if (msg.origin && msg.end) {
        if (!def?.suppressed) {
          this.effects.spawnTracer(msg.origin, msg.end, 0xffd180);
        }
        this.audio.playWeaponFire(def?.soundProfile || 'ak47', msg.origin);
        if (msg.botId && msg.botTeam !== this.player.team) {
          this.radarIntel?.recordGunshot(msg.botId, msg.origin, performance.now() / 1000, {
            suppressed: Boolean(def?.suppressed),
            team: msg.botTeam,
          });
        }
      }
      if (
        msg.targetPeerId &&
        msg.targetPeerId === this.lan.localId &&
        this.player.alive &&
        Number(msg.damage) > 0
      ) {
        this._damagePlayer(Number(msg.damage), Number(msg.armorDamage) || 0, {
          attacker: {
            id: msg.botId || 'bot',
            name: msg.botName || 'Bot',
            team: msg.botTeam || (this.player.team === TEAM.CT ? TEAM.T : TEAM.CT),
          },
          attackerName: msg.botName || 'Bot',
          attackerTeam: msg.botTeam || (this.player.team === TEAM.CT ? TEAM.T : TEAM.CT),
          weaponId: msg.weaponId || 'ak47',
          isHeadshot: Boolean(msg.isHeadshot),
          attackerPos: msg.origin || null,
        });
      }
    };

    this.lan.onGuestHitBot = (msg) => {
      this._handleGuestHitBot(msg);
    };

    this.lan.onBotHitAck = (msg) => {
      if (this.state !== 'playing') {
        return;
      }
      this.hud.triggerHitMarker(Boolean(msg.isHeadshot), Boolean(msg.killed));
      if (msg.killed && msg.botId) {
        const rBot = this.lan.getRemoteBotById(msg.botId);
        if (rBot) {
          rBot.alive = false;
          rBot.hp = 0;
          rBot.model.setDead(true);
        }
      }
    };

    this.lan.onChat = (msg) => {
      this.hud.addRadioMessage(msg.fromName, msg.text);
    };

    this.lan.onPeerJoin = (peer) => {
      if (!peer?.id) {
        return;
      }
      this._waitingForOpponentShown = false;
      if (this.isLanMatch && this.state === 'playing') {
        this.hud.addGameChatMessage?.({
          fromName: 'SERVER',
          text: `${peer.name || peer.id} joined the match.`,
          isSystem: true,
        });
      }
    };

    this.lan.onPeerLeave = (departed) => {
      if (!departed?.id) {
        return;
      }
      this.lanPlayerStats?.delete?.(departed.id);
      if (this.isLanMatch && this.state === 'playing') {
        this.hud.addGameChatMessage?.({
          fromName: 'SERVER',
          text: `${departed.name || departed.id} disconnected.`,
          isSystem: true,
        });
        if (this.lan?.isHost && !this.lan?.isDedicated) {
          const botMode = this.lanSettings?.botMode || 'pvp_only';
          if (
            botMode === 'fill_teams' &&
            (this.match.phase === ROUND_PHASE.FREEZE || this.selectedMode !== GAME_MODE.COMPETITIVE)
          ) {
            CSGame.prototype._reconcileLanBotsNow.call(this, { spawnAddedAlive: true });
          } else if (
            this.selectedMode === GAME_MODE.COMPETITIVE &&
            (this.match.phase === ROUND_PHASE.LIVE || this.match.phase === ROUND_PHASE.BOMB_PLANTED)
          ) {
            this._checkCompetitiveRoundEnd();
          }
        }
      }
    };

    this.lan.onHostChanged = (nowIsHost, prevIsHost) => {
      if (
        nowIsHost &&
        !prevIsHost &&
        this.isLanMatch &&
        !this.lan?.isDedicated &&
        (this.state === 'playing' || this.state === 'paused')
      ) {
        CSGame.prototype._handleLanHostMigration.call(this);
      }
    };
  }

  _initLanDiscovery() {
    const search = window.location?.search || '';
    const inviteWsUrl = parseLanInviteFromLocation(search);
    const autoJoinWsUrl = parseAutoJoinFromLocation(search, window.location);
    const token = parseLanTokenFromLocation(search);
    const targetWsUrl = inviteWsUrl || autoJoinWsUrl;

    if (token) {
      this._activeInviteToken = token;
      this.hud.setLanTokenInput?.(token);
    }

    if (targetWsUrl) {
      this._activeInviteWsUrl = targetWsUrl;
      this.hud.setLanUrlInput?.(targetWsUrl);
      this.hud.switchMenuTab?.('lan');
      this.hud.setLanStatus?.(
        'LAN invite link detected — enter your callsign and click Connect!',
        'info'
      );
      this.hud.showLanInvitePrompt?.(
        token
          ? { wsUrl: targetWsUrl, serverInfo: null, token }
          : { wsUrl: targetWsUrl, serverInfo: null }
      );
      this._detectAndRenderLanServer([targetWsUrl], { preserveUrlInput: true });
    }
    // Without an invite URL, defer LAN probing until the user opens the LAN Multiplayer tab
    // so single-player visits never emit ERR_CONNECTION_REFUSED console errors on port 8085.
  }

  async _fetchLobbyMeta(wsUrl, token = null) {
    const infoUrl = wsUrlToHttpInfoUrl(wsUrl);
    if (!infoUrl || typeof globalThis.fetch !== 'function') {
      return null;
    }
    const cleanToken =
      (typeof token === 'string' && token.trim()) ||
      this._activeInviteToken ||
      this.hud.getLanTokenInput?.() ||
      '';
    const baseLobbyUrl = infoUrl.replace(/\/info$/, '/lobby');
    const lobbyUrl = cleanToken
      ? `${baseLobbyUrl}?token=${encodeURIComponent(cleanToken)}`
      : baseLobbyUrl;
    const AbortControllerCtor = globalThis.AbortController;
    const controller = typeof AbortControllerCtor === 'function' ? new AbortControllerCtor() : null;
    let timerId = null;
    try {
      const timeoutPromise = new Promise((_, reject) => {
        timerId = setTimeout(() => {
          controller?.abort();
          reject(new Error('Lobby meta timeout'));
        }, 1200);
      });
      const fetchPromise = Promise.resolve().then(() =>
        globalThis.fetch(lobbyUrl, {
          method: 'GET',
          mode: 'cors',
          cache: 'no-store',
          signal: controller?.signal,
        })
      );
      fetchPromise.catch(() => {});
      const res = await Promise.race([fetchPromise, timeoutPromise]);
      if (!res || !res.ok) {
        return null;
      }
      const data = await res.json();
      if (data && typeof data === 'object') {
        if (typeof data.hostnameLocal === 'string' && data.hostnameLocal.trim()) {
          this._lanHostnameLocal = data.hostnameLocal.trim();
        }
        if (data.port && data.wsUrl) {
          this.detectedLanServer = {
            ...(this.detectedLanServer || {}),
            service: data.service || '3jsAim Tactical Strike LAN Server',
            status: data.status || 'ready',
            port: data.port,
            ips: Array.isArray(data.ips) ? data.ips : [],
            primaryIp: data.primaryIp || '127.0.0.1',
            hostPort: data.hostPort || `${data.primaryIp || '127.0.0.1'}:${data.port}`,
            wsUrl: data.wsUrl,
            localWsUrl: data.localWsUrl || `ws://localhost:${data.port}`,
            players: Number(data.players) || 0,
            isDedicated: Boolean(data.lobby?.isDedicated || data.isDedicated),
            wanInviteUrl: data.lobby?.wanInviteUrl || data.wanInviteUrl || null,
          };
          if (this.lan?.lobbyState) {
            this._renderCurrentLobbyUI();
          }
        }
        return data;
      }
    } catch {
      // Optional enrichment only
    } finally {
      if (timerId !== null) {
        clearTimeout(timerId);
      }
    }
    return null;
  }

  async _scanLanServers() {
    const reqId = ++this._lanScanRequestId;
    this.hud.renderLanServerBrowser?.(this._lanServers || [], {
      scanning: true,
      scannedOnce: false,
    });

    const activeToken = this._activeInviteToken || this.hud.getLanTokenInput?.() || '';
    const discoverEndpoint = activeToken
      ? `/api/lan/discover?token=${encodeURIComponent(activeToken)}`
      : '/api/lan/discover';
    const { servers: apiServers, supported } = await discoverLanServersViaApi({
      endpoint: discoverEndpoint,
    });
    if (reqId !== this._lanScanRequestId) {
      return this._lanServers;
    }

    const merged = Array.isArray(apiServers) ? [...apiServers] : [];
    const seenUrls = new Set(merged.map((s) => s?.wsUrl).filter(Boolean));

    // Fall back to direct local /info detection when API discovery is unavailable or finds nothing
    if (!supported || merged.length === 0) {
      const currentInput = this.hud.getLanUrlInput?.() || '';
      const info = await detectLanServer(getDefaultLanCandidates(currentInput, window.location), {
        timeoutMs: 1200,
      });
      if (reqId !== this._lanScanRequestId) {
        return this._lanServers;
      }
      if (info && !seenUrls.has(info.wsUrl)) {
        const meta = await this._fetchLobbyMeta(info.localWsUrl || info.wsUrl);
        const lobby = meta?.lobby || null;
        const settings = lobby?.settings || {};
        const hostPlayer = lobby?.players?.find((p) => p.id === lobby.hostId);
        merged.push({
          serverId: lobby?.serverId || info.hostPort,
          lobbyName: settings.lobbyName || `${hostPlayer?.name || 'Local'}'s Lobby`,
          hostName: hostPlayer?.name || 'Open Room',
          mapId: settings.mapId || 'de_dustline',
          mode: settings.mode || GAME_MODE.COMPETITIVE,
          botMode: settings.botMode || 'pvp_only',
          teamSize: settings.teamSize || 5,
          botsPerTeam: settings.botsPerTeam ?? 2,
          playerCount: Array.isArray(lobby?.players) ? lobby.players.length : info.players,
          maxPlayers: (settings.teamSize || 5) * 2,
          phase: lobby?.phase || 'lobby',
          ip: info.primaryIp,
          port: info.port,
          hostPort: info.hostPort,
          wsUrl: info.wsUrl,
          hostnameLocal: meta?.hostnameLocal || this._lanHostnameLocal || null,
          isDedicated: Boolean(lobby?.isDedicated),
          mapRotation: Array.isArray(lobby?.mapRotation) ? lobby.mapRotation : undefined,
          wanInviteUrl: lobby?.wanInviteUrl || meta?.wanInviteUrl || null,
          pingMs: 1,
        });
      }
    }

    this._lanServers = merged;
    this.hud.renderLanServerBrowser?.(merged, {
      scanning: false,
      scannedOnce: true,
    });
    return merged;
  }

  async _hostLanLobby(callsign) {
    const cleanName = CSGame.prototype._setPlayerCallsign.call(
      this,
      callsign || this.player?.name || 'Player',
      { skipRemoteSync: true }
    );
    this.hud.hideLanInvitePrompt?.();

    const info = this.detectedLanServer || (await this._detectAndRenderLanServer());
    const targetWsUrl = info?.localWsUrl || info?.wsUrl || 'ws://localhost:8085';
    const token = this.hud.getLanTokenInput?.() || null;
    this.hud.setLanUrlInput?.(targetWsUrl);
    if (!info) {
      this.hud.setLanStatus?.(
        'Starting local connection (ensure "npm run host" or "npm run server" is running)...',
        'info'
      );
    } else {
      this._fetchLobbyMeta(targetWsUrl);
    }
    this.lan.connect(targetWsUrl, cleanName, null, token);
  }

  _joinLanServer(wsUrl, callsign, optsOrSrv = null) {
    const targetUrl =
      String(wsUrl || '').trim() || this.hud.getLanUrlInput?.() || 'ws://localhost:8085';
    const cleanName = CSGame.prototype._setPlayerCallsign.call(
      this,
      callsign || this.player?.name || 'Player',
      { skipRemoteSync: true }
    );
    const token =
      (optsOrSrv && typeof optsOrSrv.token === 'string' && optsOrSrv.token.trim()) ||
      this.hud.getLanTokenInput?.() ||
      this._activeInviteToken ||
      null;
    this._activeInviteWsUrl = null;
    this.hud.hideLanInvitePrompt?.();
    this.hud.setLanUrlInput?.(targetUrl);
    this._fetchLobbyMeta(targetUrl);
    this.lan.connect(targetUrl, cleanName, null, token);
  }

  _leaveLanLobby() {
    this._activeInviteWsUrl = null;
    this._activeInviteToken = null;
    this._lastDedicatedMapRotate = null;
    this.hud.hideLobbyCountdown?.();
    this.hud.renderVoteBanner?.(null);
    this.hud.clearGameChat?.();
    this.lan?.disconnect?.();
    this.isLanMatch = false;
    this.lanSettings = null;
    this.isSpectator = false;
    this.lanPlayerStats.clear();
    this.hud.setMatchEndLanMode?.({ isLan: false, isHost: false });
    this.hud.renderLanLobby?.(null);
    if (this.state !== 'menu') {
      this.quitToMenu();
    }
    this.hud.switchMenuTab?.('lan');
  }

  async _handleLanCopyWan(wanUrl, btnEl = null) {
    if (!wanUrl) {
      return false;
    }
    const copied = await copyTextToClipboard(wanUrl);
    if (copied) {
      if (btnEl && typeof this.hud._flashButtonElement === 'function') {
        this.hud._flashButtonElement(btnEl, 'Copied!', 2000);
      } else {
        this.hud.flashLanButton?.('lobbyCopyWanBtn', 'Copied!', 2000);
      }
    }
    return copied;
  }

  _dropIntoDedicatedMatch() {
    if (!this.lan?.connected || !this.lan.isDedicated) {
      return;
    }
    const lobby = this.lan.lobbyState || {};
    const welcomeData = this.lan.dedicatedWelcomeData || null;
    this._startLanMatch({
      settings: lobby.settings || {},
      players: lobby.players || [],
      hostId: null,
      matchState: welcomeData?.matchState || lobby.matchState || null,
      spawnPos: welcomeData?.spawnPos || null,
      aliveNow: welcomeData?.aliveNow,
      worldEffects: welcomeData?.worldEffects || lobby.matchState?.worldEffects || null,
      isDedicated: true,
    });
  }

  _hydrateJoinInProgressEffects(worldEffects) {
    if (!worldEffects || !this.effects) {
      return;
    }
    if (Array.isArray(worldEffects.smokes)) {
      for (const sm of worldEffects.smokes) {
        if (sm?.pos && (sm.ttl ?? 1) > 0.5) {
          this.effects.spawnSmoke?.(
            new THREE.Vector3(sm.pos.x || 0, sm.pos.y || 0, sm.pos.z || 0),
            sm.radius || 4.5,
            sm.ttl || 12
          );
        }
      }
    }
    if (Array.isArray(worldEffects.fires)) {
      for (const f of worldEffects.fires) {
        if (f?.pos && (f.ttl ?? 1) > 0.5) {
          this.effects.spawnFire?.(
            new THREE.Vector3(f.pos.x || 0, f.pos.y || 0, f.pos.z || 0),
            f.radius || 3.4,
            f.ttl || 5
          );
        }
      }
    }
  }

  _handleMapRotate(msg = {}) {
    const nextMapId = msg.mapId || msg.settings?.mapId || this.selectedMapId;
    const nextMode = msg.mode || msg.settings?.mode || this.selectedMode;
    const mapDisplay = MAPS[nextMapId]?.displayName || nextMapId;
    const modeLabel = this._getModeDisplayLabel(nextMode);

    this._lastDedicatedMapRotate = {
      mapId: nextMapId,
      mode: nextMode,
      ts: Date.now(),
    };

    if (this.state === 'menu') {
      if (MAPS[nextMapId] && this.selectedMapId !== nextMapId) {
        this.selectedMapId = nextMapId;
        this._loadMap(nextMapId);
      }
      if (this.lan?.lobbyState) {
        this._handleLobbyState(this.lan.lobbyState);
      }
      return;
    }

    const mergedSettings = {
      ...(this.lanSettings || {}),
      ...(this.lan?.lobbyState?.settings || {}),
      ...(msg.settings || {}),
      mapId: nextMapId,
      mode: nextMode,
    };
    this._startLanMatch({
      settings: mergedSettings,
      players: msg.players || this.lan?.lobbyState?.players || [],
      hostId: this.lan?.isDedicated ? null : this.lan?.lobbyState?.hostId || null,
      matchState: msg.matchState || null,
      isDedicated: Boolean(this.lan?.isDedicated),
    });
    this.hud.showBanner(
      `MAP CHANGE: ${mapDisplay.toUpperCase()}`,
      `${modeLabel}${msg.reason ? ` • ${msg.reason}` : ''}`,
      3.8,
      '#5cb3ff'
    );
  }

  _handleGameChatSubmit(text, channel = 'all') {
    const clean = String(text || '')
      .trim()
      .slice(0, 160);
    if (!clean) {
      return;
    }

    const nameMatch = clean.match(/^\/(?:name|nick)(?:\s+(.*))?$/i);
    if (nameMatch) {
      const sanitized = sanitizeCallsign(nameMatch[1] || '', '');
      if (!sanitized) {
        this.hud?.addGameChatMessage?.({
          fromName: 'SYSTEM',
          text: 'Usage: /name <Callsign>',
          isSystem: true,
        });
        return;
      }
      const prevName = this.player?.name || 'Player';
      CSGame.prototype._setPlayerCallsign.call(this, sanitized, { skipRemoteSync: true });
      if (this.lan?.connected) {
        this.lan.sendGameChat(`/name ${sanitized}`, 'all');
      } else {
        this.hud?.addGameChatMessage?.({
          fromName: 'SYSTEM',
          text:
            prevName !== sanitized
              ? `${prevName} changed callsign to ${sanitized}`
              : `Callsign is already ${sanitized}`,
          isSystem: true,
        });
      }
      return;
    }

    if (this.lan?.connected) {
      this.lan.sendGameChat(clean, channel === 'team' ? 'team' : 'all');
    } else {
      this.hud.addGameChatMessage?.({
        fromName: this.player.name,
        team: this.player.team,
        text: clean,
        channel: channel === 'team' ? 'team' : 'all',
      });
    }
  }

  _handleGameChatClose() {
    this._clearMovementKeys();
    if (this.state === 'playing' && !this.hud?.buyMenuOpen) {
      this.requestPointerLock();
    }
  }

  _handleLanProfileChange(name) {
    return CSGame.prototype._setPlayerCallsign.call(this, name);
  }

  _handleLanToggleReady(readyArg) {
    if (!this.lan?.connected) {
      return;
    }
    const me = this.lan.lobbyState?.players?.find((p) => p.id === this.lan.localId);
    const nextReady = typeof readyArg === 'boolean' ? readyArg : !me?.ready;
    this.lan.setReady(nextReady);
  }

  _renderCurrentLobbyUI() {
    this.hud.renderLanLobby?.(this.lan?.lobbyState || null, {
      localId: this.lan?.localId || null,
      serverInfo: this.detectedLanServer,
      buildInviteUrl: (info, ip) => buildShareInviteUrl(info, window.location, ip),
      hostnameLocal: this._lanHostnameLocal,
    });
  }

  _handleLobbyState(lobby) {
    if (!lobby) {
      this.hud.renderLanLobby?.(null);
      return;
    }

    // Keep human roster stats synced with lobby player list
    if (Array.isArray(lobby.players)) {
      for (const p of lobby.players) {
        if (!p || !p.id) {
          continue;
        }
        const existing = this.lanPlayerStats.get(p.id);
        if (existing) {
          existing.name = p.name || existing.name;
          existing.team = p.team || existing.team;
          if (Number.isInteger(p.spawnSlot)) {
            existing.spawnSlot = p.spawnSlot;
          }
        } else {
          this.lanPlayerStats.set(p.id, {
            id: p.id,
            name: p.name || p.id,
            team: p.team || TEAM.CT,
            kills: p.kills || 0,
            deaths: p.deaths || 0,
            assists: p.assists || 0,
            damageDealt: 0,
            headshots: 0,
            mvps: p.mvps || 0,
            money: Number(lobby.settings?.startMoney) || ECONOMY.START_MONEY,
            armsRaceTier: 0,
            armsRaceKillsOnTier: 0,
            spawnSlot: Number.isInteger(p.spawnSlot) ? p.spawnSlot : 0,
          });
        }
        if (p.id === this.lan.localId) {
          if (typeof p.name === 'string' && p.name.trim()) {
            const serverName = sanitizeCallsign(p.name, this.player?.name || 'Player');
            if (this.player && serverName !== this.player.name) {
              this.player.name = serverName;
              CSGame.prototype._saveCallsign.call(this, serverName);
              this.hud?.setCallsign?.(serverName);
            }
          }
          if (p.team && !this.isLanMatch) {
            this.selectedTeam = p.team;
            this.lan.setLocalTeam(p.team);
          }
        }
      }
    }

    // Live-preview the Host's selected map on the 3D menu viewport
    if (
      this.state === 'menu' &&
      lobby.settings?.mapId &&
      MAPS[lobby.settings.mapId] &&
      this.selectedMapId !== lobby.settings.mapId
    ) {
      this.selectedMapId = lobby.settings.mapId;
      this._loadMap(lobby.settings.mapId);
    }

    this._renderCurrentLobbyUI();
    this.hud.setMatchEndLanMode?.({
      isLan: Boolean(this.isLanMatch),
      isHost: Boolean(this.lan?.isHost),
    });
  }

  _requestReturnToLobby() {
    if (this.lan?.connected && this.lan.isHost) {
      this.lan.returnToLobby();
    } else {
      this._handleReturnToLobby({ lobby: this.lan?.lobbyState || null });
    }
  }

  _handleReturnToLobby(msg = {}) {
    if (this._pendingMatchEndTimer) {
      clearTimeout(this._pendingMatchEndTimer);
      this._pendingMatchEndTimer = null;
    }
    this.state = 'menu';
    this.isLanMatch = false;
    this.isSpectator = false;
    this.lanSettings = null;
    this.weapons.setTrigger(false);
    this._clearMovementKeys();
    if (typeof document !== 'undefined' && document.pointerLockElement) {
      document.exitPointerLock();
    }
    this.bots.clear();
    if (!this.lan?.isDedicated) {
      this.lan?.clearRemoteBots?.();
    }
    this.aimRange.clear();
    this.grenades.clear();
    this.droppedWeapons.clear();
    this.effects.clearRoundEffects();
    this.hud.hideLobbyCountdown?.();
    this.hud.renderVoteBanner?.(null);
    this.hud.setMatchEndLanMode?.({ isLan: false, isHost: false });
    this.hud.renderArmory?.(this.career, this.activeSkinId);
    this.hud.showScreen('menu');
    this.hud.switchMenuTab?.('lan');
    const lobby = msg?.lobby || this.lan?.lobbyState || null;
    if (lobby) {
      this._handleLobbyState(lobby);
    }
  }

  _getModeDisplayLabel(mode) {
    if (mode === GAME_MODE.DEATHMATCH) {
      return 'Team Deathmatch';
    }
    if (mode === GAME_MODE.ARMS_RACE) {
      return 'Arms Race';
    }
    return '5v5 Bomb Defusal';
  }

  _getBotModeSummary(settings = {}) {
    const botMode = settings.botMode || 'pvp_only';
    if (botMode === 'pvp_only') {
      return 'Strict PvP • 0 AI Bots';
    }
    if (botMode === 'fill_teams') {
      const sz = Math.max(1, Math.min(5, Number(settings.teamSize) || 5));
      return `Fill Teams (${sz}v${sz} w/ Bots)`;
    }
    const per = Math.max(0, Math.min(5, Number(settings.botsPerTeam) || 0));
    return `Custom Bots (${per} per side)`;
  }

  _toNetId(localId) {
    if (this.isLanMatch && localId === 'player' && this.lan?.localId) {
      return this.lan.localId;
    }
    return localId;
  }

  _toLocalId(netId) {
    if (this.isLanMatch && this.lan?.localId && netId === this.lan.localId) {
      return 'player';
    }
    return netId;
  }

  _getLanBotCounts(settings = {}, playersList = []) {
    const botMode = settings.botMode || 'pvp_only';
    if (botMode === 'pvp_only') {
      return { ctCount: 0, tCount: 0 };
    }
    if (botMode === 'custom_bots') {
      const perSide = Math.max(0, Math.min(5, Math.floor(Number(settings.botsPerTeam) || 0)));
      return { ctCount: perSide, tCount: perSide };
    }
    const teamSize = Math.max(1, Math.min(5, Math.floor(Number(settings.teamSize) || 5)));
    const humanCt = playersList.filter((p) => p.team === TEAM.CT).length;
    const humanT = playersList.filter((p) => p.team === TEAM.T).length;
    return {
      ctCount: Math.max(0, teamSize - humanCt),
      tCount: Math.max(0, teamSize - humanT),
    };
  }

  _getActiveLanHumans(explicitPlayersList = null) {
    if (Array.isArray(explicitPlayersList) && explicitPlayersList.length > 0) {
      return explicitPlayersList;
    }
    const active = [];
    const seen = new Set();
    const localId = this.lan?.localId || 'player';
    if (!this.isSpectator && (this.player?.team === TEAM.CT || this.player?.team === TEAM.T)) {
      active.push({
        id: localId,
        name: this.player.name,
        team: this.player.team,
        spawnSlot: this.localSpawnSlot || 0,
      });
      seen.add(localId);
    }
    if (this.lan?.peers && typeof this.lan.peers.values === 'function') {
      for (const peer of this.lan.peers.values()) {
        if (!peer?.id || seen.has(peer.id)) {
          continue;
        }
        if (peer.team === TEAM.CT || peer.team === TEAM.T) {
          active.push({
            id: peer.id,
            name: peer.name || peer.id,
            team: peer.team,
          });
          seen.add(peer.id);
        }
      }
    }
    return active;
  }

  _reconcileLanBotsNow({ playersList = null, spawnAddedAlive = false } = {}) {
    if (!this.isLanMatch || !this.lan?.isHost || this.lan?.isDedicated) {
      return { added: [], removed: [] };
    }
    if (typeof this.bots?.reconcileRoster !== 'function') {
      return { added: [], removed: [] };
    }
    const settings = this.lanSettings || this.lan?.lobbyState?.settings || {};
    const activeHumans = CSGame.prototype._getActiveLanHumans.call(this, playersList);
    const { ctCount, tCount } = CSGame.prototype._getLanBotCounts.call(
      this,
      settings,
      activeHumans
    );
    const res = this.bots.reconcileRoster({
      playerTeam: this.player?.team,
      difficultyId: this.selectedDifficulty,
      ctCount,
      tCount,
    });
    if (spawnAddedAlive && res.added.length > 0 && this.mapBuilder?.currentMap) {
      const mapData = this.mapBuilder.currentMap;
      const isDM =
        this.selectedMode === GAME_MODE.DEATHMATCH || this.selectedMode === GAME_MODE.ARMS_RACE;
      let ctOffset = Math.max(
        1,
        activeHumans.filter((p) => p.team === TEAM.CT).length +
          this.bots.bots.filter((b) => b.team === TEAM.CT).length -
          res.added.filter((b) => b.team === TEAM.CT).length
      );
      let tOffset = Math.max(
        1,
        activeHumans.filter((p) => p.team === TEAM.T).length +
          this.bots.bots.filter((b) => b.team === TEAM.T).length -
          res.added.filter((b) => b.team === TEAM.T).length
      );
      for (const bot of res.added) {
        const spawns = mapData.spawns[bot.team] || mapData.spawns.CT;
        const idx = bot.team === TEAM.CT ? ctOffset++ : tOffset++;
        bot.spawnAt(spawns[idx % spawns.length], false);
        bot.buyEquipment(this.match?.roundNumber || 1, isDM);
      }
      this.bots.syncAllyIndicators?.(this.player?.team);
      if (this.lan?.connected) {
        this.lan.sendBotsSync?.(CSGame.prototype._buildLanBotSnapshot.call(this));
      }
    }
    return res;
  }

  _handleLanHostMigration() {
    if (!this.isLanMatch || !this.lan?.isHost || this.lan?.isDedicated) {
      return;
    }
    this._waitingForOpponentShown = false;
    const settings = this.lanSettings || this.lan?.lobbyState?.settings || {};
    const botMode = settings.botMode || 'pvp_only';

    // Snapshot & adopt live remote bot puppets into real simulated BotAgents before clearing puppets!
    const remoteSnapshots = this.lan?.remoteBots ? Array.from(this.lan.remoteBots.values()) : [];
    this.lan?.clearRemoteBots?.();

    if (botMode !== 'pvp_only') {
      if (
        remoteSnapshots.length > 0 &&
        this.bots?.bots?.length === 0 &&
        typeof this.bots?.adoptRemoteBots === 'function'
      ) {
        const adoptedCarrierId = this.bots.adoptRemoteBots(remoteSnapshots, {
          playerTeam: this.player?.team,
          difficultyId: this.selectedDifficulty,
        });
        if (
          adoptedCarrierId &&
          this.bomb &&
          this.bomb.state !== BOMB_STATE.PLANTED &&
          this.bomb.state !== BOMB_STATE.DEFUSED &&
          this.bomb.state !== BOMB_STATE.EXPLODED
        ) {
          this.bomb.state = BOMB_STATE.CARRIED;
          this.bomb.carrierId = adoptedCarrierId;
        }
      }
      const shouldSpawnImmediate =
        this.match?.phase === ROUND_PHASE.FREEZE ||
        this.selectedMode !== GAME_MODE.COMPETITIVE ||
        (this.bots?.bots?.length || 0) === 0;
      if (shouldSpawnImmediate) {
        CSGame.prototype._reconcileLanBotsNow.call(this, { spawnAddedAlive: true });
      }
    }

    this.hud?.setMatchEndLanMode?.({ isLan: true, isHost: true });
    this.hud?.addGameChatMessage?.({
      fromName: 'SERVER',
      text: 'Previous host left — you are now hosting the match.',
      isSystem: true,
    });
    if (this.lan?.connected) {
      this.lan.sendMatchSync?.(CSGame.prototype._buildLanMatchSyncSnapshot.call(this));
      this.lan.sendBotsSync?.(CSGame.prototype._buildLanBotSnapshot.call(this));
    }
  }

  _buildLanBotSnapshot() {
    return this.bots.bots.map((b) => ({
      id: b.id,
      name: b.name,
      team: b.team,
      pos: { x: b.position.x, y: b.position.y, z: b.position.z },
      yaw: b.yaw,
      hp: b.hp,
      alive: b.alive,
      weaponId: b.weaponId,
      hasBomb: this.bomb.state === BOMB_STATE.CARRIED && this.bomb.carrierId === b.id,
      isCrouching: Boolean(b.isCrouching),
      isBlinded: b.blindTimer > 0.25,
      kills: b.kills || 0,
      deaths: b.deaths || 0,
      assists: b.assists || 0,
      damageDealt: b.damageDealt || 0,
      headshots: b.headshots || 0,
      mvps: b.mvps || 0,
      money: b.money ?? ECONOMY.START_MONEY,
    }));
  }

  _buildLanMatchSyncSnapshot() {
    return {
      phase: this.match.phase,
      phaseTimer: this.match.phaseTimer,
      roundNumber: this.match.roundNumber,
      halfSwapped: this.match.halfSwapped,
      score: {
        [TEAM.CT]: this.match.score[TEAM.CT],
        [TEAM.T]: this.match.score[TEAM.T],
      },
      matchWinner: this.match.matchWinner,
      bomb: {
        state: this.bomb.state,
        plantedSite: this.bomb.plantedSite,
        fuseRemaining: this.bomb.fuseRemaining,
      },
    };
  }

  async _detectAndRenderLanServer(priorityUrls = [], { preserveUrlInput = false } = {}) {
    const requestId = ++this._lanDetectRequestId;
    const currentInput = this.hud.getLanUrlInput?.() || '';
    const candidates = [...priorityUrls, ...getDefaultLanCandidates(currentInput, window.location)];

    this.hud.setLanDetecting?.();
    const info = await detectLanServer(candidates);
    if (requestId !== this._lanDetectRequestId) {
      return info;
    }

    this.detectedLanServer = info;
    this.hud.renderLanServerInfo?.(info, (serverInfo, ip) =>
      buildShareInviteUrl(serverInfo, window.location, ip)
    );
    if (this._activeInviteWsUrl && info) {
      this.hud.showLanInvitePrompt?.(
        this._activeInviteToken
          ? { wsUrl: this._activeInviteWsUrl, serverInfo: info, token: this._activeInviteToken }
          : { wsUrl: this._activeInviteWsUrl, serverInfo: info }
      );
    }
    if (info && this.lan?.lobbyState) {
      this._renderCurrentLobbyUI();
    }

    if (info && !preserveUrlInput) {
      const inputVal = this.hud.getLanUrlInput?.() || '';
      if (
        !inputVal ||
        inputVal === 'ws://localhost:8085' ||
        inputVal === this._lastAutoFilledLanUrl
      ) {
        this.hud.setLanUrlInput?.(info.wsUrl);
        this._lastAutoFilledLanUrl = info.wsUrl;
      }
    }
    return info;
  }

  _handleLanSelectIp(ip, info) {
    if (!ip || !info) {
      return;
    }
    const wsProto =
      typeof info.wsUrl === 'string' && info.wsUrl.startsWith('wss://') ? 'wss:' : 'ws:';
    const nextWsUrl = `${wsProto}//${ip}:${info.port}`;
    this.hud.setLanUrlInput?.(nextWsUrl);
    this._lastAutoFilledLanUrl = nextWsUrl;
  }

  async _handleLanCopy(buttonKey, text) {
    if (!text) {
      return false;
    }
    const copied = await copyTextToClipboard(text);
    if (copied) {
      this.hud.flashLanButton?.(buttonKey, 'Copied!', 2000);
    }
    return copied;
  }

  _prewarmShaders() {
    if (!this.renderer || this._isSoftwareWebGL) {
      return;
    }
    const prevTarget =
      typeof this.renderer.getRenderTarget === 'function' ? this.renderer.getRenderTarget() : null;
    const prevToneMapping = this.renderer.toneMapping;
    const useHdrTarget = Boolean(
      this.postProcess?.isActive?.() &&
      this.postProcess?.hdrWorldTarget &&
      typeof this.renderer.setRenderTarget === 'function'
    );

    // Bind the exact render target used during live rendering (HDR HalfFloat in High/Ultra,
    // screen in Performance) so Three.js compiles the exact outputColorSpace/toneMapping variant!
    if (useHdrTarget) {
      this.renderer.toneMapping = THREE.NoToneMapping;
      this.renderer.setRenderTarget(this.postProcess.hdrWorldTarget);
    }

    try {
      this.effects?.prewarm?.(this.renderer, this.camera);
      this.grenades?.prewarm?.(this.renderer, this.camera);
      if (typeof this.renderer.compile === 'function') {
        if (this.scene && this.camera) {
          this.renderer.compile(this.scene, this.camera);
        }
        if (this.viewmodel?.scene && this.viewmodel?.camera) {
          this.renderer.compile(this.viewmodel.scene, this.viewmodel.camera);
        }
      }
    } catch {
      // Safe no-op in mock/headless WebGL environments
    } finally {
      if (useHdrTarget) {
        this.renderer.setRenderTarget(prevTarget);
        this.renderer.toneMapping = prevToneMapping;
      }
    }
  }

  _loadMap(mapId, { skipPrewarm = false } = {}) {
    const mapData = MAPS[mapId] || MAPS.de_dustline;
    this.mapBuilder.build(mapData, this.settings.shadows);
    this.mapBuilder.setVolumetricsActive?.(Boolean(this.postProcess?.isVolumetricsActive?.()));
    const envMap = this._isSoftwareWebGL
      ? null
      : this.mapBuilder.captureEnvironment?.(this.renderer) || null;
    if (envMap) {
      this.viewmodel.setMapEnvironment?.(envMap);
    }
    this.postProcess?.setVolumetricConfig?.(this.mapBuilder.getVolumetricConfig?.() || null);
    this.mapBuilder.updateNearShadow?.(this.playerCtrl?.position || this._menuShadowFocus);
    if (!skipPrewarm) {
      CSGame.prototype._prewarmShaders.call(this);
    }
  }

  requestPointerLock() {
    if (this.canvas && typeof this.canvas.requestPointerLock === 'function') {
      try {
        const res = this.canvas.requestPointerLock();
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch {
        // ignore pointer lock security rejections in headless environments
      }
    }
  }

  // =========================================================================
  // Match Lifecycle
  // =========================================================================

  startMatch() {
    this.audio.init();
    if (this._pendingMatchEndTimer) {
      clearTimeout(this._pendingMatchEndTimer);
      this._pendingMatchEndTimer = null;
    }
    this.isLanMatch = false;
    this.lanSettings = null;
    this.isSpectator = false;
    this.localSpawnSlot = 0;
    this.hud?.hideLobbyCountdown?.();
    this.hud?.setMatchEndLanMode?.({ isLan: false, isHost: false });

    // Clear previous match entities BEFORE rebuilding map/lights so captureEnvironment and
    // shader prewarm never compile against stale bot/range materials that are about to be disposed!
    this.bots.clear();
    this.lan?.clearRemoteBots?.();
    this.aimRange.clear();
    this.effects.clearRoundEffects();
    this.grenades.clear();
    this.droppedWeapons.clear();
    if (this.mapBuilder.currentMap?.id !== this.selectedMapId) {
      this._loadMap(this.selectedMapId, { skipPrewarm: true });
    }
    this.economy.resetMatch();
    this._pendingAutoReloadWeaponId = null;

    // Reset player match record
    this.player.team = this.selectedTeam;
    this.player.kills = 0;
    this.player.deaths = 0;
    this.player.assists = 0;
    this.player.damageDealt = 0;
    this.player.headshots = 0;
    this.player.mvps = 0;
    this.player.money = ECONOMY.START_MONEY;
    this.player.armor = 0;
    this.player.hasHelmet = false;
    this.player.hasDefuseKit = false;
    this.player.armsRaceTier = 0;
    this.player.armsRaceKillsOnTier = 0;

    this.viewmodel.setTeam(this.player.team);
    this.lan?.setLocalTeam?.(this.player.team);
    this.match.startMatch({
      mode: this.selectedMode,
      mrFormat: this.selectedMR,
    });

    if (this.selectedMode === GAME_MODE.AIM_RANGE) {
      this.bots.clear();
      this._clearMovementKeys();
      this.weapons.setTrigger(false);
      this.aimRange.start(this.mapBuilder);
      this.player.alive = true;
      this.player.hp = 100;
      this.player.armor = 100;
      this.player.hasHelmet = true;
      this.player.money = ECONOMY.MAX_MONEY;
      this.weapons.resetForTeam(this.player.team, false);
      this.weapons.giveWeapon('ak47', true);
      const sp = this.mapBuilder.currentMap.spawns.T[1];
      this.playerCtrl.spawnAt(sp);
      this.playerCtrl.frozen = false;
      this.hud.showBanner(
        '3jsAim PRO 3D RANGE',
        'Press B for any weapon • H Headshot-Only • M Toggle Movement',
        3.5
      );
    } else {
      const teamSize = this.selectedMode === GAME_MODE.COMPETITIVE ? 5 : 5;
      this.bots.spawnRoster({
        playerTeam: this.player.team,
        difficultyId: this.selectedDifficulty,
        teamSize,
      });
      this._startNewRound(true);
    }

    // Build initial weapon viewmodel and pre-compile all bot/weapon/VFX shaders before frame 1!
    this.viewmodel?.update?.(0, this.weapons, 0, false);
    this._prewarmShaders();

    this.state = 'playing';
    this.hud.showScreen('playing');
    this.requestPointerLock();
  }

  /**
   * Launch a synchronized LAN multiplayer match from the Shared Lobby (Strict PvP or Shared Bots).
   */
  _startLanMatch(msg = {}) {
    this.audio?.init?.();
    if (this._pendingMatchEndTimer) {
      clearTimeout(this._pendingMatchEndTimer);
      this._pendingMatchEndTimer = null;
    }

    const s = msg.settings || this.lan?.lobbyState?.settings || {};
    const playersList = Array.isArray(msg.players)
      ? msg.players
      : this.lan?.lobbyState?.players || [];
    const isDedicated = Boolean(msg.isDedicated || this.lan?.isDedicated);
    const isHost = Boolean(
      !isDedicated &&
      (this.lan?.isHost || (msg.hostId && this.lan?.localId && msg.hostId === this.lan.localId))
    );

    this.isLanMatch = true;
    this.lanSettings = { ...s };
    this._lanBotsSyncTimer = 0;
    this._lanMatchSyncTimer = 0;
    this._processedKillIds.clear();

    // Apply all host-authoritative lobby rules
    this.selectedMode = s.mode || GAME_MODE.COMPETITIVE;
    this.selectedMapId = MAPS[s.mapId] ? s.mapId : 'de_dustline';
    this.selectedDifficulty = s.difficulty || 'regular';
    this.selectedMR = s.mrFormat === 3 ? 3 : s.mrFormat === 12 ? 12 : 6;

    const me = playersList.find((p) => p.id === this.lan?.localId);
    this.selectedTeam = me?.team || this.lan?.localTeam || this.selectedTeam || TEAM.CT;
    this.isSpectator = this.selectedTeam === TEAM.SPECTATOR;
    this.localSpawnSlot = Number.isInteger(me?.spawnSlot) ? me.spawnSlot : 0;

    const startMoney = Number(s.startMoney) || ECONOMY.START_MONEY;

    // Reset unified human scoreboard stats
    this.lanPlayerStats.clear();
    for (const p of playersList) {
      if (!p || !p.id) {
        continue;
      }
      this.lanPlayerStats.set(p.id, {
        id: p.id,
        name: p.name || p.id,
        team: p.team || TEAM.CT,
        kills: 0,
        deaths: 0,
        assists: 0,
        damageDealt: 0,
        headshots: 0,
        mvps: 0,
        money: startMoney,
        armsRaceTier: 0,
        armsRaceKillsOnTier: 0,
        spawnSlot: Number.isInteger(p.spawnSlot) ? p.spawnSlot : 0,
      });
    }

    // Clear previous match entities before rebuilding map/lights
    this.bots.clear();
    if (!isDedicated) {
      this.lan?.clearRemoteBots?.();
    }
    this.aimRange.clear();
    this.effects.clearRoundEffects();
    this.grenades.clear();
    this.droppedWeapons.clear();
    if (this.mapBuilder.currentMap?.id !== this.selectedMapId) {
      this._loadMap(this.selectedMapId, { skipPrewarm: true });
    }
    this.economy.resetMatch();
    this._pendingAutoReloadWeaponId = null;

    // Reset local player match record
    this.player.team = this.selectedTeam;
    this.player.kills = 0;
    this.player.deaths = 0;
    this.player.assists = 0;
    this.player.damageDealt = 0;
    this.player.headshots = 0;
    this.player.mvps = 0;
    this.player.money = startMoney;
    this.player.armor = 0;
    this.player.hasHelmet = false;
    this.player.hasDefuseKit = false;
    this.player.armsRaceTier = 0;
    this.player.armsRaceKillsOnTier = 0;

    this.viewmodel?.setTeam?.(this.isSpectator ? TEAM.CT : this.player.team);
    this.lan?.setLocalTeam?.(this.player.team);

    this.match.startMatch({
      mode: this.selectedMode,
      mrFormat: this.selectedMR,
      freezeDuration: s.freezeDuration ?? 6,
      liveDuration: s.roundTime ?? 115,
      dmTargetKills: s.dmTargetKills ?? 25,
    });

    if (msg.matchState) {
      this.match.applyRemoteSync(msg.matchState);
    }

    // Spawn 0 bots on Strict PvP, Dedicated Server clients, AND all Guests (render remoteBots puppets!)
    const humanCtCount = playersList.filter((p) => p.team === TEAM.CT).length;
    const humanTCount = playersList.filter((p) => p.team === TEAM.T).length;
    if (isDedicated || !isHost || (s.botMode || 'pvp_only') === 'pvp_only') {
      this.bots.spawnRoster({
        playerTeam: this.player.team,
        difficultyId: this.selectedDifficulty,
        ctCount: 0,
        tCount: 0,
      });
    } else {
      const { ctCount, tCount } = CSGame.prototype._getLanBotCounts.call(this, s, playersList);
      this.bots.spawnRoster({
        playerTeam: this.player.team,
        difficultyId: this.selectedDifficulty,
        teamSize: Number(s.teamSize) || 5,
        ctCount,
        tCount,
      });
    }

    this._startNewRound(true, {
      fromRemote: !isHost || isDedicated,
      c4CarrierId: msg.c4CarrierId || null,
      humanCtCount,
      humanTCount,
      playersList,
    });

    // Apply dedicated mid-round drop-in spawn override (taking over replaced NPC or spectating until next round)
    if (isDedicated && !this.isSpectator) {
      if (msg.spawnPos) {
        this.playerCtrl.spawnAt(msg.spawnPos);
      }
      if (msg.aliveNow === false) {
        this.player.alive = false;
        this.player.hp = 0;
        this.playerCtrl.frozen = false;
      }
    }

    // Build initial viewmodel and pre-compile all shaders before frame 1
    this.viewmodel?.update?.(0, this.weapons, 0, false);
    this._prewarmShaders();

    this.hud?.hideLobbyCountdown?.();
    this.hud?.setMatchEndLanMode?.({ isLan: true, isHost });
    this.state = 'playing';
    this.hud.showScreen('playing');
    this.requestPointerLock();
    if (msg.worldEffects || msg.matchState?.worldEffects) {
      CSGame.prototype._hydrateJoinInProgressEffects.call(
        this,
        msg.worldEffects || msg.matchState?.worldEffects
      );
    }
  }

  _startNewRound(isPistolReset = false, lanOpts = {}) {
    const mapData = this.mapBuilder.currentMap;
    this.effects.clearRoundEffects();
    this.grenades.clear();
    this.droppedWeapons.clear();
    this.radarIntel?.reset();
    this.damageTracker?.resetRound();
    this.hud?.hideDamageSummary?.();
    this._killerCamPos = null;
    this._killerCamTimer = 0;
    this._clearMovementKeys();
    this.weapons.setTrigger(false);
    this.fastForward = false;
    this._pendingAutoReloadWeaponId = null;

    const isDM =
      this.selectedMode === GAME_MODE.DEATHMATCH || this.selectedMode === GAME_MODE.ARMS_RACE;
    const startMoney = this.isLanMatch
      ? Number(this.lanSettings?.startMoney) || ECONOMY.START_MONEY
      : ECONOMY.START_MONEY;
    const playersList = this.isLanMatch
      ? CSGame.prototype._getActiveLanHumans.call(this, lanOpts.playersList || null)
      : lanOpts.playersList || this.lan?.lobbyState?.players || [];

    // Reconcile Host bots before C4 assignment & round spawn so Fill Teams automatically
    // backfills departed players or trims surplus bots on every new round!
    if (this.isLanMatch && this.lan?.isHost && !this.lan?.isDedicated && !lanOpts.fromRemote) {
      this._waitingForOpponentShown = false;
      CSGame.prototype._reconcileLanBotsNow.call(this, {
        playersList: lanOpts.playersList || null,
        spawnAddedAlive: false,
      });
    }

    // Assign C4 to a Striker (T) in Competitive mode
    let c4CarrierId = null;
    let netC4CarrierId = null;
    if (this.selectedMode === GAME_MODE.COMPETITIVE) {
      if (this.isLanMatch && !this.lan?.isHost) {
        netC4CarrierId = lanOpts.c4CarrierId || null;
        c4CarrierId = CSGame.prototype._toLocalId.call(this, netC4CarrierId);
      } else {
        const tCandidates = [];
        if (this.player.team === TEAM.T && !this.isSpectator) {
          tCandidates.push(CSGame.prototype._toNetId.call(this, 'player'));
        }
        if (this.isLanMatch) {
          for (const p of playersList) {
            if (p.team === TEAM.T && p.id !== this.lan?.localId) {
              tCandidates.push(p.id);
            }
          }
        }
        for (const b of this.bots.bots) {
          if (b.team === TEAM.T) {
            tCandidates.push(b.id);
          }
        }
        if (tCandidates.length > 0) {
          const localNetId = CSGame.prototype._toNetId.call(this, 'player');
          netC4CarrierId =
            !this.isLanMatch && this.player.team === TEAM.T && Math.random() < 0.55
              ? 'player'
              : tCandidates[Math.floor(Math.random() * tCandidates.length)];
          c4CarrierId = netC4CarrierId === localNetId ? 'player' : netC4CarrierId;
        }
      }
    }
    this.bomb.reset(c4CarrierId);

    // Spawn & equip local player (or enter spectator view if SPEC)
    if (this.isSpectator) {
      this.player.alive = false;
      this.player.hp = 0;
      this.playerCtrl.frozen = false;
      const specSpawns = mapData.spawns.CT || mapData.spawns.T;
      if (specSpawns && specSpawns[0]) {
        this.playerCtrl.spawnAt(specSpawns[0]);
      }
    } else {
      const playerSurvived = !isPistolReset && this.player.alive;
      this.player.alive = true;
      this.player.hp = 100;

      if (isPistolReset) {
        this.player.money = startMoney;
        this.player.armor = 0;
        this.player.hasHelmet = false;
        this.player.hasDefuseKit = false;
        this.weapons.resetForTeam(this.player.team, c4CarrierId === 'player');
        for (const b of this.bots.bots) {
          b.money = startMoney;
        }
      } else if (playerSurvived) {
        this.weapons.prepareNewRound(this.player.team, c4CarrierId === 'player');
      } else {
        this.player.armor = 0;
        this.player.hasHelmet = false;
        this.player.hasDefuseKit = false;
        this.weapons.resetForTeam(this.player.team, c4CarrierId === 'player');
      }

      // Mode-specific loadouts
      if (this.selectedMode === GAME_MODE.DEATHMATCH) {
        this.player.armor = 100;
        this.player.hasHelmet = true;
        this.player.money = ECONOMY.MAX_MONEY;
        if (!this.weapons.slots[WEAPON_SLOT.PRIMARY]) {
          this.weapons.giveWeapon(this.player.team === TEAM.CT ? 'm4a4' : 'ak47', true);
        }
      } else if (this.selectedMode === GAME_MODE.ARMS_RACE) {
        this.player.armor = 100;
        this.player.hasHelmet = true;
        const tierWeapon = ARMS_RACE_LADDER[this.player.armsRaceTier] || 'ak47';
        this.weapons.resetForTeam(this.player.team, false);
        if (tierWeapon !== 'knife') {
          this.weapons.giveWeapon(tierWeapon, true);
        } else {
          this.weapons.equipSlot(WEAPON_SLOT.MELEE);
        }
      }

      const playerSpawns = mapData.spawns[this.player.team] || mapData.spawns.CT;
      const slotIdx = this.isLanMatch ? this.localSpawnSlot % playerSpawns.length : 0;
      this.playerCtrl.spawnAt(playerSpawns[slotIdx]);
      this.playerCtrl.frozen =
        this.selectedMode === GAME_MODE.COMPETITIVE && this.match.phase === ROUND_PHASE.FREEZE;
    }

    // In LAN, mark remote human peers alive for the fresh round
    if (this.isLanMatch && this.lan?.peers) {
      for (const peer of this.lan.peers.values()) {
        if (peer.team !== TEAM.SPECTATOR) {
          peer.alive = true;
          peer.hp = 100;
          peer.model?.setDead?.(false);
        }
      }
      if (isPistolReset) {
        for (const stat of this.lanPlayerStats.values()) {
          stat.money = startMoney;
        }
      }
    }

    // Setup bots (with human spawn-slot offsets in LAN so bots don't overlap human spawns)
    const ctSpawnOffset = this.isLanMatch
      ? Math.max(1, lanOpts.humanCtCount ?? playersList.filter((p) => p.team === TEAM.CT).length)
      : 1;
    const tSpawnOffset = this.isLanMatch
      ? Math.max(1, lanOpts.humanTCount ?? playersList.filter((p) => p.team === TEAM.T).length)
      : 1;
    this.bots.setupRound(mapData, this.match.roundNumber, isDM, !isPistolReset, c4CarrierId, {
      ctSpawnOffset,
      tSpawnOffset,
    });
    this.bots.syncAllyIndicators(this.player.team);
    if (this.selectedMode === GAME_MODE.ARMS_RACE) {
      for (const b of this.bots.bots) {
        b.weaponId = ARMS_RACE_LADDER[b.armsRaceTier] || 'ak47';
        b.ammo = WEAPONS[b.weaponId]?.clipSize || 30;
        b.model?.setWeapon?.(b.weaponId);
      }
    }

    // Host broadcasts authoritative round_start & initial bots_sync to all guests
    if (this.isLanMatch && this.lan?.isHost && !lanOpts.fromRemote) {
      const roundPlayers = Array.from(this.lanPlayerStats.values()).map((st) => ({
        id: st.id,
        name: st.name,
        team: st.team,
        spawnSlot: st.spawnSlot,
      }));
      this.lan.sendRoundStart({
        ...CSGame.prototype._buildLanMatchSyncSnapshot.call(this),
        isPistolReset,
        halftimeSwapped: Boolean(this.match.halfSwapped),
        c4CarrierId: netC4CarrierId,
        players: roundPlayers,
      });
      if (this.bots.bots.length > 0 || (this.lanSettings?.botMode || 'pvp_only') !== 'pvp_only') {
        this.lan.sendBotsSync?.(CSGame.prototype._buildLanBotSnapshot.call(this));
      }
    }

    if (this.selectedMode === GAME_MODE.COMPETITIVE) {
      const sub = this.isSpectator
        ? 'Spectating live LAN match — press [SPACE] to switch camera.'
        : c4CarrierId === 'player'
          ? 'You have the C4! Press B to buy, F1 Autobuy, or ENTER when ready.'
          : 'Press B for Buy Menu, F1 Autobuy, or ENTER to skip buy timer.';
      this.hud.showBanner(`ROUND ${this.match.roundNumber}`, sub, 3.0);
    } else if (this.selectedMode === GAME_MODE.DEATHMATCH) {
      const target = this.match.dmTargetKills || 50;
      this.hud.showBanner(
        'TEAM DEATHMATCH',
        `First team to ${target} kills! Press B anytime for free weapons.`,
        3.2
      );
    } else if (this.selectedMode === GAME_MODE.ARMS_RACE) {
      this.hud.showBanner(
        'ARMS RACE',
        '2 kills per weapon tier — win with the final Talon Blade kill!',
        3.2
      );
    }
  }

  _swapHalftimeTeams({ fromRemote = false } = {}) {
    if (!this.isSpectator) {
      this.player.team = this.player.team === TEAM.CT ? TEAM.T : TEAM.CT;
      this.selectedTeam = this.player.team;
      this.viewmodel.setTeam(this.player.team);
      this.lan?.setLocalTeam?.(this.player.team);
      if (this.isLanMatch && this.lan?.connected) {
        this.lan.selectTeam?.(this.player.team);
      }
    }
    if (this.isLanMatch) {
      for (const stat of this.lanPlayerStats.values()) {
        if (stat.team === TEAM.CT || stat.team === TEAM.T) {
          stat.team = stat.team === TEAM.CT ? TEAM.T : TEAM.CT;
        }
      }
      if (this.lan?.peers) {
        for (const peer of this.lan.peers.values()) {
          if (peer.team === TEAM.CT || peer.team === TEAM.T) {
            const nextTeam = peer.team === TEAM.CT ? TEAM.T : TEAM.CT;
            this.lan._ensurePeer(peer.id, peer.name, nextTeam, peer.weaponId);
          }
        }
      }
    }
    for (const b of this.bots.bots) {
      b.team = b.team === TEAM.CT ? TEAM.T : TEAM.CT;
      // Rebuild soldier mesh in new team uniform!
      this.scene.remove(b.model.group);
      b.model.dispose();
      b.model = new b.model.constructor(b.id, b.team, false);
      b.model.setWeapon?.(b.weaponId);
      b.model.setIsAlly?.(b.team === this.player.team);
      this.scene.add(b.model.group);
    }
    this.economy.resetMatch();
    this._prewarmShaders();
    const sideText = this.isSpectator
      ? 'Teams are switching sides!'
      : `You are now on ${this.player.team === TEAM.CT ? 'DEFENDERS (CT)' : 'STRIKERS (T)'}`;
    this.hud.showBanner(
      'HALFTIME — SWITCHING SIDES',
      sideText,
      4.0,
      this.player.team === TEAM.CT ? '#5cb3ff' : '#f0b23a'
    );
    this.audio.announce('Switching sides');
    if (this.isLanMatch && this.lan?.isHost && !fromRemote) {
      this.lan.sendMatchSync(CSGame.prototype._buildLanMatchSyncSnapshot.call(this));
    }
  }

  pauseGame() {
    if (this.state !== 'playing') {
      return;
    }
    this.state = 'paused';
    this.weapons.setTrigger(false);
    this._clearMovementKeys();
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    this.hud.setMatchEndLanMode?.({
      isLan: Boolean(this.isLanMatch),
      isHost: Boolean(this.lan?.isHost),
    });
    this.hud.setCallsign?.(this.player.name);
    this.hud.showScreen('paused');
  }

  resumeGame() {
    if (this.state !== 'paused') {
      return;
    }
    this.state = 'playing';
    this.hud.showScreen('playing');
    this.requestPointerLock();
  }

  quitToMenu() {
    if (this._pendingMatchEndTimer) {
      clearTimeout(this._pendingMatchEndTimer);
      this._pendingMatchEndTimer = null;
    }
    this.state = 'menu';
    this.isLanMatch = false;
    this.isSpectator = false;
    this.lanSettings = null;
    this.weapons.setTrigger(false);
    this._clearMovementKeys();
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    this.bots.clear();
    this.lan?.clearRemoteBots?.();
    this.aimRange.clear();
    this.grenades.clear();
    this.droppedWeapons.clear();
    this.effects.clearRoundEffects();
    this.hud.hideLobbyCountdown?.();
    this.hud.renderVoteBanner?.(null);
    this.hud.setMatchEndLanMode?.({ isLan: false, isHost: false });
    this.hud.renderArmory(this.career, this.activeSkinId);
    this.hud.showScreen('menu');
  }

  _finishMatch({ fromRemote = false } = {}) {
    if (this._pendingMatchEndTimer) {
      clearTimeout(this._pendingMatchEndTimer);
      this._pendingMatchEndTimer = null;
    }
    this.state = 'ended';
    this.weapons.setTrigger(false);
    this._clearMovementKeys();
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }

    if (this.isLanMatch && this.lan?.isHost && !fromRemote) {
      this.lan.sendMatchEnd({
        matchWinner: this.match.matchWinner,
        score: {
          [TEAM.CT]: this.match.score[TEAM.CT],
          [TEAM.T]: this.match.score[TEAM.T],
        },
        phase: ROUND_PHASE.MATCH_END,
        roundNumber: this.match.roundNumber,
      });
    }

    const playerWon =
      this.match.matchWinner === this.player.team || this.match.matchWinner === this.player.name;
    const xpGain = this.player.kills * 25 + this.player.headshots * 15 + (playerWon ? 120 : 50);
    this.career.xp += xpGain;
    this.career.matches += 1;
    if (playerWon) {
      this.career.wins += 1;
    }
    this._saveJSON(STORAGE_KEYS.CAREER, this.career);
    this.hud.renderArmory(this.career, this.activeSkinId);

    const title =
      this.match.matchWinner === 'DRAW'
        ? 'MATCH DRAW'
        : this.isSpectator
          ? 'MATCH COMPLETE'
          : playerWon
            ? 'VICTORY!'
            : 'DEFEAT';
    const sub =
      this.selectedMode === GAME_MODE.ARMS_RACE
        ? `Winner: ${this.match.matchWinner}`
        : `Final Score — CT ${this.match.score.CT} : ${this.match.score.T} T`;
    const hsPct =
      this.player.kills > 0 ? Math.round((this.player.headshots / this.player.kills) * 100) : 0;
    const adr = Math.round(this.player.damageDealt / Math.max(1, this.match.roundNumber));

    this.hud.setMatchEndLanMode?.({
      isLan: Boolean(this.isLanMatch),
      isHost: Boolean(this.lan?.isHost),
    });
    this.hud.showMatchEnd(title, sub, [
      `Kills / Deaths: ${this.player.kills} / ${this.player.deaths}`,
      `Headshot Rate: ${hsPct}%   |   ADR: ${adr}`,
      `MVPs Earned: ${this.player.mvps}`,
      `Career XP Earned: +${xpGain} XP (Total: ${this.career.xp} XP)`,
    ]);
  }

  // =========================================================================
  // Buying & Weapons
  // =========================================================================

  _handlePlayerBuy(itemId) {
    if (!this.match.isBuyAllowed() || !this.player.alive) {
      return;
    }
    const isFree =
      this.selectedMode === GAME_MODE.DEATHMATCH || this.selectedMode === GAME_MODE.AIM_RANGE;
    const buyer = {
      team: this.player.team,
      money: isFree ? ECONOMY.MAX_MONEY : this.player.money,
      armor: this.player.armor,
      hasHelmet: this.player.hasHelmet,
      hasDefuseKit: this.player.hasDefuseKit,
      weapons: this.weapons,
    };

    const res = this.economy.buyItem(buyer, itemId, !isFree);
    if (res.ok) {
      if (!isFree) {
        this.player.money = buyer.money;
      }
      this.player.armor = buyer.armor;
      this.player.hasHelmet = buyer.hasHelmet;
      this.player.hasDefuseKit = buyer.hasDefuseKit;
      if (res.replaced && res.replaced.def.price > 0) {
        this.droppedWeapons.dropWeapon(
          res.replaced.id,
          res.replaced.ammo,
          res.replaced.reserve,
          this.playerCtrl.position
        );
      }
      this.audio.playBuyItem();
      this.hud.renderBuyMenu(this.player, isFree);
    }
  }

  _handleAutobuy() {
    if (
      !this.match.isBuyAllowed() ||
      !this.player.alive ||
      this.selectedMode !== GAME_MODE.COMPETITIVE
    ) {
      return;
    }
    const buyer = {
      team: this.player.team,
      money: this.player.money,
      armor: this.player.armor,
      hasHelmet: this.player.hasHelmet,
      hasDefuseKit: this.player.hasDefuseKit,
      weapons: this.weapons,
    };
    const bought = this.economy.autobuy(buyer);
    if (bought.length > 0) {
      this.player.money = buyer.money;
      this.player.armor = buyer.armor;
      this.player.hasHelmet = buyer.hasHelmet;
      this.player.hasDefuseKit = buyer.hasDefuseKit;
      this.audio.playBuyItem();
      this.hud.renderBuyMenu(this.player, false);
    }
  }

  _handleRebuy() {
    if (
      !this.match.isBuyAllowed() ||
      !this.player.alive ||
      this.selectedMode !== GAME_MODE.COMPETITIVE
    ) {
      return;
    }
    const buyer = {
      team: this.player.team,
      money: this.player.money,
      armor: this.player.armor,
      hasHelmet: this.player.hasHelmet,
      hasDefuseKit: this.player.hasDefuseKit,
      weapons: this.weapons,
    };
    const bought = this.economy.rebuy(buyer);
    if (bought.length > 0) {
      this.player.money = buyer.money;
      this.player.armor = buyer.armor;
      this.player.hasHelmet = buyer.hasHelmet;
      this.player.hasDefuseKit = buyer.hasDefuseKit;
      this.audio.playBuyItem();
      this.hud.renderBuyMenu(this.player, false);
    }
  }

  // =========================================================================
  // Shooting, Ballistics, Wallbangs & Damage
  // =========================================================================

  isWeaponFiringLocked() {
    return this.selectedMode === GAME_MODE.COMPETITIVE && this.match.phase === ROUND_PHASE.FREEZE;
  }

  _attemptPrimaryFire(nowMs = performance.now()) {
    if (this.isWeaponFiringLocked() || this.hud?.isGameChatOpen) {
      this.weapons.setTrigger(false);
      return null;
    }
    this.weapons.setTrigger(true);
    const shot = this.weapons.tryFire(
      nowMs,
      this.lastMoveSpeedRatio,
      this.playerCtrl.isCrouching,
      !this.playerCtrl.isGrounded
    );
    this._handlePlayerShot(shot);
    return shot;
  }

  _attemptSecondaryAction(nowMs = performance.now()) {
    if (this.hud?.isGameChatOpen) {
      return null;
    }
    const activeDef = this.weapons.getActiveWeapon()?.def;
    if (this.isWeaponFiringLocked() && activeDef?.slot === WEAPON_SLOT.MELEE) {
      return null;
    }
    const alt = this.weapons.secondaryAction(nowMs);
    if (alt?.type === 'scope') {
      this.audio.playScopeZoom();
    } else if (alt?.type === 'knife_alt' && !this.isWeaponFiringLocked()) {
      this._handlePlayerShot(alt);
    }
    return alt;
  }

  _handlePlayerShot(shot) {
    if (!shot || this.isWeaponFiringLocked()) {
      return;
    }
    if (shot.type === 'dry_fire') {
      this.audio.playDryFire();
      if (this.weapons.startReload()) {
        playReloadAudio(this.audio, shot.weapon?.id);
      }
      return;
    }

    if (shot.type === 'throw_grenade') {
      const removed = this.weapons.consumeActiveGrenade();
      if (removed) {
        this.weapons.grenadePinTimer = this.weapons.grenadePinDuration || 0.28;
        const origin = this.playerCtrl.getEyePosition();
        const dir = this.playerCtrl.getForwardDirection();
        this.grenades.throwGrenade({
          type: removed.def.grenadeType,
          origin,
          dir,
          ownerId: 'player',
          ownerTeam: this.player.team,
        });
        if (this.isLanMatch && this.lan?.connected) {
          this.lan.sendGrenadeThrow({
            grenadeType: removed.def.grenadeType,
            origin: { x: origin.x, y: origin.y, z: origin.z },
            dir: { x: dir.x, y: dir.y, z: dir.z },
          });
        }
      }
      return;
    }

    if (shot.type === 'knife_primary' || shot.type === 'knife_alt') {
      this.audio.playWeaponFire('knife');
      this._performKnifeSwing(shot.weapon, shot.type === 'knife_alt');
      return;
    }

    if (shot.type === 'bullet') {
      const def = shot.weapon;
      this.audio.playWeaponFire(def.soundProfile);
      this.viewmodel.triggerShotEffects(Boolean(def.suppressed), {
        ejectShell: shot.ejectOnFire !== false,
        shellKind: shot.shellKind,
      });

      // Alert enemy bots to gunfire (suppressed weapons have a tight audible radius)
      this.bots.alertNearbyBots(
        this.playerCtrl.position,
        this.player.team,
        def.suppressed ? 9 : 38
      );

      // Compute exact reticle-aligned aim rays BEFORE applying camera recoil punch
      const eye = this.playerCtrl.getEyePosition();
      const basePitch = Math.max(
        -Math.PI / 2 + 0.02,
        Math.min(Math.PI / 2 - 0.02, this.playerCtrl.pitch + this.playerCtrl.punchPitch)
      );
      const baseEuler = new THREE.Euler(
        basePitch,
        this.playerCtrl.yaw + this.playerCtrl.punchYaw,
        0,
        'YXZ'
      );

      for (const r of shot.rays) {
        const rayEuler = new THREE.Euler(
          baseEuler.x + r.pitchOffset,
          baseEuler.y + r.yawOffset,
          0,
          'YXZ'
        );
        const dir = new THREE.Vector3(0, 0, -1).applyEuler(rayEuler).normalize();
        this._firePlayerRay(eye, dir, def, shot.wasScoped);
      }

      // Apply visual camera punch AFTER rays are fired so shots never shoot high above reticle
      this.playerCtrl.addCameraPunch(shot.cameraPunchPitch, shot.cameraPunchYaw);

      // Auto-reload when mag hits 0 (for bolt/pump actions, wait cleanly until cycling finishes)
      if (shot.ammoLeft === 0) {
        if (def.isBoltAction || def.isPumpAction) {
          this._pendingAutoReloadWeaponId = def.id;
        } else if (this.weapons.startReload()) {
          playReloadAudio(this.audio, def.id);
        }
      }
    }
  }

  _collectMeleeCandidates(allowFriendly) {
    const list = [];
    for (const bot of this.bots?.bots || []) {
      if (bot && bot.alive && (bot.team !== this.player.team || allowFriendly)) {
        list.push({
          id: bot.id,
          kind: 'bot',
          pos: bot.position,
          yaw: bot.yaw,
          isCrouching: Boolean(bot.isCrouching),
          ref: bot,
        });
      }
    }
    for (const peer of this.lan?.peers?.values?.() || []) {
      if (
        peer &&
        peer.alive &&
        peer.team !== TEAM.SPECTATOR &&
        (peer.team !== this.player.team || allowFriendly)
      ) {
        list.push({
          id: peer.id,
          kind: 'peer',
          pos: peer.pos,
          yaw: peer.yaw,
          isCrouching: Boolean(peer.isCrouching),
          ref: peer,
        });
      }
    }
    for (const rBot of this.lan?.remoteBots?.values?.() || []) {
      if (rBot && rBot.alive && (rBot.team !== this.player.team || allowFriendly)) {
        list.push({
          id: rBot.id,
          kind: 'remoteBot',
          pos: rBot.pos || rBot.position,
          yaw: rBot.yaw,
          isCrouching: Boolean(rBot.isCrouching),
          ref: rBot,
        });
      }
    }
    return list;
  }

  _performKnifeSwing(weaponDef, isHeavy) {
    const eye = this.playerCtrl.getEyePosition();
    const dir = this.playerCtrl.getForwardDirection();
    const range = isHeavy ? weaponDef.altRange || weaponDef.range || 2.65 : weaponDef.range || 2.85;
    const dmg = isHeavy ? weaponDef.altDamage : weaponDef.damage;
    const allowFriendly = Boolean(this.isLanMatch && this.lanSettings?.friendlyFire);

    // Subtle tactile camera roll impulse on melee swing
    this.playerCtrl.addCameraPunch?.(isHeavy ? -0.016 : -0.008, isHeavy ? 0.014 : 0.009);

    // 1. Check 3jsAim Range targets via center ray first
    const rangeMeshes = this.aimRange?.getHitboxMeshes?.() || [];
    if (rangeMeshes.length > 0) {
      this.raycaster.set(eye, dir);
      this.raycaster.far = range;
      const rangeHits = this.raycaster.intersectObjects(rangeMeshes, false);
      if (rangeHits.length > 0) {
        const res = this.aimRange.handleHit(rangeHits[0].object, { hpDamage: dmg });
        if (res) {
          this.hud.triggerHitMarker(res.isHeadshot, res.killed);
          this.audio.playKnifeHit?.({ isHeavy, isBackstab: false });
          return;
        }
      }
    }

    // 2. Wide melee cleave / stab sweep across all living bots, remote bots, & human peers
    //    with map wall-occlusion checks and pitch-independent horizontal XZ backstab check!
    const candidates = CSGame.prototype._collectMeleeCandidates.call(this, allowFriendly);
    const sweepHit = resolveMeleeSweepCandidate(eye, dir, candidates, {
      range,
      halfAngleRad: isHeavy ? 0.36 : 0.5, // ~20.6 deg stab cone, ~28.6 deg slash cleave
      bodyRadius: 0.46,
      boxes: this.mapBuilder?.colliders || [],
    });

    if (!sweepHit) {
      // Check if blade scraped a wall / crate for tactile spark + metallic clang!
      this.raycaster.set(eye, dir);
      this.raycaster.far = range * 0.92;
      const worldHits = this.raycaster.intersectObjects(this.mapBuilder?.worldMeshes || [], false);
      if (worldHits.length > 0) {
        const wh = worldHits[0];
        const normal = wh.face
          ? wh.face.normal.clone().transformDirection(wh.object.matrixWorld)
          : dir.clone().negate();
        const surface = wh.object.userData?.surface || 'metal';
        this.effects.spawnImpactParticles(wh.point, normal, surface === 'wood' ? 'wood' : 'metal');
        this.audio.playKnifeHit?.({ isWorld: true, worldPos: wh.point });
      }
      return;
    }

    const { candidate, hitPoint } = sweepHit;
    const hitVec = new THREE.Vector3(hitPoint.x, hitPoint.y, hitPoint.z);
    const isBackstab =
      isHeavy &&
      computeBackstabCheck(this.playerCtrl.position, candidate.pos, candidate.yaw, dir, 0.25);
    const finalDmg = isBackstab ? weaponDef.backstabDamage : dmg;

    if (candidate.kind === 'peer') {
      const peer = candidate.ref;
      this.lan.sendHit(peer.id, 'knife', finalDmg, 0, false, { isBackstab });
      this.damageTracker?.recordDealt({
        targetId: peer.id,
        targetName: peer.name,
        damage: finalDmg,
        isHeadshot: false,
        killed: false,
      });
      this.effects.spawnImpactParticles(
        hitVec,
        dir.clone().negate(),
        isBackstab ? 'headshot' : 'blood'
      );
      this.hud.triggerHitMarker(isBackstab, isBackstab);
      this.audio.playKnifeHit?.({ isHeavy, isBackstab });
      return;
    }

    if (candidate.kind === 'remoteBot') {
      const rBot = candidate.ref;
      this.lan.sendBotHit({
        botId: rBot.id,
        weaponId: 'knife',
        damage: finalDmg,
        armorDamage: 0,
        isHeadshot: false,
        isWallbang: false,
        isNoScope: false,
        isBackstab,
        hitPoint,
        attackerPos: {
          x: this.playerCtrl.position.x,
          y: this.playerCtrl.position.y,
          z: this.playerCtrl.position.z,
        },
      });
      this.damageTracker?.recordDealt({
        targetId: rBot.id,
        targetName: rBot.name,
        damage: finalDmg,
        isHeadshot: false,
        killed: finalDmg >= (rBot.hp || 100),
      });
      this.effects.spawnImpactParticles(
        hitVec,
        dir.clone().negate(),
        isBackstab ? 'headshot' : 'blood'
      );
      this.hud.triggerHitMarker(isBackstab, isBackstab);
      this.audio.playKnifeHit?.({ isHeavy, isBackstab });
      return;
    }

    const bot = candidate.ref;
    this._applyPlayerHitOnBot(
      bot,
      weaponDef,
      {
        hpDamage: finalDmg,
        armorDamage: 0,
        isHeadshot: false,
        dinkedHelmet: false,
        isBackstab,
      },
      hitVec,
      false,
      false
    );
    this.audio.playKnifeHit?.({ isHeavy, isBackstab });
  }

  /**
   * Wallbang-aware tactical raycast:
   * Checks map geometry + enemies/dummies/peers/remoteBots sorted by distance.
   * Allows penetration through wooden doors & crates (wallbangable=true)!
   */
  _firePlayerRay(eye, dir, weaponDef, wasScoped) {
    this.raycaster.set(eye, dir);
    this.raycaster.far = weaponDef.range || 120;

    const worldHits = this.raycaster.intersectObjects(this.mapBuilder.worldMeshes, false);
    const entityMeshes = [
      ...this.bots.getAllHitboxMeshes(),
      ...this.aimRange.getHitboxMeshes(),
      ...this.lan.getPeerHitboxMeshes(),
      ...(this.lan.getRemoteBotHitboxMeshes?.() || []),
    ];
    const entityHits = this.raycaster.intersectObjects(entityMeshes, false);
    const allowFriendly = Boolean(this.isLanMatch && this.lanSettings?.friendlyFire);

    // Determine maximum solid-wall distance & whether a wallbang occurred
    let solidDist = weaponDef.range || 120;
    let firstWallbangDist = Infinity;
    let firstWorldHit = null;

    for (const wh of worldHits) {
      if (!firstWorldHit) {
        firstWorldHit = wh;
      }
      if (wh.object.userData?.wallbangable && (weaponDef.wallPenetration || 0) >= 0.3) {
        if (firstWallbangDist === Infinity) {
          firstWallbangDist = wh.distance;
        }
        continue; // Bullet penetrates thin wood door / crate!
      }
      solidDist = wh.distance;
      break;
    }

    // Spawn bullet hole & sparks on first wall surface hit
    let tracerEnd = eye.clone().addScaledVector(dir, solidDist);
    if (firstWorldHit && firstWorldHit.distance <= solidDist) {
      const normal = firstWorldHit.face
        ? firstWorldHit.face.normal.clone().transformDirection(firstWorldHit.object.matrixWorld)
        : dir.clone().negate();
      this.effects.spawnBulletHole(firstWorldHit.point, normal);
      const surface = firstWorldHit.object.userData?.surface;
      const matKind = firstWorldHit.object.userData?.materialKind || '';
      const kind =
        surface ||
        (matKind.includes('wood') || matKind === 'crate'
          ? 'wood'
          : matKind.startsWith('container_') || matKind.includes('metal')
            ? 'metal'
            : matKind.includes('sand')
              ? 'sand'
              : 'spark');
      this.effects.spawnImpactParticles(firstWorldHit.point, normal, kind);
      tracerEnd = firstWorldHit.point.clone();
    }

    // Check first valid entity hit before solid wall
    for (const eh of entityHits) {
      if (eh.distance > solidDist) {
        break;
      }
      const ud = eh.object.userData;
      const isWallbang = eh.distance > firstWallbangDist;
      const wbMult = isWallbang ? 0.52 * (weaponDef.wallPenetration || 0.5) : 1.0;

      // 3jsAim Pro Range Target
      if (ud.isRangeTarget) {
        const dmg = calculateShotDamage({
          weapon: weaponDef,
          zone: ud.hitboxZone || HITBOX_ZONE.HEAD,
          distance: eh.distance,
          targetArmor: 0,
          targetHelmet: false,
          wallbangMultiplier: wbMult,
        });
        const res = this.aimRange.handleHit(eh.object, dmg);
        if (res) {
          this.effects.spawnImpactParticles(
            eh.point,
            dir.clone().negate(),
            res.isHeadshot ? 'headshot' : 'blood'
          );
          this.hud.triggerHitMarker(res.isHeadshot, res.killed);
          if (res.kind === 'chicken') {
            this.hud.showBanner(
              'CHICKEN PENALTY (-10)',
              'Avoid the friendly range chickens!',
              1.5,
              '#ff4757'
            );
            this.audio.playBodyHit();
          } else if (res.isHeadshot) {
            this.audio.playHeadshot(true);
          } else {
            this.audio.playBodyHit();
          }
        }
        tracerEnd = eh.point.clone();
        break;
      }

      // Remote LAN Peer
      if (ud.isRemotePeer) {
        const peer = this.lan.getPeerById(ud.entityId);
        if (
          peer &&
          peer.team !== TEAM.SPECTATOR &&
          (peer.team !== this.player.team || allowFriendly)
        ) {
          const dmg = calculateShotDamage({
            weapon: weaponDef,
            zone: ud.hitboxZone || HITBOX_ZONE.CHEST,
            distance: eh.distance,
            targetArmor: 50,
            targetHelmet: true,
            wallbangMultiplier: wbMult,
          });
          this.lan.sendHit(peer.id, weaponDef.id, dmg.hpDamage, dmg.armorDamage, dmg.isHeadshot);
          this.damageTracker?.recordDealt({
            targetId: peer.id,
            targetName: peer.name,
            damage: dmg.hpDamage,
            isHeadshot: dmg.isHeadshot,
            killed: false,
          });
          this.effects.spawnImpactParticles(
            eh.point,
            dir.clone().negate(),
            dmg.isHeadshot ? 'headshot' : 'blood'
          );
          this.hud.triggerHitMarker(dmg.isHeadshot, false);
          if (dmg.isHeadshot) {
            this.audio.playHeadshot(true);
          } else {
            this.audio.playBodyHit();
          }
          tracerEnd = eh.point.clone();
          break;
        }
        continue;
      }

      // Host-Authoritative Remote LAN Bot Puppet (on Guests)
      if (ud.isRemoteBot) {
        const rBot = this.lan.getRemoteBotById?.(ud.entityId);
        if (rBot && rBot.alive && (rBot.team !== this.player.team || allowFriendly)) {
          const zone = ud.hitboxZone || HITBOX_ZONE.CHEST;
          const dmg = calculateShotDamage({
            weapon: weaponDef,
            zone,
            distance: eh.distance,
            targetArmor: 50,
            targetHelmet: true,
            wallbangMultiplier: wbMult,
          });
          const isNoScope = Boolean(weaponDef.hasScope && !wasScoped);
          this.lan.sendBotHit({
            botId: rBot.id,
            weaponId: weaponDef.id,
            zone,
            distance: eh.distance,
            wallbangMultiplier: wbMult,
            damage: dmg.hpDamage,
            armorDamage: dmg.armorDamage,
            isHeadshot: dmg.isHeadshot,
            isWallbang,
            isNoScope,
            hitPoint: { x: eh.point.x, y: eh.point.y, z: eh.point.z },
            attackerPos: {
              x: this.playerCtrl.position.x,
              y: this.playerCtrl.position.y,
              z: this.playerCtrl.position.z,
            },
          });
          this.damageTracker?.recordDealt({
            targetId: rBot.id,
            targetName: rBot.name,
            damage: dmg.hpDamage,
            isHeadshot: dmg.isHeadshot,
            killed: dmg.hpDamage >= (rBot.hp || 100),
          });
          this.effects.spawnImpactParticles(
            eh.point,
            dir.clone().negate(),
            dmg.isHeadshot ? 'headshot' : 'blood'
          );
          this.hud.triggerHitMarker(dmg.isHeadshot, false);
          if (dmg.isHeadshot) {
            this.audio.playHeadshot(true);
          } else {
            this.audio.playBodyHit();
          }
          tracerEnd = eh.point.clone();
          break;
        }
        continue;
      }

      // AI Bot Hit
      const bot = this.bots.getBotById(ud.entityId);
      if (bot && bot.alive && (bot.team !== this.player.team || allowFriendly)) {
        const dmg = calculateShotDamage({
          weapon: weaponDef,
          zone: ud.hitboxZone || HITBOX_ZONE.CHEST,
          distance: eh.distance,
          targetArmor: bot.armor,
          targetHelmet: bot.hasHelmet,
          wallbangMultiplier: wbMult,
        });
        const isNoScope = Boolean(weaponDef.hasScope && !wasScoped);
        const isThroughSmoke =
          this.effects?.smokes?.length > 0 &&
          !hasLineOfSight(eye, eh.point, [], this.effects.smokes);
        const isFlashed = (this.effects?.flashAlpha || 0) > 0.35;
        this._applyPlayerHitOnBot(
          bot,
          weaponDef,
          { ...dmg, isThroughSmoke, isFlashed },
          eh.point,
          isWallbang,
          isNoScope
        );
        tracerEnd = eh.point.clone();
        break;
      }
    }

    // Visual tracer (omitted on suppressed weapons!)
    if (!weaponDef.suppressed) {
      const muzzleWorld = eye.clone().addScaledVector(dir, 0.7);
      muzzleWorld.y -= 0.12;
      this.effects.spawnTracer(muzzleWorld, tracerEnd);
    }
    if (this.lan.connected) {
      this.lan.sendShoot(
        { x: eye.x, y: eye.y, z: eye.z },
        { x: tracerEnd.x, y: tracerEnd.y, z: tracerEnd.z },
        weaponDef.id
      );
    }
  }

  /**
   * Host-authoritative damage resolution when a remote LAN Guest shoots a shared bot.
   */
  _handleGuestHitBot(msg) {
    if (!this.isLanMatch || !this.lan?.isHost || !msg?.botId) {
      return false;
    }
    const bot = this.bots.getBotById(msg.botId);
    if (!bot || !bot.alive) {
      return false;
    }
    const attackerPeer = msg.fromId ? this.lan.getPeerById(msg.fromId) : null;
    const fromTeam = msg.fromTeam || attackerPeer?.team || TEAM.CT;
    const allowFriendly = Boolean(this.lanSettings?.friendlyFire);
    if (bot.team === fromTeam && !allowFriendly) {
      return false;
    }

    const weaponDef = WEAPONS[msg.weaponId] || WEAPONS.ak47;
    let hpDamage;
    let armorDamage;
    let isHeadshot;
    let dinkedHelmet = false;

    if (msg.weaponId !== 'knife' && msg.zone && Number.isFinite(Number(msg.distance))) {
      const calc = calculateShotDamage({
        weapon: weaponDef,
        zone: msg.zone,
        distance: Number(msg.distance),
        targetArmor: bot.armor,
        targetHelmet: bot.hasHelmet,
        wallbangMultiplier: Number.isFinite(Number(msg.wallbangMultiplier))
          ? Number(msg.wallbangMultiplier)
          : 1.0,
      });
      hpDamage = calc.hpDamage;
      armorDamage = calc.armorDamage;
      isHeadshot = calc.isHeadshot;
      dinkedHelmet = calc.dinkedHelmet;
    } else {
      hpDamage = Math.max(1, Math.round(Number(msg.damage) || weaponDef.damage || 25));
      armorDamage = Math.max(0, Math.round(Number(msg.armorDamage) || 0));
      isHeadshot = Boolean(msg.isHeadshot);
    }

    const stat = this.lanPlayerStats?.get(msg.fromId);
    if (stat) {
      stat.damageDealt = (stat.damageDealt || 0) + Math.min(bot.hp, hpDamage);
    }

    const killed = bot.applyDamage(hpDamage, armorDamage);
    const attackerPos = attackerPeer?.pos || msg.attackerPos || null;
    if (attackerPos) {
      if (!killed && typeof bot.onDamagedBy === 'function') {
        bot.onDamagedBy(attackerPos, msg.fromId);
      }
      this.bots?.alertSquadmates?.(bot, attackerPos, msg.fromId, 16);
    }

    const hitPt = msg.hitPoint
      ? new THREE.Vector3(msg.hitPoint.x || 0, msg.hitPoint.y || 1.2, msg.hitPoint.z || 0)
      : bot.position.clone().add(new THREE.Vector3(0, 1.2, 0));
    this.effects?.spawnImpactParticles?.(
      hitPt,
      new THREE.Vector3(0, 1, 0),
      isHeadshot ? 'headshot' : 'blood'
    );

    this.lan.sendBotHitAck?.({
      targetClientId: msg.fromId,
      botId: bot.id,
      hpLeft: bot.hp,
      killed,
      isHeadshot,
      dinkedHelmet,
    });

    if (killed) {
      const killerRec = stat || {
        id: msg.fromId,
        name: msg.fromName || attackerPeer?.name || 'LAN Player',
        team: fromTeam,
      };
      this._onActorKilled({
        killer: killerRec,
        victim: bot,
        weaponDef,
        isHeadshot,
        isWallbang: Boolean(msg.isWallbang),
        isNoScope: Boolean(msg.isNoScope),
      });
    }
    return true;
  }

  _applyPlayerHitOnBot(bot, weaponDef, dmg, hitPoint, isWallbang, isNoScope) {
    const appliedDmg = Math.min(bot.hp, dmg.hpDamage);
    this.player.damageDealt += appliedDmg;
    const killed = bot.applyDamage(dmg.hpDamage, dmg.armorDamage);
    this.damageTracker?.recordDealt({
      targetId: bot.id,
      targetName: bot.name,
      damage: appliedDmg,
      isHeadshot: dmg.isHeadshot,
      killed,
    });

    // Instant retaliation & squadmate aggro even on suppressed weapons (Spectre-9S, Phantom-4S) and knife!
    const attackerPos = this.playerCtrl?.position;
    if (attackerPos) {
      if (!killed && typeof bot.onDamagedBy === 'function') {
        bot.onDamagedBy(attackerPos, 'player');
      }
      this.bots?.alertSquadmates?.(bot, attackerPos, 'player', 16);
    }

    this.effects.spawnImpactParticles(
      hitPoint,
      new THREE.Vector3(0, 1, 0),
      dmg.isHeadshot ? 'headshot' : 'blood'
    );
    this.hud.triggerHitMarker(dmg.isHeadshot, killed);

    if (dmg.isHeadshot) {
      this.audio.playHeadshot(dmg.dinkedHelmet);
    } else {
      this.audio.playBodyHit();
    }

    if (killed) {
      this._onActorKilled({
        killer: this.player,
        victim: bot,
        weaponDef,
        isHeadshot: dmg.isHeadshot,
        isWallbang,
        isNoScope,
        isThroughSmoke: Boolean(dmg.isThroughSmoke),
        isFlashed: Boolean(dmg.isFlashed),
        isBackstab: Boolean(dmg.isBackstab),
      });
    }
  }

  _handleBotShoot(bot, weaponDef, eye, dir) {
    this.audio.playWeaponFire(weaponDef.soundProfile, eye);
    if (bot && bot.team !== this.player.team) {
      this.radarIntel?.recordGunshot(bot.id, bot.position || eye, performance.now() / 1000, {
        suppressed: Boolean(weaponDef?.suppressed),
        team: bot.team,
      });
    }
    this.raycaster.set(eye, dir);
    this.raycaster.far = weaponDef.range || 140;

    const worldHits = this.raycaster.intersectObjects(this.mapBuilder.worldMeshes, false);
    const wallDist = worldHits.length > 0 ? worldHits[0].distance : 130;
    let tracerEnd = eye.clone().addScaledVector(dir, wallDist);

    const diffScale =
      bot.difficulty.id === 'recruit'
        ? 0.42
        : bot.difficulty.id === 'regular'
          ? 0.65
          : bot.difficulty.id === 'veteran'
            ? 0.88
            : 1.0;

    // Helper: balanced 0.42m vertical cylinder hit test matching PHYSICS.PLAYER_RADIUS
    const testHumanCylinder = (pos, eyeY) => {
      const feetY = pos.y || 0;
      const center = new THREE.Vector3(pos.x, feetY + (eyeY - feetY) * 0.58, pos.z);
      const toTarget = new THREE.Vector3().subVectors(center, eye);
      const dist = toTarget.length();
      if (dist >= wallDist + 0.5) {
        return null;
      }
      const horizLenSq = dir.x * dir.x + dir.z * dir.z;
      const proj =
        horizLenSq > 1e-6
          ? ((center.x - eye.x) * dir.x + (center.z - eye.z) * dir.z) / horizLenSq
          : toTarget.dot(dir);
      if (proj <= 0 || proj >= wallDist) {
        return null;
      }
      const closest = eye.clone().addScaledVector(dir, proj);
      const horizDist = Math.hypot(closest.x - center.x, closest.z - center.z);
      const inVerticalBody = closest.y >= feetY + 0.12 && closest.y <= eyeY + 0.22;
      if (horizDist >= 0.42 || !inVerticalBody) {
        return null;
      }
      const hitHeadHeight = Math.abs(closest.y - eyeY) < 0.16;
      const isHead =
        (hitHeadHeight && Math.random() < 0.3 + bot.difficulty.headshotChance) ||
        Math.random() < bot.difficulty.headshotChance * 0.3;
      return { dist, proj, closest, isHead };
    };

    // Determine closest valid hit across local player, remote enemy human LAN peers, and enemy bots
    let closestHit = null;

    if (this.player.alive && this.player.team !== bot.team && this.player.team !== TEAM.SPECTATOR) {
      const pEye = this.playerCtrl.getEyePosition();
      const res = testHumanCylinder(this.playerCtrl.position, pEye.y);
      if (res) {
        closestHit = { kind: 'localPlayer', ...res };
      }
    }

    if (this.lan?.peers && this.lan.peers.size > 0) {
      for (const peer of this.lan.peers.values()) {
        if (!peer.alive || peer.team === bot.team || peer.team === TEAM.SPECTATOR) {
          continue;
        }
        const peerPos = peer.pos || peer.position;
        if (!peerPos) {
          continue;
        }
        const res = testHumanCylinder(peerPos, (peerPos.y || 0) + 1.56);
        if (res && (!closestHit || res.proj < closestHit.proj)) {
          closestHit = { kind: 'remotePeer', peer, ...res };
        }
      }
    }

    const botHits = this.raycaster.intersectObjects(this.bots.getAllHitboxMeshes(), false);
    for (const bh of botHits) {
      if (bh.distance > wallDist) {
        break;
      }
      const targetBot = this.bots.getBotById(bh.object.userData.entityId);
      if (targetBot && targetBot.alive && targetBot.team !== bot.team) {
        if (!closestHit || bh.distance < closestHit.proj) {
          closestHit = { kind: 'bot', targetBot, hit: bh, proj: bh.distance };
        }
        break;
      }
    }

    let peerHitPayload = null;
    let tracerColor = 0xffd180;

    if (closestHit?.kind === 'localPlayer') {
      const zone = closestHit.isHead ? HITBOX_ZONE.HEAD : HITBOX_ZONE.CHEST;
      const dmg = calculateShotDamage({
        weapon: weaponDef,
        zone,
        distance: closestHit.dist,
        targetArmor: this.player.armor,
        targetHelmet: this.player.hasHelmet,
      });
      this._damagePlayer(
        Math.max(1, Math.round(dmg.hpDamage * diffScale)),
        Math.round(dmg.armorDamage * diffScale),
        {
          attacker: bot,
          attackerName: bot.name,
          attackerTeam: bot.team,
          weaponId: weaponDef.id,
          isHeadshot: dmg.isHeadshot,
          attackerPos: bot.position,
        }
      );
      tracerEnd = closestHit.closest;
      tracerColor = 0xffb366;
    } else if (closestHit?.kind === 'remotePeer') {
      const zone = closestHit.isHead ? HITBOX_ZONE.HEAD : HITBOX_ZONE.CHEST;
      const dmg = calculateShotDamage({
        weapon: weaponDef,
        zone,
        distance: closestHit.dist,
        targetArmor: 50,
        targetHelmet: true,
      });
      const scaledHp = Math.max(1, Math.round(dmg.hpDamage * diffScale));
      const scaledArmor = Math.round(dmg.armorDamage * diffScale);
      bot.damageDealt += scaledHp;
      this.effects.spawnImpactParticles(
        closestHit.closest,
        dir.clone().negate(),
        dmg.isHeadshot ? 'headshot' : 'blood'
      );
      peerHitPayload = {
        targetPeerId: closestHit.peer.id,
        damage: scaledHp,
        armorDamage: scaledArmor,
        isHeadshot: dmg.isHeadshot,
      };
      tracerEnd = closestHit.closest;
      tracerColor = 0xffb366;
    } else if (closestHit?.kind === 'bot') {
      const { targetBot, hit: bh } = closestHit;
      const dmg = calculateShotDamage({
        weapon: weaponDef,
        zone: bh.object.userData.hitboxZone || HITBOX_ZONE.CHEST,
        distance: bh.distance,
        targetArmor: targetBot.armor,
        targetHelmet: targetBot.hasHelmet,
      });
      bot.damageDealt += Math.min(targetBot.hp, dmg.hpDamage);
      const killed = targetBot.applyDamage(dmg.hpDamage, dmg.armorDamage);
      if (!killed && typeof targetBot.onDamagedBy === 'function') {
        targetBot.onDamagedBy(bot.position, bot.id);
      }
      this.bots?.alertSquadmates?.(targetBot, bot.position, bot.id, 16);
      this.effects.spawnImpactParticles(
        bh.point,
        dir.clone().negate(),
        dmg.isHeadshot ? 'headshot' : 'blood'
      );
      if (killed) {
        this._onActorKilled({
          killer: bot,
          victim: targetBot,
          weaponDef,
          isHeadshot: dmg.isHeadshot,
          isWallbang: false,
          isNoScope: false,
        });
      }
      tracerEnd = bh.point;
    }

    if (!weaponDef.suppressed) {
      this.effects.spawnTracer(eye, tracerEnd, tracerColor);
    }

    if (this.isLanMatch && this.lan?.connected && this.lan.isHost) {
      this.lan.sendBotShoot?.({
        botId: bot.id,
        botName: bot.name,
        botTeam: bot.team,
        weaponId: weaponDef.id,
        origin: { x: eye.x, y: eye.y, z: eye.z },
        end: { x: tracerEnd.x, y: tracerEnd.y, z: tracerEnd.z },
        ...(peerHitPayload || {}),
      });
    }
  }

  _damagePlayer(hpDamage, armorDamage, meta) {
    if (!this.player.alive) {
      return;
    }
    const prevHp = this.player.hp;
    this.player.armor = Math.max(0, this.player.armor - armorDamage);
    this.player.hp = Math.max(0, this.player.hp - hpDamage);
    const actualTaken = Math.min(prevHp, hpDamage);
    const weaponName = WEAPONS[meta.weaponId]?.name || '';
    this.damageTracker?.recordTaken({
      attackerId: meta.attacker?.id || meta.attackerName || 'env',
      attackerName: meta.attackerName || meta.attacker?.name || 'Enemy',
      damage: actualTaken,
      isHeadshot: Boolean(meta.isHeadshot),
      weaponName,
      killedLocal: this.player.hp <= 0,
    });

    // Directional red indicator relative to player facing yaw!
    let arcAngle = 0;
    if (meta.attackerPos) {
      const dx = meta.attackerPos.x - this.playerCtrl.position.x;
      const dz = meta.attackerPos.z - this.playerCtrl.position.z;
      const worldAngle = Math.atan2(dx, -dz);
      arcAngle = worldAngle + this.playerCtrl.yaw;
    }
    this.hud.triggerDamageTaken(arcAngle);

    if (meta.isHeadshot) {
      this.audio.playHeadshot(this.player.hasHelmet);
    } else {
      this.audio.playBodyHit();
    }

    if (this.player.hp <= 0) {
      this.player.alive = false;
      this.weapons.zoomLevel = 0;
      this.weapons.isCyclingBolt = false;
      this.weapons.boltTimer = 0;
      this.weapons.boltDuration = 0;
      this.weapons.boltShellEjected = false;
      this.weapons.setTrigger(false);
      this._pendingAutoReloadWeaponId = null;
      // Drop primary weapon & C4 on death
      const primary = this.weapons.slots[WEAPON_SLOT.PRIMARY];
      if (primary) {
        this.droppedWeapons.dropWeapon(
          primary.id,
          primary.ammo,
          primary.reserve,
          this.playerCtrl.position
        );
        this.weapons.slots[WEAPON_SLOT.PRIMARY] = null;
      }
      if (this.bomb.state === BOMB_STATE.CARRIED && this.bomb.carrierId === 'player') {
        this.bomb.dropAt(this.playerCtrl.position);
        this.weapons.slots[WEAPON_SLOT.BOMB] = null;
        if (this.isLanMatch && this.lan?.connected) {
          this.lan.sendBombEvent({
            action: 'dropped',
            pos: {
              x: this.playerCtrl.position.x,
              y: this.playerCtrl.position.y,
              z: this.playerCtrl.position.z,
            },
          });
        }
      }

      this._onActorKilled({
        killer: meta.attacker || { id: 'env', name: meta.attackerName, team: meta.attackerTeam },
        victim: this.player,
        weaponDef: WEAPONS[meta.weaponId] || WEAPONS.ak47,
        isHeadshot: meta.isHeadshot,
        isWallbang: false,
        isNoScope: false,
        isBackstab: Boolean(meta.isBackstab),
      });

      // Show crisp tactical damage breakdown & brief killer-highlight camera pan
      const breakdown = this.damageTracker?.getBreakdown(meta.attacker?.id || meta.attackerName);
      if (breakdown) {
        this.hud?.showDamageSummary?.(breakdown);
      }
      if (meta.attackerPos) {
        this._killerCamPos = new THREE.Vector3(
          meta.attackerPos.x || 0,
          (meta.attackerPos.y || 0) + 1.45,
          meta.attackerPos.z || 0
        );
        this._killerCamTimer = 1.4;
      }

      if (this.selectedMode === GAME_MODE.DEATHMATCH || this.selectedMode === GAME_MODE.ARMS_RACE) {
        this.player.respawnTimer = 2.6;
      }
    }
  }

  _onActorKilled({
    killer,
    victim,
    weaponDef,
    isHeadshot,
    isWallbang,
    isNoScope,
    isThroughSmoke = false,
    isFlashed = false,
    isBackstab = false,
    fromRemote = false,
  }) {
    this.radarIntel?.clearEntity(victim?.id);
    victim.deaths = (victim.deaths || 0) + 1;
    if (killer && killer.id !== victim.id) {
      killer.kills = (killer.kills || 0) + 1;
      if (isHeadshot) {
        killer.headshots = (killer.headshots || 0) + 1;
      }
      if (this.selectedMode === GAME_MODE.COMPETITIVE) {
        this.economy.addMoney(killer, weaponDef?.killReward ?? 300);
      }
      if (killer.id === 'player') {
        this.career.kills += 1;
        if (isHeadshot) {
          this.career.headshots += 1;
        }
        this.career.xp += isHeadshot ? 18 : 10;
        this._saveJSON(STORAGE_KEYS.CAREER, this.career);
      }
    }

    // If a bot died, drop their primary weapon + C4 if they carried it!
    if (victim.id !== 'player') {
      const vDef = WEAPONS[victim.weaponId];
      if (vDef && vDef.slot === WEAPON_SLOT.PRIMARY) {
        this.droppedWeapons.dropWeapon(
          victim.weaponId,
          victim.ammo,
          vDef.reserveAmmo,
          victim.position
        );
      }
      if (this.bomb.state === BOMB_STATE.CARRIED && this.bomb.carrierId === victim.id) {
        this.bomb.dropAt(victim.position);
        if (this.isLanMatch && this.lan?.connected && this.lan.isHost) {
          this.lan.sendBombEvent({
            action: 'dropped',
            pos: { x: victim.position.x, y: victim.position.y, z: victim.position.z },
          });
        }
      }
      if (this.selectedMode === GAME_MODE.DEATHMATCH || this.selectedMode === GAME_MODE.ARMS_RACE) {
        victim.respawnTimer = 3.0;
      }
    }

    const netKillerId = killer ? CSGame.prototype._toNetId.call(this, killer.id) : null;
    const netVictimId = CSGame.prototype._toNetId.call(this, victim.id);
    if (this.isLanMatch && this.lanPlayerStats) {
      const kStat = netKillerId ? this.lanPlayerStats.get(netKillerId) : null;
      if (kStat && killer !== kStat && netKillerId !== netVictimId) {
        kStat.kills = (kStat.kills || 0) + 1;
        if (isHeadshot) {
          kStat.headshots = (kStat.headshots || 0) + 1;
        }
      }
      const vStat = this.lanPlayerStats.get(netVictimId);
      if (vStat && victim !== vStat) {
        vStat.deaths = (vStat.deaths || 0) + 1;
      }
    }

    if (this.isLanMatch && this.lan?.connected && !fromRemote) {
      const killEventId = `${this.lan.localId || 'local'}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      this._processedKillIds.add(killEventId);
      this.lan.sendPlayerKilled({
        killEventId,
        killerId: netKillerId,
        killerName: killer?.name || 'World',
        killerTeam: killer?.team || TEAM.T,
        victimId: netVictimId,
        victimName: victim.name,
        victimTeam: victim.team,
        weaponId: weaponDef?.id || 'ak47',
        isHeadshot: Boolean(isHeadshot),
        isWallbang: Boolean(isWallbang),
        isNoScope: Boolean(isNoScope),
      });
    }

    this.hud.addKillfeed({
      killerName: killer?.name || 'World',
      killerTeam: killer?.team || TEAM.T,
      victimName: victim.name,
      victimTeam: victim.team,
      weaponId: weaponDef?.id || 'ak47',
      isHeadshot,
      isWallbang,
      isNoScope,
      isThroughSmoke,
      isFlashed,
      isBackstab,
      involvesPlayer:
        killer?.id === 'player' ||
        victim.id === 'player' ||
        (this.isLanMatch &&
          this.lan?.localId &&
          (netKillerId === this.lan.localId || netVictimId === this.lan.localId)),
    });

    // Mode checks: Deathmatch score limit, Arms Race weapon tier upgrade, Competitive elimination!
    const isAuthoritativeHost = !this.isLanMatch || (this.lan?.isHost && !this.lan?.isDedicated);
    const dmRes = this.match.recordKill(netKillerId || killer?.id, killer?.team);
    if (dmRes?.event === 'match_end' && isAuthoritativeHost) {
      this._finishMatch();
      return;
    }

    if (this.selectedMode === GAME_MODE.ARMS_RACE && killer && killer.id !== victim.id) {
      const ar = this.match.advanceArmsRace(killer, weaponDef?.id === 'knife');
      if (ar?.won && isAuthoritativeHost) {
        this._finishMatch();
        return;
      }
      if (ar?.upgraded) {
        if (killer.id === 'player') {
          this.weapons.resetForTeam(this.player.team, false);
          if (ar.weaponId !== 'knife') {
            this.weapons.giveWeapon(ar.weaponId, true);
          } else {
            this.weapons.equipSlot(WEAPON_SLOT.MELEE);
          }
          this.hud.showBanner(
            `TIER UP: ${WEAPONS[ar.weaponId].name}`,
            '2 kills to next weapon!',
            2.2,
            '#4ade80'
          );
          this.audio.playBuyItem();
        } else if (killer.model) {
          killer.weaponId = ar.weaponId;
          killer.ammo = WEAPONS[ar.weaponId]?.clipSize || 30;
          killer.model?.setWeapon?.(ar.weaponId);
        }
      }
    }

    if (this.selectedMode === GAME_MODE.COMPETITIVE) {
      this._checkCompetitiveRoundEnd();
    }
  }

  _handleRemotePlayerKilled(msg) {
    if (!msg || this.state !== 'playing') {
      return;
    }
    if (msg.killEventId) {
      if (this._processedKillIds.has(msg.killEventId)) {
        return;
      }
      this._processedKillIds.add(msg.killEventId);
    }

    const localNetId = this.lan?.localId || null;
    const localIsKiller = Boolean(localNetId && msg.killerId === localNetId);
    const localIsVictim = Boolean(localNetId && msg.victimId === localNetId);
    const weaponDef = WEAPONS[msg.weaponId] || WEAPONS.ak47;

    // Update human stats & local player credit when a remote player confirms we killed them
    if (localIsKiller && msg.killerId !== msg.victimId) {
      this.player.kills = (this.player.kills || 0) + 1;
      if (msg.isHeadshot) {
        this.player.headshots = (this.player.headshots || 0) + 1;
      }
      if (this.selectedMode === GAME_MODE.COMPETITIVE) {
        this.economy.addMoney(this.player, weaponDef?.killReward ?? 300);
      }
      this.career.kills += 1;
      if (msg.isHeadshot) {
        this.career.headshots += 1;
      }
      this.career.xp += msg.isHeadshot ? 18 : 10;
      this._saveJSON(STORAGE_KEYS.CAREER, this.career);
      this.hud.triggerHitMarker(Boolean(msg.isHeadshot), true);
    }

    if (msg.killerId && msg.killerId !== msg.victimId) {
      const kStat = this.lanPlayerStats?.get(msg.killerId);
      if (kStat) {
        kStat.kills = (kStat.kills || 0) + 1;
        if (msg.isHeadshot) {
          kStat.headshots = (kStat.headshots || 0) + 1;
        }
      }
    }
    if (msg.victimId) {
      const vStat = this.lanPlayerStats?.get(msg.victimId);
      if (vStat) {
        vStat.deaths = (vStat.deaths || 0) + 1;
      }
      const victimPeer = this.lan?.getPeerById?.(msg.victimId);
      if (victimPeer) {
        victimPeer.alive = false;
        victimPeer.hp = 0;
        victimPeer.model?.setDead?.(true);
      }
      const victimRemoteBot = this.lan?.getRemoteBotById?.(msg.victimId);
      if (victimRemoteBot) {
        victimRemoteBot.alive = false;
        victimRemoteBot.hp = 0;
        victimRemoteBot.model?.setDead?.(true);
      }
    }

    this.hud.addKillfeed({
      killerName: msg.killerName || 'World',
      killerTeam: msg.killerTeam || TEAM.T,
      victimName: msg.victimName || 'Player',
      victimTeam: msg.victimTeam || TEAM.CT,
      weaponId: weaponDef.id,
      isHeadshot: Boolean(msg.isHeadshot),
      isWallbang: Boolean(msg.isWallbang),
      isNoScope: Boolean(msg.isNoScope),
      involvesPlayer: localIsKiller || localIsVictim,
    });

    const isAuthoritativeHost = Boolean(this.lan?.isHost && !this.lan?.isDedicated);
    const dmRes = this.match.recordKill(msg.killerId, msg.killerTeam);
    if (dmRes?.event === 'match_end' && isAuthoritativeHost) {
      this._finishMatch();
      return;
    }

    if (
      this.selectedMode === GAME_MODE.ARMS_RACE &&
      msg.killerId &&
      msg.killerId !== msg.victimId
    ) {
      const arActor = localIsKiller
        ? this.player
        : this.lanPlayerStats?.get(msg.killerId) || {
            id: msg.killerId,
            name: msg.killerName,
            armsRaceTier: 0,
            armsRaceKillsOnTier: 0,
          };
      const ar = this.match.advanceArmsRace(arActor, weaponDef.id === 'knife');
      if (ar?.won && isAuthoritativeHost) {
        this._finishMatch();
        return;
      }
      if (ar?.upgraded && localIsKiller) {
        this.weapons.resetForTeam(this.player.team, false);
        if (ar.weaponId !== 'knife') {
          this.weapons.giveWeapon(ar.weaponId, true);
        } else {
          this.weapons.equipSlot(WEAPON_SLOT.MELEE);
        }
        this.hud.showBanner(
          `TIER UP: ${WEAPONS[ar.weaponId].name}`,
          '2 kills to next weapon!',
          2.2,
          '#4ade80'
        );
        this.audio.playBuyItem();
      }
    }

    if (this.selectedMode === GAME_MODE.COMPETITIVE && isAuthoritativeHost) {
      this._checkCompetitiveRoundEnd();
    }
  }

  _checkCompetitiveRoundEnd() {
    if (this.isLanMatch && (!this.lan?.isHost || this.lan?.isDedicated)) {
      return;
    }
    let ctAlive = this.player.team === TEAM.CT && this.player.alive ? 1 : 0;
    let tAlive = this.player.team === TEAM.T && this.player.alive ? 1 : 0;
    let ctTotal = this.player.team === TEAM.CT && !this.isSpectator ? 1 : 0;
    let tTotal = this.player.team === TEAM.T && !this.isSpectator ? 1 : 0;

    for (const b of this.bots.bots) {
      if (b.team === TEAM.CT) {
        ctTotal++;
        if (b.alive) {
          ctAlive++;
        }
      } else if (b.team === TEAM.T) {
        tTotal++;
        if (b.alive) {
          tAlive++;
        }
      }
    }
    if (this.lan?.peers) {
      for (const peer of this.lan.peers.values()) {
        if (peer.team === TEAM.CT) {
          ctTotal++;
          if (peer.alive) {
            ctAlive++;
          }
        } else if (peer.team === TEAM.T) {
          tTotal++;
          if (peer.alive) {
            tAlive++;
          }
        }
      }
    }

    // In hosted LAN matches (e.g. Strict PvP), if an entire team disconnects leaving 0 combatants
    // on either side, pause elimination victory loops instead of awarding instant free wins!
    if (this.isLanMatch && (ctTotal === 0 || tTotal === 0)) {
      if (!this._waitingForOpponentShown) {
        this._waitingForOpponentShown = true;
        this.hud?.showBanner?.(
          'WAITING FOR OPPONENT',
          'An opposing team is empty — wait for a player to join or press ESC → Return to Lobby.',
          5.0,
          '#f0b23a'
        );
      }
      return;
    }
    this._waitingForOpponentShown = false;

    const elim = this.match.checkElimination({
      ctAlive,
      tAlive,
      bombPlanted: this.bomb.state === BOMB_STATE.PLANTED,
    });
    if (elim) {
      this._concludeCompetitiveRound(elim.winner, elim.reason);
    }
  }

  _concludeCompetitiveRound(winnerTeam, reason) {
    const allEntities =
      this.isLanMatch && typeof this._getScoreboardEntities === 'function'
        ? this._getScoreboardEntities()
        : [this.player, ...this.bots.bots];
    const res = this.match.endCompetitiveRound(winnerTeam, reason, allEntities);
    if (!res) {
      return;
    }

    // Immediately halt any in-progress C4 plant or defusal once the round concludes
    this.bomb?.cancelPlant?.();
    this.bomb?.cancelDefuse?.();

    // Award MVP star
    if (res.mvp) {
      const mvpEnt = allEntities.find((e) => e.id === res.mvp.id);
      if (mvpEnt) {
        mvpEnt.mvps = (mvpEnt.mvps || 0) + 1;
      }
      if (this.isLanMatch && res.mvp.id === this.lan?.localId) {
        this.player.mvps = (this.player.mvps || 0) + 1;
      }
    }

    // Pay round-end tactical economy rewards!
    const wasPlanted = this.bomb.plantedSite !== null;
    const payouts = this.economy.computeRoundEndRewards(winnerTeam, reason, wasPlanted);
    if (!this.isSpectator) {
      this.economy.addMoney(this.player, payouts[this.player.team] || 0);
    }
    for (const b of this.bots.bots) {
      this.economy.addMoney(b, payouts[b.team] || 0);
    }
    if (this.isLanMatch && this.lanPlayerStats) {
      for (const st of this.lanPlayerStats.values()) {
        if (st.team === TEAM.CT || st.team === TEAM.T) {
          this.economy.addMoney(st, payouts[st.team] || 0);
        }
      }
    }

    if (this.isLanMatch && this.lan?.isHost) {
      this.lan.sendRoundEnd({
        winnerTeam,
        reason,
        mvp: res.mvp || null,
        mvpId: res.mvp?.id || null,
        payouts,
        matchEnded: Boolean(res.matchEnded),
        matchWinner: res.matchWinner || null,
        ...CSGame.prototype._buildLanMatchSyncSnapshot.call(this),
      });
    }

    const winnerLabel = winnerTeam === TEAM.CT ? 'DEFENDERS (CT) WIN' : 'STRIKERS (T) WIN';
    const mvpText = res.mvp ? `★ MVP: ${res.mvp.name} (${res.mvp.reason})` : '';
    const cashText = !this.isSpectator ? ` • +$${payouts[this.player.team] || 0} next round` : '';
    this.hud.showBanner(
      winnerLabel,
      `${mvpText}${cashText}`,
      4.2,
      winnerTeam === TEAM.CT ? '#5cb3ff' : '#f0b23a'
    );
    this.audio.announce(
      winnerTeam === TEAM.CT ? 'Defenders win the round' : 'Strikers win the round'
    );

    if (res.matchEnded) {
      if (this._pendingMatchEndTimer) {
        clearTimeout(this._pendingMatchEndTimer);
      }
      this._pendingMatchEndTimer = setTimeout(() => {
        this._pendingMatchEndTimer = null;
        if (this.state === 'playing') {
          this._finishMatch();
        }
      }, 2800);
    }
  }

  // =========================================================================
  // Grenade Detonation & C4 Interactions
  // =========================================================================

  _resolveOwnerEntity(ownerId) {
    if (!ownerId) {
      return null;
    }
    if (ownerId === 'player' || (this.isLanMatch && ownerId === this.lan?.localId)) {
      return this.player;
    }
    return (
      this.bots.getBotById(ownerId) ||
      this.lanPlayerStats?.get(ownerId) ||
      this.lan?.getPeerById?.(ownerId) ||
      null
    );
  }

  _onHEDamage(origin, radius, maxDmg, ownerId, ownerTeam) {
    const owner = CSGame.prototype._resolveOwnerEntity.call(this, ownerId);
    const allowFriendly = Boolean(this.isLanMatch && this.lanSettings?.friendlyFire);
    const applyBlast = (target, pos, isPlayer) => {
      const dist = pos.distanceTo(origin);
      if (dist > radius) {
        return;
      }
      const raw = maxDmg * (1 - dist / radius);
      const hpDmg = Math.max(4, Math.round(raw * (target.armor > 0 ? 0.65 : 1)));
      if (isPlayer) {
        this._damagePlayer(hpDmg, Math.round(hpDmg * 0.35), {
          attacker: owner,
          attackerName: owner?.name || 'Grenade',
          attackerTeam: ownerTeam,
          weaponId: 'hegrenade',
          isHeadshot: false,
          attackerPos: origin,
        });
      } else if (target.team !== ownerTeam || allowFriendly) {
        const killed = target.applyDamage(hpDmg, Math.round(hpDmg * 0.35));
        const srcPos =
          ownerId === 'player'
            ? this.playerCtrl?.position
            : owner?.position || owner?.pos || origin;
        if (!killed && srcPos && typeof target.onDamagedBy === 'function') {
          target.onDamagedBy(srcPos, ownerId);
        }
        if (srcPos) {
          this.bots?.alertSquadmates?.(target, srcPos, ownerId, 16);
        }
        if (ownerId === 'player') {
          this.hud.triggerHitMarker(false, killed);
        }
        if (killed) {
          this._onActorKilled({
            killer: owner,
            victim: target,
            weaponDef: WEAPONS.hegrenade,
            isHeadshot: false,
            isWallbang: false,
            isNoScope: false,
          });
        }
      }
    };

    if (this.player.alive) {
      applyBlast(this.player, this.playerCtrl.position, true);
    }
    for (const b of this.bots.bots) {
      if (b.alive) {
        applyBlast(b, b.position, false);
      }
    }
  }

  _onFlashBlast(origin, mapBuilder) {
    // Player directional flash check (turning away dodges the flash!)
    let playerIntensity = 0;
    if (this.player.alive) {
      const eye = this.playerCtrl.getEyePosition();
      const dist = eye.distanceTo(origin);
      if (
        dist < 28 &&
        this.bots.hasLineOfSight(eye, origin, mapBuilder, { isLineBlockedBySmoke: () => false })
      ) {
        const toFlash = new THREE.Vector3().subVectors(origin, eye).normalize();
        const lookDir = this.playerCtrl.getForwardDirection();
        const facing = lookDir.dot(toFlash);
        const distFactor = Math.max(0.2, 1 - dist / 28);
        playerIntensity =
          facing > 0.25 ? Math.min(1, distFactor * (0.65 + facing * 0.6)) : 0.22 * distFactor;
        this.playerCtrl.applyFlash(playerIntensity);
      }
    }
    this.audio.playFlashbang(playerIntensity, origin);

    // Blind bots with line-of-sight!
    for (const b of this.bots.bots) {
      if (!b.alive) {
        continue;
      }
      const eye = b.getEyePosition();
      const dist = eye.distanceTo(origin);
      if (
        dist < 25 &&
        this.bots.hasLineOfSight(eye, origin, mapBuilder, { isLineBlockedBySmoke: () => false })
      ) {
        b.applyFlash(Math.max(0.4, 1 - dist / 25));
      }
    }
  }

  _onFireTick(fire) {
    const owner = CSGame.prototype._resolveOwnerEntity.call(this, fire.ownerId);
    const inFire = (pos) => {
      const dx = pos.x - fire.pos.x;
      const dz = pos.z - fire.pos.z;
      return dx * dx + dz * dz < fire.radius * fire.radius && Math.abs(pos.y - fire.pos.y) < 1.8;
    };

    if (this.player.alive && inFire(this.playerCtrl.position)) {
      this._damagePlayer(10, 2, {
        attacker: owner,
        attackerName: owner?.name || 'Molotov',
        attackerTeam: fire.ownerTeam || TEAM.T,
        weaponId: 'molotov',
        isHeadshot: false,
        attackerPos: fire.pos,
      });
    }
    for (const b of this.bots.bots) {
      if (b.alive && inFire(b.position)) {
        const killed = b.applyDamage(11, 2);
        if (killed) {
          this._onActorKilled({
            killer: owner,
            victim: b,
            weaponDef: WEAPONS.molotov,
            isHeadshot: false,
            isWallbang: false,
            isNoScope: false,
          });
        }
      }
    }
  }

  _onBombPlanted(planter, siteId, { fromRemote = false } = {}) {
    const netPlanterId = CSGame.prototype._toNetId.call(this, planter?.id);
    if (this.selectedMode !== GAME_MODE.COMPETITIVE || !this.match.onBombPlanted(netPlanterId)) {
      return false;
    }
    if (!fromRemote && planter) {
      this.economy.addMoney(planter, ECONOMY.PLANT_BONUS);
    }
    if (this.isLanMatch && this.lan?.connected && !fromRemote) {
      this.lan.sendBombEvent({
        action: 'planted',
        siteId,
        pos: { x: this.bomb.position.x, y: this.bomb.position.y, z: this.bomb.position.z },
        fuseRemaining: this.bomb.fuseRemaining,
      });
    }
    this.hud.showBanner(
      `C4 PLANTED AT SITE ${siteId}!`,
      '40 seconds until detonation!',
      3.2,
      '#ff4757'
    );
    this.audio.announce('Bomb has been planted');
    // Immediately verify Defenders are still alive (e.g. simultaneous last-Defender kill on plant tick!)
    this._checkCompetitiveRoundEnd();
    return true;
  }

  _onBombDefused(defuser, { fromRemote = false } = {}) {
    if (
      this.selectedMode !== GAME_MODE.COMPETITIVE ||
      this.match.phase !== ROUND_PHASE.BOMB_PLANTED
    ) {
      return false;
    }
    this.match.roundDefuserId = CSGame.prototype._toNetId.call(this, defuser?.id);
    if (!fromRemote && defuser) {
      this.economy.addMoney(defuser, ECONOMY.DEFUSE_BONUS);
    }
    if (this.isLanMatch && this.lan?.connected && !fromRemote) {
      this.lan.sendBombEvent({
        action: 'defused',
        pos: { x: this.bomb.position.x, y: this.bomb.position.y, z: this.bomb.position.z },
      });
    }
    this.audio.announce('Bomb has been defused');
    if (!this.isLanMatch || (this.lan?.isHost && !this.lan?.isDedicated)) {
      this._concludeCompetitiveRound(TEAM.CT, 'bomb_defused');
    }
    return true;
  }

  _onBombExploded({ fromRemote = false } = {}) {
    if (
      this.selectedMode !== GAME_MODE.COMPETITIVE ||
      this.match.phase !== ROUND_PHASE.BOMB_PLANTED
    ) {
      return;
    }
    if (
      this.isLanMatch &&
      this.lan?.connected &&
      this.lan.isHost &&
      !this.lan.isDedicated &&
      !fromRemote
    ) {
      this.lan.sendBombEvent({
        action: 'exploded',
        pos: { x: this.bomb.position.x, y: this.bomb.position.y, z: this.bomb.position.z },
      });
    }
    this.effects.spawnExplosion(this.bomb.position, 16);
    this.audio.playExplosion(this.bomb.position, true);
    this._onHEDamage(
      this.bomb.position,
      BOMB_CONFIG.EXPLOSION_RADIUS,
      BOMB_CONFIG.MAX_EXPLOSION_DAMAGE,
      null,
      TEAM.T
    );
    if (!this.isLanMatch || (this.lan?.isHost && !this.lan?.isDedicated)) {
      this._concludeCompetitiveRound(TEAM.T, 'bomb_exploded');
    }
  }

  _handleRemoteBombEvent(msg) {
    if (!this.isLanMatch || this.state !== 'playing' || !msg?.action) {
      return;
    }
    const pos = msg.pos
      ? new THREE.Vector3(msg.pos.x || 0, msg.pos.y || 0, msg.pos.z || 0)
      : this.bomb.position.clone();

    if (msg.action === 'planted') {
      this.bomb.state = BOMB_STATE.PLANTED;
      this.bomb.carrierId = null;
      this.bomb.plantingEntityId = null;
      this.bomb.plantProgress = 0;
      this.bomb.plantedSite = msg.siteId || 'A';
      this.bomb.fuseRemaining = Number.isFinite(Number(msg.fuseRemaining))
        ? Number(msg.fuseRemaining)
        : BOMB_CONFIG.FUSE_TIME;
      this.bomb.position.copy(pos);
      if (this.bomb.mesh) {
        this.bomb.mesh.position.copy(pos);
        this.bomb.mesh.visible = true;
      }
      const planter = CSGame.prototype._resolveOwnerEntity.call(this, msg.actorId) || {
        id: msg.actorId,
      };
      this._onBombPlanted(planter, this.bomb.plantedSite, { fromRemote: true });
    } else if (msg.action === 'defused') {
      this.bomb.state = BOMB_STATE.DEFUSED;
      this.bomb.cancelPlant();
      this.bomb.cancelDefuse();
      const defuser = CSGame.prototype._resolveOwnerEntity.call(this, msg.actorId) || {
        id: msg.actorId,
      };
      this._onBombDefused(defuser, { fromRemote: true });
    } else if (msg.action === 'dropped') {
      this.bomb.state = BOMB_STATE.CARRIED;
      this.bomb.dropAt(pos);
    } else if (msg.action === 'pickup') {
      this.bomb.state = BOMB_STATE.DROPPED;
      this.bomb.pickup(CSGame.prototype._toLocalId.call(this, msg.carrierId || msg.actorId));
    } else if (msg.action === 'exploded') {
      this.bomb.state = BOMB_STATE.EXPLODED;
      if (this.bomb.mesh) {
        this.bomb.mesh.visible = false;
      }
      this._onBombExploded({ fromRemote: true });
    }
  }

  // =========================================================================
  // Input Handling
  // =========================================================================

  _clearMovementKeys() {
    for (const k of Object.keys(this.playerCtrl.keys)) {
      this.playerCtrl.keys[k] = false;
    }
    this.interactHeld = false;
  }

  _bindInputs() {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
      this.camera.updateProjectionMatrix();
      if (this.renderer) {
        this.renderer.setSize(window.innerWidth, window.innerHeight);
      }
      this.postProcess?.resize(window.innerWidth, window.innerHeight);
      this.viewmodel.resize(window.innerWidth, window.innerHeight);
      this.hud.resizeCrosshair();
    });

    document.addEventListener('mousemove', (e) => {
      if (
        this.state !== 'playing' ||
        !document.pointerLockElement ||
        !this.player.alive ||
        this.hud?.isGameChatOpen
      ) {
        return;
      }
      const zoomMult = this.weapons.zoomLevel > 0 ? this.settings.zoomSensitivity : 1.0;
      this.playerCtrl.applyMouseDelta(
        e.movementX,
        e.movementY,
        this.settings.sensitivity * zoomMult
      );
      this.viewmodel.addMouseSway(e.movementX, e.movementY);
    });

    this.canvas.addEventListener('mousedown', (e) => {
      if (this.state !== 'playing' || this.hud.buyMenuOpen || this.hud?.isGameChatOpen) {
        return;
      }
      this.audio.init();
      if (!document.pointerLockElement) {
        this.requestPointerLock();
      }
      if (!this.player.alive) {
        this._cycleSpectator();
        return;
      }
      if (e.button === 0) {
        this._attemptPrimaryFire(performance.now());
      } else if (e.button === 2) {
        this._attemptSecondaryAction(performance.now());
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) {
        this.weapons.setTrigger(false);
      }
    });

    window.addEventListener('contextmenu', (e) => {
      if (this.state === 'playing') {
        e.preventDefault();
      }
    });

    window.addEventListener('wheel', (e) => {
      if (
        this.state !== 'playing' ||
        !this.player.alive ||
        this.hud.buyMenuOpen ||
        this.hud?.isGameChatOpen
      ) {
        return;
      }
      const order = [
        WEAPON_SLOT.PRIMARY,
        WEAPON_SLOT.SECONDARY,
        WEAPON_SLOT.MELEE,
        WEAPON_SLOT.GRENADE,
        WEAPON_SLOT.BOMB,
      ];
      const idx = order.indexOf(this.weapons.activeSlot);
      const step = e.deltaY > 0 ? 1 : -1;
      for (let i = 1; i <= order.length; i++) {
        const nextSlot = order[(idx + step * i + order.length) % order.length];
        if (this.weapons.equipSlot(nextSlot)) {
          break;
        }
      }
    });

    window.addEventListener('keydown', (e) => {
      this._handleKeyDown(e);
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Tab') {
        this.hud.setScoreboardOpen(false);
      }
      if (e.code === 'KeyW') {
        this.playerCtrl.keys.forward = false;
      } else if (e.code === 'KeyS') {
        this.playerCtrl.keys.backward = false;
      } else if (e.code === 'KeyA') {
        this.playerCtrl.keys.left = false;
      } else if (e.code === 'KeyD') {
        this.playerCtrl.keys.right = false;
      } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        this.playerCtrl.keys.walk = false;
      } else if (e.code === 'ControlLeft' || e.code === 'KeyC') {
        this.playerCtrl.keys.crouch = false;
      } else if (e.code === 'Space') {
        this.playerCtrl.keys.jump = false;
      } else if (e.code === 'KeyE') {
        this.interactHeld = false;
        this.bomb.cancelPlant('player');
        this.bomb.cancelDefuse('player');
      }
    });
  }

  _handleKeyDown(e) {
    if (this.state !== 'playing' && this.state !== 'paused') {
      return;
    }

    // While in-game chat input is open, allow Escape to close chat and ignore ALL gameplay bindings!
    if (this.hud?.isGameChatOpen) {
      if (e.code === 'Escape' || e.key === 'Escape') {
        e.preventDefault?.();
        this.hud.closeGameChat?.();
      }
      return;
    }

    if (e.code === 'Escape') {
      if (this.hud.buyMenuOpen) {
        this.hud.setBuyMenuOpen(false, true);
      } else if (this.state === 'playing') {
        this.pauseGame();
      } else if (this.state === 'paused') {
        this.resumeGame();
      }
      return;
    }

    if (this.state !== 'playing') {
      return;
    }

    if (e.code === 'Tab') {
      e.preventDefault?.();
      this.hud.setScoreboardOpen(true);
      return;
    }

    // Buy Menu (B)
    if (e.code === 'KeyB') {
      if (this.hud.buyMenuOpen) {
        this.hud.setBuyMenuOpen(false, true);
      } else if (this.match.isBuyAllowed() && this.player.alive) {
        const isFree =
          this.selectedMode === GAME_MODE.DEATHMATCH || this.selectedMode === GAME_MODE.AIM_RANGE;
        this.hud.renderBuyMenu(this.player, isFree);
        this.hud.setBuyMenuOpen(true);
      }
      return;
    }

    if (e.code === 'F1') {
      e.preventDefault?.();
      this._handleAutobuy();
      return;
    }
    if (e.code === 'F2') {
      e.preventDefault?.();
      this._handleRebuy();
      return;
    }
    if (e.code === 'F3') {
      e.preventDefault?.();
      if (
        !e.repeat &&
        this.match.phase === ROUND_PHASE.FREEZE &&
        (!this.isLanMatch || this.lan?.isHost)
      ) {
        if (this.match.skipFreeze() && this.isLanMatch && this.lan?.isHost) {
          this.lan.sendMatchSync(CSGame.prototype._buildLanMatchSyncSnapshot.call(this));
        }
      }
      return;
    }

    if (this.hud.buyMenuOpen) {
      return;
    }

    // In-game typed chat hotkeys (Y = All Chat, U = Team Chat, / = Slash Command)
    if (
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      (e.code === 'KeyY' || e.code === 'KeyU' || e.code === 'Slash')
    ) {
      e.preventDefault?.();
      this.weapons?.setTrigger?.(false);
      this._clearMovementKeys?.();
      this.hud.setRadioMenuOpen?.(false);
      if (e.code === 'KeyU') {
        this.hud.openGameChat?.('team', '');
      } else if (e.code === 'Slash') {
        this.hud.openGameChat?.('all', '/');
      } else {
        this.hud.openGameChat?.('all', '');
      }
      if (typeof document !== 'undefined' && document.pointerLockElement) {
        try {
          document.exitPointerLock();
        } catch {
          // ignore
        }
      }
      return;
    }

    // Live Vote Hotkeys (F5 = YES, F6 = NO)
    if ((e.code === 'F5' || e.code === 'F6') && this.lan?.activeVote) {
      e.preventDefault?.();
      const choice = e.code === 'F5' ? 'yes' : 'no';
      this.lan.sendVoteCast?.(choice);
      this.hud.renderVoteBanner?.(this.lan.activeVote, { localChoice: choice });
      return;
    }

    // Explicit Ready / Skip Freeze (Enter / NumpadEnter — never Space, never auto-repeat!)
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      if (
        !e.repeat &&
        this.match.phase === ROUND_PHASE.FREEZE &&
        (!this.isLanMatch || this.lan?.isHost)
      ) {
        if (this.match.skipFreeze() && this.isLanMatch && this.lan?.isHost) {
          this.lan.sendMatchSync(CSGame.prototype._buildLanMatchSyncSnapshot.call(this));
        }
      }
      return;
    }

    // Radio Commands (Z)
    if (e.code === 'KeyZ') {
      this.hud.setRadioMenuOpen(!this.hud.radioMenuOpen);
      return;
    }
    if (this.hud.radioMenuOpen && e.key >= '1' && e.key <= '5') {
      const cmd = RADIO_COMMANDS.find((c) => c.key === e.key);
      if (cmd) {
        this.bots.issueRadioCommand(
          this.player.team,
          cmd.id,
          this.playerCtrl.position,
          this.mapBuilder.currentMap
        );
        this.hud.addRadioMessage(this.player.name, cmd.label);
        this.hud.addRadioMessage('Squad', cmd.text);
      }
      this.hud.setRadioMenuOpen(false);
      return;
    }

    // Movement keys
    if (e.code === 'KeyW') {
      this.playerCtrl.keys.forward = true;
    } else if (e.code === 'KeyS') {
      this.playerCtrl.keys.backward = true;
    } else if (e.code === 'KeyA') {
      this.playerCtrl.keys.left = true;
    } else if (e.code === 'KeyD') {
      this.playerCtrl.keys.right = true;
    } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      this.playerCtrl.keys.walk = true;
    } else if (e.code === 'ControlLeft' || e.code === 'KeyC') {
      this.playerCtrl.keys.crouch = true;
    } else if (e.code === 'Space') {
      if (!this.player.alive) {
        if (!e.repeat) {
          this._cycleSpectator();
        }
      } else if (this.match.phase !== ROUND_PHASE.FREEZE) {
        this.playerCtrl.keys.jump = true;
        if (!e.repeat) {
          this.playerCtrl.bufferJump?.();
        }
      }
    } else if (
      e.code === 'KeyK' &&
      !this.player.alive &&
      !this.isLanMatch &&
      this.selectedMode === GAME_MODE.COMPETITIVE
    ) {
      this.fastForward = !this.fastForward;
    } else if (e.code === 'KeyE') {
      this.interactHeld = true;
      this._tryPickupWeapon();
    } else if (e.code === 'KeyR') {
      if (this.selectedMode === GAME_MODE.AIM_RANGE && this.weapons.zoomLevel === 0) {
        this.effects.clearDecals();
      }
      if (this.weapons.startReload()) {
        playReloadAudio(this.audio, this.weapons.getActiveWeapon()?.id);
      }
    } else if (e.code === 'KeyF') {
      this.weapons.startInspect();
    } else if (e.code === 'KeyQ') {
      this.weapons.quickSwitch();
    } else if (e.code === 'KeyG' && this.player.alive) {
      const dropped = this.weapons.dropActiveWeapon();
      if (dropped) {
        if (dropped.id === 'c4') {
          this.bomb.dropAt(this.playerCtrl.position);
          if (this.isLanMatch && this.lan?.connected) {
            this.lan.sendBombEvent({
              action: 'dropped',
              pos: {
                x: this.playerCtrl.position.x,
                y: this.playerCtrl.position.y,
                z: this.playerCtrl.position.z,
              },
            });
          }
        } else {
          this.droppedWeapons.dropWeapon(
            dropped.id,
            dropped.ammo,
            dropped.reserve,
            this.playerCtrl.position
          );
        }
      }
    } else if (e.key === '1') {
      this.weapons.equipSlot(WEAPON_SLOT.PRIMARY);
    } else if (e.key === '2') {
      this.weapons.equipSlot(WEAPON_SLOT.SECONDARY);
    } else if (e.key === '3') {
      this.weapons.equipSlot(WEAPON_SLOT.MELEE);
    } else if (e.key === '4') {
      this.weapons.equipSlot(WEAPON_SLOT.GRENADE);
    } else if (e.key === '5') {
      this.weapons.equipSlot(WEAPON_SLOT.BOMB);
    } else if (e.code === 'KeyH' && this.selectedMode === GAME_MODE.AIM_RANGE) {
      this.aimRange.headshotOnly = !this.aimRange.headshotOnly;
    } else if (e.code === 'KeyM' && this.selectedMode === GAME_MODE.AIM_RANGE) {
      this.aimRange.movingTargets = !this.aimRange.movingTargets;
    }
  }

  _tryPickupWeapon() {
    if (!this.player.alive) {
      return;
    }
    const near = this.droppedWeapons.findNearest(this.playerCtrl.position, 2.5);
    if (!near) {
      return;
    }
    const taken = this.droppedWeapons.takeItem(near.id);
    if (!taken) {
      return;
    }
    const displaced = this.weapons.giveWeapon(taken.weaponId, true, taken.ammo, taken.reserve);
    if (displaced && displaced.def.price > 0) {
      this.droppedWeapons.dropWeapon(
        displaced.id,
        displaced.ammo,
        displaced.reserve,
        this.playerCtrl.position
      );
    }
    this.audio.playBuyItem();
  }

  _getSpectateTargets() {
    const targets = [];
    const teamMatch = (t) =>
      this.isSpectator || this.player.team === TEAM.SPECTATOR
        ? t === TEAM.CT || t === TEAM.T
        : t === this.player.team;

    if (this.lan?.peers) {
      for (const p of this.lan.peers.values()) {
        if (p.alive && teamMatch(p.team)) {
          targets.push({
            id: p.id,
            name: p.name,
            team: p.team,
            position: p.pos || p.position,
            yaw: p.yaw || 0,
          });
        }
      }
    }
    for (const b of this.bots?.bots || []) {
      if (b.alive && teamMatch(b.team)) {
        targets.push({
          id: b.id,
          name: b.name,
          team: b.team,
          position: b.position,
          yaw: b.yaw || 0,
        });
      }
    }
    if (this.lan?.remoteBots) {
      for (const rb of this.lan.remoteBots.values()) {
        if (rb.alive && teamMatch(rb.team)) {
          targets.push({
            id: rb.id,
            name: rb.name,
            team: rb.team,
            position: rb.pos || rb.position,
            yaw: rb.yaw || 0,
          });
        }
      }
    }
    return targets;
  }

  _cycleSpectator() {
    const targets = CSGame.prototype._getSpectateTargets.call(this);
    if (targets.length > 0) {
      this.spectateIndex = (this.spectateIndex + 1) % targets.length;
    }
  }

  _getScoreboardEntities() {
    if (!this.isLanMatch) {
      return [this.player, ...(this.bots?.bots || [])];
    }

    const entities = [];
    const seenIds = new Set();
    const localNetId = this.lan?.localId || 'player';

    if (!this.isSpectator && (this.player.team === TEAM.CT || this.player.team === TEAM.T)) {
      entities.push({
        ...this.player,
        id: localNetId,
      });
      seenIds.add(localNetId);
    }

    // Merge all remote human LAN players from lobby roster + live peers + stats
    const lobbyPlayers = Array.isArray(this.lan?.lobbyState?.players)
      ? this.lan.lobbyState.players
      : [];
    for (const lp of lobbyPlayers) {
      if (!lp?.id || seenIds.has(lp.id)) {
        continue;
      }
      const peer = this.lan?.getPeerById?.(lp.id);
      const stat = this.lanPlayerStats?.get(lp.id);
      const team = peer?.team || stat?.team || lp.team;
      if (team !== TEAM.CT && team !== TEAM.T) {
        continue;
      }
      entities.push({
        id: lp.id,
        name: peer?.name || stat?.name || lp.name || lp.id,
        team,
        alive: peer ? Boolean(peer.alive) : Boolean(lp.alive ?? true),
        kills: stat?.kills ?? lp.kills ?? 0,
        deaths: stat?.deaths ?? lp.deaths ?? 0,
        assists: stat?.assists ?? lp.assists ?? 0,
        damageDealt: stat?.damageDealt ?? 0,
        headshots: stat?.headshots ?? 0,
        mvps: stat?.mvps ?? lp.mvps ?? 0,
        money: stat?.money ?? Number(this.lanSettings?.startMoney) ?? ECONOMY.START_MONEY,
      });
      seenIds.add(lp.id);
    }

    // Include any connected peers not yet in lobbyState.players
    if (this.lan?.peers) {
      for (const peer of this.lan.peers.values()) {
        if (seenIds.has(peer.id) || (peer.team !== TEAM.CT && peer.team !== TEAM.T)) {
          continue;
        }
        const stat = this.lanPlayerStats?.get(peer.id);
        entities.push({
          id: peer.id,
          name: peer.name || peer.id,
          team: peer.team,
          alive: Boolean(peer.alive),
          kills: stat?.kills ?? 0,
          deaths: stat?.deaths ?? 0,
          assists: stat?.assists ?? 0,
          damageDealt: stat?.damageDealt ?? 0,
          headshots: stat?.headshots ?? 0,
          mvps: stat?.mvps ?? 0,
          money: stat?.money ?? ECONOMY.START_MONEY,
        });
        seenIds.add(peer.id);
      }
    }

    // Include active bots (Host) OR remote shared bots (Guests)
    if (this.bots?.bots?.length > 0) {
      for (const b of this.bots.bots) {
        entities.push(b);
      }
    } else if (this.lan?.remoteBots) {
      for (const rb of this.lan.remoteBots.values()) {
        entities.push(rb);
      }
    }

    return entities;
  }

  _updateScoreboard() {
    const allEntities = CSGame.prototype._getScoreboardEntities.call(this);
    const localId = this.isLanMatch ? this.lan?.localId || 'player' : 'player';
    this.hud.renderScoreboard(
      this.match,
      this.mapBuilder.currentMap?.displayName || '',
      allEntities,
      localId
    );
  }

  // =========================================================================
  // Main Simulation & Render Loop
  // =========================================================================

  _animate() {
    requestAnimationFrame(() => this._animate());

    const now = performance.now();
    const rawDt = Math.min(0.05, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;

    // FPS tracking
    this.fpsFrames++;
    this.fpsAccum += rawDt;
    if (this.fpsAccum >= 0.4) {
      this.fps = this.fpsFrames / this.fpsAccum;
      this.fpsFrames = 0;
      this.fpsAccum = 0;
    }

    if (this.state === 'menu' || this.state === 'ended') {
      // On CPU software rasterizers (e.g., headless CI SwiftShader), throttle menu orbit renders
      // so background WebGL frames never starve DOM clicks or page navigation.
      if (this._isSoftwareWebGL) {
        if (this._lastSoftMenuRender && now - this._lastSoftMenuRender < 140) {
          return;
        }
        this._lastSoftMenuRender = now;
      }
      // Smooth cinematic 3D orbit scaled dynamically to the current tactical map bounds!
      this.menuFlyAngle += rawDt * 0.13;
      const bounds = this.mapBuilder.currentMap?.bounds;
      const halfSpan = bounds
        ? Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) * 0.5
        : 40;
      const r = Math.min(48, Math.max(24, halfSpan * 0.82));
      const camY = Math.min(23.5, Math.max(11.5, halfSpan * 0.41));
      const focusZ = halfSpan <= 30 ? -4 : -4;
      this._menuShadowFocus.set(0, 0, focusZ);
      this.camera.position.set(
        Math.cos(this.menuFlyAngle) * r,
        camY,
        Math.sin(this.menuFlyAngle) * r
      );
      this.camera.lookAt(0, 1.8, focusZ);
      this.mapBuilder.updateAtmosphere?.(rawDt, this.camera, this.camera.position);
      this.mapBuilder.updateNearShadow?.(this._menuShadowFocus);
      if (this.postProcess && this.renderer) {
        this.postProcess.render(this.scene, this.camera, null);
      } else if (this.renderer) {
        this.renderer.clear();
        this.renderer.render(this.scene, this.camera);
      }
      return;
    }

    if (this.state === 'paused') {
      return;
    }

    const simSteps = !this.player.alive && this.fastForward ? 4 : 1;
    for (let s = 0; s < simSteps; s++) {
      this._stepSimulation(rawDt, now);
    }

    // Animate atmosphere (drifting HDR clouds + dust motes) & snap near shadow frustum
    const focusPos = this.player.alive ? this.playerCtrl.position : this.camera.position;
    this.mapBuilder.updateAtmosphere?.(rawDt, this.camera, focusPos);
    this.mapBuilder.updateNearShadow?.(focusPos);

    // HDR Post-Process Pipeline (World -> [Ultra SSAO+Volumetrics] -> Viewmodel -> Karis Bloom -> ACES)
    if (this.postProcess && this.renderer) {
      this.postProcess.render(this.scene, this.camera, this.player.alive ? this.viewmodel : null);
    } else if (this.renderer) {
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
      if (this.player.alive) {
        this.viewmodel.render(this.renderer);
      }
    }
  }

  _stepSimulation(dt, nowMs) {
    // 1. Match Phase Transitions (Host-authoritative in LAN; Server-authoritative in Dedicated mode)
    const isLanGuest = Boolean(this.isLanMatch && (!this.lan?.isHost || this.lan?.isDedicated));
    if (isLanGuest) {
      if (this.match.mode === GAME_MODE.ARMS_RACE && this.match.phase !== ROUND_PHASE.MATCH_END) {
        this.match.phaseTimer += dt;
      } else if (
        this.match.phase !== ROUND_PHASE.MATCH_END &&
        this.match.phase !== ROUND_PHASE.BOMB_PLANTED &&
        this.match.mode !== GAME_MODE.AIM_RANGE
      ) {
        this.match.phaseTimer = Math.max(0, this.match.phaseTimer - dt);
      }
    } else {
      const phaseEvt = this.match.update(dt);
      if (phaseEvt === 'round_live') {
        this.playerCtrl.frozen = false;
        this.hud.setBuyMenuOpen(false, true);
        this.hud.showBanner('LIVE!', 'Move out — secure the objective!', 1.8, '#2ed573');
        if (this.isLanMatch && this.lan?.isHost) {
          this.lan.sendMatchSync(CSGame.prototype._buildLanMatchSyncSnapshot.call(this));
        }
      } else if (phaseEvt === 'time_expired') {
        this._concludeCompetitiveRound(TEAM.CT, 'time_expired');
      } else if (phaseEvt === 'halftime_swap') {
        this._swapHalftimeTeams();
      } else if (phaseEvt === 'new_round') {
        this._startNewRound(false);
      } else if (phaseEvt === 'new_round_after_halftime') {
        this._startNewRound(true);
      } else if (phaseEvt === 'match_end') {
        this._finishMatch();
        return;
      }
    }

    // 2. Player Movement, Shooting, C4 Interactions & Respawn
    let promptText = '';
    let progressInfo = null;
    let spectatingName = null;

    if (this.player.alive) {
      const boostEntities = [];
      if (this.bots?.bots) {
        for (const b of this.bots.bots) {
          if (b && b.alive && b.position) {
            boostEntities.push({
              id: b.id,
              x: b.position.x,
              y: b.position.y,
              z: b.position.z,
              isCrouching: Boolean(b.isCrouching),
            });
          }
        }
      }
      const lanBoostables = this.lan?.getBoostableEntities?.();
      if (Array.isArray(lanBoostables)) {
        for (const ent of lanBoostables) {
          boostEntities.push(ent);
        }
      }

      const active = this.weapons.getActiveWeapon();
      const moveRes = this.playerCtrl.update(
        dt,
        this.mapBuilder,
        active?.def?.moveSpeedRatio || 1.0,
        boostEntities
      );
      this.lastMoveSpeedRatio = moveRes.speedRatio;

      if (moveRes.madeFootstep) {
        this.audio.playFootstep(this.mapBuilder.currentMap?.theme?.surfaceType || 'sand');
        this.bots.alertNearbyBots(this.playerCtrl.position, this.player.team, 16);
      }

      // Smooth FOV zoom for sniper scope
      const targetFov = this.weapons.getZoomFov(this.settings.fov);
      if (Math.abs(this.camera.fov - targetFov) > 0.1) {
        this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 18);
        this.camera.updateProjectionMatrix();
      }

      // Automatic firing while mouse held (locked during Competitive freeze time or open chat)
      if (this.isWeaponFiringLocked() || this.hud?.isGameChatOpen) {
        this.weapons.setTrigger(false);
        this.weapons.burstRemaining = 0;
      } else if (this.weapons.triggerHeld && !this.hud.buyMenuOpen && active?.def?.automatic) {
        const shot = this.weapons.tryFire(
          nowMs,
          this.lastMoveSpeedRatio,
          this.playerCtrl.isCrouching,
          !this.playerCtrl.isGrounded
        );
        this._handlePlayerShot(shot);
      }

      this.weapons.update(
        dt,
        this.lastMoveSpeedRatio,
        this.playerCtrl.isCrouching,
        !this.playerCtrl.isGrounded,
        (burstShot) => {
          if (!this.isWeaponFiringLocked()) {
            this._handlePlayerShot(burstShot);
          }
        },
        (weaponDef) => {
          const isPump = Boolean(weaponDef?.isPumpAction);
          this.viewmodel.ejectShell?.(isPump ? 'shotgun' : 'sniper');
          this.audio.playBoltCycle?.(isPump);
        }
      );

      // Complete deferred auto-reload once bolt/pump action finishes cycling
      if (this._pendingAutoReloadWeaponId && !this.weapons.isCyclingBolt) {
        const pendingId = this._pendingAutoReloadWeaponId;
        this._pendingAutoReloadWeaponId = null;
        const cur = this.weapons.getActiveWeapon();
        if (cur && cur.id === pendingId && cur.ammo === 0 && this.weapons.startReload()) {
          playReloadAudio(this.audio, cur.id);
        }
      }

      // Dynamic Talon Blade backstab-ready stance detection (flips grip when behind enemy in stab range!)
      if (active?.id === 'knife') {
        const allowFriendly = Boolean(this.isLanMatch && this.lanSettings?.friendlyFire);
        const candidates = CSGame.prototype._collectMeleeCandidates.call(this, allowFriendly);
        const readyHit = resolveMeleeSweepCandidate(
          this.playerCtrl.getEyePosition(),
          this.playerCtrl.getForwardDirection(),
          candidates,
          {
            range: active.def?.altRange || 2.65,
            halfAngleRad: 0.36,
            bodyRadius: 0.46,
            boxes: this.mapBuilder?.colliders || [],
          }
        );
        this.weapons.knifeBackstabReady = Boolean(
          readyHit &&
          computeBackstabCheck(
            this.playerCtrl.position,
            readyHit.candidate.pos,
            readyHit.candidate.yaw,
            this.playerCtrl.getForwardDirection(),
            0.25
          )
        );
      } else {
        this.weapons.knifeBackstabReady = false;
      }

      const strafeInput =
        (this.playerCtrl.keys?.right ? 1 : 0) - (this.playerCtrl.keys?.left ? 1 : 0);
      this.viewmodel.update(
        dt,
        this.weapons,
        this.lastMoveSpeedRatio,
        !this.playerCtrl.isGrounded,
        strafeInput
      );

      // Auto-pickup dropped C4 if Striker (T) walks over it
      if (
        this.selectedMode === GAME_MODE.COMPETITIVE &&
        this.player.team === TEAM.T &&
        this.bomb.state === BOMB_STATE.DROPPED &&
        this.playerCtrl.position.distanceTo(this.bomb.position) < 1.8
      ) {
        if (this.bomb.pickup('player')) {
          this.weapons.giveWeapon('c4', false);
          this.hud.showBanner('C4 PICKED UP', 'Head to Bombsite A or B to plant!', 1.8, '#f0b23a');
          if (this.isLanMatch && this.lan?.connected) {
            this.lan.sendBombEvent({
              action: 'pickup',
              carrierId: CSGame.prototype._toNetId.call(this, 'player'),
            });
          }
        }
      }

      // Check C4 Planting (T carrier inside Site A/B holding E or left-click with C4 — LIVE phase only!)
      if (
        this.selectedMode === GAME_MODE.COMPETITIVE &&
        this.player.team === TEAM.T &&
        this.bomb.state === BOMB_STATE.CARRIED &&
        this.bomb.carrierId === 'player' &&
        this.match.phase === ROUND_PHASE.LIVE
      ) {
        const site = this.mapBuilder.getBombsiteAt(this.playerCtrl.position);
        if (site) {
          promptText = `HOLD [E] TO PLANT C4 AT BOMBSITE ${site.id}`;
          const wantsPlant =
            this.interactHeld ||
            (this.weapons.activeSlot === WEAPON_SLOT.BOMB && this.weapons.triggerHeld);
          if (wantsPlant) {
            const planted = this.bomb.advancePlant('player', this.playerCtrl.position, site.id, dt);
            progressInfo = {
              label: `PLANTING C4 (${site.id})...`,
              fraction: this.bomb.getPlantFraction(),
            };
            if (planted) {
              this.weapons.slots[WEAPON_SLOT.BOMB] = null;
              this.weapons.quickSwitch();
              this._onBombPlanted(this.player, site.id);
            }
          } else {
            this.bomb.cancelPlant('player');
          }
        } else {
          this.bomb.cancelPlant('player');
        }
      } else if (this.bomb.plantingEntityId === 'player') {
        this.bomb.cancelPlant('player');
      }

      // Check C4 Defusal (CT near planted C4 holding E — BOMB_PLANTED phase only!)
      if (
        this.selectedMode === GAME_MODE.COMPETITIVE &&
        this.player.team === TEAM.CT &&
        this.match.phase === ROUND_PHASE.BOMB_PLANTED &&
        this.bomb.state === BOMB_STATE.PLANTED &&
        this.playerCtrl.position.distanceTo(this.bomb.position) < 2.6
      ) {
        promptText = this.player.hasDefuseKit
          ? 'HOLD [E] TO DEFUSE C4 (5s KIT)'
          : 'HOLD [E] TO DEFUSE C4 (10s)';
        if (this.interactHeld) {
          const defused = this.bomb.advanceDefuse('player', this.player.hasDefuseKit, dt);
          progressInfo = { label: 'DEFUSING C4...', fraction: this.bomb.getDefuseFraction() };
          if (defused) {
            this._onBombDefused(this.player);
          }
        } else {
          this.bomb.cancelDefuse('player');
        }
      } else if (this.bomb.defusingEntityId === 'player') {
        this.bomb.cancelDefuse('player');
      }

      // Dropped weapon pickup prompt
      if (!promptText) {
        const nearDrop = this.droppedWeapons.findNearest(this.playerCtrl.position, 2.4);
        if (nearDrop) {
          promptText = `PRESS [E] TO PICK UP ${WEAPONS[nearDrop.weaponId]?.name?.toUpperCase()}`;
        }
      }
    } else {
      // Dead or Spectating player: respawn in DM/ArmsRace (unless SPEC) OR follow teammate/match!
      if (
        !this.isSpectator &&
        (this.selectedMode === GAME_MODE.DEATHMATCH || this.selectedMode === GAME_MODE.ARMS_RACE)
      ) {
        this.player.respawnTimer -= dt;
        promptText = `RESPAWNING IN ${Math.max(0, this.player.respawnTimer).toFixed(1)}s...`;
        if (this.player.respawnTimer <= 0) {
          this.player.alive = true;
          this.player.hp = 100;
          this.player.armor = 100;
          this.player.hasHelmet = true;
          this._killerCamPos = null;
          this._killerCamTimer = 0;
          this.hud?.hideDamageSummary?.();
          const list = this.mapBuilder.currentMap.spawns[this.player.team];
          this.playerCtrl.spawnAt(list[Math.floor(Math.random() * list.length)]);
          if (this.selectedMode === GAME_MODE.ARMS_RACE) {
            const tw = ARMS_RACE_LADDER[this.player.armsRaceTier] || 'ak47';
            this.weapons.resetForTeam(this.player.team, false);
            if (tw !== 'knife') {
              this.weapons.giveWeapon(tw, true);
            } else {
              this.weapons.equipSlot(WEAPON_SLOT.MELEE);
            }
          } else {
            this.weapons.prepareNewRound(this.player.team, false);
          }
        }
      } else if (this._killerCamTimer > 0 && this._killerCamPos) {
        this._killerCamTimer = Math.max(0, this._killerCamTimer - dt);
        this.camera.lookAt(this._killerCamPos);
      } else {
        const targets = CSGame.prototype._getSpectateTargets.call(this);
        if (targets.length > 0) {
          const target = targets[this.spectateIndex % targets.length];
          spectatingName = target.name;
          const backX = Math.sin(target.yaw) * 3.2;
          const backZ = Math.cos(target.yaw) * 3.2;
          this.camera.position.set(
            target.position.x + backX,
            target.position.y + 2.4,
            target.position.z + backZ
          );
          this.camera.lookAt(target.position.x, target.position.y + 1.4, target.position.z);
        } else if (this.isSpectator) {
          spectatingName = 'FREE CAM';
        }
      }
    }

    // 3. Spatial Audio Listener Sync
    this.audio.updateListener(this.camera.position, this.playerCtrl.yaw);

    // 4. Enforce Competitive Round-End & Bomb Phase Invariants, then step C4 Fuse
    if (this.selectedMode === GAME_MODE.COMPETITIVE) {
      if (this.match.phase !== ROUND_PHASE.LIVE && this.bomb.plantingEntityId) {
        this.bomb.cancelPlant();
      }
      if (this.match.phase !== ROUND_PHASE.BOMB_PLANTED && this.bomb.defusingEntityId) {
        this.bomb.cancelDefuse();
      }
      if (this.match.phase === ROUND_PHASE.LIVE || this.match.phase === ROUND_PHASE.BOMB_PLANTED) {
        this._checkCompetitiveRoundEnd();
      }
    }

    if (
      this.selectedMode !== GAME_MODE.COMPETITIVE ||
      this.match.phase === ROUND_PHASE.LIVE ||
      this.match.phase === ROUND_PHASE.BOMB_PLANTED
    ) {
      const bombEvt = this.bomb.update(dt);
      if (
        bombEvt === 'exploded' &&
        this.selectedMode === GAME_MODE.COMPETITIVE &&
        this.match.phase === ROUND_PHASE.BOMB_PLANTED &&
        !isLanGuest
      ) {
        this._onBombExploded();
      }
    }

    // Keep permanently-mounted C4 LED PointLight synced to world coordinates (zero scene light churn!)
    if (this.bomb.ledLight) {
      if (
        this.bomb.mesh?.visible &&
        this.bomb.state === BOMB_STATE.PLANTED &&
        this.match.phase === ROUND_PHASE.BOMB_PLANTED
      ) {
        this.bomb.ledLight.position.set(
          this.bomb.position.x,
          this.bomb.position.y + 0.35,
          this.bomb.position.z
        );
      } else {
        this.bomb.ledLight.intensity = 0;
        this.bomb.ledLight.position.set(0, -100, 0);
      }
    }

    // 5. Update Grenades, Effects, Dropped Weapons, Aim Range & Bots
    this.grenades.update(dt, this.mapBuilder, {
      onHEDamage: (o, r, m, id, t) => this._onHEDamage(o, r, m, id, t),
      onFlashBlast: (o, mb) => this._onFlashBlast(o, mb),
      onFireTick: (fire) => this._onFireTick(fire),
    });
    this.effects.update(dt);
    this.droppedWeapons.update(dt);

    if (this.selectedMode === GAME_MODE.AIM_RANGE) {
      this.aimRange.update(dt, this.mapBuilder);
    } else {
      const isDM =
        this.selectedMode === GAME_MODE.DEATHMATCH || this.selectedMode === GAME_MODE.ARMS_RACE;
      const roundEnded =
        this.selectedMode === GAME_MODE.COMPETITIVE &&
        (this.match.phase === ROUND_PHASE.ROUND_END ||
          this.match.phase === ROUND_PHASE.HALFTIME ||
          this.match.phase === ROUND_PHASE.MATCH_END);
      const canPlant =
        this.selectedMode === GAME_MODE.COMPETITIVE && this.match.phase === ROUND_PHASE.LIVE;
      const canDefuse =
        this.selectedMode === GAME_MODE.COMPETITIVE &&
        this.match.phase === ROUND_PHASE.BOMB_PLANTED;
      this.bots.update(dt, {
        frozen: this.match.phase === ROUND_PHASE.FREEZE,
        isDeathmatch: isDM,
        roundEnded,
        canPlant,
        canDefuse,
        mapBuilder: this.mapBuilder,
        effects: this.effects,
        bombSystem: this.bomb,
        audio: this.audio,
        playerActor: {
          id: 'player',
          team: this.player.team,
          alive: this.player.alive,
          position: this.playerCtrl.position,
          getEyePosition: () => this.playerCtrl.getEyePosition(),
        },
        remotePeers:
          this.isLanMatch && this.lan?.isHost && !this.lan?.isDedicated ? this.lan.peers : null,
        onBotShoot: (bot, def, eye, dir) => this._handleBotShoot(bot, def, eye, dir),
        onBotThrowGrenade: (bot, type, origin, dir) => {
          this.grenades.throwGrenade({ type, origin, dir, ownerId: bot.id, ownerTeam: bot.team });
          if (this.isLanMatch && this.lan?.connected && this.lan.isHost) {
            this.lan.sendGrenadeThrow({
              grenadeType: type,
              origin: { x: origin.x, y: origin.y, z: origin.z },
              dir: { x: dir.x, y: dir.y, z: dir.z },
              botId: bot.id,
              botTeam: bot.team,
            });
          }
        },
        onBotBombPlanted: (bot, siteId) => this._onBombPlanted(bot, siteId),
        onBotBombDefused: (bot) => this._onBombDefused(bot),
      });
    }

    // Re-check elimination after grenades & bots resolve (rock-solid safety net!)
    if (this.selectedMode === GAME_MODE.COMPETITIVE) {
      if (this.match.phase !== ROUND_PHASE.LIVE && this.bomb.plantingEntityId) {
        this.bomb.cancelPlant();
      }
      if (this.match.phase !== ROUND_PHASE.BOMB_PLANTED && this.bomb.defusingEntityId) {
        this.bomb.cancelDefuse();
      }
      if (this.match.phase === ROUND_PHASE.LIVE || this.match.phase === ROUND_PHASE.BOMB_PLANTED) {
        this._checkCompetitiveRoundEnd();
      }
    }

    // 6. Optional LAN Multiplayer Sync (Local state + Host 20Hz bots_sync & 4Hz match_sync)
    this.lan.update(dt, {
      pos: {
        x: this.playerCtrl.position.x,
        y: this.playerCtrl.position.y,
        z: this.playerCtrl.position.z,
      },
      yaw: this.playerCtrl.yaw,
      pitch: this.playerCtrl.pitch,
      weaponId:
        this.weapons.getActiveWeapon()?.id || (this.player.team === TEAM.CT ? 'usps' : 'glock'),
      hp: this.player.hp,
      alive: this.player.alive,
      isCrouching: Boolean(this.playerCtrl.isCrouching),
    });

    if (this.isLanMatch && this.lan?.connected && this.lan.isHost && !this.lan.isDedicated) {
      this._lanBotsSyncTimer = (this._lanBotsSyncTimer || 0) + dt;
      if (this._lanBotsSyncTimer >= 0.05 && this.bots?.bots?.length > 0) {
        this._lanBotsSyncTimer = 0;
        this.lan.sendBotsSync?.(CSGame.prototype._buildLanBotSnapshot.call(this));
      }
      this._lanMatchSyncTimer = (this._lanMatchSyncTimer || 0) + dt;
      if (this._lanMatchSyncTimer >= 0.25) {
        this._lanMatchSyncTimer = 0;
        this.lan.sendMatchSync?.(CSGame.prototype._buildLanMatchSyncSnapshot.call(this));
      }
    }

    // 7. Update Tactical Radar Spotting Intel (LOS + smoke + unsuppressed gunshots — zero AFK/wall leaks!)
    const hudBots =
      this.isLanMatch && this.lan?.remoteBots?.size > 0
        ? [...this.bots.bots, ...this.lan.remoteBots.values()]
        : this.bots.bots;

    const nowSec = nowMs * 0.001;
    const alliesForRadar = [];
    const enemiesForRadar = [];
    const seenRadarIds = new Set();
    const pushRadarActor = (actor) => {
      if (
        !actor ||
        !actor.id ||
        !actor.alive ||
        actor.team === TEAM.SPECTATOR ||
        seenRadarIds.has(actor.id)
      ) {
        return;
      }
      seenRadarIds.add(actor.id);
      if (this.player.team !== TEAM.SPECTATOR && actor.team === this.player.team) {
        alliesForRadar.push(actor);
      } else {
        enemiesForRadar.push(actor);
      }
    };
    for (const b of hudBots) {
      pushRadarActor(b);
    }
    for (const p of this.lan?.peers?.values?.() || []) {
      pushRadarActor(p);
    }
    this.radarIntel?.update({
      nowSec,
      localTeam: this.player.team,
      localAlive: Boolean(this.player.alive && !this.isSpectator),
      localEye: this.playerCtrl.getEyePosition?.(),
      allies: alliesForRadar,
      enemies: enemiesForRadar,
      mapBoxes: this.mapBuilder?.colliders || [],
      smokes: this.effects?.smokes || [],
    });
    const radarContacts = this.radarIntel ? this.radarIntel.getContacts(nowSec) : [];

    // Broadcast HUD & Scoreboard Refresh
    CSGame.prototype._updateScoreboard.call(this);
    this.hud.update(dt, {
      match: this.match,
      player: this.player,
      playerCtrl: this.playerCtrl,
      weapons: this.weapons,
      bomb: this.bomb,
      bots: hudBots,
      peers: this.lan.peers,
      remoteBots: this.lan.remoteBots,
      radarContacts,
      mapBuilder: this.mapBuilder,
      effects: this.effects,
      settings: this.settings,
      fps: this.fps,
      moveSpeedRatio: this.lastMoveSpeedRatio,
      speedUnits: this.playerCtrl.getSpeedUnits?.() ?? 0,
      hopChain: this.playerCtrl.hopChain || 0,
      promptText,
      progressInfo,
      rangeStats: this.selectedMode === GAME_MODE.AIM_RANGE ? this.aimRange.getStats() : null,
      spectatingName,
    });
  }
}
