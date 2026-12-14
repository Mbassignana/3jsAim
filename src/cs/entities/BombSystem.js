/**
 * BombSystem - Tactical C4 Bomb Mechanics
 * Carrier assignment, ground drop/pickup, 3.2s plant inside Bombsite A/B,
 * 40s fuse with accelerating beeps & flashing 3D LED, 10s/5s defuse, and explosion.
 */

import * as THREE from 'three';

import { BOMB_CONFIG } from '../constants.js';

export const BOMB_STATE = {
  CARRIED: 'carried',
  DROPPED: 'dropped',
  PLANTED: 'planted',
  DEFUSED: 'defused',
  EXPLODED: 'exploded',
};

export class BombSystem {
  /**
   * @param {THREE.Scene|null} scene
   * @param {import('../audio/CSAudioEngine.js').CSAudioEngine|null} audio
   */
  constructor(scene = null, audio = null) {
    this.scene = scene;
    this.audio = audio;

    this.state = BOMB_STATE.CARRIED;
    this.carrierId = null;
    this.plantedSite = null; // 'A' or 'B'
    this.position = new THREE.Vector3(0, 0, 0);

    this.fuseRemaining = BOMB_CONFIG.FUSE_TIME;
    this.beepTimer = 0;

    // Active planting / defusing state
    this.plantingEntityId = null;
    this.plantProgress = 0;
    this.plantKeyBeepTimer = 0;

    this.defusingEntityId = null;
    this.defuseProgress = 0;
    this.defuseDuration = BOMB_CONFIG.DEFUSE_TIME;

    // 3D C4 world mesh (visible when DROPPED or PLANTED)
    this.mesh = null;
    this.ledMesh = null;
    this.ledLight = null;
    if (this.scene) {
      this._createMesh();
    }
  }

  _createMesh() {
    this.mesh = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.14, 0.42),
      new THREE.MeshStandardMaterial({ color: 0x9b8e6d, roughness: 0.72 })
    );
    body.position.y = 0.08;
    body.castShadow = true;

    const keypad = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.03, 0.14),
      new THREE.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.4 })
    );
    keypad.position.set(0, 0.155, 0);

    this.ledMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.035, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xff2222 })
    );
    this.ledMesh.position.set(0.08, 0.17, -0.1);

    this.ledLight = new THREE.PointLight(0xff2222, 0, 7);
    this.ledLight.position.set(0, 0.35, 0);

    this.mesh.add(body, keypad, this.ledMesh, this.ledLight);
    this.mesh.visible = false;
    this.scene.add(this.mesh);
  }

  reset(carrierId = null) {
    this.state = carrierId ? BOMB_STATE.CARRIED : BOMB_STATE.DROPPED;
    this.carrierId = carrierId;
    this.plantedSite = null;
    this.fuseRemaining = BOMB_CONFIG.FUSE_TIME;
    this.beepTimer = 0;
    this.plantingEntityId = null;
    this.plantProgress = 0;
    this.defusingEntityId = null;
    this.defuseProgress = 0;
    if (this.mesh) {
      this.mesh.visible = false;
    }
    if (this.ledLight) {
      this.ledLight.intensity = 0;
    }
  }

  dropAt(pos) {
    if (this.state !== BOMB_STATE.CARRIED) {
      return;
    }
    this.state = BOMB_STATE.DROPPED;
    this.carrierId = null;
    this.plantingEntityId = null;
    this.plantProgress = 0;
    this.position.set(pos.x, pos.y, pos.z);
    if (this.mesh) {
      this.mesh.position.copy(this.position);
      this.mesh.visible = true;
    }
  }

  pickup(entityId) {
    if (this.state !== BOMB_STATE.DROPPED) {
      return false;
    }
    this.state = BOMB_STATE.CARRIED;
    this.carrierId = entityId;
    if (this.mesh) {
      this.mesh.visible = false;
    }
    return true;
  }

  /**
   * Advance C4 planting progress. Returns true on the exact tick planting finishes!
   */
  advancePlant(entityId, pos, siteId, dt) {
    if (this.state !== BOMB_STATE.CARRIED || this.carrierId !== entityId) {
      return false;
    }
    if (this.plantingEntityId !== entityId) {
      this.plantingEntityId = entityId;
      this.plantProgress = 0;
      this.plantKeyBeepTimer = 0;
    }

    this.plantProgress += dt;
    this.plantKeyBeepTimer += dt;
    if (this.plantKeyBeepTimer >= 0.42) {
      this.plantKeyBeepTimer = 0;
      if (this.audio) {
        this.audio.playBombPlantKey();
      }
    }

    if (this.plantProgress >= BOMB_CONFIG.PLANT_TIME) {
      this.state = BOMB_STATE.PLANTED;
      this.carrierId = null;
      this.plantingEntityId = null;
      this.plantProgress = 0;
      this.plantedSite = siteId;
      this.fuseRemaining = BOMB_CONFIG.FUSE_TIME;
      this.beepTimer = 0;
      this.position.set(pos.x, pos.y, pos.z);
      if (this.mesh) {
        this.mesh.position.copy(this.position);
        this.mesh.visible = true;
      }
      return true;
    }
    return false;
  }

  cancelPlant(entityId = null) {
    if (!entityId || this.plantingEntityId === entityId) {
      this.plantingEntityId = null;
      this.plantProgress = 0;
    }
  }

  /**
   * Advance C4 defusal progress. Returns true on the exact tick defusal finishes!
   */
  advanceDefuse(entityId, hasDefuseKit, dt) {
    if (this.state !== BOMB_STATE.PLANTED) {
      return false;
    }
    if (this.defusingEntityId !== entityId) {
      this.defusingEntityId = entityId;
      this.defuseProgress = 0;
      this.defuseDuration = hasDefuseKit ? BOMB_CONFIG.DEFUSE_KIT_TIME : BOMB_CONFIG.DEFUSE_TIME;
    }

    this.defuseProgress += dt;
    if (this.defuseProgress >= this.defuseDuration) {
      this.state = BOMB_STATE.DEFUSED;
      this.defusingEntityId = null;
      this.defuseProgress = 0;
      if (this.ledLight) {
        this.ledLight.intensity = 0;
      }
      return true;
    }
    return false;
  }

  cancelDefuse(entityId = null) {
    if (!entityId || this.defusingEntityId === entityId) {
      this.defusingEntityId = null;
      this.defuseProgress = 0;
    }
  }

  /**
   * Step planted C4 countdown timer & accelerating beep pulse.
   * Returns 'exploded' when fuse reaches 0!
   */
  update(dt) {
    if (this.state !== BOMB_STATE.PLANTED) {
      if (this.state === BOMB_STATE.DROPPED && this.ledMesh) {
        // Slow amber pulse when dropped on ground so Ts can find it
        const blink = Math.sin(performance.now() * 0.006) > 0;
        this.ledMesh.material.color.setHex(blink ? 0xffcc00 : 0x332200);
      }
      return null;
    }

    this.fuseRemaining -= dt;
    // Accelerating tactical C4 beep interval: ~1.0s at 40s down to 0.14s in final 5 seconds!
    const ratio = Math.max(0, this.fuseRemaining / BOMB_CONFIG.FUSE_TIME);
    const interval = 0.14 + Math.pow(ratio, 1.35) * 0.88;

    this.beepTimer += dt;
    if (this.beepTimer >= interval) {
      this.beepTimer = 0;
      if (this.audio) {
        this.audio.playBombBeep(this.position, this.fuseRemaining < 10);
      }
      if (this.ledLight) {
        this.ledLight.intensity = 4.5;
      }
      if (this.ledMesh) {
        this.ledMesh.material.color.setHex(0xff3333);
      }
    } else if (this.ledLight && this.ledLight.intensity > 0) {
      this.ledLight.intensity = Math.max(0, this.ledLight.intensity - dt * 28);
      if (this.ledLight.intensity < 0.2 && this.ledMesh) {
        this.ledMesh.material.color.setHex(0x3a0808);
      }
    }

    if (this.fuseRemaining <= 0) {
      this.fuseRemaining = 0;
      this.state = BOMB_STATE.EXPLODED;
      if (this.mesh) {
        this.mesh.visible = false;
      }
      return 'exploded';
    }
    return null;
  }

  getPlantFraction() {
    return this.plantingEntityId ? Math.min(1, this.plantProgress / BOMB_CONFIG.PLANT_TIME) : 0;
  }

  getDefuseFraction() {
    return this.defusingEntityId ? Math.min(1, this.defuseProgress / this.defuseDuration) : 0;
  }
}
