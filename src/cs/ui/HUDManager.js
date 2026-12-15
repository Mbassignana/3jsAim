/**
 * HUDManager - Complete Tactical Broadcast HUD, Live Rotating Radar,
 * Dynamic Accuracy Crosshair, Buy Menu (B), Scoreboard (Tab), Armory Skins,
 * LAN Lobby, Settings, and Main/Pause/End Menus.
 */

import {
  ECONOMY,
  GAME_MODE,
  RADIO_COMMANDS,
  ROUND_PHASE,
  TEAM,
  WEAPON_SKINS,
} from '../constants.js';
import { BOMB_STATE } from '../entities/BombSystem.js';
import {
  getBuyableWeaponsForTeam,
  WEAPON_CATEGORY,
  WEAPON_SLOT,
} from '../weapons/WeaponCatalog.js';

import { ArmoryPreview3D } from './ArmoryPreview3D.js';
import { renderCrosshair } from './CrosshairRenderer.js';
import { renderTacticalRadar } from './TacticalRadar.js';
import { BADGE_SVGS, getWeaponSvg } from './WeaponIcons.js';

const MAP_LABELS = {
  de_dustline: 'Sandstorm',
  de_temple: 'Sunstone',
  de_mirage: 'Kasbah',
  fy_aimyard: '3jsAim Pro Yard',
};

const MODE_LABELS = {
  competitive: '5v5 Bomb Defusal',
  deathmatch: 'Team Deathmatch',
  armsRace: 'Arms Race',
  aimRange: '3jsAim Pro 3D Range',
};

const DIFFICULTY_LABELS = {
  recruit: 'Recruit',
  regular: 'Regular',
  veteran: 'Veteran',
  elite: 'Elite',
};

export class HUDManager {
  constructor(callbacks) {
    this.cb = callbacks || {};
    this.killfeedItems = [];
    this.radioMessages = [];
    this.hitMarkerTimer = 0;
    this.hitMarkerIsHead = false;
    this.hitMarkerIsKill = false;
    this.damageVignetteTimer = 0;
    this.damageArcTimer = 0;
    this.damageArcAngle = 0;
    this.bannerTimer = 0;

    this.buyMenuOpen = false;
    this.radioMenuOpen = false;
    this.scoreboardOpen = false;
    this.isGameChatOpen = false;
    this._gameChatChannel = 'all';
    this.gameChatMessages = [];
    this._callsign = 'Player';
    this._chatFocusRafId = null;
    this._chatFocusTimerId = null;

    this.detectedLanInfo = null;
    this.selectedLanIp = null;
    this._shareUrlBuilder = null;
    this._copyFlashTimers = new Map();
    this._elementFlashTimers = new WeakMap();
    this._pendingInviteWsUrl = '';
    this._currentLobbyState = null;
    this._isLobbyHost = false;
    this._localLobbyId = null;
    this._lobbyInviteUrl = '';
    this._lobbyHostPort = '';
    this._lobbyWanUrl = '';
    this._isLanMatch = false;
    this._isLanMatchHost = false;
    this._activeMenuTab = 'play';
    this._armoryPreview = null;
    this._lastSettings = null;
    this._softwareWebGL = Boolean(callbacks?.softwareWebGL);

    this.el = {};
    this._bindElements();
    this._setupMenuEvents();
  }

  _bindElements() {
    const ids = [
      'hud',
      'menu',
      'pauseMenu',
      'endScreen',
      'buyMenu',
      'scoreboard',
      'radioMenu',
      'radioFeed',
      'rangeHud',
      'crosshairCanvas',
      'radarCanvas',
      'calloutLabel',
      'score',
      'fpsDisplay',
      'speedDisplay',
      'ctScore',
      'tScore',
      'timer',
      'ctSquadStrip',
      'tSquadStrip',
      'phaseBadge',
      'killfeed',
      'moneyDisplay',
      'hpValue',
      'armorValue',
      'gearTags',
      'loadoutStrip',
      'weaponNameTag',
      'ammoMag',
      'ammoReserve',
      'actionPrompt',
      'damageSummaryCard',
      'armoryPreviewCanvas',
      'armoryWeaponSelect',
      'crosshairPreviewCanvas',
      'progressWrap',
      'progressLabel',
      'progressFill',
      'centerBanner',
      'centerBannerTitle',
      'centerBannerSub',
      'scopeOverlay',
      'flashOverlay',
      'damageVignette',
      'damageArc',
      'buyGrid',
      'buyCashDisplay',
      'sbTitle',
      'sbCtRows',
      'sbTRows',
      'endTitle',
      'endSubtitle',
      'endStatsBody',
      'skinGrid',
      'careerXpBadge',
      'lanStatus',
      'lanHostCard',
      'lanDetectBadge',
      'lanDetectBtn',
      'lanDetectedPanel',
      'lanNotDetectedHint',
      'lanDetectedHostPort',
      'lanIpSelectWrap',
      'lanIpSelect',
      'lanCopyAddressBtn',
      'lanShareUrl',
      'lanCopyLinkBtn',
      'lanUrlInput',
      'lanNameInput',
      'menuCallsignInput',
      'lobbyPlayerNameInput',
      'pauseNameInput',
      'pauseSaveNameBtn',
      'lanConnectBtn',
      'lanDisconnectBtn',
      'lanHubView',
      'lanScanBtn',
      'lanHostLobbyBtn',
      'lanInviteJoinCard',
      'lanInviteTarget',
      'lanInviteMeta',
      'lanInviteJoinBtn',
      'lanInviteDismissBtn',
      'lanServerBrowserCard',
      'lanBrowserStatus',
      'lanServerTableBody',
      'lanLobbyView',
      'lobbyNameInput',
      'lobbyRoleBadge',
      'lobbyPlayerCount',
      'lobbyLocalHint',
      'lobbyCopyLinkBtn',
      'lobbyCopyAddrBtn',
      'lobbyLeaveBtn',
      'lobbySettingsPane',
      'lobbySettingsLockBadge',
      'lobbyPvpBadge',
      'lobbyBotControls',
      'lobbyTeamSizeWrap',
      'lobbyBotsPerTeamWrap',
      'lobbyBotSkillWrap',
      'lobbyMrWrap',
      'lobbyDmTargetWrap',
      'lobbyStartMoneyWrap',
      'lobbyFreezeWrap',
      'lobbyRoundTimeWrap',
      'lobbyBalanceBtn',
      'lobbyJoinCtBtn',
      'lobbyJoinTBtn',
      'lobbyJoinSpecBtn',
      'lobbyCtCount',
      'lobbyTCount',
      'lobbyCtRoster',
      'lobbyTRoster',
      'lobbySpecRoster',
      'lobbyChatLog',
      'lobbyChatInput',
      'lobbyChatSendBtn',
      'lobbyReadySummary',
      'lobbyNotice',
      'lobbyReadyBtn',
      'lobbyLaunchBtn',
      'lobbyCountdownOverlay',
      'lobbyCountdownTitle',
      'lobbyCountdownNum',
      'lobbyCountdownMeta',
      'pauseReturnLobbyBtn',
      'restartMatchBtn',
      'quitToMenuBtn',
      'matchReturnLobbyBtn',
      'endPlayAgainBtn',
      'endMenuBtn',
      'lanTokenInput',
      'lobbyDedicatedBar',
      'lobbyDedicatedBadge',
      'lobbyRotationPill',
      'lobbyDedicatedHint',
      'lobbyWanBlock',
      'lobbyWanUrl',
      'lobbyCopyWanBtn',
      'lobbyDropInBtn',
      'ingameChatWrap',
      'ingameChatMessages',
      'ingameChatKeyHint',
      'ingameChatInputRow',
      'ingameChatChannelBadge',
      'ingameChatInput',
      'voteBanner',
      'voteTitle',
      'voteMeta',
      'voteProgressFill',
      'voteYesBtn',
      'voteNoBtn',
      'voteNeeded',
      'voteYourChoice',
    ];
    for (const id of ids) {
      this.el[id] = document.getElementById(id);
    }

    this.crosshairCtx = this.el.crosshairCanvas?.getContext('2d') || null;
    this.radarCtx = this.el.radarCanvas?.getContext('2d') || null;
    this.resizeCrosshair();
    this._updateGameChatKeyHintVisibility();
  }

  resizeCrosshair() {
    if (!this.el.crosshairCanvas) {
      return;
    }
    this.el.crosshairCanvas.width = window.innerWidth;
    this.el.crosshairCanvas.height = window.innerHeight;
  }

  _setupMenuEvents() {
    // Menu tabs
    document.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        this.switchMenuTab(target);
        if (target === 'lan') {
          this.cb.onOpenLanTab?.();
        }
      });
    });

    // Mode cards
    document.querySelectorAll('.choice-card[data-mode]').forEach((card) => {
      card.addEventListener('click', () => {
        document
          .querySelectorAll('.choice-card[data-mode]')
          .forEach((c) => c.classList.remove('active'));
        card.classList.add('active');
        this.cb.onSelectMode(card.dataset.mode);
      });
    });

    // Map cards
    document.querySelectorAll('.choice-card[data-map]').forEach((card) => {
      card.addEventListener('click', () => {
        document
          .querySelectorAll('.choice-card[data-map]')
          .forEach((c) => c.classList.remove('active'));
        card.classList.add('active');
        this.cb.onSelectMap(card.dataset.map);
      });
    });

    // Side cards
    document.querySelectorAll('.choice-card[data-team]').forEach((card) => {
      card.addEventListener('click', () => {
        document
          .querySelectorAll('.choice-card[data-team]')
          .forEach((c) => c.classList.remove('active'));
        card.classList.add('active');
        this.cb.onSelectTeam(card.dataset.team);
      });
    });

    // Difficulty cards
    document.querySelectorAll('.choice-card[data-diff]').forEach((card) => {
      card.addEventListener('click', () => {
        document
          .querySelectorAll('.choice-card[data-diff]')
          .forEach((c) => c.classList.remove('active'));
        card.classList.add('active');
        this.cb.onSelectDifficulty(card.dataset.diff);
      });
    });

    // MR Format cards
    document.querySelectorAll('.choice-card[data-mr]').forEach((card) => {
      card.addEventListener('click', () => {
        document
          .querySelectorAll('.choice-card[data-mr]')
          .forEach((c) => c.classList.remove('active'));
        card.classList.add('active');
        this.cb.onSelectMR(Number(card.dataset.mr));
      });
    });

    // Primary Play / Pause / End buttons
    document.getElementById('startGameBtn')?.addEventListener('click', () => this.cb.onStartGame());
    document
      .getElementById('resumeGameBtn')
      ?.addEventListener('click', () => this.cb.onResumeGame());
    document
      .getElementById('restartMatchBtn')
      ?.addEventListener('click', () => this.cb.onStartGame());
    document
      .getElementById('quitToMenuBtn')
      ?.addEventListener('click', () => this.cb.onQuitToMenu());
    document
      .getElementById('endPlayAgainBtn')
      ?.addEventListener('click', () => this.cb.onStartGame());
    document.getElementById('endMenuBtn')?.addEventListener('click', () => this.cb.onQuitToMenu());

    // Buy menu buttons
    document.getElementById('buyAutobuyBtn')?.addEventListener('click', () => this.cb.onAutobuy());
    document.getElementById('buyRebuyBtn')?.addEventListener('click', () => this.cb.onRebuy());
    document
      .getElementById('buyCloseBtn')
      ?.addEventListener('click', () => this.setBuyMenuOpen(false, true));

    // LAN connect, host detection, server browser & shared lobby controls
    document.getElementById('lanConnectBtn')?.addEventListener('click', () => {
      const url = this.getLanUrlInput() || 'ws://localhost:8085';
      const name = this.getLanNameInput();
      const token = this.getLanTokenInput();
      if (token) {
        this.cb.onLanConnect?.(url, name, token);
      } else {
        this.cb.onLanConnect?.(url, name);
      }
    });
    document.getElementById('lanDisconnectBtn')?.addEventListener('click', () => {
      this.cb.onLanDisconnect?.();
    });

    // Unified Callsign inputs (Main Menu header, LAN Hub, Active Lobby, Pause Menu)
    const bindLiveCallsignInput = (inputEl) => {
      if (!inputEl) {
        return;
      }
      inputEl.addEventListener('input', () => {
        delete inputEl.dataset.lastEnterCommitted;
        this.setCallsign(inputEl.value, { skipElement: inputEl });
      });
      inputEl.addEventListener('change', () => {
        if (inputEl.dataset.lastEnterCommitted === inputEl.value) {
          delete inputEl.dataset.lastEnterCommitted;
          return;
        }
        delete inputEl.dataset.lastEnterCommitted;
        this._commitCallsign(inputEl.value);
      });
      inputEl.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          const committed = this._commitCallsign(inputEl.value);
          inputEl.dataset.lastEnterCommitted = committed;
          inputEl.blur();
        }
      });
      inputEl.addEventListener('keyup', (e) => e.stopPropagation());
      inputEl.addEventListener('keypress', (e) => e.stopPropagation());
    };
    bindLiveCallsignInput(this.el.menuCallsignInput);
    bindLiveCallsignInput(this.el.lanNameInput);
    bindLiveCallsignInput(this.el.lobbyPlayerNameInput);

    if (this.el.pauseNameInput) {
      this.el.pauseNameInput.addEventListener('input', () => {
        delete this.el.pauseNameInput.dataset.lastEnterCommitted;
        delete this.el.pauseNameInput.dataset.lastChangeCommitted;
        this.setCallsign(this.el.pauseNameInput.value, { skipElement: this.el.pauseNameInput });
      });
      this.el.pauseNameInput.addEventListener('change', () => {
        if (this.el.pauseNameInput.dataset.lastEnterCommitted === this.el.pauseNameInput.value) {
          delete this.el.pauseNameInput.dataset.lastEnterCommitted;
          return;
        }
        delete this.el.pauseNameInput.dataset.lastEnterCommitted;
        const committed = this._commitCallsign(this.el.pauseNameInput.value);
        this.el.pauseNameInput.dataset.lastChangeCommitted = committed;
      });
      this.el.pauseNameInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          const committed = this._commitCallsign(this.el.pauseNameInput.value, {
            flashPauseBtn: true,
          });
          this.el.pauseNameInput.dataset.lastEnterCommitted = committed;
          delete this.el.pauseNameInput.dataset.lastChangeCommitted;
          this.el.pauseNameInput.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          this.el.pauseNameInput.blur();
        }
      });
      this.el.pauseNameInput.addEventListener('keyup', (e) => e.stopPropagation());
      this.el.pauseNameInput.addEventListener('keypress', (e) => e.stopPropagation());
    }
    this.el.pauseSaveNameBtn?.addEventListener('click', () => {
      const raw = this.el.pauseNameInput?.value ?? this.getCallsign();
      const clean = this._sanitizeCallsign(raw, 'Player');
      if (this.el.pauseNameInput?.dataset.lastChangeCommitted === clean) {
        delete this.el.pauseNameInput.dataset.lastChangeCommitted;
        this.setCallsign(clean);
        this.flashLanButton('pauseSaveNameBtn', 'Updated!', 1500);
        return;
      }
      const committed = this._commitCallsign(clean, { flashPauseBtn: true });
      if (this.el.pauseNameInput) {
        this.el.pauseNameInput.dataset.lastEnterCommitted = committed;
      }
    });
    this.el.lanScanBtn?.addEventListener('click', () => {
      this.cb.onLanScan?.();
    });
    this.el.lanHostLobbyBtn?.addEventListener('click', () => {
      this.cb.onLanHostLobby?.(this.getLanNameInput());
    });
    this.el.lanInviteJoinBtn?.addEventListener('click', () => {
      const wsUrl = this._pendingInviteWsUrl || this.getLanUrlInput();
      const name = this.getLanNameInput();
      const token = this.getLanTokenInput();
      if (!wsUrl) {
        return;
      }
      if (this.cb.onLanJoinServer) {
        if (token) {
          this.cb.onLanJoinServer(wsUrl, name, { token });
        } else {
          this.cb.onLanJoinServer(wsUrl, name);
        }
      } else if (token) {
        this.cb.onLanConnect?.(wsUrl, name, token);
      } else {
        this.cb.onLanConnect?.(wsUrl, name);
      }
    });
    this.el.lanInviteDismissBtn?.addEventListener('click', () => {
      this.hideLanInvitePrompt();
    });
    this.el.lanDetectBtn?.addEventListener('click', () => {
      this.cb.onLanDetect?.();
    });
    this.el.lanIpSelect?.addEventListener('change', () => {
      const nextIp = this.el.lanIpSelect.value;
      if (nextIp) {
        this.selectedLanIp = nextIp;
        this._syncLanReadouts();
        this.cb.onLanSelectIp?.(nextIp, this.detectedLanInfo);
      }
    });
    this.el.lanCopyAddressBtn?.addEventListener('click', () => {
      this.cb.onLanCopyAddress?.(this.getDisplayedLanHostPort());
    });
    this.el.lanCopyLinkBtn?.addEventListener('click', () => {
      this.cb.onLanCopyLink?.(this.getDisplayedLanShareUrl());
    });

    // Active Shared Lobby events
    this.el.lobbyNameInput?.addEventListener('change', () => {
      if (!this._isLobbyHost) {
        return;
      }
      const nextName = this.el.lobbyNameInput.value.trim().slice(0, 32);
      if (nextName) {
        this.cb.onLanUpdateSettings?.({ lobbyName: nextName });
      }
    });
    this.el.lobbyNameInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.el.lobbyNameInput.blur();
      }
    });
    this.el.lobbyCopyLinkBtn?.addEventListener('click', () => {
      const url = this._lobbyInviteUrl || this.getDisplayedLanShareUrl();
      if (!url) {
        return;
      }
      if (this.cb.onLanCopyLink) {
        this.cb.onLanCopyLink(url);
      } else if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(url).catch(() => {});
      }
      this.flashLanButton('lobbyCopyLinkBtn', 'Copied!', 2000);
    });
    this.el.lobbyCopyAddrBtn?.addEventListener('click', () => {
      const addr = this._lobbyHostPort || this.getDisplayedLanHostPort();
      if (!addr) {
        return;
      }
      if (this.cb.onLanCopyAddress) {
        this.cb.onLanCopyAddress(addr);
      } else if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(addr).catch(() => {});
      }
      this.flashLanButton('lobbyCopyAddrBtn', 'Copied!', 2000);
    });
    this.el.lobbyLeaveBtn?.addEventListener('click', () => {
      this.cb.onLanLeaveLobby?.();
    });
    this.el.lobbyCopyWanBtn?.addEventListener('click', () => {
      if (!this._lobbyWanUrl) {
        return;
      }
      if (this.cb.onLanCopyWanLink) {
        this.cb.onLanCopyWanLink(this._lobbyWanUrl, this.el.lobbyCopyWanBtn);
      } else if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(this._lobbyWanUrl).catch(() => {});
      }
      this.flashLanButton('lobbyCopyWanBtn', 'Copied!', 2000);
    });
    this.el.lobbyDropInBtn?.addEventListener('click', () => {
      this.cb.onLanDropIn?.();
    });

    // In-game typed chat input handlers (prevent game keybinds from firing while typing)
    if (this.el.ingameChatInputRow) {
      this.el.ingameChatInputRow.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        if (
          this.isGameChatOpen &&
          this.el.ingameChatInput &&
          e.target !== this.el.ingameChatInput
        ) {
          e.preventDefault();
          try {
            this.el.ingameChatInput.focus();
          } catch {
            // Ignore focus errors in headless environments
          }
        }
      });
    }
    if (this.el.ingameChatInput) {
      this.el.ingameChatInput.addEventListener('input', () => {
        const val = this.el.ingameChatInput.value;
        this._updateGameChatBadge(val.startsWith('/') ? 'cmd' : this._gameChatChannel);
      });
      this.el.ingameChatInput.addEventListener('keyup', (e) => {
        e.stopPropagation();
      });
      this.el.ingameChatInput.addEventListener('keypress', (e) => {
        e.stopPropagation();
      });
      this.el.ingameChatInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          const text = this.el.ingameChatInput.value.trim().slice(0, 160);
          const effectiveChannel = text.startsWith('/') ? 'cmd' : this._gameChatChannel;
          if (text) {
            this.cb.onGameChatSubmit?.(text, effectiveChannel);
          }
          this.closeGameChat();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          this.closeGameChat();
        }
      });
    }

    const bindLobbySettingButtons = (attr, key, transform = (v) => v) => {
      this.el.lobbySettingsPane?.querySelectorAll(`[data-${attr}]`).forEach((btn) => {
        btn.addEventListener('click', () => {
          if (!this._isLobbyHost) {
            return;
          }
          const raw = btn.getAttribute(`data-${attr}`);
          this.cb.onLanUpdateSettings?.({ [key]: transform(raw) });
        });
      });
    };
    bindLobbySettingButtons('lobby-mode', 'mode');
    bindLobbySettingButtons('lobby-map', 'mapId');
    bindLobbySettingButtons('lobby-botmode', 'botMode');
    bindLobbySettingButtons('lobby-teamsize', 'teamSize', (v) => Number(v));
    bindLobbySettingButtons('lobby-botsperteam', 'botsPerTeam', (v) => Number(v));
    bindLobbySettingButtons('lobby-difficulty', 'difficulty');
    bindLobbySettingButtons('lobby-mr', 'mrFormat', (v) => Number(v));
    bindLobbySettingButtons('lobby-dmtarget', 'dmTargetKills', (v) => Number(v));
    bindLobbySettingButtons('lobby-startmoney', 'startMoney', (v) => Number(v));
    bindLobbySettingButtons('lobby-freeze', 'freezeDuration', (v) => Number(v));
    bindLobbySettingButtons('lobby-roundtime', 'roundTime', (v) => Number(v));
    bindLobbySettingButtons('lobby-ff', 'friendlyFire', (v) => v === 'true');
    bindLobbySettingButtons('lobby-midjoin', 'allowMidMatchJoin', (v) => v === 'true');

    this.el.lobbyJoinCtBtn?.addEventListener('click', () => {
      this.cb.onLanSelectTeam?.(TEAM.CT);
    });
    this.el.lobbyJoinTBtn?.addEventListener('click', () => {
      this.cb.onLanSelectTeam?.(TEAM.T);
    });
    this.el.lobbyJoinSpecBtn?.addEventListener('click', () => {
      this.cb.onLanSelectTeam?.('SPEC');
    });
    this.el.lobbyBalanceBtn?.addEventListener('click', () => {
      if (this._isLobbyHost) {
        this.cb.onLanBalanceTeams?.();
      }
    });

    const sendLobbyChat = () => {
      const input = this.el.lobbyChatInput;
      if (!input) {
        return;
      }
      const text = input.value.trim().slice(0, 160);
      if (!text) {
        return;
      }
      input.value = '';
      this.cb.onLanLobbyChat?.(text);
    };
    this.el.lobbyChatSendBtn?.addEventListener('click', sendLobbyChat);
    this.el.lobbyChatInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        sendLobbyChat();
      }
    });

    this.el.lobbyReadyBtn?.addEventListener('click', () => {
      if (this._isLobbyHost) {
        return;
      }
      const players = Array.isArray(this._currentLobbyState?.players)
        ? this._currentLobbyState.players
        : [];
      const localPlayer = players.find((p) => p.id === this._localLobbyId);
      this.cb.onLanToggleReady?.(!(localPlayer && localPlayer.ready));
    });
    this.el.lobbyLaunchBtn?.addEventListener('click', () => {
      if (this._isLobbyHost) {
        this.cb.onLanLaunchMatch?.();
      }
    });
    this.el.pauseReturnLobbyBtn?.addEventListener('click', () => {
      this.cb.onLanReturnToLobby?.();
    });
    this.el.matchReturnLobbyBtn?.addEventListener('click', () => {
      this.cb.onLanReturnToLobby?.();
    });

    // Settings inputs
    const bindSetting = (id, key, transform = (v) => v) => {
      const el = document.getElementById(id);
      if (!el) {
        return;
      }
      el.addEventListener('input', () => this.cb.onSettingChange(key, transform(el.value)));
      el.addEventListener('change', () => this.cb.onSettingChange(key, transform(el.value)));
    };
    bindSetting('setSensitivity', 'sensitivity', (v) => Number(v) / 22000);
    bindSetting('setVolume', 'volume', (v) => Number(v) / 100);
    bindSetting('setFov', 'fov', (v) => Number(v));
    bindSetting('setCrosshairStyle', 'crosshairStyle');
    bindSetting('setCrosshairColor', 'crosshairColor');
    bindSetting('setCrosshairSize', 'crosshairSize', (v) => Number(v));
    bindSetting('setCrosshairGap', 'crosshairGap', (v) => Number(v));
    bindSetting('setCrosshairThickness', 'crosshairThickness', (v) => Number(v));
    bindSetting('setCrosshairOpacity', 'crosshairOpacity', (v) => Number(v) / 100);
    bindSetting('setCrosshairDot', 'crosshairDot', (v) => v === 'on');
    bindSetting('setCrosshairOutline', 'crosshairOutline', (v) => v === 'on');
    bindSetting('setLeftHanded', 'leftHanded', (v) => v === 'left');
    bindSetting('setVoiceAnnouncer', 'voiceAnnouncer', (v) => v === 'on');
    bindSetting('setShowFps', 'showFps', (v) => v === 'on');
    bindSetting('setGraphicsQuality', 'graphicsQuality');
    bindSetting('setShadows', 'shadows', (v) => v === 'on');

    this.el.armoryWeaponSelect?.addEventListener('change', () => {
      const nextWeapon = this.el.armoryWeaponSelect.value;
      if (nextWeapon && this._armoryPreview) {
        this._armoryPreview.setWeapon(nextWeapon);
      }
    });

    // Populate Radio Menu choices
    if (this.el.radioMenu) {
      const list = document.createElement('div');
      for (const cmd of RADIO_COMMANDS) {
        const row = document.createElement('div');
        row.className = 'radio-item';
        const keyB = document.createElement('b');
        keyB.textContent = `[${cmd.key}]`;
        row.appendChild(keyB);
        row.appendChild(document.createTextNode(cmd.label));
        list.appendChild(row);
      }
      this.el.radioMenu.appendChild(list);
    }
  }

  syncSettingsUI(settings) {
    this._lastSettings = settings ? { ...settings } : null;
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) {
        el.value = String(val);
      }
    };
    setVal('setSensitivity', Math.round(settings.sensitivity * 22000));
    setVal('setVolume', Math.round(settings.volume * 100));
    setVal('setFov', settings.fov);
    setVal('setCrosshairStyle', settings.crosshairStyle);
    setVal('setCrosshairColor', settings.crosshairColor);
    setVal('setCrosshairSize', settings.crosshairSize);
    setVal('setCrosshairGap', settings.crosshairGap ?? 4);
    setVal('setCrosshairThickness', settings.crosshairThickness ?? 2);
    setVal('setCrosshairOpacity', Math.round((settings.crosshairOpacity ?? 1) * 100));
    setVal('setCrosshairDot', settings.crosshairDot ? 'on' : 'off');
    setVal('setCrosshairOutline', settings.crosshairOutline === false ? 'off' : 'on');
    setVal('setLeftHanded', settings.leftHanded ? 'left' : 'right');
    setVal('setVoiceAnnouncer', settings.voiceAnnouncer ? 'on' : 'off');
    setVal('setShowFps', settings.showFps ? 'on' : 'off');
    setVal('setGraphicsQuality', settings.graphicsQuality || 'ultra');
    setVal('setShadows', settings.shadows ? 'on' : 'off');
    this.renderCrosshairPreview(settings);
  }

  renderCrosshairPreview(settings = this._lastSettings) {
    const canvas = this.el.crosshairPreviewCanvas;
    if (!canvas || !settings) {
      return;
    }
    const ctx = canvas.getContext?.('2d');
    if (!ctx) {
      return;
    }
    renderCrosshair(ctx, canvas.width || 132, canvas.height || 78, settings, {
      drawPreviewBg: true,
    });
  }

  _ensureArmoryPreview() {
    if (!this._armoryPreview && this.el.armoryPreviewCanvas) {
      this._armoryPreview = new ArmoryPreview3D(this.el.armoryPreviewCanvas, {
        softwareWebGL: this._softwareWebGL,
      });
      const initialWeapon = this.el.armoryWeaponSelect?.value || 'ak47';
      this._armoryPreview.setWeapon(initialWeapon);
    }
    return this._armoryPreview;
  }

  renderArmory(career, activeSkinId) {
    if (this.el.careerXpBadge) {
      const matches = career?.matches ?? 0;
      const kills = career?.kills ?? 0;
      const headshots = career?.headshots ?? 0;
      this.el.careerXpBadge.textContent = `Matches: ${matches} | Kills: ${kills} | HS: ${headshots}`;
    }
    if (!this.el.skinGrid) {
      return;
    }
    this.el.skinGrid.textContent = '';
    for (const skin of WEAPON_SKINS) {
      const unlocked = true;
      const isEquipped = activeSkinId === skin.id;
      const card = document.createElement('div');
      card.className = `skin-card${isEquipped ? ' active' : ''}`;
      card.dataset.skinId = skin.id;

      const swatch = document.createElement('div');
      swatch.className = 'skin-swatch';
      swatch.style.background = `linear-gradient(120deg, ${skin.primaryColor} 0%, ${skin.primaryColor} 48%, ${skin.accentColor} 50%, ${skin.accentColor} 78%, ${skin.woodColor} 80%)`;

      const title = document.createElement('div');
      title.className = 'choice-title';
      title.textContent = skin.name;

      const sub = document.createElement('div');
      sub.className = 'choice-desc';
      sub.textContent = unlocked && isEquipped ? 'EQUIPPED' : 'Click to Equip';

      card.append(swatch, title, sub);
      card.addEventListener('click', () => this.cb.onSelectSkin?.(skin.id));
      this.el.skinGrid.appendChild(card);
    }
    if (this._armoryPreview && activeSkinId) {
      this._armoryPreview.setSkin(activeSkinId);
    }
  }

  switchMenuTab(tabName) {
    if (!tabName) {
      return;
    }
    this._activeMenuTab = tabName;
    document.querySelectorAll('.tab-btn[data-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tabName);
    });
    document.querySelectorAll('.menu-tab-pane').forEach((pane) => {
      pane.classList.toggle('hidden', pane.id !== `tab-${tabName}`);
    });
    if (tabName === 'armory') {
      const preview = this._ensureArmoryPreview();
      if (preview) {
        const activeCard = this.el.skinGrid?.querySelector?.('.skin-card.active');
        if (activeCard?.dataset?.skinId) {
          preview.setSkin(activeCard.dataset.skinId);
        }
        preview.start();
      }
    } else {
      this._armoryPreview?.stop?.();
    }
    if (tabName === 'settings') {
      this.renderCrosshairPreview();
    }
  }

  _sanitizeCallsign(rawName, fallback = 'Player') {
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

  getCallsign() {
    return this._sanitizeCallsign(
      this._callsign ||
        this.el.menuCallsignInput?.value ||
        this.el.lanNameInput?.value ||
        this.el.lobbyPlayerNameInput?.value ||
        this.el.pauseNameInput?.value ||
        'Player'
    );
  }

  setCallsign(name, { skipElement = null } = {}) {
    if (typeof name !== 'string') {
      return;
    }
    const rawVal = name.slice(0, 16);
    const cleaned = this._sanitizeCallsign(rawVal, '');
    if (cleaned) {
      this._callsign = cleaned;
    } else if (!skipElement) {
      this._callsign = 'Player';
    }
    const displayVal = skipElement ? rawVal : this._callsign;
    const inputs = [
      this.el.menuCallsignInput,
      this.el.lanNameInput,
      this.el.lobbyPlayerNameInput,
      this.el.pauseNameInput,
    ];
    for (const inp of inputs) {
      if (inp && inp !== skipElement && inp.value !== displayVal) {
        inp.value = displayVal;
      }
    }
  }

  _commitCallsign(rawName, { flashPauseBtn = false } = {}) {
    const clean = this._sanitizeCallsign(rawName, 'Player');
    this.setCallsign(clean);
    if (typeof this.cb.onChangeCallsign === 'function') {
      this.cb.onChangeCallsign(clean);
    } else {
      this.cb.onLanProfileChange?.(clean);
    }
    if (flashPauseBtn && this.el.pauseSaveNameBtn) {
      this.flashLanButton('pauseSaveNameBtn', 'Updated!', 1500);
    }
    return clean;
  }

  getLanNameInput() {
    return (
      this.el.lanNameInput?.value?.trim() ||
      this.el.menuCallsignInput?.value?.trim() ||
      this._callsign ||
      'Player'
    );
  }

  setLanNameInput(name) {
    if (typeof name === 'string') {
      this.setCallsign(name);
    }
  }

  getLanUrlInput() {
    return this.el.lanUrlInput?.value?.trim() || '';
  }

  setLanUrlInput(url) {
    if (this.el.lanUrlInput && typeof url === 'string') {
      this.el.lanUrlInput.value = url;
    }
  }

  getLanTokenInput() {
    return this.el.lanTokenInput?.value?.trim() || '';
  }

  setLanTokenInput(token) {
    if (this.el.lanTokenInput && typeof token === 'string') {
      this.el.lanTokenInput.value = token;
    }
  }

  getDisplayedLanHostPort() {
    return this.el.lanDetectedHostPort?.textContent?.trim() || '';
  }

  getDisplayedLanShareUrl() {
    return this.el.lanShareUrl?.textContent?.trim() || '';
  }

  setLanDetecting() {
    if (this.el.lanDetectBadge) {
      this.el.lanDetectBadge.textContent = 'DETECTING SERVER...';
      this.el.lanDetectBadge.classList.remove('is-detected', 'is-missing');
      this.el.lanDetectBadge.classList.add('is-checking');
    }
    if (this.el.lanDetectBtn) {
      this.el.lanDetectBtn.disabled = true;
    }
  }

  renderLanServerInfo(serverInfo, shareUrlBuilder = null) {
    this.detectedLanInfo = serverInfo || null;
    if (typeof shareUrlBuilder === 'function') {
      this._shareUrlBuilder = shareUrlBuilder;
    }
    if (this.el.lanDetectBtn) {
      this.el.lanDetectBtn.disabled = false;
    }

    if (!serverInfo) {
      this.selectedLanIp = null;
      if (this.el.lanDetectBadge) {
        this.el.lanDetectBadge.textContent = 'NO LOCAL SERVER RUNNING';
        this.el.lanDetectBadge.classList.remove('is-detected', 'is-checking');
        this.el.lanDetectBadge.classList.add('is-missing');
      }
      this.el.lanDetectedPanel?.classList.add('hidden');
      this.el.lanNotDetectedHint?.classList.remove('hidden');
      if (this.el.lanDetectedHostPort) {
        this.el.lanDetectedHostPort.textContent = '';
      }
      if (this.el.lanShareUrl) {
        this.el.lanShareUrl.textContent = '';
      }
      this.el.lanIpSelectWrap?.classList.add('hidden');
      if (this.el.lanIpSelect) {
        this.el.lanIpSelect.textContent = '';
        this.el.lanIpSelect.classList.add('hidden');
      }
      return;
    }

    const count = Math.max(0, Number(serverInfo.players) || 0);
    const playerLabel = count === 1 ? '1 PLAYER' : `${count} PLAYERS`;
    if (this.el.lanDetectBadge) {
      this.el.lanDetectBadge.textContent = `SERVER DETECTED • ${playerLabel}`;
      this.el.lanDetectBadge.classList.remove('is-missing', 'is-checking');
      this.el.lanDetectBadge.classList.add('is-detected');
    }
    this.el.lanDetectedPanel?.classList.remove('hidden');
    this.el.lanNotDetectedHint?.classList.add('hidden');

    const ips =
      Array.isArray(serverInfo.ips) && serverInfo.ips.length > 0
        ? serverInfo.ips
        : [serverInfo.primaryIp || '127.0.0.1'];
    const activeIp =
      this.selectedLanIp && ips.includes(this.selectedLanIp)
        ? this.selectedLanIp
        : serverInfo.primaryIp || ips[0];
    this.selectedLanIp = activeIp;

    if (this.el.lanIpSelect) {
      this.el.lanIpSelect.textContent = '';
      if (ips.length > 1) {
        for (const ip of ips) {
          const opt = document.createElement('option');
          opt.value = ip;
          opt.textContent = ip;
          this.el.lanIpSelect.appendChild(opt);
        }
        this.el.lanIpSelect.value = activeIp;
        this.el.lanIpSelect.classList.remove('hidden');
        this.el.lanIpSelectWrap?.classList.remove('hidden');
      } else {
        this.el.lanIpSelect.classList.add('hidden');
        this.el.lanIpSelectWrap?.classList.add('hidden');
      }
    }

    this._syncLanReadouts();
  }

  _syncLanReadouts() {
    if (!this.detectedLanInfo) {
      return;
    }
    const ip = this.selectedLanIp || this.detectedLanInfo.primaryIp || '127.0.0.1';
    const hostPort = `${ip}:${this.detectedLanInfo.port}`;
    const shareUrl = this._shareUrlBuilder ? this._shareUrlBuilder(this.detectedLanInfo, ip) : '';
    if (this.el.lanDetectedHostPort) {
      this.el.lanDetectedHostPort.textContent = hostPort;
    }
    if (this.el.lanShareUrl) {
      this.el.lanShareUrl.textContent = shareUrl;
    }
    if (this._currentLobbyState) {
      this._lobbyHostPort = hostPort;
      this._lobbyInviteUrl = shareUrl;
      if (this.el.lobbyCopyLinkBtn) {
        this.el.lobbyCopyLinkBtn.disabled = !shareUrl;
      }
      if (this.el.lobbyCopyAddrBtn) {
        this.el.lobbyCopyAddrBtn.disabled = !hostPort;
      }
    }
  }

  flashLanButton(buttonKey, label = 'Copied!', durationMs = 2000) {
    const btn = this.el[buttonKey];
    if (!btn) {
      return;
    }
    if (!btn.dataset.defaultLabel) {
      btn.dataset.defaultLabel = btn.textContent.trim();
    }
    const existingTimer = this._copyFlashTimers.get(buttonKey);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }
    btn.textContent = label;
    btn.classList.add('is-copied');
    const timer = setTimeout(() => {
      btn.textContent = btn.dataset.defaultLabel || '';
      btn.classList.remove('is-copied');
      this._copyFlashTimers.delete(buttonKey);
    }, durationMs);
    this._copyFlashTimers.set(buttonKey, timer);
  }

  _flashButtonElement(btn, label = 'Copied!', durationMs = 2000) {
    if (!btn) {
      return;
    }
    if (!btn.dataset.defaultLabel) {
      btn.dataset.defaultLabel = btn.textContent.trim();
    }
    const existingTimer = this._elementFlashTimers.get(btn);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }
    btn.textContent = label;
    btn.classList.add('is-copied');
    const timer = setTimeout(() => {
      btn.textContent = btn.dataset.defaultLabel || '';
      btn.classList.remove('is-copied');
      this._elementFlashTimers.delete(btn);
    }, durationMs);
    this._elementFlashTimers.set(btn, timer);
  }

  setLanStatus(text, statusOrConnected) {
    if (this.el.lanStatus) {
      this.el.lanStatus.textContent = text;
      if (statusOrConnected === true || statusOrConnected === 'connected') {
        this.el.lanStatus.style.color = '#4ade80';
      } else if (statusOrConnected === 'info') {
        this.el.lanStatus.style.color = '#5cb3ff';
      } else {
        this.el.lanStatus.style.color = '#f59e0b';
      }
    }
  }

  showLanInvitePrompt({ wsUrl, serverInfo = null, token = null } = {}) {
    this._pendingInviteWsUrl = typeof wsUrl === 'string' ? wsUrl : '';
    if (typeof token === 'string' && token) {
      this.setLanTokenInput(token);
    }
    if (!this.el.lanInviteJoinCard) {
      return;
    }
    this.el.lanInviteJoinCard.classList.remove('hidden');
    if (this.el.lanInviteTarget) {
      this.el.lanInviteTarget.textContent = serverInfo?.hostPort || this._pendingInviteWsUrl;
    }
    if (this.el.lanInviteMeta) {
      if (serverInfo) {
        const lobbyLabel =
          serverInfo.lobbyName || serverInfo.lobby?.settings?.lobbyName || 'LAN Lobby';
        const playerNum =
          typeof serverInfo.playerCount === 'number'
            ? serverInfo.playerCount
            : typeof serverInfo.players === 'number'
              ? serverInfo.players
              : Array.isArray(serverInfo.lobby?.players)
                ? serverInfo.lobby.players.length
                : null;
        this.el.lanInviteMeta.textContent =
          playerNum !== null ? `${lobbyLabel} • ${playerNum} online` : lobbyLabel;
        this.el.lanInviteMeta.classList.remove('hidden');
      } else {
        this.el.lanInviteMeta.textContent = '';
        this.el.lanInviteMeta.classList.add('hidden');
      }
    }
    try {
      this.el.lanNameInput?.focus();
    } catch {
      // Ignore focus failures in headless DOM environments
    }
  }

  hideLanInvitePrompt() {
    this._pendingInviteWsUrl = '';
    this.el.lanInviteJoinCard?.classList.add('hidden');
  }

  renderLanServerBrowser(servers, { scanning = false, error = null, scannedOnce = false } = {}) {
    const list = Array.isArray(servers) ? servers : [];

    if (this.el.lanScanBtn) {
      this.el.lanScanBtn.disabled = Boolean(scanning);
      this.el.lanScanBtn.textContent = scanning ? 'Scanning...' : 'Search LAN';
    }

    if (this.el.lanBrowserStatus) {
      this.el.lanBrowserStatus.classList.remove('is-scanning', 'is-found', 'is-error', 'is-idle');
      if (scanning) {
        this.el.lanBrowserStatus.textContent = 'Scanning Wi-Fi...';
        this.el.lanBrowserStatus.classList.add('is-scanning');
      } else if (error && list.length === 0) {
        this.el.lanBrowserStatus.textContent = 'Scan Unavailable';
        this.el.lanBrowserStatus.classList.add('is-error');
      } else if (list.length > 0) {
        this.el.lanBrowserStatus.textContent =
          list.length === 1 ? '1 Server Found' : `${list.length} Servers Found`;
        this.el.lanBrowserStatus.classList.add('is-found');
      } else if (scannedOnce) {
        this.el.lanBrowserStatus.textContent = '0 Servers Found';
        this.el.lanBrowserStatus.classList.add('is-idle');
      } else {
        this.el.lanBrowserStatus.textContent = 'Ready to Scan';
        this.el.lanBrowserStatus.classList.add('is-idle');
      }
    }

    const tbody = this.el.lanServerTableBody;
    if (!tbody) {
      return;
    }
    tbody.textContent = '';

    if (scanning && list.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.className = 'lan-browser-empty';
      const spinner = document.createElement('span');
      spinner.className = 'lan-spinner';
      td.append(spinner, document.createTextNode('Scanning Wi-Fi...'));
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    if (list.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.className = `lan-browser-empty${error ? ' is-error' : ''}`;
      td.textContent = error
        ? String(error)
        : 'No LAN servers found — run npm run host on any machine or click Host LAN Lobby';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (const srv of list) {
      const tr = document.createElement('tr');
      tr.className = 'lan-server-row';

      // 1. Lobby / Host
      const lobbyTd = document.createElement('td');
      const nameRow = document.createElement('div');
      nameRow.className = 'lan-server-name';
      const nameText = document.createElement('span');
      nameText.textContent =
        srv.lobbyName || (srv.isDedicated ? '24/7 Tactical Dedicated' : 'Tactical LAN Lobby');
      nameRow.appendChild(nameText);

      if (srv.isDedicated) {
        const dedTag = document.createElement('span');
        dedTag.className = 'lan-dedicated-tag';
        dedTag.textContent = '24/7 DEDICATED';
        nameRow.appendChild(dedTag);
      }

      if (srv.phase === 'playing') {
        const tag = document.createElement('span');
        tag.className = 'lan-phase-tag';
        tag.textContent = 'IN MATCH';
        nameRow.appendChild(tag);
      } else if (srv.phase === 'countdown') {
        const tag = document.createElement('span');
        tag.className = 'lan-phase-tag';
        tag.textContent = 'LAUNCHING';
        nameRow.appendChild(tag);
      }

      const subRow = document.createElement('div');
      subRow.className = 'lan-server-sub';
      const addrLabel =
        srv.hostPort || (srv.ip && srv.port ? `${srv.ip}:${srv.port}` : srv.wsUrl || '');
      if (srv.isDedicated) {
        const rotationNames =
          Array.isArray(srv.mapRotation) && srv.mapRotation.length > 0
            ? srv.mapRotation.map((id) => MAP_LABELS[id] || id).join(' → ')
            : 'Sandstorm → Sunstone → Kasbah';
        const parts = [`Rotation: ${rotationNames}`, addrLabel].filter(Boolean);
        subRow.textContent = parts.join(' • ');
      } else {
        const hostLabel = srv.hostName ? `Host: ${srv.hostName}` : 'LAN Host';
        subRow.textContent = addrLabel ? `${hostLabel} • ${addrLabel}` : hostLabel;
      }
      lobbyTd.append(nameRow, subRow);

      // 2. Map
      const mapTd = document.createElement('td');
      mapTd.textContent = MAP_LABELS[srv.mapId] || srv.mapId || 'Sandstorm';

      // 3. Mode
      const modeTd = document.createElement('td');
      modeTd.textContent = MODE_LABELS[srv.mode] || srv.mode || '5v5 Bomb Defusal';

      // 4. Rules Badge
      const rulesTd = document.createElement('td');
      const badge = document.createElement('span');
      const botMode = srv.botMode || (srv.isDedicated ? 'fill_teams' : 'pvp_only');
      if (srv.isDedicated && botMode === 'fill_teams') {
        const size = Math.max(1, Math.min(5, Number(srv.teamSize) || 5));
        badge.className = 'lan-rule-badge is-dedicated';
        badge.textContent = `${size}v${size} Auto-Backfill`;
      } else if (botMode === 'fill_teams') {
        const size = Math.max(1, Math.min(5, Number(srv.teamSize) || 5));
        badge.className = 'lan-rule-badge is-fill';
        badge.textContent = `Fill ${size}v${size} Bots`;
      } else if (botMode === 'custom_bots') {
        const bots = Math.max(0, Math.min(5, Number(srv.botsPerTeam) || 0));
        badge.className = `lan-rule-badge ${bots === 0 ? 'is-pvp' : 'is-custom'}`;
        badge.textContent = bots === 0 ? 'Strict PvP' : `${bots}v${bots} Bots`;
      } else {
        badge.className = 'lan-rule-badge is-pvp';
        badge.textContent = 'Strict PvP';
      }
      rulesTd.appendChild(badge);

      // 5. Players
      const playerCount = Math.max(
        0,
        Number(typeof srv.playerCount === 'number' ? srv.playerCount : srv.players) || 0
      );
      const maxPlayers = Math.max(1, Number(srv.maxPlayers) || 10);
      const playersTd = document.createElement('td');
      playersTd.className = 'lan-players-cell';
      playersTd.textContent = `${playerCount} / ${maxPlayers}`;

      // 6. Ping
      const pingTd = document.createElement('td');
      pingTd.className = 'lan-ping-cell';
      if (typeof srv.pingMs === 'number' && Number.isFinite(srv.pingMs)) {
        const ms = Math.max(1, Math.round(srv.pingMs));
        pingTd.textContent = `${ms} ms`;
        pingTd.classList.add(ms <= 35 ? 'good' : ms <= 90 ? 'med' : 'high');
      } else {
        pingTd.textContent = '--';
      }

      // 7. Actions (Optional Copy WAN + Join)
      const actionTd = document.createElement('td');
      actionTd.style.textAlign = 'right';
      const actionWrap = document.createElement('div');
      actionWrap.className = 'lan-row-actions';

      if (srv.wanInviteUrl) {
        const wanBtn = document.createElement('button');
        wanBtn.type = 'button';
        wanBtn.className = 'btn-secondary lan-wan-row-btn';
        wanBtn.textContent = 'Copy WAN';
        wanBtn.addEventListener('click', () => {
          if (this.cb.onLanCopyWanLink) {
            this.cb.onLanCopyWanLink(srv.wanInviteUrl, wanBtn);
          } else if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(srv.wanInviteUrl).catch(() => {});
          }
          this._flashButtonElement(wanBtn, 'Copied!', 2000);
        });
        actionWrap.appendChild(wanBtn);
      }

      const joinBtn = document.createElement('button');
      joinBtn.type = 'button';
      joinBtn.className = 'btn-primary lan-join-row-btn';
      const isFull = playerCount >= maxPlayers;
      joinBtn.disabled = isFull || !srv.wsUrl;
      joinBtn.textContent = isFull
        ? 'Full'
        : srv.isDedicated || srv.phase === 'playing'
          ? 'Join Live'
          : 'Join';
      joinBtn.addEventListener('click', () => {
        const name = this.getLanNameInput();
        if (this.cb.onLanJoinServer) {
          this.cb.onLanJoinServer(srv.wsUrl, name, srv);
        } else {
          this.cb.onLanConnect?.(srv.wsUrl, name);
        }
      });
      actionWrap.appendChild(joinBtn);
      actionTd.appendChild(actionWrap);

      tr.append(lobbyTd, mapTd, modeTd, rulesTd, playersTd, pingTd, actionTd);
      tbody.appendChild(tr);
    }
  }

  renderLanLobby(
    lobbyState,
    { localId = null, serverInfo = null, buildInviteUrl = null, hostnameLocal = null } = {}
  ) {
    if (!lobbyState) {
      this._currentLobbyState = null;
      this._isLobbyHost = false;
      this._localLobbyId = null;
      this._lobbyInviteUrl = '';
      this._lobbyHostPort = '';
      this._lobbyWanUrl = '';
      this.el.lanLobbyView?.classList.add('hidden');
      this.el.lanHubView?.classList.remove('hidden');
      this.el.lobbyDedicatedBar?.classList.add('hidden');
      this.el.lobbyWanBlock?.classList.add('hidden');
      this.hideLobbyCountdown();
      this.setLobbyNotice('');
      return;
    }

    this._currentLobbyState = lobbyState;
    this._localLobbyId = localId;
    const isDedicated = Boolean(lobbyState.isDedicated);
    const isHost = Boolean(
      !isDedicated && localId && lobbyState.hostId && localId === lobbyState.hostId
    );
    this._isLobbyHost = isHost;

    // Switch to Active Shared Lobby View
    this.el.lanHubView?.classList.add('hidden');
    this.el.lanLobbyView?.classList.remove('hidden');
    this.hideLanInvitePrompt();

    const players = Array.isArray(lobbyState.players) ? lobbyState.players : [];
    const localPlayer = players.find((p) => p.id === localId) || null;
    const s = lobbyState.settings || {};
    const settings = {
      lobbyName:
        typeof s.lobbyName === 'string' && s.lobbyName.trim() ? s.lobbyName : 'Tactical LAN Lobby',
      mode: s.mode || GAME_MODE.COMPETITIVE,
      mapId: s.mapId || 'de_dustline',
      botMode: s.botMode || 'pvp_only',
      teamSize: Math.max(1, Math.min(5, Number(s.teamSize) || 5)),
      botsPerTeam: Math.max(0, Math.min(5, Number(s.botsPerTeam ?? 2))),
      difficulty: s.difficulty || 'regular',
      mrFormat: s.mrFormat === 3 || s.mrFormat === 12 ? s.mrFormat : 6,
      dmTargetKills: s.dmTargetKills === 15 || s.dmTargetKills === 50 ? s.dmTargetKills : 25,
      startMoney: s.startMoney === 3500 || s.startMoney === 16000 ? s.startMoney : 800,
      freezeDuration: s.freezeDuration === 3 || s.freezeDuration === 10 ? s.freezeDuration : 6,
      roundTime: s.roundTime === 60 || s.roundTime === 90 ? s.roundTime : 115,
      friendlyFire: Boolean(s.friendlyFire),
      allowMidMatchJoin: s.allowMidMatchJoin !== false,
    };

    // Header: Lobby Name, Role Badge, Player Count & Share Actions
    if (this.el.lobbyNameInput) {
      this.el.lobbyNameInput.disabled = !isHost;
      this.el.lobbyNameInput.readOnly = !isHost;
      if (document.activeElement !== this.el.lobbyNameInput) {
        this.el.lobbyNameInput.value = settings.lobbyName;
      }
    }
    if (this.el.lobbyRoleBadge) {
      this.el.lobbyRoleBadge.textContent = isDedicated ? 'DEDICATED' : isHost ? 'HOST' : 'GUEST';
      this.el.lobbyRoleBadge.classList.toggle('is-dedicated', isDedicated);
      this.el.lobbyRoleBadge.classList.toggle('is-host', !isDedicated && isHost);
      this.el.lobbyRoleBadge.classList.toggle('is-guest', !isDedicated && !isHost);
    }
    if (this.el.lobbyPlayerCount) {
      this.el.lobbyPlayerCount.textContent = `${players.length} / 10 PLAYERS`;
    }

    // 24/7 Dedicated Server Banner & Map Rotation Pill
    if (this.el.lobbyDedicatedBar) {
      this.el.lobbyDedicatedBar.classList.toggle('hidden', !isDedicated);
      if (isDedicated) {
        if (this.el.lobbyRotationPill) {
          const rot =
            Array.isArray(lobbyState.mapRotation) && lobbyState.mapRotation.length > 0
              ? lobbyState.mapRotation
              : ['de_dustline', 'de_temple', 'de_mirage'];
          this.el.lobbyRotationPill.textContent = `Rotation: ${rot.map((id) => MAP_LABELS[id] || id).join(' → ')}`;
        }
        if (this.el.lobbyDedicatedHint) {
          this.el.lobbyDedicatedHint.textContent =
            'Drop in anytime — NPCs auto-backfill • Use /votemap or /votemode in chat';
        }
      }
    }

    const effectiveInfo = serverInfo || this.detectedLanInfo;
    const wanUrl =
      lobbyState.wanInviteUrl || serverInfo?.wanInviteUrl || effectiveInfo?.wanInviteUrl || '';
    this._lobbyWanUrl = wanUrl;
    if (this.el.lobbyWanBlock) {
      this.el.lobbyWanBlock.classList.toggle('hidden', !wanUrl);
      if (this.el.lobbyWanUrl) {
        this.el.lobbyWanUrl.textContent = wanUrl;
      }
    }
    const ip = this.selectedLanIp || effectiveInfo?.primaryIp || null;
    let inviteUrl = '';
    if (typeof buildInviteUrl === 'function') {
      inviteUrl = buildInviteUrl(effectiveInfo, ip) || '';
    } else if (typeof this._shareUrlBuilder === 'function' && effectiveInfo) {
      inviteUrl = this._shareUrlBuilder(effectiveInfo, ip) || '';
    } else {
      inviteUrl = this.getDisplayedLanShareUrl();
    }
    const hostPort = effectiveInfo
      ? ip && effectiveInfo.port
        ? `${ip}:${effectiveInfo.port}`
        : effectiveInfo.hostPort || ''
      : this.getDisplayedLanHostPort();

    this._lobbyInviteUrl = inviteUrl;
    this._lobbyHostPort = hostPort;
    if (this.el.lobbyCopyLinkBtn) {
      this.el.lobbyCopyLinkBtn.disabled = !inviteUrl;
    }
    if (this.el.lobbyCopyAddrBtn) {
      this.el.lobbyCopyAddrBtn.disabled = !hostPort;
    }

    const localHostVal = hostnameLocal || effectiveInfo?.hostnameLocal || '';
    if (this.el.lobbyLocalHint) {
      if (localHostVal) {
        let formatted = localHostVal;
        if (!/^https?:\/\//i.test(formatted)) {
          const locPort = typeof window !== 'undefined' ? window.location?.port || '' : '';
          const portSuffix = locPort && locPort !== '80' && locPort !== '443' ? `:${locPort}` : '';
          formatted = `http://${formatted}${portSuffix}`;
        }
        this.el.lobbyLocalHint.textContent = formatted;
        this.el.lobbyLocalHint.classList.remove('hidden');
      } else {
        this.el.lobbyLocalHint.textContent = '';
        this.el.lobbyLocalHint.classList.add('hidden');
      }
    }

    // Left Column: Match Settings
    this.el.lobbySettingsPane?.classList.toggle('is-readonly', !isHost);
    if (this.el.lobbySettingsLockBadge) {
      this.el.lobbySettingsLockBadge.classList.toggle('hidden', isHost);
      this.el.lobbySettingsLockBadge.textContent = isDedicated
        ? 'Dedicated server — use /votemap or /votemode in chat'
        : 'Host controls match settings';
    }

    const syncButtons = (attr, expected) => {
      this.el.lobbySettingsPane?.querySelectorAll(`[data-${attr}]`).forEach((btn) => {
        const val = btn.getAttribute(`data-${attr}`);
        btn.classList.toggle('active', val === String(expected));
        btn.disabled = !isHost;
      });
    };
    syncButtons('lobby-mode', settings.mode);
    syncButtons('lobby-map', settings.mapId);
    syncButtons('lobby-botmode', settings.botMode);
    syncButtons('lobby-teamsize', settings.teamSize);
    syncButtons('lobby-botsperteam', settings.botsPerTeam);
    syncButtons('lobby-difficulty', settings.difficulty);
    syncButtons('lobby-mr', settings.mrFormat);
    syncButtons('lobby-dmtarget', settings.dmTargetKills);
    syncButtons('lobby-startmoney', settings.startMoney);
    syncButtons('lobby-freeze', settings.freezeDuration);
    syncButtons('lobby-roundtime', settings.roundTime);
    syncButtons('lobby-ff', settings.friendlyFire);
    syncButtons('lobby-midjoin', settings.allowMidMatchJoin);

    const isPvp = settings.botMode === 'pvp_only';
    const isFill = settings.botMode === 'fill_teams';
    const isCustom = settings.botMode === 'custom_bots';
    this.el.lobbyPvpBadge?.classList.toggle('hidden', !isPvp);
    this.el.lobbyBotControls?.classList.toggle('hidden', isPvp);
    this.el.lobbyTeamSizeWrap?.classList.toggle('hidden', !isFill);
    this.el.lobbyBotsPerTeamWrap?.classList.toggle('hidden', !isCustom);

    const isComp = settings.mode === GAME_MODE.COMPETITIVE;
    const isDm = settings.mode === GAME_MODE.DEATHMATCH;
    this.el.lobbyMrWrap?.classList.toggle('hidden', !isComp);
    this.el.lobbyDmTargetWrap?.classList.toggle('hidden', !isDm);
    this.el.lobbyStartMoneyWrap?.classList.toggle('hidden', !isComp);
    this.el.lobbyFreezeWrap?.classList.toggle('hidden', !isComp);
    this.el.lobbyRoundTimeWrap?.classList.toggle('hidden', !isComp);

    // Right Column: Team Rosters & Controls
    if (this.el.lobbyPlayerNameInput) {
      const displayCallsign = localPlayer?.name || this.getCallsign();
      if (document.activeElement !== this.el.lobbyPlayerNameInput) {
        this.el.lobbyPlayerNameInput.value = displayCallsign;
      }
      if (localPlayer?.name) {
        this._callsign = this._sanitizeCallsign(localPlayer.name, this._callsign);
      }
    }
    this.el.lobbyBalanceBtn?.classList.toggle('hidden', !isHost);
    this.el.lobbyJoinCtBtn?.classList.toggle('active', localPlayer?.team === TEAM.CT);
    this.el.lobbyJoinTBtn?.classList.toggle('active', localPlayer?.team === TEAM.T);
    this.el.lobbyJoinSpecBtn?.classList.toggle('active', localPlayer?.team === 'SPEC');

    const ctPlayers = players.filter((p) => p.team === TEAM.CT);
    const tPlayers = players.filter((p) => p.team === TEAM.T);
    const specPlayers = players.filter((p) => p.team === 'SPEC');

    this._renderLobbyTeamRoster(
      this.el.lobbyCtRoster,
      this.el.lobbyCtCount,
      ctPlayers,
      settings,
      lobbyState.hostId,
      localId
    );
    this._renderLobbyTeamRoster(
      this.el.lobbyTRoster,
      this.el.lobbyTCount,
      tPlayers,
      settings,
      lobbyState.hostId,
      localId
    );

    if (this.el.lobbySpecRoster) {
      this.el.lobbySpecRoster.textContent = '';
      if (specPlayers.length === 0) {
        const empty = document.createElement('span');
        empty.textContent = 'None';
        this.el.lobbySpecRoster.appendChild(empty);
      } else {
        for (const p of specPlayers) {
          const chip = document.createElement('span');
          chip.className = 'lobby-spec-chip';
          const youSuffix = p.id === localId ? ' (You)' : '';
          const hostSuffix = p.id === lobbyState.hostId ? ' ★' : '';
          chip.textContent = `${p.name || 'Player'}${youSuffix}${hostSuffix}`;
          this.el.lobbySpecRoster.appendChild(chip);
        }
      }
    }

    // Footer Launch Bar
    if (this.el.lobbyReadySummary) {
      if (isDedicated) {
        this.el.lobbyReadySummary.textContent = `LIVE 24/7 • ${players.length} ${players.length === 1 ? 'Human' : 'Humans'}`;
      } else {
        const readyCount = players.filter((p) => p.ready || p.id === lobbyState.hostId).length;
        this.el.lobbyReadySummary.textContent = `${readyCount}/${players.length} Ready`;
      }
    }

    if (this.el.lobbyReadyBtn) {
      this.el.lobbyReadyBtn.classList.toggle('hidden', isHost || isDedicated);
      const isReady = Boolean(localPlayer?.ready);
      this.el.lobbyReadyBtn.textContent = isReady ? 'Unready' : 'Ready Up';
      this.el.lobbyReadyBtn.classList.toggle('is-ready', isReady);
    }

    if (this.el.lobbyDropInBtn) {
      this.el.lobbyDropInBtn.classList.toggle('hidden', !isDedicated);
    }

    if (this.el.lobbyLaunchBtn) {
      this.el.lobbyLaunchBtn.classList.toggle('hidden', !isHost || isDedicated);
      if (lobbyState.phase === 'countdown') {
        this.el.lobbyLaunchBtn.disabled = true;
        this.el.lobbyLaunchBtn.textContent = 'Launching...';
      } else if (lobbyState.phase === 'playing') {
        this.el.lobbyLaunchBtn.disabled = true;
        this.el.lobbyLaunchBtn.textContent = 'Match Live';
      } else {
        this.el.lobbyLaunchBtn.disabled = false;
        this.el.lobbyLaunchBtn.textContent = 'Launch Match';
      }
    }
  }

  _renderLobbyTeamRoster(container, countEl, teamPlayers, settings, hostId, localId) {
    if (!container) {
      return;
    }
    container.textContent = '';

    for (const p of teamPlayers) {
      const row = document.createElement('div');
      row.className = `lobby-player-row${p.id === localId ? ' is-local' : ''}`;

      const nameWrap = document.createElement('div');
      nameWrap.className = 'lobby-player-name';
      nameWrap.textContent = p.name || 'Player';
      if (p.id === localId) {
        const youTag = document.createElement('span');
        youTag.className = 'lobby-player-you';
        youTag.textContent = '(You)';
        nameWrap.appendChild(youTag);
      }

      const badges = document.createElement('div');
      badges.className = 'lobby-player-badges';
      if (p.id === hostId) {
        const hostPill = document.createElement('span');
        hostPill.className = 'lobby-host-pill';
        hostPill.textContent = '★ HOST';
        badges.appendChild(hostPill);
      } else if (p.ready) {
        const readyPill = document.createElement('span');
        readyPill.className = 'lobby-ready-pill';
        readyPill.textContent = 'READY';
        badges.appendChild(readyPill);
      }

      row.append(nameWrap, badges);
      container.appendChild(row);
    }

    const diffLabel = DIFFICULTY_LABELS[settings.difficulty] || 'Regular';
    let botCount = 0;
    let previewText = 'Strict PvP — Humans Only';
    if (settings.botMode === 'fill_teams') {
      botCount = Math.max(0, settings.teamSize - teamPlayers.length);
      previewText =
        botCount > 0
          ? `+ ${botCount} ${diffLabel} ${botCount === 1 ? 'Bot' : 'Bots'}`
          : 'Full Human Squad (0 Bots)';
    } else if (settings.botMode === 'custom_bots') {
      botCount = Math.max(0, settings.botsPerTeam);
      previewText =
        botCount > 0
          ? `+ ${botCount} ${diffLabel} ${botCount === 1 ? 'Bot' : 'Bots'}`
          : '0 Custom Bots';
    }

    const preview = document.createElement('div');
    preview.className = 'lobby-bot-preview-row';
    preview.textContent = previewText;
    container.appendChild(preview);

    if (countEl) {
      countEl.textContent =
        botCount > 0 ? `${teamPlayers.length} + ${botCount} AI` : String(teamPlayers.length);
    }
  }

  appendLobbyChat({ fromName, team, text } = {}) {
    if (!this.el.lobbyChatLog || !text) {
      return;
    }
    const row = document.createElement('div');
    row.className = 'lobby-chat-msg';

    const author = document.createElement('span');
    const teamCls = team === TEAM.CT ? 'ct' : team === TEAM.T ? 't' : 'spec';
    author.className = `lobby-chat-author ${teamCls}`;
    author.textContent = `${fromName || 'Player'}:`;

    const body = document.createElement('span');
    body.className = 'lobby-chat-text';
    body.textContent = ` ${String(text)}`;

    row.append(author, body);
    this.el.lobbyChatLog.appendChild(row);

    while (this.el.lobbyChatLog.children.length > 80) {
      this.el.lobbyChatLog.removeChild(this.el.lobbyChatLog.firstChild);
    }
    this.el.lobbyChatLog.scrollTop = this.el.lobbyChatLog.scrollHeight;
  }

  clearLobbyChat() {
    if (this.el.lobbyChatLog) {
      this.el.lobbyChatLog.textContent = '';
    }
  }

  showLobbyCountdown(seconds, { mapName = '', modeLabel = '', botSummary = '' } = {}) {
    if (!this.el.lobbyCountdownOverlay) {
      return;
    }
    const sec = Math.max(0, Math.ceil(Number(seconds) || 0));
    this.el.lobbyCountdownOverlay.classList.remove('hidden');
    if (this.el.lobbyCountdownTitle) {
      this.el.lobbyCountdownTitle.textContent =
        sec > 0 ? `LAUNCHING MATCH IN ${sec}` : 'LAUNCHING MATCH...';
    }
    if (this.el.lobbyCountdownNum) {
      this.el.lobbyCountdownNum.textContent = sec > 0 ? String(sec) : 'GO';
    }
    if (this.el.lobbyCountdownMeta) {
      const parts = [mapName, modeLabel, botSummary].filter(Boolean);
      this.el.lobbyCountdownMeta.textContent = parts.join(' • ');
    }
  }

  hideLobbyCountdown() {
    this.el.lobbyCountdownOverlay?.classList.add('hidden');
  }

  setLobbyNotice(text, isError = false) {
    if (!this.el.lobbyNotice) {
      return;
    }
    this.el.lobbyNotice.textContent = text ? String(text) : '';
    this.el.lobbyNotice.classList.toggle('is-error', Boolean(isError));
  }

  setMatchEndLanMode({ isLan = false, isHost = false } = {}) {
    this._isLanMatch = Boolean(isLan);
    this._isLanMatchHost = Boolean(isHost);

    // Match End screen buttons
    if (this.el.matchReturnLobbyBtn) {
      this.el.matchReturnLobbyBtn.classList.toggle('hidden', !isLan);
      this.el.matchReturnLobbyBtn.disabled = Boolean(isLan && !isHost);
      this.el.matchReturnLobbyBtn.textContent =
        isLan && !isHost ? 'Waiting for Host...' : 'Return to LAN Lobby';
    }
    this.el.endPlayAgainBtn?.classList.toggle('hidden', Boolean(isLan));
    if (this.el.endMenuBtn) {
      this.el.endMenuBtn.textContent = isLan && !isHost ? 'Leave to Lobby' : 'Main Menu';
    }

    // Pause screen buttons
    if (this.el.pauseReturnLobbyBtn) {
      this.el.pauseReturnLobbyBtn.classList.toggle('hidden', !isLan);
      this.el.pauseReturnLobbyBtn.disabled = Boolean(isLan && !isHost);
      this.el.pauseReturnLobbyBtn.textContent =
        isLan && !isHost ? 'Waiting for Host...' : 'Return to LAN Lobby';
    }
    this.el.restartMatchBtn?.classList.toggle('hidden', Boolean(isLan));
  }

  _updateGameChatBadge(channel) {
    const badge = this.el.ingameChatChannelBadge;
    if (!badge) {
      return;
    }
    const ch = channel === 'team' ? 'team' : channel === 'cmd' ? 'cmd' : 'all';
    badge.classList.remove('is-all', 'is-team', 'is-cmd');
    badge.classList.add(`is-${ch}`);
    badge.textContent = ch === 'team' ? 'TEAM' : ch === 'cmd' ? 'CMD' : 'ALL';
  }

  _updateGameChatKeyHintVisibility() {
    const hint = this.el.ingameChatKeyHint;
    if (!hint) {
      return;
    }
    const hasVisibleMsgs = this.gameChatMessages.some((m) => m.ttl > 0);
    hint.classList.toggle('is-hidden', this.isGameChatOpen || hasVisibleMsgs);
  }

  openGameChat(channel = 'all', initialText = '') {
    const normalized = channel === 'team' ? 'team' : channel === 'cmd' ? 'cmd' : 'all';
    this._gameChatChannel = normalized;
    this.isGameChatOpen = true;

    if (this._chatFocusRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._chatFocusRafId);
      this._chatFocusRafId = null;
    }
    if (this._chatFocusTimerId !== null) {
      clearTimeout(this._chatFocusTimerId);
      this._chatFocusTimerId = null;
    }

    const startVal = typeof initialText === 'string' ? initialText : '';
    this._updateGameChatBadge(startVal.startsWith('/') ? 'cmd' : normalized);

    this.el.ingameChatWrap?.classList.add('is-open');
    this.el.ingameChatInputRow?.classList.remove('hidden');
    this._updateGameChatKeyHintVisibility();

    document.body.classList.remove('game-playing');

    const focusInput = () => {
      if (!this.isGameChatOpen || !this.el.ingameChatInput) {
        return;
      }
      try {
        this.el.ingameChatInput.focus();
        const len = this.el.ingameChatInput.value.length;
        this.el.ingameChatInput.setSelectionRange?.(len, len);
      } catch {
        // Ignore focus errors in headless environments
      }
    };

    if (this.el.ingameChatInput) {
      this.el.ingameChatInput.value = startVal;
      focusInput();
    }

    if (typeof document !== 'undefined' && document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore pointer lock exit errors in headless environments
      }
    }

    // Retry focus right after pointer-lock exit, next animation frame, and +30ms
    // so Chrome/Safari/Firefox pointer-lock release never swallows input focus
    focusInput();
    if (typeof requestAnimationFrame === 'function') {
      this._chatFocusRafId = requestAnimationFrame(() => {
        this._chatFocusRafId = null;
        focusInput();
      });
    }
    this._chatFocusTimerId = setTimeout(() => {
      this._chatFocusTimerId = null;
      focusInput();
    }, 30);

    if (this.el.ingameChatMessages) {
      this.el.ingameChatMessages.scrollTop = this.el.ingameChatMessages.scrollHeight;
    }
  }

  closeGameChat() {
    const wasOpen = this.isGameChatOpen;
    this.isGameChatOpen = false;
    if (this._chatFocusRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._chatFocusRafId);
      this._chatFocusRafId = null;
    }
    if (this._chatFocusTimerId !== null) {
      clearTimeout(this._chatFocusTimerId);
      this._chatFocusTimerId = null;
    }
    this.el.ingameChatWrap?.classList.remove('is-open');
    this.el.ingameChatInputRow?.classList.add('hidden');
    if (this.el.ingameChatInput) {
      this.el.ingameChatInput.value = '';
      try {
        this.el.ingameChatInput.blur();
      } catch {
        // Ignore blur errors
      }
    }
    this._updateGameChatKeyHintVisibility();
    if (wasOpen) {
      this.cb.onGameChatClose?.();
    }
  }

  addGameChatMessage({ fromName, team, text, channel = 'all', isSystem = false } = {}) {
    if (!text) {
      return;
    }
    this.gameChatMessages.push({
      fromName: fromName || '',
      team: team || '',
      text: String(text),
      channel: channel === 'team' ? 'team' : 'all',
      isSystem: Boolean(isSystem),
      ttl: 8.0,
    });
    if (this.gameChatMessages.length > 24) {
      this.gameChatMessages.shift();
    }
    this._renderGameChat();
  }

  _renderGameChat() {
    const container = this.el.ingameChatMessages;
    if (!container) {
      return;
    }
    container.textContent = '';
    for (const msg of this.gameChatMessages) {
      const row = document.createElement('div');
      row.className = `ingame-chat-msg${msg.isSystem ? ' is-system' : ''}${msg.ttl <= 0 ? ' is-faded' : ''}`;
      if (msg.ttl > 0 && msg.ttl < 1.5) {
        row.style.opacity = String(Math.max(0.15, msg.ttl / 1.5));
      }

      if (msg.isSystem) {
        if (msg.fromName) {
          const prefix = document.createElement('strong');
          prefix.textContent = `[${msg.fromName}] `;
          row.appendChild(prefix);
        }
        row.appendChild(document.createTextNode(msg.text));
      } else {
        if (msg.channel === 'team') {
          const tag = document.createElement('span');
          tag.className = 'ingame-chat-tag team';
          tag.textContent = '[TEAM]';
          row.appendChild(tag);
        }
        const author = document.createElement('span');
        const teamCls = msg.team === TEAM.CT ? 'ct' : msg.team === TEAM.T ? 't' : 'spec';
        author.className = `ingame-chat-author ${teamCls}`;
        author.textContent = `${msg.fromName || 'Player'}:`;
        row.append(author, document.createTextNode(` ${msg.text}`));
      }

      container.appendChild(row);
    }
    container.scrollTop = container.scrollHeight;
    this._updateGameChatKeyHintVisibility();
  }

  clearGameChat() {
    this.gameChatMessages = [];
    if (this.el.ingameChatMessages) {
      this.el.ingameChatMessages.textContent = '';
    }
    this._updateGameChatKeyHintVisibility();
  }

  renderVoteBanner(voteState, { localChoice = null } = {}) {
    if (!this.el.voteBanner) {
      return;
    }
    if (!voteState) {
      this.el.voteBanner.classList.add('hidden');
      return;
    }

    this.el.voteBanner.classList.remove('hidden');

    if (this.el.voteTitle) {
      if (voteState.title) {
        this.el.voteTitle.textContent = String(voteState.title);
      } else if (voteState.kind === 'map') {
        const label =
          voteState.targetLabel || MAP_LABELS[voteState.target] || voteState.target || '';
        this.el.voteTitle.textContent = `Switch Map → ${label}`;
      } else if (voteState.kind === 'mode') {
        const label =
          voteState.targetLabel || MODE_LABELS[voteState.target] || voteState.target || '';
        this.el.voteTitle.textContent = `Switch Mode → ${label}`;
      } else {
        this.el.voteTitle.textContent = String(
          voteState.targetLabel || voteState.target || 'Vote in Progress'
        );
      }
    }

    if (this.el.voteMeta) {
      const secs = Math.max(0, Math.ceil(Number(voteState.remainingSec ?? 0)));
      const caller = voteState.initiatorName || 'Player';
      this.el.voteMeta.textContent = `Called by ${caller} • ${secs}s`;
    }

    const yesCount = Math.max(0, Number(voteState.yesCount) || 0);
    const noCount = Math.max(0, Number(voteState.noCount) || 0);
    const neededYes = Math.max(1, Number(voteState.neededYes) || 1);
    const totalEligible = Math.max(neededYes, Number(voteState.totalEligible) || neededYes);

    if (this.el.voteProgressFill) {
      const pct = Math.min(100, Math.round((yesCount / neededYes) * 100));
      this.el.voteProgressFill.style.width = `${pct}%`;
    }

    if (this.el.voteYesBtn) {
      this.el.voteYesBtn.textContent = `[F5] YES (${yesCount})`;
      this.el.voteYesBtn.classList.toggle('is-selected', localChoice === 'yes');
    }
    if (this.el.voteNoBtn) {
      this.el.voteNoBtn.textContent = `[F6] NO (${noCount})`;
      this.el.voteNoBtn.classList.toggle('is-selected', localChoice === 'no');
    }
    if (this.el.voteNeeded) {
      this.el.voteNeeded.textContent = `Need ${neededYes}/${totalEligible}`;
    }

    if (this.el.voteYourChoice) {
      this.el.voteYourChoice.classList.remove('is-yes', 'is-no');
      if (localChoice === 'yes') {
        this.el.voteYourChoice.textContent = 'VOTED YES';
        this.el.voteYourChoice.classList.add('is-yes');
        this.el.voteYourChoice.classList.remove('hidden');
      } else if (localChoice === 'no') {
        this.el.voteYourChoice.textContent = 'VOTED NO';
        this.el.voteYourChoice.classList.add('is-no');
        this.el.voteYourChoice.classList.remove('hidden');
      } else {
        this.el.voteYourChoice.textContent = '';
        this.el.voteYourChoice.classList.add('hidden');
      }
    }
  }

  showScreen(screen) {
    // 'menu' | 'playing' | 'paused' | 'ended'
    this.el.menu?.classList.toggle('hidden', screen !== 'menu');
    this.el.pauseMenu?.classList.toggle('hidden', screen !== 'paused');
    this.el.endScreen?.classList.toggle('hidden', screen !== 'ended');
    this.el.hud?.classList.toggle('hidden', screen === 'menu');

    if (screen !== 'playing') {
      this.setBuyMenuOpen(false, false);
      this.setRadioMenuOpen(false);
      this.setScoreboardOpen(false);
      this.closeGameChat();
      this.hideDamageSummary();
      document.body.classList.remove('game-playing');
    } else {
      this._armoryPreview?.stop?.();
      document.body.classList.add('game-playing');
    }
    if (screen === 'menu' && this._activeMenuTab === 'armory') {
      this._ensureArmoryPreview()?.start?.();
    } else if (screen !== 'menu') {
      this._armoryPreview?.stop?.();
    }
  }

  showDamageSummary(breakdown) {
    const el = this.el.damageSummaryCard;
    if (!el) {
      return;
    }
    if (!breakdown || !Array.isArray(breakdown.entries) || breakdown.entries.length === 0) {
      el.classList.add('hidden');
      return;
    }
    el.textContent = '';
    const title = document.createElement('div');
    title.className = 'damage-summary-title';
    title.textContent = breakdown.killer
      ? `ELIMINATED BY ${breakdown.killer.name.toUpperCase()}${breakdown.killer.weaponName ? ` • ${breakdown.killer.weaponName}` : ''}`
      : 'ROUND DAMAGE SUMMARY';
    el.appendChild(title);

    for (const entry of breakdown.entries) {
      const row = document.createElement('div');
      row.className = 'damage-summary-row';
      const nameEl = document.createElement('span');
      nameEl.textContent = entry.name;
      const statsEl = document.createElement('span');
      const parts = [];
      if (entry.dealtDamage > 0) {
        const s = document.createElement('span');
        s.className = 'damage-dealt';
        s.textContent = `-${entry.dealtDamage} (${entry.dealtHits})`;
        parts.push(s);
      }
      if (entry.takenDamage > 0) {
        const s = document.createElement('span');
        s.className = 'damage-taken';
        s.textContent = `taken ${entry.takenDamage} (${entry.takenHits})${entry.isHeadshot ? ' HS' : ''}`;
        parts.push(s);
      }
      parts.forEach((p, idx) => {
        if (idx > 0) {
          statsEl.appendChild(document.createTextNode('  •  '));
        }
        statsEl.appendChild(p);
      });
      row.append(nameEl, statsEl);
      el.appendChild(row);
    }
    el.classList.remove('hidden');
  }

  hideDamageSummary() {
    this.el.damageSummaryCard?.classList.add('hidden');
  }

  setBuyMenuOpen(open, resumePointerLock = false) {
    this.buyMenuOpen = open;
    this.el.buyMenu?.classList.toggle('hidden', !open);
    if (open) {
      document.body.classList.remove('game-playing');
      if (document.pointerLockElement) {
        document.exitPointerLock();
      }
    } else if (resumePointerLock) {
      this.cb.onRequestPointerLock();
    }
  }

  setRadioMenuOpen(open) {
    this.radioMenuOpen = open;
    this.el.radioMenu?.classList.toggle('hidden', !open);
  }

  setScoreboardOpen(open) {
    this.scoreboardOpen = open;
    this.el.scoreboard?.classList.toggle('hidden', !open);
  }

  renderBuyMenu(buyer, isFreeBuy = false) {
    if (!this.el.buyGrid) {
      return;
    }
    if (this.el.buyCashDisplay) {
      this.el.buyCashDisplay.textContent = isFreeBuy ? 'FREE LOADOUT' : `$${buyer.money}`;
    }

    const buyables = getBuyableWeaponsForTeam(buyer.team);
    const columns = [
      {
        title: '1. Pistols',
        items: buyables.filter((w) => w.category === WEAPON_CATEGORY.PISTOL),
      },
      {
        title: '2. SMGs & Heavy',
        items: buyables.filter(
          (w) => w.category === WEAPON_CATEGORY.SMG || w.category === WEAPON_CATEGORY.HEAVY
        ),
      },
      {
        title: '3. Rifles & Snipers',
        items: buyables.filter((w) => w.category === WEAPON_CATEGORY.RIFLE),
      },
      {
        title: '4. Gear & Utility',
        items: [
          {
            id: 'kevlar',
            name: 'Tactical Vest',
            price: ECONOMY.KEVLAR_PRICE,
            description: '100 Body Armor',
            isGear: true,
          },
          {
            id: 'helmet',
            name: 'Armor + Helmet',
            price: buyer.armor >= 100 ? ECONOMY.HELMET_PRICE : ECONOMY.FULL_ARMOR_PRICE,
            description: 'Headshot & Body Protection',
            isGear: true,
          },
          ...(buyer.team === TEAM.CT
            ? [
                {
                  id: 'defuse_kit',
                  name: 'Defuse Kit',
                  price: ECONOMY.DEFUSE_KIT_PRICE,
                  description: '5s C4 Defuse Speed',
                  isGear: true,
                },
              ]
            : []),
          ...buyables.filter((w) => w.category === WEAPON_CATEGORY.GRENADE),
        ],
      },
    ];

    this.el.buyGrid.textContent = '';
    for (const col of columns) {
      const colDiv = document.createElement('div');
      colDiv.className = 'buy-col';
      const h3 = document.createElement('h3');
      h3.textContent = col.title;
      colDiv.appendChild(h3);

      for (const item of col.items) {
        const btn = document.createElement('button');
        btn.className = 'buy-item';
        const cost = isFreeBuy ? 0 : item.price;
        btn.disabled = !isFreeBuy && buyer.money < cost;

        const top = document.createElement('div');
        top.className = 'buy-item-top';
        const nameSpan = document.createElement('span');
        nameSpan.textContent = item.name;
        const priceSpan = document.createElement('span');
        priceSpan.className = 'buy-price';
        priceSpan.textContent = isFreeBuy ? 'FREE' : `$${cost}`;
        top.append(nameSpan, priceSpan);

        const sub = document.createElement('div');
        sub.className = 'buy-sub';
        sub.textContent =
          item.isGear || item.grenadeType
            ? item.description
            : `DMG ${item.damage || 0} • PEN ${Math.round((item.armorPenetration || 0) * 100)}% • +$${item.killReward || 300}/kill`;

        btn.append(top, sub);
        btn.addEventListener('click', () => this.cb.onBuyItem(item.id));
        colDiv.appendChild(btn);
      }
      this.el.buyGrid.appendChild(colDiv);
    }
  }

  addKillfeed({
    killerName,
    killerTeam,
    victimName,
    victimTeam,
    weaponId,
    isHeadshot,
    isWallbang,
    isNoScope,
    isThroughSmoke,
    isFlashed,
    isBackstab,
    involvesPlayer,
  }) {
    const entry = {
      id: performance.now() + Math.random(),
      killerName,
      killerTeam,
      victimName,
      victimTeam,
      weaponId,
      isHeadshot,
      isWallbang,
      isNoScope,
      isThroughSmoke: Boolean(isThroughSmoke),
      isFlashed: Boolean(isFlashed),
      isBackstab: Boolean(isBackstab),
      involvesPlayer,
      ttl: 5.5,
    };
    this.killfeedItems.unshift(entry);
    if (this.killfeedItems.length > 6) {
      this.killfeedItems.pop();
    }
    this._renderKillfeed();
  }

  _renderKillfeed() {
    if (!this.el.killfeed) {
      return;
    }
    this.el.killfeed.textContent = '';
    for (const item of this.killfeedItems) {
      const row = document.createElement('div');
      row.className = `kf-entry${item.involvesPlayer ? ' is-player' : ''}`;

      const kSpan = document.createElement('span');
      kSpan.className = `kf-name ${item.killerTeam === TEAM.CT ? 'ct' : 't'}`;
      kSpan.textContent = item.killerName;

      const wSpan = document.createElement('span');
      wSpan.className = 'kf-weapon';
      wSpan.innerHTML = getWeaponSvg(item.weaponId);

      row.append(kSpan, wSpan);

      if (item.isWallbang) {
        const wb = document.createElement('span');
        wb.className = 'kf-badge wb';
        wb.title = 'Wallbang';
        wb.innerHTML = BADGE_SVGS.wallbang;
        row.appendChild(wb);
      }
      if (item.isThroughSmoke) {
        const sm = document.createElement('span');
        sm.className = 'kf-badge smoke';
        sm.title = 'Through Smoke';
        sm.textContent = 'SMK';
        row.appendChild(sm);
      }
      if (item.isFlashed) {
        const fl = document.createElement('span');
        fl.className = 'kf-badge flash';
        fl.title = 'Blind Kill';
        fl.textContent = 'FLSH';
        row.appendChild(fl);
      }
      if (item.isBackstab) {
        const bs = document.createElement('span');
        bs.className = 'kf-badge knife';
        bs.title = 'Backstab';
        bs.textContent = 'BACK';
        row.appendChild(bs);
      }
      if (item.isNoScope) {
        const ns = document.createElement('span');
        ns.className = 'kf-badge';
        ns.title = 'No-Scope';
        ns.innerHTML = BADGE_SVGS.noscope;
        row.appendChild(ns);
      }
      if (item.isHeadshot) {
        const hs = document.createElement('span');
        hs.className = 'kf-badge';
        hs.title = 'Headshot';
        hs.innerHTML = BADGE_SVGS.headshot;
        row.appendChild(hs);
      }

      const vSpan = document.createElement('span');
      vSpan.className = `kf-name ${item.victimTeam === TEAM.CT ? 'ct' : 't'}`;
      vSpan.textContent = item.victimName;
      row.appendChild(vSpan);

      this.el.killfeed.appendChild(row);
    }
  }

  addRadioMessage(senderName, text) {
    this.radioMessages.push({ senderName, text, ttl: 5.0 });
    if (this.radioMessages.length > 4) {
      this.radioMessages.shift();
    }
    this._renderRadioFeed();
  }

  _renderRadioFeed() {
    if (!this.el.radioFeed) {
      return;
    }
    this.el.radioFeed.textContent = '';
    for (const m of this.radioMessages) {
      const div = document.createElement('div');
      div.className = 'radio-msg';
      const strong = document.createElement('b');
      strong.textContent = `${m.senderName}: `;
      div.append(strong, document.createTextNode(m.text));
      this.el.radioFeed.appendChild(div);
    }
  }

  showBanner(title, subtitle = '', duration = 3.2, color = '#ff8c1a') {
    if (!this.el.centerBanner) {
      return;
    }
    this.el.centerBannerTitle.textContent = title;
    this.el.centerBannerTitle.style.color = color;
    this.el.centerBannerSub.textContent = subtitle;
    this.el.centerBanner.style.borderColor = color;
    this.el.centerBanner.classList.remove('hidden');
    this.bannerTimer = duration;
  }

  triggerHitMarker(isHeadshot = false, isKill = false) {
    this.hitMarkerTimer = isKill ? 0.24 : 0.14;
    this.hitMarkerIsHead = isHeadshot;
    this.hitMarkerIsKill = isKill;
  }

  triggerDamageTaken(angleRad = 0) {
    this.damageVignetteTimer = 0.35;
    this.damageArcTimer = 0.75;
    this.damageArcAngle = angleRad;
  }

  renderScoreboard(match, mapName, entities, localId) {
    if (!this.scoreboardOpen || !this.el.sbCtRows || !this.el.sbTRows) {
      return;
    }
    if (this.el.sbTitle) {
      this.el.sbTitle.textContent = `${mapName} — Round ${match.roundNumber} (${match.score.CT} : ${match.score.T})`;
    }

    const fillTeam = (tbody, team) => {
      tbody.textContent = '';
      const members = entities
        .filter((e) => e.team === team)
        .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
      for (const m of members) {
        const tr = document.createElement('tr');
        if (m.id === localId) {
          tr.classList.add('is-local');
        }
        if (!m.alive) {
          tr.classList.add('is-dead');
        }
        const hsPct = m.kills > 0 ? Math.round((m.headshots / m.kills) * 100) : 0;
        const adr = Math.round(m.damageDealt / Math.max(1, match.roundNumber));
        const cells = [
          `${m.name}${!m.alive ? ' [DEAD]' : ''}`,
          String(m.kills),
          String(m.deaths),
          String(adr),
          `${hsPct}%`,
          m.mvps > 0 ? `★${m.mvps}` : '-',
          `$${m.money}`,
        ];
        for (const c of cells) {
          const td = document.createElement('td');
          td.textContent = c;
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
    };
    fillTeam(this.el.sbCtRows, TEAM.CT);
    fillTeam(this.el.sbTRows, TEAM.T);
  }

  showMatchEnd(title, subtitle, statsLines) {
    this.showScreen('ended');
    if (this.el.endTitle) {
      this.el.endTitle.textContent = title;
    }
    if (this.el.endSubtitle) {
      this.el.endSubtitle.textContent = subtitle;
    }
    if (this.el.endStatsBody) {
      this.el.endStatsBody.textContent = '';
      for (const line of statsLines) {
        const p = document.createElement('p');
        p.style.margin = '6px 0';
        p.textContent = line;
        this.el.endStatsBody.appendChild(p);
      }
    }
  }

  /**
   * Per-frame HUD update: Broadcast top bar, vitals, ammo, loadout, Radar, and Dynamic Crosshair
   */
  update(dt, state) {
    const {
      match,
      player,
      playerCtrl,
      weapons,
      bomb,
      bots,
      peers,
      mapBuilder,
      effects,
      settings,
      fps,
      promptText,
      progressInfo,
      rangeStats,
      spectatingName,
    } = state;

    // Fade timers
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0 && this.el.centerBanner) {
        this.el.centerBanner.classList.add('hidden');
      }
    }
    if (this.hitMarkerTimer > 0) {
      this.hitMarkerTimer = Math.max(0, this.hitMarkerTimer - dt);
    }
    if (this.damageVignetteTimer > 0) {
      this.damageVignetteTimer = Math.max(0, this.damageVignetteTimer - dt);
      if (this.el.damageVignette) {
        this.el.damageVignette.style.opacity = String(this.damageVignetteTimer / 0.35);
      }
    }
    if (this.damageArcTimer > 0) {
      this.damageArcTimer = Math.max(0, this.damageArcTimer - dt);
      if (this.el.damageArc) {
        this.el.damageArc.style.opacity = String(Math.min(1, this.damageArcTimer / 0.4));
        this.el.damageArc.style.transform = `rotate(${this.damageArcAngle}rad)`;
      }
    }

    // Flashbang whiteout
    if (this.el.flashOverlay) {
      this.el.flashOverlay.style.opacity = String(Math.min(1, playerCtrl.flashBlindness));
    }

    // Sniper scope overlay
    if (this.el.scopeOverlay) {
      this.el.scopeOverlay.classList.toggle('hidden', weapons.zoomLevel === 0 || !player.alive);
    }

    // Decay killfeed & radio messages
    let kfDirty = false;
    for (let i = this.killfeedItems.length - 1; i >= 0; i--) {
      this.killfeedItems[i].ttl -= dt;
      if (this.killfeedItems[i].ttl <= 0) {
        this.killfeedItems.splice(i, 1);
        kfDirty = true;
      }
    }
    if (kfDirty) {
      this._renderKillfeed();
    }

    let radDirty = false;
    for (let i = this.radioMessages.length - 1; i >= 0; i--) {
      this.radioMessages[i].ttl -= dt;
      if (this.radioMessages[i].ttl <= 0) {
        this.radioMessages.splice(i, 1);
        radDirty = true;
      }
    }
    if (radDirty) {
      this._renderRadioFeed();
    }

    if (!this.isGameChatOpen && this.gameChatMessages.length > 0) {
      let chatDirty = false;
      for (const m of this.gameChatMessages) {
        if (m.ttl > 0) {
          const prev = m.ttl;
          m.ttl = Math.max(0, m.ttl - dt);
          if (m.ttl <= 0 || m.ttl < 1.5 || prev < 1.5) {
            chatDirty = true;
          }
        }
      }
      if (chatDirty) {
        this._renderGameChat();
      }
    }

    // Top Broadcast Bar
    if (this.el.ctScore) {
      this.el.ctScore.textContent = String(match.score[TEAM.CT]);
    }
    if (this.el.tScore) {
      this.el.tScore.textContent = String(match.score[TEAM.T]);
    }

    // Timer text
    if (this.el.timer) {
      const bombActive = bomb.state === BOMB_STATE.PLANTED;
      this.el.timer.classList.toggle('bomb-active', bombActive);
      const tVal = bombActive ? Math.max(0, bomb.fuseRemaining) : Math.max(0, match.phaseTimer);
      const mins = Math.floor(tVal / 60);
      const secs = Math.floor(tVal % 60);
      this.el.timer.textContent = bombActive
        ? `C4 ${tVal.toFixed(1)}`
        : `${mins}:${secs.toString().padStart(2, '0')}`;
    }

    // Squad Alive Strips
    this._renderSquadStrip(this.el.ctSquadStrip, TEAM.CT, player, bots, peers, state.remoteBots);
    this._renderSquadStrip(this.el.tSquadStrip, TEAM.T, player, bots, peers, state.remoteBots);

    // Phase Badge
    if (this.el.phaseBadge) {
      if (spectatingName) {
        this.el.phaseBadge.textContent = `SPECTATING ${spectatingName} • [SPACE] SWITCH • [K] FAST-FORWARD`;
      } else if (match.mode === GAME_MODE.COMPETITIVE) {
        if (match.phase === ROUND_PHASE.FREEZE) {
          this.el.phaseBadge.textContent = `BUY PHASE • [B] SHOP • [F1] AUTOBUY • [ENTER] READY`;
        } else if (bomb.state === BOMB_STATE.PLANTED) {
          this.el.phaseBadge.textContent = `C4 PLANTED AT SITE ${bomb.plantedSite}!`;
        } else {
          this.el.phaseBadge.textContent = `ROUND ${match.roundNumber} • FIRST TO ${match.getWinTarget()}`;
        }
      } else if (match.mode === GAME_MODE.ARMS_RACE) {
        this.el.phaseBadge.textContent = `ARMS RACE • TIER ${(player.armsRaceTier || 0) + 1}/11`;
      } else if (match.mode === GAME_MODE.DEATHMATCH) {
        this.el.phaseBadge.textContent = `TEAM DEATHMATCH • [B] FREE WEAPONS • FIRST TO ${match.dmTargetKills || 50}`;
      } else {
        this.el.phaseBadge.textContent = `3jsAim PRO 3D RANGE • [B] WEAPONS • [H] HS-ONLY • [M] MOVE • [R] CLEAR WALL`;
      }
    }

    // 3jsAim Range live stats bar
    if (this.el.rangeHud) {
      this.el.rangeHud.classList.toggle('hidden', !rangeStats);
      if (rangeStats) {
        this.el.rangeHud.textContent = `SCORE: ${rangeStats.score}  |  STREAK: ${rangeStats.streak}  |  KPM: ${rangeStats.kpm}  |  HS: ${rangeStats.hsPct}%  |  REACT: ${rangeStats.avgReactionMs}ms  |  HS-ONLY: ${rangeStats.headshotOnly ? 'ON' : 'OFF'}`;
      }
    }

    // Callout, Personal Score & FPS
    if (this.el.calloutLabel) {
      this.el.calloutLabel.textContent = mapBuilder.getCalloutAt(
        playerCtrl.position.x,
        playerCtrl.position.z
      );
    }
    if (this.el.score) {
      this.el.score.textContent = rangeStats
        ? `Score: ${rangeStats.score}`
        : `Score: ${player.kills * 100} (${player.kills}K / ${player.deaths}D)`;
    }
    if (this.el.fpsDisplay) {
      this.el.fpsDisplay.classList.toggle('hidden', !settings.showFps);
      this.el.fpsDisplay.textContent = `${Math.round(fps)} FPS`;
    }
    if (this.el.speedDisplay) {
      const units = Math.round(
        typeof state.speedUnits === 'number'
          ? state.speedUnits
          : (playerCtrl?.getSpeedUnits?.() ?? 0)
      );
      const chain = typeof state.hopChain === 'number' ? state.hopChain : playerCtrl?.hopChain || 0;
      const isBhop = units > 285;
      this.el.speedDisplay.textContent =
        isBhop && chain > 0 ? `${units} u/s • x${chain}` : `${units} u/s`;
      this.el.speedDisplay.classList.toggle('bhop-boost', isBhop);
    }

    // Bottom Left: Cash, HP, Armor, Helmet/Kit
    if (this.el.moneyDisplay) {
      this.el.moneyDisplay.textContent = `$${player.money}`;
    }
    if (this.el.hpValue) {
      this.el.hpValue.textContent = String(Math.max(0, Math.round(player.hp)));
      this.el.hpValue.classList.toggle('low', player.hp <= 25);
    }
    if (this.el.armorValue) {
      this.el.armorValue.textContent = String(Math.max(0, Math.round(player.armor)));
    }
    if (this.el.gearTags) {
      this.el.gearTags.textContent = '';
      if (player.hasHelmet) {
        const tag = document.createElement('span');
        tag.className = 'gear-tag';
        tag.textContent = 'HELMET';
        this.el.gearTags.appendChild(tag);
      }
      if (player.hasDefuseKit) {
        const tag = document.createElement('span');
        tag.className = 'gear-tag';
        tag.textContent = 'DEFUSE KIT';
        this.el.gearTags.appendChild(tag);
      }
      if (bomb.state === BOMB_STATE.CARRIED && bomb.carrierId === 'player') {
        const tag = document.createElement('span');
        tag.className = 'gear-tag';
        tag.style.borderColor = '#ff5252';
        tag.style.color = '#ff8a80';
        tag.textContent = 'C4 CARRIER';
        this.el.gearTags.appendChild(tag);
      }
    }

    // Bottom Right: Active Weapon, Ammo & Loadout Slots
    const active = weapons.getActiveWeapon();
    if (active && this.el.weaponNameTag) {
      const modeTag =
        active.def.hasBurstMode && weapons.burstMode
          ? ' [BURST]'
          : weapons.isReloading
            ? ' [RELOADING]'
            : '';
      this.el.weaponNameTag.textContent = `${active.def.shortName}${modeTag}`;
    }
    if (active && this.el.ammoMag && this.el.ammoReserve) {
      if (active.def.clipSize > 0) {
        this.el.ammoMag.textContent = String(active.ammo);
        this.el.ammoReserve.textContent = `/ ${active.reserve}`;
      } else {
        this.el.ammoMag.textContent = '∞';
        this.el.ammoReserve.textContent = '';
      }
    }
    this._renderLoadoutStrip(weapons);

    // Prompts & Progress bar (Plant / Defuse / Pickup)
    if (this.el.actionPrompt) {
      this.el.actionPrompt.classList.toggle('hidden', !promptText);
      if (promptText) {
        this.el.actionPrompt.textContent = promptText;
      }
    }
    if (this.el.progressWrap) {
      this.el.progressWrap.classList.toggle('hidden', !progressInfo);
      if (progressInfo) {
        this.el.progressLabel.textContent = progressInfo.label;
        this.el.progressFill.style.width = `${Math.round(progressInfo.fraction * 100)}%`;
      }
    }

    // Draw Live Rotating Circular Tactical Radar & Dynamic Crosshair
    this._drawRadar(
      playerCtrl,
      player,
      bots,
      peers,
      bomb,
      mapBuilder,
      effects,
      state.remoteBots,
      state.radarContacts
    );
    this._drawCrosshair(weapons, playerCtrl, settings, state.moveSpeedRatio);
  }

  _renderSquadStrip(container, team, player, bots, peers = null, remoteBots = null) {
    if (!container) {
      return;
    }
    const members = [];
    if (player.team === team) {
      members.push({ alive: player.alive });
    }
    for (const b of bots) {
      if (b.team === team) {
        members.push({ alive: b.alive });
      }
    }
    if (peers && typeof peers.values === 'function') {
      for (const p of peers.values()) {
        if (p.team === team) {
          members.push({ alive: Boolean(p.alive) });
        }
      }
    }
    if (remoteBots && typeof remoteBots.values === 'function') {
      for (const rb of remoteBots.values()) {
        if (rb.team === team) {
          members.push({ alive: Boolean(rb.alive) });
        }
      }
    }
    container.textContent = '';
    for (const m of members) {
      const pip = document.createElement('div');
      pip.className = `squad-pip ${team === TEAM.CT ? 'ct' : 't'} ${m.alive ? 'alive' : 'dead'}`;
      container.appendChild(pip);
    }
  }

  _renderLoadoutStrip(weapons) {
    if (!this.el.loadoutStrip) {
      return;
    }
    this.el.loadoutStrip.textContent = '';
    const slotDefs = [
      { key: '1', slot: WEAPON_SLOT.PRIMARY, item: weapons.slots[WEAPON_SLOT.PRIMARY] },
      { key: '2', slot: WEAPON_SLOT.SECONDARY, item: weapons.slots[WEAPON_SLOT.SECONDARY] },
      { key: '3', slot: WEAPON_SLOT.MELEE, item: weapons.slots[WEAPON_SLOT.MELEE] },
      {
        key: '4',
        slot: WEAPON_SLOT.GRENADE,
        item:
          weapons.slots[WEAPON_SLOT.GRENADE][weapons.activeGrenadeIndex] ||
          weapons.slots[WEAPON_SLOT.GRENADE][0],
        count: weapons.slots[WEAPON_SLOT.GRENADE].length,
      },
      { key: '5', slot: WEAPON_SLOT.BOMB, item: weapons.slots[WEAPON_SLOT.BOMB] },
    ];
    for (const s of slotDefs) {
      if (!s.item) {
        continue;
      }
      const row = document.createElement('div');
      row.className = `slot-row${weapons.activeSlot === s.slot ? ' active' : ''}`;
      const label = document.createElement('span');
      label.textContent =
        s.count > 1
          ? `[${s.key}] ${s.item.def.shortName} (${s.count})`
          : `[${s.key}] ${s.item.def.shortName}`;
      const icon = document.createElement('span');
      icon.innerHTML = getWeaponSvg(s.item.id);
      row.append(label, icon);
      this.el.loadoutStrip.appendChild(row);
    }
  }

  _drawRadar(
    playerCtrl,
    player,
    bots,
    peers,
    bomb,
    mapBuilder,
    effects,
    remoteBots = null,
    radarContacts = null
  ) {
    renderTacticalRadar(this.radarCtx, this.el.radarCanvas, {
      playerCtrl,
      player,
      bots,
      peers,
      remoteBots,
      bomb,
      mapBuilder,
      effects,
      radarContacts,
    });
  }

  _drawCrosshair(weapons, playerCtrl, settings, moveSpeedRatio) {
    const ctx = this.crosshairCtx;
    if (!ctx) {
      return;
    }
    const w = this.el.crosshairCanvas.width;
    const h = this.el.crosshairCanvas.height;

    // Hide standard crosshair while zoomed in sniper scope
    if (weapons.zoomLevel > 0) {
      ctx.clearRect(0, 0, w, h);
      return;
    }

    const spread = weapons.getCurrentSpread(
      moveSpeedRatio,
      playerCtrl.isCrouching,
      !playerCtrl.isGrounded
    );
    const dynamicBloomPx =
      settings.crosshairStyle === 'classic_dynamic' ? Math.min(34, spread * 340) : 0;

    renderCrosshair(ctx, w, h, settings, {
      dynamicBloomPx,
      hitMarkerTimer: this.hitMarkerTimer,
      hitMarkerHeadshot: this.hitMarkerIsHead,
      hitMarkerKill: this.hitMarkerIsKill,
    });

    if (this.hitMarkerTimer > 0 && this.hitMarkerIsHead) {
      ctx.save();
      ctx.strokeStyle = '#ffd700';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, 18, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }
}
