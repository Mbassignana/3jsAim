/**
 * Crisp inline SVG silhouettes for HUD Killfeed, Buy Menu, and Loadout Strip.
 */

const SVG_ATTR = 'viewBox="0 0 64 24" fill="currentColor" aria-hidden="true"';

export const WEAPON_SVGS = {
  ak47: `<svg ${SVG_ATTR}><path d="M4 13h10l3-4h20l4 2h19v3H42l-3 2h-6l2 7h-5l-3-7h-6l-2 5h-4l1-5H9l-5 4v-7z"/></svg>`,
  m4a4: `<svg ${SVG_ATTR}><path d="M3 10h11l3-3h18v-2h8v2h17v3H43l-2 3h-5v8h-4v-8h-8l-2 5h-4l1-5H9l-6 3v-6z"/></svg>`,
  m4a1s: `<svg ${SVG_ATTR}><path d="M2 10h10l3-3h16v-2h8v2h10v1h13v3H49v1h-9l-2 2h-4v7h-4v-7h-7l-2 5h-4l1-5H8l-6 3v-7z"/></svg>`,
  famas: `<svg ${SVG_ATTR}><path d="M6 12l4-6h26l4 4h18v3H42l-2 2H26l-2 6h-4l1-6H14l-2 4H6v-7z"/></svg>`,
  galil: `<svg ${SVG_ATTR}><path d="M4 12h11l3-4h20l3 2h17v3H41l-2 2h-6l1 7h-4l-2-7h-6l-2 5h-4l1-5H9l-5 3v-6z"/></svg>`,
  awp: `<svg ${SVG_ATTR}><path d="M2 12h12l4-3h8v-3h12v3h24v2H40l-3 3h-7v5h-4v-5h-7l-3 5h-5l1-5H6l-4 3v-5z"/></svg>`,
  ssg08: `<svg ${SVG_ATTR}><path d="M3 13h14l4-3h8v-3h10v3h22v2H39l-3 2H22l-3 4h-5l1-4H7l-4 2v-3z"/></svg>`,
  mp9: `<svg ${SVG_ATTR}><path d="M12 10h26l2 2h12v3H40l-2 2h-5v6h-4v-6h-7l-2 5h-4l1-5h-5v-7z"/></svg>`,
  mac10: `<svg ${SVG_ATTR}><path d="M14 9h24l2 2h8v3h-8v2h-6v7h-5v-7H18l-4 2V9z"/></svg>`,
  p90: `<svg ${SVG_ATTR}><path d="M8 10h34l6 3h6v3H42l-4 2H20l-2 4h-6l1-4H8v-8z"/></svg>`,
  nova: `<svg ${SVG_ATTR}><path d="M3 14l7-4h48v3H36l-3 2H18l-4 4H8l1-4H3v-1z"/></svg>`,
  usps: `<svg ${SVG_ATTR}><path d="M10 9h22v2h20v3H32l-3 2h-3l-3 6h-6l2-6h-5l-4-2V9z"/></svg>`,
  glock: `<svg ${SVG_ATTR}><path d="M14 9h28v5H29l-3 7h-6l2-7h-8V9z"/></svg>`,
  p250: `<svg ${SVG_ATTR}><path d="M14 9h26v5H28l-3 7h-6l2-7h-7V9z"/></svg>`,
  deagle: `<svg ${SVG_ATTR}><path d="M11 8h33l2 2v4H30l-3 7h-7l2-7h-7l-4-2V8z"/></svg>`,
  knife: `<svg ${SVG_ATTR}><path d="M12 16c4-6 14-10 34-10-6 6-14 9-22 10l-4 4a4 4 0 1 1-8-4z"/></svg>`,
  hegrenade: `<svg ${SVG_ATTR}><circle cx="32" cy="14" r="7"/><rect x="29" y="4" width="6" height="4" rx="1"/></svg>`,
  smoke: `<svg ${SVG_ATTR}><rect x="26" y="6" width="12" height="15" rx="2"/><rect x="28" y="3" width="8" height="3"/></svg>`,
  flashbang: `<svg ${SVG_ATTR}><rect x="27" y="6" width="10" height="15" rx="2"/><path d="M27 11h10v3H27z" opacity="0.45"/><rect x="29" y="3" width="6" height="3"/></svg>`,
  molotov: `<svg ${SVG_ATTR}><path d="M28 11h8l2 9H26l2-9zm2-5h4v5h-4V6zm2-4l3 3h-6l3-3z"/></svg>`,
  c4: `<svg ${SVG_ATTR}><rect x="18" y="6" width="28" height="13" rx="2"/><circle cx="39" cy="11" r="2" fill="#ff3333"/></svg>`,
};

export const BADGE_SVGS = {
  headshot: `<svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16"><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/><circle cx="12" cy="12" r="2.2"/></svg>`,
  wallbang: `<svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16"><rect x="9" y="3" width="5" height="18" opacity="0.45"/><path d="M2 12h18l-4-4v3H2v2h14v3l4-4z"/></svg>`,
  noscope: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"><circle cx="12" cy="12" r="8"/><path d="M4 4l16 16"/></svg>`,
};

export function getWeaponSvg(weaponId) {
  return Object.prototype.hasOwnProperty.call(WEAPON_SVGS, weaponId)
    ? WEAPON_SVGS[weaponId]
    : WEAPON_SVGS.ak47;
}
