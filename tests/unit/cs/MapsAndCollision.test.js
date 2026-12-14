import * as THREE from 'three';
import { describe, it, expect } from 'vitest';

import { EffectsManager } from '@/cs/engine/EffectsManager.js';
import { TextureFactory } from '@/cs/engine/TextureFactory.js';
import { MapBuilder } from '@/cs/maps/MapBuilder.js';
import { MAPS } from '@/cs/maps/mapsData.js';

const COMPETITIVE_MAP_IDS = ['de_dustline', 'de_temple', 'de_mirage'];

describe('Tactical 3D Maps, Zero Spawn LOS, Pathfinding & Smoke Occlusion', () => {
  it('exports Sandstorm, Sunstone, Kasbah (104-108m) and preserves 3jsAim Pro Yard intact', () => {
    expect(MAPS.de_dustline.displayName).toBe('Sandstorm');
    expect(MAPS.de_temple.displayName).toBe('Sunstone');
    expect(MAPS.de_mirage.displayName).toBe('Kasbah');
    expect(MAPS.fy_aimyard.displayName).toBe('3jsAim Pro Yard');

    for (const id of COMPETITIVE_MAP_IDS) {
      const m = MAPS[id];
      expect(m.bounds.maxX - m.bounds.minX).toBeGreaterThanOrEqual(104);
      expect(m.bounds.maxZ - m.bounds.minZ).toBeGreaterThanOrEqual(104);

      const textBlob =
        `${m.displayName} ${m.description} ${(m.callouts || []).map((c) => c.name).join(' ')}`.toLowerCase();
      const forbiddenTokens = [
        ['counter', 'strike'].join('-'),
        ['counter', 'strike'].join(' '),
        ['cs', 'go'].join(':'),
        ['cs', 'go'].join(''),
        ['c', 's', '2'].join(''),
        ['dust', '2'].join(' '),
        ['dust', 'ii'].join(' '),
        ['az', 'tec'].join(''),
        ['anc', 'ient'].join(''),
        ['mir', 'age'].join(''),
      ];
      for (const forbidden of forbiddenTokens) {
        expect(textBlob).not.toContain(forbidden);
      }
    }

    // fy_aimyard (3jsAim Pro Yard) must remain completely unchanged
    expect(MAPS.fy_aimyard.bounds).toEqual({ minX: -28, maxX: 28, minZ: -28, maxZ: 28 });
    expect(MAPS.fy_aimyard.spawns.T).toHaveLength(5);
    expect(MAPS.fy_aimyard.spawns.CT).toHaveLength(5);
    expect(MAPS.fy_aimyard.bombsites.A).toEqual({ id: 'A', x: 14, y: 0, z: 0, radius: 5.5 });
    expect(MAPS.fy_aimyard.bombsites.B).toEqual({ id: 'B', x: -14, y: 0, z: 0, radius: 5.5 });
    expect(MAPS.fy_aimyard.boxes).toHaveLength(11);
  });

  it('blocks 100% of T-spawn-to-CT-spawn eye sightlines with solid non-wallbangable walls on all 3 competitive maps', () => {
    const raycaster = new THREE.Raycaster();
    const eyeHeight = 1.68;

    for (const id of COMPETITIVE_MAP_IDS) {
      const scene = new THREE.Scene();
      const builder = new MapBuilder(scene, new TextureFactory());
      const mapData = MAPS[id];
      builder.build(mapData, false);
      scene.updateMatrixWorld(true);

      const solidWorldMeshes = builder.worldMeshes.filter((m) => !m.userData?.wallbangable);
      expect(solidWorldMeshes.length).toBeGreaterThan(0);

      for (const tSpawn of mapData.spawns.T) {
        const tEye = new THREE.Vector3(tSpawn.x, (tSpawn.y || 0) + eyeHeight, tSpawn.z);
        for (const ctSpawn of mapData.spawns.CT) {
          const ctEye = new THREE.Vector3(ctSpawn.x, (ctSpawn.y || 0) + eyeHeight, ctSpawn.z);
          const delta = new THREE.Vector3().subVectors(ctEye, tEye);
          const dist = delta.length();
          const dir = delta.clone().normalize();

          raycaster.set(tEye, dir);
          raycaster.near = 0.05;
          raycaster.far = dist - 0.1;
          const hitsForward = raycaster.intersectObjects(solidWorldMeshes, false);
          expect(
            hitsForward.length,
            `${id}: clear LOS from T(${tSpawn.x},${tSpawn.z}) to CT(${ctSpawn.x},${ctSpawn.z})`
          ).toBeGreaterThan(0);

          // Reverse check CT -> T
          raycaster.set(ctEye, dir.clone().negate());
          raycaster.near = 0.05;
          raycaster.far = dist - 0.1;
          const hitsReverse = raycaster.intersectObjects(solidWorldMeshes, false);
          expect(
            hitsReverse.length,
            `${id}: clear LOS from CT(${ctSpawn.x},${ctSpawn.z}) to T(${tSpawn.x},${tSpawn.z})`
          ).toBeGreaterThan(0);
        }
      }
    }
  });

  it('all maps have clear spawns, bombsites, obstacle-free symmetric waypoint graphs, and connected paths from both spawns to A & B', () => {
    for (const mapData of Object.values(MAPS)) {
      const scene = new THREE.Scene();
      const builder = new MapBuilder(scene, new TextureFactory());
      builder.build(mapData, false);

      expect(mapData.spawns.CT.length).toBeGreaterThanOrEqual(5);
      expect(mapData.spawns.T.length).toBeGreaterThanOrEqual(5);
      expect(mapData.bombsites.A).toBeDefined();
      expect(mapData.bombsites.B).toBeDefined();

      // Verify every spawn sits inside bounds and clear of colliders
      for (const team of ['T', 'CT']) {
        for (const sp of mapData.spawns[team]) {
          expect(sp.x).toBeGreaterThan(mapData.bounds.minX + 1.5);
          expect(sp.x).toBeLessThan(mapData.bounds.maxX - 1.5);
          expect(sp.z).toBeGreaterThan(mapData.bounds.minZ + 1.5);
          expect(sp.z).toBeLessThan(mapData.bounds.maxZ - 1.5);

          const testPos = { x: sp.x, y: sp.y || 0, z: sp.z };
          builder.resolveHorizontalCollision(testPos, 0.42, 1.85, 0.52);
          const disp = Math.hypot(testPos.x - sp.x, testPos.z - sp.z);
          expect(
            disp,
            `${mapData.id} ${team} spawn (${sp.x},${sp.z}) overlaps collider`
          ).toBeLessThan(0.01);

          const callout = builder.getCalloutAt(sp.x, sp.z);
          expect(typeof callout).toBe('string');
          expect(callout.length).toBeGreaterThan(0);
        }
      }

      // Verify both bombsites are clear walkable centers
      for (const site of Object.values(mapData.bombsites)) {
        const testPos = { x: site.x, y: site.y, z: site.z };
        builder.resolveHorizontalCollision(testPos, 0.42, 1.85, 0.52);
        expect(
          Math.hypot(testPos.x - site.x, testPos.z - site.z),
          `${mapData.id} Site ${site.id} center overlaps collider`
        ).toBeLessThan(0.01);
        const floorY = builder.getFloorHeightAt(site.x, site.z, site.y + 0.1, 0.55);
        expect(Math.abs(floorY - site.y)).toBeLessThan(0.15);
        expect(builder.getBombsiteAt(site)?.id).toBe(site.id);
      }

      // Verify every waypoint is in bounds, clear of colliders, matches floor height, and has symmetric unobstructed links
      const wpById = new Map(mapData.waypoints.map((w) => [w.id, w]));
      for (const wp of mapData.waypoints) {
        expect(wp.x).toBeGreaterThan(mapData.bounds.minX + 1.2);
        expect(wp.x).toBeLessThan(mapData.bounds.maxX - 1.2);
        expect(wp.z).toBeGreaterThan(mapData.bounds.minZ + 1.2);
        expect(wp.z).toBeLessThan(mapData.bounds.maxZ - 1.2);

        const floorY = builder.getFloorHeightAt(wp.x, wp.z, wp.y + 0.2, 0.55);
        expect(
          Math.abs(floorY - wp.y),
          `${mapData.id} wp ${wp.id} floorY=${floorY} != wp.y=${wp.y}`
        ).toBeLessThan(0.35);

        const testPos = { x: wp.x, y: floorY, z: wp.z };
        builder.resolveHorizontalCollision(testPos, 0.42, 1.85, 0.52);
        expect(
          Math.hypot(testPos.x - wp.x, testPos.z - wp.z),
          `${mapData.id} wp ${wp.id} (${wp.x},${wp.y},${wp.z}) collides with geometry`
        ).toBeLessThan(0.05);

        for (const targetId of wp.links) {
          const other = wpById.get(targetId);
          expect(other, `${mapData.id} wp ${wp.id} links to missing ${targetId}`).toBeDefined();
          expect(
            other.links.includes(wp.id),
            `${mapData.id} link ${wp.id} -> ${targetId} is not bidirectional`
          ).toBe(true);

          // Sample points along segment for obstacle clearance (only once per unordered pair)
          if (wp.id < targetId) {
            const segLen = Math.hypot(other.x - wp.x, other.z - wp.z);
            const steps = Math.max(2, Math.ceil(segLen / 0.8));
            let curY = floorY;
            for (let s = 1; s < steps; s++) {
              const t = s / steps;
              const sx = wp.x + (other.x - wp.x) * t;
              const sz = wp.z + (other.z - wp.z) * t;
              curY = builder.getFloorHeightAt(
                sx,
                sz,
                Math.max(curY, wp.y + (other.y - wp.y) * t),
                0.55
              );
              const probe = { x: sx, y: curY, z: sz };
              builder.resolveHorizontalCollision(probe, 0.36, 1.85, 0.52);
              expect(
                Math.hypot(probe.x - sx, probe.z - sz),
                `${mapData.id} link ${wp.id}<->${targetId} blocked near (${sx.toFixed(1)},${curY.toFixed(1)},${sz.toFixed(1)})`
              ).toBeLessThan(0.15);
            }
          }
        }
      }

      // Connected BFS paths from BOTH spawns to BOTH bombsites A & B
      for (const spawn of [mapData.spawns.T[0], mapData.spawns.CT[0]]) {
        const pathA = builder.findPath(spawn, mapData.bombsites.A);
        const pathB = builder.findPath(spawn, mapData.bombsites.B);
        expect(pathA.length).toBeGreaterThan(2);
        expect(pathB.length).toBeGreaterThan(2);
      }

      // Strictly cap static PointLights <= 4 per map to guarantee zero shader bloat
      let pointLights = 0;
      scene.traverse((obj) => {
        if (obj.isPointLight) {
          pointLights++;
        }
      });
      expect(pointLights).toBeLessThanOrEqual(4);
    }
  });

  it('interpolates every ramp smoothly onto its landing deck across Sandstorm, Sunstone, and Kasbah', () => {
    for (const id of COMPETITIVE_MAP_IDS) {
      const scene = new THREE.Scene();
      const builder = new MapBuilder(scene, new TextureFactory());
      const mapData = MAPS[id];
      builder.build(mapData, false);

      expect(mapData.ramps.length).toBeGreaterThanOrEqual(4);

      for (const r of mapData.ramps) {
        const cx = (r.minX + r.maxX) / 2;
        const cz = (r.minZ + r.maxZ) / 2;
        const highY = Math.max(r.yAtMin, r.yAtMax);
        const lowY = Math.min(r.yAtMin, r.yAtMax);

        // Walk up the ramp in 10 smooth steps from low end to high end
        const ascendForward = r.yAtMax >= r.yAtMin;
        let curY = lowY;
        for (let i = 0; i <= 10; i++) {
          const frac = i / 10;
          const t = ascendForward ? frac : 1 - frac;
          const x = r.axis === 'x' ? r.minX + (r.maxX - r.minX) * t : cx;
          const z = r.axis === 'z' ? r.minZ + (r.maxZ - r.minZ) * t : cz;
          const nextY = builder.getFloorHeightAt(x, z, curY, 0.55);
          expect(nextY).toBeGreaterThanOrEqual(curY - 0.05);
          expect(nextY - curY).toBeLessThanOrEqual(0.55);
          curY = nextY;
        }
        expect(curY).toBeCloseTo(highY, 1);

        // Step 0.8m beyond the high edge onto the landing deck (no floating gap!)
        const beyondSign = ascendForward ? 1 : -1;
        const deckX = r.axis === 'x' ? (ascendForward ? r.maxX : r.minX) + beyondSign * 0.8 : cx;
        const deckZ = r.axis === 'z' ? (ascendForward ? r.maxZ : r.minZ) + beyondSign * 0.8 : cz;
        const deckY = builder.getFloorHeightAt(deckX, deckZ, highY, 0.55);
        expect(
          Math.abs(deckY - highY),
          `${id} ramp (${r.minX}..${r.maxX}, ${r.minZ}..${r.maxZ}) deck gap at (${deckX},${deckZ}): got ${deckY}, expected ${highY}`
        ).toBeLessThan(0.15);
      }
    }
  });

  it('resolves horizontal AABB wall collisions cleanly on expanded Sandstorm perimeter', () => {
    const scene = new THREE.Scene();
    const builder = new MapBuilder(scene, new TextureFactory());
    builder.build(MAPS.de_dustline, false);

    // Outer north wall sits around z = -54 (z from -55 to -53)
    const pos = { x: 0, y: 0, z: -52.8 };
    builder.resolveHorizontalCollision(pos, 0.42, 1.85, 0.52);
    expect(pos.z).toBeGreaterThanOrEqual(-52.58);
  });

  it('smoke grenade cloud blocks line of sight and extinguishes overlapping fire', () => {
    const scene = new THREE.Scene();
    const effects = new EffectsManager(scene);

    effects.spawnFireZone({ x: 5, y: 0, z: 0 }, 7.0);
    expect(effects.fires.length).toBe(1);

    effects.spawnSmokeCloud({ x: 5, y: 0, z: 0 }, 18.0);
    expect(effects.fires.length).toBe(0); // Extinguished!
    expect(effects.smokes.length).toBe(1);

    // Line passing through smoke at (5, 1.5, 0) is blocked!
    expect(effects.isLineBlockedBySmoke({ x: 0, y: 1.5, z: 0 }, { x: 10, y: 1.5, z: 0 })).toBe(
      true
    );
    // Line far away is NOT blocked!
    expect(effects.isLineBlockedBySmoke({ x: 0, y: 1.5, z: 18 }, { x: 10, y: 1.5, z: 18 })).toBe(
      false
    );
  });
});
