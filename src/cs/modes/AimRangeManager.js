/**
 * AimRangeManager - 3jsAim Pro 3D Range
 * Direct 3D tactical homage to MBassignana's original 3jsAim game!
 * Spawns floating glowing 3D rings/orbs (flick & tracking drills), strafing bot targets,
 * and wandering sculpted range chickens (shooting a chicken = playful penalty!).
 */

import * as THREE from 'three';

import { HITBOX_ZONE, TEAM } from '../constants.js';
import { SoldierModel } from '../entities/SoldierModel.js';

export class AimRangeManager {
  /**
   * @param {THREE.Scene} scene
   */
  constructor(scene) {
    this.scene = scene;
    this.active = false;
    this._mapBuilder = null;
    this.orbs = [];
    this.dummies = [];
    this.chickens = [];

    // Drill settings
    this.headshotOnly = false;
    this.movingTargets = true;

    // Telemetry
    this.score = 0;
    this.hits = 0;
    this.headshots = 0;
    this.shots = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.startTime = 0;
    this.lastSpawnTime = 0;
    this.reactionSamples = [];
  }

  start(mapBuilder = null) {
    this.clear();
    this._mapBuilder = mapBuilder;
    this.active = true;
    this.score = 0;
    this.hits = 0;
    this.headshots = 0;
    this.shots = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.startTime = performance.now();
    this.reactionSamples = [];

    // Spawn 6 glowing 3jsAim torus target orbs
    for (let i = 0; i < 6; i++) {
      this._spawnOrb(i);
    }
    // Spawn 5 strafing 3D tactical dummy bots in validated obstacle-free lanes
    for (let i = 0; i < 5; i++) {
      this._spawnDummy(i);
    }
    // Spawn 3 wandering range chickens in validated obstacle-free spots
    for (let i = 0; i < 3; i++) {
      this._spawnChicken(i);
    }
  }

  /**
   * Check whether a ground-level horizontal circle (x, z, radius) is completely clear of
   * map colliders (ignoring low floors and high overhead ceilings) and inside map bounds.
   */
  _isSpotClear(x, z, radius = 0.58, mapBuilder = this._mapBuilder) {
    if (!mapBuilder) {
      return true;
    }
    const bounds = mapBuilder.currentMap?.bounds;
    if (bounds) {
      const margin = radius + 0.5;
      if (
        x < bounds.minX + margin ||
        x > bounds.maxX - margin ||
        z < bounds.minZ + margin ||
        z > bounds.maxZ - margin
      ) {
        return false;
      }
    }
    const colliders = mapBuilder.colliders || [];
    for (const c of colliders) {
      // Ignore floor slabs and high overhead ceilings/lintels
      if (c.maxY <= 0.25 || c.minY >= 2.1) {
        continue;
      }
      const closestX = Math.max(c.minX, Math.min(x, c.maxX));
      const closestZ = Math.max(c.minZ, Math.min(z, c.maxZ));
      const dx = x - closestX;
      const dz = z - closestZ;
      if (dx * dx + dz * dz < radius * radius) {
        return false;
      }
    }
    return true;
  }

  /**
   * Find a guaranteed obstacle-free spawn/respawn spot near (preferredX, preferredZ) or
   * within the allowed lane bounds, never overlapping any crate/wall/center divider.
   */
  _findClearSpot(preferredX, preferredZ, radius, opts = {}, mapBuilder = this._mapBuilder) {
    const {
      minX = -22,
      maxX = 22,
      minZ = -22,
      maxZ = -3.2,
      requireStrafeRoom = false,
      avoidPoints = [],
    } = opts;

    const isAcceptable = (x, z, checkStrafe, checkSpacing) => {
      if (!this._isSpotClear(x, z, radius, mapBuilder)) {
        return false;
      }
      if (checkStrafe) {
        const leftOpen = this._isSpotClear(x - 1.1, z, radius, mapBuilder);
        const rightOpen = this._isSpotClear(x + 1.1, z, radius, mapBuilder);
        if (!leftOpen && !rightOpen) {
          return false;
        }
      }
      if (checkSpacing) {
        for (const pt of avoidPoints) {
          if (Math.hypot(x - pt.x, z - pt.z) < 2.1) {
            return false;
          }
        }
      }
      return true;
    };

    if (isAcceptable(preferredX, preferredZ, requireStrafeRoom, true)) {
      return { x: preferredX, z: preferredZ };
    }
    if (isAcceptable(preferredX, preferredZ, false, false)) {
      return { x: preferredX, z: preferredZ };
    }

    for (let attempt = 0; attempt < 64; attempt++) {
      const rx = minX + Math.random() * (maxX - minX);
      const rz = minZ + Math.random() * (maxZ - minZ);
      const strict = attempt < 42;
      if (isAcceptable(rx, rz, strict && requireStrafeRoom, strict)) {
        return { x: rx, z: rz };
      }
    }

    // Deterministic grid fallback guarantees a valid clear position on any map
    for (let gz = minZ; gz <= maxZ; gz += 1.5) {
      for (let gx = minX; gx <= maxX; gx += 1.5) {
        if (this._isSpotClear(gx, gz, radius, mapBuilder)) {
          return { x: gx, z: gz };
        }
      }
    }

    return { x: preferredX, z: preferredZ };
  }

  clear() {
    this.active = false;
    for (const o of this.orbs) {
      this.scene.remove(o.mesh);
      o.mesh.geometry.dispose();
      o.mesh.material.dispose();
    }
    for (const d of this.dummies) {
      this.scene.remove(d.model.group);
      d.model.dispose();
    }
    for (const c of this.chickens) {
      this.scene.remove(c.group);
      const geos = new Set();
      const mats = new Set();
      c.group.traverse((obj) => {
        if (obj.geometry) {
          geos.add(obj.geometry);
        }
        if (obj.material) {
          mats.add(obj.material);
        }
      });
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    }
    this.orbs = [];
    this.dummies = [];
    this.chickens = [];
    this._mapBuilder = null;
  }

  _spawnOrb(index) {
    const colors = [0xff5500, 0x00e5ff, 0xffd700, 0x00ff88, 0xff2e93, 0xa855f7];
    const geo = new THREE.TorusGeometry(0.45, 0.14, 16, 32);
    const mat = new THREE.MeshStandardMaterial({
      color: colors[index % colors.length],
      emissive: colors[index % colors.length],
      emissiveIntensity: 0.44,
      roughness: 0.18,
      metalness: 0.45,
      envMapIntensity: 1.25,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    const orb = {
      id: `orb_${index}`,
      mesh,
      baseX: -12 + index * 4.8,
      baseY: 2.2 + (index % 3) * 1.1,
      baseZ: -4 - (index % 2) * 8,
      phase: index * 1.1,
      spawnedAt: performance.now(),
    };
    mesh.position.set(orb.baseX, orb.baseY, orb.baseZ);
    mesh.userData = { isRangeTarget: true, rangeKind: 'orb', rangeId: orb.id };
    this.scene.add(mesh);
    this.orbs.push(orb);
  }

  _spawnDummy(index) {
    const id = `dummy_${index}`;
    const model = new SoldierModel(id, TEAM.T, false);
    const laneDefaults = [
      { x: -12, z: -4.5 },
      { x: -5, z: -14.5 },
      { x: 0, z: -5.5 },
      { x: 5, z: -14.5 },
      { x: 12, z: -4.5 },
    ];
    const pref = laneDefaults[index % laneDefaults.length];
    const avoid = this.dummies.map((d) => ({ x: d.x, z: d.baseZ }));
    const spot = this._findClearSpot(
      pref.x,
      pref.z,
      0.65,
      { minX: -22, maxX: 22, minZ: -22, maxZ: -3.2, requireStrafeRoom: true, avoidPoints: avoid },
      this._mapBuilder
    );

    model.group.position.set(spot.x, 0, spot.z);
    model.group.rotation.y = Math.PI; // Facing south toward player
    for (const hm of model.hitboxMeshes) {
      hm.userData.isRangeTarget = true;
      hm.userData.rangeKind = 'dummy';
      hm.userData.rangeId = id;
    }
    this.scene.add(model.group);
    this.dummies.push({
      id,
      model,
      hp: 100,
      baseX: spot.x,
      baseZ: spot.z,
      x: spot.x,
      strafeDir: index % 2 === 0 ? 1 : -1,
      strafeSpan: 3.4,
      speed: 3.2 + (index % 3) * 0.85,
      spawnedAt: performance.now(),
    });
  }

  _spawnChicken(index) {
    const group = new THREE.Group();
    const id = `chicken_${index}`;
    const featherMat = new THREE.MeshStandardMaterial({
      color: index === 1 ? 0xead8be : 0xf9f3e6,
      roughness: 0.78,
      metalness: 0.02,
      envMapIntensity: 0.65,
    });
    const wingMat = new THREE.MeshStandardMaterial({
      color: index === 1 ? 0xd9bf9a : 0xeee5d4,
      roughness: 0.82,
      metalness: 0.02,
    });
    const combMat = new THREE.MeshStandardMaterial({
      color: 0xd92c24,
      roughness: 0.48,
      metalness: 0.06,
    });
    const beakMat = new THREE.MeshStandardMaterial({
      color: 0xf09b18,
      roughness: 0.42,
      metalness: 0.08,
    });
    const eyeMat = new THREE.MeshStandardMaterial({
      color: 0x111318,
      roughness: 0.15,
      metalness: 0.25,
    });

    const bodyRoot = new THREE.Group();
    group.add(bodyRoot);

    // Sculpted plump egg/teardrop chicken torso via smooth LatheGeometry (oriented along -Z)
    const bodyPts = [
      [0.001, -0.22],
      [0.095, -0.19],
      [0.155, -0.11],
      [0.172, -0.01],
      [0.158, 0.1],
      [0.11, 0.19],
      [0.045, 0.24],
      [0.001, 0.255],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const bodyGeo = new THREE.LatheGeometry(bodyPts, 16);
    bodyGeo.rotateX(-Math.PI / 2);
    bodyGeo.scale(0.96, 0.9, 1.0);
    bodyGeo.computeVertexNormals();

    const body = new THREE.Mesh(bodyGeo, featherMat);
    body.position.set(0, 0.26, 0.02);
    body.rotation.x = 0.12;
    body.castShadow = true;
    body.receiveShadow = true;
    body.userData = { isRangeTarget: true, rangeKind: 'chicken', rangeId: id };
    bodyRoot.add(body);

    // Smooth tucked wing shells hugging left & right flanks
    const wingGeo = new THREE.SphereGeometry(0.115, 12, 8);
    wingGeo.scale(0.36, 0.84, 1.42);
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(wingGeo, wingMat);
      wing.position.set(side * 0.145, 0.275, 0.03);
      wing.rotation.set(0.15, side * -0.12, side * 0.16);
      wing.castShadow = true;
      bodyRoot.add(wing);
    }

    // Swept curved fanned tail feathers
    const tailShape = new THREE.Shape();
    tailShape.moveTo(0, 0);
    tailShape.quadraticCurveTo(0.11, 0.04, 0.19, 0.17);
    tailShape.quadraticCurveTo(0.15, 0.22, 0.09, 0.19);
    tailShape.quadraticCurveTo(0.11, 0.25, 0.03, 0.22);
    tailShape.quadraticCurveTo(-0.02, 0.14, -0.02, 0.02);
    tailShape.closePath();
    const tailGeo = new THREE.ExtrudeGeometry(tailShape, {
      depth: 0.06,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.012,
      bevelSegments: 2,
    });
    tailGeo.translate(0, 0, -0.03);
    tailGeo.rotateY(-Math.PI / 2);
    tailGeo.computeVertexNormals();
    const tail = new THREE.Mesh(tailGeo, wingMat);
    tail.position.set(0, 0.3, 0.18);
    tail.castShadow = true;
    bodyRoot.add(tail);

    // Sculpted neck + animated head pivot (rounded cranium, scalloped comb, wattle, beak, eyes)
    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.34, -0.15);
    bodyRoot.add(headPivot);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.092, 0.15, 12), featherMat);
    neck.position.set(0, 0.055, -0.02);
    neck.rotation.x = 0.22;
    neck.castShadow = true;
    headPivot.add(neck);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.096, 14, 12), featherMat);
    head.scale.set(0.92, 1.0, 1.08);
    head.position.set(0, 0.135, -0.05);
    head.castShadow = true;
    head.userData = { isRangeTarget: true, rangeKind: 'chicken', rangeId: id };
    headPivot.add(head);

    // Organic 3-lobe scalloped red cockscomb
    const combShape = new THREE.Shape();
    combShape.moveTo(-0.065, 0);
    combShape.quadraticCurveTo(-0.055, 0.075, -0.02, 0.048);
    combShape.quadraticCurveTo(0.005, 0.092, 0.032, 0.052);
    combShape.quadraticCurveTo(0.062, 0.08, 0.072, 0.015);
    combShape.lineTo(0.055, -0.01);
    combShape.lineTo(-0.065, 0);
    const combGeo = new THREE.ExtrudeGeometry(combShape, {
      depth: 0.022,
      bevelEnabled: true,
      bevelThickness: 0.007,
      bevelSize: 0.006,
      bevelSegments: 2,
    });
    combGeo.translate(0, 0, -0.011);
    combGeo.rotateY(Math.PI / 2);
    combGeo.computeVertexNormals();
    const comb = new THREE.Mesh(combGeo, combMat);
    comb.position.set(0, 0.215, -0.045);
    headPivot.add(comb);

    // Tiny rounded red wattle beneath chin
    const wattle = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 8), combMat);
    wattle.scale.set(0.85, 1.35, 0.9);
    wattle.position.set(0, 0.075, -0.125);
    headPivot.add(wattle);

    // Smooth tapered conical beak
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.034, 0.105, 10), beakMat);
    beak.rotation.x = -Math.PI / 2 + 0.08;
    beak.position.set(0, 0.122, -0.175);
    headPivot.add(beak);

    // Glossy bead eyes
    const eyeGeo = new THREE.SphereGeometry(0.015, 8, 6);
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.set(side * 0.072, 0.155, -0.102);
      headPivot.add(eye);
    }

    // Slender orange legs grounded cleanly on floor
    const legGeo = new THREE.CylinderGeometry(0.014, 0.016, 0.16, 8);
    for (const side of [-1, 1]) {
      const leg = new THREE.Mesh(legGeo, beakMat);
      leg.position.set(side * 0.062, 0.08, 0.01);
      group.add(leg);
    }

    const spot = this._findClearSpot(
      -6 + index * 6,
      12,
      0.45,
      { minX: -18, maxX: 18, minZ: -14, maxZ: 16 },
      this._mapBuilder
    );
    group.position.set(spot.x, 0, spot.z);
    this.scene.add(group);
    this.chickens.push({
      id,
      group,
      bodyRoot,
      headPivot,
      meshes: [body, head],
      angle: Math.random() * Math.PI * 2,
      turnTimer: 1.5,
      walkPhase: index * 1.9,
    });
  }

  getHitboxMeshes() {
    if (!this.active) {
      return [];
    }
    const list = [];
    for (const o of this.orbs) {
      list.push(o.mesh);
    }
    for (const d of this.dummies) {
      list.push(...d.model.hitboxMeshes);
    }
    for (const c of this.chickens) {
      list.push(...c.meshes);
    }
    return list;
  }

  /**
   * Handle shot hit against a 3jsAim Range entity
   */
  handleHit(hitMesh, damageInfo) {
    const { rangeKind, rangeId, hitboxZone } = hitMesh.userData;
    const now = performance.now();

    if (rangeKind === 'chicken') {
      this.streak = 0;
      this.score = Math.max(0, this.score - 10);
      const ch = this.chickens.find((c) => c.id === rangeId);
      if (ch) {
        const spot = this._findClearSpot(
          (Math.random() - 0.5) * 20,
          4 + Math.random() * 10,
          0.45,
          { minX: -18, maxX: 18, minZ: -14, maxZ: 16 },
          this._mapBuilder
        );
        ch.group.position.set(spot.x, 0, spot.z);
      }
      return { kind: 'chicken', points: -10, killed: true, isHeadshot: false };
    }

    if (rangeKind === 'orb') {
      const orb = this.orbs.find((o) => o.id === rangeId);
      if (orb) {
        const reactMs = Math.min(3000, Math.round(now - orb.spawnedAt));
        this.reactionSamples.push(reactMs);
        if (this.reactionSamples.length > 30) {
          this.reactionSamples.shift();
        }
        // Relocate orb randomly across range!
        orb.baseX = (Math.random() - 0.5) * 24;
        orb.baseY = 1.6 + Math.random() * 3.8;
        orb.baseZ = -16 + Math.random() * 20;
        orb.spawnedAt = now;
      }
      this.hits++;
      this.streak++;
      this.bestStreak = Math.max(this.bestStreak, this.streak);
      const mult = this.streak >= 10 ? 2.5 : this.streak >= 5 ? 1.75 : this.streak >= 3 ? 1.5 : 1;
      const pts = Math.round(15 * mult);
      this.score += pts;
      return { kind: 'orb', points: pts, killed: true, isHeadshot: true };
    }

    if (rangeKind === 'dummy') {
      const dummy = this.dummies.find((d) => d.id === rangeId);
      if (!dummy) {
        return null;
      }
      const isHead = hitboxZone === HITBOX_ZONE.HEAD;
      if (this.headshotOnly && !isHead) {
        return { kind: 'dummy_blocked', points: 0, killed: false, isHeadshot: false };
      }

      this.hits++;
      if (isHead) {
        this.headshots++;
      }
      dummy.hp -= damageInfo.hpDamage;
      dummy.model.flashHit();

      if (dummy.hp <= 0) {
        const reactMs = Math.min(3000, Math.round(now - dummy.spawnedAt));
        this.reactionSamples.push(reactMs);
        if (this.reactionSamples.length > 30) {
          this.reactionSamples.shift();
        }
        this.streak++;
        this.bestStreak = Math.max(this.bestStreak, this.streak);
        const pts = isHead ? 50 : 25;
        this.score += pts;
        // Instant respawn dummy at validated obstacle-free lane position!
        const avoid = this.dummies
          .filter((other) => other.id !== dummy.id)
          .map((other) => ({ x: other.x, z: other.baseZ }));
        const spot = this._findClearSpot(
          (Math.random() - 0.5) * 22,
          -18 + Math.random() * 14,
          0.65,
          {
            minX: -22,
            maxX: 22,
            minZ: -22,
            maxZ: -3.2,
            requireStrafeRoom: true,
            avoidPoints: avoid,
          },
          this._mapBuilder
        );
        dummy.hp = 100;
        dummy.baseX = spot.x;
        dummy.baseZ = spot.z;
        dummy.x = spot.x;
        dummy.strafeDir = Math.random() < 0.5 ? -1 : 1;
        dummy.model.group.position.set(spot.x, 0, spot.z);
        dummy.spawnedAt = now;
        return { kind: 'dummy', points: pts, killed: true, isHeadshot: isHead };
      }
      return { kind: 'dummy', points: 5, killed: false, isHeadshot: isHead };
    }

    return null;
  }

  getStats() {
    const elapsedMin = Math.max(0.05, (performance.now() - this.startTime) / 60000);
    const avgReact =
      this.reactionSamples.length > 0
        ? Math.round(this.reactionSamples.reduce((a, b) => a + b, 0) / this.reactionSamples.length)
        : 0;
    return {
      score: this.score,
      hits: this.hits,
      streak: this.streak,
      bestStreak: this.bestStreak,
      kpm: Math.round(this.hits / elapsedMin),
      hsPct: this.hits > 0 ? Math.round((this.headshots / this.hits) * 100) : 0,
      avgReactionMs: avgReact,
      headshotOnly: this.headshotOnly,
      movingTargets: this.movingTargets,
    };
  }

  update(dt, mapBuilder = null) {
    if (!this.active) {
      return;
    }
    if (mapBuilder) {
      this._mapBuilder = mapBuilder;
    }
    const mb = this._mapBuilder;

    // Sub-step large deltas so fast strafers never tunnel into crates
    const subSteps = Math.max(1, Math.ceil(dt / 0.05));
    const subDt = dt / subSteps;

    for (let step = 0; step < subSteps; step++) {
      // Floating 3jsAim orbs
      for (const orb of this.orbs) {
        orb.phase += subDt * 1.9;
        const swayX = this.movingTargets ? Math.sin(orb.phase) * 2.2 : 0;
        const bobY = Math.cos(orb.phase * 1.4) * 0.45;
        orb.mesh.position.set(orb.baseX + swayX, orb.baseY + bobY, orb.baseZ);
        orb.mesh.rotation.y += subDt * 1.6;
      }

      // Obstacle-aware velocity-driven strafing tactical dummy bots
      for (const d of this.dummies) {
        if (mb && !this._isSpotClear(d.x, d.baseZ, 0.58, mb)) {
          const safe = this._findClearSpot(
            d.baseX,
            d.baseZ,
            0.65,
            { minX: -22, maxX: 22, minZ: -22, maxZ: -3.2, requireStrafeRoom: true },
            mb
          );
          d.baseX = safe.x;
          d.baseZ = safe.z;
          d.x = safe.x;
        }

        if (this.movingTargets) {
          const nextX = d.x + d.strafeDir * d.speed * subDt;
          const probeX = nextX + d.strafeDir * 0.08;
          const withinSpan = Math.abs(nextX - d.baseX) <= d.strafeSpan;
          if (
            withinSpan &&
            this._isSpotClear(nextX, d.baseZ, 0.58, mb) &&
            this._isSpotClear(probeX, d.baseZ, 0.58, mb)
          ) {
            d.x = nextX;
            d.model.group.position.set(d.x, 0, d.baseZ);
            d.model.update(subDt, { speed: d.speed });
          } else {
            d.strafeDir *= -1;
            const revX = d.x + d.strafeDir * d.speed * subDt * 0.5;
            if (
              Math.abs(revX - d.baseX) <= d.strafeSpan &&
              this._isSpotClear(revX, d.baseZ, 0.58, mb)
            ) {
              d.x = revX;
            }
            d.model.group.position.set(d.x, 0, d.baseZ);
            d.model.update(subDt, { speed: d.speed * 0.45 });
          }
        } else {
          d.model.group.position.set(d.x, 0, d.baseZ);
          d.model.update(subDt, { speed: 0 });
        }
      }

      // Wandering chickens with lively strut bob, rhythmic head peck & box avoidance
      const chickenRadius = 0.4;
      for (const c of this.chickens) {
        if (mb && !this._isSpotClear(c.group.position.x, c.group.position.z, chickenRadius, mb)) {
          if (typeof mb.resolveHorizontalCollision === 'function') {
            mb.resolveHorizontalCollision(c.group.position, chickenRadius + 0.04, 0.7, 0.15);
          }
          if (!this._isSpotClear(c.group.position.x, c.group.position.z, chickenRadius, mb)) {
            const safe = this._findClearSpot(
              c.group.position.x,
              c.group.position.z,
              0.45,
              { minX: -18, maxX: 18, minZ: -14, maxZ: 16 },
              mb
            );
            c.group.position.set(safe.x, 0, safe.z);
          }
        }

        c.turnTimer -= subDt;
        if (c.turnTimer <= 0) {
          c.turnTimer = 1.5 + Math.random() * 2.5;
          c.angle += (Math.random() - 0.5) * 2.2;
        }
        c.walkPhase = (c.walkPhase || 0) + subDt * 9.5;

        const stepDist = subDt * 1.6;
        const nextX = c.group.position.x + Math.sin(c.angle) * stepDist;
        const nextZ = c.group.position.z + Math.cos(c.angle) * stepDist;
        const lookX = c.group.position.x + Math.sin(c.angle) * 0.65;
        const lookZ = c.group.position.z + Math.cos(c.angle) * 0.65;
        const inBounds = nextX >= -18 && nextX <= 18 && nextZ >= -14 && nextZ <= 16;

        if (
          inBounds &&
          this._isSpotClear(nextX, nextZ, chickenRadius, mb) &&
          this._isSpotClear(lookX, lookZ, chickenRadius, mb)
        ) {
          c.group.position.x = nextX;
          c.group.position.z = nextZ;
        } else {
          // Steer cleanly around boxes & perimeter walls
          const escapeOffsets = [1.25, -1.25, 2.2, -2.2, Math.PI];
          let steered = false;
          for (const offset of escapeOffsets) {
            const candAngle = c.angle + offset;
            const probeX = c.group.position.x + Math.sin(candAngle) * 0.65;
            const probeZ = c.group.position.z + Math.cos(candAngle) * 0.65;
            if (
              probeX >= -18 &&
              probeX <= 18 &&
              probeZ >= -14 &&
              probeZ <= 16 &&
              this._isSpotClear(probeX, probeZ, chickenRadius, mb)
            ) {
              c.angle = candAngle;
              steered = true;
              break;
            }
          }
          if (!steered) {
            c.angle += Math.PI;
          }
          c.turnTimer = 1.0 + Math.random() * 1.6;
        }

        c.group.position.x = Math.max(-18, Math.min(18, c.group.position.x));
        c.group.position.z = Math.max(-14, Math.min(16, c.group.position.z));

        // Final hard horizontal collision safety pass
        if (mb && typeof mb.resolveHorizontalCollision === 'function') {
          const preX = c.group.position.x;
          const preZ = c.group.position.z;
          mb.resolveHorizontalCollision(c.group.position, chickenRadius + 0.02, 0.7, 0.15);
          const pushX = c.group.position.x - preX;
          const pushZ = c.group.position.z - preZ;
          if (Math.hypot(pushX, pushZ) > 0.002) {
            c.angle = Math.atan2(pushX, pushZ) + (Math.random() - 0.5) * 0.5;
          }
        }

        c.group.rotation.y = c.angle + Math.PI;
        if (c.bodyRoot) {
          c.bodyRoot.position.y = Math.abs(Math.sin(c.walkPhase)) * 0.022;
          c.bodyRoot.rotation.z = Math.sin(c.walkPhase) * 0.075;
        }
        if (c.headPivot) {
          c.headPivot.position.z = -0.15 - Math.sin(c.walkPhase * 2) * 0.024;
        }
      }
    }
  }
}
