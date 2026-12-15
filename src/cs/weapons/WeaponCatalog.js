/**
 * Tactical FPS Weapon Catalog
 * Includes spray patterns, armor penetration, damage falloff, prices, kill rewards, and movement speeds.
 */

import { HITBOX_MULTIPLIER, HITBOX_ZONE, TEAM } from '../constants.js';

export const WEAPON_SLOT = {
  PRIMARY: 1,
  SECONDARY: 2,
  MELEE: 3,
  GRENADE: 4,
  BOMB: 5,
};

export const WEAPON_CATEGORY = {
  PISTOL: 'pistols',
  SMG: 'smgs',
  HEAVY: 'heavy',
  RIFLE: 'rifles',
  MELEE: 'melee',
  GRENADE: 'grenades',
  BOMB: 'bomb',
};

/**
 * Generates a T-shaped tactical spray pattern (array of [pitchDeg, yawDeg] per bullet)
 * @param {number} count
 * @param {number} verticalScale
 * @param {number} horizontalScale
 * @returns {Array<[number, number]>}
 */
function buildSprayPattern(count, verticalScale, horizontalScale, seed = 1) {
  const pattern = [];
  for (let i = 0; i < count; i++) {
    if (i === 0) {
      pattern.push([0, 0]);
      continue;
    }
    const t = i / count;
    // First ~8 bullets climb steeply; then flatten out and sweep left/right/left
    const climb = i < 8 ? 1.0 - (i / 10) * 0.2 : Math.max(0.08, 0.35 - t * 0.25);
    const pitch = climb * verticalScale;
    let yaw = 0;
    if (i >= 4 && i < 11) {
      yaw = (0.35 + (i - 4) * 0.14) * horizontalScale * (seed % 2 === 0 ? -1 : 1);
    } else if (i >= 11 && i < 20) {
      yaw = (-0.85 - Math.sin((i - 11) * 0.4) * 0.35) * horizontalScale * (seed % 2 === 0 ? -1 : 1);
    } else if (i >= 20) {
      yaw = Math.sin(i * 0.65) * 0.9 * horizontalScale;
    } else {
      yaw = (i % 2 === 0 ? 0.12 : -0.1) * horizontalScale;
    }
    pattern.push([Number(pitch.toFixed(3)), Number(yaw.toFixed(3))]);
  }
  return pattern;
}

export const WEAPONS = {
  // ======================== MELEE ========================
  knife: {
    id: 'knife',
    name: 'Talon Blade',
    shortName: 'TALON',
    slot: WEAPON_SLOT.MELEE,
    category: WEAPON_CATEGORY.MELEE,
    team: 'BOTH',
    price: 0,
    killReward: 1500,
    damage: 45,
    altDamage: 70,
    backstabDamage: 185,
    armorPenetration: 0.9,
    fireRate: 330,
    altFireRate: 780,
    automatic: true,
    range: 2.85,
    altRange: 2.65,
    clipSize: 0,
    reserveAmmo: 0,
    reloadTime: 0,
    moveSpeedRatio: 1.12, // 280 u/s (fastest movement speed!)
    baseSpread: 0,
    moveSpread: 0,
    recoilRecovery: 10,
    sprayPattern: [[0, 0]],
    wallPenetration: 0,
    soundProfile: 'knife',
    description: 'Fastest movement speed (280 u/s). Right-click for heavy stab. Press F to spin!',
  },

  // ======================== PISTOLS ========================
  usps: {
    id: 'usps',
    name: 'Spectre-9S',
    shortName: 'SPEC-9S',
    slot: WEAPON_SLOT.SECONDARY,
    category: WEAPON_CATEGORY.PISTOL,
    team: TEAM.CT,
    price: 200,
    killReward: 300,
    damage: 35,
    armorPenetration: 0.505,
    fireRate: 170,
    automatic: false,
    range: 85,
    rangeModifier: 0.91,
    clipSize: 12,
    reserveAmmo: 24,
    reloadTime: 2.1,
    moveSpeedRatio: 0.96, // 240 u/s
    baseSpread: 0.004,
    moveSpread: 0.025,
    crouchMult: 0.65,
    recoilKick: 0.018,
    recoilRecovery: 6.5,
    sprayPattern: buildSprayPattern(12, 0.95, 0.35, 1),
    wallPenetration: 0.3,
    suppressed: true,
    soundProfile: 'usps',
    description: 'Suppressed Defender starter pistol. Pinpoint accuracy and crisp headshots.',
  },

  glock: {
    id: 'glock',
    name: 'Viper-18',
    shortName: 'VIPER-18',
    slot: WEAPON_SLOT.SECONDARY,
    category: WEAPON_CATEGORY.PISTOL,
    team: TEAM.T,
    price: 200,
    killReward: 300,
    damage: 30,
    armorPenetration: 0.47,
    fireRate: 150,
    automatic: false,
    hasBurstMode: true,
    range: 75,
    rangeModifier: 0.85,
    clipSize: 20,
    reserveAmmo: 120,
    reloadTime: 2.2,
    moveSpeedRatio: 0.96,
    baseSpread: 0.006,
    moveSpread: 0.018,
    crouchMult: 0.7,
    recoilKick: 0.014,
    recoilRecovery: 7.5,
    sprayPattern: buildSprayPattern(20, 0.8, 0.4, 2),
    wallPenetration: 0.25,
    soundProfile: 'glock',
    description: 'High-capacity Striker pistol with right-click 3-round burst fire.',
  },

  p250: {
    id: 'p250',
    name: 'Kestrel .40',
    shortName: 'KESTREL',
    slot: WEAPON_SLOT.SECONDARY,
    category: WEAPON_CATEGORY.PISTOL,
    team: 'BOTH',
    price: 300,
    killReward: 300,
    damage: 38,
    armorPenetration: 0.64,
    fireRate: 155,
    automatic: false,
    range: 80,
    rangeModifier: 0.88,
    clipSize: 13,
    reserveAmmo: 26,
    reloadTime: 2.2,
    moveSpeedRatio: 0.96,
    baseSpread: 0.0055,
    moveSpread: 0.024,
    crouchMult: 0.68,
    recoilKick: 0.021,
    recoilRecovery: 6.2,
    sprayPattern: buildSprayPattern(13, 1.15, 0.45, 3),
    wallPenetration: 0.35,
    soundProfile: 'p250',
    description: 'Eco-round armor-piercing sidearm with strong close-range punch.',
  },

  deagle: {
    id: 'deagle',
    name: 'Monarch .50',
    shortName: 'MONARCH',
    slot: WEAPON_SLOT.SECONDARY,
    category: WEAPON_CATEGORY.PISTOL,
    team: 'BOTH',
    price: 700,
    killReward: 300,
    damage: 53,
    armorPenetration: 0.932,
    fireRate: 267,
    automatic: false,
    range: 110,
    rangeModifier: 0.85,
    clipSize: 7,
    reserveAmmo: 35,
    reloadTime: 2.2,
    moveSpeedRatio: 0.92, // 230 u/s
    baseSpread: 0.0035,
    moveSpread: 0.068,
    crouchMult: 0.55,
    recoilKick: 0.055,
    recoilRecovery: 3.1,
    sprayPattern: buildSprayPattern(7, 2.8, 0.95, 1),
    wallPenetration: 0.72,
    soundProfile: 'deagle',
    description: 'Heavy .50 caliber hand cannon. Lethal 1-tap headshot at any range.',
  },

  // ======================== SMGs & HEAVY ========================
  mp9: {
    id: 'mp9',
    name: 'Wasp-9',
    shortName: 'WASP-9',
    slot: WEAPON_SLOT.PRIMARY,
    category: WEAPON_CATEGORY.SMG,
    team: TEAM.CT,
    price: 1250,
    killReward: 600,
    damage: 26,
    armorPenetration: 0.6,
    fireRate: 70, // 857 RPM
    automatic: true,
    range: 65,
    rangeModifier: 0.87,
    clipSize: 30,
    reserveAmmo: 120,
    reloadTime: 2.1,
    moveSpeedRatio: 0.96,
    baseSpread: 0.011,
    moveSpread: 0.022,
    crouchMult: 0.7,
    recoilKick: 0.013,
    recoilRecovery: 7.0,
    sprayPattern: buildSprayPattern(30, 0.88, 0.68, 2),
    wallPenetration: 0.32,
    soundProfile: 'smg',
    description: 'Blistering fire rate and $600 kill reward for anti-eco pushes.',
  },

  mac10: {
    id: 'mac10',
    name: 'Rattler-10',
    shortName: 'RATTLER',
    slot: WEAPON_SLOT.PRIMARY,
    category: WEAPON_CATEGORY.SMG,
    team: TEAM.T,
    price: 1050,
    killReward: 600,
    damage: 29,
    armorPenetration: 0.575,
    fireRate: 75, // 800 RPM
    automatic: true,
    range: 60,
    rangeModifier: 0.82,
    clipSize: 30,
    reserveAmmo: 100,
    reloadTime: 2.5,
    moveSpeedRatio: 0.96,
    baseSpread: 0.013,
    moveSpread: 0.024,
    crouchMult: 0.72,
    recoilKick: 0.015,
    recoilRecovery: 6.8,
    sprayPattern: buildSprayPattern(30, 0.92, 0.78, 1),
    wallPenetration: 0.3,
    soundProfile: 'smg',
    description: 'Compact run-and-gun SMG built for B-tunnel rushes. $600/kill.',
  },

  p90: {
    id: 'p90',
    name: 'PDW-50',
    shortName: 'PDW-50',
    slot: WEAPON_SLOT.PRIMARY,
    category: WEAPON_CATEGORY.SMG,
    team: 'BOTH',
    price: 2350,
    killReward: 300,
    damage: 26,
    armorPenetration: 0.69,
    fireRate: 70,
    automatic: true,
    range: 70,
    rangeModifier: 0.86,
    clipSize: 50,
    reserveAmmo: 100,
    reloadTime: 3.1,
    moveSpeedRatio: 0.92,
    baseSpread: 0.012,
    moveSpread: 0.02,
    crouchMult: 0.72,
    recoilKick: 0.014,
    recoilRecovery: 6.4,
    sprayPattern: buildSprayPattern(50, 0.82, 0.72, 3),
    wallPenetration: 0.38,
    soundProfile: 'p90',
    description: '50-round high-velocity shredder with strong armor penetration.',
  },

  nova: {
    id: 'nova',
    name: 'Breacher 12G',
    shortName: 'BREACHER',
    slot: WEAPON_SLOT.PRIMARY,
    category: WEAPON_CATEGORY.HEAVY,
    team: 'BOTH',
    price: 1050,
    killReward: 900,
    damage: 26, // per pellet x 8
    pellets: 8,
    pelletSpread: 0.055,
    isPumpAction: true,
    boltDuration: 0.62,
    armorPenetration: 0.5,
    fireRate: 880,
    automatic: false,
    range: 36,
    rangeModifier: 0.7,
    clipSize: 8,
    reserveAmmo: 32,
    reloadTime: 2.8,
    moveSpeedRatio: 0.88,
    baseSpread: 0.015,
    moveSpread: 0.03,
    crouchMult: 0.8,
    recoilKick: 0.065,
    recoilRecovery: 4.5,
    sprayPattern: buildSprayPattern(8, 2.2, 0.4, 1),
    wallPenetration: 0.15,
    soundProfile: 'shotgun',
    description: '8-pellet pump shotgun. Massive $900 kill bonus at close range.',
  },

  // ======================== RIFLES ========================
  famas: {
    id: 'famas',
    name: 'Valkyrie-B',
    shortName: 'VALKYRIE',
    slot: WEAPON_SLOT.PRIMARY,
    category: WEAPON_CATEGORY.RIFLE,
    team: TEAM.CT,
    price: 2050,
    killReward: 300,
    damage: 30,
    armorPenetration: 0.7,
    fireRate: 90,
    automatic: true,
    range: 100,
    rangeModifier: 0.96,
    clipSize: 25,
    reserveAmmo: 90,
    reloadTime: 3.0,
    moveSpeedRatio: 0.88,
    baseSpread: 0.006,
    moveSpread: 0.055,
    crouchMult: 0.65,
    recoilKick: 0.02,
    recoilRecovery: 5.5,
    sprayPattern: buildSprayPattern(25, 1.05, 0.75, 2),
    wallPenetration: 0.55,
    soundProfile: 'm4',
    description: 'Budget Defender rifle for force-buy rounds.',
  },

  galil: {
    id: 'galil',
    name: 'Nomad-556',
    shortName: 'NOMAD',
    slot: WEAPON_SLOT.PRIMARY,
    category: WEAPON_CATEGORY.RIFLE,
    team: TEAM.T,
    price: 1800,
    killReward: 300,
    damage: 30,
    armorPenetration: 0.775,
    fireRate: 90,
    automatic: true,
    range: 100,
    rangeModifier: 0.97,
    clipSize: 35,
    reserveAmmo: 90,
    reloadTime: 2.9,
    moveSpeedRatio: 0.86,
    baseSpread: 0.0065,
    moveSpread: 0.058,
    crouchMult: 0.65,
    recoilKick: 0.022,
    recoilRecovery: 5.4,
    sprayPattern: buildSprayPattern(35, 1.12, 0.85, 1),
    wallPenetration: 0.6,
    soundProfile: 'ak47',
    description: '35-round budget Striker assault rifle.',
  },

  ak47: {
    id: 'ak47',
    name: 'Korsak-47',
    shortName: 'KORSAK',
    slot: WEAPON_SLOT.PRIMARY,
    category: WEAPON_CATEGORY.RIFLE,
    team: TEAM.T,
    price: 2700,
    killReward: 300,
    damage: 36,
    armorPenetration: 0.775, // 36 * 4 * 0.775 = 111.6 -> 1-tap headshot vs helmet!
    fireRate: 100, // 600 RPM
    automatic: true,
    range: 120,
    rangeModifier: 0.98,
    clipSize: 30,
    reserveAmmo: 90,
    reloadTime: 2.45,
    moveSpeedRatio: 0.86, // 215 u/s
    baseSpread: 0.0045,
    moveSpread: 0.072,
    crouchMult: 0.58,
    recoilKick: 0.028,
    recoilRecovery: 4.8,
    sprayPattern: buildSprayPattern(30, 1.48, 1.05, 1),
    wallPenetration: 0.68,
    soundProfile: 'ak47',
    description: 'Heavy Striker assault rifle. 1-tap helmet headshot with signature T-spray.',
  },

  m4a4: {
    id: 'm4a4',
    name: 'Sentinel-4',
    shortName: 'SENTINEL',
    slot: WEAPON_SLOT.PRIMARY,
    category: WEAPON_CATEGORY.RIFLE,
    team: TEAM.CT,
    price: 3100,
    killReward: 300,
    damage: 33,
    armorPenetration: 0.7, // 33 * 4 * 0.7 = 92.4 -> dink + 1 body shot!
    fireRate: 90, // 666 RPM
    automatic: true,
    range: 115,
    rangeModifier: 0.97,
    clipSize: 30,
    reserveAmmo: 90,
    reloadTime: 2.8,
    moveSpeedRatio: 0.9, // 225 u/s
    baseSpread: 0.0038,
    moveSpread: 0.062,
    crouchMult: 0.58,
    recoilKick: 0.022,
    recoilRecovery: 5.6,
    sprayPattern: buildSprayPattern(30, 1.22, 0.82, 2),
    wallPenetration: 0.62,
    soundProfile: 'm4',
    description: 'High-RPM Defender main rifle with controllable recoil and 30-round mag.',
  },

  m4a1s: {
    id: 'm4a1s',
    name: 'Phantom-4S',
    shortName: 'PHANTOM',
    slot: WEAPON_SLOT.PRIMARY,
    category: WEAPON_CATEGORY.RIFLE,
    team: TEAM.CT,
    price: 2900,
    killReward: 300,
    damage: 38,
    armorPenetration: 0.7,
    fireRate: 100, // 600 RPM
    automatic: true,
    range: 115,
    rangeModifier: 0.94,
    clipSize: 20,
    reserveAmmo: 80,
    reloadTime: 2.75,
    moveSpeedRatio: 0.9,
    baseSpread: 0.0028,
    moveSpread: 0.055,
    crouchMult: 0.55,
    recoilKick: 0.017,
    recoilRecovery: 6.4,
    sprayPattern: buildSprayPattern(20, 0.98, 0.62, 2),
    wallPenetration: 0.6,
    suppressed: true,
    soundProfile: 'm4a1s',
    description: 'Suppressed Defender precision rifle with ultra-tight spray and zero tracers.',
  },

  ssg08: {
    id: 'ssg08',
    name: 'Ranger .308',
    shortName: 'RANGER',
    slot: WEAPON_SLOT.PRIMARY,
    category: WEAPON_CATEGORY.RIFLE,
    team: 'BOTH',
    price: 1700,
    killReward: 300,
    damage: 88,
    armorPenetration: 0.85,
    fireRate: 920,
    automatic: false,
    hasScope: true,
    isBoltAction: true,
    boltDuration: 0.92,
    zoomFovs: [38, 16],
    range: 180,
    rangeModifier: 0.98,
    clipSize: 10,
    reserveAmmo: 90,
    reloadTime: 3.1,
    moveSpeedRatio: 0.92, // 230 u/s (fast sniper!)
    baseSpread: 0.0008,
    unscopedSpread: 0.032,
    moveSpread: 0.025,
    crouchMult: 0.4,
    recoilKick: 0.055,
    recoilRecovery: 3.5,
    sprayPattern: buildSprayPattern(10, 2.2, 0.2, 1),
    wallPenetration: 0.82,
    soundProfile: 'scout',
    description: 'Lightweight bolt-action sniper. High mobility & jump-shot accuracy.',
  },

  awp: {
    id: 'awp',
    name: 'Apex .338',
    shortName: 'APEX .338',
    slot: WEAPON_SLOT.PRIMARY,
    category: WEAPON_CATEGORY.RIFLE,
    team: 'BOTH',
    price: 4750,
    killReward: 100,
    damage: 115,
    armorPenetration: 0.975,
    fireRate: 1050,
    automatic: false,
    hasScope: true,
    isBoltAction: true,
    boltDuration: 1.05,
    zoomFovs: [36, 12],
    range: 220,
    rangeModifier: 0.99,
    clipSize: 5,
    reserveAmmo: 30,
    reloadTime: 3.4,
    moveSpeedRatio: 0.8, // 200 u/s
    baseSpread: 0.0004,
    unscopedSpread: 0.045,
    moveSpread: 0.095,
    crouchMult: 0.35,
    recoilKick: 0.085,
    recoilRecovery: 2.5,
    sprayPattern: buildSprayPattern(5, 3.2, 0.25, 1),
    wallPenetration: 0.92,
    soundProfile: 'awp',
    description: 'High risk, high reward. One-shot kill above the legs. Right-click to scope.',
  },

  // ======================== GRENADES ========================
  smoke: {
    id: 'smoke',
    name: 'Smoke Grenade',
    shortName: 'SMOKE',
    slot: WEAPON_SLOT.GRENADE,
    category: WEAPON_CATEGORY.GRENADE,
    team: 'BOTH',
    price: 300,
    killReward: 300,
    damage: 0,
    armorPenetration: 0,
    fireRate: 600,
    automatic: false,
    moveSpeedRatio: 0.98,
    clipSize: 1,
    reserveAmmo: 0,
    reloadTime: 0,
    grenadeType: 'smoke',
    soundProfile: 'grenade',
    description: 'Deploys an 18s opaque cloud that blocks sightlines & extinguishes fire.',
  },

  flashbang: {
    id: 'flashbang',
    name: 'Flashbang',
    shortName: 'FLASH',
    slot: WEAPON_SLOT.GRENADE,
    category: WEAPON_CATEGORY.GRENADE,
    team: 'BOTH',
    price: 200,
    killReward: 300,
    damage: 0,
    armorPenetration: 0,
    fireRate: 600,
    automatic: false,
    moveSpeedRatio: 0.98,
    clipSize: 1,
    reserveAmmo: 0,
    reloadTime: 0,
    grenadeType: 'flash',
    soundProfile: 'grenade',
    description: 'Blinds enemies looking toward the blast. Turn away to dodge!',
  },

  hegrenade: {
    id: 'hegrenade',
    name: 'HE Grenade',
    shortName: 'HE',
    slot: WEAPON_SLOT.GRENADE,
    category: WEAPON_CATEGORY.GRENADE,
    team: 'BOTH',
    price: 300,
    killReward: 300,
    damage: 98,
    armorPenetration: 0.5,
    fireRate: 600,
    automatic: false,
    moveSpeedRatio: 0.98,
    clipSize: 1,
    reserveAmmo: 0,
    reloadTime: 0,
    grenadeType: 'he',
    soundProfile: 'grenade',
    description: 'High-explosive frag grenade for clearing tight angles and corners.',
  },

  molotov: {
    id: 'molotov',
    name: 'Incendiary / Molotov',
    shortName: 'MOLLY',
    slot: WEAPON_SLOT.GRENADE,
    category: WEAPON_CATEGORY.GRENADE,
    team: 'BOTH',
    price: 400,
    killReward: 300,
    damage: 40, // dps
    armorPenetration: 0.9,
    fireRate: 600,
    automatic: false,
    moveSpeedRatio: 0.98,
    clipSize: 1,
    reserveAmmo: 0,
    reloadTime: 0,
    grenadeType: 'molotov',
    soundProfile: 'grenade',
    description: 'Ignites a burning zone for 7 seconds to flush out campers.',
  },

  // ======================== C4 BOMB ========================
  c4: {
    id: 'c4',
    name: 'Satchel C4',
    shortName: 'C4',
    slot: WEAPON_SLOT.BOMB,
    category: WEAPON_CATEGORY.BOMB,
    team: TEAM.T,
    price: 0,
    killReward: 0,
    damage: 0,
    armorPenetration: 0,
    fireRate: 500,
    automatic: false,
    moveSpeedRatio: 1.0,
    clipSize: 1,
    reserveAmmo: 0,
    reloadTime: 0,
    soundProfile: 'c4',
    description: 'Hold E or Left-Click inside Bombsite A or B to plant.',
  },
};

/**
 * Arms Race progression ladder — 2 kills per tier, final kill with Talon Blade!
 */
export const ARMS_RACE_LADDER = [
  'ak47',
  'm4a4',
  'p90',
  'mp9',
  'nova',
  'ssg08',
  'awp',
  'deagle',
  'p250',
  'usps',
  'knife',
];

/**
 * Compute tactical shot damage with hitbox multiplier, distance falloff, armor penetration, and wallbang factor.
 * @param {Object} params
 * @param {Object} params.weapon - Weapon config from WEAPONS
 * @param {string} params.zone - HITBOX_ZONE value
 * @param {number} params.distance - Distance in meters
 * @param {number} params.targetArmor - Target armor (0-100)
 * @param {boolean} params.targetHelmet - Whether target has helmet
 * @param {number} [params.wallbangMultiplier=1] - Multiplier if shot passed through wall/crate
 * @returns {{ hpDamage: number, armorDamage: number, isHeadshot: boolean, dinkedHelmet: boolean }}
 */
export function calculateShotDamage({
  weapon,
  zone = HITBOX_ZONE.CHEST,
  distance = 10,
  targetArmor = 0,
  targetHelmet = false,
  wallbangMultiplier = 1.0,
}) {
  const baseDamage = weapon.damage || 0;
  const rangeMod = weapon.rangeModifier ?? 0.95;
  // Tactical damage falloff every ~13 meters
  const falloff = Math.pow(rangeMod, Math.max(0, distance) / 13.0);
  const zoneMult = HITBOX_MULTIPLIER[zone] ?? 1.0;

  let rawDamage = baseDamage * falloff * zoneMult * wallbangMultiplier;
  let armorDamage = 0;
  let dinkedHelmet = false;

  const isHeadshot = zone === HITBOX_ZONE.HEAD;
  const armorCoversZone =
    targetArmor > 0 &&
    ((isHeadshot && targetHelmet) || zone === HITBOX_ZONE.CHEST || zone === HITBOX_ZONE.STOMACH);

  if (armorCoversZone) {
    const pen = weapon.armorPenetration ?? 0.5;
    const newDamage = rawDamage * pen;
    armorDamage = Math.min(targetArmor, Math.ceil((rawDamage - newDamage) * 0.5));
    rawDamage = newDamage;
    if (isHeadshot && targetHelmet) {
      dinkedHelmet = true;
    }
  }

  return {
    hpDamage: Math.max(1, Math.round(rawDamage)),
    armorDamage,
    isHeadshot,
    dinkedHelmet,
  };
}

/**
 * Get all buyable weapons available for a specific team
 * @param {string} team - TEAM.CT or TEAM.T
 * @returns {Array<Object>}
 */
export function getBuyableWeaponsForTeam(team) {
  return Object.values(WEAPONS).filter(
    (w) => w.price > 0 && (w.team === 'BOTH' || w.team === team)
  );
}
