/**
 * Core constants for 3jsAim: Tactical Strike (Browser Tactical FPS)
 */

export const TEAM = {
  CT: 'CT',
  T: 'T',
  SPECTATOR: 'SPEC',
};

export const GAME_MODE = {
  COMPETITIVE: 'competitive',
  DEATHMATCH: 'deathmatch',
  ARMS_RACE: 'armsRace',
  AIM_RANGE: 'aimRange',
};

export const ROUND_PHASE = {
  WARMUP: 'warmup',
  FREEZE: 'freeze',
  LIVE: 'live',
  BOMB_PLANTED: 'bomb_planted',
  ROUND_END: 'round_end',
  HALFTIME: 'halftime',
  MATCH_END: 'match_end',
};

export const HITBOX_ZONE = {
  HEAD: 'head',
  CHEST: 'chest',
  STOMACH: 'stomach',
  LIMB: 'limb',
};

export const HITBOX_MULTIPLIER = {
  [HITBOX_ZONE.HEAD]: 4.0,
  [HITBOX_ZONE.CHEST]: 1.0,
  [HITBOX_ZONE.STOMACH]: 1.25,
  [HITBOX_ZONE.LIMB]: 0.75,
};

export const BOT_DIFFICULTY = {
  recruit: {
    id: 'recruit',
    name: 'Recruit',
    reactionMs: 580,
    aimSpread: 0.095,
    headshotChance: 0.05,
    burstLength: 3,
    moveAccuracy: 0.4,
    useUtility: false,
  },
  regular: {
    id: 'regular',
    name: 'Regular',
    reactionMs: 400,
    aimSpread: 0.062,
    headshotChance: 0.12,
    burstLength: 3,
    moveAccuracy: 0.56,
    useUtility: true,
  },
  veteran: {
    id: 'veteran',
    name: 'Veteran',
    reactionMs: 270,
    aimSpread: 0.046,
    headshotChance: 0.22,
    burstLength: 4,
    moveAccuracy: 0.72,
    useUtility: true,
  },
  elite: {
    id: 'elite',
    name: 'Elite',
    reactionMs: 180,
    aimSpread: 0.036,
    headshotChance: 0.34,
    burstLength: 4,
    moveAccuracy: 0.86,
    useUtility: true,
  },
};

export const PHYSICS = {
  GRAVITY: 23.0,
  EYE_HEIGHT_STAND: 1.68,
  EYE_HEIGHT_CROUCH: 1.18,
  PLAYER_HEIGHT_STAND: 1.85,
  PLAYER_HEIGHT_CROUCH: 1.32,
  PLAYER_RADIUS: 0.42,
  BASE_MAX_SPEED: 7.4, // 250 u/s reference scale (Talon Blade 1.12 => 280 u/s)
  SPEED_UNIT_SCALE: 250 / 7.4,
  JUMP_VELOCITY: 7.75,
  GROUND_ACCEL: 120.0,
  GROUND_FRICTION: 10.5,
  AIR_ACCEL: 38.0,
  AIR_WISH_CAP: 1.45,
  BHOP_MAX_SPEED_MULT: 1.44, // ~360 u/s skill-based bunny-hop soft ceiling
  JUMP_BUFFER_WINDOW: 0.095, // 95ms landing tap window for timed bunny hops
  WALK_SPEED_MULT: 0.52,
  CROUCH_SPEED_MULT: 0.36,
  STEP_HEIGHT: 0.52,
  BOOST_HEAD_HEIGHT_CROUCH: 1.12,
  BOOST_HEAD_HEIGHT_STAND: 1.72,
  BOOST_HEAD_RADIUS: 0.72,
  BOOST_LAND_TOLERANCE: 0.24,
  BOOST_UNCROUCH_RATE: 14,
};

export const ECONOMY = {
  START_MONEY: 800,
  MAX_MONEY: 16000,
  WIN_ELIMINATION: 3250,
  WIN_BOMB_EXPLODED: 3500,
  WIN_BOMB_DEFUSED: 3500,
  WIN_TIME_EXPIRED: 3250,
  LOSS_BASE: 1400,
  LOSS_INCREMENT: 500,
  LOSS_MAX_BONUS_LEVEL: 4, // 1400, 1900, 2400, 2900, 3400
  PLANT_BONUS: 300,
  DEFUSE_BONUS: 300,
  BOMB_PLANT_LOSS_BONUS: 800, // T team bonus when bomb was planted in a lost round
  KEVLAR_PRICE: 650,
  HELMET_PRICE: 350, // upgrade from vest; full vest+helmet = 1000
  FULL_ARMOR_PRICE: 1000,
  DEFUSE_KIT_PRICE: 400,
};

export const BOMB_CONFIG = {
  PLANT_TIME: 3.2,
  DEFUSE_TIME: 10.0,
  DEFUSE_KIT_TIME: 5.0,
  FUSE_TIME: 40.0,
  EXPLOSION_RADIUS: 24.0,
  MAX_EXPLOSION_DAMAGE: 420,
};

export const WEAPON_SKINS = [
  {
    id: 'standard',
    name: 'Factory Standard',
    xpRequired: 0,
    primaryColor: '#2d3138',
    accentColor: '#4c525e',
    woodColor: '#7a4b2a',
    metalness: 0.55,
    roughness: 0.45,
    emissive: '#000000',
  },
  {
    id: 'vanguard',
    name: 'Solar Vanguard',
    xpRequired: 0,
    primaryColor: '#f2f4f8',
    accentColor: '#ff6b1a',
    woodColor: '#1b1f27',
    metalness: 0.25,
    roughness: 0.32,
    emissive: '#220b00',
  },
  {
    id: 'desert_tiger',
    name: 'Desert Tiger',
    xpRequired: 0,
    primaryColor: '#c9a66b',
    accentColor: '#5c4223',
    woodColor: '#8d6639',
    metalness: 0.35,
    roughness: 0.55,
    emissive: '#000000',
  },
  {
    id: 'neon_pulse',
    name: 'Neon Pulse',
    xpRequired: 0,
    primaryColor: '#191433',
    accentColor: '#00f0ff',
    woodColor: '#ff1f8f',
    metalness: 0.65,
    roughness: 0.25,
    emissive: '#081b26',
  },
  {
    id: 'carbon_stealth',
    name: 'Carbon Ops',
    xpRequired: 0,
    primaryColor: '#14171d',
    accentColor: '#2a3340',
    woodColor: '#0d0f13',
    metalness: 0.85,
    roughness: 0.22,
    emissive: '#000000',
  },
  {
    id: 'dragon_gold',
    name: 'Dragon Sovereign',
    xpRequired: 0,
    primaryColor: '#d4a72c',
    accentColor: '#8b1e1e',
    woodColor: '#3a220b',
    metalness: 0.9,
    roughness: 0.18,
    emissive: '#261700',
  },
];

export const BOT_NAMES = {
  CT: ['Maverick', 'Kestrel', 'Odin', 'Valkyrie', 'Clarence', 'Apex', 'Ranger', 'Sentinel'],
  T: ['Vitaliy', 'Viper', 'Ghost', 'Phoenix', 'Sniper', 'Reaper', 'Banshee', 'Cobra'],
};

export const RADIO_COMMANDS = [
  { key: '1', id: 'go_a', label: 'Attack / Hold Site A', text: 'Roger — heading to Site A!' },
  { key: '2', id: 'go_b', label: 'Attack / Hold Site B', text: 'Copy that — moving to Site B!' },
  { key: '3', id: 'follow', label: 'Follow Me', text: 'Right behind you, lead the way.' },
  { key: '4', id: 'hold', label: 'Hold This Position', text: 'Holding position here.' },
  { key: '5', id: 'backup', label: 'Need Backup!', text: 'Backup incoming, hold tight!' },
];

export const STORAGE_KEYS = {
  SETTINGS: '3jsAim_cs_settings',
  CAREER: '3jsAim_cs_career',
  SKIN: '3jsAim_cs_skin',
  CALLSIGN: '3jsAim_cs_callsign',
};

export const DEFAULT_CS_SETTINGS = {
  sensitivity: 0.0022,
  zoomSensitivity: 0.55,
  volume: 0.78,
  voiceAnnouncer: true,
  fov: 80,
  crosshairStyle: 'classic_dynamic', // classic_dynamic, classic_static, dot, t_shape
  crosshairColor: '#00ff66',
  crosshairSize: 8,
  crosshairGap: 4,
  crosshairThickness: 2,
  crosshairDot: false,
  crosshairOutline: true,
  crosshairOpacity: 1.0,
  leftHanded: false,
  showFps: true,
  graphicsQuality: 'ultra', // 'ultra' | 'high' | 'performance'
  shadows: true,
  colorblindMode: 'off',
};
