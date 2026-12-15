/**
 * ArmoryPreview3D - Interactive drag-to-orbit 3D weapon & finish showcase inside the Armory tab.
 * Reuses ViewmodelRenderer's sculpted weapon meshes so every finish and weapon renders at
 * full procedural PBR fidelity. Gracefully degrades in software WebGL / headless environments.
 */

import * as THREE from 'three';

import { ViewmodelRenderer } from '../engine/ViewmodelRenderer.js';

export class ArmoryPreview3D {
  /**
   * @param {HTMLCanvasElement|null} canvas
   * @param {{ softwareWebGL?: boolean }} [opts]
   */
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.softwareWebGL = Boolean(opts.softwareWebGL);
    this.renderer = null;
    this.viewmodel = null;
    this.active = false;
    this._rafId = null;
    this._yaw = 0.45;
    this._pitch = 0.08;
    this._dragging = false;
    this._lastX = 0;
    this._lastY = 0;
    this._weaponId = 'ak47';
    this._skinId = 'standard';
    this._boundPointerDown = null;
    this._boundPointerMove = null;
    this._boundPointerUp = null;
  }

  _ensureInit() {
    if (this.renderer || this.softwareWebGL || !this.canvas || typeof window === 'undefined') {
      return Boolean(this.renderer);
    }
    try {
      const w = Math.max(260, this.canvas.clientWidth || this.canvas.width || 440);
      const h = Math.max(160, this.canvas.clientHeight || this.canvas.height || 220);
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        alpha: true,
        powerPreference: 'default',
      });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(w, h, false);
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.12;

      this.viewmodel = new ViewmodelRenderer();
      this.viewmodel.camera.aspect = w / h;
      this.viewmodel.camera.fov = 44;
      this.viewmodel.camera.position.set(0, 0.03, 0.54);
      this.viewmodel.camera.updateProjectionMatrix();
      this.viewmodel.setSkin(this._skinId);
      this.viewmodel.setWeapon(this._weaponId);
      this._centerPreviewPivot();
      this._bindPointerControls();
      return true;
    } catch {
      this.renderer = null;
      return false;
    }
  }

  _centerPreviewPivot() {
    if (!this.viewmodel?.weaponGroup) {
      return;
    }
    // Center the sculpted weapon in the studio turntable (hide first-person sleeves/hands in showcase!)
    const g = this.viewmodel.weaponGroup;
    g.position.set(0, -0.02, 0.14);
    g.rotation.set(0, 0, 0);
    if (this.viewmodel.animParts?.leftHand) {
      this.viewmodel.animParts.leftHand.visible = false;
    }
    if (this.viewmodel.animParts?.rightHand) {
      this.viewmodel.animParts.rightHand.visible = false;
    }
  }

  _bindPointerControls() {
    if (!this.canvas || this._boundPointerDown) {
      return;
    }
    this._boundPointerDown = (e) => {
      this._dragging = true;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
    };
    this._boundPointerMove = (e) => {
      if (!this._dragging) {
        return;
      }
      const dx = e.clientX - this._lastX;
      const dy = e.clientY - this._lastY;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
      this._yaw += dx * 0.011;
      this._pitch = Math.max(-0.55, Math.min(0.55, this._pitch + dy * 0.008));
    };
    this._boundPointerUp = () => {
      this._dragging = false;
    };
    this.canvas.addEventListener('pointerdown', this._boundPointerDown);
    window.addEventListener('pointermove', this._boundPointerMove);
    window.addEventListener('pointerup', this._boundPointerUp);
  }

  setWeapon(weaponId) {
    if (!weaponId) {
      return;
    }
    this._weaponId = weaponId;
    if (this.viewmodel) {
      this.viewmodel.setWeapon(weaponId);
      this._centerPreviewPivot();
    }
  }

  setSkin(skinId) {
    if (!skinId) {
      return;
    }
    this._skinId = skinId;
    if (this.viewmodel) {
      this.viewmodel.setSkin(skinId);
      this._centerPreviewPivot();
    }
  }

  start() {
    if (this.active) {
      return;
    }
    if (!this._ensureInit()) {
      return;
    }
    this.active = true;
    const tick = () => {
      if (!this.active || !this.renderer || !this.viewmodel) {
        return;
      }
      this._rafId = requestAnimationFrame(tick);
      if (!this._dragging) {
        this._yaw += 0.008;
      }
      const w = Math.max(260, this.canvas.clientWidth || 440);
      const h = Math.max(160, this.canvas.clientHeight || 220);
      if (this.canvas.width !== Math.round(w * this.renderer.getPixelRatio())) {
        this.renderer.setSize(w, h, false);
        this.viewmodel.camera.aspect = w / h;
        this.viewmodel.camera.updateProjectionMatrix();
      }
      this.viewmodel.root.position.set(0, 0, -0.34);
      this.viewmodel.root.rotation.set(this._pitch, this._yaw, 0);
      this.renderer.clear();
      this.viewmodel.render(this.renderer);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  stop() {
    this.active = false;
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  dispose() {
    this.stop();
    if (this.canvas && this._boundPointerDown) {
      this.canvas.removeEventListener('pointerdown', this._boundPointerDown);
      window.removeEventListener('pointermove', this._boundPointerMove);
      window.removeEventListener('pointerup', this._boundPointerUp);
    }
    this.viewmodel?.dispose?.();
    this.renderer?.dispose?.();
    this.viewmodel = null;
    this.renderer = null;
  }
}
