/**
 * GrenadeManager - Full 3D bouncing grenade physics for Smoke, Flashbang, HE, and Molotov.
 * Includes surface ricochets, line-of-sight directional flash blindness, HE splash damage,
 * and fire-zone damage ticks.
 */

import * as THREE from 'three';

export class GrenadeManager {
  /**
   * @param {THREE.Scene} scene
   * @param {import('../engine/EffectsManager.js').EffectsManager} effects
   * @param {import('../audio/CSAudioEngine.js').CSAudioEngine} audio
   */
  constructor(scene, effects, audio) {
    this.scene = scene;
    this.effects = effects;
    this.audio = audio;
    this.activeGrenades = [];
    this.fireTickTimer = 0;

    // Shared reusable geometry & PBR materials (never created or disposed per throw!)
    this.grenadeGeo = new THREE.CylinderGeometry(0.065, 0.065, 0.2, 8);
    this.materials = {
      smoke: new THREE.MeshStandardMaterial({ color: 0x6f7c85, metalness: 0.45, roughness: 0.4 }),
      flash: new THREE.MeshStandardMaterial({ color: 0xd6e6f5, metalness: 0.45, roughness: 0.4 }),
      molotov: new THREE.MeshStandardMaterial({ color: 0xff7722, metalness: 0.45, roughness: 0.4 }),
      he: new THREE.MeshStandardMaterial({ color: 0x3b5332, metalness: 0.45, roughness: 0.4 }),
    };
    this._tmpPrevPos = new THREE.Vector3();
    this._prewarmGroup = null;
  }

  /**
   * Pre-compile shared grenade PBR materials once inside the active scene so the
   * first grenade throw never triggers a main-thread shader compile stall.
   */
  prewarm(renderer, camera) {
    if (!renderer || !camera || !this.scene || typeof renderer.compile !== 'function') {
      return;
    }
    if (!this._prewarmGroup) {
      const group = new THREE.Group();
      group.name = 'grenade_prewarm_group';
      group.position.set(0, -50, 0);
      for (const mat of Object.values(this.materials)) {
        const m = new THREE.Mesh(this.grenadeGeo, mat);
        m.scale.setScalar(0.001);
        m.frustumCulled = false;
        group.add(m);
      }
      this._prewarmGroup = group;
    }
    this.scene.add(this._prewarmGroup);
    try {
      renderer.compile(this.scene, camera);
    } catch {
      // Safe no-op in mock/headless WebGL environments
    } finally {
      this.scene.remove(this._prewarmGroup);
    }
  }

  clear() {
    for (const g of this.activeGrenades) {
      this.scene.remove(g.mesh);
    }
    this.activeGrenades = [];
  }

  /**
   * Throw a grenade from origin in dir
   * @param {Object} params
   */
  throwGrenade({ type, origin, dir, ownerId, ownerTeam, throwSpeed = 19.5 }) {
    const mat = this.materials[type] || this.materials.he;
    const mesh = new THREE.Mesh(this.grenadeGeo, mat);
    mesh.position.copy(origin);
    mesh.castShadow = true;
    this.scene.add(mesh);

    const vel = dir.clone().normalize().multiplyScalar(throwSpeed);
    vel.y += 3.2;

    const fuse = type === 'flash' ? 1.45 : type === 'he' ? 1.65 : type === 'smoke' ? 2.1 : 3.0;
    this.activeGrenades.push({
      type,
      mesh,
      pos: origin.clone(),
      vel,
      ownerId,
      ownerTeam,
      fuse,
      bounces: 0,
    });
  }

  /**
   * Step grenade physics and detonate when fuses expire or molotov hits floor
   * @param {number} dt
   * @param {import('../maps/MapBuilder.js').MapBuilder} mapBuilder
   * @param {Object} callbacks - { onHEDamage, onFlashPlayer, onFlashBot, onFireTick }
   */
  update(dt, mapBuilder, callbacks) {
    for (let i = this.activeGrenades.length - 1; i >= 0; i--) {
      const g = this.activeGrenades[i];
      g.fuse -= dt;
      g.vel.y -= 18.5 * dt;

      this._tmpPrevPos.copy(g.pos);
      const prevPos = this._tmpPrevPos;
      g.pos.addScaledVector(g.vel, dt);

      // Floor bounce
      const floorY = mapBuilder.getFloorHeightAt(g.pos.x, g.pos.z, g.pos.y, 0.8);
      if (g.pos.y <= floorY + 0.1) {
        g.pos.y = floorY + 0.1;
        if (g.type === 'molotov') {
          this._detonate(g, mapBuilder, callbacks);
          this._removeAt(i);
          continue;
        }
        if (Math.abs(g.vel.y) > 1.2) {
          g.vel.y = -g.vel.y * 0.46;
          g.vel.x *= 0.68;
          g.vel.z *= 0.68;
          g.bounces++;
          this.audio.playGrenadeBounce(g.pos);
        } else {
          g.vel.y = 0;
          g.vel.x *= 0.82;
          g.vel.z *= 0.82;
          if (g.type === 'smoke' && g.vel.lengthSq() < 0.8) {
            g.fuse = Math.min(g.fuse, 0.15);
          }
        }
      }

      // Simple AABB wall bounce
      for (const b of mapBuilder.colliders) {
        if (g.pos.y < b.minY || g.pos.y > b.maxY) {
          continue;
        }
        if (
          g.pos.x > b.minX - 0.12 &&
          g.pos.x < b.maxX + 0.12 &&
          g.pos.z > b.minZ - 0.12 &&
          g.pos.z < b.maxZ + 0.12
        ) {
          const hitX = prevPos.x <= b.minX || prevPos.x >= b.maxX;
          const hitZ = prevPos.z <= b.minZ || prevPos.z >= b.maxZ;
          if (hitX) {
            g.vel.x = -g.vel.x * 0.55;
            g.pos.x = prevPos.x;
          }
          if (hitZ) {
            g.vel.z = -g.vel.z * 0.55;
            g.pos.z = prevPos.z;
          }
          this.audio.playGrenadeBounce(g.pos);
          break;
        }
      }

      g.mesh.position.copy(g.pos);
      g.mesh.rotation.x += dt * 9;
      g.mesh.rotation.z += dt * 7;

      if (g.fuse <= 0) {
        this._detonate(g, mapBuilder, callbacks);
        this._removeAt(i);
      }
    }

    // Periodic Molotov fire damage ticks (4 times per second)
    if (this.effects.fires.length > 0 && callbacks?.onFireTick) {
      this.fireTickTimer += dt;
      if (this.fireTickTimer >= 0.25) {
        this.fireTickTimer = 0;
        for (const fire of this.effects.fires) {
          callbacks.onFireTick(fire);
        }
      }
    }
  }

  _detonate(g, mapBuilder, callbacks) {
    if (g.type === 'smoke') {
      this.effects.spawnSmokeCloud(g.pos, 18.0);
      this.audio.playSmokeDeploy(g.pos);
      return;
    }

    if (g.type === 'molotov') {
      this.effects.spawnFireZone(g.pos, 7.0, g.ownerId, g.ownerTeam);
      this.audio.playMolotovBreak(g.pos);
      return;
    }

    if (g.type === 'he') {
      this.effects.spawnExplosion(g.pos, 6.2);
      this.audio.playExplosion(g.pos, false);
      if (callbacks?.onHEDamage) {
        callbacks.onHEDamage(g.pos, 7.8, 98, g.ownerId, g.ownerTeam);
      }
      return;
    }

    if (g.type === 'flash') {
      this.effects.spawnExplosion(g.pos, 2.2, { isFlash: true });
      if (callbacks?.onFlashBlast) {
        callbacks.onFlashBlast(g.pos, mapBuilder);
      }
    }
  }

  _removeAt(idx) {
    const g = this.activeGrenades[idx];
    this.scene.remove(g.mesh);
    this.activeGrenades.splice(idx, 1);
  }
}
