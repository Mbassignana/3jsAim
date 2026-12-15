/**
 * EffectsManager - Combat VFX Engine:
 * Volumetric glowing bullet tracer streaks, textured wall impact decals,
 * golden star sparks on helmet headshots, dust/wood/metal impact puffs,
 * multi-layered billowing Smoke Grenade clouds (blocks AI vision & extinguishes fire!),
 * rich Molotov fire zones with glowing flame tongues, rising embers & ground scorch,
 * and dramatic HE/C4 blast fireballs with shockwave rings, scorch decals & flying debris.
 */

import * as THREE from 'three';

const UP_VEC = new THREE.Vector3(0, 1, 0);
const POINT_LIGHT_POOL_SIZE = 4;
const MAX_POOLED_MATERIALS_PER_KIND = 160;

export class EffectsManager {
  /**
   * @param {THREE.Scene} scene
   */
  constructor(scene) {
    this.scene = scene;
    this.tracers = [];
    this.particles = [];
    this.maxParticles = 140;
    this.decals = [];
    this.maxDecals = 110;
    this.smokes = []; // { group, puffs, wisps, pos, radius, age, duration }
    this.fires = []; // { group, flames, embers, emberBed, lightSlot, light, pos, radius, age, duration, ownerId, ownerTeam }
    this.explosions = [];

    // Reusable scratch math objects (zero per-shot allocations)
    this._tmpStart = new THREE.Vector3();
    this._tmpEnd = new THREE.Vector3();
    this._tmpDiff = new THREE.Vector3();
    this._tmpDir = new THREE.Vector3();
    this._tmpMid = new THREE.Vector3();
    this._tmpQuat = new THREE.Quaternion();
    this._tmpTarget = new THREE.Vector3();

    // Permanent pool of 4 reusable PointLights added ONCE to scene at intensity = 0.
    // Keeping the scene's PointLight count strictly constant eliminates Three.js
    // NUM_POINT_LIGHTS GLSL shader recompiles (500ms-2000ms freezes) on grenade blasts!
    this.pointLightPool = [];
    this._lightLeaseSeq = 0;
    for (let i = 0; i < POINT_LIGHT_POOL_SIZE; i++) {
      const light = new THREE.PointLight(0xff9933, 0, 12);
      light.position.set(0, -100, 0);
      light.visible = true;
      if (this.scene) {
        this.scene.add(light);
      }
      this.pointLightPool.push({
        light,
        inUse: false,
        owner: null,
        priority: 0,
        leasedAt: 0,
      });
    }

    // Procedural soft VFX textures (cached once per EffectsManager, safe in headless/jsdom)
    this.texCache = new Map();
    this.bulletHoleTex = this._makeBulletHoleTexture();
    this.scorchTex = this._makeScorchTexture();
    this.smokePuffTex = this._makeSmokePuffTexture();
    this.smokeCoreTex = this._makeSmokeCoreTexture();
    this.flameTongueTexA = this._makeFlameTongueTexture(1);
    this.flameTongueTexB = this._makeFlameTongueTexture(-1);
    this.sparkStarTex = this._makeSparkStarTexture();
    this.emberTex = this._makeEmberTexture();

    // Shared reusable geometries (never disposed per-instance!)
    this.decalGeo = new THREE.PlaneGeometry(0.14, 0.14);
    this.scorchGeo = new THREE.PlaneGeometry(1, 1);
    this.particleGeo = new THREE.BoxGeometry(0.055, 0.055, 0.055);
    this.splinterGeo = new THREE.BoxGeometry(0.032, 0.025, 0.13);
    this.debrisGeo = new THREE.DodecahedronGeometry(0.09, 0);
    this.tracerGeo = new THREE.CylinderGeometry(0.011, 0.0045, 1, 5, 1, true);
    this.tracerCoreGeo = new THREE.CylinderGeometry(0.0045, 0.002, 1, 4, 1, true);
    this.explosionRingGeo = new THREE.RingGeometry(0.74, 1.0, 28);

    // Shared immutable materials (never cloned or disposed per-instance!)
    this.decalMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: this.bulletHoleTex,
      transparent: true,
      opacity: 0.94,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.debrisDarkMat = new THREE.MeshStandardMaterial({
      color: 0x383430,
      roughness: 0.9,
      metalness: 0.08,
    });
    this.debrisStoneMat = new THREE.MeshStandardMaterial({
      color: 0x5c544a,
      roughness: 0.9,
      metalness: 0.05,
    });
    this._sharedImmutableMats = new Set([this.decalMat, this.debrisDarkMat, this.debrisStoneMat]);

    // Pre-allocated material prototypes + free-list pools for fading VFX (zero runtime shader churn!)
    this._matPrototypes = {
      tracerOuter: new THREE.MeshBasicMaterial({
        color: 0xffe49e,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      tracerCore: new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      scorch: new THREE.MeshBasicMaterial({
        color: 0xffffff,
        map: this.scorchTex,
        transparent: true,
        opacity: 0.82,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      emberBed: new THREE.MeshBasicMaterial({
        color: 0xff5a00,
        map: this.emberTex,
        transparent: true,
        opacity: 0.62,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      ring: new THREE.MeshBasicMaterial({
        color: 0xffe699,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      solidParticle: new THREE.MeshBasicMaterial({
        color: 0xcbb894,
        transparent: true,
        opacity: 0.95,
      }),
      sparkAdd: new THREE.SpriteMaterial({
        map: this.sparkStarTex,
        color: 0xffdd78,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      emberAdd: new THREE.SpriteMaterial({
        map: this.emberTex,
        color: 0xffd566,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      flameA: new THREE.SpriteMaterial({
        map: this.flameTongueTexA,
        color: 0xffaa44,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      flameB: new THREE.SpriteMaterial({
        map: this.flameTongueTexB,
        color: 0xff7733,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      smokePuff: new THREE.SpriteMaterial({
        map: this.smokePuffTex,
        color: 0xd8c9ae,
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
      }),
      smokeCore: new THREE.SpriteMaterial({
        map: this.smokeCoreTex,
        color: 0xe6ebf2,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      }),
    };

    this._matPools = new Map();
    for (const key of Object.keys(this._matPrototypes)) {
      this._matPools.set(key, []);
    }
    this._prewarmGroup = null;
  }

  // =========================================================================
  // Pooled PointLight Leasing & Material Pooling + GPU Prewarm
  // =========================================================================

  _acquirePointLight({ color, intensity, distance, x, y, z, priority = 1, owner = null }) {
    if (this.pointLightPool.length === 0) {
      return null;
    }

    let chosen = null;
    for (const slot of this.pointLightPool) {
      if (!slot.inUse) {
        chosen = slot;
        break;
      }
    }

    // If all 4 slots are busy, lease the lowest-priority (or oldest) slot cleanly
    if (!chosen) {
      for (const slot of this.pointLightPool) {
        if (
          !chosen ||
          slot.priority < chosen.priority ||
          (slot.priority === chosen.priority && slot.leasedAt < chosen.leasedAt)
        ) {
          chosen = slot;
        }
      }
      if (chosen && chosen.owner) {
        chosen.owner.lightSlot = null;
        chosen.owner.light = null;
      }
    }

    chosen.inUse = true;
    chosen.owner = owner;
    chosen.priority = priority;
    chosen.leasedAt = ++this._lightLeaseSeq;
    chosen.light.color.setHex(color);
    chosen.light.intensity = intensity;
    chosen.light.distance = distance;
    chosen.light.position.set(x, y, z);
    chosen.light.visible = true;
    return chosen;
  }

  _releasePointLight(slot, owner = null) {
    if (!slot) {
      return;
    }
    if (owner && slot.owner !== owner) {
      return;
    }
    slot.inUse = false;
    slot.owner = null;
    slot.priority = 0;
    slot.light.intensity = 0;
    slot.light.position.set(0, -100, 0);
  }

  _resetPointLightPool() {
    for (const slot of this.pointLightPool) {
      if (slot.owner) {
        slot.owner.lightSlot = null;
        slot.owner.light = null;
      }
      slot.inUse = false;
      slot.owner = null;
      slot.priority = 0;
      slot.light.intensity = 0;
      slot.light.position.set(0, -100, 0);
      slot.light.visible = true;
    }
  }

  _acquireMaterial(kind, color, opacity, rotation = 0) {
    const pool = this._matPools.get(kind);
    let mat;
    if (pool && pool.length > 0) {
      mat = pool.pop();
    } else {
      const proto = this._matPrototypes[kind];
      mat = proto.clone();
      mat.userData._fxPoolKey = kind;
    }
    mat.color.setHex(color);
    mat.opacity = opacity;
    if (mat.isSpriteMaterial) {
      mat.rotation = rotation;
    }
    return mat;
  }

  _releaseMaterial(mat) {
    if (!mat || this._sharedImmutableMats.has(mat)) {
      return;
    }
    const key = mat.userData?._fxPoolKey;
    const pool = key ? this._matPools.get(key) : null;
    if (pool && pool.length < MAX_POOLED_MATERIALS_PER_KIND) {
      pool.push(mat);
      return;
    }
    mat.dispose?.();
  }

  /**
   * Pre-upload all VFX procedural textures and pre-compile every effect shader variant
   * inside the active scene's exact lighting environment so first gunshots and grenades
   * incur 0ms main-thread shader compilation stalls!
   * @param {THREE.WebGLRenderer|null} renderer
   * @param {THREE.Camera|null} camera
   */
  prewarm(renderer, camera) {
    if (!renderer || !camera || !this.scene) {
      return;
    }

    if (typeof renderer.initTexture === 'function') {
      for (const tex of this.texCache.values()) {
        if (tex) {
          try {
            renderer.initTexture(tex);
          } catch {
            // Safe no-op in mock/headless WebGL environments
          }
        }
      }
    }

    if (!this._prewarmGroup) {
      const g = new THREE.Group();
      g.name = 'effects_prewarm_group';
      g.position.set(0, -50, 0);

      const addSample = (obj) => {
        obj.scale.setScalar(0.001);
        obj.frustumCulled = false;
        g.add(obj);
      };

      addSample(new THREE.Mesh(this.decalGeo, this.decalMat));
      addSample(new THREE.Mesh(this.scorchGeo, this._matPrototypes.scorch));
      addSample(new THREE.Mesh(this.scorchGeo, this._matPrototypes.emberBed));
      addSample(new THREE.Mesh(this.explosionRingGeo, this._matPrototypes.ring));
      addSample(new THREE.Mesh(this.tracerGeo, this._matPrototypes.tracerOuter));
      addSample(new THREE.Mesh(this.tracerCoreGeo, this._matPrototypes.tracerCore));
      addSample(new THREE.Mesh(this.particleGeo, this._matPrototypes.solidParticle));
      addSample(new THREE.Mesh(this.splinterGeo, this._matPrototypes.solidParticle));
      addSample(new THREE.Mesh(this.debrisGeo, this.debrisDarkMat));
      addSample(new THREE.Mesh(this.debrisGeo, this.debrisStoneMat));
      addSample(new THREE.Sprite(this._matPrototypes.sparkAdd));
      addSample(new THREE.Sprite(this._matPrototypes.emberAdd));
      addSample(new THREE.Sprite(this._matPrototypes.flameA));
      addSample(new THREE.Sprite(this._matPrototypes.flameB));
      addSample(new THREE.Sprite(this._matPrototypes.smokePuff));
      addSample(new THREE.Sprite(this._matPrototypes.smokeCore));

      this._prewarmGroup = g;
    }

    if (typeof renderer.compile === 'function') {
      this.scene.add(this._prewarmGroup);
      try {
        renderer.compile(this.scene, camera);
      } catch {
        // Safe no-op in mock/headless WebGL environments
      } finally {
        this.scene.remove(this._prewarmGroup);
      }
    }
  }

  // =========================================================================
  // Procedural Canvas VFX Textures
  // =========================================================================

  _makeTexture(key, w, h, drawFn) {
    if (this.texCache.has(key)) {
      return this.texCache.get(key);
    }
    if (typeof document === 'undefined') {
      return null;
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      drawFn(ctx, w, h);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.texCache.set(key, tex);
    return tex;
  }

  _makeBulletHoleTexture() {
    return this._makeTexture('fx_bullet_hole', 64, 64, (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      ctx.clearRect(0, 0, w, h);
      // Dusty outer impact halo
      const halo = ctx.createRadialGradient(cx, cy, 8, cx, cy, 30);
      halo.addColorStop(0, 'rgba(38, 35, 30, 0.85)');
      halo.addColorStop(0.55, 'rgba(95, 86, 72, 0.42)');
      halo.addColorStop(1, 'rgba(95, 86, 72, 0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, w, h);

      // Jagged radial fracture cracks
      ctx.strokeStyle = 'rgba(20, 18, 16, 0.72)';
      ctx.lineWidth = 1.6;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + (i % 2) * 0.25;
        const r2 = 16 + (i % 3) * 5;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * 6, cy + Math.sin(a) * 6);
        ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
        ctx.stroke();
      }

      // Dark crater core
      ctx.fillStyle = '#0e0e0e';
      ctx.beginPath();
      ctx.arc(cx, cy, 9.5, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  _makeScorchTexture() {
    return this._makeTexture('fx_scorch', 128, 128, (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      ctx.clearRect(0, 0, w, h);
      const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, 62);
      grad.addColorStop(0, 'rgba(12, 10, 8, 0.92)');
      grad.addColorStop(0.45, 'rgba(26, 20, 16, 0.72)');
      grad.addColorStop(0.75, 'rgba(42, 32, 24, 0.3)');
      grad.addColorStop(1, 'rgba(42, 32, 24, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Soot streaks radiating outward
      ctx.strokeStyle = 'rgba(14, 12, 10, 0.45)';
      ctx.lineWidth = 3;
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2 + (i % 3) * 0.14;
        const len = 34 + (i % 4) * 7;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * 12, cy + Math.sin(a) * 12);
        ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
        ctx.stroke();
      }
    });
  }

  _makeSmokePuffTexture() {
    return this._makeTexture('fx_smoke_puff', 128, 128, (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      ctx.clearRect(0, 0, w, h);
      // Multi-lobe painterly billowy cloud silhouette
      const lobes = [
        [0, 0, 48, 0.62],
        [-16, -8, 34, 0.48],
        [18, -10, 32, 0.46],
        [-10, 16, 30, 0.44],
        [14, 14, 32, 0.44],
      ];
      for (const [ox, oy, r, alpha] of lobes) {
        const g = ctx.createRadialGradient(cx + ox, cy + oy, 3, cx + ox, cy + oy, r);
        g.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
        g.addColorStop(0.55, `rgba(230, 234, 240, ${alpha * 0.55})`);
        g.addColorStop(1, 'rgba(210, 216, 224, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx + ox, cy + oy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }

  _makeSmokeCoreTexture() {
    // Soft painterly multi-lobe volumetric cloud puff with baked directional top-warm / bottom-cool shading
    return this._makeTexture('fx_smoke_core', 128, 128, (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      ctx.clearRect(0, 0, w, h);

      // Lower cool shadow lobes
      const shadowLobes = [
        [-14, 16, 36, 0.52],
        [16, 15, 34, 0.5],
        [0, 18, 38, 0.48],
      ];
      for (const [ox, oy, r, a] of shadowLobes) {
        const g = ctx.createRadialGradient(cx + ox, cy + oy, 4, cx + ox, cy + oy, r);
        g.addColorStop(0, `rgba(170, 180, 194, ${a})`);
        g.addColorStop(0.6, `rgba(154, 164, 180, ${a * 0.48})`);
        g.addColorStop(1, 'rgba(145, 156, 172, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx + ox, cy + oy, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Mid billowy body lobes
      const midLobes = [
        [0, 2, 46, 0.72],
        [-20, 0, 34, 0.58],
        [20, -2, 34, 0.58],
      ];
      for (const [ox, oy, r, a] of midLobes) {
        const g = ctx.createRadialGradient(cx + ox, cy + oy, 4, cx + ox, cy + oy, r);
        g.addColorStop(0, `rgba(232, 235, 240, ${a})`);
        g.addColorStop(0.58, `rgba(208, 214, 224, ${a * 0.55})`);
        g.addColorStop(1, 'rgba(190, 198, 210, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx + ox, cy + oy, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Upper warm sunlit crest highlights
      const topLobes = [
        [-10, -16, 32, 0.65],
        [12, -14, 30, 0.62],
        [0, -20, 28, 0.55],
      ];
      for (const [ox, oy, r, a] of topLobes) {
        const g = ctx.createRadialGradient(cx + ox, cy + oy, 2, cx + ox, cy + oy, r);
        g.addColorStop(0, `rgba(255, 252, 246, ${a})`);
        g.addColorStop(0.55, `rgba(236, 236, 234, ${a * 0.48})`);
        g.addColorStop(1, 'rgba(220, 224, 230, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx + ox, cy + oy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }

  _makeFlameTongueTexture(leanDir = 1) {
    // Organic curving lick-of-flame sprite with fiery crimson halo, amber body, and incandescent core
    return this._makeTexture(
      `fx_flame_tongue_${leanDir > 0 ? 'a' : 'b'}`,
      128,
      128,
      (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        const cx = w / 2;

        const drawScaledGlow = (x, y, rx, ry, rot, stops) => {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(rot);
          ctx.scale(rx / 50, ry / 50);
          const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 50);
          for (const [offset, col] of stops) {
            g.addColorStop(offset, col);
          }
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, 50, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        };

        // Broad deep crimson-orange fuel base aura
        drawScaledGlow(cx, h * 0.78, 46, 30, 0, [
          [0, 'rgba(255, 92, 10, 0.72)'],
          [0.5, 'rgba(225, 42, 0, 0.36)'],
          [1, 'rgba(180, 20, 0, 0)'],
        ]);

        // Main sinuous swaying orange-amber flame tongue
        drawScaledGlow(cx + leanDir * 4, h * 0.56, 30, 44, leanDir * 0.14, [
          [0, 'rgba(255, 190, 45, 0.88)'],
          [0.45, 'rgba(255, 102, 12, 0.62)'],
          [0.8, 'rgba(215, 36, 0, 0.2)'],
          [1, 'rgba(180, 15, 0, 0)'],
        ]);

        // Upper curling flame wisp tip
        drawScaledGlow(cx - leanDir * 7, h * 0.3, 18, 32, -leanDir * 0.24, [
          [0, 'rgba(255, 165, 30, 0.72)'],
          [0.55, 'rgba(255, 78, 8, 0.35)'],
          [1, 'rgba(200, 20, 0, 0)'],
        ]);

        // Secondary side lick for organic silhouette variation
        drawScaledGlow(cx + leanDir * 17, h * 0.64, 15, 25, leanDir * 0.32, [
          [0, 'rgba(255, 145, 20, 0.66)'],
          [0.6, 'rgba(240, 55, 0, 0.26)'],
          [1, 'rgba(180, 15, 0, 0)'],
        ]);

        // Incandescent yellow-white inner heart
        drawScaledGlow(cx + leanDir * 2, h * 0.72, 18, 26, leanDir * 0.08, [
          [0, 'rgba(255, 254, 224, 0.96)'],
          [0.42, 'rgba(255, 225, 105, 0.75)'],
          [0.82, 'rgba(255, 130, 20, 0.22)'],
          [1, 'rgba(255, 80, 0, 0)'],
        ]);
      }
    );
  }

  _makeSparkStarTexture() {
    return this._makeTexture('fx_spark_star', 128, 128, (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      ctx.clearRect(0, 0, w, h);
      // Bright golden halo
      const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 56);
      glow.addColorStop(0, 'rgba(255, 255, 240, 1)');
      glow.addColorStop(0.22, 'rgba(255, 225, 95, 0.88)');
      glow.addColorStop(0.55, 'rgba(255, 165, 25, 0.28)');
      glow.addColorStop(1, 'rgba(255, 130, 0, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);

      // Crisp 4-point star flare spikes
      ctx.fillStyle = '#fffce6';
      for (let i = 0; i < 4; i++) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate((i * Math.PI) / 2);
        ctx.beginPath();
        ctx.moveTo(0, -56);
        ctx.lineTo(6, -6);
        ctx.lineTo(0, 0);
        ctx.lineTo(-6, -6);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    });
  }

  _makeEmberTexture() {
    return this._makeTexture('fx_ember', 64, 64, (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      ctx.clearRect(0, 0, w, h);
      const grad = ctx.createRadialGradient(cx, cy, 1, cx, cy, 28);
      grad.addColorStop(0, 'rgba(255, 252, 220, 1)');
      grad.addColorStop(0.32, 'rgba(255, 195, 65, 0.92)');
      grad.addColorStop(0.7, 'rgba(255, 90, 15, 0.35)');
      grad.addColorStop(1, 'rgba(255, 50, 0, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    });
  }

  // =========================================================================
  // Bullet Tracers, Bullet Holes & Impact Particles
  // =========================================================================

  /**
   * Crisp glowing 3D volumetric bullet tracer streak
   */
  spawnTracer(startPos, endPos, color = 0xffe49e) {
    this._tmpStart.set(startPos.x, startPos.y, startPos.z);
    this._tmpEnd.set(endPos.x, endPos.y, endPos.z);
    this._tmpDiff.subVectors(this._tmpEnd, this._tmpStart);
    const len = this._tmpDiff.length();
    if (len < 0.08) {
      return;
    }

    this._tmpDir.copy(this._tmpDiff).divideScalar(len);
    this._tmpMid.copy(this._tmpStart).addScaledVector(this._tmpDiff, 0.5);
    this._tmpQuat.setFromUnitVectors(UP_VEC, this._tmpDir);

    const group = new THREE.Group();
    group.position.copy(this._tmpMid);
    group.quaternion.copy(this._tmpQuat);

    const outerMat = this._acquireMaterial('tracerOuter', color, 0.78);
    const outerMesh = new THREE.Mesh(this.tracerGeo, outerMat);
    outerMesh.scale.set(1, len, 1);

    const coreMat = this._acquireMaterial('tracerCore', 0xffffff, 0.92);
    const coreMesh = new THREE.Mesh(this.tracerCoreGeo, coreMat);
    coreMesh.scale.set(1, len, 1);

    group.add(outerMesh, coreMesh);
    this.scene.add(group);
    this.tracers.push({
      group,
      outerMat,
      coreMat,
      life: 0.085,
      maxLife: 0.085,
    });
  }

  _pushParticle(record) {
    this.scene.add(record.mesh);
    this.particles.push(record);
    if (this.particles.length > this.maxParticles) {
      const oldest = this.particles.shift();
      this.scene.remove(oldest.mesh);
      this._releaseMaterial(oldest.mesh.material);
    }
  }

  _pushDecal(mesh) {
    this.scene.add(mesh);
    this.decals.push(mesh);
    if (this.decals.length > this.maxDecals) {
      const oldest = this.decals.shift();
      this.scene.remove(oldest);
      this._releaseMaterial(oldest.material);
    }
  }

  spawnBulletHole(point, normal) {
    const mesh = new THREE.Mesh(this.decalGeo, this.decalMat);
    mesh.position.copy(point).addScaledVector(normal, 0.014);
    this._tmpTarget.copy(point).add(normal);
    mesh.lookAt(this._tmpTarget);
    mesh.rotateZ(Math.random() * Math.PI * 2);
    this._pushDecal(mesh);
  }

  _spawnGroundScorch(pos, size = 3.2, opacity = 0.72) {
    const mat = this._acquireMaterial('scorch', 0xffffff, opacity);
    const scorch = new THREE.Mesh(this.scorchGeo, mat);
    scorch.rotation.x = -Math.PI / 2;
    scorch.rotation.z = Math.random() * Math.PI * 2;
    scorch.scale.set(size, size, 1);
    scorch.position.set(pos.x, pos.y + 0.03, pos.z);
    this._pushDecal(scorch);
  }

  clearDecals() {
    for (const d of this.decals) {
      this.scene.remove(d);
      this._releaseMaterial(d.material);
    }
    this.decals = [];
  }

  /**
   * Spawn crisp material-specific impact VFX:
   * - 'headshot': bright golden star sparks + metallic helmet dink flash!
   * - 'blood': crimson mist puff + directional droplets
   * - 'wood': tumbling wood splinters + warm sawdust puff
   * - 'metal': hot white-orange ricochet sparks + star glint
   * - 'dust' / 'spark': warm sandstone/concrete dust puff + hot grit sparks
   */
  spawnImpactParticles(point, normal, kind = 'spark') {
    const nx = normal?.x || 0;
    const ny = normal?.y ?? 0.5;
    const nz = normal?.z || 0;

    if (kind === 'headshot') {
      // Bright central golden star flash halo on helmet dink
      const flashMat = this._acquireMaterial('sparkAdd', 0xffe46b, 1);
      const flash = new THREE.Sprite(flashMat);
      flash.position.copy(point);
      flash.scale.setScalar(0.55);
      this._pushParticle({
        mesh: flash,
        vx: nx * 0.4,
        vy: 0.4,
        vz: nz * 0.4,
        gravity: 0,
        growRate: 2.2,
        baseOpacity: 1,
        life: 0.16,
        maxLife: 0.16,
      });

      // Radiant golden 4-point star sparks flying outward
      for (let i = 0; i < 10; i++) {
        const starMat = this._acquireMaterial('sparkAdd', i % 3 === 0 ? 0xffffff : 0xffd540, 1);
        const sprite = new THREE.Sprite(starMat);
        sprite.position.copy(point);
        const s = 0.14 + Math.random() * 0.14;
        sprite.scale.setScalar(s);
        const speed = 3.8 + Math.random() * 4.5;
        this._pushParticle({
          mesh: sprite,
          vx: nx * speed * 0.7 + (Math.random() - 0.5) * 6.2,
          vy: Math.max(0.8, ny * speed * 0.6 + Math.random() * 3.8),
          vz: nz * speed * 0.7 + (Math.random() - 0.5) * 6.2,
          gravity: 11.5,
          growRate: -0.45,
          baseOpacity: 1,
          life: 0.28 + Math.random() * 0.24,
          maxLife: 0.52,
        });
      }
      return;
    }

    if (kind === 'blood') {
      // Fine crimson impact mist puff
      for (let i = 0; i < 2; i++) {
        const puffMat = this._acquireMaterial('smokePuff', 0x9e1612, 0.65);
        const puff = new THREE.Sprite(puffMat);
        puff.position.copy(point);
        puff.scale.setScalar(0.22 + Math.random() * 0.12);
        this._pushParticle({
          mesh: puff,
          vx: nx * 1.1 + (Math.random() - 0.5) * 0.8,
          vy: 0.35 + Math.random() * 0.5,
          vz: nz * 1.1 + (Math.random() - 0.5) * 0.8,
          gravity: 1.5,
          growRate: 1.6,
          baseOpacity: 0.65,
          life: 0.28 + Math.random() * 0.14,
          maxLife: 0.42,
        });
      }

      // Directional crimson droplets
      for (let i = 0; i < 6; i++) {
        const mat = this._acquireMaterial('solidParticle', i % 2 === 0 ? 0xb81d13 : 0x7d0f0a, 0.95);
        const mesh = new THREE.Mesh(this.particleGeo, mat);
        mesh.position.copy(point);
        mesh.scale.setScalar(0.65 + Math.random() * 0.5);
        const speed = 2.6 + Math.random() * 2.8;
        this._pushParticle({
          mesh,
          vx: nx * speed + (Math.random() - 0.5) * 3.2,
          vy: Math.max(0.4, ny * speed + Math.random() * 1.9),
          vz: nz * speed + (Math.random() - 0.5) * 3.2,
          gravity: 14,
          spin: true,
          baseOpacity: 0.95,
          life: 0.24 + Math.random() * 0.2,
          maxLife: 0.44,
        });
      }
      return;
    }

    if (kind === 'wood') {
      // Warm sawdust puff
      for (let i = 0; i < 2; i++) {
        const puffMat = this._acquireMaterial('smokePuff', 0xc29a66, 0.52);
        const puff = new THREE.Sprite(puffMat);
        puff.position.copy(point);
        puff.scale.setScalar(0.24 + Math.random() * 0.12);
        this._pushParticle({
          mesh: puff,
          vx: nx * 1.2 + (Math.random() - 0.5) * 0.8,
          vy: 0.5 + Math.random() * 0.6,
          vz: nz * 1.2 + (Math.random() - 0.5) * 0.8,
          gravity: 0.8,
          growRate: 1.8,
          baseOpacity: 0.52,
          life: 0.35 + Math.random() * 0.15,
          maxLife: 0.5,
        });
      }
      // Tumbling wood splinters
      for (let i = 0; i < 6; i++) {
        const mat = this._acquireMaterial('solidParticle', i % 2 === 0 ? 0xa3733e : 0x7a5024, 1);
        const mesh = new THREE.Mesh(this.splinterGeo, mat);
        mesh.position.copy(point);
        mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
        const speed = 2.4 + Math.random() * 2.6;
        this._pushParticle({
          mesh,
          vx: nx * speed + (Math.random() - 0.5) * 3.4,
          vy: Math.max(0.6, ny * speed + Math.random() * 2.2),
          vz: nz * speed + (Math.random() - 0.5) * 3.4,
          gravity: 13.5,
          spin: true,
          baseOpacity: 1,
          life: 0.32 + Math.random() * 0.24,
          maxLife: 0.56,
        });
      }
      return;
    }

    if (kind === 'sand') {
      // Sunlit desert sand burst + fine grit cloud
      for (let i = 0; i < 3; i++) {
        const puffMat = this._acquireMaterial('smokePuff', 0xe0c088, 0.58);
        const puff = new THREE.Sprite(puffMat);
        puff.position.copy(point).addScaledVector(normal || UP_VEC, 0.05);
        puff.scale.setScalar(0.28 + Math.random() * 0.16);
        this._pushParticle({
          mesh: puff,
          vx: nx * 1.15 + (Math.random() - 0.5) * 1.1,
          vy: 0.55 + Math.random() * 0.65,
          vz: nz * 1.15 + (Math.random() - 0.5) * 1.1,
          gravity: 1.4,
          growRate: 2.0,
          baseOpacity: 0.58,
          life: 0.34 + Math.random() * 0.18,
          maxLife: 0.52,
        });
      }
      for (let i = 0; i < 5; i++) {
        const mat = this._acquireMaterial('solidParticle', i % 2 === 0 ? 0xd9b372 : 0xb58e52, 0.92);
        const mesh = new THREE.Mesh(this.particleGeo, mat);
        mesh.position.copy(point);
        mesh.scale.setScalar(0.5 + Math.random() * 0.45);
        const speed = 2.0 + Math.random() * 2.2;
        this._pushParticle({
          mesh,
          vx: nx * speed + (Math.random() - 0.5) * 2.8,
          vy: Math.max(0.7, ny * speed + Math.random() * 2.0),
          vz: nz * speed + (Math.random() - 0.5) * 2.8,
          gravity: 13.5,
          spin: true,
          baseOpacity: 0.92,
          life: 0.25 + Math.random() * 0.2,
          maxLife: 0.45,
        });
      }
      return;
    }

    // Wall / stone / dust / metal impact: realistic dust puff + hot sparks!
    const isMetal = kind === 'metal';
    const puffCount = isMetal ? 1 : 2;
    for (let i = 0; i < puffCount; i++) {
      const puffOpacity = isMetal ? 0.35 : 0.56;
      const puffMat = this._acquireMaterial(
        'smokePuff',
        isMetal ? 0xcfd6de : 0xd8c9ae,
        puffOpacity
      );
      const puff = new THREE.Sprite(puffMat);
      puff.position.copy(point).addScaledVector(normal || UP_VEC, 0.06);
      puff.scale.setScalar(0.26 + Math.random() * 0.14);
      this._pushParticle({
        mesh: puff,
        vx: nx * 1.1 + (Math.random() - 0.5) * 0.7,
        vy: 0.45 + Math.random() * 0.55,
        vz: nz * 1.1 + (Math.random() - 0.5) * 0.7,
        gravity: 0.4,
        growRate: 2.1,
        baseOpacity: puffOpacity,
        life: 0.38 + Math.random() * 0.2,
        maxLife: 0.58,
      });
    }

    // Crisp hot sparks & grit
    const sparkCount = isMetal ? 8 : 5;
    for (let i = 0; i < sparkCount; i++) {
      const isHotSpark = isMetal || i < 3;
      if (isHotSpark) {
        const sparkMat = this._acquireMaterial('sparkAdd', i % 2 === 0 ? 0xffdd78 : 0xff9a36, 0.95);
        const sprite = new THREE.Sprite(sparkMat);
        sprite.position.copy(point);
        sprite.scale.setScalar(isMetal ? 0.14 : 0.1);
        const speed = (isMetal ? 4.4 : 3.2) * (0.6 + Math.random() * 0.8);
        this._pushParticle({
          mesh: sprite,
          vx: nx * speed + (Math.random() - 0.5) * 4.2,
          vy: Math.max(0.5, ny * speed + Math.random() * 2.4),
          vz: nz * speed + (Math.random() - 0.5) * 4.2,
          gravity: 13,
          growRate: -0.35,
          baseOpacity: 0.95,
          life: 0.18 + Math.random() * 0.18,
          maxLife: 0.36,
        });
      } else {
        const gritMat = this._acquireMaterial('solidParticle', 0xcbb894, 0.9);
        const grit = new THREE.Mesh(this.particleGeo, gritMat);
        grit.position.copy(point);
        grit.scale.setScalar(0.75);
        const speed = 2.6 * (0.5 + Math.random());
        this._pushParticle({
          mesh: grit,
          vx: nx * speed + (Math.random() - 0.5) * 3.0,
          vy: Math.max(0.5, ny * speed + Math.random() * 2.0),
          vz: nz * speed + (Math.random() - 0.5) * 3.0,
          gravity: 14.5,
          spin: true,
          baseOpacity: 0.9,
          life: 0.25 + Math.random() * 0.22,
          maxLife: 0.47,
        });
      }
    }
  }

  _spawnSteamBurst(pos) {
    for (let i = 0; i < 6; i++) {
      const mat = this._acquireMaterial('smokePuff', 0xeaf0f7, 0.65);
      const sp = new THREE.Sprite(mat);
      const a = (i / 6) * Math.PI * 2;
      sp.position.set(pos.x + Math.cos(a) * 1.1, pos.y + 0.4, pos.z + Math.sin(a) * 1.1);
      sp.scale.setScalar(1.2 + Math.random() * 0.6);
      this._pushParticle({
        mesh: sp,
        vx: Math.cos(a) * 0.8,
        vy: 1.8 + Math.random() * 1.2,
        vz: Math.sin(a) * 0.8,
        gravity: -0.4,
        growRate: 1.4,
        baseOpacity: 0.65,
        life: 0.9 + Math.random() * 0.45,
        maxLife: 1.35,
      });
    }
  }

  // =========================================================================
  // Multi-Layered Volumetric Smoke Clouds
  // =========================================================================

  /**
   * Deploy a billowing 18-second tactical smoke grenade cloud.
   * Immediately extinguishes any overlapping Molotov fires!
   */
  spawnSmokeCloud(pos, duration = 18.0) {
    // Extinguish nearby fires with a rising hiss of white steam
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i];
      const dx = f.pos.x - pos.x;
      const dz = f.pos.z - pos.z;
      if (dx * dx + dz * dz < (f.radius + 4.2) ** 2) {
        this._spawnSteamBurst(f.pos);
        this._removeFireAtIndex(i);
      }
    }

    const group = new THREE.Group();
    group.position.set(pos.x, pos.y + 1.5, pos.z);

    const puffs = [];
    const wisps = [];

    // Varied warm/cool atmospheric smoke tints (layered soft translucent billboard Sprites)
    const puffPalette = [0xe6ebf2, 0xd4dce6, 0xe0dad0, 0xc6d0dc, 0xedf1f6];

    // Dense inner volumetric cloud layer (16 overlapping soft painterly billboard puffs)
    for (let i = 0; i < 16; i++) {
      const isCenter = i < 5;
      const angle = (i / (isCenter ? 5 : 11)) * Math.PI * 2 + (isCenter ? 0 : 0.35);
      const r = isCenter ? 0.35 + Math.random() * 0.75 : 1.35 + Math.random() * 1.15;
      const baseY = isCenter ? (Math.random() - 0.2) * 1.3 : (Math.random() - 0.38) * 1.65;
      const baseOpacity = isCenter ? 0.76 + Math.random() * 0.1 : 0.6 + Math.random() * 0.14;
      const mat = this._acquireMaterial(
        'smokeCore',
        puffPalette[i % puffPalette.length],
        baseOpacity,
        Math.random() * Math.PI * 2
      );
      const p = new THREE.Sprite(mat);
      const baseX = Math.cos(angle) * r;
      const baseZ = Math.sin(angle) * r;
      p.position.set(baseX, baseY, baseZ);
      const baseScale = (isCenter ? 4.0 : 3.4) + Math.random() * 1.1;
      p.scale.setScalar(baseScale);
      p.userData = {
        baseX,
        baseY,
        baseZ,
        baseScale,
        baseOpacity,
        phase: Math.random() * Math.PI * 2,
        delay: isCenter ? 0 : 0.06 + (i % 5) * 0.05,
        rotSpeed: (Math.random() - 0.5) * 0.26,
        driftSpeed: 0.55 + Math.random() * 0.45,
      };
      group.add(p);
      puffs.push(p);
    }

    // Outer feathery drifting cloud wisps (10 soft perimeter billboard puffs)
    for (let i = 0; i < 10; i++) {
      const angle = (i / 10) * Math.PI * 2 + Math.random() * 0.25;
      const r = 2.0 + Math.random() * 1.25;
      const baseY = (Math.random() - 0.32) * 1.85;
      const baseOpacity = 0.3 + Math.random() * 0.14;
      const mat = this._acquireMaterial(
        'smokePuff',
        puffPalette[(i + 2) % puffPalette.length],
        baseOpacity,
        Math.random() * Math.PI * 2
      );
      const wisp = new THREE.Sprite(mat);
      const baseX = Math.cos(angle) * r;
      const baseZ = Math.sin(angle) * r;
      wisp.position.set(baseX, baseY, baseZ);
      const baseScale = 3.8 + Math.random() * 1.4;
      wisp.scale.setScalar(baseScale);
      wisp.userData = {
        baseX,
        baseY,
        baseZ,
        baseScale,
        baseOpacity,
        phase: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 0.32,
      };
      group.add(wisp);
      wisps.push(wisp);
    }

    this.scene.add(group);
    this.smokes.push({
      group,
      puffs,
      wisps,
      pos: { x: pos.x, y: pos.y + 1.5, z: pos.z },
      radius: 3.9,
      age: 0,
      duration,
    });
  }

  _removeSmokeAtIndex(idx) {
    const s = this.smokes[idx];
    this.scene.remove(s.group);
    for (const p of s.puffs) {
      this._releaseMaterial(p.material);
    }
    for (const w of s.wisps) {
      this._releaseMaterial(w.material);
    }
    this.smokes.splice(idx, 1);
  }

  // =========================================================================
  // Rich Molotov / Incendiary Fire Zones
  // =========================================================================

  /**
   * Deploy a 7-second burning Molotov / Incendiary fire patch with glowing
   * multi-layered flame tongues, rising ember sparks, and ground scorch decal.
   */
  spawnFireZone(pos, duration = 7.0, ownerId = null, ownerTeam = null) {
    // If inside an active smoke cloud, fizzle immediately!
    for (const s of this.smokes) {
      const dx = s.pos.x - pos.x;
      const dz = s.pos.z - pos.z;
      if (dx * dx + dz * dz < (s.radius + 1.5) ** 2) {
        this._spawnSteamBurst(pos);
        return;
      }
    }

    const group = new THREE.Group();
    group.position.set(pos.x, pos.y + 0.04, pos.z);

    // Dark charred ground scorch decal
    const scorchMat = this._acquireMaterial('scorch', 0xffffff, 0.85);
    const scorch = new THREE.Mesh(this.scorchGeo, scorchMat);
    scorch.rotation.x = -Math.PI / 2;
    scorch.scale.set(6.8, 6.8, 1);
    group.add(scorch);

    // Glowing molten fuel ember bed
    const emberBedMat = this._acquireMaterial('emberBed', 0xff5a00, 0.62);
    const emberBed = new THREE.Mesh(this.scorchGeo, emberBedMat);
    emberBed.rotation.x = -Math.PI / 2;
    emberBed.position.y = 0.02;
    emberBed.scale.set(5.8, 5.8, 1);
    group.add(emberBed);

    // 20 organic layered billboard flame tongues
    const flames = [];
    const flameColors = [0xff7733, 0xffaa44, 0xffe08a];
    for (let i = 0; i < 20; i++) {
      const layer = i % 3;
      const a = (i / 20) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const dist = layer === 2 ? Math.random() * 1.55 : 0.35 + Math.random() * 2.45;
      const baseOpacity = layer === 2 ? 0.92 : layer === 1 ? 0.82 : 0.72;
      const fm = this._acquireMaterial(
        i % 2 === 0 ? 'flameA' : 'flameB',
        flameColors[layer],
        baseOpacity
      );
      const f = new THREE.Sprite(fm);
      // Anchor near base so flames stretch naturally upward from the scorched floor
      f.center.set(0.5, 0.14);
      const baseW = (layer === 0 ? 1.65 : layer === 1 ? 1.35 : 1.05) + Math.random() * 0.45;
      const baseH = (layer === 0 ? 1.45 : layer === 1 ? 1.72 : 1.32) + Math.random() * 0.55;
      f.position.set(Math.cos(a) * dist, 0.04, Math.sin(a) * dist);
      f.scale.set(baseW, baseH, 1);
      f.userData = {
        phase: Math.random() * Math.PI * 2,
        speed: 9.5 + Math.random() * 7.5,
        baseW,
        baseH,
        baseOpacity,
        swayAmp: 0.08 + Math.random() * 0.1,
      };
      group.add(f);
      flames.push(f);
    }

    // 16 rising floating glowing ember sparks that continuously ascend & recycle!
    const embers = [];
    for (let i = 0; i < 16; i++) {
      const emMat = this._acquireMaterial('emberAdd', i % 2 === 0 ? 0xffd566 : 0xff7722, 0.94);
      const ember = new THREE.Sprite(emMat);
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 2.85;
      const startY = Math.random() * 2.7;
      ember.position.set(Math.cos(a) * r, startY, Math.sin(a) * r);
      const size = 0.15 + Math.random() * 0.14;
      ember.scale.setScalar(size);
      ember.userData = {
        angle: a,
        radius: r,
        riseSpeed: 1.35 + Math.random() * 1.45,
        maxH: 2.4 + Math.random() * 1.9,
        swirlPhase: Math.random() * Math.PI * 2,
      };
      group.add(ember);
      embers.push(ember);
    }

    // 4 subtle rising dark heat-smoke plumes hovering above the burning fuel
    const heatSmokes = [];
    for (let i = 0; i < 4; i++) {
      const smMat = this._acquireMaterial('smokePuff', 0x4b443e, 0.24, Math.random() * Math.PI * 2);
      const hs = new THREE.Sprite(smMat);
      const a = (i / 4) * Math.PI * 2;
      const r = 0.6 + Math.random() * 1.2;
      hs.position.set(Math.cos(a) * r, 0.8 + i * 0.45, Math.sin(a) * r);
      hs.scale.setScalar(1.9 + Math.random() * 0.8);
      hs.userData = {
        angle: a,
        radius: r,
        riseSpeed: 0.85 + Math.random() * 0.4,
        maxH: 3.6,
      };
      group.add(hs);
      heatSmokes.push(hs);
    }

    this.scene.add(group);
    const fireRecord = {
      group,
      scorchMat,
      emberBedMat,
      flames,
      embers,
      heatSmokes,
      lightSlot: null,
      light: null,
      pos: { x: pos.x, y: pos.y, z: pos.z },
      radius: 3.3,
      age: 0,
      duration,
      ownerId,
      ownerTeam,
    };
    const slot = this._acquirePointLight({
      color: 0xff6600,
      intensity: 2.8,
      distance: 12,
      x: pos.x,
      y: pos.y + 1.35,
      z: pos.z,
      priority: 1,
      owner: fireRecord,
    });
    fireRecord.lightSlot = slot;
    fireRecord.light = slot?.light || null;
    this.fires.push(fireRecord);
  }

  _removeFireAtIndex(idx) {
    const f = this.fires[idx];
    this.scene.remove(f.group);
    this._releasePointLight(f.lightSlot, f);
    f.lightSlot = null;
    f.light = null;
    this._releaseMaterial(f.scorchMat);
    this._releaseMaterial(f.emberBedMat);
    for (const fl of f.flames) {
      this._releaseMaterial(fl.material);
    }
    for (const em of f.embers) {
      this._releaseMaterial(em.material);
    }
    if (f.heatSmokes) {
      for (const hs of f.heatSmokes) {
        this._releaseMaterial(hs.material);
      }
    }
    this.fires.splice(idx, 1);
  }

  // =========================================================================
  // Dramatic HE, Flashbang & C4 Blast Explosions
  // =========================================================================

  spawnExplosion(pos, radius = 6.0, options = {}) {
    const isFlash = Boolean(options?.isFlash) || radius <= 2.6;
    const group = new THREE.Group();
    group.position.set(pos.x, pos.y + 0.55, pos.z);

    // 1. Blinding incandescent blast core sprite
    const coreMat = this._acquireMaterial('emberAdd', isFlash ? 0xf5fbff : 0xfff8d8, 0.98);
    const core = new THREE.Sprite(coreMat);

    // 2. Fiery painterly billowing orange-red fireball sprites (or compact white glare for flashbang)
    const fireballSprites = [];
    const fbCount = isFlash ? 2 : 4;
    for (let i = 0; i < fbCount; i++) {
      const fbMat = isFlash
        ? this._acquireMaterial('sparkAdd', 0xdff2ff, 0.92, (Math.random() - 0.5) * 1.1)
        : this._acquireMaterial(
            i % 2 === 0 ? 'flameA' : 'flameB',
            i === 0 ? 0xffbb55 : 0xff6a1a,
            0.9,
            (Math.random() - 0.5) * 1.1
          );
      const fb = new THREE.Sprite(fbMat);
      const a = (i / fbCount) * Math.PI * 2;
      const off = i === 0 ? 0 : radius * 0.14;
      fb.position.set(Math.cos(a) * off, 0.2 + Math.random() * 0.35, Math.sin(a) * off);
      fb.userData = { rotVel: (Math.random() - 0.5) * 1.5 };
      group.add(fb);
      fireballSprites.push(fb);
    }

    // 3. Dark billowing rising blast smoke plume sprites (HE / C4 only)
    const smokeSprites = [];
    if (!isFlash) {
      for (let i = 0; i < 4; i++) {
        const bsMat = this._acquireMaterial(
          'smokeCore',
          i % 2 === 0 ? 0x45403b : 0x5c554e,
          0.72,
          Math.random() * Math.PI * 2
        );
        const bs = new THREE.Sprite(bsMat);
        const a = (i / 4) * Math.PI * 2;
        bs.position.set(Math.cos(a) * radius * 0.16, 0.35 + i * 0.15, Math.sin(a) * radius * 0.16);
        bs.userData = { rotVel: (Math.random() - 0.5) * 0.6, yOff: 0.35 + i * 0.18 };
        group.add(bs);
        smokeSprites.push(bs);
      }
    }

    // 4. Dual expanding shockwave rings
    const ringMat = this._acquireMaterial('ring', isFlash ? 0xe6f4ff : 0xffe699, 0.9);
    const ring = new THREE.Mesh(this.explosionRingGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;

    const ring2Mat = this._acquireMaterial('ring', isFlash ? 0xbbe2ff : 0xff9b38, 0.72);
    const ring2 = new THREE.Mesh(this.explosionRingGeo, ring2Mat);
    ring2.rotation.set(-Math.PI / 2 + 0.32, 0, 0.25);

    group.add(core, ring, ring2);
    this.scene.add(group);

    // 5. Persistent charred blast scorch decal on ground (HE & C4 only)
    if (!isFlash) {
      this._spawnGroundScorch(pos, Math.min(12, radius * 1.05), 0.82);
    }

    // 6. Flying debris chunks (shared pre-compiled PBR materials!) + hot blast sparks
    const debrisCount = isFlash ? 6 : radius > 10 ? 16 : 10;
    for (let i = 0; i < debrisCount; i++) {
      const isSpark = isFlash || i % 2 === 0;
      if (isSpark) {
        const sparkColor = isFlash ? 0xf2faff : i % 4 === 0 ? 0xfff0a0 : 0xff7b1c;
        const sparkMat = this._acquireMaterial('sparkAdd', sparkColor, 1);
        const sp = new THREE.Sprite(sparkMat);
        sp.position.set(pos.x, pos.y + 0.5, pos.z);
        sp.scale.setScalar((isFlash ? 0.22 : 0.32) + Math.random() * 0.22);
        const a = Math.random() * Math.PI * 2;
        const spd = radius * 1.15 * (0.5 + Math.random() * 0.85);
        this._pushParticle({
          mesh: sp,
          vx: Math.cos(a) * spd,
          vy: (isFlash ? 1.8 : 3.5) + Math.random() * (radius * 0.85),
          vz: Math.sin(a) * spd,
          gravity: isFlash ? 6 : 12,
          growRate: -0.35,
          baseOpacity: 1,
          life: (isFlash ? 0.25 : 0.55) + Math.random() * 0.35,
          maxLife: isFlash ? 0.6 : 0.9,
        });
      } else {
        const chunkMat = i % 3 === 0 ? this.debrisDarkMat : this.debrisStoneMat;
        const chunk = new THREE.Mesh(this.debrisGeo, chunkMat);
        chunk.position.set(pos.x, pos.y + 0.5, pos.z);
        chunk.scale.setScalar(0.6 + Math.random() * 1.0);
        const a = Math.random() * Math.PI * 2;
        const spd = radius * 0.85 * (0.45 + Math.random() * 0.75);
        this._pushParticle({
          mesh: chunk,
          vx: Math.cos(a) * spd,
          vy: 4.0 + Math.random() * (radius * 0.85),
          vz: Math.sin(a) * spd,
          gravity: 16,
          spin: true,
          bounceY: pos.y + 0.08,
          baseOpacity: 1,
          life: 0.85 + Math.random() * 0.5,
          maxLife: 1.35,
        });
      }
    }

    const peakIntensity = isFlash ? 8.5 : 7.5;
    const explosionRecord = {
      group,
      core,
      fireballSprites,
      smokeSprites,
      ring,
      ring2,
      lightSlot: null,
      light: null,
      peakIntensity,
      maxRadius: radius,
      age: 0,
      duration: isFlash ? 0.55 : 1.3,
    };
    const slot = this._acquirePointLight({
      color: isFlash ? 0xeef6ff : 0xff9933,
      intensity: peakIntensity,
      distance: radius * (isFlash ? 4.5 : 3.5),
      x: pos.x,
      y: pos.y + 0.55,
      z: pos.z,
      priority: 2,
      owner: explosionRecord,
    });
    explosionRecord.lightSlot = slot;
    explosionRecord.light = slot?.light || null;
    this.explosions.push(explosionRecord);
  }

  _removeExplosionAtIndex(idx) {
    const e = this.explosions[idx];
    this.scene.remove(e.group);
    this._releasePointLight(e.lightSlot, e);
    e.lightSlot = null;
    e.light = null;
    this._releaseMaterial(e.core.material);
    for (const fb of e.fireballSprites) {
      this._releaseMaterial(fb.material);
    }
    for (const bs of e.smokeSprites) {
      this._releaseMaterial(bs.material);
    }
    this._releaseMaterial(e.ring.material);
    this._releaseMaterial(e.ring2.material);
    this.explosions.splice(idx, 1);
  }

  // =========================================================================
  // Smoke Occlusion Query (Used by BotAI & tested in MapsAndCollision.test.js)
  // =========================================================================

  /**
   * Check whether a 3D line segment between p1 and p2 passes through any active smoke cloud.
   * Used by bots so smoke grenades authentically block AI line of sight.
   */
  isLineBlockedBySmoke(p1, p2) {
    if (this.smokes.length === 0) {
      return false;
    }
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dz = p2.z - p1.z;
    const lenSq = dx * dx + dy * dy + dz * dz;
    if (lenSq < 0.0001) {
      return false;
    }

    for (const s of this.smokes) {
      if (s.age > s.duration - 1.5) {
        continue;
      }
      const t = Math.max(
        0,
        Math.min(1, ((s.pos.x - p1.x) * dx + (s.pos.y - p1.y) * dy + (s.pos.z - p1.z) * dz) / lenSq)
      );
      const cx = p1.x + t * dx;
      const cy = p1.y + t * dy;
      const cz = p1.z + t * dz;
      const distSq = (cx - s.pos.x) ** 2 + (cy - s.pos.y) ** 2 + (cz - s.pos.z) ** 2;
      if (distSq <= s.radius * s.radius) {
        return true;
      }
    }
    return false;
  }

  clearRoundEffects() {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      this.scene.remove(t.group);
      this._releaseMaterial(t.outerMat);
      this._releaseMaterial(t.coreMat);
    }
    this.tracers = [];

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      this.scene.remove(p.mesh);
      this._releaseMaterial(p.mesh.material);
    }
    this.particles = [];

    for (let i = this.smokes.length - 1; i >= 0; i--) {
      this._removeSmokeAtIndex(i);
    }
    for (let i = this.fires.length - 1; i >= 0; i--) {
      this._removeFireAtIndex(i);
    }
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      this._removeExplosionAtIndex(i);
    }
    this.clearDecals();
    // Reset all pooled light intensities to 0 without EVER removing them from scene!
    this._resetPointLightPool();
  }

  // =========================================================================
  // Per-Frame Simulation Update
  // =========================================================================

  update(dt) {
    // 1. Glowing 3D bullet tracers
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      const ratio = Math.max(0, t.life / t.maxLife);
      t.outerMat.opacity = ratio * 0.78;
      t.coreMat.opacity = ratio * 0.95;
      if (t.life <= 0) {
        this.scene.remove(t.group);
        this._releaseMaterial(t.outerMat);
        this._releaseMaterial(t.coreMat);
        this.tracers.splice(i, 1);
      }
    }

    // 2. Impact sparks, dust puffs, splinters & blast debris
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      const grav = p.gravity ?? 14;
      p.vy -= grav * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;

      if (p.bounceY !== undefined && p.mesh.position.y < p.bounceY) {
        p.mesh.position.y = p.bounceY;
        p.vy = Math.abs(p.vy) * 0.36;
        p.vx *= 0.65;
        p.vz *= 0.65;
      }
      if (p.spin) {
        p.mesh.rotation.x += 11 * dt;
        p.mesh.rotation.z += 9 * dt;
      }
      if (p.growRate) {
        const nextScale = Math.max(0.02, p.mesh.scale.x + p.growRate * dt);
        p.mesh.scale.setScalar(nextScale);
      }
      const ratio = Math.max(0, p.life / p.maxLife);
      if (p.mesh.material && p.mesh.material.transparent) {
        p.mesh.material.opacity = ratio * (p.baseOpacity ?? 1);
      }
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        this._releaseMaterial(p.mesh.material);
        this.particles.splice(i, 1);
      }
    }

    // 3. Multi-layered Volumetric Smoke Clouds (soft painterly billboard Sprites, organic billow & fade)
    for (let i = this.smokes.length - 1; i >= 0; i--) {
      const s = this.smokes[i];
      s.age += dt;
      const globalBloom = Math.min(1, s.age / 0.75);
      const easeBloom = 1 - Math.pow(1 - globalBloom, 3);
      const fade = s.age > s.duration - 2.2 ? Math.max(0, (s.duration - s.age) / 2.2) : 1;

      s.group.scale.setScalar(0.32 + easeBloom * 0.68);
      s.group.rotation.y += dt * 0.08;

      for (const p of s.puffs) {
        const u = p.userData;
        const localAge = Math.max(0, s.age - u.delay);
        const pop = Math.min(1, localAge / 0.55);
        const pulse = 1 + Math.sin(s.age * u.driftSpeed + u.phase) * 0.07;
        p.scale.setScalar(u.baseScale * (0.45 + pop * 0.55) * pulse * (1 + (1 - fade) * 0.22));
        p.position.y = u.baseY + Math.sin(s.age * 0.65 + u.phase) * 0.18 + (1 - fade) * 0.55;
        p.material.rotation += u.rotSpeed * dt;
        p.material.opacity = u.baseOpacity * pop * fade;
      }
      for (const w of s.wisps) {
        const u = w.userData;
        w.position.y = u.baseY + Math.sin(s.age * 0.6 + u.phase) * 0.3 + (1 - fade) * 0.85;
        w.scale.setScalar(u.baseScale * (0.85 + easeBloom * 0.25 + (1 - fade) * 0.3));
        w.material.rotation += u.rotSpeed * dt;
        w.material.opacity = u.baseOpacity * easeBloom * fade;
      }

      if (s.age >= s.duration) {
        this._removeSmokeAtIndex(i);
      }
    }

    // 4. Molotov Fire Zones (organic billboard flames + rising spiralling embers + heat smoke)
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i];
      f.age += dt;
      const fade = f.age > f.duration - 1.1 ? Math.max(0, (f.duration - f.age) / 1.1) : 1;

      f.scorchMat.opacity = 0.85 * Math.min(1, f.age * 2.5) * (0.35 + fade * 0.65);
      f.emberBedMat.opacity = (0.5 + Math.sin(f.age * 16) * 0.14) * fade;

      for (const fl of f.flames) {
        const u = fl.userData;
        u.phase += dt * u.speed;
        const hWave = 0.78 + Math.sin(u.phase) * 0.26 + Math.cos(u.phase * 1.65) * 0.1;
        const wWave = 0.92 + Math.cos(u.phase * 1.15) * 0.12;
        fl.scale.set(u.baseW * wWave * (0.4 + fade * 0.6), u.baseH * hWave * fade, 1);
        fl.material.rotation = Math.sin(u.phase * 0.52) * u.swayAmp;
        fl.material.opacity = u.baseOpacity * fade;
      }

      for (const em of f.embers) {
        const u = em.userData;
        em.position.y += u.riseSpeed * dt;
        u.swirlPhase += dt * 3.8;
        em.position.x = Math.cos(u.angle) * u.radius + Math.sin(u.swirlPhase) * 0.28;
        em.position.z = Math.sin(u.angle) * u.radius + Math.cos(u.swirlPhase) * 0.28;
        if (em.position.y > u.maxH) {
          em.position.y = 0.15;
          u.angle = Math.random() * Math.PI * 2;
          u.radius = Math.random() * 2.75;
        }
        const hFade = 1 - em.position.y / u.maxH;
        em.material.opacity = Math.max(0, hFade * 0.95 * fade);
      }

      if (f.heatSmokes) {
        for (const hs of f.heatSmokes) {
          const u = hs.userData;
          hs.position.y += u.riseSpeed * dt;
          hs.material.rotation += dt * 0.25;
          if (hs.position.y > u.maxH) {
            hs.position.y = 0.65;
          }
          const hFrac = hs.position.y / u.maxH;
          hs.scale.setScalar(1.6 + hFrac * 1.8);
          hs.material.opacity = Math.max(0, Math.sin(hFrac * Math.PI) * 0.26 * fade);
        }
      }

      if (f.lightSlot && f.lightSlot.owner === f) {
        f.lightSlot.light.intensity = (2.4 + Math.sin(f.age * 24) * 0.65) * fade;
      }
      if (f.age >= f.duration) {
        this._removeFireAtIndex(i);
      }
    }

    // 5. Dramatic HE, Flashbang & C4 Blast Fireballs, Shockwaves & Billowing Smoke Plumes
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const e = this.explosions[i];
      e.age += dt;
      const t = Math.min(1, e.age / e.duration);
      const flashT = Math.min(1, e.age / Math.min(0.52, e.duration));
      const ringT = Math.min(1, e.age / Math.min(0.48, e.duration));

      const r = 0.8 + Math.pow(flashT, 0.45) * e.maxRadius;
      e.core.scale.setScalar(r * 1.15);
      e.core.material.opacity = Math.max(0, 0.98 * Math.pow(1 - flashT, 1.7));

      for (const fb of e.fireballSprites) {
        fb.scale.setScalar(r * 1.45);
        fb.material.rotation += fb.userData.rotVel * dt;
        fb.material.opacity = Math.max(0, 0.88 * Math.pow(1 - flashT, 1.15));
      }

      for (const bs of e.smokeSprites) {
        bs.scale.setScalar(1.4 + Math.pow(t, 0.55) * e.maxRadius * 1.75);
        bs.position.y = bs.userData.yOff + t * (e.maxRadius * 0.65);
        bs.material.rotation += bs.userData.rotVel * dt;
        bs.material.opacity = Math.max(0, 0.72 * (1 - t));
      }

      const ringR = 0.5 + Math.pow(ringT, 0.52) * e.maxRadius * 1.35;
      e.ring.scale.setScalar(ringR);
      e.ring.material.opacity = Math.max(0, 0.9 * (1 - ringT));
      e.ring2.scale.setScalar(ringR * 0.92);
      e.ring2.material.opacity = Math.max(0, 0.72 * (1 - ringT));

      if (e.lightSlot && e.lightSlot.owner === e) {
        e.lightSlot.light.intensity = Math.max(
          0,
          (e.peakIntensity ?? 7.5) * Math.pow(1 - flashT, 1.6)
        );
      }

      if (e.age >= e.duration) {
        this._removeExplosionAtIndex(i);
      }
    }
  }
}
