import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GAME_MODE, ROUND_PHASE, STORAGE_KEYS, TEAM, WEAPON_SKINS } from '@/cs/constants.js';
import { CSGame } from '@/cs/CSGame.js';
import { HUDManager } from '@/cs/ui/HUDManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../../..');

function createEl(tag, attrs = {}, text = '') {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, v);
  }
  if (text) {
    node.textContent = text;
  }
  return node;
}

function buildArmoryCallsignChatDom() {
  document.body.textContent = '';

  // Armory DOM
  const armoryTab = createEl('div', { id: 'tab-armory' });
  const careerXpBadge = createEl('span', { id: 'careerXpBadge' });
  const skinGrid = createEl('div', { id: 'skinGrid', class: 'skin-grid' });
  armoryTab.append(careerXpBadge, skinGrid);

  // Unified Callsign inputs (Main Menu, LAN Hub, Active Lobby, Pause Menu)
  const menuCallsignInput = createEl('input', {
    id: 'menuCallsignInput',
    type: 'text',
    value: 'Player',
    maxlength: '16',
  });
  const lanNameInput = createEl('input', {
    id: 'lanNameInput',
    type: 'text',
    value: 'Player',
    maxlength: '16',
  });
  const lobbyPlayerNameInput = createEl('input', {
    id: 'lobbyPlayerNameInput',
    type: 'text',
    value: 'Player',
    maxlength: '16',
  });
  const pauseMenu = createEl('div', { id: 'pauseMenu', class: 'hidden' });
  const pauseNameInput = createEl('input', {
    id: 'pauseNameInput',
    type: 'text',
    value: 'Player',
    maxlength: '16',
  });
  const pauseSaveNameBtn = createEl(
    'button',
    { id: 'pauseSaveNameBtn', type: 'button' },
    'Update Name'
  );
  pauseMenu.append(pauseNameInput, pauseSaveNameBtn);

  // In-game chat DOM
  const ingameChatWrap = createEl('div', { id: 'ingameChatWrap', class: 'ingame-chat-wrap' });
  const ingameChatMessages = createEl('div', {
    id: 'ingameChatMessages',
    class: 'ingame-chat-messages',
  });
  const ingameChatKeyHint = createEl(
    'div',
    { id: 'ingameChatKeyHint', class: 'ingame-chat-key-hint' },
    '[Y] Chat • [U] Team • [/] Cmd'
  );
  const ingameChatInputRow = createEl('div', {
    id: 'ingameChatInputRow',
    class: 'ingame-chat-input-row hidden',
  });
  const ingameChatChannelBadge = createEl(
    'span',
    { id: 'ingameChatChannelBadge', class: 'ingame-chat-channel is-all' },
    'ALL'
  );
  const ingameChatInput = createEl('input', {
    id: 'ingameChatInput',
    class: 'ingame-chat-input',
    type: 'text',
    maxlength: '160',
  });
  ingameChatInputRow.append(ingameChatChannelBadge, ingameChatInput);
  ingameChatWrap.append(ingameChatMessages, ingameChatKeyHint, ingameChatInputRow);

  // Scoreboard DOM
  const scoreboard = createEl('div', { id: 'scoreboard', class: 'hidden' });
  const sbTitle = createEl('h3', { id: 'sbTitle' });
  const sbCtRows = createEl('tbody', { id: 'sbCtRows' });
  const sbTRows = createEl('tbody', { id: 'sbTRows' });
  scoreboard.append(sbTitle, sbCtRows, sbTRows);

  document.body.append(
    armoryTab,
    menuCallsignInput,
    lanNameInput,
    lobbyPlayerNameInput,
    pauseMenu,
    ingameChatWrap,
    scoreboard
  );
}

function createHud(overrides = {}) {
  return new HUDManager({
    onSelectMode: vi.fn(),
    onSelectMap: vi.fn(),
    onSelectTeam: vi.fn(),
    onSelectDifficulty: vi.fn(),
    onSelectMR: vi.fn(),
    onStartGame: vi.fn(),
    onResumeGame: vi.fn(),
    onQuitToMenu: vi.fn(),
    onBuyItem: vi.fn(),
    onAutobuy: vi.fn(),
    onRebuy: vi.fn(),
    onRequestPointerLock: vi.fn(),
    onSelectSkin: vi.fn(),
    onSettingChange: vi.fn(),
    onChangeCallsign: vi.fn(),
    onGameChatSubmit: vi.fn(),
    onGameChatClose: vi.fn(),
    ...overrides,
  });
}

describe('Armory Unlocks & Constants Contract', () => {
  beforeEach(() => {
    buildArmoryCallsignChatDom();
    localStorage.clear();
  });

  it('sets xpRequired === 0 on all 6 WEAPON_SKINS and defines STORAGE_KEYS.CALLSIGN', () => {
    expect(WEAPON_SKINS).toHaveLength(6);
    for (const skin of WEAPON_SKINS) {
      expect(skin.xpRequired).toBe(0);
    }
    expect(STORAGE_KEYS.CALLSIGN).toBe('3jsAim_cs_callsign');
  });

  it('HUDManager.renderArmory unlocks and equips all 6 finishes at 0 XP with 0 .locked cards', () => {
    let activeSkinId = 'standard';
    const onSelectSkin = vi.fn((skinId) => {
      activeSkinId = skinId;
    });
    const hud = createHud({ onSelectSkin });

    hud.renderArmory({ xp: 0, matches: 3, kills: 14, headshots: 6 }, activeSkinId);

    const grid = document.getElementById('skinGrid');
    const cards = Array.from(grid.querySelectorAll('.skin-card'));
    expect(cards).toHaveLength(6);
    expect(grid.querySelectorAll('.skin-card.locked')).toHaveLength(0);

    // Career summary displays Matches/Kills/HS without gating finishes
    expect(document.getElementById('careerXpBadge').textContent).toContain('Matches: 3');
    expect(document.getElementById('careerXpBadge').textContent).toContain('Kills: 14');
    expect(document.getElementById('careerXpBadge').textContent).toContain('HS: 6');

    // Standard is equipped; all remaining 5 are immediately equippable
    expect(cards[0].classList.contains('active')).toBe(true);
    expect(cards[0].querySelector('.choice-desc').textContent).toBe('EQUIPPED');
    for (let i = 1; i < cards.length; i++) {
      expect(cards[i].classList.contains('locked')).toBe(false);
      expect(cards[i].querySelector('.choice-desc').textContent).toBe('Click to Equip');
    }

    // Clicking every single finish (including Dragon Sovereign) works at 0 XP!
    for (let i = 0; i < WEAPON_SKINS.length; i++) {
      cards[i].click();
      expect(onSelectSkin).toHaveBeenLastCalledWith(WEAPON_SKINS[i].id);
    }

    hud.renderArmory({ xp: 0, matches: 3, kills: 14, headshots: 6 }, 'dragon_gold');
    const updatedCards = Array.from(grid.querySelectorAll('.skin-card'));
    const dragonCard = updatedCards.find((c) => c.dataset.skinId === 'dragon_gold');
    expect(dragonCard.classList.contains('active')).toBe(true);
    expect(dragonCard.querySelector('.choice-desc').textContent).toBe('EQUIPPED');
    expect(grid.querySelectorAll('.skin-card.locked')).toHaveLength(0);
  });

  it('index.html exposes updated Armory label, all callsign inputs, pause keybind strip, and chat key hint', () => {
    const html = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
    expect(html).toContain('Weapon Finishes — All Unlocked');
    expect(html).not.toContain('Unlocked via Gameplay XP');
    expect(html).toContain('id="menuCallsignInput"');
    expect(html).toContain('id="lanNameInput"');
    expect(html).toContain('id="lobbyPlayerNameInput"');
    expect(html).toContain('id="pauseNameInput"');
    expect(html).toContain('id="pauseSaveNameBtn"');
    expect(html).toContain('Update Name');
    expect(html).toContain('Chat: [Y] All • [U] Team • [/] Vote &amp; /name');
    expect(html).toContain('id="ingameChatKeyHint"');
    expect(html).toContain('[Y] Chat • [U] Team • [/] Cmd');
  });
});

describe('Unified Callsign Sync, Persistence & /name Slash Command', () => {
  beforeEach(() => {
    buildArmoryCallsignChatDom();
    localStorage.clear();
  });

  it('syncs callsign across #menuCallsignInput, #lanNameInput, #lobbyPlayerNameInput, and #pauseNameInput', () => {
    const onChangeCallsign = vi.fn();
    const hud = createHud({ onChangeCallsign });

    const menuInp = document.getElementById('menuCallsignInput');
    const lanInp = document.getElementById('lanNameInput');
    const lobbyInp = document.getElementById('lobbyPlayerNameInput');
    const pauseInp = document.getElementById('pauseNameInput');
    const pauseBtn = document.getElementById('pauseSaveNameBtn');

    // Programmatic setCallsign mirrors everywhere
    hud.setCallsign('Kestrel');
    expect(menuInp.value).toBe('Kestrel');
    expect(lanInp.value).toBe('Kestrel');
    expect(lobbyInp.value).toBe('Kestrel');
    expect(pauseInp.value).toBe('Kestrel');

    // Editing menuCallsignInput updates all inputs & fires onChangeCallsign
    menuInp.value = '  Viper   One  ';
    menuInp.dispatchEvent(new Event('change'));
    expect(onChangeCallsign).toHaveBeenLastCalledWith('Viper One');
    expect(menuInp.value).toBe('Viper One');
    expect(lanInp.value).toBe('Viper One');
    expect(lobbyInp.value).toBe('Viper One');
    expect(pauseInp.value).toBe('Viper One');

    // Editing lobbyPlayerNameInput + Enter commits & syncs everywhere
    lobbyInp.value = 'NovaStrike';
    lobbyInp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onChangeCallsign).toHaveBeenLastCalledWith('NovaStrike');
    expect(menuInp.value).toBe('NovaStrike');
    expect(lanInp.value).toBe('NovaStrike');
    expect(pauseInp.value).toBe('NovaStrike');

    // Editing pauseNameInput + clicking Update Name button commits, syncs & flashes button
    pauseInp.value = 'SuperLongCallsignBeyondSixteenChars';
    pauseBtn.click();
    expect(onChangeCallsign).toHaveBeenLastCalledWith('SuperLongCallsig');
    expect(menuInp.value).toBe('SuperLongCallsig');
    expect(lanInp.value).toBe('SuperLongCallsig');
    expect(lobbyInp.value).toBe('SuperLongCallsig');
    expect(pauseInp.value).toBe('SuperLongCallsig');
    expect(pauseBtn.textContent).toBe('Updated!');
  });

  it('CSGame._setPlayerCallsign persists to localStorage, syncs HUD, sends lan.setProfile, and refreshes scoreboard', () => {
    const hud = createHud();
    hud.setScoreboardOpen(true);

    const mockGame = {
      isLanMatch: true,
      isSpectator: false,
      player: {
        id: 'player',
        name: 'Player',
        team: TEAM.CT,
        alive: true,
        kills: 2,
        deaths: 1,
        damageDealt: 180,
        headshots: 1,
        mvps: 0,
        money: 2400,
      },
      bots: { bots: [] },
      match: { roundNumber: 2, score: { [TEAM.CT]: 1, [TEAM.T]: 0 } },
      mapBuilder: { currentMap: { displayName: 'Sandstorm' } },
      lanPlayerStats: new Map([
        ['p_local', { id: 'p_local', name: 'Player', team: TEAM.CT, kills: 2, deaths: 1 }],
      ]),
      lan: {
        connected: true,
        localId: 'p_local',
        lobbyState: { players: [{ id: 'p_local', name: 'Player', team: TEAM.CT }] },
        peers: new Map(),
        setProfile: vi.fn(),
      },
      hud,
    };

    const result = CSGame.prototype._setPlayerCallsign.call(mockGame, '  Phantom\u0007Ace  ');
    expect(result).toBe('PhantomAce');
    expect(mockGame.player.name).toBe('PhantomAce');
    expect(localStorage.getItem(STORAGE_KEYS.CALLSIGN)).toBe('PhantomAce');
    expect(CSGame.prototype._loadCallsign.call(mockGame)).toBe('PhantomAce');
    expect(document.getElementById('menuCallsignInput').value).toBe('PhantomAce');
    expect(document.getElementById('lanNameInput').value).toBe('PhantomAce');
    expect(document.getElementById('lobbyPlayerNameInput').value).toBe('PhantomAce');
    expect(document.getElementById('pauseNameInput').value).toBe('PhantomAce');
    expect(mockGame.lan.setProfile).toHaveBeenCalledWith('PhantomAce');
    expect(mockGame.lanPlayerStats.get('p_local').name).toBe('PhantomAce');
    expect(document.getElementById('sbCtRows').textContent).toContain('PhantomAce');
  });

  it('CSGame._handleGameChatSubmit handles /name and /nick in BOTH solo and connected matches', () => {
    const hud = createHud();

    // 1. Solo mode: /name NewHero updates local player, localStorage, inputs, and shows system chat confirmation
    const soloGame = {
      isLanMatch: false,
      player: {
        id: 'player',
        name: 'Player',
        team: TEAM.CT,
        alive: true,
        kills: 0,
        deaths: 0,
        damageDealt: 0,
        headshots: 0,
        mvps: 0,
        money: 800,
      },
      lan: { connected: false, sendGameChat: vi.fn(), setProfile: vi.fn() },
      hud,
    };

    CSGame.prototype._handleGameChatSubmit.call(soloGame, '/name NewHero', 'all');
    expect(soloGame.player.name).toBe('NewHero');
    expect(localStorage.getItem(STORAGE_KEYS.CALLSIGN)).toBe('NewHero');
    expect(document.getElementById('menuCallsignInput').value).toBe('NewHero');
    expect(document.getElementById('pauseNameInput').value).toBe('NewHero');
    expect(soloGame.lan.sendGameChat).not.toHaveBeenCalled();
    expect(document.getElementById('ingameChatMessages').textContent).toContain(
      'Player changed callsign to NewHero'
    );

    // /nick alias also works in solo play
    CSGame.prototype._handleGameChatSubmit.call(soloGame, '/nick GhostWolf', 'all');
    expect(soloGame.player.name).toBe('GhostWolf');
    expect(localStorage.getItem(STORAGE_KEYS.CALLSIGN)).toBe('GhostWolf');

    // Empty /name prints usage error and keeps current callsign unchanged
    CSGame.prototype._handleGameChatSubmit.call(soloGame, '/name   ', 'all');
    expect(soloGame.player.name).toBe('GhostWolf');
    expect(document.getElementById('ingameChatMessages').textContent).toContain(
      'Usage: /name <Callsign>'
    );

    // 2. Connected LAN/Dedicated mode: updates local state immediately AND forwards /name to server
    const lanGame = {
      isLanMatch: true,
      player: {
        id: 'player',
        name: 'GhostWolf',
        team: TEAM.T,
        alive: true,
        kills: 0,
        deaths: 0,
        damageDealt: 0,
        headshots: 0,
        mvps: 0,
        money: 800,
      },
      lan: { connected: true, localId: 'p_7', sendGameChat: vi.fn(), setProfile: vi.fn() },
      hud,
    };

    CSGame.prototype._handleGameChatSubmit.call(lanGame, '/name NewHero', 'team');
    expect(lanGame.player.name).toBe('NewHero');
    expect(localStorage.getItem(STORAGE_KEYS.CALLSIGN)).toBe('NewHero');
    expect(document.getElementById('lobbyPlayerNameInput').value).toBe('NewHero');
    expect(lanGame.lan.sendGameChat).toHaveBeenCalledWith('/name NewHero', 'all');
    // Does not send redundant set_profile because server handles /name in game_chat
    expect(lanGame.lan.setProfile).not.toHaveBeenCalled();
  });
});

describe('Rock-Solid In-Game Chat Focus, Discoverability & Submission', () => {
  beforeEach(() => {
    buildArmoryCallsignChatDom();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('openGameChat("all", ""), openGameChat("team", ""), and openGameChat("all", "/") show input, set badge/value, retry focus, and submit on Enter', () => {
    const onGameChatSubmit = vi.fn();
    const onGameChatClose = vi.fn();
    const hud = createHud({ onGameChatSubmit, onGameChatClose });

    const wrap = document.getElementById('ingameChatWrap');
    const row = document.getElementById('ingameChatInputRow');
    const badge = document.getElementById('ingameChatChannelBadge');
    const input = document.getElementById('ingameChatInput');
    const keyHint = document.getElementById('ingameChatKeyHint');

    const focusSpy = vi.spyOn(input, 'focus');

    // Initially idle: subtle key hint visible, input row hidden
    expect(keyHint.classList.contains('is-hidden')).toBe(false);
    expect(row.classList.contains('hidden')).toBe(true);

    // 1. All chat ('all', '')
    hud.openGameChat('all', '');
    expect(hud.isGameChatOpen).toBe(true);
    expect(wrap.classList.contains('is-open')).toBe(true);
    expect(row.classList.contains('hidden')).toBe(false);
    expect(keyHint.classList.contains('is-hidden')).toBe(true);
    expect(badge.textContent).toBe('ALL');
    expect(badge.classList.contains('is-all')).toBe(true);
    expect(input.value).toBe('');
    expect(focusSpy).toHaveBeenCalled();

    // Advance past 30ms pointer-lock exit focus retry -> focus re-applied!
    const callsBeforeRetry = focusSpy.mock.calls.length;
    vi.advanceTimersByTime(35);
    expect(focusSpy.mock.calls.length).toBeGreaterThan(callsBeforeRetry);

    input.value = 'Rush B!';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onGameChatSubmit).toHaveBeenLastCalledWith('Rush B!', 'all');
    expect(hud.isGameChatOpen).toBe(false);
    expect(row.classList.contains('hidden')).toBe(true);
    expect(onGameChatClose).toHaveBeenCalledTimes(1);

    // 2. Team chat ('team', '')
    hud.openGameChat('team', '');
    expect(badge.textContent).toBe('TEAM');
    expect(badge.classList.contains('is-team')).toBe(true);
    expect(input.value).toBe('');
    input.value = 'Watch mid';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onGameChatSubmit).toHaveBeenLastCalledWith('Watch mid', 'team');
    expect(hud.isGameChatOpen).toBe(false);

    // 3. Slash command chat ('all', '/')
    hud.openGameChat('all', '/');
    expect(badge.textContent).toBe('CMD');
    expect(badge.classList.contains('is-cmd')).toBe(true);
    expect(input.value).toBe('/');
    input.value = '/name Viper';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onGameChatSubmit).toHaveBeenLastCalledWith('/name Viper', 'cmd');
    expect(hud.isGameChatOpen).toBe(false);

    // Key hint hides while recent chat messages are visible, then returns when cleared
    hud.addGameChatMessage({ fromName: 'Viper', team: TEAM.CT, text: 'Ready!' });
    expect(keyHint.classList.contains('is-hidden')).toBe(true);
    hud.clearGameChat();
    expect(keyHint.classList.contains('is-hidden')).toBe(false);

    // Closing chat immediately cancels pending rAF + 30ms focus retries so closed chat never steals focus
    hud.openGameChat('all', '');
    hud.closeGameChat();
    const callsAfterClose = focusSpy.mock.calls.length;
    vi.advanceTimersByTime(50);
    expect(focusSpy.mock.calls.length).toBe(callsAfterClose);
  });

  it('CSGame._handleKeyDown opens chat BEFORE exitPointerLock and closes open chat on Escape', () => {
    const order = [];
    const originalExit = document.exitPointerLock;
    const prevPle = document.pointerLockElement;

    document.pointerLockElement = document.body;
    document.exitPointerLock = vi.fn(() => {
      order.push('exitPointerLock');
    });

    try {
      const mockGame = {
        state: 'playing',
        selectedMode: GAME_MODE.COMPETITIVE,
        match: { phase: ROUND_PHASE.LIVE, isBuyAllowed: () => false },
        player: { alive: true, team: TEAM.CT },
        playerCtrl: { keys: { forward: true } },
        weapons: { setTrigger: vi.fn() },
        hud: {
          buyMenuOpen: false,
          radioMenuOpen: true,
          isGameChatOpen: false,
          setRadioMenuOpen: vi.fn(),
          openGameChat: vi.fn(function () {
            order.push('openGameChat');
            this.isGameChatOpen = true;
          }),
          closeGameChat: vi.fn(function () {
            this.isGameChatOpen = false;
          }),
        },
        _clearMovementKeys: CSGame.prototype._clearMovementKeys,
      };

      CSGame.prototype._handleKeyDown.call(mockGame, {
        code: 'KeyY',
        preventDefault: vi.fn(),
      });
      expect(order).toEqual(['openGameChat', 'exitPointerLock']);
      expect(mockGame.hud.setRadioMenuOpen).toHaveBeenCalledWith(false);
      expect(mockGame.hud.openGameChat).toHaveBeenCalledWith('all', '');

      // Pressing Escape while chat is open closes chat cleanly even if input lost focus
      CSGame.prototype._handleKeyDown.call(mockGame, {
        code: 'Escape',
        key: 'Escape',
        preventDefault: vi.fn(),
      });
      expect(mockGame.hud.closeGameChat).toHaveBeenCalledTimes(1);
      expect(mockGame.hud.isGameChatOpen).toBe(false);
    } finally {
      document.pointerLockElement = prevPle;
      document.exitPointerLock = originalExit;
    }
  });
});
