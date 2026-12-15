/**
 * RadarIntel - True tactical enemy spotting & last-known position tracker.
 *
 * Rules:
 *  - Living allies (same team, never spectators) are always known.
 *  - Enemies (both human peers and AI bots) are NEVER revealed when AFK in spawn,
 *    hidden behind solid walls, or occluded by active smoke clouds.
 *  - An enemy appears LIVE on radar only if:
 *      1) The local player or a living teammate has unobstructed LOS to them, OR
 *      2) They fired an UNSUPPRESSED weapon within the last `GUNSHOT_REVEAL_SEC` (1.4s).
 *  - When an enemy breaks LOS, a fading `?` last-known marker persists for `LAST_KNOWN_TTL_SEC` (3.5s)
 *    at the exact spot they were last seen, then disappears completely.
 */

import { PHYSICS, TEAM } from '../constants.js';
import { hasLineOfSight } from '../sim/SharedSim.js';

export const GUNSHOT_REVEAL_SEC = 1.4;
export const LAST_KNOWN_TTL_SEC = 3.5;

const MAX_SPOT_DIST = 92;

function getEyePoint(entity, fallbackEye = null) {
  if (fallbackEye) {
    return fallbackEye;
  }
  const p = entity?.position || entity?.pos;
  if (!p) {
    return null;
  }
  const eyeOffset = entity.isCrouching ? PHYSICS.EYE_HEIGHT_CROUCH : PHYSICS.EYE_HEIGHT_STAND;
  return { x: p.x || 0, y: (p.y || 0) + eyeOffset, z: p.z || 0 };
}

function getChestPoint(entity) {
  const p = entity?.position || entity?.pos;
  if (!p) {
    return null;
  }
  const chestOffset = entity.isCrouching ? 0.88 : 1.32;
  return { x: p.x || 0, y: (p.y || 0) + chestOffset, z: p.z || 0 };
}

export class RadarIntel {
  constructor() {
    /** @type {Map<string, { id: string, team: string, lastSeenPos: { x: number, y: number, z: number }, lastSeenAt: number, firedAt: number, visibleNow: boolean }>} */
    this.contacts = new Map();
    this._lastUpdateSec = -1;
  }

  reset() {
    this.contacts.clear();
    this._lastUpdateSec = -1;
  }

  /**
   * Record an enemy weapon discharge for radar intel. Suppressed firearms stay off radar!
   * @param {string} entityId
   * @param {{ x: number, y?: number, z: number }} pos
   * @param {number} nowSec
   * @param {{ suppressed?: boolean, team?: string }} [opts]
   */
  recordGunshot(entityId, pos, nowSec, opts = {}) {
    if (!entityId || !pos || opts.suppressed) {
      return;
    }
    const existing = this.contacts.get(entityId);
    const snap = { x: pos.x || 0, y: pos.y || 0, z: pos.z || 0 };
    if (existing) {
      existing.lastSeenPos = snap;
      existing.lastSeenAt = nowSec;
      existing.firedAt = nowSec;
      if (opts.team) {
        existing.team = opts.team;
      }
    } else {
      this.contacts.set(entityId, {
        id: entityId,
        team: opts.team || '',
        lastSeenPos: snap,
        lastSeenAt: nowSec,
        firedAt: nowSec,
        visibleNow: false,
      });
    }
  }

  /**
   * Immediately mark a specific enemy as dead / cleared from radar intel.
   * @param {string} entityId
   */
  clearEntity(entityId) {
    if (entityId) {
      this.contacts.delete(entityId);
    }
  }

  /**
   * Update enemy radar spotting based on real LOS from the local player + living allies.
   *
   * @param {{
   *   nowSec: number,
   *   localTeam: string,
   *   localAlive: boolean,
   *   localEye?: { x: number, y: number, z: number } | null,
   *   allies?: Array<Object>,
   *   enemies?: Array<Object>,
   *   mapBoxes?: Array<Object>,
   *   smokes?: Array<Object>,
   *   force?: boolean
   * }} params
   */
  update({
    nowSec,
    localTeam,
    localAlive,
    localEye = null,
    allies = [],
    enemies = [],
    mapBoxes = [],
    smokes = [],
    force = false,
  }) {
    if (!Number.isFinite(nowSec)) {
      return;
    }
    // Throttle heavy raycast sweep to ~15 Hz while still decaying timers smoothly every frame
    if (!force && this._lastUpdateSec >= 0 && nowSec - this._lastUpdateSec < 0.066) {
      return;
    }
    this._lastUpdateSec = nowSec;

    // Build list of observer eye positions (local player if alive & non-spectator + living non-spectator teammates)
    const observerEyes = [];
    if (localTeam && localTeam !== TEAM.SPECTATOR) {
      if (localAlive && localEye) {
        observerEyes.push(localEye);
      }
      for (let i = 0; i < allies.length; i++) {
        const ally = allies[i];
        if (!ally || !ally.alive || ally.team === TEAM.SPECTATOR || ally.team !== localTeam) {
          continue;
        }
        const eye = getEyePoint(ally);
        if (eye) {
          observerEyes.push(eye);
        }
      }
    }

    const activeEnemyIds = new Set();

    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (!enemy || !enemy.id || !enemy.alive || enemy.team === TEAM.SPECTATOR) {
        continue;
      }
      if (localTeam && localTeam !== TEAM.SPECTATOR && enemy.team === localTeam) {
        continue;
      }
      const pos = enemy.position || enemy.pos;
      if (!pos) {
        continue;
      }

      activeEnemyIds.add(enemy.id);
      const chest = getChestPoint(enemy);
      let spotted = false;

      // Spectator mode can observe all active combatants on radar
      if (localTeam === TEAM.SPECTATOR) {
        spotted = true;
      } else if (chest) {
        for (let o = 0; o < observerEyes.length; o++) {
          const obs = observerEyes[o];
          const dx = chest.x - obs.x;
          const dy = chest.y - obs.y;
          const dz = chest.z - obs.z;
          if (dx * dx + dy * dy + dz * dz > MAX_SPOT_DIST * MAX_SPOT_DIST) {
            continue;
          }
          if (hasLineOfSight(obs, chest, mapBoxes, smokes)) {
            spotted = true;
            break;
          }
        }
      }

      const existing = this.contacts.get(enemy.id);
      const firedRecently = Boolean(
        existing && existing.firedAt >= 0 && nowSec - existing.firedAt <= GUNSHOT_REVEAL_SEC
      );

      if (spotted) {
        const snap = { x: pos.x || 0, y: pos.y || 0, z: pos.z || 0 };
        if (existing) {
          existing.team = enemy.team || existing.team;
          existing.lastSeenPos = snap;
          existing.lastSeenAt = nowSec;
          existing.visibleNow = true;
        } else {
          this.contacts.set(enemy.id, {
            id: enemy.id,
            team: enemy.team || '',
            lastSeenPos: snap,
            lastSeenAt: nowSec,
            firedAt: -1,
            visibleNow: true,
          });
        }
      } else if (existing) {
        existing.visibleNow = firedRecently;
        if (firedRecently) {
          existing.lastSeenPos = { x: pos.x || 0, y: pos.y || 0, z: pos.z || 0 };
          existing.lastSeenAt = nowSec;
        }
      }
    }

    // Prune dead, disconnected, or expired contacts
    for (const [id, rec] of this.contacts.entries()) {
      if (!activeEnemyIds.has(id)) {
        this.contacts.delete(id);
        continue;
      }
      if (!rec.visibleNow && nowSec - rec.lastSeenAt > LAST_KNOWN_TTL_SEC) {
        this.contacts.delete(id);
      }
    }
  }

  /**
   * Retrieve current radar contacts for rendering:
   *  - `state: 'visible'`: actively spotted by LOS or recent unsuppressed gunshot
   *  - `state: 'last_known'`: fading `?` marker (`fade` in `(0, 1]`)
   *
   * @param {number} nowSec
   * @returns {Array<{ id: string, team: string, x: number, y: number, z: number, state: 'visible' | 'last_known', fade: number }>}
   */
  getContacts(nowSec) {
    const out = [];
    for (const rec of this.contacts.values()) {
      if (rec.visibleNow) {
        out.push({
          id: rec.id,
          team: rec.team,
          x: rec.lastSeenPos.x,
          y: rec.lastSeenPos.y,
          z: rec.lastSeenPos.z,
          state: 'visible',
          fade: 1,
        });
      } else {
        const age = Math.max(0, nowSec - rec.lastSeenAt);
        if (age <= LAST_KNOWN_TTL_SEC) {
          out.push({
            id: rec.id,
            team: rec.team,
            x: rec.lastSeenPos.x,
            y: rec.lastSeenPos.y,
            z: rec.lastSeenPos.z,
            state: 'last_known',
            fade: Math.max(0.15, 1 - age / LAST_KNOWN_TTL_SEC),
          });
        }
      }
    }
    return out;
  }
}
