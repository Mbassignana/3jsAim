/**
 * Always-On Headless 5v5 Dedicated Match & NPC Simulation Engine
 * Pure Node.js ESM (zero external dependencies, zero DOM/Three.js dependencies).
 * Runs continuous 3-map Bomb Defusal rotation with 20 Hz NPC combat/C4 AI,
 * intelligent team balancing, and seamless human drop-in / drop-out bot backfill.
 */

import {
  BOMB_CONFIG,
  BOT_DIFFICULTY,
  BOT_NAMES,
  ECONOMY,
  GAME_MODE,
  HITBOX_ZONE,
  PHYSICS,
  ROUND_PHASE,
  TEAM,
} from '../src/cs/constants.js';
import { MAPS } from '../src/cs/maps/mapsData.js';
import { EconomySystem } from '../src/cs/modes/EconomySystem.js';
import { MatchManager } from '../src/cs/modes/MatchManager.js';
import {
  computeBackstabCheck,
  hasLineOfSight,
  normalizeBoxToAabb,
  recordHitboxHistory,
  sampleHitboxHistory,
} from '../src/cs/sim/SharedSim.js';
import {
  ARMS_RACE_LADDER,
  calculateShotDamage,
  WEAPON_SLOT,
  WEAPONS,
} from '../src/cs/weapons/WeaponCatalog.js';

export { hasLineOfSight };

import { sanitizeCallsign } from './vote-manager.js';

export const DEFAULT_MAP_ROTATION = ['de_dustline', 'de_temple', 'de_mirage'];

const CT_DEFEND_ROLES = ['A', 'B', 'MID', 'A', 'B'];
const VALID_MODES = new Set(Object.values(GAME_MODE));
const EYE_HEIGHT = PHYSICS.EYE_HEIGHT_STAND;
const EYE_HEIGHT_CROUCH = PHYSICS.EYE_HEIGHT_CROUCH;
const PLAYER_RADIUS = PHYSICS.PLAYER_RADIUS;
const STEP_HEIGHT = PHYSICS.STEP_HEIGHT;
const DM_RESPAWN_DELAY = 3.0;
const BOT_SYNC_INTERVAL = 0.05; // 20 Hz
const MATCH_SYNC_INTERVAL = 0.5;
const GOLDEN_ANGLE = 2.399963229728653;
const SEPARATION_RADIUS = 1.65;
const SEPARATION_HARD_RADIUS = 1.1;
const SQRT6 = Math.sqrt(6);
const HUMAN_DIFF_DAMAGE_SCALE = {
  recruit: 0.42,
  regular: 0.65,
  veteran: 0.88,
  elite: 1.0,
};
const MID_WAYPOINT_IDS = [
  'ct_mid',
  'mid_doors',
  'mid_center',
  'window_nest',
  'mid_connector',
  'cat_mid',
  'ct_house_w',
  'ct_house_e',
  'mid_south',
  'center_north',
  'center_south',
];

function teamDisplayName(team) {
  if (team === TEAM.CT) {
    return 'Defenders';
  }
  if (team === TEAM.T) {
    return 'Strikers';
  }
  return 'Spectators';
}

function round3(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) {
    return 0;
  }
  return Math.round(n * 1000) / 1000;
}

function distSq3(a, b) {
  const dx = a.x - b.x;
  const dy = (a.y || 0) - (b.y || 0);
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

function distXZ(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function wrapAngle(angle) {
  let a = angle;
  while (a > Math.PI) {
    a -= Math.PI * 2;
  }
  while (a < -Math.PI) {
    a += Math.PI * 2;
  }
  return a;
}

function angleDiff(from, to) {
  return wrapAngle(to - from);
}

function hashIdAngle(idA, idB, seedA = 0, seedB = 0) {
  let h = (seedA * 31 + seedB * 17) | 0;
  const s = `${idA}|${idB}`;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  }
  return (Math.abs(h) % 360) * (Math.PI / 180);
}

function raycastWorldDistance(origin, dir, maxDist, boxes = []) {
  let closest = maxDist;
  if (!origin || !dir || !Array.isArray(boxes) || boxes.length === 0) {
    return closest;
  }
  const ox = origin.x || 0;
  const oy = origin.y || 0;
  const oz = origin.z || 0;
  const dx = dir.x || 0;
  const dy = dir.y || 0;
  const dz = dir.z || 0;

  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i];
    const minX = box.minX;
    const maxX = box.maxX;
    const minY = box.minY;
    const maxY = box.maxY;
    const minZ = box.minZ;
    const maxZ = box.maxZ;

    let tmin = 0.01;
    let tmax = closest;

    if (Math.abs(dx) < 1e-8) {
      if (ox < minX || ox > maxX) {
        continue;
      }
    } else {
      const invX = 1 / dx;
      let t1 = (minX - ox) * invX;
      let t2 = (maxX - ox) * invX;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) {
        tmin = t1;
      }
      if (t2 < tmax) {
        tmax = t2;
      }
      if (tmin > tmax) {
        continue;
      }
    }

    if (Math.abs(dy) < 1e-8) {
      if (oy < minY || oy > maxY) {
        continue;
      }
    } else {
      const invY = 1 / dy;
      let t1 = (minY - oy) * invY;
      let t2 = (maxY - oy) * invY;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) {
        tmin = t1;
      }
      if (t2 < tmax) {
        tmax = t2;
      }
      if (tmin > tmax) {
        continue;
      }
    }

    if (Math.abs(dz) < 1e-8) {
      if (oz < minZ || oz > maxZ) {
        continue;
      }
    } else {
      const invZ = 1 / dz;
      let t1 = (minZ - oz) * invZ;
      let t2 = (maxZ - oz) * invZ;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) {
        tmin = t1;
      }
      if (t2 < tmax) {
        tmax = t2;
      }
      if (tmin > tmax) {
        continue;
      }
    }

    if (tmin < closest) {
      closest = tmin;
    }
  }

  return closest;
}

export class DedicatedMatchEngine {
  /**
   * @param {Object} [options]
   */
  constructor({
    mapRotation = DEFAULT_MAP_ROTATION,
    mode = GAME_MODE.COMPETITIVE,
    teamSize = 5,
    mrFormat = 6,
    difficulty = 'regular',
    freezeDuration = 6,
    roundTime = 115,
    dmTargetKills = 25,
    intermissionDuration = 6,
    tickRate = 20,
    onEvent = () => {},
    rng = Math.random,
  } = {}) {
    const validRotation = Array.isArray(mapRotation)
      ? mapRotation.filter((id) => typeof id === 'string' && Boolean(MAPS[id]))
      : [];
    this.mapRotation = validRotation.length > 0 ? [...validRotation] : [...DEFAULT_MAP_ROTATION];
    this.rotationIndex = 0;
    this.mapId = this.mapRotation[0];

    this.mode = VALID_MODES.has(mode) ? mode : GAME_MODE.COMPETITIVE;
    this.teamSize = Math.max(1, Math.min(8, Math.floor(Number(teamSize) || 5)));
    this.mrFormat = mrFormat === 3 ? 3 : mrFormat === 12 ? 12 : 6;
    this.difficultyId = BOT_DIFFICULTY[difficulty] ? difficulty : 'regular';
    this.difficulty = BOT_DIFFICULTY[this.difficultyId];

    this.freezeDuration =
      Number.isFinite(Number(freezeDuration)) && Number(freezeDuration) > 0
        ? Number(freezeDuration)
        : 6;
    this.roundTime =
      Number.isFinite(Number(roundTime)) && Number(roundTime) > 0 ? Number(roundTime) : 115;
    this.dmTargetKills =
      Number.isFinite(Number(dmTargetKills)) && Number(dmTargetKills) > 0
        ? Math.floor(Number(dmTargetKills))
        : 25;
    this.intermissionDuration =
      Number.isFinite(Number(intermissionDuration)) && Number(intermissionDuration) > 0
        ? Number(intermissionDuration)
        : 6;
    this.tickRate = Math.max(5, Math.min(60, Math.floor(Number(tickRate) || 20)));
    this.onEvent = typeof onEvent === 'function' ? onEvent : () => {};
    this._rng = typeof rng === 'function' ? rng : Math.random;

    this.match = new MatchManager();
    this.economy = new EconomySystem();

    /** @type {Map<string, Object>} */
    this.humans = new Map();
    /** @type {Map<string, Object>} */
    this.bots = new Map();

    this._nextBotSeq = 1;
    this._nextAutoTeam = TEAM.CT;
    this._intervalId = null;
    this._lastTickMs = 0;
    this._simTime = 0;
    this._botSyncAccum = 0;
    this._matchSyncAccum = 0;
    this.intermissionTimer = 0;
    this._roundTacticSite = 'A';
    this._lastBombState = 'carried';

    // Authoritative C4 state
    this.bomb = {
      state: 'carried', // 'carried' | 'dropped' | 'planted' | 'defused' | 'exploded'
      carrierId: null,
      plantedSite: null,
      pos: { x: 0, y: 0, z: 0 },
      fuseRemaining: BOMB_CONFIG.FUSE_TIME,
      plantingEntityId: null,
      plantProgress: 0,
      defusingEntityId: null,
      defuseProgress: 0,
      defuseDuration: BOMB_CONFIG.DEFUSE_TIME,
      wasPlantedThisRound: false,
    };

    // Map geometry caches
    this._mapData = null;
    this._aabbs = [];
    this._ramps = [];
    // Active world tactical utility effects synced to join-in-progress players
    this.activeSmokes = [];
    this.activeFires = [];
    this._waypoints = [];
    this._waypointMap = new Map();

    // Boot directly into an always-on 5v5 match on map 0!
    this._loadMapAndStartMatch(this.mapId, { emitRotate: false });
  }

  _emit(type, payload = {}) {
    try {
      this.onEvent({ type, ...payload });
    } catch {
      // Isolate consumer callback exceptions from simulation loop
    }
  }

  _rand() {
    return this._rng();
  }

  getNextMapId() {
    if (this.mapRotation.length === 0) {
      return this.mapId;
    }
    const nextIdx = (this.rotationIndex + 1) % this.mapRotation.length;
    return this.mapRotation[nextIdx];
  }

  _loadMapGeometry(mapId) {
    const mapData = MAPS[mapId] || MAPS.de_dustline;
    this._mapData = mapData;
    this._aabbs = (mapData.boxes || []).map(normalizeBoxToAabb);
    this._ramps = mapData.ramps || [];
    this._waypoints = mapData.waypoints || [];
    this._waypointMap = new Map();
    for (const wp of this._waypoints) {
      this._waypointMap.set(wp.id, wp);
    }
  }

  _getGroundHeight(x, z, currentY = 0) {
    let bestY = 0;
    for (let i = 0; i < this._ramps.length; i++) {
      const r = this._ramps[i];
      if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) {
        const t =
          r.axis === 'x'
            ? (x - r.minX) / Math.max(0.001, r.maxX - r.minX)
            : (z - r.minZ) / Math.max(0.001, r.maxZ - r.minZ);
        const clamped = Math.max(0, Math.min(1, t));
        const y = r.yAtMin + (r.yAtMax - r.yAtMin) * clamped;
        if (y <= currentY + STEP_HEIGHT + 0.65 && y > bestY) {
          bestY = y;
        }
      }
    }
    for (let i = 0; i < this._aabbs.length; i++) {
      const b = this._aabbs[i];
      if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) {
        if (b.maxY <= currentY + STEP_HEIGHT + 0.2 && b.maxY > bestY) {
          bestY = b.maxY;
        }
      }
    }
    return bestY;
  }

  _resolveHorizontalCollision(x, y, z) {
    let rx = x;
    let rz = z;
    const footMinY = y + STEP_HEIGHT;
    const headMaxY = y + PHYSICS.PLAYER_HEIGHT_STAND;

    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < this._aabbs.length; i++) {
        const b = this._aabbs[i];
        if (b.maxY <= footMinY || b.minY >= headMaxY) {
          continue;
        }
        const minX = b.minX - PLAYER_RADIUS;
        const maxX = b.maxX + PLAYER_RADIUS;
        const minZ = b.minZ - PLAYER_RADIUS;
        const maxZ = b.maxZ + PLAYER_RADIUS;

        if (rx > minX && rx < maxX && rz > minZ && rz < maxZ) {
          const pushLeft = rx - minX;
          const pushRight = maxX - rx;
          const pushFront = rz - minZ;
          const pushBack = maxZ - rz;
          const minPush = Math.min(pushLeft, pushRight, pushFront, pushBack);
          if (minPush === pushLeft) {
            rx = minX;
          } else if (minPush === pushRight) {
            rx = maxX;
          } else if (minPush === pushFront) {
            rz = minZ;
          } else {
            rz = maxZ;
          }
        }
      }
    }

    const bounds = this._mapData?.bounds;
    if (bounds) {
      rx = Math.max(bounds.minX + 1.4, Math.min(bounds.maxX - 1.4, rx));
      rz = Math.max(bounds.minZ + 1.4, Math.min(bounds.maxZ - 1.4, rz));
    }

    return { x: rx, z: rz };
  }

  _isPointClear(x, y, z, radius = PLAYER_RADIUS) {
    const bounds = this._mapData?.bounds;
    if (bounds) {
      if (
        x < bounds.minX + 1.25 ||
        x > bounds.maxX - 1.25 ||
        z < bounds.minZ + 1.25 ||
        z > bounds.maxZ - 1.25
      ) {
        return false;
      }
    }

    const rSq = radius * radius;
    const footMinY = y + STEP_HEIGHT;
    const headMaxY = y + PHYSICS.PLAYER_HEIGHT_STAND;
    for (let i = 0; i < this._aabbs.length; i++) {
      const b = this._aabbs[i];
      if (b.maxY <= footMinY || b.minY >= headMaxY) {
        continue;
      }
      const closestX = Math.max(b.minX, Math.min(x, b.maxX));
      const closestZ = Math.max(b.minZ, Math.min(z, b.maxZ));
      const dx = x - closestX;
      const dz = z - closestZ;
      if (dx * dx + dz * dz < rSq) {
        return false;
      }
    }
    return true;
  }

  _isSegmentClear(fromPos, toPos, radius = PLAYER_RADIUS * 0.9) {
    const dist = distXZ(fromPos, toPos);
    const steps = Math.max(2, Math.min(48, Math.ceil(dist / 0.75)));
    let feetY = fromPos.y || 0;

    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = fromPos.x + (toPos.x - fromPos.x) * t;
      const z = fromPos.z + (toPos.z - fromPos.z) * t;
      const nextFloor = this._getGroundHeight(x, z, feetY);
      if (nextFloor > feetY + STEP_HEIGHT + 0.4) {
        return false;
      }
      feetY = nextFloor;
      if (!this._isPointClear(x, feetY, z, radius)) {
        return false;
      }
    }
    return true;
  }

  _findClearOffsetSpot(
    center,
    minRadius,
    maxRadius,
    seedIndex = 0,
    {
      preferSameElevation = true,
      mustStayInSiteId = null,
      avoidPositions = [],
      minAvoidDist = 3.5,
    } = {}
  ) {
    const cx0 = center?.x || 0;
    const cy0 = center?.y || 0;
    const cz0 = center?.z || 0;
    const baseAngle = seedIndex * GOLDEN_ANGLE + 0.35;
    const span = Math.max(0.1, maxRadius - minRadius);
    const preferredR = minRadius + span * ((seedIndex % 3) * 0.36 + 0.14);
    const radii = [
      preferredR,
      maxRadius,
      minRadius + span * 0.5,
      minRadius,
      Math.max(1.2, minRadius * 0.7),
    ];

    let bestSpot = null;
    let bestScore = -Infinity;

    for (let ri = 0; ri < radii.length; ri++) {
      const r = radii[ri];
      for (let ai = 0; ai < 12; ai++) {
        const ang = baseAngle + (ai * Math.PI * 2) / 12;
        const x = cx0 + Math.cos(ang) * r;
        const z = cz0 + Math.sin(ang) * r;
        const y = this._getGroundHeight(x, z, cy0 + 0.35);

        if (preferSameElevation && Math.abs(y - cy0) > 1.0) {
          continue;
        }
        if (mustStayInSiteId) {
          const siteObj = this._mapData?.bombsites?.[mustStayInSiteId];
          if (siteObj && distXZ({ x, z }, siteObj) > (siteObj.radius || 7) * 0.8) {
            continue;
          }
        }
        if (!this._isPointClear(x, y, z, PLAYER_RADIUS + 0.24)) {
          continue;
        }

        let nearestAvoid = Infinity;
        for (let k = 0; k < avoidPositions.length; k++) {
          const d = distXZ({ x, z }, avoidPositions[k]);
          if (d < nearestAvoid) {
            nearestAvoid = d;
          }
        }

        if (nearestAvoid >= minAvoidDist && ri <= 2) {
          return { x, y, z };
        }

        const score = Math.min(nearestAvoid, minAvoidDist + 3.0) - ri * 0.18;
        if (score > bestScore) {
          bestScore = score;
          bestSpot = { x, y, z };
        }
      }
    }

    if (bestSpot) {
      return bestSpot;
    }

    const fallbackX = cx0 + Math.cos(baseAngle) * minRadius;
    const fallbackZ = cz0 + Math.sin(baseAngle) * minRadius;
    const resolved = this._resolveHorizontalCollision(fallbackX, cy0, fallbackZ);
    const resolvedY = this._getGroundHeight(resolved.x, resolved.z, cy0 + 0.35);
    return { x: resolved.x, y: resolvedY, z: resolved.z };
  }

  _findMidDefendSpot(seedIndex = 0, avoidPositions = []) {
    let baseSpot = null;
    for (let i = 0; i < MID_WAYPOINT_IDS.length; i++) {
      const wp = this._waypointMap.get(MID_WAYPOINT_IDS[i]);
      if (wp && this._isPointClear(wp.x, wp.y || 0, wp.z, PLAYER_RADIUS + 0.14)) {
        baseSpot = { x: wp.x, y: wp.y || 0, z: wp.z };
        break;
      }
    }
    if (!baseSpot) {
      for (let i = 0; i < this._waypoints.length; i++) {
        const wp = this._waypoints[i];
        if (
          (wp.id.includes('mid') || wp.id.includes('center')) &&
          this._isPointClear(wp.x, wp.y || 0, wp.z, PLAYER_RADIUS + 0.14)
        ) {
          baseSpot = { x: wp.x, y: wp.y || 0, z: wp.z };
          break;
        }
      }
    }
    if (!baseSpot) {
      baseSpot = { x: 0, y: 0, z: -8 };
    }
    return this._findClearOffsetSpot(baseSpot, 1.8, 4.8, seedIndex, {
      preferSameElevation: true,
      avoidPositions,
      minAvoidDist: 3.5,
    });
  }

  _findMidStagingWaypoint() {
    const stagingIds = ['mid_south', 'mid_center', 'mid_upper', 'center_south', 'ct_mid'];
    for (let i = 0; i < stagingIds.length; i++) {
      const wp = this._waypointMap.get(stagingIds[i]);
      if (wp && this._isPointClear(wp.x, wp.y || 0, wp.z, PLAYER_RADIUS + 0.14)) {
        return { x: wp.x, y: wp.y || 0, z: wp.z };
      }
    }
    return null;
  }

  _findPatrolSpot(bot, avoidPositions = []) {
    const candidates = [];
    for (let i = 0; i < this._waypoints.length; i++) {
      const wp = this._waypoints[i];
      const dist = distXZ(bot.pos, wp);
      if (dist < 10 || dist > 48) {
        continue;
      }
      if (!this._isPointClear(wp.x, wp.y || 0, wp.z, PLAYER_RADIUS + 0.14)) {
        continue;
      }
      let tooClose = false;
      for (let k = 0; k < avoidPositions.length; k++) {
        if (distXZ(wp, avoidPositions[k]) < 3.5) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) {
        candidates.push(wp);
      }
    }
    if (candidates.length > 0) {
      const pick = candidates[Math.floor(this._rand() * candidates.length)];
      return this._findClearOffsetSpot(pick, 1.2, 3.2, bot.spotSeed || 0, {
        preferSameElevation: true,
        avoidPositions,
        minAvoidDist: 3.0,
      });
    }
    return this._findMidDefendSpot(bot.spotSeed || 0, avoidPositions);
  }

  _findNearestWaypoint(pos) {
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < this._waypoints.length; i++) {
      const wp = this._waypoints[i];
      const horiz = distXZ(pos, wp);
      const vert = Math.abs((pos.y || 0) - (wp.y || 0));
      const clear = horiz <= 36 && this._isSegmentClear(pos, wp);
      const score = horiz + vert * 2.5 + (clear ? 0 : 48);
      if (score < bestScore) {
        bestScore = score;
        best = wp;
      }
    }
    return best;
  }

  _findPath(startId, goalId) {
    if (!startId || !goalId || !this._waypointMap.has(startId) || !this._waypointMap.has(goalId)) {
      return [];
    }
    if (startId === goalId) {
      return [this._waypointMap.get(goalId)];
    }

    const goal = this._waypointMap.get(goalId);
    const open = new Set([startId]);
    const cameFrom = new Map();
    const gScore = new Map([[startId, 0]]);
    const fScore = new Map([[startId, Math.sqrt(distSq3(this._waypointMap.get(startId), goal))]]);

    while (open.size > 0) {
      let current = null;
      let bestF = Infinity;
      for (const id of open) {
        const f = fScore.get(id) ?? Infinity;
        if (f < bestF) {
          bestF = f;
          current = id;
        }
      }
      if (!current) {
        break;
      }
      if (current === goalId) {
        const path = [];
        let cursor = current;
        while (cursor) {
          path.push(this._waypointMap.get(cursor));
          cursor = cameFrom.get(cursor);
        }
        path.reverse();
        return path;
      }

      open.delete(current);
      const curWp = this._waypointMap.get(current);
      const curG = gScore.get(current) ?? Infinity;

      for (const neighborId of curWp.links || []) {
        const neighbor = this._waypointMap.get(neighborId);
        if (!neighbor) {
          continue;
        }
        const tentativeG = curG + Math.sqrt(distSq3(curWp, neighbor));
        if (tentativeG < (gScore.get(neighborId) ?? Infinity)) {
          cameFrom.set(neighborId, current);
          gScore.set(neighborId, tentativeG);
          fScore.set(neighborId, tentativeG + Math.sqrt(distSq3(neighbor, goal)));
          open.add(neighborId);
        }
      }
    }

    return [goal];
  }

  _computePath(fromPos, goalPos) {
    const goalPoint = {
      x: goalPos.x || 0,
      y:
        goalPos.y !== undefined
          ? goalPos.y
          : this._getGroundHeight(goalPos.x || 0, goalPos.z || 0, fromPos.y || 0),
      z: goalPos.z || 0,
    };

    const directDist = distXZ(fromPos, goalPoint);
    if (
      directDist <= 13.5 &&
      Math.abs((fromPos.y || 0) - goalPoint.y) < 1.15 &&
      this._isSegmentClear(fromPos, goalPoint)
    ) {
      return [goalPoint];
    }

    const startWp = this._findNearestWaypoint(fromPos);
    const endWp = this._findNearestWaypoint(goalPoint);
    if (!startWp || !endWp) {
      return [goalPoint];
    }

    const raw = this._findPath(startWp.id, endWp.id);
    const pts = raw.map((wp) => ({ id: wp.id, x: wp.x, y: wp.y || 0, z: wp.z }));
    if (pts.length === 0 || distXZ(pts[pts.length - 1], goalPoint) > 0.65) {
      pts.push(goalPoint);
    }

    // Prune initial waypoint if we already passed it or have a clear forward line to pts[1]
    if (pts.length >= 2) {
      const p0 = pts[0];
      const p1 = pts[1];
      const toP0X = p0.x - fromPos.x;
      const toP0Z = p0.z - fromPos.z;
      const toP1X = p1.x - fromPos.x;
      const toP1Z = p1.z - fromPos.z;
      const distToP0 = Math.hypot(toP0X, toP0Z);
      const behindForward = toP0X * toP1X + toP0Z * toP1Z <= 0;
      if (
        (distToP0 < 2.2 || behindForward) &&
        Math.abs((fromPos.y || 0) - p1.y) < 1.2 &&
        this._isSegmentClear(fromPos, p1)
      ) {
        pts.shift();
      }
    }

    return pts;
  }

  _getSpawnPoint(team, slotIndex = 0) {
    const list = this._mapData?.spawns?.[team] || [{ x: 0, y: 0, z: 0, yaw: 0 }];
    const idx = Math.abs(Math.floor(slotIndex)) % list.length;
    const sp = list[idx];
    return {
      x: sp.x || 0,
      y: sp.y || 0,
      z: sp.z || 0,
      yaw: sp.yaw || 0,
    };
  }

  _pickSafeRespawnPoint(team) {
    const spawns = this._mapData?.spawns?.[team] || [{ x: 0, y: 0, z: 0, yaw: 0 }];
    const enemyTeam = team === TEAM.CT ? TEAM.T : TEAM.CT;
    const enemies = this._getLivingCombatants(enemyTeam);
    if (enemies.length === 0) {
      const idx = Math.floor(this._rand() * spawns.length);
      return { ...spawns[idx] };
    }
    let bestSpawn = spawns[0];
    let bestMinDist = -1;
    for (const sp of spawns) {
      let minD = Infinity;
      for (const e of enemies) {
        const d = distXZ(sp, e.pos);
        if (d < minD) {
          minD = d;
        }
      }
      if (minD > bestMinDist) {
        bestMinDist = minD;
        bestSpawn = sp;
      }
    }
    return {
      x: bestSpawn.x || 0,
      y: bestSpawn.y || 0,
      z: bestSpawn.z || 0,
      yaw: bestSpawn.yaw || 0,
    };
  }

  _pickBotName(team) {
    const pool = BOT_NAMES[team] || BOT_NAMES.CT;
    const used = new Set();
    for (const bot of this.bots.values()) {
      if (bot.team === team) {
        used.add(bot.name);
      }
    }
    for (const candidate of pool) {
      if (!used.has(candidate)) {
        return candidate;
      }
    }
    const base = pool[this._nextBotSeq % pool.length] || 'Operative';
    let suffix = 2;
    while (used.has(`${base}-${suffix}`)) {
      suffix++;
    }
    return `${base}-${suffix}`;
  }

  _getUsedSpawnSlots(team) {
    const used = new Set();
    for (const h of this.humans.values()) {
      if (h.team === team && Number.isInteger(h.spawnSlot)) {
        used.add(h.spawnSlot);
      }
    }
    for (const b of this.bots.values()) {
      if (b.team === team && Number.isInteger(b.spawnSlot)) {
        used.add(b.spawnSlot);
      }
    }
    return used;
  }

  _allocateSpawnSlot(team) {
    const used = this._getUsedSpawnSlots(team);
    for (let i = 0; i < this.teamSize; i++) {
      if (!used.has(i)) {
        return i;
      }
    }
    return used.size % Math.max(1, this.teamSize);
  }

  _starterWeaponForTeam(team) {
    if (this.mode === GAME_MODE.ARMS_RACE) {
      return ARMS_RACE_LADDER[0];
    }
    return team === TEAM.CT ? 'usps' : 'glock';
  }

  _createBot(team, spawnSlot, overrides = {}) {
    const id = `bot_${team.toLowerCase()}_${this._nextBotSeq++}`;
    const name = this._pickBotName(team);
    const spawn = overrides.pos || this._getSpawnPoint(team, spawnSlot);
    const weaponId = overrides.weaponId || this._starterWeaponForTeam(team);
    const weaponDef = WEAPONS[weaponId] || WEAPONS.usps;

    const initialYaw = overrides.yaw !== undefined ? overrides.yaw : spawn.yaw || 0;
    const spotSeed = Math.abs(Math.floor(spawnSlot || 0)) % 5;

    const bot = {
      id,
      name,
      team,
      isBot: true,
      spawnSlot,
      spotSeed,
      pos: { x: spawn.x || 0, y: spawn.y || 0, z: spawn.z || 0 },
      yaw: initialYaw,
      targetYaw: initialYaw,
      pitch: 0,
      hp: overrides.hp !== undefined ? overrides.hp : 100,
      armor: overrides.armor !== undefined ? overrides.armor : 0,
      hasHelmet: Boolean(overrides.hasHelmet),
      hasDefuseKit: Boolean(overrides.hasDefuseKit),
      money: overrides.money !== undefined ? overrides.money : ECONOMY.START_MONEY,
      alive: overrides.alive !== undefined ? Boolean(overrides.alive) : true,
      weaponId,
      ammo: weaponDef.clipSize || 30,
      reloadTimer: 0,
      fireCooldown: 0,
      reactionTimer: 0,
      sightlineDuration: 0,
      burstShotsRemaining: 0,
      burstShotIndex: 0,
      burstPauseTimer: 0,
      spottedEnemyId: null,
      recentDamageTimer: 0,
      alertPos: null,
      alertTimer: 0,
      planting: false,
      defusing: false,
      isCrouching: false,
      isMoving: false,
      strafeDir: spotSeed % 2 === 0 ? 1 : -1,
      strafeTimer: 0.55 + this._rand() * 0.4,
      idleHoldTimer: 0,
      kills: 0,
      deaths: 0,
      mvps: 0,
      armsRaceTier: 0,
      armsRaceKillsOnTier: 0,
      defendRole: CT_DEFEND_ROLES[spotSeed % CT_DEFEND_ROLES.length],
      targetSite: this._roundTacticSite || 'A',
      isLurker: false,
      escortCarrier: true,
      holdAnchor: null,
      stagingGoal: null,
      postPlantAnchor: null,
      path: [],
      pathIndex: 0,
      repathTimer: 0,
      stuckTimer: 0,
      lastPos: { x: spawn.x || 0, y: spawn.y || 0, z: spawn.z || 0 },
      respawnTimer: 0,
    };

    this.bots.set(id, bot);
    this._assignSingleBotTactic(bot);
    return bot;
  }

  _botBuyEquipment(bot, roundNumber) {
    if (this.mode === GAME_MODE.ARMS_RACE) {
      bot.weaponId = ARMS_RACE_LADDER[bot.armsRaceTier || 0] || 'ak47';
      bot.ammo = WEAPONS[bot.weaponId]?.clipSize || 30;
      bot.armor = 100;
      bot.hasHelmet = true;
      return;
    }

    if (this.mode === GAME_MODE.DEATHMATCH || this.mode === GAME_MODE.AIM_RANGE) {
      const pool =
        bot.team === TEAM.CT
          ? ['m4a4', 'm4a1s', 'awp', 'mp9', 'famas', 'nova']
          : ['ak47', 'ak47', 'awp', 'galil', 'mac10', 'nova'];
      bot.weaponId = pool[Math.floor(this._rand() * pool.length)];
      bot.ammo = WEAPONS[bot.weaponId].clipSize || 30;
      bot.armor = 100;
      bot.hasHelmet = true;
      return;
    }

    // Competitive Bomb Defusal economy buy
    const curDef = WEAPONS[bot.weaponId];
    const hasPrimary = Boolean(curDef && curDef.slot === WEAPON_SLOT.PRIMARY);

    if (roundNumber === 1 || (this.match.halfSwapped && roundNumber === this.mrFormat + 1)) {
      bot.weaponId = bot.team === TEAM.CT ? 'usps' : 'glock';
      if (bot.money >= ECONOMY.KEVLAR_PRICE) {
        bot.money -= ECONOMY.KEVLAR_PRICE;
        bot.armor = 100;
      }
      bot.ammo = WEAPONS[bot.weaponId].clipSize;
      return;
    }

    if (bot.money >= 3700) {
      if (bot.armor < 100 || !bot.hasHelmet) {
        const cost = bot.armor >= 100 ? ECONOMY.HELMET_PRICE : ECONOMY.FULL_ARMOR_PRICE;
        if (bot.money >= cost) {
          bot.money -= cost;
          bot.armor = 100;
          bot.hasHelmet = true;
        }
      }
      if (!hasPrimary) {
        const wantsAwp = bot.money >= 4750 && this._rand() < 0.16;
        const choice = wantsAwp
          ? 'awp'
          : bot.team === TEAM.CT
            ? this._rand() < 0.5
              ? 'm4a4'
              : 'm4a1s'
            : 'ak47';
        if (bot.money >= WEAPONS[choice].price) {
          bot.money -= WEAPONS[choice].price;
          bot.weaponId = choice;
        }
      }
    } else if (bot.money >= 1800 && !hasPrimary) {
      if (bot.armor < 50 && bot.money >= ECONOMY.KEVLAR_PRICE + 1050) {
        bot.money -= ECONOMY.KEVLAR_PRICE;
        bot.armor = 100;
      }
      const budget = bot.team === TEAM.CT ? ['famas', 'mp9', 'nova'] : ['galil', 'mac10', 'nova'];
      for (const w of budget) {
        if (bot.money >= WEAPONS[w].price) {
          bot.money -= WEAPONS[w].price;
          bot.weaponId = w;
          break;
        }
      }
    } else if (bot.money >= 700 && !hasPrimary && this._rand() < 0.35) {
      bot.money -= WEAPONS.deagle.price;
      bot.weaponId = 'deagle';
    }

    if (bot.team === TEAM.CT && !bot.hasDefuseKit && bot.money >= ECONOMY.DEFUSE_KIT_PRICE + 400) {
      if (this._rand() < 0.55) {
        bot.money -= ECONOMY.DEFUSE_KIT_PRICE;
        bot.hasDefuseKit = true;
      }
    }

    bot.ammo = WEAPONS[bot.weaponId]?.clipSize || 30;
  }

  _countTeamMembers(team) {
    let humans = 0;
    let bots = 0;
    for (const h of this.humans.values()) {
      if (h.team === team) {
        humans++;
      }
    }
    for (const b of this.bots.values()) {
      if (b.team === team) {
        bots++;
      }
    }
    return { humans, bots, total: humans + bots };
  }

  _getLivingCombatants(team = null) {
    const list = [];
    for (const h of this.humans.values()) {
      if (h.alive && (h.team === TEAM.CT || h.team === TEAM.T) && (!team || h.team === team)) {
        list.push(h);
      }
    }
    for (const b of this.bots.values()) {
      if (b.alive && (!team || b.team === team)) {
        list.push(b);
      }
    }
    return list;
  }

  _getAllCombatants() {
    const list = [];
    for (const h of this.humans.values()) {
      if (h.team === TEAM.CT || h.team === TEAM.T) {
        list.push(h);
      }
    }
    for (const b of this.bots.values()) {
      list.push(b);
    }
    return list;
  }

  _ensureTeamRoster(team) {
    const counts = this._countTeamMembers(team);
    // Add bots until team reaches teamSize
    while (counts.humans + counts.bots < this.teamSize) {
      const slot = this._allocateSpawnSlot(team);
      const bot = this._createBot(team, slot);
      this._botBuyEquipment(bot, this.match.roundNumber);
      counts.bots++;
    }
    // Trim surplus bots if teamSize exceeded
    while (counts.humans + counts.bots > this.teamSize && counts.bots > 0) {
      const victim = this._selectBotToRemove(team, { preferAlive: false });
      if (!victim) {
        break;
      }
      this.bots.delete(victim.id);
      counts.bots--;
    }
  }

  _selectBotToRemove(team, { preferAlive = false } = {}) {
    const teamBots = [];
    for (const b of this.bots.values()) {
      if (b.team === team) {
        teamBots.push(b);
      }
    }
    if (teamBots.length === 0) {
      return null;
    }

    const sorted = [...teamBots].sort((a, b) => {
      if (preferAlive) {
        if (a.alive !== b.alive) {
          return a.alive ? -1 : 1;
        }
      } else {
        if (a.alive !== b.alive) {
          return a.alive ? 1 : -1;
        }
      }
      // Prefer not replacing the active C4 carrier unless necessary
      const aCarrier = this.bomb.carrierId === a.id ? 1 : 0;
      const bCarrier = this.bomb.carrierId === b.id ? 1 : 0;
      if (aCarrier !== bCarrier) {
        return aCarrier - bCarrier;
      }
      // Lowest score (kills - deaths) first
      const scoreA = a.kills - a.deaths;
      const scoreB = b.kills - b.deaths;
      if (scoreA !== scoreB) {
        return scoreA - scoreB;
      }
      return b.spawnSlot - a.spawnSlot;
    });

    return sorted[0];
  }

  _assignBombCarrier() {
    this.bomb.plantedSite = null;
    this.bomb.fuseRemaining = BOMB_CONFIG.FUSE_TIME;
    this.bomb.plantingEntityId = null;
    this.bomb.plantProgress = 0;
    this.bomb.defusingEntityId = null;
    this.bomb.defuseProgress = 0;
    this.bomb.defuseDuration = BOMB_CONFIG.DEFUSE_TIME;
    this.bomb.wasPlantedThisRound = false;

    if (this.mode !== GAME_MODE.COMPETITIVE) {
      this.bomb.state = 'dropped';
      this.bomb.carrierId = null;
      return;
    }

    const livingT = this._getLivingCombatants(TEAM.T);
    if (livingT.length === 0) {
      this.bomb.state = 'dropped';
      this.bomb.carrierId = null;
      return;
    }

    // Prefer assigning C4 to a living T bot when available so headless rounds always plant smoothly,
    // or to a human T if all Ts are human.
    const tBots = livingT.filter((e) => e.isBot);
    const pool = tBots.length > 0 ? tBots : livingT;
    const carrier = pool[Math.floor(this._rand() * pool.length)];
    this.bomb.state = 'carried';
    this.bomb.carrierId = carrier.id;
    this.bomb.pos = { ...carrier.pos };
  }

  _dropBombAt(pos) {
    if (this.bomb.state !== 'carried') {
      return;
    }
    this.bomb.state = 'dropped';
    this.bomb.carrierId = null;
    this.bomb.plantingEntityId = null;
    this.bomb.plantProgress = 0;
    this.bomb.pos = { x: pos.x || 0, y: pos.y || 0, z: pos.z || 0 };
    this._emit('bomb_event', {
      action: 'dropped',
      pos: { ...this.bomb.pos },
    });
  }

  _assignSingleBotTactic(bot) {
    const sites = this._mapData?.bombsites || {};
    const existingAnchors = [];
    for (const other of this.bots.values()) {
      if (other.id !== bot.id && other.team === bot.team && other.holdAnchor) {
        existingAnchors.push(other.holdAnchor);
      }
    }

    if (bot.team === TEAM.CT) {
      const role = CT_DEFEND_ROLES[(bot.spotSeed || 0) % CT_DEFEND_ROLES.length];
      bot.defendRole = role;
      bot.targetSite = role === 'MID' ? ((bot.spotSeed || 0) % 2 === 0 ? 'A' : 'B') : role;
      if (role === 'MID') {
        bot.holdAnchor = this._findMidDefendSpot(bot.spotSeed || 0, existingAnchors);
      } else {
        const site = sites[role] || sites.A || { x: 0, y: 0, z: 0, radius: 7 };
        bot.holdAnchor = this._findClearOffsetSpot(site, 3.5, 7.5, bot.spotSeed || 0, {
          preferSameElevation: true,
          avoidPositions: existingAnchors,
          minAvoidDist: 3.6,
        });
      }
      bot.stagingGoal = null;
      bot.postPlantAnchor = null;
      return;
    }

    // Striker (T) bot
    const mainSiteId = this._roundTacticSite || 'A';
    const oppSiteId = mainSiteId === 'A' ? 'B' : 'A';
    const isCarrier = this.bomb.carrierId === bot.id;
    bot.isLurker = !isCarrier && (bot.spotSeed || 0) === 4;
    bot.escortCarrier = !bot.isLurker;
    bot.targetSite = bot.isLurker ? oppSiteId : mainSiteId;
    const site = sites[bot.targetSite] || sites.A || { x: 0, y: 0, z: 0, radius: 7 };
    bot.holdAnchor = this._findClearOffsetSpot(
      site,
      isCarrier ? 1.4 : 3.2,
      isCarrier ? 4.2 : 6.5,
      bot.spotSeed || 0,
      {
        preferSameElevation: true,
        mustStayInSiteId: isCarrier ? bot.targetSite : null,
        avoidPositions: existingAnchors,
        minAvoidDist: 3.2,
      }
    );
    bot.stagingGoal = null;
    bot.postPlantAnchor = null;
  }

  _assignRoundTactics() {
    this._roundTacticSite = this._rand() < 0.5 ? 'A' : 'B';
    this._lastBombState = this.bomb.state;
    const sites = this._mapData?.bombsites || {};
    const mainSiteId = this._roundTacticSite;
    const oppSiteId = mainSiteId === 'A' ? 'B' : 'A';
    const midStaging = this._findMidStagingWaypoint();

    // CT Squad: spread cleanly across Site A (2), Mid (1), Site B (2) with distinct hold anchors
    const ctBots = [];
    const tBots = [];
    for (const b of this.bots.values()) {
      if (b.team === TEAM.CT) {
        ctBots.push(b);
      } else if (b.team === TEAM.T) {
        tBots.push(b);
      }
    }

    const ctAnchors = [];
    for (let i = 0; i < ctBots.length; i++) {
      const bot = ctBots[i];
      bot.spotSeed = i % 5;
      const role = CT_DEFEND_ROLES[i % CT_DEFEND_ROLES.length];
      bot.defendRole = role;
      bot.targetSite = role === 'MID' ? (i % 2 === 0 ? 'A' : 'B') : role;
      bot.isLurker = false;
      bot.escortCarrier = false;
      bot.stagingGoal = null;
      bot.postPlantAnchor = null;
      if (role === 'MID') {
        bot.holdAnchor = this._findMidDefendSpot(bot.spotSeed, ctAnchors);
      } else {
        const site = sites[role] || sites.A || { x: 0, y: 0, z: 0, radius: 7 };
        bot.holdAnchor = this._findClearOffsetSpot(site, 3.5, 7.5, bot.spotSeed, {
          preferSameElevation: true,
          avoidPositions: ctAnchors,
          minAvoidDist: 3.8,
        });
      }
      ctAnchors.push(bot.holdAnchor);
    }

    // T Squad: carrier + execute escorts (3-4 bots) on main site with distinct offsets & split lanes + 1 lurker on opposite flank
    const tAnchors = [];
    let lurkerId = null;
    if (tBots.length >= 3) {
      for (let i = tBots.length - 1; i >= 0; i--) {
        if (tBots[i].id !== this.bomb.carrierId) {
          lurkerId = tBots[i].id;
          break;
        }
      }
    }

    let splitEscortAssigned = false;
    for (let i = 0; i < tBots.length; i++) {
      const bot = tBots[i];
      bot.spotSeed = i % 5;
      const isCarrier = bot.id === this.bomb.carrierId;
      const isLurker = bot.id === lurkerId;
      bot.isLurker = isLurker;
      bot.escortCarrier = !isLurker;
      bot.targetSite = isLurker ? oppSiteId : mainSiteId;
      bot.postPlantAnchor = null;

      const targetSiteObj = sites[bot.targetSite] || sites.A || { x: 0, y: 0, z: 0, radius: 7 };
      if (isCarrier) {
        bot.holdAnchor = this._findClearOffsetSpot(targetSiteObj, 1.4, 4.2, bot.spotSeed, {
          preferSameElevation: true,
          mustStayInSiteId: bot.targetSite,
          avoidPositions: tAnchors,
          minAvoidDist: 3.0,
        });
        bot.stagingGoal = null;
      } else if (isLurker) {
        bot.holdAnchor = this._findClearOffsetSpot(targetSiteObj, 3.5, 6.5, bot.spotSeed, {
          preferSameElevation: true,
          avoidPositions: tAnchors,
          minAvoidDist: 3.5,
        });
        bot.stagingGoal = null;
      } else {
        bot.holdAnchor = this._findClearOffsetSpot(targetSiteObj, 3.2, 6.5, bot.spotSeed, {
          preferSameElevation: true,
          avoidPositions: tAnchors,
          minAvoidDist: 3.4,
        });
        // Split 1 execute escort through Mid/Short for authentic pincer attack & lane variety
        if (!splitEscortAssigned && midStaging) {
          splitEscortAssigned = true;
          bot.stagingGoal = this._findClearOffsetSpot(midStaging, 1.4, 3.6, bot.spotSeed, {
            preferSameElevation: true,
            avoidPositions: tAnchors,
            minAvoidDist: 2.5,
          });
        } else {
          bot.stagingGoal = null;
        }
      }
      tAnchors.push(bot.holdAnchor);
    }
  }

  _assignPostPlantAnchors() {
    const bombPos = this.bomb.pos || { x: 0, y: 0, z: 0 };
    const tAnchors = [];
    const ctAnchors = [];
    for (const bot of this.bots.values()) {
      if (!bot.alive) {
        continue;
      }
      if (bot.team === TEAM.T) {
        bot.postPlantAnchor = this._findClearOffsetSpot(bombPos, 3.6, 7.2, bot.spotSeed || 0, {
          preferSameElevation: true,
          avoidPositions: tAnchors,
          minAvoidDist: 3.4,
        });
        tAnchors.push(bot.postPlantAnchor);
      } else if (bot.team === TEAM.CT) {
        bot.postPlantAnchor = this._findClearOffsetSpot(bombPos, 3.2, 6.4, bot.spotSeed || 0, {
          preferSameElevation: true,
          avoidPositions: ctAnchors,
          minAvoidDist: 3.4,
        });
        ctAnchors.push(bot.postPlantAnchor);
      }
      bot.path = [];
      bot.pathIndex = 0;
      bot.repathTimer = 0;
      bot.stagingGoal = null;
    }
  }

  _resetEntitiesForNewRound({ resetEconomy = false } = {}) {
    for (const h of this.humans.values()) {
      if (h.team !== TEAM.CT && h.team !== TEAM.T) {
        h.alive = false;
        h.hp = 0;
        h.spawnGraceTimer = 0;
        h.movedTimer = 0;
        continue;
      }
      const sp = this._getSpawnPoint(h.team, h.spawnSlot);
      h.pos = { x: sp.x, y: sp.y, z: sp.z };
      h.yaw = sp.yaw;
      h.pitch = 0;
      h.hp = 100;
      h.respawnTimer = 0;
      h.spawnGraceTimer = 1.0;
      h.movedTimer = 0;
      h.isCrouching = false;
      if (resetEconomy || !h.alive) {
        h.weaponId = this._starterWeaponForTeam(h.team);
        h.armor = 0;
        h.hasHelmet = false;
        h.hasDefuseKit = false;
      }
      if (resetEconomy) {
        h.money = ECONOMY.START_MONEY;
      }
      h.alive = true;
    }

    for (const b of this.bots.values()) {
      const sp = this._getSpawnPoint(b.team, b.spawnSlot);
      const survived = b.alive && !resetEconomy;
      b.pos = { x: sp.x, y: sp.y, z: sp.z };
      b.lastPos = { x: sp.x, y: sp.y, z: sp.z };
      b.yaw = sp.yaw;
      b.targetYaw = sp.yaw;
      b.pitch = 0;
      b.hp = 100;
      b.alive = true;
      b.planting = false;
      b.defusing = false;
      b.isCrouching = false;
      b.isMoving = false;
      b.reloadTimer = 0;
      b.fireCooldown = 0;
      b.reactionTimer = 0;
      b.sightlineDuration = 0;
      b.burstShotsRemaining = 0;
      b.burstShotIndex = 0;
      b.burstPauseTimer = 0;
      b.spottedEnemyId = null;
      b.recentDamageTimer = 0;
      b.alertPos = null;
      b.alertTimer = 0;
      b.idleHoldTimer = 0;
      b.strafeDir = (b.spawnSlot || 0) % 2 === 0 ? 1 : -1;
      b.strafeTimer = 0.55 + this._rand() * 0.4;
      b.path = [];
      b.pathIndex = 0;
      b.repathTimer = 0;
      b.stuckTimer = 0;
      b.respawnTimer = 0;
      b.holdAnchor = null;
      b.stagingGoal = null;
      b.postPlantAnchor = null;

      if (resetEconomy || !survived) {
        b.weaponId = this._starterWeaponForTeam(b.team);
        b.armor = 0;
        b.hasHelmet = false;
        b.hasDefuseKit = false;
      }
      if (resetEconomy) {
        b.money = ECONOMY.START_MONEY;
      }
      this._botBuyEquipment(b, this.match.roundNumber);
    }

    this._assignBombCarrier();
    this._assignRoundTactics();
  }

  _loadMapAndStartMatch(mapId, { emitRotate = true, reason = 'rotation' } = {}) {
    const resolvedMapId = MAPS[mapId] ? mapId : this.mapRotation[0];
    this.mapId = resolvedMapId;
    const rotIdx = this.mapRotation.indexOf(resolvedMapId);
    if (rotIdx >= 0) {
      this.rotationIndex = rotIdx;
    }

    this._loadMapGeometry(resolvedMapId);
    this.economy.resetMatch();
    this.intermissionTimer = 0;

    this.match.startMatch({
      mode: this.mode,
      mrFormat: this.mrFormat,
      freezeDuration: this.freezeDuration,
      liveDuration: this.roundTime,
      dmTargetKills: this.dmTargetKills,
    });

    // Reset scores/stats for a fresh match while keeping connected humans on their teams
    for (const h of this.humans.values()) {
      h.kills = 0;
      h.deaths = 0;
      h.mvps = 0;
      h.armsRaceTier = 0;
      h.armsRaceKillsOnTier = 0;
      h.money = ECONOMY.START_MONEY;
    }

    // Rebuild bots cleanly to maintain exact teamSize per side
    this.activeSmokes = [];
    this.activeFires = [];
    this.bots.clear();
    this._ensureTeamRoster(TEAM.CT);
    this._ensureTeamRoster(TEAM.T);
    this._resetEntitiesForNewRound({ resetEconomy: true });

    if (emitRotate) {
      this._emit('map_rotate', {
        mapId: this.mapId,
        displayName: this._mapData.displayName,
        mode: this.mode,
        reason,
        rotationIndex: this.rotationIndex,
        nextMapId: this.getNextMapId(),
        players: this.getHumansSnapshot(),
        bots: this.getBotsSnapshot(),
        match: this.getMatchSnapshot(),
      });
      this._emit('system_chat', {
        text: `Map changed to ${this._mapData.displayName} (${this.mapId}) — Mode: ${this.mode}`,
      });
    }

    this._emit('round_start', {
      roundNumber: this.match.roundNumber,
      mapId: this.mapId,
      mode: this.mode,
      phase: this.match.phase,
      phaseTimer: this.match.phaseTimer,
      bombCarrierId: this.bomb.carrierId,
      players: this.getHumansSnapshot(),
      bots: this.getBotsSnapshot(),
    });
    this._emit('match_sync', this.getMatchSnapshot());
    this._emit('bots_sync', { bots: this.getBotsSnapshot() });
  }

  /**
   * Immediately switch active map (e.g. after /votemap passes).
   */
  switchMap(mapId, { reason = 'vote' } = {}) {
    if (typeof mapId !== 'string' || !MAPS[mapId]) {
      return { ok: false, reason: 'Unknown map' };
    }
    this._loadMapAndStartMatch(mapId, { emitRotate: true, reason });
    return {
      ok: true,
      mapId: this.mapId,
      displayName: this._mapData.displayName,
    };
  }

  /**
   * Immediately switch active game mode (e.g. after /votemode passes).
   */
  switchMode(mode, { reason = 'vote' } = {}) {
    if (typeof mode !== 'string' || !VALID_MODES.has(mode)) {
      return { ok: false, reason: 'Unknown mode' };
    }
    this.mode = mode;
    this._loadMapAndStartMatch(this.mapId, { emitRotate: true, reason });
    return { ok: true, mode: this.mode };
  }

  /**
   * Drop a human player into the live match with intelligent team balancing,
   * replacing 1 NPC bot on that side so teams remain 5v5.
   */
  addHumanPlayer({ id, name, preferredTeam = null } = {}) {
    if (!id) {
      return { ok: false, reason: 'Missing player id' };
    }
    const cleanName =
      String(name || id)
        .trim()
        .slice(0, 20) || String(id);

    // Idempotent update if player already registered
    const existing = this.humans.get(id);
    if (existing) {
      existing.name = cleanName;
      return {
        ok: true,
        team: existing.team,
        spawnSlot: existing.spawnSlot,
        replacedBotId: null,
        spawnPos: { ...existing.pos },
        yaw: existing.yaw,
        hp: existing.hp,
        weaponId: existing.weaponId,
        aliveNow: existing.alive,
      };
    }

    let chosenTeam;
    if (preferredTeam === TEAM.SPECTATOR) {
      chosenTeam = TEAM.SPECTATOR;
    } else {
      const ctCounts = this._countTeamMembers(TEAM.CT);
      const tCounts = this._countTeamMembers(TEAM.T);

      if (ctCounts.humans < tCounts.humans) {
        chosenTeam = TEAM.CT;
      } else if (tCounts.humans < ctCounts.humans) {
        chosenTeam = TEAM.T;
      } else if (preferredTeam === TEAM.CT || preferredTeam === TEAM.T) {
        chosenTeam = preferredTeam;
      } else {
        chosenTeam = this._nextAutoTeam;
        this._nextAutoTeam = this._nextAutoTeam === TEAM.CT ? TEAM.T : TEAM.CT;
      }
    }

    if (chosenTeam === TEAM.SPECTATOR) {
      const human = {
        id,
        name: cleanName,
        team: TEAM.SPECTATOR,
        isBot: false,
        spawnSlot: 0,
        pos: { x: 0, y: 4, z: 0 },
        yaw: 0,
        pitch: 0,
        weaponId: 'knife',
        hp: 0,
        armor: 0,
        hasHelmet: false,
        hasDefuseKit: false,
        money: ECONOMY.START_MONEY,
        alive: false,
        kills: 0,
        deaths: 0,
        mvps: 0,
        armsRaceTier: 0,
        armsRaceKillsOnTier: 0,
        respawnTimer: 0,
        spawnGraceTimer: 0,
        movedTimer: 0,
        isCrouching: false,
      };
      this.humans.set(id, human);
      this._emit('system_chat', { text: `Player ${cleanName} joined Spectators` });
      this._emit('match_sync', this.getMatchSnapshot());
      return {
        ok: true,
        team: TEAM.SPECTATOR,
        spawnSlot: 0,
        replacedBotId: null,
        spawnPos: { ...human.pos },
        yaw: 0,
        hp: 0,
        weaponId: 'knife',
        aliveNow: false,
      };
    }

    const isFreezeOrInstant =
      this.mode !== GAME_MODE.COMPETITIVE || this.match.phase === ROUND_PHASE.FREEZE;
    // Mid-round competitive: prefer replacing an alive bot so the joining player jumps straight into action!
    const replacedBot = this._selectBotToRemove(chosenTeam, {
      preferAlive: !isFreezeOrInstant,
    });

    let spawnSlot = replacedBot ? replacedBot.spawnSlot : this._allocateSpawnSlot(chosenTeam);
    let spawnPos = this._getSpawnPoint(chosenTeam, spawnSlot);
    let yaw = spawnPos.yaw;
    let hp = 100;
    let armor = 0;
    let hasHelmet = false;
    let hasDefuseKit = false;
    let weaponId = this._starterWeaponForTeam(chosenTeam);
    let aliveNow = true;
    let replacedBotId = null;
    let replacedBotName = null;

    if (replacedBot) {
      replacedBotId = replacedBot.id;
      replacedBotName = replacedBot.name;
      spawnSlot = replacedBot.spawnSlot;
      const botWasCarrier = this.bomb.carrierId === replacedBot.id;

      if (!isFreezeOrInstant && this.mode === GAME_MODE.COMPETITIVE) {
        if (replacedBot.alive && this.match.phase !== ROUND_PHASE.MATCH_END) {
          // Instant drop-in: take over the replaced alive NPC's exact position, HP & weapon!
          spawnPos = { ...replacedBot.pos };
          yaw = replacedBot.yaw;
          hp = Math.max(1, replacedBot.hp);
          armor = replacedBot.armor;
          hasHelmet = replacedBot.hasHelmet;
          hasDefuseKit = replacedBot.hasDefuseKit;
          weaponId = replacedBot.weaponId;
          aliveNow = true;
        } else {
          // No alive NPC available mid-round: spectate until next round
          aliveNow = false;
          hp = 0;
        }
      } else {
        // Freeze time or TDM/ArmsRace: spawn fresh at team spawn
        spawnPos = this._getSpawnPoint(chosenTeam, spawnSlot);
        yaw = spawnPos.yaw;
        hp = 100;
        aliveNow = true;
      }

      if (this.bomb.plantingEntityId === replacedBot.id) {
        this.bomb.plantingEntityId = null;
        this.bomb.plantProgress = 0;
      }
      if (this.bomb.defusingEntityId === replacedBot.id) {
        this.bomb.defusingEntityId = null;
        this.bomb.defuseProgress = 0;
      }

      this.bots.delete(replacedBot.id);

      if (botWasCarrier) {
        if (aliveNow) {
          this.bomb.carrierId = id;
        } else {
          this._dropBombAt(replacedBot.pos);
        }
      }
    } else if (this.mode === GAME_MODE.COMPETITIVE && this.match.phase !== ROUND_PHASE.FREEZE) {
      aliveNow = false;
      hp = 0;
    }

    const human = {
      id,
      name: cleanName,
      team: chosenTeam,
      isBot: false,
      spawnSlot,
      pos: { x: spawnPos.x, y: spawnPos.y || 0, z: spawnPos.z },
      yaw,
      pitch: 0,
      weaponId,
      hp,
      armor,
      hasHelmet,
      hasDefuseKit,
      money: ECONOMY.START_MONEY,
      alive: aliveNow,
      kills: 0,
      deaths: 0,
      mvps: 0,
      armsRaceTier: 0,
      armsRaceKillsOnTier: 0,
      respawnTimer: 0,
      spawnGraceTimer: aliveNow ? 1.0 : 0,
      movedTimer: 0,
      isCrouching: false,
    };
    this.humans.set(id, human);

    const replaceSuffix = replacedBotName ? ` (replaced Bot ${replacedBotName})` : '';
    this._emit('system_chat', {
      text: `Player ${cleanName} joined ${teamDisplayName(chosenTeam)}${replaceSuffix}`,
    });
    this._emit('bots_sync', { bots: this.getBotsSnapshot() });
    this._emit('match_sync', this.getMatchSnapshot());

    return {
      ok: true,
      team: chosenTeam,
      spawnSlot,
      replacedBotId,
      replacedBotName,
      spawnPos: { ...human.pos },
      yaw: human.yaw,
      hp: human.hp,
      weaponId: human.weaponId,
      aliveNow,
    };
  }

  /**
   * Rename a connected human player with 1..16 char callsign sanitization.
   * Emits a system_chat notice when the callsign actually changes.
   */
  renameHumanPlayer(playerId, newName) {
    const human = this.humans.get(playerId);
    if (!human) {
      return {
        ok: false,
        changed: false,
        oldName: null,
        newName: null,
        reason: 'Player not found',
      };
    }
    const cleanName = sanitizeCallsign(typeof newName === 'string' ? newName : '', 16);
    if (!cleanName) {
      return {
        ok: false,
        changed: false,
        oldName: human.name,
        newName: human.name,
        reason: 'Callsign cannot be empty',
      };
    }
    const oldName = human.name;
    const changed = oldName !== cleanName;
    human.name = cleanName;
    if (changed) {
      this._emit('system_chat', {
        text: `${oldName} changed callsign to ${cleanName}`,
      });
    }
    return {
      ok: true,
      changed,
      oldName,
      newName: cleanName,
    };
  }

  /**
   * Allow a connected human player to switch to CT, T, or SPEC while keeping 5v5 balanced with NPCs.
   */
  switchHumanTeam(playerId, targetTeam) {
    const human = this.humans.get(playerId);
    if (!human) {
      return { ok: false, team: null, reason: 'Player not found' };
    }
    if (targetTeam !== TEAM.CT && targetTeam !== TEAM.T && targetTeam !== TEAM.SPECTATOR) {
      return { ok: false, team: human.team, reason: 'Invalid team' };
    }
    if (human.team === targetTeam) {
      return { ok: true, team: targetTeam, reason: 'Already on team' };
    }

    const prevTeam = human.team;
    const wasAlive = human.alive;
    const prevPos = { ...human.pos };
    const prevYaw = human.yaw;
    const prevHp = human.hp;
    const prevArmor = human.armor;
    const prevWeapon = human.weaponId;
    const carriedBomb = this.bomb.carrierId === human.id;

    // Switching to Spectators
    if (targetTeam === TEAM.SPECTATOR) {
      human.team = TEAM.SPECTATOR;
      human.alive = false;
      human.hp = 0;

      let backfillBot = null;
      if (prevTeam === TEAM.CT || prevTeam === TEAM.T) {
        const prevCounts = this._countTeamMembers(prevTeam);
        if (prevCounts.total < this.teamSize) {
          backfillBot = this._spawnBackfillBot(prevTeam, {
            spawnSlot: human.spawnSlot,
            wasAlive,
            pos: prevPos,
            yaw: prevYaw,
            hp: prevHp,
            armor: prevArmor,
            weaponId: prevWeapon,
            transferBomb: carriedBomb,
          });
        }
      }
      if (carriedBomb && !backfillBot) {
        this._dropBombAt(prevPos);
      }

      this._emit('system_chat', {
        text: backfillBot
          ? `Player ${human.name} moved to Spectators — Bot ${backfillBot.name} deployed to ${teamDisplayName(prevTeam)}`
          : `Player ${human.name} moved to Spectators`,
      });
      this._emit('bots_sync', { bots: this.getBotsSnapshot() });
      this._emit('match_sync', this.getMatchSnapshot());
      this._checkCompetitiveElimination();

      return {
        ok: true,
        team: TEAM.SPECTATOR,
        spawnedBotId: backfillBot?.id || null,
        reason: 'Switched to Spectators',
      };
    }

    // Switching to CT or T: verify target team has a bot slot or room under teamSize
    const targetCounts = this._countTeamMembers(targetTeam);
    if (targetCounts.bots <= 0 && targetCounts.humans >= this.teamSize) {
      return {
        ok: false,
        team: human.team,
        reason: `${teamDisplayName(targetTeam)} is full`,
      };
    }

    const isFreezeOrInstant =
      this.mode !== GAME_MODE.COMPETITIVE || this.match.phase === ROUND_PHASE.FREEZE;
    const replacedBot = this._selectBotToRemove(targetTeam, {
      preferAlive: !isFreezeOrInstant,
    });

    let newSlot = replacedBot ? replacedBot.spawnSlot : this._allocateSpawnSlot(targetTeam);
    let newPos = this._getSpawnPoint(targetTeam, newSlot);
    let newYaw = newPos.yaw;
    let newHp = 100;
    let newArmor = 0;
    let newWeapon = this._starterWeaponForTeam(targetTeam);
    let aliveNow = true;
    let replacedBotId = null;

    if (replacedBot) {
      replacedBotId = replacedBot.id;
      newSlot = replacedBot.spawnSlot;
      const targetBotCarriedBomb = this.bomb.carrierId === replacedBot.id;

      if (!isFreezeOrInstant && this.mode === GAME_MODE.COMPETITIVE) {
        if (replacedBot.alive && this.match.phase !== ROUND_PHASE.MATCH_END) {
          newPos = { ...replacedBot.pos };
          newYaw = replacedBot.yaw;
          newHp = Math.max(1, replacedBot.hp);
          newArmor = replacedBot.armor;
          newWeapon = replacedBot.weaponId;
          aliveNow = true;
        } else {
          aliveNow = false;
          newHp = 0;
        }
      }

      if (this.bomb.plantingEntityId === replacedBot.id) {
        this.bomb.plantingEntityId = null;
        this.bomb.plantProgress = 0;
      }
      if (this.bomb.defusingEntityId === replacedBot.id) {
        this.bomb.defusingEntityId = null;
        this.bomb.defuseProgress = 0;
      }
      this.bots.delete(replacedBot.id);

      if (targetBotCarriedBomb) {
        if (aliveNow) {
          this.bomb.carrierId = human.id;
        } else {
          this._dropBombAt(replacedBot.pos);
        }
      }
    } else if (!isFreezeOrInstant && this.mode === GAME_MODE.COMPETITIVE) {
      aliveNow = false;
      newHp = 0;
    }

    const prevSlot = human.spawnSlot;
    human.team = targetTeam;
    human.spawnSlot = newSlot;
    human.pos = { x: newPos.x, y: newPos.y || 0, z: newPos.z };
    human.yaw = newYaw;
    human.hp = newHp;
    human.armor = newArmor;
    human.weaponId = newWeapon;
    human.alive = aliveNow;
    human.spawnGraceTimer = aliveNow ? 1.0 : 0;
    human.movedTimer = 0;
    human.isCrouching = false;

    // Backfill 1 NPC on old team if human came from CT or T
    let spawnedBot = null;
    if (prevTeam === TEAM.CT || prevTeam === TEAM.T) {
      const prevCounts = this._countTeamMembers(prevTeam);
      if (prevCounts.total < this.teamSize) {
        spawnedBot = this._spawnBackfillBot(prevTeam, {
          spawnSlot: prevSlot,
          wasAlive,
          pos: prevPos,
          yaw: prevYaw,
          hp: prevHp,
          armor: prevArmor,
          weaponId: prevWeapon,
          transferBomb: carriedBomb,
        });
      }
    }
    if (carriedBomb && !spawnedBot) {
      this._dropBombAt(prevPos);
    }

    this._emit('system_chat', {
      text: `Player ${human.name} switched to ${teamDisplayName(targetTeam)}`,
    });
    this._emit('bots_sync', { bots: this.getBotsSnapshot() });
    this._emit('match_sync', this.getMatchSnapshot());
    this._checkCompetitiveElimination();

    return {
      ok: true,
      team: targetTeam,
      spawnPos: { ...human.pos },
      aliveNow: human.alive,
      replacedBotId,
      spawnedBotId: spawnedBot?.id || null,
      reason: 'Switched team',
    };
  }

  _spawnBackfillBot(
    team,
    {
      spawnSlot,
      wasAlive = false,
      pos = null,
      yaw = 0,
      hp = 100,
      armor = 0,
      weaponId = null,
      transferBomb = false,
    } = {}
  ) {
    const isFreezeOrInstant =
      this.mode !== GAME_MODE.COMPETITIVE || this.match.phase === ROUND_PHASE.FREEZE;
    const slot = Number.isInteger(spawnSlot) ? spawnSlot : this._allocateSpawnSlot(team);

    let bot;
    if (isFreezeOrInstant) {
      const sp = this._getSpawnPoint(team, slot);
      bot = this._createBot(team, slot, {
        pos: sp,
        yaw: sp.yaw,
        hp: 100,
        alive: true,
      });
      this._botBuyEquipment(bot, this.match.roundNumber);
    } else if (
      wasAlive &&
      (this.match.phase === ROUND_PHASE.LIVE || this.match.phase === ROUND_PHASE.BOMB_PLANTED)
    ) {
      bot = this._createBot(team, slot, {
        pos: pos || this._getSpawnPoint(team, slot),
        yaw,
        hp: Math.max(1, hp || 100),
        armor: armor || 0,
        weaponId: weaponId || this._starterWeaponForTeam(team),
        alive: true,
      });
    } else {
      const sp = this._getSpawnPoint(team, slot);
      bot = this._createBot(team, slot, {
        pos: sp,
        yaw: sp.yaw,
        hp: 0,
        alive: false,
      });
      this._botBuyEquipment(bot, this.match.roundNumber);
    }

    if (transferBomb && bot.alive && this.bomb.state === 'carried') {
      this.bomb.carrierId = bot.id;
    } else if (transferBomb && this.bomb.state === 'carried') {
      this._dropBombAt(pos || bot.pos);
    }

    return bot;
  }

  /**
   * Remove a disconnecting human player and immediately backfill 1 NPC bot on their team
   * so active squads stay balanced 5v5.
   */
  removeHumanPlayer(playerId) {
    const human = this.humans.get(playerId);
    if (!human) {
      return { ok: false, team: null, backfillBotId: null };
    }
    this.humans.delete(playerId);

    const prevTeam = human.team;
    const carriedBomb = this.bomb.carrierId === human.id;
    let backfillBot = null;

    if (prevTeam === TEAM.CT || prevTeam === TEAM.T) {
      const counts = this._countTeamMembers(prevTeam);
      if (counts.total < this.teamSize) {
        backfillBot = this._spawnBackfillBot(prevTeam, {
          spawnSlot: human.spawnSlot,
          wasAlive: human.alive,
          pos: human.pos,
          yaw: human.yaw,
          hp: human.hp,
          armor: human.armor,
          weaponId: human.weaponId,
          transferBomb: carriedBomb,
        });
      } else if (carriedBomb) {
        this._dropBombAt(human.pos);
      }

      this._emit('system_chat', {
        text: backfillBot
          ? `Player ${human.name} left — Bot ${backfillBot.name} deployed to ${teamDisplayName(prevTeam)}`
          : `Player ${human.name} left ${teamDisplayName(prevTeam)}`,
      });
    } else {
      this._emit('system_chat', {
        text: `Player ${human.name} disconnected`,
      });
    }

    this._emit('bots_sync', { bots: this.getBotsSnapshot() });
    this._emit('match_sync', this.getMatchSnapshot());
    this._checkCompetitiveElimination();

    return {
      ok: true,
      team: prevTeam,
      backfillBotId: backfillBot?.id || null,
      backfillBotName: backfillBot?.name || null,
    };
  }

  /**
   * Update a connected human player's live transform & combat state from client telemetry.
   */
  updateHumanState(playerId, state = {}) {
    const human = this.humans.get(playerId);
    if (!human) {
      return false;
    }
    if (state.pos && typeof state.pos === 'object') {
      const prevX = human.pos.x;
      const prevZ = human.pos.z;
      if (Number.isFinite(Number(state.pos.x))) {
        human.pos.x = Number(state.pos.x);
      }
      if (Number.isFinite(Number(state.pos.y))) {
        human.pos.y = Number(state.pos.y);
      }
      if (Number.isFinite(Number(state.pos.z))) {
        human.pos.z = Number(state.pos.z);
      }
      if (Math.hypot(human.pos.x - prevX, human.pos.z - prevZ) > 0.03) {
        human.movedTimer = 0.25;
      }
    }
    if (typeof state.isCrouching === 'boolean') {
      human.isCrouching = state.isCrouching;
    }
    if (Number.isFinite(Number(state.yaw))) {
      human.yaw = Number(state.yaw);
    }
    if (Number.isFinite(Number(state.pitch))) {
      human.pitch = Number(state.pitch);
    }
    if (typeof state.weaponId === 'string' && WEAPONS[state.weaponId]) {
      human.weaponId = state.weaponId;
    }
    if (Number.isFinite(Number(state.armor))) {
      human.armor = Math.max(0, Math.min(100, Number(state.armor)));
    }
    if (typeof state.hasHelmet === 'boolean') {
      human.hasHelmet = state.hasHelmet;
    }
    if (typeof state.hasDefuseKit === 'boolean') {
      human.hasDefuseKit = state.hasDefuseKit;
    }
    if (Number.isFinite(Number(state.hp)) && human.alive) {
      human.hp = Math.max(0, Math.min(100, Number(state.hp)));
    }
    if (typeof state.alive === 'boolean') {
      // In Competitive LIVE/BOMB_PLANTED, prevent dead humans from self-reviving mid-round
      if (
        this.mode !== GAME_MODE.COMPETITIVE ||
        this.match.phase === ROUND_PHASE.FREEZE ||
        !state.alive
      ) {
        human.alive = state.alive;
      }
    }

    // Track carried bomb position with carrier
    if (this.bomb.state === 'carried' && this.bomb.carrierId === human.id) {
      this.bomb.pos = { ...human.pos };
    }
    return true;
  }

  _alertSquad(team, alertPos, radius = 28) {
    if (!alertPos) {
      return;
    }
    const assignedAlerts = [];
    for (const b of this.bots.values()) {
      if (!b.alive || b.team !== team || b.planting || b.defusing) {
        continue;
      }
      if (distXZ(b.pos, alertPos) <= radius) {
        const spreadPos = this._findClearOffsetSpot(alertPos, 2.4, 4.5, b.spotSeed || 0, {
          preferSameElevation: true,
          avoidPositions: assignedAlerts,
          minAvoidDist: 2.4,
        });
        assignedAlerts.push(spreadPos);
        b.alertPos = spreadPos;
        b.alertTimer = 4.5;
        b.repathTimer = 0;
      }
    }
  }

  _getEntityById(id) {
    if (!id) {
      return null;
    }
    return this.humans.get(id) || this.bots.get(id) || null;
  }

  _awardKillCredit(killerId, killerTeam, weaponId) {
    const killer = this._getEntityById(killerId);
    const resolvedTeam = killerTeam || killer?.team || null;
    if (killer) {
      killer.kills = (killer.kills || 0) + 1;
      const reward = WEAPONS[weaponId]?.killReward ?? 300;
      this.economy.addMoney(killer, reward);
    }

    const dmRes = this.match.recordKill(killerId, resolvedTeam);
    if (dmRes && dmRes.event === 'match_end') {
      this._beginMatchEndIntermission(dmRes.winner);
    }

    if (this.mode === GAME_MODE.ARMS_RACE && killer) {
      const ar = this.match.advanceArmsRace(killer, weaponId === 'knife');
      if (ar?.upgraded) {
        killer.weaponId = ar.weaponId;
        if (killer.isBot) {
          killer.ammo = WEAPONS[ar.weaponId]?.clipSize || 30;
        }
      }
      if (ar?.won) {
        this._beginMatchEndIntermission(this.match.matchWinner);
      }
    }
  }

  /**
   * Track active smokes & fire patches for Join-in-Progress clients.
   */
  recordGrenadeThrow(msg = {}) {
    const gType = String(msg.grenadeType || '').toLowerCase();
    if (gType !== 'smoke' && gType !== 'molotov' && gType !== 'incendiary') {
      return;
    }
    const origin = msg.origin;
    const dir = msg.dir;
    if (!origin) {
      return;
    }
    const estDist = gType === 'smoke' ? 11 : 10;
    const dx = Number(dir?.x) || 0;
    const dz = Number(dir?.z) || 0;
    const hLen = Math.hypot(dx, dz) || 1;
    const pos = {
      x: round3((Number(origin.x) || 0) + (dx / hLen) * estDist),
      y: round3(Math.max(0, (Number(origin.y) || 1.4) - 1.4)),
      z: round3((Number(origin.z) || 0) + (dz / hLen) * estDist),
    };
    if (gType === 'smoke') {
      this.activeSmokes.push({ pos, radius: 4.5, ttl: 18.0 });
      if (this.activeSmokes.length > 8) {
        this.activeSmokes.shift();
      }
    } else {
      this.activeFires.push({ pos, radius: 3.4, ttl: 7.0 });
      if (this.activeFires.length > 8) {
        this.activeFires.shift();
      }
    }
  }

  getActiveWorldEffects() {
    return {
      smokes: this.activeSmokes.map((s) => ({
        pos: { x: round3(s.pos.x), y: round3(s.pos.y), z: round3(s.pos.z) },
        radius: s.radius,
        ttl: round3(s.ttl),
      })),
      fires: this.activeFires.map((f) => ({
        pos: { x: round3(f.pos.x), y: round3(f.pos.y), z: round3(f.pos.z) },
        radius: f.radius,
        ttl: round3(f.ttl),
      })),
    };
  }

  /**
   * Apply authoritative damage from a human player onto an NPC bot, with bounded
   * WAN lag-compensation hitbox rewind (<= 250ms) and shared horizontal backstab validation.
   */
  applyHumanHitOnBot({
    fromId,
    fromName,
    fromTeam,
    botId,
    weaponId = 'ak47',
    damage = 0,
    armorDamage = 0,
    isHeadshot = false,
    isWallbang = false,
    isNoScope = false,
    clientTimeMs = null,
    hitPoint = null,
  } = {}) {
    const bot = this.bots.get(botId);
    if (!bot || !bot.alive) {
      return { ok: false, killed: false, hpRemaining: 0, bot: null };
    }
    const attacker = this._getEntityById(fromId);
    const resolvedTeam = fromTeam || attacker?.team || null;
    if (resolvedTeam && resolvedTeam === bot.team) {
      return {
        ok: false,
        killed: false,
        hpRemaining: bot.hp,
        bot: this._serializeBot(bot),
      };
    }

    // Bounded WAN lag-compensation rewind check (up to 250ms historical hitbox window)
    if (hitPoint && Array.isArray(bot.posHistory) && bot.posHistory.length > 0) {
      const nowMs = Date.now();
      const rewindMs = Number.isFinite(Number(clientTimeMs))
        ? Math.max(0, Math.min(250, nowMs - Number(clientTimeMs)))
        : 0;
      const rewound = sampleHitboxHistory(bot.posHistory, nowMs - rewindMs) || bot.pos;
      const dxCur = (Number(hitPoint.x) || 0) - bot.pos.x;
      const dzCur = (Number(hitPoint.z) || 0) - bot.pos.z;
      const dxRew = (Number(hitPoint.x) || 0) - rewound.x;
      const dzRew = (Number(hitPoint.z) || 0) - rewound.z;
      const minDist = Math.min(Math.hypot(dxCur, dzCur), Math.hypot(dxRew, dzRew));
      // Generous 3.5m sanity cap prevents spoofed hits while forgiving WAN movement jitter
      if (minDist > 3.5) {
        return {
          ok: false,
          killed: false,
          hpRemaining: bot.hp,
          bot: this._serializeBot(bot),
        };
      }
    }

    let resolvedDmg = Number(damage) || 0;
    if (weaponId === 'knife' && attacker?.pos) {
      const isBackstab = computeBackstabCheck(attacker.pos, bot.pos, bot.yaw, null, 0.25);
      if (isBackstab && resolvedDmg >= 65) {
        resolvedDmg = Math.max(resolvedDmg, WEAPONS.knife?.backstabDamage || 185);
      }
    }
    const clampedDmg = Math.max(1, Math.min(500, Math.round(resolvedDmg)));
    const clampedArmorDmg = Math.max(0, Math.min(100, Math.round(Number(armorDamage) || 0)));

    bot.hp = Math.max(0, bot.hp - clampedDmg);
    bot.armor = Math.max(0, bot.armor - clampedArmorDmg);
    bot.recentDamageTimer = 2.5;

    if (attacker) {
      if (!attacker.isBot) {
        attacker.spawnGraceTimer = 0;
      }
      const dx = attacker.pos.x - bot.pos.x;
      const dz = attacker.pos.z - bot.pos.z;
      if (dx * dx + dz * dz > 1e-4) {
        bot.targetYaw = Math.atan2(-dx, -dz);
      }
      const retaliateDelay = 0.18 + this._rand() * 0.06;
      if (bot.spottedEnemyId !== attacker.id) {
        bot.spottedEnemyId = attacker.id;
        bot.reactionTimer = retaliateDelay;
        bot.sightlineDuration = 0;
        bot.burstShotsRemaining = 0;
        bot.burstShotIndex = 0;
        bot.burstPauseTimer = 0;
      } else if (bot.reactionTimer > retaliateDelay) {
        bot.reactionTimer = retaliateDelay;
      }
      this._alertSquad(bot.team, attacker.pos, 26);
    }

    if (bot.hp <= 0) {
      this._killBot(bot, {
        killerId: fromId,
        killerName: fromName || attacker?.name || fromId || 'Unknown',
        killerTeam: resolvedTeam,
        weaponId,
        isHeadshot: Boolean(isHeadshot),
        isWallbang: Boolean(isWallbang),
        isNoScope: Boolean(isNoScope),
      });
      return {
        ok: true,
        killed: true,
        hpRemaining: 0,
        bot: this._serializeBot(bot),
      };
    }

    return {
      ok: true,
      killed: false,
      hpRemaining: bot.hp,
      bot: this._serializeBot(bot),
    };
  }

  _killBot(
    bot,
    {
      killerId,
      killerName,
      killerTeam,
      weaponId,
      isHeadshot = false,
      isWallbang = false,
      isNoScope = false,
    }
  ) {
    if (!bot.alive) {
      return;
    }
    bot.hp = 0;
    bot.alive = false;
    bot.deaths++;
    bot.planting = false;
    bot.defusing = false;
    if (this.mode !== GAME_MODE.COMPETITIVE) {
      bot.respawnTimer = DM_RESPAWN_DELAY;
    }

    if (this.bomb.plantingEntityId === bot.id) {
      this.bomb.plantingEntityId = null;
      this.bomb.plantProgress = 0;
    }
    if (this.bomb.defusingEntityId === bot.id) {
      this.bomb.defusingEntityId = null;
      this.bomb.defuseProgress = 0;
    }
    if (this.bomb.carrierId === bot.id) {
      this._dropBombAt(bot.pos);
    }

    this._awardKillCredit(killerId, killerTeam, weaponId);

    this._emit('player_killed', {
      killerId,
      killerName,
      killerTeam,
      victimId: bot.id,
      victimName: bot.name,
      victimTeam: bot.team,
      weaponId,
      isHeadshot: Boolean(isHeadshot),
      isWallbang: Boolean(isWallbang),
      isNoScope: Boolean(isNoScope),
    });

    this._emit('bots_sync', { bots: this.getBotsSnapshot() });
    this._checkCompetitiveElimination();
  }

  /**
   * Authoritatively record a human player's death (by another human or NPC).
   * Idempotent if victim is already dead so duplicate reports never double-score.
   */
  recordHumanKilled({
    killerId,
    killerName,
    killerTeam,
    victimId,
    victimName,
    victimTeam,
    weaponId = 'ak47',
    isHeadshot = false,
    isWallbang = false,
    isNoScope = false,
  } = {}) {
    const victim = this.humans.get(victimId);
    if (victim && !victim.alive) {
      return { ok: false, duplicate: true };
    }

    const killer = this._getEntityById(killerId);
    const resolvedKillerName = killerName || killer?.name || killerId || 'Unknown';
    const resolvedKillerTeam = killerTeam || killer?.team || null;
    const resolvedVictimName = victimName || victim?.name || victimId || 'Unknown';
    const resolvedVictimTeam = victimTeam || victim?.team || null;

    if (victim) {
      victim.hp = 0;
      victim.alive = false;
      victim.deaths++;
      if (this.mode !== GAME_MODE.COMPETITIVE) {
        victim.respawnTimer = DM_RESPAWN_DELAY;
      }
      if (this.bomb.plantingEntityId === victim.id) {
        this.bomb.plantingEntityId = null;
        this.bomb.plantProgress = 0;
      }
      if (this.bomb.defusingEntityId === victim.id) {
        this.bomb.defusingEntityId = null;
        this.bomb.defuseProgress = 0;
      }
      if (this.bomb.carrierId === victim.id) {
        this._dropBombAt(victim.pos);
      }
    }

    this._awardKillCredit(killerId, resolvedKillerTeam, weaponId);

    this._emit('player_killed', {
      killerId,
      killerName: resolvedKillerName,
      killerTeam: resolvedKillerTeam,
      victimId,
      victimName: resolvedVictimName,
      victimTeam: resolvedVictimTeam,
      weaponId,
      isHeadshot: Boolean(isHeadshot),
      isWallbang: Boolean(isWallbang),
      isNoScope: Boolean(isNoScope),
    });

    this._emit('match_sync', this.getMatchSnapshot());
    this._checkCompetitiveElimination();
    return { ok: true, duplicate: false };
  }

  /**
   * Process authoritative C4 bomb interactions initiated by human players.
   */
  handleHumanBombEvent({ actorId, action, siteId = null, pos = null } = {}) {
    if (this.mode !== GAME_MODE.COMPETITIVE) {
      return { ok: false, reason: 'C4 inactive outside Competitive mode' };
    }
    const actor = this._getEntityById(actorId);
    if (!actor || !actor.alive) {
      return { ok: false, reason: 'Actor not alive' };
    }

    const resolvedPos = pos ? { x: pos.x || 0, y: pos.y || 0, z: pos.z || 0 } : { ...actor.pos };

    if (action === 'planted') {
      if (actor.team !== TEAM.T || this.match.phase !== ROUND_PHASE.LIVE) {
        return { ok: false, reason: 'Cannot plant C4 right now' };
      }
      const resolvedSite = siteId || this._detectSiteAtPos(resolvedPos) || 'A';
      this.bomb.state = 'planted';
      this.bomb.carrierId = null;
      this.bomb.plantingEntityId = null;
      this.bomb.plantProgress = 0;
      this.bomb.plantedSite = resolvedSite;
      this.bomb.pos = resolvedPos;
      this.bomb.fuseRemaining = BOMB_CONFIG.FUSE_TIME;
      this.bomb.wasPlantedThisRound = true;

      this.economy.addMoney(actor, ECONOMY.PLANT_BONUS);
      this.match.onBombPlanted(actor.id);
      this.match.phaseTimer = this.bomb.fuseRemaining;

      this._emit('bomb_event', {
        action: 'planted',
        actorId: actor.id,
        actorName: actor.name,
        siteId: resolvedSite,
        pos: { ...resolvedPos },
        fuseTime: BOMB_CONFIG.FUSE_TIME,
      });
      this._emit('system_chat', {
        text: `C4 planted at Site ${resolvedSite} by ${actor.name}!`,
      });
      this._emit('match_sync', this.getMatchSnapshot());
      return { ok: true, siteId: resolvedSite };
    }

    if (action === 'defused') {
      if (actor.team !== TEAM.CT || this.bomb.state !== 'planted') {
        return { ok: false, reason: 'Cannot defuse C4 right now' };
      }
      this.bomb.state = 'defused';
      this.bomb.defusingEntityId = null;
      this.bomb.defuseProgress = 0;
      this.match.roundDefuserId = actor.id;
      this.economy.addMoney(actor, ECONOMY.DEFUSE_BONUS);

      this._emit('bomb_event', {
        action: 'defused',
        actorId: actor.id,
        actorName: actor.name,
        siteId: this.bomb.plantedSite,
        pos: { ...this.bomb.pos },
      });
      this._emit('system_chat', {
        text: `C4 defused by ${actor.name}!`,
      });
      this._concludeCompetitiveRound(TEAM.CT, 'bomb_defused');
      return { ok: true };
    }

    if (action === 'dropped' && this.bomb.carrierId === actor.id) {
      this._dropBombAt(resolvedPos);
      return { ok: true };
    }

    if (action === 'pickup' && actor.team === TEAM.T && this.bomb.state === 'dropped') {
      this.bomb.state = 'carried';
      this.bomb.carrierId = actor.id;
      this.bomb.pos = { ...actor.pos };
      this._emit('bomb_event', {
        action: 'pickup',
        actorId: actor.id,
        actorName: actor.name,
        pos: { ...actor.pos },
      });
      return { ok: true };
    }

    if (
      action === 'plant_start' ||
      action === 'plant_cancel' ||
      action === 'defuse_start' ||
      action === 'defuse_cancel'
    ) {
      this._emit('bomb_event', {
        action,
        actorId: actor.id,
        actorName: actor.name,
        siteId,
        pos: resolvedPos,
      });
      return { ok: true };
    }

    return { ok: false, reason: 'Unhandled bomb action' };
  }

  _detectSiteAtPos(pos) {
    const sites = this._mapData?.bombsites;
    if (!sites) {
      return null;
    }
    for (const [id, site] of Object.entries(sites)) {
      if (distXZ(pos, site) <= (site.radius || 7) + 1.5) {
        return id;
      }
    }
    return null;
  }

  _checkCompetitiveElimination() {
    if (this.mode !== GAME_MODE.COMPETITIVE) {
      return false;
    }
    if (this.match.phase !== ROUND_PHASE.LIVE && this.match.phase !== ROUND_PHASE.BOMB_PLANTED) {
      return false;
    }
    const ctAlive = this._getLivingCombatants(TEAM.CT).length;
    const tAlive = this._getLivingCombatants(TEAM.T).length;
    const elim = this.match.checkElimination({
      ctAlive,
      tAlive,
      bombPlanted: this.bomb.state === 'planted',
    });
    if (elim) {
      this._concludeCompetitiveRound(elim.winner, elim.reason);
      return true;
    }
    return false;
  }

  _concludeCompetitiveRound(winnerTeam, reason) {
    const allEntities = this._getAllCombatants();
    const res = this.match.endCompetitiveRound(winnerTeam, reason, allEntities);
    if (!res) {
      return;
    }

    if (res.mvp?.id) {
      const mvpEntity = this._getEntityById(res.mvp.id);
      if (mvpEntity) {
        mvpEntity.mvps = (mvpEntity.mvps || 0) + 1;
      }
    }

    const payouts = this.economy.computeRoundEndRewards(
      winnerTeam,
      reason,
      this.bomb.wasPlantedThisRound
    );
    for (const entity of allEntities) {
      const bonus = payouts[entity.team] || 0;
      this.economy.addMoney(entity, bonus);
    }

    this._emit('round_end', {
      roundNumber: this.match.roundNumber,
      winnerTeam: res.winnerTeam,
      reason: res.reason,
      mvp: res.mvp,
      score: { ...this.match.score },
      payouts,
      matchEnded: res.matchEnded,
      matchWinner: res.matchWinner || null,
    });

    this._emit('system_chat', {
      text: `${teamDisplayName(winnerTeam)} win Round ${this.match.roundNumber} (${reason.replace(/_/g, ' ')}) — Score CT ${this.match.score[TEAM.CT]} : ${this.match.score[TEAM.T]} T`,
    });

    if (res.matchEnded) {
      this._beginMatchEndIntermission(res.matchWinner);
    } else {
      this._emit('match_sync', this.getMatchSnapshot());
    }
  }

  _beginMatchEndIntermission(matchWinner) {
    this.intermissionTimer = this.intermissionDuration;
    const nextMapId = this.getNextMapId();
    const nextDisplayName = MAPS[nextMapId]?.displayName || nextMapId;

    this._emit('match_end', {
      mapId: this.mapId,
      mode: this.mode,
      matchWinner,
      score: { ...this.match.score },
      nextMapId,
      nextMapDisplayName: nextDisplayName,
      intermissionSeconds: this.intermissionDuration,
    });
    this._emit('system_chat', {
      text: `Match complete (${matchWinner === 'DRAW' ? 'Draw' : `${teamDisplayName(matchWinner)} Victory`})! Next map: ${nextDisplayName} in ${Math.round(this.intermissionDuration)}s...`,
    });
    this._emit('match_sync', this.getMatchSnapshot());
  }

  _performHalftimeSwap() {
    this.economy.resetMatch();
    for (const h of this.humans.values()) {
      if (h.team === TEAM.CT) {
        h.team = TEAM.T;
      } else if (h.team === TEAM.T) {
        h.team = TEAM.CT;
      }
      h.money = ECONOMY.START_MONEY;
      h.armor = 0;
      h.hasHelmet = false;
      h.hasDefuseKit = false;
      h.weaponId = this._starterWeaponForTeam(h.team);
    }
    for (const b of this.bots.values()) {
      b.team = b.team === TEAM.CT ? TEAM.T : TEAM.CT;
      b.money = ECONOMY.START_MONEY;
      b.armor = 0;
      b.hasHelmet = false;
      b.hasDefuseKit = false;
      b.weaponId = this._starterWeaponForTeam(b.team);
    }

    this._emit('system_chat', {
      text: `HALFTIME — Sides swapped! Score CT ${this.match.score[TEAM.CT]} : ${this.match.score[TEAM.T]} T`,
    });
    this._emit('match_sync', this.getMatchSnapshot());
    this._emit('bots_sync', { bots: this.getBotsSnapshot() });
  }

  _turnBotTowardTargetYaw(bot, dt, inCombat = false) {
    const diff = angleDiff(bot.yaw, bot.targetYaw);
    const turnRate = inCombat ? 12 : 9;
    const maxStep = turnRate * dt;
    if (Math.abs(diff) <= maxStep) {
      bot.yaw = wrapAngle(bot.targetYaw);
    } else {
      bot.yaw = wrapAngle(bot.yaw + Math.sign(diff) * maxStep);
    }
  }

  _sampleSpreadAngle(sigma) {
    return (this._rand() - this._rand()) * SQRT6 * sigma;
  }

  _tryNudgeBot(bot, dx, dz) {
    const oldX = bot.pos.x;
    const oldY = bot.pos.y;
    const oldZ = bot.pos.z;
    const resolved = this._resolveHorizontalCollision(oldX + dx, oldY, oldZ + dz);
    const nextY = this._getGroundHeight(resolved.x, resolved.z, oldY);
    if (oldY > 0.6 && nextY < oldY - 0.8) {
      return 0;
    }
    const moved = Math.hypot(resolved.x - oldX, resolved.z - oldZ);
    if (moved < 1e-4) {
      return 0;
    }
    bot.pos.x = resolved.x;
    bot.pos.z = resolved.z;
    if (nextY >= oldY) {
      bot.pos.y = nextY;
    } else {
      bot.pos.y += (nextY - oldY) * 0.5;
    }
    return moved;
  }

  _applyBotSeparation(bot, dt) {
    if (!bot || !bot.alive) {
      return;
    }
    const botAnchored = Boolean(bot.planting || bot.defusing);

    for (const other of this.bots.values()) {
      if (!other.alive || other.id === bot.id) {
        continue;
      }
      if (Math.abs((bot.pos.y || 0) - (other.pos.y || 0)) > 1.5) {
        continue;
      }
      const dx = bot.pos.x - other.pos.x;
      const dz = bot.pos.z - other.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist >= SEPARATION_RADIUS) {
        continue;
      }

      const otherAnchored = Boolean(other.planting || other.defusing);
      if (botAnchored && otherAnchored) {
        continue;
      }

      let ux;
      let uz;
      if (dist < 0.05) {
        const tieAngle = hashIdAngle(bot.id, other.id, bot.spotSeed || 0, other.spotSeed || 0);
        ux = Math.cos(tieAngle);
        uz = Math.sin(tieAngle);
      } else {
        ux = dx / dist;
        uz = dz / dist;
      }

      const overlap = SEPARATION_RADIUS - dist;
      let push;
      if (dist < SEPARATION_HARD_RADIUS) {
        const hardDepth = SEPARATION_HARD_RADIUS - dist;
        const hardStep = Math.max(hardDepth * 0.58, (3.4 + hardDepth * 6.0) * dt);
        push = Math.min(overlap * 0.62, hardStep);
      } else {
        const t = (SEPARATION_RADIUS - dist) / (SEPARATION_RADIUS - SEPARATION_HARD_RADIUS);
        push = Math.min(overlap * 0.4, t * 2.2 * dt);
      }

      if (botAnchored) {
        this._tryNudgeBot(other, -ux * push * 2, -uz * push * 2);
      } else if (otherAnchored) {
        this._tryNudgeBot(bot, ux * push * 2, uz * push * 2);
      } else {
        const movedA = this._tryNudgeBot(bot, ux * push, uz * push);
        const movedB = this._tryNudgeBot(other, -ux * push, -uz * push);

        // If a wall blocked one side, compensate on the free side or slide tangentially
        const afterDist = distXZ(bot.pos, other.pos);
        if (afterDist < SEPARATION_HARD_RADIUS && movedA + movedB < push * 0.8) {
          if (movedA < push * 0.4) {
            this._tryNudgeBot(other, -ux * push, -uz * push);
          } else if (movedB < push * 0.4) {
            this._tryNudgeBot(bot, ux * push, uz * push);
          }
          if (distXZ(bot.pos, other.pos) < SEPARATION_HARD_RADIUS) {
            const tx = -uz;
            const tz = ux;
            const slide = Math.max(0.18, push);
            this._tryNudgeBot(bot, tx * slide, tz * slide);
            this._tryNudgeBot(other, -tx * slide, -tz * slide);
          }
        }
      }
    }

    // Also keep bots from clipping inside living humans (only nudging the bot)
    if (!botAnchored) {
      for (const h of this.humans.values()) {
        if (!h.alive || (h.team !== TEAM.CT && h.team !== TEAM.T)) {
          continue;
        }
        if (Math.abs((bot.pos.y || 0) - (h.pos.y || 0)) > 1.5) {
          continue;
        }
        const dx = bot.pos.x - h.pos.x;
        const dz = bot.pos.z - h.pos.z;
        const dist = Math.hypot(dx, dz);
        const minHumanSep = bot.team === h.team ? 1.15 : 0.95;
        if (dist >= minHumanSep) {
          continue;
        }
        let ux;
        let uz;
        if (dist < 0.05) {
          const tieAngle = hashIdAngle(bot.id, h.id, bot.spotSeed || 0, 1);
          ux = Math.cos(tieAngle);
          uz = Math.sin(tieAngle);
        } else {
          ux = dx / dist;
          uz = dz / dist;
        }
        const push = Math.min(minHumanSep - dist, Math.max(0.18, (minHumanSep - dist) * 0.75));
        this._tryNudgeBot(bot, ux * push, uz * push);
      }
    }
  }

  _applyAllBotSeparations(dt) {
    const living = [];
    for (const b of this.bots.values()) {
      if (b.alive) {
        living.push(b);
      }
    }
    if (living.length < 2) {
      if (living.length === 1) {
        this._applyBotSeparation(living[0], dt);
      }
      return;
    }

    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < living.length; i++) {
        this._applyBotSeparation(living[i], dt);
      }
      // Early-exit once every pair is comfortably above hard separation threshold
      let needsAnotherPass = false;
      for (let i = 0; i < living.length && !needsAnotherPass; i++) {
        for (let j = i + 1; j < living.length; j++) {
          if (
            Math.abs((living[i].pos.y || 0) - (living[j].pos.y || 0)) <= 1.5 &&
            distXZ(living[i].pos, living[j].pos) < 1.05
          ) {
            needsAnotherPass = true;
            break;
          }
        }
      }
      if (!needsAnotherPass) {
        break;
      }
    }

    for (let i = 0; i < living.length; i++) {
      const b = living[i];
      if (this.bomb.state === 'carried' && this.bomb.carrierId === b.id) {
        this.bomb.pos = { ...b.pos };
      }
    }
  }

  _pickBotGoal(bot, enemies, roles = {}) {
    if (this.mode !== GAME_MODE.COMPETITIVE) {
      // Deathmatch / Arms Race: hunt closest living enemy with slight flank spread
      if (enemies.length > 0) {
        let closest = enemies[0];
        let bestD = distSq3(bot.pos, closest.pos);
        for (let i = 1; i < enemies.length; i++) {
          const d = distSq3(bot.pos, enemies[i].pos);
          if (d < bestD) {
            bestD = d;
            closest = enemies[i];
          }
        }
        const dHoriz = distXZ(bot.pos, closest.pos);
        if (dHoriz > 7.0) {
          return this._findClearOffsetSpot(closest.pos, 2.2, 4.0, bot.spotSeed || 0, {
            preferSameElevation: true,
          });
        }
        return closest.pos;
      }
      return this._findMidDefendSpot(bot.spotSeed || 0);
    }

    const sites = this._mapData?.bombsites || {};

    if (bot.team === TEAM.T) {
      if (this.bomb.state === 'planted') {
        if (bot.alertTimer > 0 && bot.alertPos && distXZ(bot.alertPos, this.bomb.pos) < 26) {
          return bot.alertPos;
        }
        if (!bot.postPlantAnchor) {
          bot.postPlantAnchor = this._findClearOffsetSpot(
            this.bomb.pos,
            3.6,
            7.2,
            bot.spotSeed || 0,
            { preferSameElevation: true }
          );
        }
        return bot.postPlantAnchor;
      }

      if (this.bomb.state === 'dropped') {
        if (roles.designatedRetrieverId === bot.id) {
          return this.bomb.pos;
        }
        return this._findClearOffsetSpot(this.bomb.pos, 3.2, 5.8, bot.spotSeed || 0, {
          preferSameElevation: true,
        });
      }

      if (this.bomb.carrierId === bot.id) {
        const site = sites[bot.targetSite] || sites.A || { x: 0, y: 0, z: 0, radius: 7 };
        if (!bot.holdAnchor || distXZ(bot.holdAnchor, site) > (site.radius || 7) * 0.8) {
          bot.holdAnchor = this._findClearOffsetSpot(site, 1.4, 4.2, bot.spotSeed || 0, {
            preferSameElevation: true,
            mustStayInSiteId: bot.targetSite,
          });
        }
        return bot.holdAnchor;
      }

      if (bot.alertTimer > 0 && bot.alertPos) {
        return bot.alertPos;
      }

      if (bot.stagingGoal) {
        if (distXZ(bot.pos, bot.stagingGoal) < 5.5) {
          bot.stagingGoal = null;
          bot.path = [];
          bot.repathTimer = 0;
        } else {
          return bot.stagingGoal;
        }
      }

      if (!bot.holdAnchor) {
        this._assignSingleBotTactic(bot);
      }
      return bot.holdAnchor || sites[bot.targetSite] || sites.A || { x: 0, y: 0, z: 0 };
    }

    // CT Defenders
    if (this.bomb.state === 'planted') {
      if (roles.designatedDefuserId === bot.id) {
        return this.bomb.pos;
      }
      if (!bot.postPlantAnchor) {
        bot.postPlantAnchor = this._findClearOffsetSpot(
          this.bomb.pos,
          3.2,
          6.4,
          bot.spotSeed || 0,
          { preferSameElevation: true }
        );
      }
      return bot.postPlantAnchor;
    }

    if (bot.alertTimer > 0 && bot.alertPos) {
      return bot.alertPos;
    }

    if (!bot.holdAnchor) {
      this._assignSingleBotTactic(bot);
    }
    return bot.holdAnchor || sites[bot.defendRole] || sites.A || { x: 0, y: 0, z: -8 };
  }

  _moveBotAlongPath(bot, goalPos, dt) {
    const goalDist = distXZ(bot.pos, goalPos);
    const goalVertDiff = Math.abs((goalPos.y !== undefined ? goalPos.y : bot.pos.y) - bot.pos.y);

    // Already holding at assigned tactical spot: hold angle smoothly instead of jittering/piling
    if (goalDist < 0.9 && goalVertDiff < 1.25) {
      bot.path = [];
      bot.pathIndex = 0;
      bot.isMoving = false;
      bot.stuckTimer = 0;
      bot.idleHoldTimer = (bot.idleHoldTimer || 0) + dt;

      if (!bot.spottedEnemyId) {
        const watchX = 0 - bot.pos.x;
        const watchZ = (bot.team === TEAM.CT ? 10 : -10) - bot.pos.z;
        const baseWatchYaw = Math.atan2(-watchX, -watchZ);
        bot.targetYaw =
          baseWatchYaw + Math.sin(this._simTime * 1.15 + (bot.spotSeed || 0) * 1.7) * 0.48;
        this._turnBotTowardTargetYaw(bot, dt, false);
        bot.pitch = 0;
      }

      // Mid defenders and T lurkers actively patrol when quiet
      const shouldRoam =
        this.mode === GAME_MODE.COMPETITIVE &&
        this.bomb.state !== 'planted' &&
        this.bomb.carrierId !== bot.id &&
        ((bot.team === TEAM.CT && bot.defendRole === 'MID') ||
          (bot.team === TEAM.T && bot.isLurker));
      if (shouldRoam && bot.idleHoldTimer > 5.0) {
        const avoid = [];
        for (const other of this.bots.values()) {
          if (other.alive && other.id !== bot.id && other.team === bot.team) {
            avoid.push(other.pos);
          }
        }
        bot.holdAnchor = this._findPatrolSpot(bot, avoid);
        bot.idleHoldTimer = 0;
        bot.repathTimer = 0;
      }
      bot.lastPos.x = bot.pos.x;
      bot.lastPos.y = bot.pos.y;
      bot.lastPos.z = bot.pos.z;
      return;
    }

    bot.idleHoldTimer = 0;
    bot.repathTimer -= dt;
    if (bot.repathTimer <= 0 || bot.path.length === 0 || bot.pathIndex >= bot.path.length) {
      bot.path = this._computePath(bot.pos, goalPos);
      bot.pathIndex = 0;
      bot.repathTimer = 1.6 + this._rand() * 0.8;
    }

    // Consume reached waypoints and smooth corner-cutting lookahead
    while (bot.pathIndex < bot.path.length) {
      const wp = bot.path[bot.pathIndex];
      const isLast = bot.pathIndex === bot.path.length - 1;
      const wpDist = distXZ(bot.pos, wp);
      const reachRadius = isLast ? 0.9 : 1.85;
      if (wpDist < reachRadius && Math.abs((wp.y ?? bot.pos.y) - bot.pos.y) < 1.6) {
        bot.pathIndex++;
        continue;
      }
      if (!isLast && wpDist < 3.2) {
        const nextWp = bot.path[bot.pathIndex + 1];
        if (
          Math.abs((nextWp.y ?? bot.pos.y) - bot.pos.y) < 1.2 &&
          this._isSegmentClear(bot.pos, nextWp)
        ) {
          bot.pathIndex++;
          continue;
        }
      }
      break;
    }

    let moveTarget =
      bot.path.length > 0 && bot.pathIndex < bot.path.length ? bot.path[bot.pathIndex] : goalPos;

    // Subtle per-bot lateral lane offset on intermediate waypoints so squads don't form single-file stacks
    const isIntermediateWp = bot.path.length > 0 && bot.pathIndex < bot.path.length - 1;
    if (isIntermediateWp) {
      const laneSlot = ((bot.spotSeed || 0) % 3) - 1; // -1, 0, +1
      if (laneSlot !== 0) {
        const segDx = moveTarget.x - bot.pos.x;
        const segDz = moveTarget.z - bot.pos.z;
        const segDist = Math.hypot(segDx, segDz);
        if (segDist > 2.4) {
          const perpX = -segDz / segDist;
          const perpZ = segDx / segDist;
          const offX = moveTarget.x + perpX * laneSlot * 1.1;
          const offZ = moveTarget.z + perpZ * laneSlot * 1.1;
          const offY = this._getGroundHeight(offX, offZ, moveTarget.y ?? bot.pos.y);
          if (
            Math.abs(offY - (moveTarget.y ?? bot.pos.y)) < 0.7 &&
            this._isPointClear(offX, offY, offZ, PLAYER_RADIUS + 0.14)
          ) {
            moveTarget = { x: offX, y: offY, z: offZ };
          }
        }
      }
    }

    const dx = moveTarget.x - bot.pos.x;
    const dz = moveTarget.z - bot.pos.z;
    const horizDist = Math.hypot(dx, dz);
    if (horizDist < 0.25) {
      bot.isMoving = false;
      return;
    }

    let nx = dx / horizDist;
    let nz = dz / horizDist;

    // Active lateral & anti-stacking separation steering while moving along paths
    let sepX = 0;
    let sepZ = 0;
    const steerSepRadius = 2.15;
    for (const other of this.bots.values()) {
      if (!other.alive || other.id === bot.id) {
        continue;
      }
      if (Math.abs((bot.pos.y || 0) - (other.pos.y || 0)) > 1.5) {
        continue;
      }
      const ox = bot.pos.x - other.pos.x;
      const oz = bot.pos.z - other.pos.z;
      const d = Math.hypot(ox, oz);
      if (d < steerSepRadius) {
        let rx;
        let rz;
        if (d < 0.05) {
          const tieAng = hashIdAngle(bot.id, other.id, bot.spotSeed || 0, other.spotSeed || 0);
          rx = Math.cos(tieAng);
          rz = Math.sin(tieAng);
        } else {
          rx = ox / d;
          rz = oz / d;
        }
        const weight = ((steerSepRadius - d) / steerSepRadius) * (d < 1.25 ? 1.55 : 0.85);
        sepX += rx * weight;
        sepZ += rz * weight;
        // Add lateral pass-around bias if approaching another bot head-on or from behind
        const sideSign = bot.id < other.id ? 1 : -1;
        sepX += -rz * sideSign * weight * 0.45;
        sepZ += rx * sideSign * weight * 0.45;
      }
    }

    const blendX = nx + sepX;
    const blendZ = nz + sepZ;
    const blendMag = Math.hypot(blendX, blendZ);
    if (blendMag > 0.01) {
      nx = blendX / blendMag;
      nz = blendZ / blendMag;
    }

    const weaponDef = WEAPONS[bot.weaponId] || WEAPONS.usps;
    const speed = PHYSICS.BASE_MAX_SPEED * (weaponDef.moveSpeedRatio || 0.9) * 0.86;
    const step = Math.min(Math.max(horizDist, 0.35), speed * dt);

    const prevX = bot.pos.x;
    const prevZ = bot.pos.z;
    let resolved = this._resolveHorizontalCollision(
      prevX + nx * step,
      bot.pos.y,
      prevZ + nz * step
    );
    let moved = Math.hypot(resolved.x - prevX, resolved.z - prevZ);

    // Axis wall-slide fallback so bots glide smoothly around crate corners & doorways
    if (moved < step * 0.35) {
      const slideX = this._resolveHorizontalCollision(prevX + nx * step, bot.pos.y, prevZ);
      const slideZ = this._resolveHorizontalCollision(prevX, bot.pos.y, prevZ + nz * step);
      const distX = Math.hypot(slideX.x - prevX, slideX.z - prevZ);
      const distZ = Math.hypot(slideZ.x - prevX, slideZ.z - prevZ);
      if (distX > moved && distX >= distZ) {
        resolved = slideX;
        moved = distX;
      } else if (distZ > moved) {
        resolved = slideZ;
        moved = distZ;
      }
    }

    bot.pos.x = resolved.x;
    bot.pos.z = resolved.z;
    const groundY = this._getGroundHeight(resolved.x, resolved.z, bot.pos.y);
    if (groundY >= bot.pos.y) {
      bot.pos.y = groundY;
    } else {
      bot.pos.y += (groundY - bot.pos.y) * Math.min(1, dt * 14);
      if (Math.abs(groundY - bot.pos.y) < 0.01) {
        bot.pos.y = groundY;
      }
    }
    bot.isMoving = moved > 0.015;

    if (!bot.spottedEnemyId) {
      bot.targetYaw = Math.atan2(-nx, -nz);
      this._turnBotTowardTargetYaw(bot, dt, false);
      bot.pitch = 0;
    }

    // Corner-catch stuck recovery
    const frameMoved = distXZ(bot.pos, bot.lastPos);
    if (frameMoved < 0.03 * dt * 20) {
      bot.stuckTimer += dt;
      if (bot.stuckTimer > 0.85) {
        bot.stuckTimer = 0;
        bot.repathTimer = 0;
        bot.strafeDir = -(bot.strafeDir || 1);
        const side = bot.strafeDir;
        const nudged = this._resolveHorizontalCollision(
          bot.pos.x + -nz * side * 0.75,
          bot.pos.y,
          bot.pos.z + nx * side * 0.75
        );
        bot.pos.x = nudged.x;
        bot.pos.z = nudged.z;
      }
    } else {
      bot.stuckTimer = 0;
    }
    bot.lastPos.x = bot.pos.x;
    bot.lastPos.y = bot.pos.y;
    bot.lastPos.z = bot.pos.z;
  }

  _strafeBotInCombat(bot, spotted, weaponDef, dt) {
    const dx = spotted.pos.x - bot.pos.x;
    const dz = spotted.pos.z - bot.pos.z;
    const dist = Math.max(0.01, Math.hypot(dx, dz));
    const toX = dx / dist;
    const toZ = dz / dist;
    const rightX = -toZ;
    const rightZ = toX;

    bot.strafeTimer = (bot.strafeTimer || 0) - dt;
    if (bot.strafeTimer <= 0) {
      bot.strafeTimer = 0.45 + this._rand() * 0.55;
      bot.strafeDir = -(bot.strafeDir || 1);
      bot.isCrouching = dist <= 10.5 && !weaponDef.hasScope && this._rand() < 0.24;
    }

    let moveX;
    let moveZ;
    let speed;
    if (dist > 13.5 && !weaponDef.hasScope) {
      bot.isCrouching = false;
      moveX = toX * 0.55 + rightX * (bot.strafeDir || 1) * 0.72;
      moveZ = toZ * 0.55 + rightZ * (bot.strafeDir || 1) * 0.72;
      speed = 3.35;
    } else {
      const fwdBias = weaponDef.hasScope ? 0 : dist > 7.5 ? 0.18 : dist < 3.4 ? -0.25 : 0;
      moveX = toX * fwdBias + rightX * (bot.strafeDir || 1);
      moveZ = toZ * fwdBias + rightZ * (bot.strafeDir || 1);
      speed = bot.isCrouching ? 1.25 : 2.85;
    }

    // Add separation repulsion so bots strafe apart during squad firefights
    for (const other of this.bots.values()) {
      if (!other.alive || other.id === bot.id) {
        continue;
      }
      if (Math.abs((bot.pos.y || 0) - (other.pos.y || 0)) > 1.5) {
        continue;
      }
      const ox = bot.pos.x - other.pos.x;
      const oz = bot.pos.z - other.pos.z;
      const od = Math.hypot(ox, oz);
      if (od < 2.2) {
        const ux =
          od < 0.05
            ? Math.cos(hashIdAngle(bot.id, other.id, bot.spotSeed, other.spotSeed))
            : ox / od;
        const uz =
          od < 0.05
            ? Math.sin(hashIdAngle(bot.id, other.id, bot.spotSeed, other.spotSeed))
            : oz / od;
        const w = ((2.2 - od) / 2.2) * 1.4;
        moveX += ux * w;
        moveZ += uz * w;
      }
    }

    const mag = Math.hypot(moveX, moveZ);
    if (mag < 0.01) {
      bot.isMoving = false;
      return;
    }
    const step = speed * dt;
    const prevX = bot.pos.x;
    const prevY = bot.pos.y;
    const prevZ = bot.pos.z;
    const resolved = this._resolveHorizontalCollision(
      prevX + (moveX / mag) * step,
      prevY,
      prevZ + (moveZ / mag) * step
    );
    const nextY = this._getGroundHeight(resolved.x, resolved.z, prevY);
    if (prevY > 0.6 && nextY < prevY - 0.65) {
      bot.strafeDir = -(bot.strafeDir || 1);
      bot.isMoving = false;
      return;
    }
    const moved = Math.hypot(resolved.x - prevX, resolved.z - prevZ);
    bot.pos.x = resolved.x;
    bot.pos.z = resolved.z;
    if (nextY >= prevY) {
      bot.pos.y = nextY;
    } else {
      bot.pos.y += (nextY - prevY) * Math.min(1, dt * 14);
    }
    bot.isMoving = moved > 0.015;
    bot.lastPos.x = bot.pos.x;
    bot.lastPos.y = bot.pos.y;
    bot.lastPos.z = bot.pos.z;
  }

  _tickBotCombat(bot, enemies, dt) {
    if (bot.reloadTimer > 0) {
      bot.reloadTimer -= dt;
      if (bot.reloadTimer <= 0) {
        bot.reloadTimer = 0;
        bot.ammo = WEAPONS[bot.weaponId]?.clipSize || 30;
      }
      this._turnBotTowardTargetYaw(bot, dt, true);
      return null;
    }

    const weapon = WEAPONS[bot.weaponId] || WEAPONS.usps;
    const botEye = {
      x: bot.pos.x,
      y: bot.pos.y + (bot.isCrouching ? EYE_HEIGHT_CROUCH : EYE_HEIGHT),
      z: bot.pos.z,
    };
    const botFwdX = -Math.sin(bot.yaw);
    const botFwdZ = -Math.cos(bot.yaw);
    const maxVisionRange = weapon.hasScope ? 76 : 64;
    let visibleTarget = null;
    let bestDistSq = maxVisionRange * maxVisionRange;

    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (!enemy.alive) {
        continue;
      }
      // Drop-in / spawn grace protects newly joined humans from instant frame-0 fire
      if (!enemy.isBot && (enemy.spawnGraceTimer || 0) > 0) {
        continue;
      }
      const dSq = distSq3(bot.pos, enemy.pos);
      if (dSq > bestDistSq) {
        continue;
      }

      // Forward vision cone: ignore enemies behind the bot unless close footsteps (<5.5m),
      // recently damaged, or already tracking this enemy
      const distance = Math.sqrt(dSq);
      if (distance >= 5.5 && bot.recentDamageTimer <= 0 && bot.spottedEnemyId !== enemy.id) {
        const ex = enemy.pos.x - bot.pos.x;
        const ez = enemy.pos.z - bot.pos.z;
        const hDist = Math.hypot(ex, ez);
        const dot = hDist > 0.01 ? (ex * botFwdX + ez * botFwdZ) / hDist : 1;
        if (dot < -0.15) {
          continue;
        }
      }

      const enemyEye = {
        x: enemy.pos.x,
        y: (enemy.pos.y || 0) + (enemy.isCrouching ? EYE_HEIGHT_CROUCH : EYE_HEIGHT),
        z: enemy.pos.z,
      };
      if (hasLineOfSight(botEye, enemyEye, this._aabbs)) {
        bestDistSq = dSq;
        visibleTarget = enemy;
      }
    }

    if (!visibleTarget) {
      bot.spottedEnemyId = null;
      bot.reactionTimer = 0;
      bot.sightlineDuration = 0;
      bot.burstShotsRemaining = 0;
      bot.burstShotIndex = 0;
      return null;
    }

    if (bot.spottedEnemyId !== visibleTarget.id) {
      bot.spottedEnemyId = visibleTarget.id;
      const baseReact = (this.difficulty.reactionMs || 400) / 1000;
      if (bot.recentDamageTimer > 0) {
        bot.reactionTimer = Math.min(baseReact, 0.18 + this._rand() * 0.06);
      } else {
        bot.reactionTimer = baseReact * (0.9 + this._rand() * 0.3);
      }
      bot.sightlineDuration = 0;
      bot.burstShotsRemaining = 0;
      bot.burstShotIndex = 0;
      bot.burstPauseTimer = 0;
      this._alertSquad(bot.team, visibleTarget.pos, 26);
    }

    const targetFeetY = visibleTarget.pos.y || 0;
    const targetEyeY = targetFeetY + (visibleTarget.isCrouching ? EYE_HEIGHT_CROUCH : EYE_HEIGHT);
    const targetHeadY = targetEyeY - 0.04;
    const aimRefY = targetEyeY - 0.2;

    const dx = visibleTarget.pos.x - botEye.x;
    const dy = aimRefY - botEye.y;
    const dz = visibleTarget.pos.z - botEye.z;
    const horizDist = Math.max(0.01, Math.hypot(dx, dz));
    bot.targetYaw = Math.atan2(-dx, -dz);
    this._turnBotTowardTargetYaw(bot, dt, true);
    const desiredPitch = Math.atan2(dy, horizDist);
    bot.pitch += (desiredPitch - bot.pitch) * Math.min(1, dt * 12);

    // Enforce genuine human reaction time before first shot
    if (bot.reactionTimer > 0) {
      bot.reactionTimer = Math.max(0, bot.reactionTimer - dt);
      return visibleTarget;
    }

    // Aim alignment gate: bot must rotate near target (~16 deg) before pulling trigger
    const yawErrToTarget = Math.abs(angleDiff(bot.yaw, bot.targetYaw));
    if (yawErrToTarget >= 0.28) {
      return visibleTarget;
    }

    const currentSightline = bot.sightlineDuration;
    bot.sightlineDuration += dt;

    if (bot.fireCooldown > 0 || bot.burstPauseTimer > 0) {
      return visibleTarget;
    }

    const distance = Math.sqrt(bestDistSq);

    // Handle melee distance check
    if (weapon.slot === WEAPON_SLOT.MELEE && distance > (weapon.range || 2.35) + 0.6) {
      return visibleTarget;
    }

    // Start fresh 3-4 shot burst (1 shot for bolt-action/pump weapons)
    if (bot.burstShotsRemaining <= 0) {
      if ((weapon.fireRate || 100) >= 800) {
        bot.burstShotsRemaining = 1;
      } else {
        const baseBurst = this.difficulty.burstLength || 3;
        const variance =
          baseBurst <= 3 ? (this._rand() < 0.4 ? 1 : 0) : this._rand() < 0.4 ? -1 : 0;
        bot.burstShotsRemaining = Math.max(3, Math.min(4, baseBurst + variance));
      }
      bot.burstShotIndex = 0;
    }

    const shotIdxInBurst = bot.burstShotIndex;
    bot.burstShotIndex++;
    bot.burstShotsRemaining--;
    bot.fireCooldown = Math.max(
      0.11,
      ((weapon.fireRate || 150) / 1000) * (1.2 + this._rand() * 0.35)
    );

    if (weapon.clipSize > 0) {
      bot.ammo--;
      if (bot.ammo <= 0) {
        bot.reloadTimer = weapon.reloadTime || 2.2;
        bot.burstShotsRemaining = 0;
      }
    }

    // Enter genuine recovery pause (0.42-0.78s, scaled by difficulty) between bursts
    if (bot.burstShotsRemaining <= 0) {
      if (this.difficultyId === 'recruit') {
        bot.burstPauseTimer = 0.58 + this._rand() * 0.2;
      } else if (this.difficultyId === 'veteran') {
        bot.burstPauseTimer = 0.45 + this._rand() * 0.2;
      } else if (this.difficultyId === 'elite') {
        bot.burstPauseTimer = 0.42 + this._rand() * 0.16;
      } else {
        bot.burstPauseTimer = 0.48 + this._rand() * 0.24;
      }
    }

    // Genuine 3D cone-spread ballistics matching BotAI.js + CSGame.js
    const baseSpread = (this.difficulty.aimSpread || 0.062) + (weapon.baseSpread || 0.006);
    const lockIn = Math.min(1, Math.max(0, currentSightline) / 0.85);
    const sightFactor = 1.65 - 0.65 * lockIn;
    const moveFactor = bot.isMoving ? 1.45 : 1.0;
    const crouchFactor = bot.isCrouching ? 0.85 : 1.0;
    const targetIsMoving = visibleTarget.isBot
      ? Boolean(visibleTarget.isMoving)
      : (visibleTarget.movedTimer || 0) > 0;
    const targetMovePenalty = targetIsMoving ? 0.022 : 0;
    const burstPenalty = shotIdxInBurst * 0.014;
    const botDuelTightness = visibleTarget.isBot ? 0.72 : 1.0;
    const effectiveSpread =
      (baseSpread * sightFactor * moveFactor * crouchFactor + targetMovePenalty + burstPenalty) *
      botDuelTightness;

    const yawErr = this._sampleSpreadAngle(effectiveSpread);
    const pitchErr = this._sampleSpreadAngle(effectiveSpread * 0.72);
    const aimForHead = this._rand() < 0.35 + (this.difficulty.headshotChance || 0.12);
    const aimPointY = aimForHead ? targetHeadY : aimRefY;

    const aimDy = aimPointY - botEye.y;
    const baseYaw = Math.atan2(-dx, -dz);
    const basePitch = Math.atan2(aimDy, horizDist);
    const shotYaw = baseYaw + yawErr;
    const shotPitch = Math.max(-1.45, Math.min(1.45, basePitch + pitchErr));
    const cosP = Math.cos(shotPitch);
    const dirX = -Math.sin(shotYaw) * cosP;
    const dirY = Math.sin(shotPitch);
    const dirZ = -Math.cos(shotYaw) * cosP;

    const maxRange = weapon.range || 120;
    const wallDist = raycastWorldDistance(
      botEye,
      { x: dirX, y: dirY, z: dirZ },
      maxRange,
      this._aabbs
    );

    // Project actual deviated shot ray onto target vertical cylinder
    const horizDirSq = dirX * dirX + dirZ * dirZ;
    const proj =
      horizDirSq > 1e-6
        ? ((visibleTarget.pos.x - botEye.x) * dirX + (visibleTarget.pos.z - botEye.z) * dirZ) /
          horizDirSq
        : distance;
    const hitX = botEye.x + dirX * proj;
    const hitY = botEye.y + dirY * proj;
    const hitZ = botEye.z + dirZ * proj;
    const horizOffset = Math.hypot(hitX - visibleTarget.pos.x, hitZ - visibleTarget.pos.z);
    const vertOffset = hitY - aimRefY;
    const headVertOffset = hitY - targetHeadY;

    const unobstructed = proj > 0 && proj <= wallDist + 0.15;
    const inHeadZone = unobstructed && horizOffset < 0.16 && Math.abs(headVertOffset) < 0.16;
    const inBodyCylinder =
      unobstructed && horizOffset < 0.42 && vertOffset >= -0.85 && vertOffset <= 0.26;
    const didHit = inHeadZone || inBodyCylinder;

    const endPos = didHit
      ? { x: hitX, y: hitY, z: hitZ }
      : {
          x: botEye.x + dirX * wallDist,
          y: botEye.y + dirY * wallDist,
          z: botEye.z + dirZ * wallDist,
        };

    this._emit('bot_shoot', {
      botId: bot.id,
      botName: bot.name,
      team: bot.team,
      weaponId: weapon.id,
      origin: { x: round3(botEye.x), y: round3(botEye.y), z: round3(botEye.z) },
      end: { x: round3(endPos.x), y: round3(endPos.y), z: round3(endPos.z) },
      targetId: visibleTarget.id,
    });

    if (didHit) {
      let zone = HITBOX_ZONE.CHEST;
      if (inHeadZone && this._rand() < (this.difficulty.headshotChance || 0.12)) {
        zone = HITBOX_ZONE.HEAD;
      } else if (vertOffset >= -0.22) {
        zone = HITBOX_ZONE.CHEST;
      } else if (vertOffset >= -0.55) {
        zone = HITBOX_ZONE.STOMACH;
      } else {
        zone = HITBOX_ZONE.LIMB;
      }

      const dmg = calculateShotDamage({
        weapon,
        zone,
        distance,
        targetArmor: visibleTarget.armor || 0,
        targetHelmet: Boolean(visibleTarget.hasHelmet),
      });

      if (visibleTarget.isBot) {
        visibleTarget.hp = Math.max(0, visibleTarget.hp - dmg.hpDamage);
        visibleTarget.armor = Math.max(0, visibleTarget.armor - dmg.armorDamage);
        visibleTarget.recentDamageTimer = 2.0;
        if (visibleTarget.hp <= 0) {
          this._killBot(visibleTarget, {
            killerId: bot.id,
            killerName: bot.name,
            killerTeam: bot.team,
            weaponId: weapon.id,
            isHeadshot: dmg.isHeadshot,
          });
        } else {
          const rdx = bot.pos.x - visibleTarget.pos.x;
          const rdz = bot.pos.z - visibleTarget.pos.z;
          if (rdx * rdx + rdz * rdz > 1e-4) {
            visibleTarget.targetYaw = Math.atan2(-rdx, -rdz);
          }
          const retaliate = 0.18 + this._rand() * 0.06;
          if (visibleTarget.spottedEnemyId !== bot.id) {
            visibleTarget.spottedEnemyId = bot.id;
            visibleTarget.reactionTimer = retaliate;
            visibleTarget.sightlineDuration = 0;
            visibleTarget.burstShotsRemaining = 0;
            visibleTarget.burstShotIndex = 0;
            visibleTarget.burstPauseTimer = 0;
          } else if (visibleTarget.reactionTimer > retaliate) {
            visibleTarget.reactionTimer = retaliate;
          }
          this._alertSquad(visibleTarget.team, bot.pos, 24);
        }
      } else {
        // Human target: apply CSGame.js difficulty damage scaling (diffScale)
        const diffScale = HUMAN_DIFF_DAMAGE_SCALE[this.difficultyId] ?? 0.65;
        const scaledHp = Math.max(1, Math.round(dmg.hpDamage * diffScale));
        const scaledArmor = Math.round(dmg.armorDamage * diffScale);
        visibleTarget.hp = Math.max(0, visibleTarget.hp - scaledHp);
        visibleTarget.armor = Math.max(0, visibleTarget.armor - scaledArmor);
        this._emit('take_damage', {
          targetId: visibleTarget.id,
          fromId: bot.id,
          fromName: bot.name,
          fromTeam: bot.team,
          weaponId: weapon.id,
          damage: scaledHp,
          armorDamage: scaledArmor,
          isHeadshot: dmg.isHeadshot,
        });
        if (visibleTarget.hp <= 0) {
          this.recordHumanKilled({
            killerId: bot.id,
            killerName: bot.name,
            killerTeam: bot.team,
            victimId: visibleTarget.id,
            victimName: visibleTarget.name,
            victimTeam: visibleTarget.team,
            weaponId: weapon.id,
            isHeadshot: dmg.isHeadshot,
          });
        }
      }
    }

    return visibleTarget;
  }

  _tickBots(dt) {
    const canAct =
      this.match.phase === ROUND_PHASE.LIVE || this.match.phase === ROUND_PHASE.BOMB_PLANTED;

    // Handle non-competitive respawns first
    if (this.mode !== GAME_MODE.COMPETITIVE && this.match.phase === ROUND_PHASE.LIVE) {
      for (const b of this.bots.values()) {
        if (!b.alive) {
          b.respawnTimer -= dt;
          if (b.respawnTimer <= 0) {
            const sp = this._pickSafeRespawnPoint(b.team);
            b.pos = { x: sp.x, y: sp.y, z: sp.z };
            b.lastPos = { ...b.pos };
            b.yaw = sp.yaw;
            b.targetYaw = sp.yaw;
            b.hp = 100;
            b.alive = true;
            b.isCrouching = false;
            b.isMoving = false;
            b.sightlineDuration = 0;
            b.burstShotsRemaining = 0;
            b.burstShotIndex = 0;
            b.burstPauseTimer = 0;
            b.spottedEnemyId = null;
            b.path = [];
            this._botBuyEquipment(b, this.match.roundNumber);
          }
        }
      }
      for (const h of this.humans.values()) {
        if (!h.alive && (h.team === TEAM.CT || h.team === TEAM.T)) {
          h.respawnTimer -= dt;
          if (h.respawnTimer <= 0) {
            const sp = this._pickSafeRespawnPoint(h.team);
            h.pos = { x: sp.x, y: sp.y, z: sp.z };
            h.yaw = sp.yaw;
            h.hp = 100;
            h.alive = true;
            h.spawnGraceTimer = 1.0;
            h.movedTimer = 0;
          }
        }
      }
    }

    if (!canAct) {
      for (const b of this.bots.values()) {
        b.planting = false;
        b.defusing = false;
        b.isCrouching = false;
        b.isMoving = false;
      }
      return;
    }

    // Decay human drop-in grace and movement timers during active play
    for (const h of this.humans.values()) {
      if ((h.spawnGraceTimer || 0) > 0) {
        h.spawnGraceTimer = Math.max(0, h.spawnGraceTimer - dt);
      }
      if ((h.movedTimer || 0) > 0) {
        h.movedTimer = Math.max(0, h.movedTimer - dt);
      }
    }

    // Recompute spread post-plant/retake anchors whenever C4 transitions to planted
    if (this._lastBombState !== this.bomb.state) {
      this._lastBombState = this.bomb.state;
      if (this.bomb.state === 'planted') {
        this._assignPostPlantAnchors();
      } else if (this.bomb.state === 'dropped') {
        for (const b of this.bots.values()) {
          if (b.alive && b.team === TEAM.T) {
            b.path = [];
            b.repathTimer = 0;
          }
        }
      }
    }

    // Determine closest living CT for defusal priority when C4 is planted
    let designatedDefuserId = null;
    if (this.mode === GAME_MODE.COMPETITIVE && this.bomb.state === 'planted') {
      let bestDist = Infinity;
      for (const b of this.bots.values()) {
        if (!b.alive || b.team !== TEAM.CT) {
          continue;
        }
        const d = distXZ(b.pos, this.bomb.pos);
        if (d < bestDist) {
          bestDist = d;
          designatedDefuserId = b.id;
        }
      }
    }

    // Determine closest living T for dropped C4 retrieval priority
    let designatedRetrieverId = null;
    if (this.mode === GAME_MODE.COMPETITIVE && this.bomb.state === 'dropped') {
      let bestDist = Infinity;
      for (const b of this.bots.values()) {
        if (!b.alive || b.team !== TEAM.T) {
          continue;
        }
        const d = distXZ(b.pos, this.bomb.pos);
        if (d < bestDist) {
          bestDist = d;
          designatedRetrieverId = b.id;
        }
      }
    }

    const roles = { designatedDefuserId, designatedRetrieverId };

    const nowWallMs = Date.now();
    for (const bot of this.bots.values()) {
      if (!bot.alive) {
        bot.planting = false;
        bot.defusing = false;
        bot.isCrouching = false;
        bot.isMoving = false;
        continue;
      }
      if (!Array.isArray(bot.posHistory)) {
        bot.posHistory = [];
      }
      recordHitboxHistory(
        bot.posHistory,
        nowWallMs,
        { x: bot.pos.x, y: bot.pos.y, z: bot.pos.z, isCrouching: Boolean(bot.isCrouching) },
        350
      );

      if (bot.fireCooldown > 0) {
        bot.fireCooldown = Math.max(0, bot.fireCooldown - dt);
      }
      if (bot.burstPauseTimer > 0) {
        bot.burstPauseTimer = Math.max(0, bot.burstPauseTimer - dt);
      }
      if (bot.recentDamageTimer > 0) {
        bot.recentDamageTimer = Math.max(0, bot.recentDamageTimer - dt);
      }
      if (bot.alertTimer > 0) {
        bot.alertTimer = Math.max(0, bot.alertTimer - dt);
      }

      const enemyTeam = bot.team === TEAM.CT ? TEAM.T : TEAM.CT;
      const enemies = this._getLivingCombatants(enemyTeam);

      // T dropped bomb pickup
      if (
        this.mode === GAME_MODE.COMPETITIVE &&
        bot.team === TEAM.T &&
        this.bomb.state === 'dropped' &&
        distXZ(bot.pos, this.bomb.pos) <= 2.2
      ) {
        this.bomb.state = 'carried';
        this.bomb.carrierId = bot.id;
        this.bomb.pos = { ...bot.pos };
        this._emit('bomb_event', {
          action: 'pickup',
          actorId: bot.id,
          actorName: bot.name,
          pos: { ...bot.pos },
        });
      }

      // T bomb carrier planting at site
      if (
        this.mode === GAME_MODE.COMPETITIVE &&
        bot.team === TEAM.T &&
        this.bomb.state === 'carried' &&
        this.bomb.carrierId === bot.id &&
        this.match.phase === ROUND_PHASE.LIVE
      ) {
        const site = this._mapData?.bombsites?.[bot.targetSite] || this._mapData?.bombsites?.A;
        if (site && distXZ(bot.pos, site) <= (site.radius || 7) * 0.85) {
          bot.planting = true;
          bot.defusing = false;
          bot.isCrouching = true;
          bot.isMoving = false;
          if (this.bomb.plantingEntityId !== bot.id) {
            this.bomb.plantingEntityId = bot.id;
            this.bomb.plantProgress = 0;
          }
          this.bomb.plantProgress += dt;
          if (this.bomb.plantProgress >= BOMB_CONFIG.PLANT_TIME) {
            bot.planting = false;
            bot.isCrouching = false;
            this.bomb.state = 'planted';
            this.bomb.carrierId = null;
            this.bomb.plantingEntityId = null;
            this.bomb.plantProgress = 0;
            this.bomb.plantedSite = site.id;
            this.bomb.pos = { ...bot.pos };
            this.bomb.fuseRemaining = BOMB_CONFIG.FUSE_TIME;
            this.bomb.wasPlantedThisRound = true;
            this.economy.addMoney(bot, ECONOMY.PLANT_BONUS);
            this.match.onBombPlanted(bot.id);
            this.match.phaseTimer = this.bomb.fuseRemaining;
            this._assignPostPlantAnchors();
            this._lastBombState = 'planted';
            this._emit('bomb_event', {
              action: 'planted',
              actorId: bot.id,
              actorName: bot.name,
              siteId: site.id,
              pos: { ...this.bomb.pos },
              fuseTime: BOMB_CONFIG.FUSE_TIME,
            });
            this._emit('system_chat', {
              text: `C4 planted at Site ${site.id} by Bot ${bot.name}!`,
            });
            this._emit('match_sync', this.getMatchSnapshot());
          }
          continue;
        } else {
          bot.planting = false;
          if (this.bomb.plantingEntityId === bot.id) {
            this.bomb.plantingEntityId = null;
            this.bomb.plantProgress = 0;
          }
        }
      } else {
        bot.planting = false;
      }

      // CT bomb defusal when close to planted C4
      if (
        this.mode === GAME_MODE.COMPETITIVE &&
        bot.team === TEAM.CT &&
        this.bomb.state === 'planted' &&
        bot.id === designatedDefuserId &&
        distXZ(bot.pos, this.bomb.pos) <= 2.4
      ) {
        bot.defusing = true;
        bot.isCrouching = true;
        bot.isMoving = false;
        if (this.bomb.defusingEntityId !== bot.id) {
          this.bomb.defusingEntityId = bot.id;
          this.bomb.defuseProgress = 0;
          this.bomb.defuseDuration = bot.hasDefuseKit
            ? BOMB_CONFIG.DEFUSE_KIT_TIME
            : BOMB_CONFIG.DEFUSE_TIME;
        }
        this.bomb.defuseProgress += dt;
        if (this.bomb.defuseProgress >= this.bomb.defuseDuration) {
          bot.defusing = false;
          bot.isCrouching = false;
          this.bomb.state = 'defused';
          this.bomb.defusingEntityId = null;
          this.bomb.defuseProgress = 0;
          this.match.roundDefuserId = bot.id;
          this.economy.addMoney(bot, ECONOMY.DEFUSE_BONUS);
          this._emit('bomb_event', {
            action: 'defused',
            actorId: bot.id,
            actorName: bot.name,
            siteId: this.bomb.plantedSite,
            pos: { ...this.bomb.pos },
          });
          this._emit('system_chat', {
            text: `C4 defused by Bot ${bot.name}!`,
          });
          this._concludeCompetitiveRound(TEAM.CT, 'bomb_defused');
          return;
        }
        continue;
      } else {
        bot.defusing = false;
        if (this.bomb.defusingEntityId === bot.id) {
          this.bomb.defusingEntityId = null;
          this.bomb.defuseProgress = 0;
        }
      }

      // Vision & gunfight
      const spotted = this._tickBotCombat(bot, enemies, dt);
      if (
        this.match.phase === ROUND_PHASE.ROUND_END ||
        this.match.phase === ROUND_PHASE.MATCH_END
      ) {
        return;
      }

      // Navigation vs combat counter-strafing
      const goalPos = this._pickBotGoal(bot, enemies, roles);
      const weaponDef = WEAPONS[bot.weaponId] || WEAPONS.usps;
      const spottedDist = spotted ? distXZ(bot.pos, spotted.pos) : Infinity;
      const isUrgentPush =
        this.mode === GAME_MODE.COMPETITIVE &&
        ((this.bomb.state === 'carried' && this.bomb.carrierId === bot.id && spottedDist >= 6.0) ||
          (bot.team === TEAM.CT && this.bomb.state === 'planted' && spottedDist >= 12.0));

      if (!spotted || isUrgentPush || spottedDist > 22) {
        bot.isCrouching = false;
        this._moveBotAlongPath(bot, goalPos, dt);
      } else {
        this._strafeBotInCombat(bot, spotted, weaponDef, dt);
      }

      if (this.bomb.state === 'carried' && this.bomb.carrierId === bot.id) {
        this.bomb.pos = { ...bot.pos };
      }
    }

    // Active pairwise anti-stacking separation pass across all living bots (moving, holding, and combat!)
    this._applyAllBotSeparations(dt);
  }

  /**
   * Advance the headless simulation by `dt` seconds.
   * Safe to invoke synchronously in deterministic unit tests or via `start()` 20 Hz timer.
   */
  tick(dt = 0.05) {
    const stepDt = Math.min(Math.max(Number(dt) || 0, 0), 0.25);
    if (stepDt <= 0) {
      return;
    }
    this._simTime += stepDt;

    // Decay active smoke & fire timers for Join-in-Progress clients
    for (let i = this.activeSmokes.length - 1; i >= 0; i--) {
      this.activeSmokes[i].ttl -= stepDt;
      if (this.activeSmokes[i].ttl <= 0) {
        this.activeSmokes.splice(i, 1);
      }
    }
    for (let i = this.activeFires.length - 1; i >= 0; i--) {
      this.activeFires[i].ttl -= stepDt;
      if (this.activeFires[i].ttl <= 0) {
        this.activeFires.splice(i, 1);
      }
    }

    // 1. Match-end intermission countdown -> rotate to next map in rotation!
    if (this.match.phase === ROUND_PHASE.MATCH_END) {
      this.intermissionTimer -= stepDt;
      if (this.intermissionTimer <= 0) {
        const nextMapId = this.getNextMapId();
        this.rotationIndex = (this.rotationIndex + 1) % this.mapRotation.length;
        this._loadMapAndStartMatch(nextMapId, { emitRotate: true, reason: 'rotation' });
      }
      return;
    }

    // 2. Step MatchManager phase timers
    const transition = this.match.update(stepDt);
    if (transition === 'round_live') {
      this._emit('system_chat', {
        text: `Round ${this.match.roundNumber} is LIVE!`,
      });
      this._emit('match_sync', this.getMatchSnapshot());
    } else if (transition === 'time_expired') {
      this._concludeCompetitiveRound(TEAM.CT, 'time_expired');
    } else if (transition === 'halftime_swap') {
      this._performHalftimeSwap();
    } else if (transition === 'new_round' || transition === 'new_round_after_halftime') {
      this.activeSmokes = [];
      this.activeFires = [];
      this._resetEntitiesForNewRound({
        resetEconomy: transition === 'new_round_after_halftime',
      });
      this._emit('round_start', {
        roundNumber: this.match.roundNumber,
        mapId: this.mapId,
        mode: this.mode,
        phase: this.match.phase,
        phaseTimer: this.match.phaseTimer,
        bombCarrierId: this.bomb.carrierId,
        players: this.getHumansSnapshot(),
        bots: this.getBotsSnapshot(),
      });
      this._emit('match_sync', this.getMatchSnapshot());
      this._emit('bots_sync', { bots: this.getBotsSnapshot() });
    } else if (transition === 'match_end') {
      this._beginMatchEndIntermission(this.match.matchWinner);
      return;
    }

    // 3. Step planted C4 fuse countdown
    if (
      this.mode === GAME_MODE.COMPETITIVE &&
      this.match.phase === ROUND_PHASE.BOMB_PLANTED &&
      this.bomb.state === 'planted'
    ) {
      this.bomb.fuseRemaining -= stepDt;
      this.match.phaseTimer = Math.max(0, this.bomb.fuseRemaining);
      if (this.bomb.fuseRemaining <= 0) {
        this.bomb.fuseRemaining = 0;
        this.bomb.state = 'exploded';
        this._emit('bomb_event', {
          action: 'exploded',
          siteId: this.bomb.plantedSite,
          pos: { ...this.bomb.pos },
        });
        this._concludeCompetitiveRound(TEAM.T, 'bomb_exploded');
        return;
      }
    }

    // 4. Step NPC simulation & combat
    this._tickBots(stepDt);

    // 5. Enforce authoritative elimination rules every tick
    this._checkCompetitiveElimination();

    // 6. Emit periodic sync snapshots
    this._botSyncAccum += stepDt;
    if (this._botSyncAccum >= BOT_SYNC_INTERVAL) {
      this._botSyncAccum = 0;
      this._emit('bots_sync', { bots: this.getBotsSnapshot() });
    }

    this._matchSyncAccum += stepDt;
    if (this._matchSyncAccum >= MATCH_SYNC_INTERVAL) {
      this._matchSyncAccum = 0;
      this._emit('match_sync', this.getMatchSnapshot());
    }
  }

  /**
   * Start the continuous 20 Hz headless simulation interval.
   */
  start() {
    if (this._intervalId) {
      return;
    }
    const intervalMs = Math.round(1000 / this.tickRate);
    this._lastTickMs = Date.now();
    this._intervalId = setInterval(() => {
      const now = Date.now();
      const dt = Math.min(0.15, Math.max(0.005, (now - this._lastTickMs) / 1000));
      this._lastTickMs = now;
      try {
        this.tick(dt);
      } catch (err) {
        console.error('[Dedicated] Simulation tick error:', err?.message || err);
      }
    }, intervalMs);
    if (typeof this._intervalId.unref === 'function') {
      this._intervalId.unref();
    }
  }

  /**
   * Stop the headless simulation interval cleanly.
   */
  stop() {
    if (this._intervalId) {
      clearInterval(this._intervalId);
      this._intervalId = null;
    }
  }

  _serializeBot(b) {
    return {
      id: b.id,
      name: b.name,
      team: b.team,
      x: round3(b.pos.x),
      y: round3(b.pos.y),
      z: round3(b.pos.z),
      yaw: round3(b.yaw),
      pitch: round3(b.pitch),
      weaponId: b.weaponId,
      hp: b.hp,
      armor: b.armor,
      alive: b.alive,
      isCrouching: Boolean(b.isCrouching),
      planting: Boolean(b.planting),
      defusing: Boolean(b.defusing),
      kills: b.kills,
      deaths: b.deaths,
      mvps: b.mvps,
    };
  }

  getBotsSnapshot() {
    const out = [];
    for (const b of this.bots.values()) {
      out.push(this._serializeBot(b));
    }
    return out;
  }

  getHumansSnapshot() {
    const out = [];
    for (const h of this.humans.values()) {
      out.push({
        id: h.id,
        name: h.name,
        team: h.team,
        pos: { x: round3(h.pos.x), y: round3(h.pos.y), z: round3(h.pos.z) },
        yaw: round3(h.yaw),
        pitch: round3(h.pitch),
        weaponId: h.weaponId,
        hp: h.hp,
        armor: h.armor,
        alive: h.alive,
        kills: h.kills,
        deaths: h.deaths,
        mvps: h.mvps,
        money: h.money,
      });
    }
    return out;
  }

  getMatchSnapshot() {
    const ctCounts = this._countTeamMembers(TEAM.CT);
    const tCounts = this._countTeamMembers(TEAM.T);
    const nextMapId = this.getNextMapId();

    return {
      mapId: this.mapId,
      mapDisplayName: this._mapData?.displayName || this.mapId,
      nextMapId,
      nextMapDisplayName: MAPS[nextMapId]?.displayName || nextMapId,
      rotation: [...this.mapRotation],
      rotationIndex: this.rotationIndex,
      mode: this.mode,
      phase: this.match.phase,
      phaseTimer: round3(this.match.phaseTimer),
      roundNumber: this.match.roundNumber,
      mrFormat: this.mrFormat,
      halfSwapped: this.match.halfSwapped,
      score: {
        [TEAM.CT]: this.match.score[TEAM.CT],
        [TEAM.T]: this.match.score[TEAM.T],
      },
      lastRoundWinner: this.match.lastRoundWinner,
      lastRoundReason: this.match.lastRoundReason,
      lastMvp: this.match.lastMvp,
      matchWinner: this.match.matchWinner,
      intermissionRemaining:
        this.match.phase === ROUND_PHASE.MATCH_END
          ? round3(Math.max(0, this.intermissionTimer))
          : 0,
      bomb: {
        state: this.bomb.state,
        carrierId: this.bomb.carrierId,
        plantedSite: this.bomb.plantedSite,
        pos: {
          x: round3(this.bomb.pos.x),
          y: round3(this.bomb.pos.y),
          z: round3(this.bomb.pos.z),
        },
        fuseRemaining: round3(Math.max(0, this.bomb.fuseRemaining)),
      },
      humanCount: this.humans.size,
      botCount: this.bots.size,
      teamSize: this.teamSize,
      teams: {
        [TEAM.CT]: {
          humans: ctCounts.humans,
          bots: ctCounts.bots,
          total: ctCounts.total,
          alive: this._getLivingCombatants(TEAM.CT).length,
        },
        [TEAM.T]: {
          humans: tCounts.humans,
          bots: tCounts.bots,
          total: tCounts.total,
          alive: this._getLivingCombatants(TEAM.T).length,
        },
      },
      worldEffects: this.getActiveWorldEffects(),
    };
  }
}
