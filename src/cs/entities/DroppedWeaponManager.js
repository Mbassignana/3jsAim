/**
 * DroppedWeaponManager - Spawns physical 3D weapons on the ground when dropped (G)
 * or when a player/bot dies, and supports picking them up with E (or auto-pickup).
 */

import * as THREE from 'three';

import { WEAPONS } from '../weapons/WeaponCatalog.js';

export class DroppedWeaponManager {
  /**
   * @param {THREE.Scene} scene
   */
  constructor(scene) {
    this.scene = scene;
    this.items = []; // { id, weaponId, ammo, reserve, mesh, pos }
    this.nextId = 1;
  }

  clear() {
    for (const item of this.items) {
      this.scene.remove(item.mesh);
      item.mesh.traverse((o) => {
        if (o.geometry) {
          o.geometry.dispose();
        }
        if (o.material) {
          o.material.dispose();
        }
      });
    }
    this.items = [];
  }

  dropWeapon(weaponId, ammo, reserve, pos) {
    const def = WEAPONS[weaponId];
    if (!def || def.price <= 0) {
      return;
    }

    const group = new THREE.Group();
    const isPrimary = def.slot === 1;
    const len = isPrimary ? 0.85 : 0.34;
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.12, len),
      new THREE.MeshStandardMaterial({ color: 0x2a2f38, metalness: 0.7, roughness: 0.3 })
    );
    body.position.y = 0.08;
    body.castShadow = true;

    // Subtle orange/cyan outline glow ring so dropped rifles are easy to spot!
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.36, 16),
      new THREE.MeshBasicMaterial({
        color: isPrimary ? 0xffaa33 : 0x66ccff,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;

    group.add(body, ring);
    group.position.set(pos.x, pos.y + 0.02, pos.z);
    group.rotation.y = Math.random() * Math.PI * 2;
    this.scene.add(group);

    this.items.push({
      id: this.nextId++,
      weaponId,
      ammo,
      reserve,
      mesh: group,
      pos: new THREE.Vector3(pos.x, pos.y, pos.z),
    });

    // Cap ground clutter
    if (this.items.length > 24) {
      const oldest = this.items.shift();
      this.scene.remove(oldest.mesh);
    }
  }

  findNearest(pos, maxDist = 2.4) {
    let best = null;
    let bestD = maxDist * maxDist;
    for (const item of this.items) {
      const dx = item.pos.x - pos.x;
      const dz = item.pos.z - pos.z;
      const dy = Math.abs(item.pos.y - pos.y);
      const d = dx * dx + dz * dz;
      if (d < bestD && dy < 1.5) {
        bestD = d;
        best = item;
      }
    }
    return best;
  }

  takeItem(itemId) {
    const idx = this.items.findIndex((i) => i.id === itemId);
    if (idx === -1) {
      return null;
    }
    const [removed] = this.items.splice(idx, 1);
    this.scene.remove(removed.mesh);
    return removed;
  }

  update(dt) {
    const t = performance.now() * 0.0025;
    for (const item of this.items) {
      item.mesh.children[0].position.y = 0.1 + Math.sin(t + item.id) * 0.025;
      item.mesh.rotation.y += dt * 0.45;
    }
  }
}
