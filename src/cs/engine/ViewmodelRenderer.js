/**
 * ViewmodelRenderer - Sculpted AAA-grade Three.js first-person tactical weapon & hand renderer.
 * Uses lean contoured ExtrudeGeometry, split-face crisp bevel LatheGeometry, TubeGeometry, and
 * vertex-sculpted anatomical hands/forearms with procedural PBR albedo/bump/roughness maps,
 * map-captured CubeCamera PMREM IBL blended with studio fill lights, baked per-part vertex AO,
 * HDR emissives for Karis Bloom, full multi-stage 3D reload choreography, bolt-action sniper
 * cocking, pump-action shotgun cycling, distinct 3D ejected shell casings, volumetric muzzle
 * flashes, and iconic F-key Talon Blade spin / rifle inspect in a depth-cleared overlay pass.
 */

import * as THREE from 'three';

import { TEAM, WEAPON_SKINS } from '../constants.js';

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0, edge1, x) {
  if (edge1 <= edge0) {
    return x >= edge1 ? 1 : 0;
  }
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function pulse(p, t0, tPeak, t1) {
  if (p <= t0 || p >= t1) {
    return 0;
  }
  if (p < tPeak) {
    return smoothstep(t0, tPeak, p);
  }
  return 1 - smoothstep(tPeak, t1, p);
}

function holdPulse(p, t0, t1, t2, t3) {
  if (p <= t0 || p >= t3) {
    return 0;
  }
  if (p < t1) {
    return smoothstep(t0, t1, p);
  }
  if (p <= t2) {
    return 1;
  }
  return 1 - smoothstep(t2, t3, p);
}

function createAnimPartsState() {
  return {
    mag: null,
    magRestPos: null,
    magRestRot: null,
    bolt: null,
    boltRestPos: null,
    boltRestRot: null,
    slide: null,
    slideRestPos: null,
    slideRestRot: null,
    pump: null,
    pumpRestPos: null,
    pumpRestRot: null,
    leftHand: null,
    leftHandRestPos: null,
    leftHandRestRot: null,
    rightHand: null,
    rightHandRestPos: null,
    rightHandRestRot: null,
    shellInHand: null,
    boltKnobOffset: null,
    boltPullDist: 0.08,
    reloadStyle: 'none',
    magPullVec: new THREE.Vector3(-0.025, -0.22, 0.02),
    magPullRot: new THREE.Euler(0.24, 0, 0.14),
    leftHandMagPos: null,
    leftHandRackPos: null,
  };
}

export class ViewmodelRenderer {
  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      62,
      (typeof window !== 'undefined' ? window.innerWidth : 1280) /
        Math.max(1, typeof window !== 'undefined' ? window.innerHeight : 720),
      0.015,
      20
    );

    // Sculpted 4-point studio fill lighting blended cleanly with map-captured PMREM IBL
    // so firearms gleam with real sunlit Dustline gold / Cargo Depot skylights yet never go dark in tunnels
    this._hemiLight = new THREE.HemisphereLight(0xf3f7ff, 0x625648, 1.35);
    this.scene.add(this._hemiLight);

    this._keyLight = new THREE.DirectionalLight(0xfff5e6, 1.85);
    this._keyLight.position.set(1.7, 2.7, 1.8);
    this.scene.add(this._keyLight);

    this._fillLight = new THREE.DirectionalLight(0xd9eaff, 1.15);
    this._fillLight.position.set(-1.9, 1.35, 2.2);
    this.scene.add(this._fillLight);

    this._rimLight = new THREE.DirectionalLight(0x8bc4ff, 1.05);
    this._rimLight.position.set(-2.1, 1.5, -1.7);
    this.scene.add(this._rimLight);

    this._bounceLight = new THREE.DirectionalLight(0xffe0be, 0.48);
    this._bounceLight.position.set(0.4, -1.3, 1.4);
    this.scene.add(this._bounceLight);

    // Dynamic muzzle flash point light
    this.muzzleLight = new THREE.PointLight(0xffb84d, 0, 5.5);
    this.muzzleLight.position.set(0.24, -0.18, -0.95);
    this.scene.add(this.muzzleLight);

    this._envInitialized = false;
    this._envRenderTarget = null;
    this._mapEnvMap = null;
    this._usingMapEnv = false;

    this.root = new THREE.Group();
    this.scene.add(this.root);

    this.weaponGroup = new THREE.Group();
    this.root.add(this.weaponGroup);

    this.currentWeaponId = null;
    this.currentTeam = TEAM.CT;
    this.skin = WEAPON_SKINS[0];
    this.muzzleFlashMesh = null;
    this.muzzleFlashCore = null;
    this.muzzleLocalPos = new THREE.Vector3(0, 0.03, -0.82);
    this.ejectionPortLocalPos = new THREE.Vector3(0.035, 0.032, -0.1);
    this.muzzleTimer = 0;
    this.muzzleMaxDuration = 0.055;
    this.walkPhase = 0;
    this.idlePhase = 0;
    this.swayX = 0;
    this.swayY = 0;

    // Animated weapon detail & sub-assembly references (reset per weapon switch)
    this.c4LedMat = null;
    this.molotovFlameGroup = null;
    this.pumpForendMesh = null;
    this.pumpBaseZ = -0.37;
    this.knifeBladePivot = null;
    this.knifeSlashTrail = null;
    this.leftHanded = false;
    this.animParts = createAnimPartsState();

    // 2nd-order spring-damper inertia, strafe banking, landing thud & backstab ready blend
    this._wasAirborne = false;
    this._landDipY = 0;
    this._landDipVel = 0;
    this._strafeRoll = 0;
    this._airFloatY = 0;
    this._backstabBlend = 0;
    this._recoilSpringZ = 0;
    this._recoilSpringZVel = 0;
    this._recoilSpringPitch = 0;
    this._recoilSpringPitchVel = 0;
    this._prevVisualKick = 0;
    this._heatSmokeCooldown = 0;

    // Shared procedural texture cache (persists across weapon switches)
    this.texCache = new Map();

    // Ejected casings (shared sculpted LatheGeometry assets for 4 distinct calibers)
    this.shells = [];
    this._shellAssets = this._createShellAssets();

    // Rising muzzle smoke puffs
    this.smokePuffs = [];
    this.smokePuffGeo = new THREE.PlaneGeometry(1, 1);

    // Reusable scratch vectors for animation updates
    this._tmpVecA = new THREE.Vector3();
    this._tmpVecB = new THREE.Vector3();
  }

  _createShellAssets() {
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xebbd4a,
      metalness: 0.78,
      roughness: 0.2,
      envMapIntensity: 1.45,
    });
    const sniperBrassMat = new THREE.MeshStandardMaterial({
      color: 0xf4c852,
      metalness: 0.84,
      roughness: 0.16,
      envMapIntensity: 1.6,
    });
    const redHullMat = new THREE.MeshStandardMaterial({
      color: 0xc92622,
      metalness: 0.1,
      roughness: 0.42,
      envMapIntensity: 0.65,
    });

    // Bottleneck rifle brass casing (5.56 / 7.62)
    const riflePts = [
      new THREE.Vector2(0.0004, -0.017),
      new THREE.Vector2(0.0048, -0.017),
      new THREE.Vector2(0.0048, -0.0145),
      new THREE.Vector2(0.0041, -0.0135),
      new THREE.Vector2(0.0046, -0.012),
      new THREE.Vector2(0.0043, 0.006),
      new THREE.Vector2(0.0031, 0.0115),
      new THREE.Vector2(0.0031, 0.017),
      new THREE.Vector2(0.0024, 0.017),
    ];
    const rifleGeo = new THREE.LatheGeometry(riflePts, 10);
    rifleGeo.rotateZ(Math.PI / 2);

    // Compact straight-wall pistol brass casing (9mm / .45 / .50)
    const pistolPts = [
      new THREE.Vector2(0.0004, -0.0105),
      new THREE.Vector2(0.0044, -0.0105),
      new THREE.Vector2(0.0044, -0.0086),
      new THREE.Vector2(0.0038, -0.0078),
      new THREE.Vector2(0.0042, -0.0068),
      new THREE.Vector2(0.0042, 0.0105),
      new THREE.Vector2(0.0033, 0.0105),
    ];
    const pistolGeo = new THREE.LatheGeometry(pistolPts, 10);
    pistolGeo.rotateZ(Math.PI / 2);

    // Large long golden .338 / .308 sniper bottleneck brass cartridge
    const sniperPts = [
      new THREE.Vector2(0.0005, -0.028),
      new THREE.Vector2(0.0072, -0.028),
      new THREE.Vector2(0.0072, -0.0245),
      new THREE.Vector2(0.006, -0.023),
      new THREE.Vector2(0.0069, -0.0205),
      new THREE.Vector2(0.0064, 0.01),
      new THREE.Vector2(0.0045, 0.0185),
      new THREE.Vector2(0.0045, 0.028),
      new THREE.Vector2(0.0035, 0.028),
    ];
    const sniperGeo = new THREE.LatheGeometry(sniperPts, 12);
    sniperGeo.rotateZ(Math.PI / 2);

    // 12-gauge shotgun hull: brass head + red plastic hull
    const shotgunHeadPts = [
      new THREE.Vector2(0.0006, -0.026),
      new THREE.Vector2(0.0105, -0.026),
      new THREE.Vector2(0.0105, -0.0235),
      new THREE.Vector2(0.0096, -0.023),
      new THREE.Vector2(0.0096, -0.01),
      new THREE.Vector2(0.0088, -0.01),
    ];
    const shotgunHeadGeo = new THREE.LatheGeometry(shotgunHeadPts, 12);
    shotgunHeadGeo.rotateZ(Math.PI / 2);

    const shotgunBodyPts = [
      new THREE.Vector2(0.0092, -0.0105),
      new THREE.Vector2(0.0094, 0.025),
      new THREE.Vector2(0.0082, 0.026),
      new THREE.Vector2(0.0074, 0.022),
    ];
    const shotgunBodyGeo = new THREE.LatheGeometry(shotgunBodyPts, 12);
    shotgunBodyGeo.rotateZ(Math.PI / 2);

    return {
      brassMat,
      sniperBrassMat,
      redHullMat,
      rifleGeo,
      pistolGeo,
      sniperGeo,
      shotgunHeadGeo,
      shotgunBodyGeo,
    };
  }

  resize(width, height) {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  setTeam(team) {
    if (this.currentTeam !== team) {
      this.currentTeam = team;
      if (this.currentWeaponId) {
        const id = this.currentWeaponId;
        this.currentWeaponId = null;
        this.setWeapon(id);
      }
    }
  }

  setSkin(skinId) {
    const found = WEAPON_SKINS.find((s) => s.id === skinId) || WEAPON_SKINS[0];
    this.skin = found;
    if (this.currentWeaponId) {
      const id = this.currentWeaponId;
      this.currentWeaponId = null;
      this.setWeapon(id);
    }
  }

  /**
   * Bind the active map's real CubeCamera PMREM environment texture so scopes, chrome slides,
   * Talon Blade steel, and anodized receivers reflect actual sunlit Dustline gold or Cargo Depot
   * skylights, cleanly blended with studio fill lights so guns never go pitch-black in tunnels.
   * Passing null cleanly reverts to the studio PMREM fallback.
   * @param {THREE.Texture | null} envMap
   */
  setMapEnvironment(envMap) {
    this._mapEnvMap = envMap || null;
    if (this._mapEnvMap) {
      this._usingMapEnv = true;
      this.scene.environment = this._mapEnvMap;
      // Gently temper studio fill intensities so map-captured gold/sky IBL shines naturally
      // while still guaranteeing crisp weapon readability in shaded B Tunnels
      if (this._hemiLight) {
        this._hemiLight.intensity = 1.02;
      }
      if (this._keyLight) {
        this._keyLight.intensity = 1.52;
      }
      if (this._fillLight) {
        this._fillLight.intensity = 0.92;
      }
      if (this._rimLight) {
        this._rimLight.intensity = 0.96;
      }
      if (this._bounceLight) {
        this._bounceLight.intensity = 0.44;
      }
    } else {
      this._usingMapEnv = false;
      this.scene.environment = this._envRenderTarget ? this._envRenderTarget.texture : null;
      if (this._hemiLight) {
        this._hemiLight.intensity = 1.35;
      }
      if (this._keyLight) {
        this._keyLight.intensity = 1.85;
      }
      if (this._fillLight) {
        this._fillLight.intensity = 1.15;
      }
      if (this._rimLight) {
        this._rimLight.intensity = 1.05;
      }
      if (this._bounceLight) {
        this._bounceLight.intensity = 0.48;
      }
    }
  }

  // =========================================================================
  // Procedural PBR Surface Textures (Mock-Canvas Safe — Zero ctx.ellipse)
  // =========================================================================

  _makeCanvasTexture(key, w, h, drawFn, { repeat = true, srgb = true } = {}) {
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
    if (repeat) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
    }
    if (srgb) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.anisotropy = 4;
    this.texCache.set(key, tex);
    return tex;
  }

  _getBrushedMetalTextures() {
    const map = this._makeCanvasTexture('vm_brushed_map_v3', 256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#c4ccd6';
      ctx.fillRect(0, 0, w, h);
      // Subtle forged steel micro-grain (no harsh zebra stripes)
      for (let y = 0; y < h; y++) {
        const v = 192 + Math.sin(y * 1.3) * 3 + (Math.random() - 0.5) * 9;
        ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
        ctx.fillRect(0, y, w, 1);
      }
      // Fine milled micro-scratches & soft oil sheen variation
      for (let i = 0; i < 220; i++) {
        const y = Math.random() * h;
        const x = Math.random() * w;
        const len = 14 + Math.random() * 54;
        ctx.fillStyle = i % 3 === 0 ? 'rgba(255,255,255,0.11)' : 'rgba(18,24,32,0.08)';
        ctx.fillRect(x, y, len, 1);
      }
      // Subtle machined receiver seam line + flush pin detail
      ctx.strokeStyle = 'rgba(24, 30, 38, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 128);
      ctx.lineTo(w, 128);
      ctx.stroke();
    });

    const bump = this._makeCanvasTexture(
      'vm_brushed_bump_v3',
      256,
      256,
      (ctx, w, h) => {
        ctx.fillStyle = '#808080';
        ctx.fillRect(0, 0, w, h);
        for (let y = 0; y < h; y++) {
          const v = 122 + Math.floor(Math.random() * 14);
          ctx.fillStyle = `rgb(${v},${v},${v})`;
          ctx.fillRect(0, y, w, 1);
        }
        for (let i = 0; i < 120; i++) {
          ctx.fillStyle = i % 2 === 0 ? 'rgba(215,215,215,0.16)' : 'rgba(45,45,45,0.16)';
          ctx.fillRect(Math.random() * w, Math.random() * h, 18 + Math.random() * 52, 1);
        }
      },
      { srgb: false }
    );

    const roughness = this._makeCanvasTexture(
      'vm_brushed_rough_v3',
      256,
      256,
      (ctx, w, h) => {
        ctx.fillStyle = '#686868';
        ctx.fillRect(0, 0, w, h);
        for (let y = 0; y < h; y += 2) {
          const v = 94 + Math.floor(Math.sin(y * 0.3) * 8 + Math.random() * 16);
          ctx.fillStyle = `rgb(${v},${v},${v})`;
          ctx.fillRect(0, y, w, 2);
        }
      },
      { srgb: false }
    );
    return { map, bump, roughness };
  }

  _getPicatinnyTextures() {
    const map = this._makeCanvasTexture('vm_picatinny_map_v3', 128, 256, (ctx, w, h) => {
      // Refined parkerized gunmetal-on-gunmetal machined rail lugs (no harsh zebra contrast)
      ctx.fillStyle = '#47505e';
      ctx.fillRect(0, 0, w, h);
      const step = 12;
      for (let y = 0; y < h; y += step) {
        ctx.fillStyle = '#5c6676';
        ctx.fillRect(0, y, w, 7);
        ctx.fillStyle = '#737f92';
        ctx.fillRect(0, y, w, 1.5);
        ctx.fillStyle = '#2c323c';
        ctx.fillRect(0, y + 7, w, 5);
      }
      ctx.fillStyle = 'rgba(18, 22, 28, 0.34)';
      ctx.fillRect(w * 0.4, 0, w * 0.2, h);
    });

    const bump = this._makeCanvasTexture(
      'vm_picatinny_bump_v3',
      128,
      256,
      (ctx, w, h) => {
        ctx.fillStyle = '#282828';
        ctx.fillRect(0, 0, w, h);
        const step = 12;
        for (let y = 0; y < h; y += step) {
          ctx.fillStyle = '#e8e8e8';
          ctx.fillRect(0, y, w, 7);
        }
        ctx.fillStyle = '#5c5c5c';
        ctx.fillRect(w * 0.4, 0, w * 0.2, h);
      },
      { srgb: false }
    );
    return { map, bump };
  }

  _getMLokHandguardTextures() {
    const map = this._makeCanvasTexture('vm_mlok_map', 256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#404856';
      ctx.fillRect(0, 0, w, h);
      // Anodized fine horizontal brush grain
      for (let y = 0; y < h; y += 2) {
        const v = 58 + Math.floor(Math.random() * 14);
        ctx.fillStyle = `rgb(${v},${v + 5},${v + 12})`;
        ctx.fillRect(0, y, w, 2);
      }
      // Crisp recessed M-LOK / cooling vent slots with chamfered metallic rim
      const rows = [42, 106, 170, 224];
      for (const ry of rows) {
        for (let cx = 24; cx < w; cx += 64) {
          ctx.fillStyle = '#758296';
          ctx.fillRect(cx - 2, ry - 11, 44, 22);
          ctx.fillStyle = '#14181f';
          ctx.fillRect(cx, ry - 9, 40, 18);
          ctx.fillStyle = '#0a0d12';
          ctx.fillRect(cx + 2, ry - 7, 36, 14);
        }
      }
    });

    const bump = this._makeCanvasTexture(
      'vm_mlok_bump',
      256,
      256,
      (ctx, w, h) => {
        ctx.fillStyle = '#c8c8c8';
        ctx.fillRect(0, 0, w, h);
        const rows = [42, 106, 170, 224];
        for (const ry of rows) {
          for (let cx = 24; cx < w; cx += 64) {
            ctx.fillStyle = '#f2f2f2';
            ctx.fillRect(cx - 2, ry - 11, 44, 22);
            ctx.fillStyle = '#181818';
            ctx.fillRect(cx, ry - 9, 40, 18);
          }
        }
      },
      { srgb: false }
    );
    return { map, bump };
  }

  _getKnurlBumpTexture() {
    return this._makeCanvasTexture(
      'vm_knurl_bump',
      128,
      128,
      (ctx, w, h) => {
        ctx.fillStyle = '#484848';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#e2e2e2';
        ctx.lineWidth = 2;
        const step = 8;
        for (let i = -h; i < w + h; i += step) {
          ctx.beginPath();
          ctx.moveTo(i, 0);
          ctx.lineTo(i + h, h);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(i + h, 0);
          ctx.lineTo(i, h);
          ctx.stroke();
        }
      },
      { srgb: false }
    );
  }

  _getSlideSerrationBump() {
    return this._makeCanvasTexture(
      'vm_slide_serration_bump',
      256,
      128,
      (ctx, w, h) => {
        ctx.fillStyle = '#969696';
        ctx.fillRect(0, 0, w, h);
        // Machined horizontal brushed top/front + rear angled serration grooves
        for (let y = 0; y < h; y += 2) {
          const v = 142 + Math.floor(Math.random() * 14);
          ctx.fillStyle = `rgb(${v},${v},${v})`;
          ctx.fillRect(0, y, w, 2);
        }
        for (let x = 16; x < 92; x += 10) {
          ctx.fillStyle = '#242424';
          ctx.fillRect(x, 18, 4, h - 36);
          ctx.fillStyle = '#dcdcdc';
          ctx.fillRect(x + 4, 18, 2, h - 36);
        }
      },
      { srgb: false }
    );
  }

  _getWalnutWoodTextures() {
    const map = this._makeCanvasTexture('vm_walnut_map_v2', 256, 256, (ctx, w, h) => {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#ce9e6b');
      grad.addColorStop(0.35, '#b67f4d');
      grad.addColorStop(0.7, '#c48d59');
      grad.addColorStop(1, '#aa7240');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      for (let i = 0; i < 110; i++) {
        const yBase = (i / 110) * h;
        const dark = i % 3 === 0;
        ctx.strokeStyle = dark ? 'rgba(46, 20, 6, 0.36)' : 'rgba(242, 204, 152, 0.2)';
        ctx.lineWidth = dark ? 1.4 + Math.random() * 1.8 : 1.0;
        ctx.beginPath();
        const freq = 0.018 + Math.random() * 0.025;
        const amp = 3 + Math.random() * 8;
        const phase = Math.random() * Math.PI * 2;
        for (let x = 0; x <= w; x += 8) {
          const y = yBase + Math.sin(x * freq + phase) * amp;
          if (x === 0) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      }

      // Satin cathedral grain figure (scale + arc, safe for mock canvas)
      for (let k = 0; k < 3; k++) {
        const kx = 48 + k * 76;
        const ky = 52 + ((k * 67) % 150);
        ctx.save();
        ctx.translate(kx, ky);
        ctx.rotate(0.1);
        ctx.scale(2.3, 0.6);
        for (let r = 5; r < 24; r += 4) {
          ctx.strokeStyle = 'rgba(38, 16, 4, 0.24)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
    });

    const bump = this._makeCanvasTexture(
      'vm_walnut_bump_v2',
      256,
      256,
      (ctx, w, h) => {
        ctx.fillStyle = '#888888';
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 90; i++) {
          const y = (i / 90) * h;
          ctx.strokeStyle = i % 2 === 0 ? 'rgba(40,40,40,0.44)' : 'rgba(212,212,212,0.3)';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          for (let x = 0; x <= w; x += 10) {
            const yy = y + Math.sin(x * 0.03 + i) * 3.5;
            if (x === 0) {
              ctx.moveTo(x, yy);
            } else {
              ctx.lineTo(x, yy);
            }
          }
          ctx.stroke();
        }
      },
      { srgb: false }
    );
    return { map, bump };
  }

  _getCarbonWeaveTextures() {
    const map = this._makeCanvasTexture('vm_carbon_map_v2', 128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#2d3442';
      ctx.fillRect(0, 0, w, h);
      const cell = 8;
      for (let y = 0; y < h; y += cell) {
        for (let x = 0; x < w; x += cell) {
          const diag = ((x / cell + y / cell) & 3) < 2;
          const grad = ctx.createLinearGradient(x, y, x + cell, y + cell);
          if (diag) {
            grad.addColorStop(0, '#8592a6');
            grad.addColorStop(0.5, '#4e586a');
            grad.addColorStop(1, '#2b313c');
          } else {
            grad.addColorStop(0, '#272d37');
            grad.addColorStop(0.5, '#444d5e');
            grad.addColorStop(1, '#707c90');
          }
          ctx.fillStyle = grad;
          ctx.fillRect(x, y, cell - 1, cell - 1);
        }
      }
    });

    const bump = this._makeCanvasTexture(
      'vm_carbon_bump_v2',
      128,
      128,
      (ctx, w, h) => {
        ctx.fillStyle = '#555555';
        ctx.fillRect(0, 0, w, h);
        const cell = 8;
        for (let y = 0; y < h; y += cell) {
          for (let x = 0; x < w; x += cell) {
            const diag = ((x / cell + y / cell) & 3) < 2;
            ctx.fillStyle = diag ? '#d8d8d8' : '#969696';
            ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
          }
        }
      },
      { srgb: false }
    );
    return { map, bump };
  }

  _getGripStippleBump() {
    return this._makeCanvasTexture(
      'vm_grip_stipple_v2',
      128,
      128,
      (ctx, w, h) => {
        ctx.fillStyle = '#5c5c5c';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#dadada';
        ctx.lineWidth = 1.4;
        const step = 7;
        for (let i = -h; i < w + h; i += step) {
          ctx.beginPath();
          ctx.moveTo(i, 0);
          ctx.lineTo(i + h, h);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(i + h, 0);
          ctx.lineTo(i, h);
          ctx.stroke();
        }
      },
      { srgb: false }
    );
  }

  _getSkinTexture(skin) {
    const key = `vm_skin_${skin.id}_v3`;
    return this._makeCanvasTexture(key, 256, 256, (ctx, w, h) => {
      if (skin.id === 'standard') {
        ctx.fillStyle = '#cfd6df';
        ctx.fillRect(0, 0, w, h);
        for (let y = 0; y < h; y++) {
          const v = 198 + Math.sin(y * 1.1) * 3 + (Math.random() - 0.5) * 9;
          ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
          ctx.fillRect(0, y, w, 1);
        }
        for (let i = 0; i < 140; i++) {
          ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.09)' : 'rgba(20,26,34,0.07)';
          ctx.fillRect(Math.random() * w, Math.random() * h, 16 + Math.random() * 44, 1);
        }
      } else if (skin.id === 'vanguard') {
        ctx.fillStyle = '#f2f4f8';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#1b1f27';
        ctx.beginPath();
        ctx.moveTo(0, 175);
        ctx.lineTo(256, 95);
        ctx.lineTo(256, 150);
        ctx.lineTo(0, 230);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#ff6b1a';
        ctx.beginPath();
        ctx.moveTo(0, 145);
        ctx.lineTo(256, 65);
        ctx.lineTo(256, 92);
        ctx.lineTo(0, 172);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#ff8c42';
        ctx.fillRect(0, 14, w, 12);
        ctx.strokeStyle = 'rgba(20,24,32,0.28)';
        ctx.lineWidth = 2;
        for (let x = 32; x < w; x += 64) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
          ctx.stroke();
        }
      } else if (skin.id === 'desert_tiger') {
        ctx.fillStyle = '#d8b982';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#b48d53';
        for (let i = 0; i < 6; i++) {
          ctx.beginPath();
          ctx.moveTo(0, i * 44);
          ctx.lineTo(110, i * 44 + 18);
          ctx.lineTo(256, i * 44 - 8);
          ctx.lineTo(256, i * 44 + 12);
          ctx.lineTo(110, i * 44 + 34);
          ctx.lineTo(0, i * 44 + 20);
          ctx.closePath();
          ctx.fill();
        }
        ctx.fillStyle = '#4e351a';
        for (let i = 0; i < 7; i++) {
          const y0 = i * 38 + 6;
          ctx.beginPath();
          ctx.moveTo(0, y0);
          ctx.lineTo(85, y0 + 16);
          ctx.lineTo(175, y0 - 6);
          ctx.lineTo(256, y0 + 10);
          ctx.lineTo(256, y0 + 21);
          ctx.lineTo(170, y0 + 6);
          ctx.lineTo(80, y0 + 26);
          ctx.lineTo(0, y0 + 11);
          ctx.closePath();
          ctx.fill();
        }
      } else if (skin.id === 'neon_pulse') {
        const grad = ctx.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, '#161130');
        grad.addColorStop(0.5, '#25174d');
        grad.addColorStop(1, '#121a3a');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#00f0ff';
        ctx.lineWidth = 4;
        for (let y = 24; y < h; y += 48) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(96, y);
          ctx.lineTo(128, y - 18);
          ctx.lineTo(256, y - 18);
          ctx.stroke();
        }
        ctx.strokeStyle = '#ff1f8f';
        ctx.lineWidth = 3;
        for (let y = 44; y < h; y += 48) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(140, y);
          ctx.lineTo(168, y + 16);
          ctx.lineTo(256, y + 16);
          ctx.stroke();
        }
      } else if (skin.id === 'carbon_stealth') {
        ctx.fillStyle = '#272e3a';
        ctx.fillRect(0, 0, w, h);
        const cell = 10;
        for (let y = 0; y < h; y += cell) {
          for (let x = 0; x < w; x += cell) {
            const diag = ((x / cell + y / cell) & 3) < 2;
            ctx.fillStyle = diag ? '#546073' : '#313947';
            ctx.fillRect(x, y, cell - 1, cell - 1);
            ctx.fillStyle = diag ? 'rgba(170,192,224,0.24)' : 'rgba(12,16,24,0.2)';
            ctx.fillRect(x, y, cell - 1, 2);
          }
        }
        ctx.strokeStyle = 'rgba(110, 165, 235, 0.36)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, 128);
        ctx.lineTo(256, 128);
        ctx.stroke();
      } else {
        const grad = ctx.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, '#f2ca52');
        grad.addColorStop(0.5, '#d4a124');
        grad.addColorStop(1, '#f7d96e');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#8b1e1e';
        ctx.lineWidth = 3;
        for (let row = 0; row < 10; row++) {
          for (let col = -1; col < 10; col++) {
            const cx = col * 32 + (row % 2) * 16;
            const cy = row * 28;
            ctx.beginPath();
            ctx.arc(cx, cy, 16, 0, Math.PI);
            ctx.stroke();
          }
        }
        ctx.fillStyle = 'rgba(139, 30, 30, 0.25)';
        ctx.fillRect(0, 114, w, 28);
      }
    });
  }

  _getSleeveTexture(team) {
    const key = `vm_sleeve_${team}_v3`;
    const map = this._makeCanvasTexture(key, 256, 256, (ctx, w, h) => {
      const isCT = team === TEAM.CT;
      // Sleek matte tactical ripstop combat shirt fabric (no blocky plaid squares!)
      const baseGrad = ctx.createLinearGradient(0, 0, w, h);
      if (isCT) {
        baseGrad.addColorStop(0, '#2a3d55');
        baseGrad.addColorStop(0.5, '#314763');
        baseGrad.addColorStop(1, '#26374d');
      } else {
        baseGrad.addColorStop(0, '#6e6046');
        baseGrad.addColorStop(0.5, '#7c6c4f');
        baseGrad.addColorStop(1, '#63553e');
      }
      ctx.fillStyle = baseGrad;
      ctx.fillRect(0, 0, w, h);

      // Soft organic cloth folds & tonal variation
      for (let i = 0; i < 24; i++) {
        const y = (i / 24) * h;
        ctx.strokeStyle = i % 2 === 0 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.05)';
        ctx.lineWidth = 5 + (i % 3) * 2;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y + Math.sin(i * 1.4) * 14);
        ctx.stroke();
      }

      // Ultra-fine diagonal tactical twill micro-weave
      ctx.strokeStyle = isCT ? 'rgba(130, 170, 215, 0.08)' : 'rgba(235, 215, 175, 0.08)';
      ctx.lineWidth = 1;
      for (let i = -h; i < w + h; i += 4) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + h, h);
        ctx.stroke();
      }

      // Subtle double-stitched tactical sleeve seam
      ctx.strokeStyle = 'rgba(12, 16, 22, 0.34)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, 126);
      ctx.lineTo(w, 126);
      ctx.moveTo(0, 132);
      ctx.lineTo(w, 132);
      ctx.stroke();
    });

    const bump = this._makeCanvasTexture(
      'vm_sleeve_bump_v3',
      256,
      256,
      (ctx, w, h) => {
        ctx.fillStyle = '#808080';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#9a9a9a';
        ctx.lineWidth = 1;
        for (let i = -h; i < w + h; i += 4) {
          ctx.beginPath();
          ctx.moveTo(i, 0);
          ctx.lineTo(i + h, h);
          ctx.stroke();
        }
        for (let i = 0; i < 16; i++) {
          const y = i * 16;
          ctx.strokeStyle = i % 2 === 0 ? 'rgba(55,55,55,0.28)' : 'rgba(185,185,185,0.22)';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y + Math.sin(i) * 10);
          ctx.stroke();
        }
      },
      { srgb: false }
    );
    return { map, bump };
  }

  _getHoloReticleTexture(colorHex = '#00f5ff') {
    const key = `vm_holo_${colorHex}`;
    return this._makeCanvasTexture(
      key,
      128,
      128,
      (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        const cx = w / 2;
        const cy = h / 2;
        const bg = ctx.createRadialGradient(cx, cy, 4, cx, cy, 62);
        bg.addColorStop(0, 'rgba(30, 150, 210, 0.14)');
        bg.addColorStop(1, 'rgba(10, 40, 70, 0.28)');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);

        ctx.strokeStyle = colorHex;
        ctx.shadowColor = colorHex;
        ctx.shadowBlur = 10;
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.arc(cx, cy, 26, 0, Math.PI * 2);
        ctx.stroke();

        const ticks = [
          [cx, cy - 36, cx, cy - 22],
          [cx, cy + 22, cx, cy + 36],
          [cx - 36, cy, cx - 22, cy],
          [cx + 22, cy, cx + 36, cy],
        ];
        for (const [x1, y1, x2, y2] of ticks) {
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(cx, cy, 3.6, 0, Math.PI * 2);
        ctx.fill();
      },
      { repeat: false }
    );
  }

  _getScopeLensTexture() {
    return this._makeCanvasTexture(
      'vm_scope_lens_v2',
      128,
      128,
      (ctx, w, h) => {
        const cx = w / 2;
        const cy = h / 2;
        const grad = ctx.createRadialGradient(cx - 16, cy - 16, 4, cx, cy, 62);
        grad.addColorStop(0, '#72f0ff');
        grad.addColorStop(0.26, '#1a8aa6');
        grad.addColorStop(0.65, '#0b3852');
        grad.addColorStop(1, '#04121d');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = 'rgba(195, 248, 255, 0.62)';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.arc(cx, cy, 42, Math.PI * 1.08, Math.PI * 1.66);
        ctx.stroke();
      },
      { repeat: false }
    );
  }

  _getC4PanelTexture() {
    return this._makeCanvasTexture(
      'vm_c4_panel_v2',
      256,
      256,
      (ctx, w, h) => {
        // Anodized dark housing background
        ctx.fillStyle = '#252c36';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#475264';
        ctx.lineWidth = 4;
        ctx.strokeRect(4, 4, w - 8, h - 8);

        // Top digital LCD screen
        ctx.fillStyle = '#0a160f';
        ctx.fillRect(20, 18, 170, 72);
        ctx.strokeStyle = '#1f4a30';
        ctx.lineWidth = 4;
        ctx.strokeRect(20, 18, 170, 72);
        ctx.fillStyle = 'rgba(0, 255, 110, 0.06)';
        for (let y = 20; y < 88; y += 4) {
          ctx.fillRect(22, y, 166, 2);
        }
        ctx.fillStyle = '#ff4b36';
        ctx.shadowColor = '#ff2a14';
        ctx.shadowBlur = 10;
        ctx.font = 'bold 34px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('7355608', 105, 55);
        ctx.shadowBlur = 0;

        // 3x4 tactile keypad grid
        const keys = ['1', '2', '3', 'A', '4', '5', '6', 'B', '7', '8', '9', '#'];
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 4; c++) {
            const bx = 24 + c * 52;
            const by = 112 + r * 44;
            const isArm = r === 2 && c === 3;
            ctx.fillStyle = isArm ? '#c94c24' : '#3a4352';
            ctx.fillRect(bx, by, 42, 34);
            ctx.strokeStyle = '#606d82';
            ctx.lineWidth = 2;
            ctx.strokeRect(bx, by, 42, 34);
            ctx.fillStyle = '#e5ebf4';
            ctx.font = 'bold 18px monospace';
            ctx.fillText(keys[r * 4 + c], bx + 21, by + 18);
          }
        }
      },
      { repeat: false }
    );
  }

  _getWatchFaceTexture() {
    return this._makeCanvasTexture(
      'vm_watch_face_v2',
      64,
      64,
      (ctx, w, h) => {
        const cx = w / 2;
        const cy = h / 2;
        ctx.fillStyle = '#121922';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#3f4f61';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(cx, cy, 27, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#5ab8c9';
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          ctx.fillRect(cx + Math.cos(a) * 20 - 1.2, cy + Math.sin(a) * 20 - 1.2, 2.4, 2.4);
        }
        ctx.strokeStyle = '#8ad2de';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + 11, cy - 9);
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx - 7, cy - 13);
        ctx.stroke();
      },
      { repeat: false }
    );
  }

  _getSmokePuffTexture() {
    return this._makeCanvasTexture(
      'vm_muzzle_smoke',
      128,
      128,
      (ctx, w, h) => {
        const cx = w / 2;
        const cy = h / 2;
        const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 58);
        grad.addColorStop(0, 'rgba(235, 232, 224, 0.72)');
        grad.addColorStop(0.45, 'rgba(195, 198, 204, 0.36)');
        grad.addColorStop(1, 'rgba(160, 165, 175, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      },
      { repeat: false }
    );
  }

  _materials() {
    const s = this.skin;
    const isStandard = s.id === 'standard';
    const isCarbonSkin = s.id === 'carbon_stealth';
    const hasGlowingAccent = s.id === 'neon_pulse' || s.id === 'vanguard' || s.id === 'dragon_gold';

    const brushed = this._getBrushedMetalTextures();
    const walnut = this._getWalnutWoodTextures();
    const carbon = this._getCarbonWeaveTextures();
    const stipple = this._getGripStippleBump();
    const picatinny = this._getPicatinnyTextures();
    const mlok = this._getMLokHandguardTextures();
    const knurl = this._getKnurlBumpTexture();
    const serration = this._getSlideSerrationBump();
    const skinTex = this._getSkinTexture(s);
    const sleeve = this._getSleeveTexture(this.currentTeam);

    const primaryColor = isStandard ? '#4d5056' : '#ffffff';
    const accentColor = isStandard ? '#656970' : s.accentColor;
    const primaryBump = isCarbonSkin ? carbon.bump : brushed.bump;

    const primaryMetal = isStandard ? 0.62 : Math.min(0.72, Math.max(0.28, s.metalness * 0.85));
    const accentMetal = isStandard ? 0.68 : Math.min(0.76, Math.max(0.32, s.metalness * 0.9));

    const accentEmissive = hasGlowingAccent ? s.accentColor : s.emissive;
    const accentEmissiveIntensity = s.id === 'neon_pulse' ? 0.52 : hasGlowingAccent ? 0.24 : 0.0;

    return {
      primary: new THREE.MeshStandardMaterial({
        color: primaryColor,
        map: skinTex,
        bumpMap: primaryBump,
        bumpScale: isCarbonSkin ? 0.0042 : 0.003,
        roughnessMap: brushed.roughness,
        metalness: primaryMetal,
        roughness: Math.max(0.24, isStandard ? 0.36 : s.roughness),
        emissive: s.emissive,
        envMapIntensity: 0.96,
        vertexColors: true,
      }),
      slidePrimary: new THREE.MeshStandardMaterial({
        color: primaryColor,
        map: skinTex,
        bumpMap: serration,
        bumpScale: 0.0045,
        roughnessMap: brushed.roughness,
        metalness: primaryMetal + 0.1,
        roughness: Math.max(0.2, isStandard ? 0.28 : s.roughness),
        emissive: s.emissive,
        envMapIntensity: 1.08,
        vertexColors: true,
      }),
      accent: new THREE.MeshStandardMaterial({
        color: accentColor,
        map: isCarbonSkin ? carbon.map : brushed.map,
        bumpMap: isCarbonSkin ? carbon.bump : brushed.bump,
        bumpScale: 0.0026,
        roughnessMap: brushed.roughness,
        metalness: accentMetal,
        roughness: Math.max(0.22, isStandard ? 0.32 : s.roughness),
        emissive: accentEmissive,
        emissiveIntensity: accentEmissiveIntensity,
        envMapIntensity: 1.0,
        vertexColors: true,
      }),
      wood: new THREE.MeshStandardMaterial({
        color: isStandard ? '#b87644' : s.woodColor,
        map: walnut.map,
        bumpMap: walnut.bump,
        bumpScale: 0.0044,
        metalness: 0.06,
        roughness: 0.44,
        envMapIntensity: 0.48,
        vertexColors: true,
      }),
      carbon: new THREE.MeshStandardMaterial({
        color: '#848992',
        map: carbon.map,
        bumpMap: carbon.bump,
        bumpScale: 0.0045,
        metalness: 0.36,
        roughness: 0.34,
        envMapIntensity: 0.82,
        vertexColors: true,
      }),
      mlok: new THREE.MeshStandardMaterial({
        color: '#888d96',
        map: mlok.map,
        bumpMap: mlok.bump,
        bumpScale: 0.0052,
        metalness: 0.52,
        roughness: 0.38,
        envMapIntensity: 0.9,
        vertexColors: true,
      }),
      rail: new THREE.MeshStandardMaterial({
        color: '#9ca0a8',
        map: picatinny.map,
        bumpMap: picatinny.bump,
        bumpScale: 0.0056,
        metalness: 0.62,
        roughness: 0.36,
        envMapIntensity: 0.92,
        vertexColors: true,
      }),
      knurledMetal: new THREE.MeshStandardMaterial({
        color: 0x45484f,
        map: brushed.map,
        bumpMap: knurl,
        bumpScale: 0.005,
        metalness: 0.68,
        roughness: 0.34,
        envMapIntensity: 0.98,
        vertexColors: true,
      }),
      darkMetal: new THREE.MeshStandardMaterial({
        color: 0x3e4147,
        map: brushed.map,
        bumpMap: brushed.bump,
        bumpScale: 0.0028,
        roughnessMap: brushed.roughness,
        metalness: 0.72,
        roughness: 0.3,
        envMapIntensity: 1.02,
        vertexColors: true,
      }),
      polymer: new THREE.MeshStandardMaterial({
        color: 0x32353b,
        bumpMap: stipple,
        bumpScale: 0.0042,
        metalness: 0.12,
        roughness: 0.64,
        envMapIntensity: 0.42,
        vertexColors: true,
      }),
      chrome: new THREE.MeshStandardMaterial({
        color: 0xdce0e5,
        map: brushed.map,
        bumpMap: brushed.bump,
        bumpScale: 0.002,
        metalness: 0.9,
        roughness: 0.16,
        envMapIntensity: 1.35,
        vertexColors: true,
      }),
      brass: new THREE.MeshStandardMaterial({
        color: 0xe8ba46,
        metalness: 0.8,
        roughness: 0.2,
        envMapIntensity: 1.28,
        vertexColors: true,
      }),
      glove: new THREE.MeshStandardMaterial({
        color: 0x2c3037,
        bumpMap: stipple,
        bumpScale: 0.0034,
        roughness: 0.74,
        metalness: 0.08,
        envMapIntensity: 0.32,
        vertexColors: true,
      }),
      knuckleArmor: new THREE.MeshStandardMaterial({
        color: 0x3a3f48,
        map: carbon.map,
        bumpMap: carbon.bump,
        bumpScale: 0.0036,
        metalness: 0.34,
        roughness: 0.36,
        envMapIntensity: 0.78,
        vertexColors: true,
      }),
      sleeve: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: sleeve.map,
        bumpMap: sleeve.bump,
        bumpScale: 0.0028,
        roughness: 0.84,
        metalness: 0.04,
        envMapIntensity: 0.3,
        vertexColors: true,
      }),
      cuff: new THREE.MeshStandardMaterial({
        color: this.currentTeam === TEAM.CT ? 0x22364d : 0x564834,
        roughness: 0.78,
        metalness: 0.06,
        envMapIntensity: 0.32,
        vertexColors: true,
      }),
      opticLens: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: this._getScopeLensTexture(),
        emissive: 0x0e6a92,
        emissiveIntensity: 0.72,
        metalness: 0.58,
        roughness: 0.08,
        envMapIntensity: 1.55,
      }),
      tritium: new THREE.MeshStandardMaterial({
        color: 0x164a2c,
        emissive: 0x38ff8c,
        emissiveIntensity: 2.2,
        roughness: 0.25,
      }),
    };
  }

  setLeftHanded(leftHanded) {
    this.leftHanded = Boolean(leftHanded);
    if (this.root) {
      this.root.scale.x = this.leftHanded ? -1 : 1;
    }
  }

  _clearWeaponGroup() {
    while (this.weaponGroup.children.length > 0) {
      const ch = this.weaponGroup.children[0];
      this.weaponGroup.remove(ch);
      ch.traverse((o) => {
        if (o.geometry) {
          o.geometry.dispose();
        }
        if (o.material) {
          if (Array.isArray(o.material)) {
            o.material.forEach((mat) => mat.dispose());
          } else {
            o.material.dispose();
          }
        }
      });
    }
    this.muzzleFlashMesh = null;
    this.muzzleFlashCore = null;
    this.c4LedMat = null;
    this.molotovFlameGroup = null;
    this.pumpForendMesh = null;
    this.knifeBladePivot = null;
    this.knifeSlashTrail = null;
    this.animParts = createAnimPartsState();
  }

  // =========================================================================
  // Sculpted Geometry Builders (Contoured Profiles, Lathes, Tubes, Capsules)
  // =========================================================================

  _scaleGeoUVs(geo, scaleU = 3.0, scaleV = scaleU) {
    const uv = geo.attributes.uv;
    if (!uv) {
      return geo;
    }
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * scaleU, uv.getY(i) * scaleV);
    }
    uv.needsUpdate = true;
    return geo;
  }

  _bakeVertexAO(geo, aoFn) {
    const pos = geo.attributes?.position;
    if (!pos) {
      return geo;
    }
    if (!geo.attributes.normal) {
      geo.computeVertexNormals();
    }
    const norm = geo.attributes.normal;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const nx = norm ? norm.getX(i) : 0;
      const ny = norm ? norm.getY(i) : 1;
      const nz = norm ? norm.getZ(i) : 0;
      const v = clamp01(aoFn(x, y, z, nx, ny, nz));
      colors[i * 3] = v;
      colors[i * 3 + 1] = v;
      colors[i * 3 + 2] = v;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
  }

  _ensureGroupVertexColors(group) {
    group.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry || !obj.geometry.attributes?.position) {
        return;
      }
      const mat = obj.material;
      const needsColors = Array.isArray(mat)
        ? mat.some((m) => m?.vertexColors)
        : Boolean(mat?.vertexColors);
      if (needsColors && !obj.geometry.attributes.color) {
        const count = obj.geometry.attributes.position.count;
        const colors = new Float32Array(count * 3);
        colors.fill(1.0);
        obj.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      }
    });
  }

  _buildShapeFromPoints(pts) {
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i];
      if (p.length === 4) {
        shape.quadraticCurveTo(p[0], p[1], p[2], p[3]);
      } else {
        shape.lineTo(p[0], p[1]);
      }
    }
    shape.closePath();
    return shape;
  }

  _buildHolePath(pts) {
    const path = new THREE.Path();
    path.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i];
      if (p.length === 4) {
        path.quadraticCurveTo(p[0], p[1], p[2], p[3]);
      } else {
        path.lineTo(p[0], p[1]);
      }
    }
    path.closePath();
    return path;
  }

  /**
   * Extrude a 2D side profile defined in weapon (z, y) coordinates symmetrically across weapon X.
   * Shape point (z, y) maps directly to weapon (0, y, z)!
   */
  _addSideProfile(parent, shapeOrPts, width, mat, opts = {}) {
    const shape = Array.isArray(shapeOrPts) ? this._buildShapeFromPoints(shapeOrPts) : shapeOrPts;
    const bevel = opts.bevel ?? Math.min(0.0045, width * 0.18);
    const bevelThickness = opts.bevelThickness ?? bevel;
    const bevelSize = opts.bevelSize ?? bevel;
    const innerDepth = Math.max(0.002, width - bevelThickness * 2);

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: innerDepth,
      bevelEnabled: bevel > 0,
      bevelThickness,
      bevelSize,
      bevelSegments: opts.bevelSegments ?? 2,
      curveSegments: opts.curveSegments ?? 10,
    });
    geo.translate(0, 0, -innerDepth * 0.5);
    geo.rotateY(-Math.PI / 2);
    this._scaleGeoUVs(geo, opts.uvScaleU ?? 3.2, opts.uvScaleV ?? opts.uvScaleU ?? 3.2);
    geo.computeVertexNormals();
    if (opts.aoFn) {
      this._bakeVertexAO(geo, opts.aoFn);
    } else {
      // Subtle grounded underside/edge crevice AO on sculpted machined profiles
      geo.computeBoundingBox();
      const bb = geo.boundingBox;
      const yMin = bb ? bb.min.y : -0.05;
      const ySpan = Math.max(0.01, bb ? bb.max.y - bb.min.y : 0.1);
      this._bakeVertexAO(geo, (x, y, z, nx, ny) => {
        const hNorm = clamp01((y - yMin) / ySpan);
        const under = 0.72 + 0.28 * smoothstep(0.0, 0.35, hNorm);
        const downFacing = 0.86 + 0.14 * clamp01(ny * 0.5 + 0.5);
        return under * downFacing;
      });
    }

    const mesh = new THREE.Mesh(geo, mat);
    if (opts.x || opts.y || opts.z) {
      mesh.position.set(opts.x || 0, opts.y || 0, opts.z || 0);
    }
    if (opts.rx || opts.ry || opts.rz) {
      mesh.rotation.set(opts.rx || 0, opts.ry || 0, opts.rz || 0);
    }
    parent.add(mesh);
    return mesh;
  }

  /**
   * Extrude a 2D cross-section defined in weapon (x, y) coordinates along weapon Z.
   */
  _addCrossSection(parent, shapeOrPts, length, cx, cy, cz, mat, opts = {}) {
    const shape = Array.isArray(shapeOrPts) ? this._buildShapeFromPoints(shapeOrPts) : shapeOrPts;
    const bevel = opts.bevel ?? 0.003;
    const innerLen = Math.max(0.004, length - bevel * 2);

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: innerLen,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: opts.bevelSize ?? bevel,
      bevelSegments: opts.bevelSegments ?? 2,
      curveSegments: opts.curveSegments ?? 8,
    });
    geo.translate(0, 0, -innerLen * 0.5);
    this._scaleGeoUVs(geo, opts.uvScaleU ?? 4.5, opts.uvScaleV ?? 4.5);
    geo.computeVertexNormals();
    if (opts.aoFn) {
      this._bakeVertexAO(geo, opts.aoFn);
    } else {
      geo.computeBoundingBox();
      const bb = geo.boundingBox;
      const yMin = bb ? bb.min.y : -0.03;
      const ySpan = Math.max(0.01, bb ? bb.max.y - bb.min.y : 0.06);
      this._bakeVertexAO(geo, (x, y, z, nx, ny) => {
        const hNorm = clamp01((y - yMin) / ySpan);
        const under = 0.74 + 0.26 * smoothstep(0.0, 0.36, hNorm);
        const downFacing = 0.86 + 0.14 * clamp01(ny * 0.5 + 0.5);
        return under * downFacing;
      });
    }

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(cx, cy, cz);
    if (opts.rx || opts.ry || opts.rz) {
      mesh.rotation.set(opts.rx || 0, opts.ry || 0, opts.rz || 0);
    }
    parent.add(mesh);
    return mesh;
  }

  /**
   * Revolve [radius, zCoord] pairs (increasing zCoord from muzzle to rear) around Z axis
   * using split-face crisp bevel bands (sharp chamfer normals across corners > 26 deg instead
   * of pillowy averaged normals!) plus automatic recessed-groove & underside vertex AO!
   */
  _addCrispLatheZ(parent, rzPairs, cx, cy, mat, segs = 20, opts = {}) {
    const nPts = rzPairs.length;
    if (nPts < 2) {
      return null;
    }

    // Compute per-segment 2D outward radial-axial normals (nr, nz)
    const segNorms = [];
    for (let k = 0; k < nPts - 1; k++) {
      const dr = Math.max(0.0004, rzPairs[k + 1][0]) - Math.max(0.0004, rzPairs[k][0]);
      const dz = rzPairs[k + 1][1] - rzPairs[k][1];
      const len = Math.hypot(dr, dz) || 1;
      segNorms.push([dz / len, -dr / len]);
    }

    const creaseCos = Math.cos(((opts.creaseDeg ?? 26) * Math.PI) / 180);
    const uvScaleU = opts.uvScaleU ?? 1;
    const uvScaleV = opts.uvScaleV ?? 1;

    // Precompute cumulative arc length for clean non-stretched V coordinates
    const arcLen = [0];
    for (let k = 0; k < nPts - 1; k++) {
      const dr = rzPairs[k + 1][0] - rzPairs[k][0];
      const dz = rzPairs[k + 1][1] - rzPairs[k][1];
      arcLen.push(arcLen[k] + Math.hypot(dr, dz));
    }
    const totalArc = Math.max(1e-4, arcLen[nPts - 1]);

    // Precompute radial concavity AO per profile point (darkens recessed flutes, collars & baffle grooves!)
    const pointAO = rzPairs.map(([r], idx) => {
      const rPrev = idx > 0 ? rzPairs[idx - 1][0] : r;
      const rNext = idx < nPts - 1 ? rzPairs[idx + 1][0] : r;
      const neighborMax = Math.max(rPrev, rNext);
      const recess = Math.max(0, neighborMax - r);
      return clamp01(1.0 - Math.min(0.46, recess * 42.0));
    });

    const positions = [];
    const normals = [];
    const uvs = [];
    const colors = [];
    const indices = [];

    for (let k = 0; k < nPts - 1; k++) {
      const r0 = Math.max(0.0004, rzPairs[k][0]);
      const z0 = rzPairs[k][1];
      const r1 = Math.max(0.0004, rzPairs[k + 1][0]);
      const z1 = rzPairs[k + 1][1];
      if (Math.hypot(r1 - r0, z1 - z0) < 1e-6) {
        continue;
      }

      const [nrK, nzK] = segNorms[k];

      // Start vertex normal: split sharply if angle vs previous band exceeds crease threshold!
      let nr0 = nrK;
      let nz0 = nzK;
      if (k > 0) {
        const [nrP, nzP] = segNorms[k - 1];
        if (nrP * nrK + nzP * nzK >= creaseCos) {
          const sx = nrP + nrK;
          const sz = nzP + nzK;
          const sl = Math.hypot(sx, sz) || 1;
          nr0 = sx / sl;
          nz0 = sz / sl;
        }
      }

      // End vertex normal: split sharply if angle vs next band exceeds crease threshold!
      let nr1 = nrK;
      let nz1 = nzK;
      if (k < nPts - 2) {
        const [nrN, nzN] = segNorms[k + 1];
        if (nrN * nrK + nzN * nzK >= creaseCos) {
          const sx = nrN + nrK;
          const sz = nzN + nzK;
          const sl = Math.hypot(sx, sz) || 1;
          nr1 = sx / sl;
          nz1 = sz / sl;
        }
      }

      const v0 = (arcLen[k] / totalArc) * uvScaleV;
      const v1 = (arcLen[k + 1] / totalArc) * uvScaleV;
      const ao0Base = pointAO[k];
      const ao1Base = pointAO[k + 1];
      const baseVertex = positions.length / 3;

      for (let j = 0; j <= segs; j++) {
        const u = j / segs;
        const a = u * Math.PI * 2;
        const cosA = Math.cos(a);
        const sinA = Math.sin(a);
        const underAO = 0.8 + 0.2 * clamp01(sinA * 0.5 + 0.5);

        const c0 = opts.aoFn
          ? clamp01(opts.aoFn(r0 * cosA, r0 * sinA, z0, nr0 * cosA, nr0 * sinA, nz0))
          : clamp01(ao0Base * underAO);
        const c1 = opts.aoFn
          ? clamp01(opts.aoFn(r1 * cosA, r1 * sinA, z1, nr1 * cosA, nr1 * sinA, nz1))
          : clamp01(ao1Base * underAO);

        // Ring 0 vertex
        positions.push(r0 * cosA, r0 * sinA, z0);
        normals.push(nr0 * cosA, nr0 * sinA, nz0);
        uvs.push(u * uvScaleU, v0);
        colors.push(c0, c0, c0);

        // Ring 1 vertex
        positions.push(r1 * cosA, r1 * sinA, z1);
        normals.push(nr1 * cosA, nr1 * sinA, nz1);
        uvs.push(u * uvScaleU, v1);
        colors.push(c1, c1, c1);
      }

      for (let j = 0; j < segs; j++) {
        const i00 = baseVertex + j * 2;
        const i01 = i00 + 1;
        const i10 = i00 + 2;
        const i11 = i00 + 3;
        indices.push(i00, i10, i11);
        indices.push(i00, i11, i01);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(cx, cy, opts.z || 0);
    if (opts.rx || opts.ry || opts.rz) {
      mesh.rotation.set(opts.rx || 0, opts.ry || 0, opts.rz || 0);
    }
    if (opts.sx || opts.sy || opts.sz) {
      mesh.scale.set(opts.sx ?? 1, opts.sy ?? 1, opts.sz ?? 1);
    }
    parent.add(mesh);
    return mesh;
  }

  /**
   * Revolve [radius, zCoord] pairs around Z axis (delegates to split-face crisp bevel builder
   * so all barrels, suppressors, muzzle brakes, collars & scope tubes catch razor-sharp specular lines!).
   */
  _addLatheZ(parent, rzPairs, cx, cy, mat, segs = 18, opts = {}) {
    return this._addCrispLatheZ(parent, rzPairs, cx, cy, mat, segs, opts);
  }

  /**
   * Smooth curved 3D TubeGeometry along control points.
   */
  _addTube(parent, pts, radius, mat, tubularSegs = 14, radialSegs = 8) {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    const geo = new THREE.TubeGeometry(curve, tubularSegs, radius, radialSegs, false);
    const mesh = new THREE.Mesh(geo, mat);
    parent.add(mesh);
    return mesh;
  }

  /**
   * Smooth organic CapsuleGeometry connecting startVec -> endVec (rounded caps, zero box edges!).
   */
  _addCapsule(parent, startVec, endVec, radius, mat, opts = {}) {
    const dir = new THREE.Vector3().subVectors(endVec, startVec);
    const totalLen = dir.length();
    const cylLen = Math.max(0.001, totalLen - radius * 2);
    const mid = new THREE.Vector3().addVectors(startVec, endVec).multiplyScalar(0.5);
    const geo = new THREE.CapsuleGeometry(radius, cylLen, opts.capSegs ?? 6, opts.radSegs ?? 12);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(mid);
    if (totalLen > 0.0001) {
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    }
    if (opts.sx || opts.sy || opts.sz) {
      mesh.scale.set(opts.sx ?? 1, opts.sy ?? 1, opts.sz ?? 1);
    }
    parent.add(mesh);
    return mesh;
  }

  /**
   * Single-mesh machined Picatinny top rail using beveled trapezoidal extrusion + slotted PBR map.
   */
  _addPicatinnyRail(parent, x, y, zStart, zEnd, width, mats) {
    const len = Math.abs(zEnd - zStart);
    const zMid = (zStart + zEnd) * 0.5;
    const hw = width * 0.5;
    const bw = hw * 0.72;
    const h = 0.0095;
    const railCross = [
      [-bw, 0],
      [bw, 0],
      [hw, h * 0.55],
      [hw, h],
      [-hw, h],
      [-hw, h * 0.55],
    ];
    return this._addCrossSection(parent, railCross, len, x, y, zMid, mats.rail, {
      bevel: 0.0012,
      bevelSegments: 1,
      uvScaleU: 2.0,
      uvScaleV: Math.max(1.5, len * 8.5),
      aoFn: (vx, vy) => {
        // Darken rail base neck & recessed center groove channel
        const baseShadow = 0.56 + 0.44 * smoothstep(0.0, h * 0.85, vy);
        const centerGroove = 0.8 + 0.2 * smoothstep(0.002, hw * 0.55, Math.abs(vx));
        return baseShadow * centerGroove;
      },
    });
  }

  /**
   * Smooth curved TubeGeometry trigger guard + curved trigger shoe with baked trigger-well AO.
   */
  _addTriggerAssembly(parent, x, y, z, mats) {
    const guard = this._addTube(
      parent,
      [
        [x, y, z + 0.028],
        [x, y - 0.026, z + 0.02],
        [x, y - 0.03, z - 0.006],
        [x, y - 0.024, z - 0.026],
        [x, y, z - 0.034],
      ],
      0.0042,
      mats.darkMetal,
      12,
      7
    );
    this._bakeVertexAO(guard.geometry, (vx, vy) => 0.48 + 0.44 * smoothstep(y, y - 0.03, vy));

    const trigger = this._addTube(
      parent,
      [
        [x, y - 0.002, z + 0.006],
        [x, y - 0.013, z + 0.001],
        [x, y - 0.022, z + 0.007],
      ],
      0.0032,
      mats.chrome,
      7,
      6
    );
    this._bakeVertexAO(trigger.geometry, (vx, vy) => 0.52 + 0.46 * smoothstep(y, y - 0.022, vy));
  }

  /**
   * Sleek arched beveled holographic reflex optic (smooth rounded dome hood, curved lens aperture,
   * low-profile QD base, side elevation/windage micrometer dials, and HDR emissive reticle > 1.8!).
   */
  _addHoloSight(parent, x, y, z, mats, reticleColor = '#00f5ff', compact = false) {
    const s = compact ? 0.8 : 1.0;
    const sight = new THREE.Group();
    sight.position.set(x, y, z);

    const hw = 0.022 * s;
    const hh = 0.044 * s;
    const archCenterY = hh * 0.56;
    const archRx = hw * 0.98;
    const archRy = hh * 0.44;

    // Low-profile sculpted chamfered QD rail base
    this._addCrossSection(
      sight,
      [
        [-hw * 0.92, 0],
        [hw * 0.92, 0],
        [hw * 1.04, hh * 0.14],
        [hw * 0.98, hh * 0.28],
        [-hw * 0.98, hh * 0.28],
        [-hw * 1.04, hh * 0.14],
      ],
      0.068 * s,
      0,
      0,
      -0.005 * s,
      mats.darkMetal,
      {
        bevel: 0.002 * s,
        bevelSegments: 2,
        uvScaleU: 5.0,
        aoFn: (vx, vy) => 0.56 + 0.44 * smoothstep(0, hh * 0.26, vy),
      }
    );

    // Smooth curved semi-elliptical protective hood arch with curved lens aperture cutout (ZERO boxy square!)
    const hoodShape = new THREE.Shape();
    hoodShape.moveTo(-hw * 0.96, hh * 0.2);
    hoodShape.lineTo(hw * 0.96, hh * 0.2);
    hoodShape.lineTo(hw * 1.0, archCenterY);
    const outerArcSteps = 14;
    for (let i = 1; i <= outerArcSteps; i++) {
      const a = (i / outerArcSteps) * Math.PI;
      hoodShape.lineTo(Math.cos(a) * archRx, archCenterY + Math.sin(a) * archRy);
    }
    hoodShape.lineTo(-hw * 0.96, hh * 0.2);
    hoodShape.closePath();

    // Smoothly arched inner optical window hole
    const iw = hw * 0.74;
    const innerHole = new THREE.Path();
    innerHole.moveTo(-iw, hh * 0.34);
    innerHole.lineTo(-iw, archCenterY);
    for (let i = outerArcSteps - 1; i >= 1; i--) {
      const a = (i / outerArcSteps) * Math.PI;
      innerHole.lineTo(Math.cos(a) * iw, archCenterY + Math.sin(a) * (archRy * 0.72));
    }
    innerHole.lineTo(iw, archCenterY);
    innerHole.lineTo(iw, hh * 0.34);
    innerHole.quadraticCurveTo(0, hh * 0.29, -iw, hh * 0.34);
    innerHole.closePath();
    hoodShape.holes.push(innerHole);

    this._addCrossSection(sight, hoodShape, 0.052 * s, 0, 0, -0.002 * s, mats.darkMetal, {
      bevel: 0.0026 * s,
      bevelSegments: 3,
      curveSegments: 12,
      uvScaleU: 5.0,
      aoFn: (vx, vy, vz) => {
        const innerCavity =
          0.68 + 0.32 * smoothstep(iw * 0.85, hw, Math.hypot(vx, Math.max(0, vy - archCenterY)));
        const baseAO = 0.62 + 0.38 * smoothstep(hh * 0.18, hh * 0.45, vy);
        const zDepth = 0.86 + 0.14 * smoothstep(0.0, 0.025 * s, Math.abs(vz));
        return innerCavity * baseAO * zDepth;
      },
    });

    // Sleek sloped forward battery/emitter cowling blending into base
    this._addSideProfile(
      sight,
      [
        [-0.044 * s, hh * 0.12],
        [-0.022 * s, hh * 0.12],
        [-0.022 * s, hh * 0.34],
        [-0.038 * s, hh * 0.3],
        [-0.046 * s, hh * 0.2],
      ],
      hw * 1.48,
      mats.accent,
      { bevel: 0.0022 * s, bevelSegments: 2, uvScaleU: 5.5 }
    );

    // Split-face knurled side windage dial + top-right elevation turret cap
    this._addCrispLatheZ(
      sight,
      [
        [0.0042 * s, 0],
        [0.0056 * s, 0.0015 * s],
        [0.0056 * s, 0.0055 * s],
        [0.0045 * s, 0.0068 * s],
        [0.0004, 0.0068 * s],
      ],
      hw * 0.94,
      hh * 0.46,
      mats.knurledMetal,
      12,
      { z: -0.004 * s, ry: Math.PI / 2 }
    );

    // HDR Glowing holographic reticle glass pane (emissiveIntensity > 1.8 for Karis HDR Bloom!)
    const reticleTex = this._getHoloReticleTexture(reticleColor);
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x000000,
      map: reticleTex,
      emissive: new THREE.Color(reticleColor),
      emissiveMap: reticleTex,
      emissiveIntensity: 2.35,
      roughness: 1.0,
      metalness: 0.0,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const glass = new THREE.Mesh(new THREE.CircleGeometry(iw * 0.95, 18), glassMat);
    glass.position.set(0, archCenterY - 0.0015 * s, -0.002 * s);
    glass.scale.set(1.0, 0.82, 1.0);
    sight.add(glass);

    parent.add(sight);
    return sight;
  }

  /**
   * Split-face crisp-beveled telescopic sniper scope with chamfered objective & ocular bells,
   * machined magnification throw ring, crisp knurled turrets, dual mounting rings with underside AO,
   * and AR-coated reflective glass lenses catching real map-captured IBL!
   */
  _addSniperScope(parent, y, zCenter, mats, heavy = true) {
    const scope = new THREE.Group();
    scope.position.set(0, y, zCenter);
    const len = heavy ? 0.35 : 0.3;
    const objR = heavy ? 0.0315 : 0.027;
    const eyeR = heavy ? 0.026 : 0.0232;
    const tubeR = heavy ? 0.0185 : 0.0165;

    // Split-face crisp bevel profile: explicit 45-degree chamfer rings at bells, turret block & mag ring!
    const scopeProfile = [
      [objR * 0.85, -len * 0.58],
      [objR * 0.96, -len * 0.58],
      [objR, -len * 0.568], // sharp objective front chamfer catching HDR rim glint
      [objR, -len * 0.41],
      [objR * 0.96, -len * 0.398], // sunshade joint bevel ring
      [objR * 0.98, -len * 0.388],
      [objR * 0.95, -len * 0.355],
      [tubeR + 0.0015, -len * 0.245],
      [tubeR, -len * 0.232],
      [tubeR, -len * 0.072],
      [tubeR + 0.0038, -len * 0.058], // crisp chamfered central turret saddle
      [tubeR + 0.0048, -len * 0.048],
      [tubeR + 0.0048, len * 0.048],
      [tubeR + 0.0038, len * 0.058],
      [tubeR, len * 0.072],
      [tubeR, len * 0.21],
      [tubeR + 0.0042, len * 0.22], // crisp split-face magnification ring front chamfer
      [tubeR + 0.0056, len * 0.232],
      [tubeR + 0.0056, len * 0.278],
      [tubeR + 0.0042, len * 0.29],
      [eyeR * 0.92, len * 0.345],
      [eyeR * 0.96, len * 0.365],
      [eyeR, len * 0.378], // ocular bell bevel collar
      [eyeR, len * 0.528],
      [eyeR * 0.95, len * 0.54], // ocular eyepiece rear chamfer
      [eyeR * 0.84, len * 0.54],
    ];
    this._addCrispLatheZ(scope, scopeProfile, 0, 0, mats.darkMetal, 24, {
      uvScaleU: 2,
      uvScaleV: 3,
      creaseDeg: 24,
    });

    // Crisp anodized accent bevel rings framing objective collar & eyepiece diopter
    for (const [rr, zz, w] of [
      [objR + 0.0012, -len * 0.402, 0.006],
      [eyeR + 0.001, len * 0.392, 0.005],
    ]) {
      this._addCrispLatheZ(
        scope,
        [
          [rr - 0.0016, zz - w * 0.5],
          [rr, zz - w * 0.32],
          [rr, zz + w * 0.32],
          [rr - 0.0016, zz + w * 0.5],
        ],
        0,
        0,
        mats.chrome,
        24,
        { creaseDeg: 20 }
      );
    }

    // Dual sculpted scope mounting rings with baked underside & rail-clamp AO
    const ringProfile = [
      [-0.014, -0.044],
      [0.014, -0.044],
      [0.016, -0.026],
      [tubeR + 0.0055, -0.006],
      [tubeR + 0.0055, 0.006],
      [0.014, tubeR + 0.0055],
      [-0.014, tubeR + 0.0055],
      [-(tubeR + 0.0055), 0.006],
      [-(tubeR + 0.0055), -0.006],
      [-0.016, -0.026],
    ];
    for (const rz of [-0.068, 0.064]) {
      this._addCrossSection(scope, ringProfile, 0.018, 0, 0, rz, mats.accent, {
        bevel: 0.002,
        bevelSegments: 2,
        aoFn: (vx, vy) => 0.52 + 0.48 * smoothstep(-0.044, 0.018, vy),
      });
    }

    // Split-face crisp-beveled knurled elevation, windage & parallax turrets
    const turretRz = [
      [0.0105, 0],
      [0.0128, 0.002],
      [0.0128, 0.005],
      [0.0114, 0.0065],
      [0.0128, 0.008],
      [0.0128, 0.0205],
      [0.0104, 0.0235],
      [0.0004, 0.0235],
    ];
    this._addCrispLatheZ(scope, turretRz, 0, tubeR + 0.002, mats.knurledMetal, 16, {
      rx: -Math.PI / 2,
      creaseDeg: 22,
    });
    this._addCrispLatheZ(scope, turretRz, tubeR + 0.002, 0, mats.knurledMetal, 16, {
      ry: Math.PI / 2,
      creaseDeg: 22,
    });
    this._addCrispLatheZ(scope, turretRz, -(tubeR + 0.002), 0, mats.knurledMetal, 16, {
      ry: -Math.PI / 2,
      sx: 0.85,
      sy: 0.85,
      sz: 0.72,
      creaseDeg: 22,
    });

    // Anti-reflective coated rear & front lenses reflecting real map IBL
    const rearLens = new THREE.Mesh(new THREE.CircleGeometry(eyeR * 0.84, 20), mats.opticLens);
    rearLens.position.set(0, 0, len * 0.542);
    scope.add(rearLens);
    const frontLens = new THREE.Mesh(new THREE.CircleGeometry(objR * 0.86, 20), mats.opticLens);
    frontLens.rotation.y = Math.PI;
    frontLens.position.set(0, 0, -len * 0.582);
    scope.add(frontLens);

    parent.add(scope);
    return scope;
  }

  /**
   * Vertex-sculpted anatomical gloved hands & contoured forearms/sleeves with organic cloth folds,
   * 4 individually sculpted carbon knuckle pads, articulated thumb & individual fingers, crisp
   * split-face diver watch bezel, and baked wrist/palm-to-grip vertex AO.
   */
  _addHands(g, mats, pose = 'rifle', leftHandZ = -0.32) {
    // Helper: vertex-sculpted anatomical forearm with natural brachioradialis taper & cloth creases
    const buildContouredForearm = (parent, wristVec, elbowVec, hasWatch) => {
      const dir = new THREE.Vector3().subVectors(elbowVec, wristVec);
      const len = dir.length();
      const armUnit = dir.clone().normalize();
      const armQuat = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        armUnit
      );

      // Sculpted organic forearm sleeve (zero repetitive lathe rings; real brachioradialis + cloth folds!)
      const radSegs = 20;
      const lenSegs = 16;
      const sleevePos = [];
      const sleeveUvs = [];
      const sleeveIdx = [];
      const cols = radSegs + 1;
      for (let iy = 0; iy <= lenSegs; iy++) {
        const v = iy / lenSegs;
        const y = THREE.MathUtils.lerp(0.042, len, v);
        // Anatomical radius profile: slender wrist -> fuller mid-forearm muscle -> elbow sleeve
        const baseR =
          0.032 +
          0.015 * smoothstep(0.0, 0.35, v) +
          0.01 * smoothstep(0.35, 1.0, v) +
          0.003 * Math.sin(v * Math.PI);
        for (let ix = 0; ix <= radSegs; ix++) {
          const u = ix / radSegs;
          const a = u * Math.PI * 2;
          const sinA = Math.sin(a);
          const cosA = Math.cos(a);
          // Organic diagonal combat-shirt folds along forearm
          const fold1 = Math.sin(v * 14.0 + sinA * 2.4 - cosA * 1.6) * 0.0022;
          const fold2 = Math.cos(v * 23.0 - sinA * 3.1) * 0.0011;
          const foldMask = smoothstep(0.04, 0.2, v);
          const muscle = 1.0 + 0.07 * Math.sin(v * Math.PI * 0.85) * Math.max(0, cosA);
          const rx = (baseR * 1.09 + (fold1 + fold2) * foldMask) * muscle;
          const rz = baseR * 0.87 + (fold1 + fold2) * foldMask;
          sleevePos.push(sinA * rx, y, cosA * rz);
          sleeveUvs.push(u * 2.0, v * 2.8);
        }
      }
      for (let iy = 0; iy < lenSegs; iy++) {
        for (let ix = 0; ix < radSegs; ix++) {
          const a = iy * cols + ix;
          const b = a + 1;
          const c = (iy + 1) * cols + ix;
          const d = c + 1;
          sleeveIdx.push(a, b, d);
          sleeveIdx.push(a, d, c);
        }
      }
      const sleeveGeo = new THREE.BufferGeometry();
      sleeveGeo.setAttribute('position', new THREE.Float32BufferAttribute(sleevePos, 3));
      sleeveGeo.setAttribute('uv', new THREE.Float32BufferAttribute(sleeveUvs, 2));
      sleeveGeo.setIndex(sleeveIdx);
      sleeveGeo.computeVertexNormals();
      this._bakeVertexAO(sleeveGeo, (x, y, z, nx, ny, nz) => {
        const cuffEdgeAO = 0.56 + 0.44 * smoothstep(0.042, 0.105, y);
        const underAO = 0.78 + 0.22 * clamp01(nz * 0.5 + 0.5);
        return cuffEdgeAO * underAO;
      });
      const sleeveMesh = new THREE.Mesh(sleeveGeo, mats.sleeve);
      sleeveMesh.position.copy(wristVec);
      sleeveMesh.quaternion.copy(armQuat);
      parent.add(sleeveMesh);

      // Molded rolled tactical cuff stepping cleanly over sleeve seam with baked wrist-crease AO
      const cuffPts = [
        new THREE.Vector2(0.029, -0.008),
        new THREE.Vector2(0.0375, 0.006),
        new THREE.Vector2(0.0405, 0.026),
        new THREE.Vector2(0.0412, 0.05),
        new THREE.Vector2(0.0355, 0.056),
      ];
      const cuffGeo = new THREE.LatheGeometry(cuffPts, 18);
      cuffGeo.computeVertexNormals();
      this._bakeVertexAO(cuffGeo, (x, y) => 0.54 + 0.46 * smoothstep(-0.008, 0.032, y));
      const cuffMesh = new THREE.Mesh(cuffGeo, mats.cuff);
      cuffMesh.position.copy(wristVec);
      cuffMesh.quaternion.copy(armQuat);
      cuffMesh.scale.set(1.08, 1, 0.9);
      parent.add(cuffMesh);

      if (hasWatch) {
        const watchCenter = wristVec.clone().lerp(elbowVec, 0.05);
        const watchUp = new THREE.Vector3(-0.32, 0.92, -0.18).normalize();
        watchUp.addScaledVector(armUnit, -watchUp.dot(armUnit)).normalize();
        const watchGroup = new THREE.Group();
        watchGroup.position.copy(watchCenter).addScaledVector(watchUp, 0.0365);
        watchGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), watchUp);

        // Split-face crisp beveled tactical diver watch bezel
        this._addCrispLatheZ(
          watchGroup,
          [
            [0.0154, 0],
            [0.016, 0.0018],
            [0.016, 0.0042],
            [0.0138, 0.006],
            [0.0114, 0.006],
            [0.0114, 0.0045],
          ],
          0,
          0,
          mats.darkMetal,
          20,
          { rx: -Math.PI / 2, creaseDeg: 22 }
        );

        const dialMat = new THREE.MeshStandardMaterial({
          map: this._getWatchFaceTexture(),
          color: 0xffffff,
          emissive: 0x164452,
          emissiveIntensity: 0.45,
          roughness: 0.24,
          metalness: 0.22,
          envMapIntensity: 1.4,
        });
        const dial = new THREE.Mesh(new THREE.CircleGeometry(0.0114, 18), dialMat);
        dial.rotation.x = -Math.PI / 2;
        dial.position.y = 0.0052;
        watchGroup.add(dial);
        parent.add(watchGroup);
      }
    };

    // Helper: sculpted glove capsule with hand-to-grip seam vertex AO
    const addGlovePart = (parent, p0, p1, r, mat, opts = {}) => {
      const m = this._addCapsule(parent, p0, p1, r, mat, {
        capSegs: 6,
        radSegs: 12,
        ...opts,
      });
      this._bakeVertexAO(m.geometry, (x, y, z, nx, ny) => {
        const seam = opts.innerAO ?? 0.64;
        return seam + (1.0 - seam) * clamp01(ny * 0.45 + 0.58);
      });
      return m;
    };

    // Helper: sleek low-profile molded carbon knuckle pad nestled cleanly across glove MCP arch
    const addKnucklePad = (parent, x, y, z, rx = 0, ry = 0, rz = 0, scale = 1.0) => {
      const geo = new THREE.SphereGeometry(0.0068 * scale, 10, 8);
      geo.scale(1.18, 0.44, 0.96);
      this._bakeVertexAO(geo, (vx, vy) => 0.58 + 0.42 * clamp01(vy / (0.0036 * scale) + 0.65));
      const pad = new THREE.Mesh(geo, mats.knuckleArmor);
      pad.position.set(x, y, z);
      pad.rotation.set(rx, ry, rz);
      parent.add(pad);
      return pad;
    };

    // ----- RIGHT TRIGGER HAND -----
    const rightArm = new THREE.Group();
    if (pose === 'knife') {
      rightArm.position.set(0.014, -0.058, 0.028);
    } else if (pose === 'grenade') {
      rightArm.position.set(0.01, -0.048, -0.01);
    } else if (pose === 'c4') {
      rightArm.position.set(0.085, -0.055, -0.07);
    } else if (pose === 'pistol') {
      rightArm.position.set(0.004, -0.062, -0.004);
    } else {
      rightArm.position.set(0.008, -0.072, 0.014);
    }

    const rWrist = new THREE.Vector3(0.006, -0.008, 0.026);
    const rElbow = new THREE.Vector3(0.28, -0.29, 0.68);
    buildContouredForearm(rightArm, rWrist, rElbow, false);

    // Sculpted anatomical metacarpal palm + thenar thumb-webbing pad (with palm/grip seam AO)
    addGlovePart(
      rightArm,
      new THREE.Vector3(0.005, -0.007, 0.032),
      new THREE.Vector3(-0.003, 0.014, -0.022),
      0.0275,
      mats.glove,
      { sx: 0.98, sz: 0.84, innerAO: 0.52 }
    );
    addGlovePart(
      rightArm,
      new THREE.Vector3(-0.012, 0.002, 0.022),
      new THREE.Vector3(-0.022, 0.016, -0.004),
      0.016,
      mats.glove,
      { innerAO: 0.56 }
    );
    // 4 Individually articulated beveled carbon knuckle pads across MCP arch
    const rKnuckles = [
      [0.019, 0.024, -0.022, 1.05],
      [0.006, 0.028, -0.02, 1.08],
      [-0.006, 0.027, -0.016, 1.0],
      [-0.017, 0.023, -0.012, 0.9],
    ];
    for (const [kx, ky, kz, ks] of rKnuckles) {
      addKnucklePad(rightArm, kx, ky, kz, 0.18, -0.15, 0, ks);
    }
    // 2-segment articulated wrapped thumb (proximal + distal phalanx)
    addGlovePart(
      rightArm,
      new THREE.Vector3(-0.02, 0.014, 0.012),
      new THREE.Vector3(-0.026, 0.028, -0.014),
      0.0112,
      mats.glove,
      { innerAO: 0.56 }
    );
    addGlovePart(
      rightArm,
      new THREE.Vector3(-0.026, 0.028, -0.014),
      new THREE.Vector3(-0.021, 0.032, -0.036),
      0.0098,
      mats.glove,
      { innerAO: 0.62 }
    );
    // 3 Individually articulated curled grip fingers (middle, ring, pinky) wrapping pistol grip
    const rFingers = [
      [0.016, 0.004, -0.024, -0.02, -0.002, -0.028, 0.0096],
      [0.014, -0.009, -0.022, -0.02, -0.015, -0.026, 0.009],
      [0.011, -0.021, -0.019, -0.017, -0.025, -0.022, 0.008],
    ];
    for (const [x0, y0, z0, x1, y1, z1, fr] of rFingers) {
      addGlovePart(
        rightArm,
        new THREE.Vector3(x0, y0, z0),
        new THREE.Vector3(x1, y1, z1),
        fr,
        mats.glove,
        { innerAO: 0.48 }
      );
    }
    // Articulated 2-segment trigger index finger (for firearms)
    if (pose === 'rifle' || pose === 'pistol') {
      addGlovePart(
        rightArm,
        new THREE.Vector3(0.023, 0.018, -0.016),
        new THREE.Vector3(0.02, 0.023, -0.044),
        0.0086,
        mats.glove,
        { innerAO: 0.6 }
      );
      addGlovePart(
        rightArm,
        new THREE.Vector3(0.02, 0.023, -0.044),
        new THREE.Vector3(0.012, 0.022, -0.068),
        0.0076,
        mats.glove,
        { innerAO: 0.58 }
      );
    }

    g.add(rightArm);
    this.animParts.rightHand = rightArm;
    this.animParts.rightHandRestPos = rightArm.position.clone();
    this.animParts.rightHandRestRot = rightArm.rotation.clone();

    if (pose === 'knife') {
      return { rightHand: rightArm, leftHand: null };
    }

    // ----- LEFT SUPPORT HAND -----
    const leftArm = new THREE.Group();
    if (pose === 'pistol') {
      leftArm.position.set(-0.024, -0.082, -0.016);
    } else if (pose === 'c4') {
      leftArm.position.set(-0.088, -0.055, -0.07);
    } else if (pose === 'grenade') {
      leftArm.position.set(-0.092, -0.078, -0.05);
    } else {
      leftArm.position.set(-0.014, -0.054, leftHandZ);
    }

    const lWrist = new THREE.Vector3(-0.01, -0.006, 0.026);
    const lElbow =
      pose === 'c4'
        ? new THREE.Vector3(-0.26, -0.3, 0.68)
        : pose === 'pistol'
          ? new THREE.Vector3(-0.38, -0.31, 0.64)
          : new THREE.Vector3(-0.4, -0.32, 0.84);
    buildContouredForearm(leftArm, lWrist, lElbow, true);

    // Sculpted cupped support palm + thumb webbing cradling handguard underside
    addGlovePart(
      leftArm,
      new THREE.Vector3(-0.006, -0.004, 0.026),
      new THREE.Vector3(0.01, 0.005, -0.028),
      0.0265,
      mats.glove,
      { sx: 1.04, sz: 0.82, innerAO: 0.5 }
    );
    // 4 Individually sculpted beveled carbon knuckle pads along outer left hand
    const lKnuckles = [
      [-0.022, 0.015, -0.02, 1.04],
      [-0.024, 0.011, -0.008, 1.05],
      [-0.024, 0.006, 0.004, 0.96],
      [-0.022, 0.001, 0.014, 0.88],
    ];
    for (const [kx, ky, kz, ks] of lKnuckles) {
      addKnucklePad(leftArm, kx, ky, kz, 0, 0, 0.85, ks);
    }
    // 2-segment articulated support thumb tucked naturally along upper-left side of handguard
    addGlovePart(
      leftArm,
      new THREE.Vector3(-0.018, 0.013, 0.008),
      new THREE.Vector3(-0.016, 0.021, -0.016),
      0.0102,
      mats.glove,
      { innerAO: 0.56 }
    );
    addGlovePart(
      leftArm,
      new THREE.Vector3(-0.016, 0.021, -0.016),
      new THREE.Vector3(-0.012, 0.024, -0.04),
      0.009,
      mats.glove,
      { innerAO: 0.62 }
    );
    // 3 Individually articulated curled support fingers cradling right underside of handguard
    const lFingers = [
      [0.006, -0.005, -0.028, 0.028, 0.016, -0.028, 0.0094],
      [0.005, -0.007, -0.014, 0.027, 0.014, -0.014, 0.0092],
      [0.004, -0.009, -0.001, 0.025, 0.01, -0.001, 0.0085],
    ];
    for (const [x0, y0, z0, x1, y1, z1, fr] of lFingers) {
      addGlovePart(
        leftArm,
        new THREE.Vector3(x0, y0, z0),
        new THREE.Vector3(x1, y1, z1),
        fr,
        mats.glove,
        { innerAO: 0.48 }
      );
    }

    g.add(leftArm);
    this.animParts.leftHand = leftArm;
    this.animParts.leftHandRestPos = leftArm.position.clone();
    this.animParts.leftHandRestRot = leftArm.rotation.clone();

    return { rightHand: rightArm, leftHand: leftArm };
  }

  _registerAnimPart(key, obj) {
    this.animParts[key] = obj;
    this.animParts[`${key}RestPos`] = obj.position.clone();
    this.animParts[`${key}RestRot`] = obj.rotation.clone();
  }

  /**
   * Volumetric layered HDR additive muzzle flash (emissiveIntensity > 3.5 core!) driving Karis HDR Bloom
   */
  _addMuzzleFlash(g, zPos, yPos = 0.028) {
    const flashGroup = new THREE.Group();

    const outerMat = new THREE.MeshStandardMaterial({
      color: 0x000000,
      emissive: 0xff8c1e,
      emissiveIntensity: 2.5,
      roughness: 1.0,
      metalness: 0.0,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const midMat = new THREE.MeshStandardMaterial({
      color: 0x000000,
      emissive: 0xffd24c,
      emissiveIntensity: 3.8,
      roughness: 1.0,
      metalness: 0.0,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x000000,
      emissive: 0xfff8dc,
      emissiveIntensity: 5.2,
      roughness: 1.0,
      metalness: 0.0,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const forwardCone = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.22, 6), outerMat);
    forwardCone.rotation.x = -Math.PI / 2;
    forwardCone.position.z = -0.11;
    flashGroup.add(forwardCone);

    const innerCone = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.14, 6), midMat);
    innerCone.rotation.x = -Math.PI / 2;
    innerCone.position.z = -0.065;
    flashGroup.add(innerCone);

    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const petal = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.11, 5), midMat);
      petal.rotation.z = a;
      petal.position.set(-Math.sin(a) * 0.045, Math.cos(a) * 0.045, -0.02);
      flashGroup.add(petal);
    }

    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.038, 1), coreMat);
    core.position.z = -0.015;
    flashGroup.add(core);

    flashGroup.position.set(0, yPos, zPos);
    flashGroup.visible = false;
    g.add(flashGroup);

    this.muzzleFlashMesh = flashGroup;
    this.muzzleFlashCore = core;
    this.muzzleLocalPos.set(0, yPos, zPos);
  }

  // =========================================================================
  // Sculpted Weapon Builders (All 21 Tactical Weapons — Lean Sculpted Meshes!)
  // =========================================================================

  setWeapon(weaponId) {
    if (this.currentWeaponId === weaponId) {
      return;
    }
    this.currentWeaponId = weaponId;
    this._clearWeaponGroup();

    const g = this.weaponGroup;
    const m = this._materials();
    g.rotation.set(0, 0.03, 0);
    this.ejectionPortLocalPos.set(0.038, 0.034, -0.1);

    this._buildWeaponModel(weaponId, g, m);
    this._ensureGroupVertexColors(g);
  }

  _buildWeaponModel(weaponId, g, m) {
    // 1. TALON BLADE (Sculpted curved claw blade + ergonomic scalloped grip + finger ring + slash arc)
    if (weaponId === 'knife') {
      this._addHands(g, m, 'knife');

      // Group ring + handle + blade around the finger-ring pivot so F-key inspect twirls authentically!
      const bladePivot = new THREE.Group();
      bladePivot.position.set(0, -0.032, 0.064);
      const bladeLocal = new THREE.Group();
      bladeLocal.position.set(0, 0.032, -0.064);
      bladePivot.add(bladeLocal);
      g.add(bladePivot);
      this.knifeBladePivot = bladePivot;

      // Precision beveled finger ring & machined pommel ferrule
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.023, 0.0056, 12, 24), m.accent);
      ring.position.set(0, -0.032, 0.064);
      ring.rotation.y = Math.PI / 2;
      bladeLocal.add(ring);

      // Sculpted ergonomic curved Talon Blade grip with finger scallops
      this._addSideProfile(
        bladeLocal,
        [
          [0.044, -0.042],
          [0.012, -0.04],
          [-0.018, -0.032],
          [-0.048, -0.018],
          [-0.068, -0.004],
          [-0.06, 0.024],
          [-0.022, 0.008, 0.016, -0.008],
          [0.046, -0.018],
        ],
        0.022,
        m.carbon,
        { bevel: 0.0045, bevelSegments: 3, uvScaleU: 6 }
      );

      // Deeply curved hooked Talon Blade steel reflecting real map-captured IBL
      const bladeShape = new THREE.Shape();
      bladeShape.moveTo(-0.056, -0.004);
      bladeShape.quadraticCurveTo(-0.115, 0.018, -0.172, 0.068);
      bladeShape.quadraticCurveTo(-0.208, 0.105, -0.214, 0.158);
      bladeShape.quadraticCurveTo(-0.168, 0.132, -0.125, 0.095);
      bladeShape.quadraticCurveTo(-0.082, 0.056, -0.052, 0.026);
      bladeShape.closePath();

      this._addSideProfile(
        bladeLocal,
        bladeShape,
        0.0085,
        this.skin.id === 'standard' ? m.chrome : m.primary,
        {
          bevel: 0.0024,
          bevelSegments: 2,
          uvScaleU: 4.5,
        }
      );

      // Anodized fuller groove ridge along blade spine
      const fuller = this._addSideProfile(bladeLocal, bladeShape, 0.0102, m.accent, {
        bevel: 0.0014,
        bevelSegments: 1,
        uvScaleU: 4.5,
      });
      fuller.scale.set(1.0, 0.72, 0.74);
      fuller.position.set(0, 0.006, -0.022);

      // Translucent metallic curved slash motion-arc ribbon (flares visibly during LMB/RMB swings)
      const trailGeo = new THREE.RingGeometry(0.11, 0.185, 22, 1, -0.45, Math.PI * 0.72);
      const trailMat = new THREE.MeshBasicMaterial({
        color: 0xe6f4ff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const trailMesh = new THREE.Mesh(trailGeo, trailMat);
      trailMesh.position.set(-0.05, 0.06, -0.16);
      trailMesh.rotation.set(0.35, -0.5, 0.1);
      trailMesh.visible = false;
      g.add(trailMesh);
      this.knifeSlashTrail = trailMesh;

      // Dynamic iconic diagonal framing showing finger ring, carbon handle & curved claw blade
      g.position.set(0.17, -0.155, -0.35);
      g.rotation.set(0.16, 0.44, -0.22);
      return;
    }

    // 2. SATCHEL C4 DEMOLITION PACK (Beveled strapped charge + backlit LCD + HDR LED > 3.0!)
    if (weaponId === 'c4') {
      this._addHands(g, m, 'c4');
      const brickMat = new THREE.MeshStandardMaterial({
        color: 0x9b8e6e,
        bumpMap: this._getGripStippleBump(),
        bumpScale: 0.0025,
        roughness: 0.78,
        vertexColors: true,
      });
      const strapMat = new THREE.MeshStandardMaterial({
        color: 0x1a1e24,
        roughness: 0.86,
        vertexColors: true,
      });
      const ledMat = new THREE.MeshStandardMaterial({
        color: 0x260404,
        emissive: 0xff2218,
        emissiveIntensity: 4.2,
        roughness: 0.18,
      });
      this.c4LedMat = ledMat;

      // Twin chamfered demolition blocks (2 clean beveled cross-sections)
      const blockCross = [
        [-0.036, -0.036],
        [0.036, -0.036],
        [0.038, 0.034],
        [-0.038, 0.034],
      ];
      this._addCrossSection(g, blockCross, 0.21, -0.042, -0.022, -0.16, brickMat, { bevel: 0.006 });
      this._addCrossSection(g, blockCross, 0.21, 0.042, -0.022, -0.16, brickMat, { bevel: 0.006 });

      // Retention straps wrapping both bricks (2 beveled loops)
      const strapCross = [
        [-0.086, -0.042],
        [0.086, -0.042],
        [0.086, 0.042],
        [-0.086, 0.042],
      ];
      this._addCrossSection(g, strapCross, 0.022, 0, -0.022, -0.1, strapMat, { bevel: 0.0025 });
      this._addCrossSection(g, strapCross, 0.022, 0, -0.022, -0.22, strapMat, { bevel: 0.0025 });

      // Beveled detonation housing + backlit LCD/keypad faceplate
      const houseCross = [
        [-0.06, -0.012],
        [0.06, -0.012],
        [0.056, 0.014],
        [-0.056, 0.014],
      ];
      this._addCrossSection(g, houseCross, 0.132, 0, 0.028, -0.16, m.darkMetal, { bevel: 0.0035 });

      const c4PanelTex = this._getC4PanelTexture();
      const panelMat = new THREE.MeshStandardMaterial({
        map: c4PanelTex,
        emissive: 0xffffff,
        emissiveMap: c4PanelTex,
        emissiveIntensity: 1.35,
        roughness: 0.38,
      });
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.106, 0.116), panelMat);
      panel.rotation.x = -Math.PI / 2;
      panel.position.set(0, 0.0466, -0.16);
      g.add(panel);

      // Armed blinking HDR red LED dome (emissiveIntensity: 4.5 -> crisp Karis Bloom halo!)
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.0072, 12, 10), ledMat);
      led.position.set(0.038, 0.0485, -0.2);
      g.add(led);

      // 3 smooth arcing colored detonator cables (TubeGeometry) into brass blasting caps
      const wireColors = [0xd93829, 0xf2c94c, 0x2d9cdb];
      wireColors.forEach((col, idx) => {
        const wireMat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.42 });
        const xOff = -0.032 + idx * 0.032;
        this._addTube(
          g,
          [
            [xOff, 0.034, -0.218],
            [xOff * 1.15, 0.052, -0.242],
            [xOff, 0.022, -0.262],
          ],
          0.0034,
          wireMat,
          10,
          7
        );
      });

      g.position.set(0.12, -0.19, -0.3);
      g.rotation.set(0.28, 0.02, 0);
      return;
    }

    // 3. TACTICAL GRENADES (Smooth LatheGeometry bodies, curved safety spoons, brass pull rings)
    if (['smoke', 'flashbang', 'hegrenade', 'molotov'].includes(weaponId)) {
      this._addHands(g, m, 'grenade');

      if (weaponId === 'molotov') {
        const bottlePts = [
          new THREE.Vector2(0.0005, -0.075),
          new THREE.Vector2(0.036, -0.075),
          new THREE.Vector2(0.039, -0.06),
          new THREE.Vector2(0.038, 0.012),
          new THREE.Vector2(0.029, 0.04),
          new THREE.Vector2(0.0155, 0.058),
          new THREE.Vector2(0.0145, 0.106),
          new THREE.Vector2(0.0175, 0.113),
          new THREE.Vector2(0.012, 0.113),
        ];
        const glassMat = new THREE.MeshStandardMaterial({
          color: 0x8f4e19,
          roughness: 0.1,
          metalness: 0.18,
          envMapIntensity: 1.65,
          transparent: true,
          opacity: 0.82,
        });
        const bottle = new THREE.Mesh(new THREE.LatheGeometry(bottlePts, 20), glassMat);
        bottle.position.set(0, 0.01, -0.06);
        g.add(bottle);

        const fuelMat = new THREE.MeshStandardMaterial({
          color: 0xdf7e18,
          emissive: 0x421700,
          roughness: 0.22,
          transparent: true,
          opacity: 0.9,
        });
        const fuelPts = [
          new THREE.Vector2(0.0005, -0.064),
          new THREE.Vector2(0.033, -0.064),
          new THREE.Vector2(0.033, 0.008),
          new THREE.Vector2(0.0005, 0.008),
        ];
        const fuel = new THREE.Mesh(new THREE.LatheGeometry(fuelPts, 16), fuelMat);
        fuel.position.set(0, 0.01, -0.06);
        g.add(fuel);

        // Twisted cloth rag wick (TubeGeometry)
        const ragMat = new THREE.MeshStandardMaterial({ color: 0xd8ccb6, roughness: 0.94 });
        this._addTube(
          g,
          [
            [0, 0.095, -0.06],
            [0.004, 0.126, -0.056],
            [0.014, 0.152, -0.062],
          ],
          0.011,
          ragMat,
          10,
          8
        );

        // Layered dancing HDR additive flame driving Karis HDR Bloom
        const flameGroup = new THREE.Group();
        flameGroup.position.set(0.01, 0.155, -0.06);
        const outerFlame = new THREE.Mesh(
          new THREE.ConeGeometry(0.026, 0.082, 8),
          new THREE.MeshStandardMaterial({
            color: 0x000000,
            emissive: 0xff6a00,
            emissiveIntensity: 2.6,
            roughness: 1.0,
            transparent: true,
            opacity: 0.86,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        outerFlame.position.y = 0.025;
        const innerFlame = new THREE.Mesh(
          new THREE.ConeGeometry(0.014, 0.054, 8),
          new THREE.MeshStandardMaterial({
            color: 0x000000,
            emissive: 0xffe46b,
            emissiveIntensity: 4.2,
            roughness: 1.0,
            transparent: true,
            opacity: 0.96,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        innerFlame.position.y = 0.016;
        flameGroup.add(outerFlame, innerFlame);
        g.add(flameGroup);
        this.molotovFlameGroup = flameGroup;
      } else {
        const isHE = weaponId === 'hegrenade';
        const isSmoke = weaponId === 'smoke';
        const bodyColor = isSmoke ? 0x67727d : isHE ? 0x3f5434 : 0xc9d2dc;
        const stripeColor = isSmoke ? 0x2ecc71 : isHE ? 0xe74c3c : 0x2980b9;
        const bodyMat = new THREE.MeshStandardMaterial({
          color: bodyColor,
          map: this._getBrushedMetalTextures().map,
          bumpMap: isHE ? this._getKnurlBumpTexture() : this._getBrushedMetalTextures().bump,
          bumpScale: isHE ? 0.006 : 0.0025,
          metalness: isHE ? 0.36 : 0.66,
          roughness: isHE ? 0.54 : 0.28,
        });
        const stripeMat = new THREE.MeshStandardMaterial({
          color: stripeColor,
          emissive: stripeColor,
          emissiveIntensity: 0.14,
          roughness: 0.32,
          metalness: 0.2,
        });

        // Continuous sculpted LatheGeometry body + collar + fuze neck (1 mesh!)
        const bodyPts = isHE
          ? [
              new THREE.Vector2(0.0005, -0.056),
              new THREE.Vector2(0.024, -0.052),
              new THREE.Vector2(0.04, -0.03),
              new THREE.Vector2(0.045, 0.004),
              new THREE.Vector2(0.042, 0.036),
              new THREE.Vector2(0.026, 0.058),
              new THREE.Vector2(0.016, 0.068),
              new THREE.Vector2(0.017, 0.095),
              new THREE.Vector2(0.0005, 0.096),
            ]
          : [
              new THREE.Vector2(0.0005, -0.062),
              new THREE.Vector2(0.037, -0.062),
              new THREE.Vector2(0.039, -0.054),
              new THREE.Vector2(0.036, -0.048),
              new THREE.Vector2(0.036, 0.062),
              new THREE.Vector2(0.039, 0.068),
              new THREE.Vector2(0.037, 0.076),
              new THREE.Vector2(0.018, 0.079),
              new THREE.Vector2(0.018, 0.098),
              new THREE.Vector2(0.0005, 0.098),
            ];
        const bodyMesh = new THREE.Mesh(new THREE.LatheGeometry(bodyPts, 20), bodyMat);
        bodyMesh.position.set(0, 0.006, -0.06);
        g.add(bodyMesh);

        // Identification color band
        const band = new THREE.Mesh(
          new THREE.CylinderGeometry(
            isHE ? 0.0445 : 0.0372,
            isHE ? 0.0445 : 0.0372,
            0.022,
            20,
            1,
            true
          ),
          stripeMat
        );
        band.position.set(0, 0.028, -0.06);
        g.add(band);

        // Curved safety spoon lever (TubeGeometry) + brass pull-pin ring (TorusGeometry)
        this._addTube(
          g,
          [
            [-0.006, 0.104, -0.06],
            [0.022, 0.104, -0.06],
            [0.044, 0.072, -0.06],
            [0.048, 0.016, -0.06],
            [0.042, -0.018, -0.06],
          ],
          0.0062,
          m.darkMetal,
          14,
          8
        );
        const pinRing = new THREE.Mesh(new THREE.TorusGeometry(0.017, 0.0032, 10, 20), m.brass);
        pinRing.position.set(-0.025, 0.098, -0.06);
        pinRing.rotation.y = 0.35;
        g.add(pinRing);
      }

      g.position.set(0.21, -0.21, -0.34);
      return;
    }

    // 4. PISTOLS (Spectre-9S, Viper-18, Kestrel .40, Monarch .50 — Sculpted Frame, Slide, Drop Mag)
    if (['usps', 'glock', 'p250', 'deagle'].includes(weaponId)) {
      this._addHands(g, m, 'pistol');
      const isDeagle = weaponId === 'deagle';
      const isUsps = weaponId === 'usps';
      const slideMat = isDeagle
        ? this.skin.id === 'standard'
          ? m.chrome
          : m.slidePrimary
        : m.slidePrimary;
      const slideW = isDeagle ? 0.042 : 0.033;
      const slideLen = isDeagle ? 0.24 : 0.215;

      // Sculpted lower frame + beavertail tang + ergonomic contoured grip (1 continuous beveled profile!)
      this._addSideProfile(
        g,
        [
          [-0.21, -0.022],
          [-0.092, -0.022],
          [-0.048, -0.024],
          [-0.034, -0.048],
          [-0.024, -0.116],
          [0.03, -0.128],
          [0.018, -0.042, 0.024, -0.004], // ergonomic backstrap swell + beavertail
          [0.032, 0.008],
          [0.014, 0.014],
          [-0.205, 0.014],
          [-0.214, -0.008],
        ],
        slideW * 0.92,
        m.polymer,
        { bevel: 0.0042, bevelSegments: 3, uvScaleU: 4.0 }
      );
      this._addTriggerAssembly(g, 0, -0.018, -0.072, m);

      // Animated Magazine group (slides cleanly down along angled pistol grip axis!)
      const magGroup = new THREE.Group();
      this._addSideProfile(
        magGroup,
        [
          [-0.018, -0.12],
          [0.028, -0.132],
          [0.034, -0.12],
          [0.018, -0.026],
          [-0.02, -0.026],
        ],
        slideW * 0.78,
        m.darkMetal,
        { bevel: 0.0028, uvScaleU: 4.5 }
      );
      // Flared magazine baseplate
      this._addSideProfile(
        magGroup,
        [
          [-0.024, -0.134],
          [0.036, -0.146],
          [0.038, -0.13],
          [-0.022, -0.118],
        ],
        slideW * 0.96,
        m.accent,
        { bevel: 0.0025 }
      );
      // Visible top brass cartridge seated in pistol magazine feed lips during reloads!
      const brassRoundMat = new THREE.MeshStandardMaterial({
        color: 0xe8b948,
        metalness: 0.82,
        roughness: 0.22,
        envMapIntensity: 1.4,
      });
      const topRound = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0052, 0.0052, 0.026, 8),
        brassRoundMat
      );
      topRound.rotation.x = Math.PI / 2;
      topRound.position.set(0, -0.024, -0.002);
      magGroup.add(topRound);

      // Polished match-grade stainless barrel & chamber hood (visibly exposed when slide locks open on empty!)
      const innerBarrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0082, 0.0086, slideLen * 0.88, 12),
        m.chrome
      );
      innerBarrel.rotation.x = Math.PI / 2;
      innerBarrel.position.set(0, 0.032, -0.112);
      g.add(innerBarrel);

      g.add(magGroup);
      this._registerAnimPart('mag', magGroup);

      // Animated Upper Slide group (reciprocates cleanly on blowback & reload rack!)
      const slideGroup = new THREE.Group();
      const slideFrontZ = isDeagle ? -0.195 : -0.212;
      this._addSideProfile(
        slideGroup,
        [
          [slideFrontZ, 0.01],
          [0.01, 0.01],
          [0.016, 0.022],
          [0.006, 0.052],
          [slideFrontZ + 0.014, 0.052],
          [slideFrontZ, 0.042],
        ],
        slideW,
        slideMat,
        { bevel: 0.0045, bevelSegments: 2, uvScaleU: 4.2 }
      );

      // Stainless chamber ejection port inlay + glowing 3-dot tritium sights attached to slide
      this._addSideProfile(
        slideGroup,
        [
          [-0.114, 0.028],
          [-0.07, 0.028],
          [-0.07, 0.044],
          [-0.114, 0.044],
        ],
        0.006,
        m.chrome,
        { x: slideW * 0.48, bevel: 0.001 }
      );

      const frontSightZ = isDeagle ? -0.275 : slideFrontZ + 0.014;
      const rearSight = this._addCrossSection(
        slideGroup,
        [
          [-0.012, 0],
          [0.012, 0],
          [0.01, 0.01],
          [0.004, 0.01],
          [0.003, 0.003],
          [-0.003, 0.003],
          [-0.004, 0.01],
          [-0.01, 0.01],
        ],
        0.011,
        0,
        0.053,
        -0.006,
        m.darkMetal,
        { bevel: 0.001, bevelSegments: 1 }
      );
      rearSight.name = 'rearSight';

      const dotGeo = new THREE.SphereGeometry(0.0022, 8, 8);
      for (const dx of [-0.0075, 0.0075]) {
        const d = new THREE.Mesh(dotGeo, m.tritium);
        d.position.set(dx, 0.0585, -0.0005);
        slideGroup.add(d);
      }
      if (!isDeagle) {
        const fDot = new THREE.Mesh(dotGeo.clone(), m.tritium);
        fDot.position.set(0, 0.06, frontSightZ);
        slideGroup.add(fDot);
      }

      g.add(slideGroup);
      this._registerAnimPart('slide', slideGroup);

      // Fixed Monarch .50 heavy fluted triangular front barrel shroud + compensator
      let muzzleZ = -0.235;
      if (isDeagle) {
        this._addSideProfile(
          g,
          [
            [-0.295, 0.008],
            [-0.19, 0.008],
            [-0.19, 0.054],
            [-0.285, 0.054],
            [-0.298, 0.042],
          ],
          0.036,
          this.skin.id === 'standard' ? m.darkMetal : m.accent,
          { bevel: 0.0045, bevelSegments: 2, uvScaleU: 4.5 }
        );
        this._addPicatinnyRail(g, 0, 0.055, -0.19, -0.285, 0.026, m);
        const fDot = new THREE.Mesh(new THREE.SphereGeometry(0.0024, 8, 8), m.tritium);
        fDot.position.set(0, 0.065, -0.286);
        g.add(fDot);
        muzzleZ = -0.32;
      } else if (isUsps) {
        // Split-face crisp-beveled Spectre-9S tactical suppressor with chamfered endcap & collar rings!
        this._addCrispLatheZ(
          g,
          [
            [0.009, -0.426],
            [0.0148, -0.426],
            [0.0176, -0.418],
            [0.0176, -0.398],
            [0.0166, -0.394],
            [0.0176, -0.39],
            [0.0176, -0.246],
            [0.0198, -0.24],
            [0.0198, -0.214],
            [0.0176, -0.21],
            [0.014, -0.21],
          ],
          0,
          0.029,
          m.knurledMetal,
          24,
          { uvScaleU: 3, uvScaleV: 4, creaseDeg: 22 }
        );
        muzzleZ = -0.44;
      } else {
        // Recessed crowned pistol barrel tip with crisp chamfer rim
        this._addCrispLatheZ(
          g,
          [
            [0.006, -0.228],
            [0.0086, -0.228],
            [0.0096, -0.224],
            [0.0096, -0.195],
          ],
          0,
          0.03,
          m.darkMetal,
          18,
          { creaseDeg: 22 }
        );
        muzzleZ = -0.105 - slideLen * 0.5 - 0.035;
      }

      this.ejectionPortLocalPos.set(slideW * 0.6, 0.038, -0.09);
      this.animParts.reloadStyle = 'pistol';
      this.animParts.magPullVec.set(-0.012, -0.165, 0.042);
      this.animParts.magPullRot.set(0.06, 0, 0.12);
      this.animParts.leftHandMagPos = new THREE.Vector3(-0.012, -0.125, 0.005);
      this.animParts.leftHandRackPos = new THREE.Vector3(-0.018, 0.048, -0.05);

      this._addMuzzleFlash(g, muzzleZ, 0.03);
      g.position.set(0.2, -0.185, -0.34);
      return;
    }

    // 5. BOLT-ACTION SNIPER RIFLES (Apex .338 / Ranger .308 — Thumbhole Chassis, Articulated Bolt, Crisp Scope!)
    if (weaponId === 'awp' || weaponId === 'ssg08') {
      const isAwp = weaponId === 'awp';
      this._addHands(g, m, 'rifle', -0.36);

      const chassisMat =
        this.skin.id === 'standard'
          ? new THREE.MeshStandardMaterial({
              color: isAwp ? 0x4c6e38 : 0x6c7988,
              map: this._getBrushedMetalTextures().map,
              bumpMap: this._getGripStippleBump(),
              bumpScale: 0.0022,
              roughness: 0.48,
              metalness: 0.24,
              envMapIntensity: 0.88,
              vertexColors: true,
            })
          : m.primary;

      // Single continuous sculpted sniper chassis with REAL thumbhole cutout!
      const chassisShape = this._buildShapeFromPoints([
        [-0.48, -0.01],
        [-0.45, -0.028],
        [-0.22, -0.044],
        [-0.1, -0.042],
        [-0.04, -0.042],
        [-0.015, -0.098],
        [0.038, -0.106],
        [0.085, -0.084],
        [0.23, -0.072],
        [0.34, -0.09],
        [0.348, 0.022],
        [0.285, 0.036],
        [0.115, 0.036],
        [0.03, 0.014],
        [-0.03, 0.022],
        [-0.465, 0.022],
      ]);
      const thumbHole = this._buildHolePath([
        [0.072, -0.054],
        [0.078, -0.004],
        [0.198, -0.006],
        [0.186, -0.052],
      ]);
      chassisShape.holes.push(thumbHole);

      this._addSideProfile(g, chassisShape, isAwp ? 0.056 : 0.046, chassisMat, {
        bevel: 0.005,
        bevelSegments: 3,
        uvScaleU: 2.6,
      });

      // Rubber cheek riser & buttpad accent
      this._addSideProfile(
        g,
        [
          [0.135, 0.034],
          [0.275, 0.034],
          [0.268, 0.052],
          [0.145, 0.052],
        ],
        isAwp ? 0.048 : 0.04,
        m.polymer,
        { bevel: 0.004, bevelSegments: 2 }
      );

      // Sculpted steel cylindrical upper receiver + machined Picatinny scope rail
      this._addLatheZ(
        g,
        [
          [0.022, -0.28],
          [0.024, -0.26],
          [0.024, 0.025],
          [0.02, 0.035],
        ],
        0,
        0.038,
        m.darkMetal,
        18
      );
      this._addPicatinnyRail(g, 0, 0.06, 0.01, -0.27, 0.03, m);

      // Animated Precision Bolt Assembly (rotates +64° UP and pulls rearward +0.098m clearly in frame!)
      const boltGroup = new THREE.Group();
      boltGroup.position.set(0, 0.038, -0.088);
      // Gleaming chrome fluted bolt cylinder (exposed cleanly as bolt slides rearward!)
      this._addLatheZ(
        boltGroup,
        [
          [0.012, -0.075],
          [0.0135, -0.068],
          [0.0135, 0.055],
          [0.0155, 0.062],
          [0.0155, 0.082],
          [0.0085, 0.088],
        ],
        0,
        0,
        m.chrome,
        16
      );
      // Swept curved chrome bolt handle stem (TubeGeometry)
      this._addTube(
        boltGroup,
        [
          [0.012, 0, 0.018],
          [0.036, -0.004, 0.026],
          [0.056, -0.014, 0.024],
        ],
        0.0056,
        m.chrome,
        10,
        8
      );
      // Oversized tactical knurled teardrop bolt knob (LatheGeometry)
      const knobPts = [
        new THREE.Vector2(0.005, 0),
        new THREE.Vector2(0.0125, 0.01),
        new THREE.Vector2(0.0145, 0.02),
        new THREE.Vector2(0.0115, 0.027),
        new THREE.Vector2(0.0004, 0.029),
      ];
      const knobMesh = new THREE.Mesh(new THREE.LatheGeometry(knobPts, 14), m.knurledMetal);
      knobMesh.position.set(0.054, -0.014, 0.024);
      knobMesh.rotation.z = -Math.PI / 2 - 0.3;
      boltGroup.add(knobMesh);

      g.add(boltGroup);
      this._registerAnimPart('bolt', boltGroup);
      this.animParts.boltKnobOffset = new THREE.Vector3(0.064, -0.018, 0.024);
      this.animParts.boltPullDist = 0.098;

      // Split-face crisp-beveled free-floating fluted barrel + multi-baffle muzzle brake & barrel collar!
      const barrelPts = isAwp
        ? [
            [0.01, -1.074],
            [0.02, -1.074],
            [0.0245, -1.066],
            [0.0245, -1.052],
            [0.017, -1.046],
            [0.017, -1.038],
            [0.0245, -1.032],
            [0.0245, -1.018],
            [0.017, -1.012],
            [0.017, -1.004],
            [0.0245, -0.998],
            [0.0245, -0.986],
            [0.02, -0.982],
            [0.0162, -0.978],
            [0.0175, -0.62],
            [0.0205, -0.315],
            [0.024, -0.305], // machined barrel nut collar bevel
            [0.024, -0.282],
            [0.0215, -0.278],
          ]
        : [
            [0.0085, -1.044],
            [0.0165, -1.044],
            [0.019, -1.038],
            [0.019, -0.994],
            [0.0155, -0.988],
            [0.0135, -0.98],
            [0.0145, -0.6],
            [0.018, -0.305],
            [0.021, -0.296],
            [0.021, -0.28],
          ];
      this._addCrispLatheZ(g, barrelPts, 0, 0.036, m.darkMetal, 22, { creaseDeg: 22 });

      // Folded twin cylindrical bipod legs on Apex .338
      if (isAwp) {
        for (const sx of [-0.033, 0.033]) {
          this._addLatheZ(
            g,
            [
              [0.0085, -0.47],
              [0.007, -0.45],
              [0.007, -0.24],
              [0.009, -0.23],
            ],
            sx,
            -0.014,
            m.accent,
            10
          );
        }
      }

      // Sculpted high-magnification telescopic scope
      this._addSniperScope(g, 0.114, -0.145, m, isAwp);

      // Animated Box Magazine group with magwell seam vertex AO
      const magGroup = new THREE.Group();
      const magDepth = isAwp ? -0.128 : -0.105;
      this._addSideProfile(
        magGroup,
        [
          [-0.22, magDepth],
          [-0.126, magDepth],
          [-0.124, -0.032],
          [-0.218, -0.032],
        ],
        0.038,
        m.darkMetal,
        {
          bevel: 0.0035,
          uvScaleU: 4.5,
          aoFn: (vx, vy) => 0.48 + 0.52 * smoothstep(-0.032, magDepth * 0.72, vy),
        }
      );
      this._addSideProfile(
        magGroup,
        [
          [-0.226, magDepth - 0.01],
          [-0.12, magDepth - 0.01],
          [-0.122, magDepth + 0.002],
          [-0.224, magDepth + 0.002],
        ],
        0.043,
        m.accent,
        { bevel: 0.002 }
      );
      g.add(magGroup);
      this._registerAnimPart('mag', magGroup);

      this._addTriggerAssembly(g, 0, -0.044, -0.068, m);

      this.ejectionPortLocalPos.set(0.046, 0.058, -0.13);
      this.animParts.reloadStyle = 'sniper';
      this.animParts.magPullVec.set(-0.02, -0.24, 0.02);
      this.animParts.magPullRot.set(0.18, 0, 0.12);
      this.animParts.leftHandMagPos = new THREE.Vector3(-0.018, -0.105, -0.16);

      this._addMuzzleFlash(g, -1.09, 0.036);
      g.position.set(0.24, -0.23, -0.31);
      return;
    }

    // 6. PUMP SHOTGUN (Breacher 12G — Sculpted Walnut Stock, Ribbed Walnut Pump, 12ga Shell Feed)
    if (weaponId === 'nova') {
      const { leftHand } = this._addHands(g, m, 'rifle', -0.43);

      // Streamlined contoured receiver (1 beveled profile) + chrome ejection port bolt + top rail
      this._addSideProfile(
        g,
        [
          [-0.255, -0.024],
          [0.065, -0.024],
          [0.088, 0.008],
          [0.065, 0.05],
          [-0.24, 0.054],
          [-0.258, 0.038],
        ],
        0.054,
        m.primary,
        { bevel: 0.0055, bevelSegments: 3, uvScaleU: 3.0 }
      );
      this._addSideProfile(
        g,
        [
          [-0.162, 0.01],
          [-0.078, 0.01],
          [-0.078, 0.034],
          [-0.162, 0.034],
        ],
        0.007,
        m.chrome,
        { x: 0.026, bevel: 0.0012 }
      );
      this._addPicatinnyRail(g, 0, 0.054, -0.01, -0.21, 0.026, m);

      // Sculpted oiled-walnut Monte Carlo shotgun buttstock + curved grip wrist (1 smooth profile!)
      this._addSideProfile(
        g,
        [
          [0.055, -0.02],
          [0.095, -0.064, 0.145, -0.068],
          [0.335, -0.105],
          [0.342, -0.004],
          [0.24, 0.015, 0.12, 0.01],
          [0.065, 0.038],
        ],
        0.048,
        m.wood,
        { bevel: 0.0065, bevelSegments: 3, uvScaleU: 2.8 }
      );

      // Heavy turned LatheGeometry steel barrel + under-barrel tubular magazine + ventilated rib
      this._addLatheZ(
        g,
        [
          [0.0115, -0.84],
          [0.0165, -0.84],
          [0.017, -0.25],
        ],
        0,
        0.038,
        m.darkMetal,
        18
      );
      this._addLatheZ(
        g,
        [
          [0.0005, -0.76],
          [0.0145, -0.755],
          [0.0145, -0.24],
        ],
        0,
        0.003,
        m.accent,
        16
      );
      this._addSideProfile(
        g,
        [
          [-0.825, 0.054],
          [-0.25, 0.054],
          [-0.25, 0.062],
          [-0.825, 0.062],
        ],
        0.011,
        m.darkMetal,
        { bevel: 0.0012 }
      );
      const bead = new THREE.Mesh(new THREE.SphereGeometry(0.0042, 10, 10), m.tritium);
      bead.position.set(0, 0.066, -0.815);
      g.add(bead);

      // Single continuous ribbed walnut pump-action forend positioned cleanly ahead of receiver (zero clipping!)
      const pumpGroup = new THREE.Group();
      pumpGroup.position.set(0, 0.003, -0.43);
      const pumpPts = [
        [0.0185, -0.095],
        [0.027, -0.084],
        [0.029, -0.068],
        [0.026, -0.056],
        [0.029, -0.042],
        [0.026, -0.028],
        [0.029, -0.014],
        [0.026, 0.0],
        [0.029, 0.014],
        [0.026, 0.028],
        [0.029, 0.042],
        [0.026, 0.056],
        [0.028, 0.08],
        [0.0195, 0.095],
      ];
      this._addLatheZ(pumpGroup, pumpPts, 0, 0, m.wood, 18, { uvScaleU: 2, uvScaleV: 2 });
      g.add(pumpGroup);
      this._registerAnimPart('pump', pumpGroup);
      this.pumpForendMesh = pumpGroup;
      this.pumpBaseZ = -0.43;

      // Visible 12-gauge red shotgun shell attached to left hand (shown during Breacher 12G reload)
      if (leftHand) {
        const shellInHand = new THREE.Group();
        const sHead = new THREE.Mesh(
          this._shellAssets.shotgunHeadGeo.clone(),
          this._shellAssets.brassMat.clone()
        );
        const sBody = new THREE.Mesh(
          this._shellAssets.shotgunBodyGeo.clone(),
          this._shellAssets.redHullMat.clone()
        );
        shellInHand.add(sHead, sBody);
        shellInHand.rotation.set(0.25, 0.4, -0.55);
        shellInHand.position.set(-0.012, 0.042, -0.028);
        shellInHand.scale.setScalar(1.22);
        shellInHand.visible = false;
        leftHand.add(shellInHand);
        this.animParts.shellInHand = shellInHand;
      }

      this._addTriggerAssembly(g, 0, -0.026, -0.008, m);
      this.ejectionPortLocalPos.set(0.036, 0.028, -0.12);
      this.animParts.reloadStyle = 'shotgun';
      this.animParts.leftHandMagPos = new THREE.Vector3(-0.036, -0.062, -0.155);

      this._addMuzzleFlash(g, -0.86, 0.038);
      g.position.set(0.24, -0.22, -0.34);
      return;
    }

    // 7. SMGs (PDW-50, Rattler-10, Wasp-9 — Sculpted Bullpup Cutouts, Translucent Top Mag, Compact PDWs)
    if (['mp9', 'mac10', 'p90'].includes(weaponId)) {
      const isP90 = weaponId === 'p90';
      const isMac = weaponId === 'mac10';
      this._addHands(g, m, 'rifle', isP90 ? -0.27 : -0.28);

      if (isP90) {
        // Futuristic PDW-50 sculpted bullpup chassis with real dual thumbhole cutouts
        const p90Shape = this._buildShapeFromPoints([
          [-0.365, -0.015],
          [-0.345, -0.048],
          [-0.255, -0.062],
          [0.06, -0.066],
          [0.245, -0.072],
          [0.25, 0.044],
          [0.14, 0.056],
          [-0.31, 0.056],
          [-0.365, 0.038],
        ]);
        p90Shape.holes.push(
          this._buildHolePath([
            [-0.035, -0.042],
            [-0.028, 0.018],
            [0.102, 0.018],
            [0.092, -0.042],
          ])
        );
        p90Shape.holes.push(
          this._buildHolePath([
            [-0.215, -0.042],
            [-0.21, 0.016],
            [-0.105, 0.016],
            [-0.112, -0.042],
          ])
        );
        this._addSideProfile(g, p90Shape, 0.054, m.primary, {
          bevel: 0.0055,
          bevelSegments: 3,
          uvScaleU: 2.8,
        });

        // Elevated optical bridge + compact beveled holo sight
        this._addSideProfile(
          g,
          [
            [-0.33, 0.054],
            [-0.18, 0.054],
            [-0.2, 0.104],
            [-0.31, 0.104],
          ],
          0.038,
          m.darkMetal,
          { bevel: 0.003 }
        );
        this._addHoloSight(g, 0, 0.104, -0.255, m, '#00f5ff', true);

        // Animated Translucent 50-Round Horizontal Top Magazine + brass round strip inside!
        const magGroup = new THREE.Group();
        const magGlassMat = new THREE.MeshStandardMaterial({
          color: 0x3b4652,
          roughness: 0.18,
          metalness: 0.18,
          transparent: true,
          opacity: 0.64,
        });
        this._addSideProfile(
          magGroup,
          [
            [-0.285, 0.056],
            [0.035, 0.056],
            [0.04, 0.084],
            [-0.275, 0.084],
          ],
          0.044,
          magGlassMat,
          { bevel: 0.0035 }
        );
        // Sculpted brass cartridge strip visible through translucent mag
        this._addSideProfile(
          magGroup,
          [
            [-0.255, 0.062],
            [0.005, 0.062],
            [0.005, 0.075],
            [-0.255, 0.075],
          ],
          0.034,
          m.brass,
          { bevel: 0.002 }
        );
        g.add(magGroup);
        this._registerAnimPart('mag', magGroup);

        // Animated forward charging knob
        const boltGroup = new THREE.Group();
        const knob = new THREE.Mesh(new THREE.CapsuleGeometry(0.0055, 0.016, 4, 8), m.chrome);
        knob.rotation.z = Math.PI / 2;
        knob.position.set(-0.032, 0.022, -0.26);
        boltGroup.add(knob);
        g.add(boltGroup);
        this._registerAnimPart('bolt', boltGroup);

        // Lathe barrel + angled compensator
        this._addLatheZ(
          g,
          [
            [0.009, -0.525],
            [0.0175, -0.525],
            [0.0175, -0.48],
            [0.014, -0.472],
            [0.0155, -0.35],
          ],
          0,
          0.028,
          m.darkMetal,
          16
        );
        this._addMuzzleFlash(g, -0.55, 0.028);

        this.ejectionPortLocalPos.set(0.01, -0.055, -0.02);
        this.animParts.reloadStyle = 'p90';
        this.animParts.leftHandMagPos = new THREE.Vector3(-0.056, 0.042, -0.22);
        this.animParts.leftHandRackPos = new THREE.Vector3(-0.038, 0.022, -0.25);
      } else if (isMac) {
        // Rattler-10: Chamfered stamped-steel receiver + sculpted polymer grip + crisp barrel shroud + wire stock
        this._addSideProfile(
          g,
          [
            [-0.275, -0.022],
            [0.03, -0.022],
            [0.035, 0.054],
            [-0.265, 0.054],
            [-0.278, 0.04],
          ],
          0.052,
          m.primary,
          { bevel: 0.0045, bevelSegments: 2, uvScaleU: 3.4 }
        );
        this._addPicatinnyRail(g, 0, 0.054, -0.01, -0.24, 0.03, m);
        this._addHoloSight(g, 0, 0.064, -0.11, m, '#ff5238', true);

        // Animated top slotted cylindrical charging knob
        const boltGroup = new THREE.Group();
        const topKnobPts = [
          new THREE.Vector2(0.006, 0.052),
          new THREE.Vector2(0.0125, 0.058),
          new THREE.Vector2(0.0125, 0.072),
          new THREE.Vector2(0.009, 0.074),
          new THREE.Vector2(0.0004, 0.074),
        ];
        const topKnob = new THREE.Mesh(new THREE.LatheGeometry(topKnobPts, 14), m.chrome);
        topKnob.position.set(0, 0, -0.2);
        boltGroup.add(topKnob);
        g.add(boltGroup);
        this._registerAnimPart('bolt', boltGroup);

        // Continuous LatheGeometry barrel shroud & compensator
        this._addLatheZ(
          g,
          [
            [0.0085, -0.47],
            [0.014, -0.47],
            [0.014, -0.42],
            [0.0195, -0.412],
            [0.0195, -0.27],
          ],
          0,
          0.024,
          m.knurledMetal,
          18
        );

        // Smooth U-shaped wire collapsible stock (TubeGeometry)
        this._addTube(
          g,
          [
            [-0.024, 0.008, 0.025],
            [-0.024, 0.008, 0.215],
            [-0.018, -0.055, 0.222],
            [0.018, -0.055, 0.222],
            [0.024, 0.008, 0.215],
            [0.024, 0.008, 0.025],
          ],
          0.0048,
          m.darkMetal,
          18,
          7
        );

        // Contoured grip housing
        this._addSideProfile(
          g,
          [
            [-0.078, -0.02],
            [-0.022, -0.02],
            [-0.016, -0.118],
            [-0.072, -0.118],
          ],
          0.038,
          m.polymer,
          { bevel: 0.004 }
        );

        // Animated long 30-rd vertical stick magazine
        const magGroup = new THREE.Group();
        this._addSideProfile(
          magGroup,
          [
            [-0.068, -0.232],
            [-0.028, -0.232],
            [-0.032, -0.03],
            [-0.072, -0.03],
          ],
          0.028,
          m.darkMetal,
          { bevel: 0.003 }
        );
        g.add(magGroup);
        this._registerAnimPart('mag', magGroup);

        this._addTriggerAssembly(g, 0, -0.024, -0.122, m);
        this._addMuzzleFlash(g, -0.5, 0.024);

        this.ejectionPortLocalPos.set(0.036, 0.032, -0.14);
        this.animParts.reloadStyle = 'rifle';
        this.animParts.magPullVec.set(-0.02, -0.24, 0.025);
        this.animParts.leftHandMagPos = new THREE.Vector3(-0.016, -0.145, -0.05);
        this.animParts.leftHandRackPos = new THREE.Vector3(-0.012, 0.076, -0.19);
      } else {
        // Wasp-9 Compact PDW: Sculpted polymer body + integrated front foregrip + angled stick mag + skeleton stock
        this._addSideProfile(
          g,
          [
            [-0.31, -0.024],
            [-0.278, -0.024],
            [-0.264, -0.112],
            [-0.234, -0.112],
            [-0.242, -0.024],
            [-0.048, -0.024],
            [-0.035, -0.115],
            [0.018, -0.125],
            [0.008, -0.02],
            [0.03, -0.01],
            [0.034, 0.052],
            [-0.3, 0.054],
            [-0.314, 0.036],
          ],
          0.052,
          m.primary,
          { bevel: 0.005, bevelSegments: 2, uvScaleU: 3.2 }
        );
        this._addPicatinnyRail(g, 0, 0.054, -0.01, -0.29, 0.03, m);
        this._addHoloSight(g, 0, 0.064, -0.13, m, '#00f5ff', true);

        // Animated side charging handle
        const boltGroup = new THREE.Group();
        const ch = new THREE.Mesh(new THREE.CapsuleGeometry(0.0055, 0.018, 4, 8), m.chrome);
        ch.rotation.z = Math.PI / 2;
        ch.position.set(-0.032, 0.036, -0.045);
        boltGroup.add(ch);
        g.add(boltGroup);
        this._registerAnimPart('bolt', boltGroup);

        // Folding skeleton stock frame (TubeGeometry)
        this._addTube(
          g,
          [
            [0.026, 0.018, 0.025],
            [0.026, 0.015, 0.225],
            [0.026, -0.052, 0.225],
            [0.026, -0.025, 0.03],
          ],
          0.0055,
          m.darkMetal,
          16,
          7
        );

        // Turned LatheGeometry tri-lug barrel
        this._addLatheZ(
          g,
          [
            [0.009, -0.49],
            [0.0175, -0.49],
            [0.0175, -0.455],
            [0.0145, -0.45],
            [0.0155, -0.3],
          ],
          0,
          0.028,
          m.darkMetal,
          16
        );

        // Animated angled 30-rd stick magazine
        const magGroup = new THREE.Group();
        this._addSideProfile(
          magGroup,
          [
            [-0.068, -0.232],
            [-0.03, -0.24],
            [0.004, -0.032],
            [-0.034, -0.032],
          ],
          0.028,
          m.darkMetal,
          { bevel: 0.003 }
        );
        g.add(magGroup);
        this._registerAnimPart('mag', magGroup);

        this._addTriggerAssembly(g, 0, -0.026, -0.105, m);
        this._addMuzzleFlash(g, -0.52, 0.028);

        this.ejectionPortLocalPos.set(0.036, 0.032, -0.12);
        this.animParts.reloadStyle = 'rifle';
        this.animParts.magPullVec.set(-0.02, -0.23, 0.05);
        this.animParts.leftHandMagPos = new THREE.Vector3(-0.018, -0.145, -0.04);
        this.animParts.leftHandRackPos = new THREE.Vector3(-0.042, 0.034, -0.045);
      }

      g.position.set(0.23, -0.21, -0.34);
      return;
    }

    // 8. ASSAULT RIFLES (Korsak-47, Nomad-556, Valkyrie-B, Sentinel-4, Phantom-4S)
    const isAK = weaponId === 'ak47';
    const isGalil = weaponId === 'galil';
    const isFamas = weaponId === 'famas';
    const isSuppressed = weaponId === 'm4a1s';

    this._addHands(g, m, 'rifle', isFamas ? -0.3 : -0.36);

    if (isAK || isGalil) {
      // Sculpted lower stamped-steel Korsak-47 / Nomad-556 receiver + rounded blued top dust cover
      this._addSideProfile(
        g,
        [
          [-0.295, -0.028],
          [0.062, -0.028],
          [0.072, 0.022],
          [0.058, 0.038],
          [-0.285, 0.038],
          [-0.298, 0.02],
        ],
        0.052,
        m.primary,
        {
          bevel: 0.0052,
          bevelSegments: 3,
          uvScaleU: 2.8,
          aoFn: (vx, vy, vz) => {
            const underMagwell = 0.56 + 0.44 * smoothstep(-0.028, 0.024, vy);
            const magwellWell =
              1.0 -
              0.24 *
                smoothstep(-0.27, -0.2, vz) *
                smoothstep(-0.15, -0.2, vz) *
                smoothstep(0.0, -0.028, vy);
            return underMagwell * magwellWell;
          },
        }
      );
      // Smooth curved domed top dust cover arch (multi-point rounded top, zero blocky slab!)
      const dustArch = [
        [-0.024, 0.0],
        [0.024, 0.0],
        [0.023, 0.012],
        [0.017, 0.022],
        [0.007, 0.027],
        [-0.007, 0.027],
        [-0.017, 0.022],
        [-0.023, 0.012],
      ];
      this._addCrossSection(g, dustArch, 0.31, 0, 0.036, -0.105, m.darkMetal, {
        bevel: 0.004,
        bevelSegments: 3,
        uvScaleU: 3.5,
        aoFn: (vx, vy) => 0.62 + 0.38 * smoothstep(0.0, 0.024, vy),
      });

      // Animated right-side reciprocating chrome bolt carrier & curved charging handle hook
      const boltGroup = new THREE.Group();
      this._addSideProfile(
        boltGroup,
        [
          [-0.225, 0.022],
          [-0.115, 0.022],
          [-0.115, 0.045],
          [-0.225, 0.045],
        ],
        0.012,
        m.chrome,
        { x: 0.026, bevel: 0.002 }
      );
      this._addTube(
        boltGroup,
        [
          [0.026, 0.034, -0.195],
          [0.046, 0.036, -0.192],
          [0.058, isGalil ? 0.062 : 0.038, -0.184],
        ],
        0.0055,
        m.chrome,
        10,
        8
      );
      g.add(boltGroup);
      this._registerAnimPart('bolt', boltGroup);

      // Stock: Sculpted oiled-walnut Korsak-47 buttstock OR smooth tubular folding Nomad-556 skeleton stock
      if (isAK) {
        this._addSideProfile(
          g,
          [
            [0.058, -0.024],
            [0.14, -0.046, 0.325, -0.095],
            [0.335, -0.092],
            [0.338, 0.008],
            [0.19, 0.024, 0.062, 0.038],
          ],
          0.046,
          m.wood,
          { bevel: 0.007, bevelSegments: 3, uvScaleU: 2.8 }
        );
      } else {
        this._addTube(
          g,
          [
            [0, 0.024, 0.06],
            [0, 0.022, 0.31],
            [0, -0.072, 0.312],
            [0, -0.022, 0.062],
          ],
          0.0075,
          m.darkMetal,
          18,
          8
        );
      }

      // Sculpted rounded walnut / tactical handguard with curved palm swell & forearm grip AO
      this._addSideProfile(
        g,
        [
          [-0.515, -0.014],
          [-0.42, -0.032, -0.29, -0.026],
          [-0.285, 0.048],
          [-0.495, 0.052],
          [-0.52, 0.024],
        ],
        0.052,
        isAK ? m.wood : m.mlok,
        { bevel: 0.008, bevelSegments: 3, uvScaleU: 3.2 }
      );

      // Split-face crisp-beveled barrel + compensator + gas collar rings + smooth TubeGeometry gas tube
      this._addCrispLatheZ(
        g,
        [
          [0.008, -0.898],
          [0.0155, -0.898],
          [0.0176, -0.89],
          [0.0176, -0.86],
          [0.0145, -0.854],
          [0.0128, -0.848],
          [0.0142, -0.618],
          [0.0176, -0.612], // gas block barrel collar
          [0.0176, -0.592],
          [0.0146, -0.586],
          [0.015, -0.5],
        ],
        0,
        0.018,
        m.darkMetal,
        20,
        { creaseDeg: 22 }
      );
      // Curved upper gas tube + angled gas block flowing smoothly down into barrel
      this._addTube(
        g,
        [
          [0, 0.052, -0.29],
          [0, 0.052, -0.555],
          [0, 0.036, -0.592],
          [0, 0.018, -0.608],
        ],
        0.0102,
        m.darkMetal,
        14,
        10
      );

      // Sculpted hooded front sight tower + luminous HDR tritium post
      this._addSideProfile(
        g,
        [
          [-0.815, 0.018],
          [-0.78, 0.018],
          [-0.788, 0.076],
          [-0.806, 0.076],
        ],
        0.018,
        m.darkMetal,
        { bevel: 0.002 }
      );
      const frontDot = new THREE.Mesh(new THREE.SphereGeometry(0.0032, 8, 8), m.tritium);
      frontDot.position.set(0, 0.072, -0.797);
      g.add(frontDot);

      // Low-profile side dovetail rail + sleek arched glowing crimson holographic reflex sight
      this._addPicatinnyRail(g, 0, 0.066, -0.07, -0.19, 0.028, m);
      this._addHoloSight(g, 0, 0.076, -0.13, m, '#ff5b36', true);

      // Animated Sculpted Smooth Curved Korsak-47 Banana Magazine with stamped spine ribs & magwell AO
      const magGroup = new THREE.Group();
      const magMat = isAK ? m.accent : m.darkMetal;
      const bananaShape = new THREE.Shape();
      bananaShape.moveTo(-0.188, -0.026);
      bananaShape.quadraticCurveTo(-0.205, -0.125, -0.268, -0.215);
      bananaShape.lineTo(-0.332, -0.248);
      bananaShape.quadraticCurveTo(-0.268, -0.142, -0.256, -0.026);
      bananaShape.closePath();

      this._addSideProfile(magGroup, bananaShape, 0.035, magMat, {
        bevel: 0.0052,
        bevelSegments: 3,
        uvScaleU: 3.6,
        aoFn: (vx, vy) => 0.48 + 0.52 * smoothstep(-0.026, -0.13, vy),
      });
      // Stamped spine rib accent + flared floorplate lip
      const magRib = this._addSideProfile(magGroup, bananaShape, 0.039, m.darkMetal, {
        bevel: 0.002,
        bevelSegments: 1,
      });
      magRib.scale.set(1, 0.85, 0.25);
      magRib.position.set(0, -0.025, -0.19);
      g.add(magGroup);
      this._registerAnimPart('mag', magGroup);

      // Ergonomic contoured pistol grip + curved trigger guard
      this._addSideProfile(
        g,
        [
          [-0.02, -0.026],
          [0.028, -0.026],
          [0.052, -0.125],
          [0.006, -0.134],
          [-0.012, -0.075, -0.02, -0.026],
        ],
        0.035,
        isAK ? m.wood : m.polymer,
        { bevel: 0.0055, bevelSegments: 3, uvScaleU: 4.5 }
      );
      this._addTriggerAssembly(g, 0, -0.032, -0.068, m);

      this.ejectionPortLocalPos.set(0.038, 0.036, -0.15);
      this.animParts.reloadStyle = 'rifle';
      this.animParts.magPullVec.set(-0.022, -0.165, -0.04);
      this.animParts.magPullRot.set(-0.34, 0, 0.14);
      this.animParts.leftHandMagPos = new THREE.Vector3(-0.006, -0.15, -0.255);
      this.animParts.leftHandRackPos = new THREE.Vector3(0.032, 0.062, -0.175);

      this._addMuzzleFlash(g, -0.92, 0.018);
      g.position.set(0.24, -0.22, -0.32);
      return;
    }

    if (isFamas) {
      // Valkyrie-B: Sculpted bullpup chassis + arched carry handle with real arch cutout
      const famasShape = this._buildShapeFromPoints([
        [-0.39, -0.022],
        [-0.22, -0.044],
        [-0.17, -0.044],
        [-0.145, -0.132],
        [-0.095, -0.132],
        [-0.118, -0.044],
        [0.195, -0.048],
        [0.205, 0.048],
        [0.045, 0.056],
        [0.018, 0.106],
        [-0.315, 0.106],
        [-0.345, 0.054],
        [-0.395, 0.04],
      ]);
      famasShape.holes.push(
        this._buildHolePath([
          [-0.295, 0.052],
          [-0.28, 0.088],
          [-0.015, 0.088],
          [0.005, 0.052],
        ])
      );
      this._addSideProfile(g, famasShape, 0.054, m.primary, {
        bevel: 0.005,
        bevelSegments: 2,
        uvScaleU: 2.8,
      });

      // Animated charging handle nested cleanly inside the carry-handle arch
      const boltGroup = new THREE.Group();
      this._addSideProfile(
        boltGroup,
        [
          [-0.22, 0.056],
          [-0.165, 0.056],
          [-0.172, 0.078],
          [-0.215, 0.078],
        ],
        0.024,
        m.chrome,
        { bevel: 0.0025 }
      );
      g.add(boltGroup);
      this._registerAnimPart('bolt', boltGroup);

      // Top rail + compact holo sight on carry handle
      this._addPicatinnyRail(g, 0, 0.107, -0.03, -0.25, 0.028, m);
      this._addHoloSight(g, 0, 0.117, -0.14, m, '#00f5ff', true);

      // Turned LatheGeometry barrel & slotted muzzle brake + twin sleek folded bipod rods
      this._addLatheZ(
        g,
        [
          [0.0085, -0.715],
          [0.017, -0.715],
          [0.017, -0.665],
          [0.0135, -0.658],
          [0.015, -0.38],
        ],
        0,
        0.026,
        m.darkMetal,
        16
      );
      for (const sx of [-0.033, 0.033]) {
        this._addLatheZ(
          g,
          [
            [0.006, -0.37],
            [0.006, -0.12],
          ],
          sx,
          0.034,
          m.accent,
          10
        );
      }

      // Animated rear bullpup 25-round straight magazine
      const magGroup = new THREE.Group();
      this._addSideProfile(
        magGroup,
        [
          [0.058, -0.195],
          [0.116, -0.198],
          [0.122, -0.038],
          [0.064, -0.038],
        ],
        0.032,
        m.darkMetal,
        { bevel: 0.003 }
      );
      g.add(magGroup);
      this._registerAnimPart('mag', magGroup);

      this._addTriggerAssembly(g, 0, -0.042, -0.21, m);

      this.ejectionPortLocalPos.set(0.036, 0.032, 0.04);
      this.animParts.reloadStyle = 'rifle';
      this.animParts.magPullVec.set(-0.02, -0.22, 0.02);
      this.animParts.leftHandMagPos = new THREE.Vector3(-0.02, -0.125, 0.085);
      this.animParts.leftHandRackPos = new THREE.Vector3(-0.024, 0.072, -0.185);

      this._addMuzzleFlash(g, -0.74, 0.026);
      g.position.set(0.24, -0.23, -0.32);
      return;
    }

    // Sentinel-4 & Phantom-4S (Sculpted Forged Carbine Receiver, Octagonal Handguard, Crane Stock, Curved Mag)
    // Sculpted upper & lower receiver with flared magwell, brass deflector & sculpted grip tang
    this._addSideProfile(
      g,
      [
        [-0.27, -0.018],
        [-0.258, -0.046],
        [-0.178, -0.044],
        [-0.14, -0.028],
        [-0.02, -0.028],
        [0.058, -0.012],
        [0.068, 0.046],
        [0.052, 0.056],
        [-0.262, 0.056],
        [-0.272, 0.04],
      ],
      0.054,
      m.primary,
      {
        bevel: 0.0052,
        bevelSegments: 3,
        uvScaleU: 3.0,
        aoFn: (vx, vy, vz) => {
          const under = 0.56 + 0.44 * smoothstep(-0.046, 0.025, vy);
          const magLip =
            1.0 -
            0.22 *
              smoothstep(-0.27, -0.22, vz) *
              smoothstep(-0.17, -0.22, vz) *
              smoothstep(-0.01, -0.046, vy);
          return under * magLip;
        },
      }
    );

    // Animated Rear T-handle charging latch + side bolt carrier inside ejection port
    const boltGroup = new THREE.Group();
    this._addCrossSection(
      boltGroup,
      [
        [-0.022, -0.006],
        [0.022, -0.006],
        [0.018, 0.006],
        [-0.018, 0.006],
      ],
      0.018,
      0,
      0.052,
      0.072,
      m.chrome,
      { bevel: 0.0018 }
    );
    this._addSideProfile(
      boltGroup,
      [
        [-0.172, 0.023],
        [-0.106, 0.023],
        [-0.106, 0.041],
        [-0.172, 0.041],
      ],
      0.008,
      m.chrome,
      { x: 0.027, bevel: 0.0012 }
    );
    g.add(boltGroup);
    this._registerAnimPart('bolt', boltGroup);

    // Machined full-length top rail + sleek arched holographic reflex sight
    this._addPicatinnyRail(g, 0, 0.056, 0.04, -0.52, 0.031, m);
    this._addHoloSight(g, 0, 0.066, -0.115, m, '#00f5ff', false);

    // Split-face crisp-beveled buffer tube + tactical crane buttstock
    this._addCrispLatheZ(
      g,
      [
        [0.019, 0.054],
        [0.019, 0.068], // castle nut collar bevel
        [0.017, 0.072],
        [0.017, 0.27],
      ],
      0,
      0.024,
      m.darkMetal,
      18,
      { creaseDeg: 22 }
    );
    this._addSideProfile(
      g,
      [
        [0.145, -0.002],
        [0.245, -0.066],
        [0.338, -0.072],
        [0.344, 0.038],
        [0.16, 0.042],
      ],
      0.046,
      m.accent,
      { bevel: 0.0058, bevelSegments: 3, uvScaleU: 3.5 }
    );

    // Sculpted chamfered octagonal vented tactical handguard
    const hgLen = isSuppressed ? 0.255 : 0.275;
    const oct = 0.026;
    const ch = 0.016;
    const octCross = [
      [-ch, -oct],
      [ch, -oct],
      [oct, -ch],
      [oct, ch],
      [ch, oct],
      [-ch, oct],
      [-oct, ch],
      [-oct, -ch],
    ];
    this._addCrossSection(g, octCross, hgLen, 0, 0.022, -0.405, m.mlok, {
      bevel: 0.0032,
      bevelSegments: 2,
      uvScaleU: 4.5,
      uvScaleV: 4.2,
    });

    // Sleek angled tactical foregrip under handguard
    this._addSideProfile(
      g,
      [
        [-0.445, -0.004],
        [-0.35, -0.004],
        [-0.362, -0.036],
        [-0.415, -0.04],
        [-0.452, -0.02],
      ],
      0.028,
      m.polymer,
      { bevel: 0.0042 }
    );

    // Split-face crisp-beveled barrel + slotted flash hider (Sentinel-4) OR baffled suppressor (Phantom-4S)!
    let muzzleZ = -0.84;
    if (isSuppressed) {
      this._addCrispLatheZ(
        g,
        [
          [0.011, -1.034],
          [0.0195, -1.034],
          [0.0228, -1.022],
          [0.0228, -0.992],
          [0.0214, -0.986], // front heat-dissipation bevel ring
          [0.0228, -0.98],
          [0.0228, -0.774],
          [0.025, -0.766], // QD locking collar crisp chamfer
          [0.025, -0.734],
          [0.021, -0.728],
          [0.0145, -0.724],
          [0.015, -0.545],
          [0.0185, -0.538], // handguard barrel collar
          [0.0185, -0.528],
        ],
        0,
        0.024,
        m.knurledMetal,
        24,
        { uvScaleU: 2.5, uvScaleV: 3.5, creaseDeg: 22 }
      );
      muzzleZ = -1.05;
    } else {
      this._addCrispLatheZ(
        g,
        [
          [0.009, -0.838],
          [0.0155, -0.838],
          [0.0172, -0.83],
          [0.0172, -0.812],
          [0.0148, -0.808], // slotted flash-hider groove catching crisp specular line
          [0.0172, -0.802],
          [0.0172, -0.788],
          [0.013, -0.782],
          [0.0148, -0.545],
          [0.0185, -0.538],
          [0.0185, -0.528],
        ],
        0,
        0.024,
        m.darkMetal,
        22,
        { creaseDeg: 22 }
      );
    }

    // Sculpted A-frame front sight tower + luminous HDR tritium front post
    this._addSideProfile(
      g,
      [
        [-0.605, 0.022],
        [-0.562, 0.022],
        [-0.576, 0.076],
        [-0.594, 0.076],
      ],
      0.018,
      m.darkMetal,
      { bevel: 0.002 }
    );
    const fDot = new THREE.Mesh(new THREE.SphereGeometry(0.0032, 8, 8), m.tritium);
    fDot.position.set(0, 0.074, -0.585);
    g.add(fDot);

    // Animated Rifle Magazine (straight 20-rd on Phantom-4S, gently curved 30-rd on Sentinel-4) with magwell AO
    const magGroup = new THREE.Group();
    const carbineMagShape = isSuppressed
      ? this._buildShapeFromPoints([
          [-0.252, -0.156],
          [-0.19, -0.158],
          [-0.186, -0.036],
          [-0.248, -0.036],
        ])
      : this._buildShapeFromPoints([
          [-0.25, -0.036],
          [-0.188, -0.036],
          [-0.195, -0.125, -0.222, -0.2],
          [-0.282, -0.214],
          [-0.254, -0.125, -0.25, -0.036],
        ]);
    this._addSideProfile(magGroup, carbineMagShape, 0.033, m.darkMetal, {
      bevel: 0.0038,
      bevelSegments: 2,
      uvScaleU: 4.0,
      aoFn: (vx, vy) => 0.48 + 0.52 * smoothstep(-0.036, -0.135, vy),
    });
    g.add(magGroup);
    this._registerAnimPart('mag', magGroup);

    // Ergonomic contoured carbine pistol grip + curved trigger guard
    this._addSideProfile(
      g,
      [
        [-0.018, -0.024],
        [0.03, -0.02],
        [0.054, -0.126],
        [0.006, -0.135],
        [-0.01, -0.072, -0.018, -0.024],
      ],
      0.035,
      m.polymer,
      { bevel: 0.0058, bevelSegments: 3, uvScaleU: 4.5 }
    );
    this._addTriggerAssembly(g, 0, -0.032, -0.074, m);

    this.ejectionPortLocalPos.set(0.038, 0.034, -0.14);
    this.animParts.reloadStyle = 'rifle';
    this.animParts.magPullVec.set(-0.025, -0.23, -0.015);
    this.animParts.magPullRot.set(-0.14, 0, 0.14);
    this.animParts.leftHandMagPos = new THREE.Vector3(-0.018, -0.145, -0.225);
    this.animParts.leftHandRackPos = new THREE.Vector3(-0.018, 0.062, 0.07);

    this._addMuzzleFlash(g, muzzleZ, 0.024);
    g.position.set(0.24, -0.22, -0.32);
  }

  // =========================================================================
  // Firing Effects: Volumetric Muzzle Flash, Smoke Puffs & 4 Distinct 3D Casings
  // =========================================================================

  _inferShellKind() {
    const id = this.currentWeaponId;
    if (id === 'awp' || id === 'ssg08') {
      return 'sniper';
    }
    if (id === 'nova') {
      return 'shotgun';
    }
    if (['usps', 'glock', 'p250', 'deagle', 'mp9', 'mac10'].includes(id)) {
      return 'pistol';
    }
    return 'rifle';
  }

  /**
   * Eject a realistic 3D spent casing from the active weapon's ejection port.
   * @param {'rifle'|'pistol'|'sniper'|'shotgun'} kind
   */
  ejectShell(kind = 'rifle') {
    this.root.updateMatrixWorld(true);
    const spawnPos = this.ejectionPortLocalPos.clone();
    this.weaponGroup.localToWorld(spawnPos);

    let shellObj;
    let vx;
    let vy;
    let vz;
    let rxVel;
    let ryVel;
    let rzVel;
    let life;

    if (kind === 'sniper') {
      shellObj = new THREE.Mesh(this._shellAssets.sniperGeo, this._shellAssets.sniperBrassMat);
      // Dramatic, unmistakable golden .338/.308 cartridge spin & high sweeping arc clearly above scope!
      vx = 0.85 + Math.random() * 0.35;
      vy = 1.72 + Math.random() * 0.32;
      vz = -0.14 + Math.random() * 0.16;
      rxVel = 22 + Math.random() * 8;
      ryVel = 12 + Math.random() * 6;
      rzVel = 16 + Math.random() * 6;
      life = 0.82;
    } else if (kind === 'shotgun') {
      shellObj = new THREE.Group();
      shellObj.add(
        new THREE.Mesh(this._shellAssets.shotgunHeadGeo, this._shellAssets.brassMat),
        new THREE.Mesh(this._shellAssets.shotgunBodyGeo, this._shellAssets.redHullMat)
      );
      vx = 1.15 + Math.random() * 0.4;
      vy = 1.32 + Math.random() * 0.35;
      vz = 0.04 + Math.random() * 0.24;
      rxVel = 16 + Math.random() * 7;
      ryVel = 11 + Math.random() * 5;
      rzVel = 14 + Math.random() * 5;
      life = 0.72;
    } else if (kind === 'pistol') {
      shellObj = new THREE.Mesh(this._shellAssets.pistolGeo, this._shellAssets.brassMat);
      vx = 1.25 + Math.random() * 0.55;
      vy = 1.18 + Math.random() * 0.45;
      vz = -0.05 + Math.random() * 0.25;
      rxVel = 24 + Math.random() * 8;
      ryVel = 10 + Math.random() * 5;
      rzVel = 18 + Math.random() * 6;
      life = 0.5;
    } else {
      shellObj = new THREE.Mesh(this._shellAssets.rifleGeo, this._shellAssets.brassMat);
      vx = 1.32 + Math.random() * 0.55;
      vy = 1.18 + Math.random() * 0.45;
      vz = -0.1 + Math.random() * 0.3;
      rxVel = 20 + Math.random() * 7;
      ryVel = 11 + Math.random() * 5;
      rzVel = 15 + Math.random() * 5;
      life = 0.54;
    }

    shellObj.position.copy(spawnPos);
    shellObj.rotation.set(Math.random() * 1.2, Math.random() * 1.2, Math.random() * 1.2);
    shellObj.userData = {
      kind,
      vx,
      vy,
      vz,
      rxVel,
      ryVel,
      rzVel,
      life,
    };
    this.scene.add(shellObj);
    this.shells.push(shellObj);
    return shellObj;
  }

  _spawnMuzzleSmoke(suppressed) {
    const tex = this._getSmokePuffTexture();
    const puffCount = suppressed ? 1 : 2;
    this.root.updateMatrixWorld(true);
    const worldPos = this.muzzleLocalPos.clone();
    this.weaponGroup.localToWorld(worldPos);

    for (let i = 0; i < puffCount; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        color: suppressed ? 0xc8d0da : 0xe8e2d6,
        transparent: true,
        opacity: suppressed ? 0.24 : 0.42,
        depthWrite: false,
      });
      const puff = new THREE.Mesh(this.smokePuffGeo, mat);
      puff.position.set(
        worldPos.x + (Math.random() - 0.5) * 0.02,
        worldPos.y + 0.01 + Math.random() * 0.015,
        worldPos.z - 0.02 * i
      );
      const baseScale = suppressed ? 0.065 : 0.095 + Math.random() * 0.04;
      puff.scale.setScalar(baseScale);
      puff.rotation.z = Math.random() * Math.PI * 2;
      puff.userData = {
        vx: (Math.random() - 0.5) * 0.18,
        vy: 0.34 + Math.random() * 0.22,
        vz: -0.22 - Math.random() * 0.18,
        rotVel: (Math.random() - 0.5) * 2.4,
        baseScale,
        baseOpacity: mat.opacity,
        age: 0,
        duration: suppressed ? 0.34 : 0.48 + Math.random() * 0.12,
      };
      this.scene.add(puff);
      this.smokePuffs.push(puff);
    }
  }

  /**
   * Trigger muzzle flash, smoke wisp, and (unless opts.ejectShell === false) shell ejection.
   * Backward-compatible with triggerShotEffects(suppressed).
   */
  triggerShotEffects(suppressed = false, opts = {}) {
    this.root.updateMatrixWorld(true);
    const worldMuzzle = this.muzzleLocalPos.clone();
    this.weaponGroup.localToWorld(worldMuzzle);
    this.muzzleLight.position.copy(worldMuzzle);

    if (!suppressed) {
      this.muzzleTimer = this.muzzleMaxDuration;
      this.muzzleLight.intensity = 4.6;
      if (this.muzzleFlashMesh) {
        this.muzzleFlashMesh.visible = true;
        this.muzzleFlashMesh.rotation.z = Math.random() * Math.PI * 2;
        const s = 0.88 + Math.random() * 0.36;
        this.muzzleFlashMesh.scale.set(s, s, 0.9 + Math.random() * 0.3);
      }
    }

    this._spawnMuzzleSmoke(suppressed);

    if (opts?.ejectShell !== false) {
      this.ejectShell(opts?.shellKind || this._inferShellKind());
    }
  }

  addMouseSway(dx, dy) {
    this.swayX = Math.max(-0.045, Math.min(0.045, this.swayX - dx * 0.00018));
    this.swayY = Math.max(-0.045, Math.min(0.045, this.swayY + dy * 0.00018));
  }

  // =========================================================================
  // Multi-Stage 3D Reload & Bolt-Action / Pump-Action Choreography
  // =========================================================================

  _resetAnimPartsToRest() {
    const a = this.animParts;
    if (a.mag && a.magRestPos) {
      a.mag.position.copy(a.magRestPos);
      a.mag.rotation.copy(a.magRestRot);
      a.mag.visible = true;
    }
    if (a.bolt && a.boltRestPos) {
      a.bolt.position.copy(a.boltRestPos);
      a.bolt.rotation.copy(a.boltRestRot);
    }
    if (a.slide && a.slideRestPos) {
      a.slide.position.copy(a.slideRestPos);
      a.slide.rotation.copy(a.slideRestRot);
    }
    if (a.pump && a.pumpRestPos) {
      a.pump.position.copy(a.pumpRestPos);
      a.pump.rotation.copy(a.pumpRestRot);
    }
    if (a.leftHand && a.leftHandRestPos) {
      a.leftHand.position.copy(a.leftHandRestPos);
      a.leftHand.rotation.copy(a.leftHandRestRot);
    }
    if (a.rightHand && a.rightHandRestPos) {
      a.rightHand.position.copy(a.rightHandRestPos);
      a.rightHand.rotation.copy(a.rightHandRestRot);
    }
    if (a.shellInHand) {
      a.shellInHand.visible = false;
    }
    if (this.knifeBladePivot) {
      this.knifeBladePivot.rotation.set(0, 0, 0);
    }
    if (this.knifeSlashTrail) {
      this.knifeSlashTrail.visible = false;
    }
  }

  /**
   * Animate bolt-action sniper lift/pull/push/lock with right hand tracking the bolt knob.
   * Used both during live bolt-cycling after firing AND during the chambering tail of sniper reload!
   */
  _applySniperBoltCycle(t, rootPose) {
    const a = this.animParts;
    if (!a.bolt || !a.boltRestPos) {
      return;
    }
    // 0.00..0.18 reach -> 0.10..0.24 lift 62° -> 0.24..0.46 pull back -> 0.54..0.76 push -> 0.76..0.88 lock -> 0.88..1.00 return
    const lift = holdPulse(t, 0.1, 0.23, 0.76, 0.88);
    const pull = holdPulse(t, 0.22, 0.44, 0.53, 0.76);
    const handEngage = holdPulse(t, 0.0, 0.15, 0.86, 1.0);

    const boltAngle = 1.08 * lift; // +62° upward lift around Z
    const boltSlideZ = a.boltPullDist * pull;

    a.bolt.rotation.set(a.boltRestRot.x, a.boltRestRot.y, a.boltRestRot.z + boltAngle);
    a.bolt.position.set(a.boltRestPos.x, a.boltRestPos.y, a.boltRestPos.z + boltSlideZ);

    // Track exact world-in-weaponGroup position of the rotated bolt knob with right gloved hand!
    if (a.rightHand && a.rightHandRestPos && a.boltKnobOffset) {
      const cosA = Math.cos(boltAngle);
      const sinA = Math.sin(boltAngle);
      const kx = a.boltKnobOffset.x * cosA - a.boltKnobOffset.y * sinA;
      const ky = a.boltKnobOffset.x * sinA + a.boltKnobOffset.y * cosA;
      const kz = a.boltKnobOffset.z;

      const targetX = a.bolt.position.x + kx + 0.006;
      const targetY = a.bolt.position.y + ky - 0.015;
      const targetZ = a.bolt.position.z + kz + 0.018;

      a.rightHand.position.set(
        THREE.MathUtils.lerp(a.rightHandRestPos.x, targetX, handEngage),
        THREE.MathUtils.lerp(a.rightHandRestPos.y, targetY, handEngage),
        THREE.MathUtils.lerp(a.rightHandRestPos.z, targetZ, handEngage)
      );
      a.rightHand.rotation.set(
        a.rightHandRestRot.x + 0.24 * handEngage - 0.15 * pull,
        a.rightHandRestRot.y - 0.12 * handEngage,
        a.rightHandRestRot.z + 0.22 * lift
      );
    }

    // Dramatic, cinema-grade chassis cant bringing the raised chrome bolt & right hand cleanly into view!
    const cant = holdPulse(t, 0.0, 0.16, 0.82, 1.0);
    const lockJolt = pulse(t, 0.84, 0.88, 0.94);
    rootPose.x += -0.065 * cant;
    rootPose.y += 0.014 * cant - 0.009 * lockJolt;
    rootPose.z += -0.055 * cant + 0.022 * pull;
    rootPose.roll += 0.46 * cant;
    rootPose.yaw += 0.24 * cant;
    rootPose.pitch += 0.1 * cant - 0.03 * lockJolt;
  }

  /**
   * Animate Breacher 12G pump-action walnut forend slide back & snap forward with left hand locked 1:1.
   */
  _applyShotgunPumpCycle(t, rootPose) {
    const a = this.animParts;
    if (!a.pump || !a.pumpRestPos) {
      return;
    }
    const slide = holdPulse(t, 0.12, 0.42, 0.5, 0.78);
    const rackZ = 0.072 * slide;
    a.pump.position.z = a.pumpRestPos.z + rackZ;
    if (a.leftHand && a.leftHandRestPos) {
      a.leftHand.position.z = a.leftHandRestPos.z + rackZ;
    }

    const cant = holdPulse(t, 0.0, 0.16, 0.8, 1.0);
    const snapJolt = pulse(t, 0.75, 0.8, 0.88);
    rootPose.roll += 0.16 * cant;
    rootPose.pitch += 0.07 * cant + 0.035 * snapJolt;
    rootPose.z += 0.02 * slide;
  }

  /**
   * Full multi-stage weapon-specific 3D reload choreography for EVERY reloadable weapon!
   */
  _applyReloadAnimation(p, rootPose) {
    const a = this.animParts;
    const style = a.reloadStyle;
    if (style === 'none') {
      const wave = Math.sin(p * Math.PI);
      rootPose.y -= 0.12 * wave;
      rootPose.roll += 0.35 * wave;
      return;
    }

    if (style === 'p90') {
      // PDW-50: Roll to expose top 50-rd translucent mag -> lift mag off -> drop fresh mag -> top slap -> rack!
      const cant = holdPulse(p, 0.0, 0.14, 0.86, 1.0);
      const seatSlap = pulse(p, 0.68, 0.72, 0.79);
      rootPose.x += 0.025 * cant;
      rootPose.roll += -0.34 * cant;
      rootPose.yaw += -0.12 * cant;
      rootPose.pitch += 0.12 * cant - 0.045 * seatSlap;
      rootPose.y += -0.048 * cant - 0.018 * seatSlap;

      const liftOut = smoothstep(0.16, 0.37, p);
      const dropIn = 1 - smoothstep(0.45, 0.68, p);
      const isSwapping = p >= 0.38 && p <= 0.44;

      if (a.mag && a.magRestPos) {
        if (p < 0.41) {
          a.mag.position.set(
            a.magRestPos.x - 0.042 * liftOut,
            a.magRestPos.y + 0.125 * liftOut,
            a.magRestPos.z + 0.02 * liftOut
          );
          a.mag.rotation.set(
            a.magRestRot.x - 0.28 * liftOut,
            a.magRestRot.y,
            a.magRestRot.z + 0.18 * liftOut
          );
          a.mag.visible = !isSwapping;
        } else {
          const restHover = 0.012 * (1 - smoothstep(0.68, 0.73, p));
          a.mag.position.set(
            a.magRestPos.x - 0.032 * dropIn,
            a.magRestPos.y + 0.145 * dropIn + restHover,
            a.magRestPos.z + 0.015 * dropIn
          );
          a.mag.rotation.set(
            a.magRestRot.x - 0.16 * dropIn,
            a.magRestRot.y,
            a.magRestRot.z + 0.12 * dropIn
          );
          a.mag.visible = !isSwapping;
        }
      }

      // Forward charging knob rack after seating mag
      const rack = pulse(p, 0.8, 0.87, 0.93);
      if (a.bolt && a.boltRestPos) {
        a.bolt.position.z = a.boltRestPos.z + 0.048 * rack;
      }

      if (a.leftHand && a.leftHandRestPos && a.leftHandMagPos) {
        const toMag = holdPulse(p, 0.0, 0.16, 0.76, 0.84);
        const toRack = holdPulse(p, 0.78, 0.83, 0.91, 1.0);
        const handTarget = this._tmpVecA.copy(a.leftHandRestPos);

        if (toMag > 0 && a.mag) {
          const slapRaise = pulse(p, 0.65, 0.69, 0.74) * 0.04;
          const magFollow = this._tmpVecB.set(
            a.leftHandMagPos.x + (a.mag.position.x - a.magRestPos.x) * 0.75,
            a.leftHandMagPos.y + (a.mag.position.y - a.magRestPos.y) * 0.75 + slapRaise,
            a.leftHandMagPos.z + (a.mag.position.z - a.magRestPos.z) * 0.65
          );
          handTarget.lerp(magFollow, toMag);
        }
        if (toRack > 0 && a.leftHandRackPos) {
          const rackTarget = this._tmpVecB.set(
            a.leftHandRackPos.x,
            a.leftHandRackPos.y,
            a.leftHandRackPos.z + 0.048 * rack
          );
          handTarget.lerp(rackTarget, toRack);
        }
        a.leftHand.position.copy(handTarget);
      }
      return;
    }

    if (style === 'shotgun') {
      // Breacher 12G: Tilt underside port into view -> feed 3 visible red 12ga shells rhythmically -> pump walnut forend!
      const tilt = holdPulse(p, 0.0, 0.12, 0.72, 0.84);
      rootPose.roll += -0.62 * tilt;
      rootPose.pitch += 0.24 * tilt;
      rootPose.yaw += -0.18 * tilt;
      rootPose.x += -0.055 * tilt;
      rootPose.y += 0.042 * tilt;
      rootPose.z += -0.03 * tilt;

      if (p < 0.74 && a.leftHand && a.leftHandRestPos && a.leftHandMagPos) {
        const feedZone = holdPulse(p, 0.06, 0.12, 0.68, 0.74);
        const shellPhase = clamp01((p - 0.1) / 0.6) * 3.0;
        const cycle = shellPhase - Math.floor(shellPhase);
        const pushUp = pulse(cycle, 0.22, 0.64, 0.95);
        const shellBump = pulse(cycle, 0.56, 0.66, 0.78);

        if (a.shellInHand) {
          a.shellInHand.visible = p >= 0.1 && p <= 0.7 && cycle < 0.75;
        }
        const feedTarget = this._tmpVecA.set(
          a.leftHandMagPos.x,
          a.leftHandMagPos.y - 0.095 * (1 - pushUp) + 0.038 * pushUp,
          a.leftHandMagPos.z + 0.02 * (1 - pushUp)
        );
        a.leftHand.position.lerpVectors(a.leftHandRestPos, feedTarget, feedZone);
        a.leftHand.rotation.x = a.leftHandRestRot.x + 0.35 * feedZone;
        rootPose.y += 0.012 * shellBump * feedZone;
        rootPose.pitch += 0.025 * shellBump * feedZone;
      } else if (p >= 0.74) {
        const pumpT = clamp01((p - 0.74) / 0.26);
        this._applyShotgunPumpCycle(pumpT, rootPose);
      }
      return;
    }

    if (style === 'pistol') {
      // Pistols: Cant weapon -> slide mag down out of grip -> insert fresh mag up -> pull & snap 3D slide!
      const cant = holdPulse(p, 0.0, 0.14, 0.86, 1.0);
      const seatPop = pulse(p, 0.59, 0.63, 0.7);
      const slideSnap = pulse(p, 0.84, 0.87, 0.93);

      rootPose.x += -0.045 * cant;
      rootPose.roll += 0.42 * cant;
      rootPose.pitch += 0.16 * cant + 0.045 * seatPop - 0.035 * slideSnap;
      rootPose.yaw += 0.16 * cant;
      rootPose.y += 0.034 * cant + 0.016 * seatPop;

      // Magazine drop & re-insertion along exact angled grip vector
      const pullOut = smoothstep(0.14, 0.35, p);
      const pushIn = 1 - smoothstep(0.43, 0.62, p);
      const magHidden = p >= 0.36 && p <= 0.42;
      const magAmt = p < 0.39 ? pullOut : pushIn;

      if (a.mag && a.magRestPos) {
        a.mag.visible = !magHidden;
        a.mag.position.set(
          a.magRestPos.x + a.magPullVec.x * magAmt,
          a.magRestPos.y + a.magPullVec.y * magAmt,
          a.magRestPos.z + a.magPullVec.z * magAmt
        );
        a.mag.rotation.set(
          a.magRestRot.x + a.magPullRot.x * magAmt,
          a.magRestRot.y,
          a.magRestRot.z + a.magPullRot.z * magAmt
        );
      }

      // Pistol top slide rack back & snap forward
      const slidePull = holdPulse(p, 0.73, 0.82, 0.84, 0.88);
      if (a.slide && a.slideRestPos) {
        a.slide.position.z = a.slideRestPos.z + 0.056 * slidePull;
      }

      // Left hand follows magazine down/up then reaches over top to rack the pistol slide!
      if (a.leftHand && a.leftHandRestPos && a.leftHandMagPos && a.leftHandRackPos) {
        const magEngage = holdPulse(p, 0.02, 0.14, 0.62, 0.7);
        const rackEngage = holdPulse(p, 0.67, 0.74, 0.88, 1.0);
        const handPos = this._tmpVecA.copy(a.leftHandRestPos);

        if (magEngage > 0) {
          const targetMag = this._tmpVecB.set(
            a.leftHandMagPos.x + a.magPullVec.x * magAmt * 0.9,
            a.leftHandMagPos.y + a.magPullVec.y * magAmt * 0.9,
            a.leftHandMagPos.z + a.magPullVec.z * magAmt * 0.9
          );
          handPos.lerp(targetMag, magEngage);
        }
        if (rackEngage > 0) {
          const targetRack = this._tmpVecB.set(
            a.leftHandRackPos.x,
            a.leftHandRackPos.y,
            a.leftHandRackPos.z + 0.056 * slidePull
          );
          handPos.lerp(targetRack, rackEngage);
        }
        a.leftHand.position.copy(handPos);
      }
      return;
    }

    if (style === 'sniper') {
      // Bolt Snipers (Apex .338 / Ranger .308): Cant -> drop & swap box mag -> cycle 3D bolt handle with right hand!
      const magCant = holdPulse(p, 0.0, 0.14, 0.64, 0.76);
      const seatPop = pulse(p, 0.56, 0.6, 0.66);
      rootPose.x += -0.04 * magCant;
      rootPose.roll += 0.36 * magCant;
      rootPose.pitch += 0.12 * magCant + 0.035 * seatPop;
      rootPose.y += 0.015 * magCant + 0.014 * seatPop;

      const pullOut = smoothstep(0.14, 0.34, p);
      const pushIn = 1 - smoothstep(0.41, 0.59, p);
      const magHidden = p >= 0.35 && p <= 0.4;
      const magAmt = p < 0.38 ? pullOut : pushIn;

      if (a.mag && a.magRestPos) {
        a.mag.visible = !magHidden;
        a.mag.position.set(
          a.magRestPos.x + a.magPullVec.x * magAmt,
          a.magRestPos.y + a.magPullVec.y * magAmt,
          a.magRestPos.z + a.magPullVec.z * magAmt
        );
        a.mag.rotation.set(
          a.magRestRot.x + a.magPullRot.x * magAmt,
          a.magRestRot.y,
          a.magRestRot.z + a.magPullRot.z * magAmt
        );
      }

      if (a.leftHand && a.leftHandRestPos && a.leftHandMagPos) {
        const magEngage = holdPulse(p, 0.02, 0.14, 0.59, 0.7);
        if (magEngage > 0) {
          const targetMag = this._tmpVecA.set(
            a.leftHandMagPos.x + a.magPullVec.x * magAmt * 0.85,
            a.leftHandMagPos.y + a.magPullVec.y * magAmt * 0.85,
            a.leftHandMagPos.z + a.magPullVec.z * magAmt * 0.85
          );
          a.leftHand.position.lerpVectors(a.leftHandRestPos, targetMag, magEngage);
        }
      }

      // Final stage (0.64..0.98): right hand reaches up & cycles the 3D bolt handle!
      if (p >= 0.64) {
        const boltT = clamp01((p - 0.64) / 0.34);
        this._applySniperBoltCycle(boltT, rootPose);
      }
      return;
    }

    // Default 'rifle' style (Korsak-47, Nomad-556, Sentinel-4, Phantom-4S, Valkyrie-B, Wasp-9, Rattler-10):
    // Cant -> left hand grips & detaches 3D mag downward -> seats fresh mag -> racks charging handle/bolt!
    const cant = holdPulse(p, 0.0, 0.14, 0.86, 1.0);
    const seatPop = pulse(p, 0.59, 0.63, 0.7);
    const boltSnap = pulse(p, 0.85, 0.88, 0.94);

    rootPose.x += -0.042 * cant;
    rootPose.roll += 0.36 * cant;
    rootPose.pitch += 0.14 * cant + 0.04 * seatPop - 0.032 * boltSnap;
    rootPose.yaw += 0.14 * cant;
    rootPose.y += 0.018 * cant + 0.015 * seatPop;

    const pullOut = smoothstep(0.16, 0.36, p);
    const pushIn = 1 - smoothstep(0.44, 0.62, p);
    const magHidden = p >= 0.37 && p <= 0.43;
    const magAmt = p < 0.4 ? pullOut : pushIn;

    if (a.mag && a.magRestPos) {
      a.mag.visible = !magHidden;
      a.mag.position.set(
        a.magRestPos.x + a.magPullVec.x * magAmt,
        a.magRestPos.y + a.magPullVec.y * magAmt,
        a.magRestPos.z + a.magPullVec.z * magAmt
      );
      a.mag.rotation.set(
        a.magRestRot.x + a.magPullRot.x * magAmt,
        a.magRestRot.y,
        a.magRestRot.z + a.magPullRot.z * magAmt
      );
    }

    const boltPull = holdPulse(p, 0.74, 0.83, 0.85, 0.89);
    if (a.bolt && a.boltRestPos) {
      a.bolt.position.z = a.boltRestPos.z + 0.075 * boltPull;
    }

    if (a.leftHand && a.leftHandRestPos && a.leftHandMagPos && a.leftHandRackPos) {
      const magEngage = holdPulse(p, 0.02, 0.15, 0.62, 0.7);
      const rackEngage = holdPulse(p, 0.67, 0.75, 0.89, 1.0);
      const handPos = this._tmpVecA.copy(a.leftHandRestPos);

      if (magEngage > 0) {
        const targetMag = this._tmpVecB.set(
          a.leftHandMagPos.x + a.magPullVec.x * magAmt * 0.88,
          a.leftHandMagPos.y + a.magPullVec.y * magAmt * 0.88,
          a.leftHandMagPos.z + a.magPullVec.z * magAmt * 0.88
        );
        handPos.lerp(targetMag, magEngage);
      }
      if (rackEngage > 0) {
        const targetRack = this._tmpVecB.set(
          a.leftHandRackPos.x,
          a.leftHandRackPos.y,
          a.leftHandRackPos.z + 0.075 * boltPull
        );
        handPos.lerp(targetRack, rackEngage);
      }
      a.leftHand.position.copy(handPos);
    }
  }

  update(dt, weaponSystem, moveSpeedRatio, isAirborne, strafeInput = 0) {
    const active = weaponSystem?.getActiveWeapon?.();
    if (active) {
      this.setWeapon(active.id);
    }

    const safeDt = Math.max(0.0001, Math.min(0.05, Number.isFinite(dt) ? dt : 0.016));

    // Hide viewmodel completely while zoomed in sniper scope
    this.root.visible = (weaponSystem?.zoomLevel || 0) === 0;
    this.idlePhase += safeDt;

    // Reset articulated sub-parts to exact rest poses each frame before applying active animation
    this._resetAnimPartsToRest();

    // Live detail animations: HDR Satchel C4 blinking LED (> 3.0) & Molotov dancing HDR flame
    if (this.c4LedMat) {
      const blink = Math.sin(this.idlePhase * 10.5) > 0;
      this.c4LedMat.color.setHex(blink ? 0xff2b2b : 0x260404);
      if ('emissiveIntensity' in this.c4LedMat) {
        this.c4LedMat.emissiveIntensity = blink ? 4.2 : 0.12;
      }
    }
    if (this.molotovFlameGroup) {
      const flick =
        0.85 + Math.sin(this.idlePhase * 28) * 0.18 + Math.cos(this.idlePhase * 41) * 0.1;
      this.molotovFlameGroup.scale.set(0.92 + Math.sin(this.idlePhase * 19) * 0.08, flick, 0.95);
      this.molotovFlameGroup.rotation.z = Math.sin(this.idlePhase * 17) * 0.14;
    }

    // Muzzle flash taper
    if (this.muzzleTimer > 0) {
      this.muzzleTimer -= dt;
      const ratio = Math.max(0, this.muzzleTimer / this.muzzleMaxDuration);
      this.muzzleLight.intensity = 4.6 * ratio;
      if (this.muzzleFlashMesh) {
        if (this.muzzleTimer <= 0) {
          this.muzzleFlashMesh.visible = false;
        } else {
          this.muzzleFlashMesh.scale.multiplyScalar(1 + dt * 2.5);
        }
      }
    }

    // Update rising muzzle smoke puffs
    for (let i = this.smokePuffs.length - 1; i >= 0; i--) {
      const p = this.smokePuffs[i];
      const u = p.userData;
      u.age += dt;
      const t = Math.min(1, u.age / u.duration);
      p.position.x += u.vx * dt;
      p.position.y += u.vy * dt;
      p.position.z += u.vz * dt;
      u.vy *= Math.exp(-1.5 * dt);
      p.rotation.z += u.rotVel * dt;
      p.scale.setScalar(u.baseScale * (1 + t * 2.4));
      p.material.opacity = u.baseOpacity * (1 - t) * (1 - t);
      if (u.age >= u.duration) {
        this.scene.remove(p);
        p.material.dispose();
        this.smokePuffs.splice(i, 1);
      }
    }

    // Update ejected 3D casings (shared geometries/materials — remove cleanly without disposing shared assets)
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      const u = s.userData;
      u.life -= dt;
      u.vy -= 9.8 * dt;
      s.position.x += u.vx * dt;
      s.position.y += u.vy * dt;
      s.position.z += u.vz * dt;
      s.rotation.x += (u.rxVel ?? 18) * dt;
      s.rotation.y += (u.ryVel ?? 10) * dt;
      s.rotation.z += (u.rzVel ?? 14) * dt;
      if (u.life <= 0) {
        this.scene.remove(s);
        this.shells.splice(i, 1);
      }
    }

    // Walk bob + subtle idle breathing motion
    if (!isAirborne && moveSpeedRatio > 0.08) {
      this.walkPhase += dt * (7.5 + moveSpeedRatio * 5.0);
    }
    const bobAmp = isAirborne ? 0 : Math.min(1, moveSpeedRatio) * 0.014;
    const bobX = Math.cos(this.walkPhase) * bobAmp;
    const bobY = Math.abs(Math.sin(this.walkPhase)) * bobAmp * -1.3;
    const breathY = Math.sin(this.idlePhase * 1.9) * 0.0028;

    // Smooth sway recovery + strafe banking + airborne float & landing thud dip
    this.swayX *= Math.exp(-10 * safeDt);
    this.swayY *= Math.exp(-10 * safeDt);

    const targetStrafeRoll = -Math.max(-1, Math.min(1, Number(strafeInput) || 0)) * 0.055;
    this._strafeRoll += (targetStrafeRoll - this._strafeRoll) * Math.min(1, safeDt * 12);

    if (this._wasAirborne && !isAirborne) {
      // Touchdown landing thud spring impulse (feels great on jumps & bunny hops!)
      this._landDipVel = -0.62;
    }
    this._wasAirborne = Boolean(isAirborne);

    // Damped spring integration for landing dip (omega = 22, zeta = 0.72)
    const landAccel = -484 * this._landDipY - 31.6 * this._landDipVel;
    this._landDipVel += landAccel * safeDt;
    this._landDipY = Math.max(-0.065, Math.min(0.03, this._landDipY + this._landDipVel * safeDt));

    const targetAirFloat = isAirborne ? -0.022 : 0;
    this._airFloatY += (targetAirFloat - this._airFloatY) * Math.min(1, safeDt * 9);

    // Signature per-class equip / draw flourish
    const rootPose = { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 };
    const isKnife = active?.id === 'knife';
    const isPistol = ['usps', 'glock', 'p250', 'deagle'].includes(active?.id);

    let equipDrop = 0;
    if (weaponSystem?.equipTimer > 0 && weaponSystem?.equipDuration > 0) {
      const equipRem = clamp01(weaponSystem.equipTimer / weaponSystem.equipDuration);
      const easeOut = 1 - Math.pow(1 - equipRem, 2.2);
      equipDrop = easeOut * -0.26;
      if (isKnife) {
        // Talon Blade wrist-flick draw whip + ring flourish
        rootPose.roll += easeOut * 0.85;
        rootPose.yaw -= easeOut * 0.48;
        if (this.knifeBladePivot) {
          this.knifeBladePivot.rotation.x += easeOut * Math.PI * 1.75;
        }
      } else if (isPistol) {
        // Snappy pistol upward wrist snap
        rootPose.pitch -= easeOut * 0.58;
        rootPose.roll -= easeOut * 0.24;
      } else {
        // Rifle/SMG/sniper diagonal shoulder sweep
        rootPose.pitch -= easeOut * 0.32;
        rootPose.roll += easeOut * 0.34;
        rootPose.x += easeOut * 0.06;
      }
    }

    const isReloading =
      Boolean(weaponSystem?.isReloading) &&
      (weaponSystem.reloadDuration > 0 || typeof weaponSystem.reloadProgress === 'number');
    const isCyclingBolt = Boolean(weaponSystem?.isCyclingBolt);

    if (isReloading) {
      const reloadP = clamp01(
        typeof weaponSystem.reloadProgress === 'number'
          ? weaponSystem.reloadProgress
          : 1 - weaponSystem.reloadTimer / Math.max(0.001, weaponSystem.reloadDuration)
      );
      this._applyReloadAnimation(reloadP, rootPose);
    } else if (isCyclingBolt) {
      const boltP = clamp01(
        typeof weaponSystem.boltProgress === 'number'
          ? weaponSystem.boltProgress
          : weaponSystem.boltDuration > 0
            ? 1 - weaponSystem.boltTimer / weaponSystem.boltDuration
            : 0
      );
      if (this.animParts.reloadStyle === 'sniper') {
        this._applySniperBoltCycle(boltP, rootPose);
      } else if (this.animParts.reloadStyle === 'shotgun') {
        this._applyShotgunPumpCycle(boltP, rootPose);
      }
    }

    // Grenade pin-pull choreography
    if (
      !isReloading &&
      weaponSystem?.grenadePinTimer > 0 &&
      weaponSystem?.grenadePinDuration > 0 &&
      this.animParts.leftHand &&
      this.animParts.leftHandRestPos
    ) {
      const pinP = clamp01(1 - weaponSystem.grenadePinTimer / weaponSystem.grenadePinDuration);
      const pull = Math.sin(pinP * Math.PI);
      this.animParts.leftHand.position.set(
        this.animParts.leftHandRestPos.x - 0.08 * pull,
        this.animParts.leftHandRestPos.y + 0.04 * pull,
        this.animParts.leftHandRestPos.z + 0.05 * pull
      );
      rootPose.pitch += 0.18 * pull;
      rootPose.z += 0.05 * pull;
    }

    // 2nd-order damped spring recoil kickback (crisp mechanical snap + settle!)
    const kick = weaponSystem?.visualKick || 0;
    const kickDelta = Math.max(0, kick - this._prevVisualKick);
    this._prevVisualKick = kick;
    if (!isKnife && kickDelta > 0.01) {
      this._recoilSpringZVel += kickDelta * 1.85;
      this._recoilSpringPitchVel += kickDelta * 2.4;
    }
    const springK = 310;
    const springD = 26;
    this._recoilSpringZVel +=
      (-springK * this._recoilSpringZ - springD * this._recoilSpringZVel) * safeDt;
    this._recoilSpringZ = Math.max(
      -0.02,
      Math.min(0.14, this._recoilSpringZ + this._recoilSpringZVel * safeDt)
    );
    this._recoilSpringPitchVel +=
      (-springK * this._recoilSpringPitch - springD * this._recoilSpringPitchVel) * safeDt;
    this._recoilSpringPitch = Math.max(
      -0.06,
      Math.min(0.24, this._recoilSpringPitch + this._recoilSpringPitchVel * safeDt)
    );

    const kickZ = isKnife ? 0 : kick * 0.068 + this._recoilSpringZ * 0.55;
    const kickPitch = isKnife ? 0 : kick * 0.095 + this._recoilSpringPitch * 0.6;

    // Talon Blade full melee choreography (alternating LMB forehand/backhand slashes, RMB lunge stab,
    // glowing curved slash arc ribbon, AND dynamic inverted backstab-ready stance!)
    if (isKnife) {
      const targetBackstab =
        Boolean(weaponSystem?.knifeBackstabReady) && !(weaponSystem?.knifeSwingTimer > 0) ? 1 : 0;
      this._backstabBlend += (targetBackstab - this._backstabBlend) * Math.min(1, safeDt * 14);
      if (this._backstabBlend > 0.005) {
        // Inverted menacing ready-to-backstab raised grip!
        rootPose.y += 0.048 * this._backstabBlend;
        rootPose.x -= 0.032 * this._backstabBlend;
        rootPose.pitch += 0.42 * this._backstabBlend;
        rootPose.roll -= 1.05 * this._backstabBlend;
        rootPose.yaw -= 0.28 * this._backstabBlend;
      }

      const swingP = weaponSystem?.knifeSwingProgress || 0;
      const swingType = weaponSystem?.knifeAttackType;
      if (swingType && swingP > 0) {
        if (swingType === 'stab') {
          // Heavy RMB stab: quick pull-back wind-up -> explosive twisting forward lunge!
          const windup = pulse(swingP, 0.0, 0.16, 0.28);
          const thrust = pulse(swingP, 0.18, 0.38, 0.92);
          rootPose.z += 0.09 * windup - 0.34 * thrust;
          rootPose.x += 0.04 * windup - 0.14 * thrust;
          rootPose.y += 0.035 * windup - 0.03 * thrust;
          rootPose.pitch += 0.25 * windup - 0.52 * thrust;
          rootPose.roll -= 0.85 * thrust;
          rootPose.yaw += 0.32 * thrust;
          if (this.knifeSlashTrail) {
            const flare = pulse(swingP, 0.22, 0.36, 0.58);
            this.knifeSlashTrail.visible = flare > 0.02;
            this.knifeSlashTrail.material.opacity = flare * 0.55;
            this.knifeSlashTrail.rotation.set(0.15, -0.35, -0.95);
            this.knifeSlashTrail.scale.setScalar(0.85 + flare * 0.35);
          }
        } else {
          // Alternating LMB forehand (slash_left) & backhand (slash_right) wide horizontal cleave!
          const dirSign = swingType === 'slash_left' ? 1 : -1;
          const arc = smoothstep(0.05, 0.58, swingP);
          const recover = smoothstep(0.6, 1.0, swingP);
          const sweep = (arc * 2 - 1) * (1 - recover) * dirSign;
          const lunge = pulse(swingP, 0.08, 0.34, 0.85);
          rootPose.x += -0.18 * sweep - 0.05 * lunge;
          rootPose.y += -0.04 * lunge + 0.03 * Math.abs(sweep);
          rootPose.z += -0.22 * lunge;
          rootPose.yaw += 0.78 * sweep;
          rootPose.roll += -0.92 * dirSign * lunge;
          rootPose.pitch -= 0.24 * lunge;
          if (this.knifeSlashTrail) {
            const flare = pulse(swingP, 0.14, 0.34, 0.62);
            this.knifeSlashTrail.visible = flare > 0.02;
            this.knifeSlashTrail.material.opacity = flare * 0.48;
            this.knifeSlashTrail.rotation.set(0.35, -0.45, dirSign > 0 ? 0.25 : 2.6);
            this.knifeSlashTrail.scale.setScalar(0.95 + flare * 0.25);
          }
        }
      }
    }

    // Empty Pistol Slide-Lock (exposes gleaming stainless barrel/chamber!) OR live blowback recoil
    const emptySlideLock = Boolean(weaponSystem?.isEmptySlideLock?.());
    if (!isReloading && !isCyclingBolt) {
      if (emptySlideLock && this.animParts.slide && this.animParts.slideRestPos) {
        this.animParts.slide.position.z = this.animParts.slideRestPos.z + 0.046;
      } else if (kick > 0.005) {
        const blowback = Math.sin(Math.min(1, kick * 2.4) * Math.PI);
        if (this.animParts.slide && this.animParts.slideRestPos) {
          this.animParts.slide.position.z = this.animParts.slideRestPos.z + 0.044 * blowback;
        } else if (
          this.animParts.bolt &&
          this.animParts.boltRestPos &&
          this.animParts.reloadStyle === 'rifle'
        ) {
          this.animParts.bolt.position.z = this.animParts.boltRestPos.z + 0.052 * blowback;
        }
      }
    }

    // Sustained automatic barrel heat cooling smoke wisp
    const barrelHeat = weaponSystem?.barrelHeat || 0;
    if (this._heatSmokeCooldown > 0) {
      this._heatSmokeCooldown -= safeDt;
    }
    if (
      !isKnife &&
      barrelHeat > 0.38 &&
      this._heatSmokeCooldown <= 0 &&
      this.smokePuffs.length < 10 &&
      !weaponSystem?.triggerHeld
    ) {
      this._heatSmokeCooldown = 0.22;
      this._spawnMuzzleSmoke(true);
    }

    // Iconic Inspect Animation (F key): True finger-ring pivot spin for Talon Blade or rifle showcase tilt
    if (
      weaponSystem?.inspectTimer > 0 &&
      weaponSystem?.inspectDuration > 0 &&
      !isReloading &&
      !isCyclingBolt &&
      !(weaponSystem?.knifeSwingTimer > 0)
    ) {
      const t = 1 - weaponSystem.inspectTimer / weaponSystem.inspectDuration;
      if (isKnife) {
        const lift = Math.sin(t * Math.PI);
        rootPose.y += lift * 0.035;
        rootPose.roll += lift * 0.24;
        if (this.knifeBladePivot) {
          this.knifeBladePivot.rotation.x += t * Math.PI * 6;
        } else {
          rootPose.pitch += t * Math.PI * 4;
        }
      } else {
        const wave = Math.sin(t * Math.PI);
        rootPose.yaw += wave * 0.72;
        rootPose.roll += wave * -0.45;
      }
    }

    this.root.position.set(
      bobX + this.swayX + rootPose.x,
      bobY + breathY + this.swayY + equipDrop + this._landDipY + this._airFloatY + rootPose.y,
      kickZ + rootPose.z
    );
    this.root.rotation.set(
      kickPitch + rootPose.pitch,
      rootPose.yaw,
      rootPose.roll + this._strafeRoll - this.swayX * 2.2
    );
  }

  _ensureStudioEnvironment(renderer) {
    if (this._usingMapEnv || this._envInitialized || !renderer || typeof document === 'undefined') {
      return;
    }
    this._envInitialized = true;
    const prevRT =
      typeof renderer.getRenderTarget === 'function' ? renderer.getRenderTarget() : null;
    try {
      if (typeof renderer.getContext !== 'function' || !renderer.getContext()) {
        return;
      }
      const envTex = this._makeCanvasTexture(
        'vm_studio_env_v3',
        512,
        256,
        (ctx, w, h) => {
          // High-contrast studio HDR-like reflection backdrop so gunmetal & chrome gleam
          const sky = ctx.createLinearGradient(0, 0, 0, h);
          sky.addColorStop(0, '#f4f8ff');
          sky.addColorStop(0.28, '#c6d6ea');
          sky.addColorStop(0.48, '#465264');
          sky.addColorStop(0.54, '#7d7060');
          sky.addColorStop(1, '#36302a');
          ctx.fillStyle = sky;
          ctx.fillRect(0, 0, w, h);

          // Warm overhead key softbox + cool sky rim panels + crisp metallic specular bands
          ctx.fillStyle = '#fff9ee';
          ctx.fillRect(58, 18, 160, 42);
          ctx.fillStyle = '#d4ecff';
          ctx.fillRect(300, 26, 152, 36);
          ctx.fillStyle = 'rgba(255, 248, 232, 0.85)';
          ctx.fillRect(24, 88, 464, 16);
          ctx.fillStyle = 'rgba(18, 24, 34, 0.55)';
          ctx.fillRect(0, 118, w, 18);
        },
        { repeat: false }
      );
      if (!envTex) {
        return;
      }
      envTex.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
      this._envRenderTarget = pmrem.fromEquirectangular(envTex);
      if (!this._usingMapEnv) {
        this.scene.environment = this._envRenderTarget.texture;
      }
      pmrem.dispose();
    } catch {
      // Gracefully skip studio IBL in mock/headless WebGL environments
    } finally {
      if (typeof renderer.setRenderTarget === 'function') {
        renderer.setRenderTarget(prevRT);
      }
    }
  }

  render(renderer) {
    this._ensureStudioEnvironment(renderer);
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
  }

  dispose() {
    this._clearWeaponGroup();
    if (this._envRenderTarget) {
      this._envRenderTarget.dispose();
      this._envRenderTarget = null;
    }
    this.texCache.forEach((tex) => tex?.dispose?.());
    this.texCache.clear();
    if (this.smokePuffGeo) {
      this.smokePuffGeo.dispose();
    }
    if (this._shellAssets) {
      Object.values(this._shellAssets).forEach((a) => a?.dispose?.());
    }
  }
}
