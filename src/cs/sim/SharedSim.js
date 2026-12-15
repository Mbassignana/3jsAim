/**
 * SharedSim - Pure JavaScript (zero DOM / zero Three.js) tactical geometry,
 * visibility, melee sweep, backstab, audio-occlusion, and lag-compensation helpers.
 * Imported identically by both browser gameplay (CSGame, BotAI, RadarIntel) and
 * the headless Node.js dedicated server (server/dedicated-engine.js).
 */

/**
 * Normalize either a raw map box (`{ x, y, z, w, h, d }`) or a precomputed AABB
 * (`{ minX, maxX, minY, maxY, minZ, maxZ }`) into a canonical AABB.
 * @param {Object} box
 * @returns {{ minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number, wallbangable: boolean }}
 */
export function normalizeBoxToAabb(box) {
  if (!box) {
    return {
      minX: 0,
      maxX: 0,
      minY: 0,
      maxY: 0,
      minZ: 0,
      maxZ: 0,
      wallbangable: false,
    };
  }
  if (
    box.minX !== undefined &&
    box.maxX !== undefined &&
    box.minY !== undefined &&
    box.maxY !== undefined &&
    box.minZ !== undefined &&
    box.maxZ !== undefined
  ) {
    return box;
  }
  const halfW = (box.w || 0) * 0.5;
  const halfD = (box.d || 0) * 0.5;
  const minY = box.y || 0;
  return {
    minX: (box.x || 0) - halfW,
    maxX: (box.x || 0) + halfW,
    minY,
    maxY: minY + (box.h || 0),
    minZ: (box.z || 0) - halfD,
    maxZ: (box.z || 0) + halfD,
    wallbangable: Boolean(box.wallbangable),
  };
}

/**
 * Segment vs AABB slab intersection test for segment `a -> b` (`t` in `(eps, 1 - eps)`).
 * @param {{ x: number, y: number, z: number }} a
 * @param {{ x: number, y: number, z: number }} b
 * @param {{ minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number }} aabb
 * @returns {boolean}
 */
export function segmentIntersectsAabb(a, b, aabb) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;

  let tMin = 0.001;
  let tMax = 0.999;

  if (Math.abs(dx) < 1e-8) {
    if (a.x < aabb.minX || a.x > aabb.maxX) {
      return false;
    }
  } else {
    const inv = 1 / dx;
    let t1 = (aabb.minX - a.x) * inv;
    let t2 = (aabb.maxX - a.x) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) {
      return false;
    }
  }

  if (Math.abs(dy) < 1e-8) {
    if (a.y < aabb.minY || a.y > aabb.maxY) {
      return false;
    }
  } else {
    const inv = 1 / dy;
    let t1 = (aabb.minY - a.y) * inv;
    let t2 = (aabb.maxY - a.y) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) {
      return false;
    }
  }

  if (Math.abs(dz) < 1e-8) {
    if (a.z < aabb.minZ || a.z > aabb.maxZ) {
      return false;
    }
  } else {
    const inv = 1 / dz;
    let t1 = (aabb.minZ - a.z) * inv;
    let t2 = (aabb.maxZ - a.z) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) {
      return false;
    }
  }

  return tMin <= tMax;
}

/**
 * Segment vs sphere intersection test (used for smoke occlusion).
 * @param {{ x: number, y: number, z: number }} a
 * @param {{ x: number, y: number, z: number }} b
 * @param {{ x: number, y: number, z: number }} center
 * @param {number} radius
 * @returns {boolean}
 */
export function segmentIntersectsSphere(a, b, center, radius) {
  if (!center || !Number.isFinite(radius) || radius <= 0) {
    return false;
  }
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const lenSq = abx * abx + aby * aby + abz * abz;
  if (lenSq < 1e-8) {
    const ddx = a.x - center.x;
    const ddy = a.y - center.y;
    const ddz = a.z - center.z;
    return ddx * ddx + ddy * ddy + ddz * ddz <= radius * radius;
  }
  const acx = center.x - a.x;
  const acy = center.y - a.y;
  const acz = center.z - a.z;
  const t = Math.max(0, Math.min(1, (acx * abx + acy * aby + acz * abz) / lenSq));
  const px = a.x + abx * t - center.x;
  const py = a.y + aby * t - center.y;
  const pz = a.z + abz * t - center.z;
  return px * px + py * py + pz * pz <= radius * radius;
}

/**
 * 3D Line-of-Sight check between `a` and `b` against map boxes (raw or AABB) and optional smoke clouds.
 * @param {{ x: number, y: number, z: number }} a
 * @param {{ x: number, y: number, z: number }} b
 * @param {Array<Object>} boxes
 * @param {Array<{ pos?: { x: number, y: number, z: number }, x?: number, y?: number, z?: number, radius?: number }>} [smokes]
 * @returns {boolean}
 */
export function hasLineOfSight(a, b, boxes = [], smokes = null) {
  if (!a || !b) {
    return false;
  }
  if (Array.isArray(smokes) && smokes.length > 0) {
    for (let i = 0; i < smokes.length; i++) {
      const sm = smokes[i];
      const pos = sm?.pos || sm;
      const r = typeof sm?.radius === 'number' ? sm.radius : 4.2;
      if (
        pos &&
        segmentIntersectsSphere(a, b, { x: pos.x || 0, y: (pos.y || 0) + 1.5, z: pos.z || 0 }, r)
      ) {
        return false;
      }
    }
  }
  if (!Array.isArray(boxes) || boxes.length === 0) {
    return true;
  }
  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i];
    if (!box) {
      continue;
    }
    const aabb = normalizeBoxToAabb(box);
    if (segmentIntersectsAabb(a, b, aabb)) {
      return false;
    }
  }
  return true;
}

/**
 * Count how many solid map boxes occlude the sound path between listener and sound source.
 * Stops early once `maxCount` walls are detected (fast for Web Audio low-pass occlusion).
 * @param {{ x: number, y: number, z: number }} listenerPos
 * @param {{ x: number, y: number, z: number }} soundPos
 * @param {Array<Object>} boxes
 * @param {number} [maxCount=3]
 * @returns {number}
 */
export function countOccludingWalls(listenerPos, soundPos, boxes = [], maxCount = 3) {
  if (!listenerPos || !soundPos || !Array.isArray(boxes) || boxes.length === 0) {
    return 0;
  }
  const dx = soundPos.x - listenerPos.x;
  const dy = soundPos.y - listenerPos.y;
  const dz = soundPos.z - listenerPos.z;
  if (dx * dx + dy * dy + dz * dz < 0.36) {
    return 0;
  }

  let hits = 0;
  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i];
    if (!box) {
      continue;
    }
    const aabb = normalizeBoxToAabb(box);
    // Skip very thin floor slabs below waist height so floor meshes never falsely muffle open air
    if (aabb.maxY - aabb.minY < 0.45 && aabb.maxY <= Math.min(listenerPos.y, soundPos.y)) {
      continue;
    }
    if (segmentIntersectsAabb(listenerPos, soundPos, aabb)) {
      hits++;
      if (hits >= maxCount) {
        return hits;
      }
    }
  }
  return hits;
}

/**
 * Horizontal XZ rear-hemisphere backstab check (completely pitch-independent!).
 * Returns true when attacker is positioned behind the target AND swinging in the same
 * forward direction as the target (generous ~150° rear arc at `minDot = 0.25`).
 *
 * @param {{ x: number, z: number }} attackerPos
 * @param {{ x: number, z: number }} targetPos
 * @param {number} targetYaw - Three.js YXZ yaw where forward is `(-sin(yaw), -cos(yaw))`
 * @param {{ x: number, z: number }|null} [attackDir] - Optional horizontal swing vector
 * @param {number} [minDot=0.25]
 * @returns {boolean}
 */
export function computeBackstabCheck(
  attackerPos,
  targetPos,
  targetYaw,
  attackDir = null,
  minDot = 0.25
) {
  if (!attackerPos || !targetPos || !Number.isFinite(targetYaw)) {
    return false;
  }
  // Target forward vector on horizontal XZ plane
  const fwdX = -Math.sin(targetYaw);
  const fwdZ = -Math.cos(targetYaw);

  // Vector from attacker to target (if attacker is behind target, this aligns with target's forward!)
  const toTargetX = targetPos.x - attackerPos.x;
  const toTargetZ = targetPos.z - attackerPos.z;
  const distXZ = Math.hypot(toTargetX, toTargetZ);
  if (distXZ > 1e-4) {
    const posDot = (toTargetX / distXZ) * fwdX + (toTargetZ / distXZ) * fwdZ;
    if (posDot < minDot) {
      return false;
    }
  }

  if (attackDir) {
    const dirLen = Math.hypot(attackDir.x || 0, attackDir.z || 0);
    if (dirLen > 1e-4) {
      const dirDot = ((attackDir.x || 0) / dirLen) * fwdX + ((attackDir.z || 0) / dirLen) * fwdZ;
      if (dirDot < minDot - 0.15) {
        return false;
      }
    }
  }

  return true;
}

/**
 * Wide melee sweep candidate resolver: evaluates all nearby target capsules against
 * horizontal cleave cone, reach, vertical tolerance, and map wall occlusion.
 * Picks the best target prioritizing crosshair alignment and closeness.
 *
 * @param {{ x: number, y: number, z: number }} eyePos
 * @param {{ x: number, y: number, z: number }} forwardDir - Normalized 3D look direction
 * @param {Array<{ id: string, pos: { x: number, y: number, z: number }, isCrouching?: boolean, yaw?: number, data?: any }>} candidates
 * @param {{ range?: number, halfAngleRad?: number, bodyRadius?: number, boxes?: Array<Object> }} [opts]
 * @returns {{ candidate: Object, hitPoint: { x: number, y: number, z: number }, distance: number } | null}
 */
export function resolveMeleeSweepCandidate(eyePos, forwardDir, candidates = [], opts = {}) {
  if (!eyePos || !forwardDir || !Array.isArray(candidates) || candidates.length === 0) {
    return null;
  }

  const range = Number.isFinite(opts.range) ? opts.range : 2.85;
  const halfAngleRad = Number.isFinite(opts.halfAngleRad) ? opts.halfAngleRad : 0.48; // ~27.5 deg half-arc
  const bodyRadius = Number.isFinite(opts.bodyRadius) ? opts.bodyRadius : 0.44;
  const boxes = Array.isArray(opts.boxes) ? opts.boxes : [];
  const minCos = Math.cos(halfAngleRad);

  const fLen = Math.hypot(forwardDir.x, forwardDir.y, forwardDir.z) || 1;
  const fx = forwardDir.x / fLen;
  const fy = forwardDir.y / fLen;
  const fz = forwardDir.z / fLen;

  let best = null;
  let bestScore = Infinity;

  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    if (!cand || !cand.pos) {
      continue;
    }

    const bodyHeight = cand.isCrouching ? 1.15 : 1.72;
    const minY = cand.pos.y + 0.15;
    const maxY = cand.pos.y + bodyHeight;
    // Closest point on target's vertical spine segment to eye ray's Y projection
    const dxCenter = cand.pos.x - eyePos.x;
    const dzCenter = cand.pos.z - eyePos.z;
    const horizDist = Math.hypot(dxCenter, dzCenter);

    // Closest distance from eye to target cylinder wall
    const edgeDist = Math.max(0, horizDist - bodyRadius);
    const estRayY = eyePos.y + fy * Math.min(range, Math.max(0.4, horizDist));
    const clampedY = Math.max(minY, Math.min(maxY, estRayY));
    const dy = clampedY - eyePos.y;
    const dist3D = Math.hypot(dxCenter, dy, dzCenter);
    const effectiveDist = Math.max(0.05, Math.hypot(edgeDist, dy));

    if (effectiveDist > range) {
      continue;
    }

    // Angular allowance expands slightly when practically touching (< 1.1m) so point-blank slashes feel natural
    const invD = dist3D > 1e-5 ? 1 / dist3D : 1;
    const cosAngle = (dxCenter * fx + dy * fy + dzCenter * fz) * invD;
    const closeBonus = effectiveDist < 1.15 ? 0.22 : effectiveDist < 1.65 ? 0.1 : 0;
    const requiredCos = Math.max(0.2, minCos - closeBonus);

    if (cosAngle < requiredCos) {
      continue;
    }

    const hitPoint = {
      x:
        cand.pos.x -
        (horizDist > 1e-4
          ? (dxCenter / horizDist) * Math.min(bodyRadius * 0.65, horizDist * 0.4)
          : 0),
      y: clampedY,
      z:
        cand.pos.z -
        (horizDist > 1e-4
          ? (dzCenter / horizDist) * Math.min(bodyRadius * 0.65, horizDist * 0.4)
          : 0),
    };

    // Never allow stabbing cleanly through solid map geometry
    if (boxes.length > 0 && !hasLineOfSight(eyePos, hitPoint, boxes)) {
      continue;
    }

    // Prefer targets closest to crosshair center, breaking ties by distance
    const anglePenalty = (1 - Math.max(-1, Math.min(1, cosAngle))) * 4.0;
    const score = anglePenalty + effectiveDist * 0.45;
    if (score < bestScore) {
      bestScore = score;
      best = {
        candidate: cand,
        hitPoint,
        distance: effectiveDist,
      };
    }
  }

  return best;
}

/**
 * Push a timestamped actor position snapshot into a lag-compensation ring buffer.
 * @param {Array<{ t: number, x: number, y: number, z: number, isCrouching?: boolean }>} ring
 * @param {number} nowMs
 * @param {{ x: number, y: number, z: number, isCrouching?: boolean }} sample
 * @param {number} [maxAgeMs=350]
 */
export function recordHitboxHistory(ring, nowMs, sample, maxAgeMs = 350) {
  if (!Array.isArray(ring) || !sample) {
    return;
  }
  ring.push({
    t: nowMs,
    x: sample.x || 0,
    y: sample.y || 0,
    z: sample.z || 0,
    isCrouching: Boolean(sample.isCrouching),
  });
  const cutoff = nowMs - maxAgeMs;
  while (ring.length > 2 && ring[0].t < cutoff) {
    ring.shift();
  }
}

/**
 * Interpolate an actor's historical position at `targetTimeMs` for WAN lag compensation.
 * @param {Array<{ t: number, x: number, y: number, z: number, isCrouching?: boolean }>} ring
 * @param {number} targetTimeMs
 * @returns {{ x: number, y: number, z: number, isCrouching: boolean } | null}
 */
export function sampleHitboxHistory(ring, targetTimeMs) {
  if (!Array.isArray(ring) || ring.length === 0) {
    return null;
  }
  if (ring.length === 1 || targetTimeMs <= ring[0].t) {
    const s = ring[0];
    return { x: s.x, y: s.y, z: s.z, isCrouching: Boolean(s.isCrouching) };
  }
  const last = ring[ring.length - 1];
  if (targetTimeMs >= last.t) {
    return { x: last.x, y: last.y, z: last.z, isCrouching: Boolean(last.isCrouching) };
  }
  for (let i = ring.length - 1; i > 0; i--) {
    const b = ring[i];
    const a = ring[i - 1];
    if (targetTimeMs >= a.t && targetTimeMs <= b.t) {
      const span = Math.max(1, b.t - a.t);
      const alpha = Math.max(0, Math.min(1, (targetTimeMs - a.t) / span));
      return {
        x: a.x + (b.x - a.x) * alpha,
        y: a.y + (b.y - a.y) * alpha,
        z: a.z + (b.z - a.z) * alpha,
        isCrouching: alpha < 0.5 ? Boolean(a.isCrouching) : Boolean(b.isCrouching),
      };
    }
  }
  return { x: last.x, y: last.y, z: last.z, isCrouching: Boolean(last.isCrouching) };
}
