/**
 * MapBuilder - Builds Three.js 3D world geometry, procedural HDR drifting-cloud sky,
 * real CubeCamera map-captured PMREM IBL, texel-snapped player-following near shadow
 * cascade + warm architectural bounce fill, baked per-vertex ambient occlusion,
 * 2-triangle 3D parallax interior windows, instanced static props (barrels, bollards,
 * sandbags, cupolas, amphorae), coherent analytical volumetric aperture config,
 * 1,600 camera-wrapping sunlit dust motes with sub-pixel energy conservation,
 * colliders, ramp physics, callout lookup, and raycast meshes.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import {
  createHdrSkyMaterial,
  createParallaxWindowMaterial,
  enhanceWorldMaterial,
  getSharedNoiseTexture,
  syncWorldAtmosphere,
  WORLD_ATMOSPHERE,
} from '../engine/WorldShaders.js';

function resolveImpactSurface(texKind = '') {
  if (texKind === 'crate' || texKind === 'wood_door') {
    return 'wood';
  }
  if (texKind.startsWith('container_') || texKind === 'metal_catwalk' || texKind === 'steel_beam') {
    return 'metal';
  }
  if (
    texKind === 'sand_ground' ||
    texKind === 'sandstone_wall' ||
    texKind === 'kasbah_ground' ||
    texKind === 'kasbah_wall'
  ) {
    return 'sand';
  }
  return 'concrete';
}

function scaleGeometryUVs(geo, repX, repY) {
  const uv = geo?.attributes?.uv;
  if (!uv || (repX === 1 && repY === 1)) {
    return;
  }
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * repX, uv.getY(i) * repY);
  }
  uv.needsUpdate = true;
}

function makePropRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildLathe(points, segments = 18) {
  const vecs = points.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(vecs, segments);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Single-mesh chamfered/rounded box with crisp flat faces, water-tight 45° specular bevels,
 * and undistorted [0..1] face UVs so crate panels & shipping containers catch IBL highlights.
 */
function createChamferedBoxGeometry(w, h, d, bevel = 0.05) {
  const b = Math.min(bevel, w * 0.16, h * 0.16, d * 0.16);
  const geo = new THREE.BoxGeometry(w, h, d, 3, 3, 3);
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const uv = geo.attributes.uv;

  const hw = w / 2;
  const hh = h / 2;
  const hd = d / 2;
  const ix = hw - b;
  const iy = hh - b;
  const iz = hd - b;

  const remapCoord = (val, half, inset) => {
    if (Math.abs(val) < half * 0.5) {
      return Math.sign(val) * (half - inset);
    }
    return val;
  };

  const remapUV = (val, size, inset) => {
    if (val > 0.1 && val < 0.5) {
      return inset / size;
    }
    if (val >= 0.5 && val < 0.9) {
      return 1 - inset / size;
    }
    return val;
  };

  for (let i = 0; i < pos.count; i++) {
    const onx = norm.getX(i);
    const ony = norm.getY(i);

    const x = remapCoord(pos.getX(i), hw, b);
    const y = remapCoord(pos.getY(i), hh, b);
    const z = remapCoord(pos.getZ(i), hd, b);

    const cx = Math.max(-ix, Math.min(ix, x));
    const cy = Math.max(-iy, Math.min(iy, y));
    const cz = Math.max(-iz, Math.min(iz, z));

    const vx = x - cx;
    const vy = y - cy;
    const vz = z - cz;
    const len = Math.hypot(vx, vy, vz);
    if (len > 1e-6) {
      const nx = vx / len;
      const ny = vy / len;
      const nz = vz / len;
      pos.setXYZ(i, cx + nx * b, cy + ny * b, cz + nz * b);
      norm.setXYZ(i, nx, ny, nz);
    } else {
      pos.setXYZ(i, x, y, z);
    }

    let uSize = w;
    let vSize = h;
    if (Math.abs(onx) > 0.5) {
      uSize = d;
      vSize = h;
    } else if (Math.abs(ony) > 0.5) {
      uSize = w;
      vSize = d;
    }
    uv.setXY(i, remapUV(uv.getX(i), uSize, b), remapUV(uv.getY(i), vSize, b));
  }

  pos.needsUpdate = true;
  norm.needsUpdate = true;
  uv.needsUpdate = true;
  return geo;
}

/**
 * Bake free 0ms per-vertex ambient occlusion onto a chamfered crate or shipping container:
 * darkens ground contact base seam and gently shades recessed panel transition bands
 * while keeping outer 45-degree specular bevels crisp and bright.
 */
function bakeCrateVertexAO(geo, w, h, d, baseY = 0) {
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const hw = w * 0.5;
  const hh = h * 0.5;
  const hd = d * 0.5;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = norm ? norm.getY(i) : 0;

    let ao = 1.0;

    // Ground/platform contact occlusion at crate bottom
    const distFromBottom = y + hh;
    if (distFromBottom < 0.16) {
      const t = Math.max(0, Math.min(1, distFromBottom / 0.16));
      ao *= (baseY <= 0.05 ? 0.64 : 0.7) + (baseY <= 0.05 ? 0.36 : 0.3) * t;
    }

    // Subtle recessed inner panel edge AO (away from proud chamfer corners)
    const rx = Math.abs(x) / Math.max(0.01, hw);
    const ry = Math.abs(y) / Math.max(0.01, hh);
    const rz = Math.abs(z) / Math.max(0.01, hd);
    const innerEdge =
      (rx > 0.72 && rx < 0.94 ? 1 : 0) +
      (ry > 0.72 && ry < 0.94 ? 1 : 0) +
      (rz > 0.72 && rz < 0.94 ? 1 : 0);
    if (innerEdge >= 2) {
      ao *= 0.9;
    } else if (innerEdge === 1) {
      ao *= 0.95;
    }

    // Slight darkening on downward-facing underside
    if (ny < -0.5) {
      ao *= 0.72;
    }

    const idx = i * 3;
    colors[idx] = ao;
    colors[idx + 1] = ao;
    colors[idx + 2] = ao;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * Create a wall BoxGeometry with cleanly banded Y rings and baked per-vertex AO:
 * - Darkens wall-floor contact seam (y < 0.7) without muddying the mid-wall
 * - Darkens under roofline cornices on tall masonry walls
 * - Darkens inside Dustline B Tunnels for grounded interior contrast
 */
function createWallBoxGeometryWithAO(b, mapId, hasCornice, interiorZones = null) {
  const tallWall = b.h > 2.2;
  const geo = tallWall
    ? new THREE.BoxGeometry(b.w, b.h, b.d, 1, 3, 1)
    : new THREE.BoxGeometry(b.w, b.h, b.d, 1, 1, 1);

  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const uv = geo.attributes.uv;
  const hh = b.h * 0.5;

  // Reposition the 2 interior horizontal rings to hug base seam (0.72m) & top cornice band (0.58m)
  if (tallWall) {
    const baseBand = Math.min(0.72, b.h * 0.24);
    const topBand = Math.min(0.58, b.h * 0.22);
    const lowerMidY = -hh + baseBand;
    const upperMidY = hh - topBand;
    const eps = b.h * 0.06;

    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const ny = norm ? norm.getY(i) : 0;
      let newY = y;
      if (Math.abs(y + hh / 3) < eps) {
        newY = lowerMidY;
      } else if (Math.abs(y - hh / 3) < eps) {
        newY = upperMidY;
      }
      if (newY !== y) {
        pos.setY(i, newY);
        if (uv && Math.abs(ny) < 0.5) {
          uv.setY(i, (newY + hh) / b.h);
        }
      }
    }
    pos.needsUpdate = true;
    if (uv) {
      uv.needsUpdate = true;
    }
  }

  const colors = new Float32Array(pos.count * 3);
  const zones = Array.isArray(interiorZones) ? interiorZones : [];

  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i);
    const ly = pos.getY(i);
    const lz = pos.getZ(i);
    const ny = norm ? norm.getY(i) : 0;

    const worldX = b.x + lx;
    const worldY = b.y + hh + ly;
    const worldZ = b.z + lz;

    let ao = 1.0;

    // 1. Crisp wall-floor base seam occlusion (y < 0.72m)
    if (b.y <= 0.1 && worldY < 0.72 && ny < 0.5) {
      const t = Math.max(0, Math.min(1, worldY / 0.72));
      ao *= 0.62 + 0.38 * t;
    }

    // 2. Under roofline cornice shadow band on tall masonry walls
    const distFromTop = hh - ly;
    if (hasCornice && b.h >= 6.0 && distFromTop < 0.56 && Math.abs(ny) < 0.5) {
      const t = Math.max(0, Math.min(1, distFromTop / 0.56));
      ao *= 0.78 + 0.22 * t;
    }

    // 3. Elevated lintel/roof underside darkening
    if (ny < -0.5) {
      ao *= b.y >= 3.0 ? 0.64 : 0.74;
    }

    // 4. Enclosed interior zones AO (tunnels, palace halls, shrines, caves)
    for (let zIdx = 0; zIdx < zones.length; zIdx++) {
      const zn = zones[zIdx];
      if (worldX >= zn.minX && worldX <= zn.maxX && worldZ >= zn.minZ && worldZ <= zn.maxZ) {
        const edgeX = Math.min(worldX - zn.minX, zn.maxX - worldX);
        const edgeZ = Math.min(worldZ - zn.minZ, zn.maxZ - worldZ);
        const feather = Math.min(1, Math.max(0, Math.min(edgeX, edgeZ) / 3.5));
        ao *= 1.0 - 0.2 * feather;
        if (worldY > 4.6 && ny < 0.5) {
          ao *= 0.85;
        }
        break;
      }
    }

    const idx = i * 3;
    colors[idx] = ao;
    colors[idx + 1] = ao;
    colors[idx + 2] = ao;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * Bake per-vertex AO onto curved architectural arches & pilasters (base plinth + inner intrados).
 */
function bakeArchVertexAO(geo, { isPilaster = false, springY = 5.0 } = {}) {
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const ny = norm ? norm.getY(i) : 0;
    let ao = 1.0;

    if (isPilaster) {
      if (y < 0.42) {
        ao *= 0.66 + 0.34 * Math.max(0, y / 0.42);
      }
      if (y > springY - 0.36 && y < springY) {
        ao *= 0.84;
      }
    } else {
      // Darken underside intrados of arch ring facing downward
      if (ny < -0.1) {
        ao *= 0.72 + 0.28 * Math.max(0, 1 + ny);
      }
    }

    const idx = i * 3;
    colors[idx] = ao;
    colors[idx + 1] = ao;
    colors[idx + 2] = ao;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * Bake subtle ground-contact and underside AO onto shared sculpted props (barrels, bollards,
 * sandbags, amphorae, cupolas).
 */
function bakePropVertexAO(geo, { groundBand = 0.14, groundDark = 0.68, underDark = 0.8 } = {}) {
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);

  let minY = Infinity;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < minY) {
      minY = y;
    }
  }

  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) - minY;
    const ny = norm ? norm.getY(i) : 0;
    let ao = 1.0;

    if (groundBand > 0 && y < groundBand) {
      const t = Math.max(0, Math.min(1, y / groundBand));
      ao *= groundDark + (1.0 - groundDark) * t;
    }
    if (ny < -0.25) {
      ao *= underDark + (1.0 - underDark) * Math.max(0, 1 + ny);
    }

    const idx = i * 3;
    colors[idx] = ao;
    colors[idx + 1] = ao;
    colors[idx + 2] = ao;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function bakeRampVertexAO(geo) {
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const ny = norm ? norm.getY(i) : 0;
    let ao = 1.0;
    if (y < 0.15 && ny < 0.5) {
      ao *= 0.72 + 0.28 * Math.max(0, y / 0.15);
    }
    const idx = i * 3;
    colors[idx] = ao;
    colors[idx + 1] = ao;
    colors[idx + 2] = ao;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

export class MapBuilder {
  /**
   * @param {THREE.Scene} scene
   * @param {import('../engine/TextureFactory.js').TextureFactory} textureFactory
   * @param {THREE.WebGLRenderer|null} [renderer=null]
   */
  constructor(scene, textureFactory, renderer = null) {
    this.scene = scene;
    this.textureFactory = textureFactory;
    this.mapGroup = null;
    this.currentMap = null;
    this.colliders = []; // AABB boxes { minX, maxX, minY, maxY, minZ, maxZ, wallbangable }
    this.ramps = [];
    this.worldMeshes = []; // Meshes used for bullet & line-of-sight raycasting
    this.waypointMap = new Map();
    this._ownedMaterials = [];
    this._ownedTextures = [];
    this._sharedPropMats = null;
    this._sharedPropGeos = null;
    this._lastRenderer = renderer;
    this._softwareWebGL = Boolean(textureFactory?.softwareWebGL);
    this._envRenderTarget = null;
    this._envBuildId = 0;
    this._envCapturedForBuildId = -1;

    // Live atmospheric & dynamic shadow handles
    this._noiseTexture =
      typeof textureFactory?.getNoiseTexture === 'function'
        ? textureFactory.getNoiseTexture()
        : getSharedNoiseTexture();
    this._skyMesh = null;
    this._skyMaterial = null;
    this._dustPoints = null;
    this._dustMaterial = null;
    this._fallbackLightShafts = [];
    this._volumetricsActive = true;
    this._volumetricConfig = null;
    this._atmosphereTime = 0;
    this._externalAtmosphereDriven = false;

    // Texel-snapped near shadow cascade state
    this._sunLight = null;
    this._sunDir = new THREE.Vector3(0.55, 0.72, 0.38).normalize();
    this._sunRight = new THREE.Vector3(1, 0, 0);
    this._sunUp = new THREE.Vector3(0, 1, 0);
    this._shadowDist = 78;
    this._shadowHalfExtent = 18;
    this._shadowMapSize = 2048;
    this._shadowsEnabled = true;

    // Strict per-map PointLight budget (<= 4 per map for 60 FPS PBR fragment performance)
    this._mapPointLightBudget = 4;
    this._mapPointLightsAdded = 0;

    // Prop instancing collectors populated during build()
    this._pendingBarrels = null;
    this._pendingBollards = null;
    this._pendingSandbags = null;
    this._pendingCupolas = null;
    this._pendingAmphorae = null;
    this._pendingBraziers = null;
    this._pendingParallaxWindows = null;
    this._pendingPointLights = null;
  }

  _trackMaterial(mat) {
    this._ownedMaterials.push(mat);
    return mat;
  }

  _trackTexture(tex) {
    this._ownedTextures.push(tex);
    return tex;
  }

  clear() {
    this._envBuildId++;
    this._envCapturedForBuildId = -1;
    if (this._envRenderTarget) {
      this._envRenderTarget.dispose();
      this._envRenderTarget = null;
    }
    if (this.scene && this.scene.environment) {
      this.scene.environment = null;
    }
    if (this.mapGroup) {
      this.scene.remove(this.mapGroup);
      const disposedGeos = new Set();
      this.mapGroup.traverse((obj) => {
        if (obj.geometry && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        if (obj.isInstancedMesh && typeof obj.dispose === 'function') {
          obj.dispose();
        }
      });
      this.mapGroup = null;
    }
    if (this._sharedPropGeos) {
      for (const geo of Object.values(this._sharedPropGeos)) {
        geo.dispose();
      }
      this._sharedPropGeos = null;
    }
    for (const mat of this._ownedMaterials) {
      mat.dispose();
    }
    for (const tex of this._ownedTextures) {
      tex.dispose();
    }
    this._ownedMaterials = [];
    this._ownedTextures = [];
    this._sharedPropMats = null;
    this._skyMesh = null;
    this._skyMaterial = null;
    this._dustPoints = null;
    this._dustMaterial = null;
    this._fallbackLightShafts = [];
    this._volumetricConfig = null;
    this._sunLight = null;
    this._pendingBarrels = null;
    this._pendingBollards = null;
    this._pendingSandbags = null;
    this._pendingCupolas = null;
    this._pendingAmphorae = null;
    this._pendingBraziers = null;
    this._pendingParallaxWindows = null;
    this._pendingPointLights = null;
    this._mapPointLightsAdded = 0;
    this.colliders = [];
    this.ramps = [];
    this.worldMeshes = [];
    this.waypointMap.clear();
  }

  _enhancePropMaterial(mat, opts = {}) {
    if (this._softwareWebGL) {
      return mat;
    }
    return enhanceWorldMaterial(mat, {
      noiseTex: this._noiseTexture,
      macroScale: 0.09,
      macroStrength: 0.08,
      roughnessBreakup: 0.08,
      baseWear: false,
      worldFog: true,
      ...opts,
    });
  }

  _initSharedPropMaterials() {
    this._sharedPropMats = {
      darkIron: this._trackMaterial(
        this._enhancePropMaterial(
          new THREE.MeshStandardMaterial({
            color: 0x262b31,
            roughness: 0.36,
            metalness: 0.82,
            envMapIntensity: 1.3,
          })
        )
      ),
      brushedSteel: this._trackMaterial(
        this._enhancePropMaterial(
          new THREE.MeshStandardMaterial({
            color: 0x626e7c,
            roughness: 0.28,
            metalness: 0.82,
            envMapIntensity: 1.35,
          })
        )
      ),
      woodBeam: this._trackMaterial(
        this._enhancePropMaterial(
          new THREE.MeshStandardMaterial({
            color: 0x5c3c22,
            roughness: 0.84,
            metalness: 0.04,
            envMapIntensity: 0.52,
          })
        )
      ),
      lanternGlow: this._trackMaterial(
        new THREE.MeshStandardMaterial({
          color: 0xffdf9a,
          emissive: 0xffa62e,
          emissiveIntensity: 3.1,
          roughness: 0.16,
          metalness: 0.08,
          envMapIntensity: 1.2,
        })
      ),
      ledWhite: this._trackMaterial(
        new THREE.MeshStandardMaterial({
          color: 0xf6fcff,
          emissive: 0xdcf2ff,
          emissiveIntensity: 3.0,
          roughness: 0.15,
          metalness: 0.06,
        })
      ),
      bollardYellowAO: this._trackMaterial(
        this._enhancePropMaterial(
          new THREE.MeshStandardMaterial({
            color: 0xe6ad1e,
            roughness: 0.32,
            metalness: 0.42,
            envMapIntensity: 1.2,
            vertexColors: true,
          })
        )
      ),
      accentOrange: this._trackMaterial(
        this._enhancePropMaterial(
          new THREE.MeshStandardMaterial({
            color: 0xff8c1a,
            emissive: 0x6b2c00,
            emissiveIntensity: 0.55,
            roughness: 0.36,
            metalness: 0.3,
            envMapIntensity: 1.15,
          })
        )
      ),
      ballisticGlass: this._trackMaterial(
        new THREE.MeshStandardMaterial({
          color: 0x90d0f5,
          roughness: 0.08,
          metalness: 0.25,
          envMapIntensity: 1.5,
          transparent: true,
          opacity: 0.34,
        })
      ),
      woodVine: this._trackMaterial(
        this._enhancePropMaterial(
          new THREE.MeshStandardMaterial({
            color: 0x3b4729,
            roughness: 0.88,
            metalness: 0.02,
            envMapIntensity: 0.42,
          })
        )
      ),
      templeBronze: this._trackMaterial(
        this._enhancePropMaterial(
          new THREE.MeshStandardMaterial({
            color: 0x9c8248,
            roughness: 0.42,
            metalness: 0.56,
            envMapIntensity: 1.15,
          })
        )
      ),
      brazierEmbers: this._trackMaterial(
        new THREE.MeshStandardMaterial({
          color: 0xff5a18,
          emissive: 0xff4500,
          emissiveIntensity: 3.4,
          roughness: 0.35,
          metalness: 0.05,
        })
      ),
      brazierFlame: this._trackMaterial(
        new THREE.MeshStandardMaterial({
          color: 0xfff0b0,
          emissive: 0xffa824,
          emissiveIntensity: 4.1,
          roughness: 0.14,
          metalness: 0.0,
        })
      ),
    };
  }

  _initSharedPropGeometries() {
    // Shared sculpted lathe & capsule geometries reused across instanced props
    const barrel = bakePropVertexAO(
      buildLathe(
        [
          [0.001, 0.0],
          [0.335, 0.0],
          [0.354, 0.022],
          [0.354, 0.045],
          [0.336, 0.055],
          [0.336, 0.305],
          [0.356, 0.328],
          [0.356, 0.355],
          [0.336, 0.378],
          [0.336, 0.582],
          [0.356, 0.605],
          [0.356, 0.632],
          [0.336, 0.655],
          [0.336, 0.91],
          [0.355, 0.925],
          [0.355, 0.96],
          [0.33, 0.962],
          [0.318, 0.935],
          [0.001, 0.935],
        ],
        20
      ),
      { groundBand: 0.16, groundDark: 0.65 }
    );

    const bollardBody = bakePropVertexAO(
      buildLathe(
        [
          [0.001, 0.0],
          [0.195, 0.0],
          [0.19, 0.045],
          [0.12, 0.068],
          [0.112, 0.89],
          [0.102, 0.95],
          [0.072, 0.995],
          [0.032, 1.018],
          [0.001, 1.024],
        ],
        16
      ),
      { groundBand: 0.14, groundDark: 0.66 }
    );

    const bollardBand = new THREE.CylinderGeometry(0.117, 0.117, 0.14, 16);

    // Canonical plump sculpted sandbag bolster for 1-draw-call InstancedMesh batching
    const sandbagBolster = new THREE.CapsuleGeometry(0.22, 0.68, 6, 12);
    sandbagBolster.rotateZ(Math.PI / 2);
    sandbagBolster.scale(1.0, 0.56, 0.94);
    bakePropVertexAO(sandbagBolster, { groundBand: 0.09, groundDark: 0.7, underDark: 0.76 });

    const amphora = bakePropVertexAO(
      buildLathe(
        [
          [0.001, 0.0],
          [0.16, 0.0],
          [0.18, 0.06],
          [0.29, 0.24],
          [0.35, 0.48],
          [0.33, 0.68],
          [0.21, 0.82],
          [0.15, 0.94],
          [0.19, 1.03],
          [0.21, 1.07],
          [0.175, 1.08],
          [0.13, 0.98],
          [0.001, 0.92],
        ],
        18
      ),
      { groundBand: 0.15, groundDark: 0.66 }
    );

    const cupolaDome = bakePropVertexAO(
      buildLathe(
        [
          [1.65, 0.0],
          [1.68, 0.22],
          [1.58, 0.34],
          [1.62, 0.72],
          [1.56, 1.18],
          [1.34, 1.66],
          [0.98, 2.08],
          [0.52, 2.38],
          [0.18, 2.58],
          [0.08, 2.75],
          [0.11, 2.86],
          [0.04, 3.04],
          [0.001, 3.22],
        ],
        20
      ),
      { groundBand: 0.32, groundDark: 0.72 }
    );

    this._sharedPropGeos = {
      barrel,
      bollardBody,
      bollardBand,
      sandbagBolster,
      amphora,
      cupolaDome,
      lanternHood: buildLathe(
        [
          [0.001, 0.36],
          [0.045, 0.32],
          [0.065, 0.27],
          [0.26, 0.14],
          [0.28, 0.11],
          [0.21, 0.1],
        ],
        12
      ),
      lanternBase: buildLathe(
        [
          [0.2, -0.18],
          [0.15, -0.26],
          [0.06, -0.32],
          [0.001, -0.36],
        ],
        12
      ),
      lanternGlass: buildLathe(
        [
          [0.125, -0.19],
          [0.165, -0.08],
          [0.185, 0.04],
          [0.16, 0.11],
        ],
        12
      ),
      highBayBell: buildLathe(
        [
          [0.001, 0.56],
          [0.15, 0.54],
          [0.17, 0.36],
          [0.34, 0.22],
          [0.54, 0.04],
          [0.58, 0.0],
          [0.54, -0.02],
          [0.32, 0.16],
        ],
        16
      ),
      brazierStone: (() => {
        const raw = buildLathe(
          [
            [0.001, 0.0],
            [0.5, 0.0],
            [0.48, 0.14],
            [0.38, 0.2],
            [0.36, 0.32],
            [0.25, 0.4],
            [0.21, 0.88],
            [0.29, 0.98],
            [0.48, 1.12],
            [0.56, 1.32],
            [0.54, 1.44],
            [0.45, 1.44],
            [0.41, 1.24],
            [0.001, 1.2],
          ],
          8
        );
        const flat = raw.toNonIndexed();
        raw.dispose();
        flat.computeVertexNormals();
        return bakePropVertexAO(flat, { groundBand: 0.22, groundDark: 0.64, underDark: 0.78 });
      })(),
      brazierEmbers: buildLathe(
        [
          [0.4, 1.22],
          [0.36, 1.33],
          [0.24, 1.39],
          [0.001, 1.42],
        ],
        12
      ),
      brazierFlame: buildLathe(
        [
          [0.24, 1.31],
          [0.28, 1.44],
          [0.19, 1.62],
          [0.22, 1.72],
          [0.1, 1.94],
          [0.001, 2.1],
        ],
        7
      ),
      parallaxQuad: new THREE.PlaneGeometry(1, 1),
    };
  }

  _tryAddMapPointLight(parent, color, intensity, distance, decay = 1.6, x = 0, y = 0, z = 0) {
    if (this._mapPointLightsAdded >= this._mapPointLightBudget) {
      return null;
    }
    const pt = new THREE.PointLight(color, intensity, distance, decay);
    pt.position.set(x, y, z);
    parent.add(pt);
    this._mapPointLightsAdded++;
    return pt;
  }

  build(mapData, shadowsEnabled = true) {
    this.clear();
    this.currentMap = mapData;
    this._shadowsEnabled = Boolean(shadowsEnabled);
    this.mapGroup = new THREE.Group();
    this.mapGroup.name = `map_${mapData.id}`;

    const theme = mapData.theme;
    // Sync shared world shader uniforms (sun dir, height-exp fog, sand/moss drift, puddles)
    syncWorldAtmosphere(theme, mapData.id);
    // Keep Three.js scene fog synced for non-world entities (operators, grenades, tracers)
    const mapSpan = Math.max(
      (mapData.bounds?.maxX ?? 40) - (mapData.bounds?.minX ?? -40),
      (mapData.bounds?.maxZ ?? 40) - (mapData.bounds?.minZ ?? -40)
    );
    const fogNear = theme.fogNear ?? (mapSpan > 90 ? 52 : 42);
    const fogFar = theme.fogFar ?? (mapSpan > 90 ? 168 : 126);
    this.scene.fog = new THREE.Fog(theme.fogColor, fogNear, fogFar);

    this._initSharedPropMaterials();
    this._initSharedPropGeometries();
    this._pendingBarrels = { barrel_rust: [], barrel_blue: [] };
    this._pendingBollards = [];
    this._pendingSandbags = [];
    this._pendingCupolas = [];
    this._pendingAmphorae = [];
    this._pendingBraziers = [];
    this._pendingParallaxWindows = [];
    this._pendingPointLights = [];
    this._mapPointLightsAdded = 0;

    // 1. Procedural HDR Drifting-Cloud Sky Dome (radius 220m, drives Karis bloom & real CubeCamera IBL)
    this._buildSky(theme);

    // 2. Layered Lighting: Hemisphere + Texel-Snapped Near Shadow Sun + Warm Bounce & Cool Fill
    const hemi = new THREE.HemisphereLight(theme.hemiSky, theme.hemiGround, theme.hemiIntensity);
    this.mapGroup.add(hemi);

    this._configureSunBasis(theme.sunPos);
    const sun = new THREE.DirectionalLight(theme.sunColor, theme.sunIntensity);
    sun.position.copy(this._sunDir).multiplyScalar(this._shadowDist);
    sun.target.position.set(0, 0, 0);
    if (shadowsEnabled) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(this._shadowMapSize, this._shadowMapSize);
      sun.shadow.camera.near = 10;
      sun.shadow.camera.far = 165;
      sun.shadow.camera.left = -this._shadowHalfExtent;
      sun.shadow.camera.right = this._shadowHalfExtent;
      sun.shadow.camera.top = this._shadowHalfExtent;
      sun.shadow.camera.bottom = -this._shadowHalfExtent;
      sun.shadow.bias = -0.00035;
      sun.shadow.normalBias = 0.028;
    }
    this._sunLight = sun;
    this.mapGroup.add(sun);
    this.mapGroup.add(sun.target);
    this.updateNearShadow({ x: 0, y: 0, z: 0 });

    // Opposite-azimuth sky fill so shadow sides reveal crisp PBR bump & roughness detail
    const fill = new THREE.DirectionalLight(
      theme.fillColor || 0x8cb4e0,
      theme.fillIntensity ?? 0.3
    );
    fill.position.set(-theme.sunPos[0] * 0.75, 32, -theme.sunPos[2] * 0.75);
    this.mapGroup.add(fill);

    // Broad warm architectural bounce directional light covering far architecture beyond ±18m cascade
    const warmBounceColor =
      theme.skyStyle === 'industrial'
        ? 0xffd2a4
        : theme.skyStyle === 'desert'
          ? 0xf0c286
          : theme.skyStyle === 'jungle'
            ? 0xb6d99a
            : theme.skyStyle === 'kasbah'
              ? 0xf2b58a
              : 0xffe6c4;
    const warmBounceIntensity =
      theme.skyStyle === 'industrial'
        ? 0.24
        : theme.skyStyle === 'desert'
          ? 0.26
          : theme.skyStyle === 'jungle'
            ? 0.26
            : theme.skyStyle === 'kasbah'
              ? 0.28
              : 0.18;
    const bounceLight = new THREE.DirectionalLight(warmBounceColor, warmBounceIntensity);
    bounceLight.position.set(theme.sunPos[0] * 0.45, 26, -theme.sunPos[2] * 0.65);
    this.mapGroup.add(bounceLight);

    // Warm overhead accents on bombsites when not already lit by explicit site lanterns/braziers
    const hasExplicitLights = (mapData.props || []).some(
      (p) => p.type === 'lantern' || p.type === 'brazier'
    );
    if (!hasExplicitLights) {
      for (const site of Object.values(mapData.bombsites)) {
        this._tryAddMapPointLight(
          this.mapGroup,
          theme.skyStyle === 'industrial' ? 0xffcb80 : 0xffbe70,
          1.15,
          26,
          1.6,
          site.x,
          site.y + 6.5,
          site.z
        );
      }
    }

    // 3. High-Res PBR Ground Plane (with world-space breakup & Cargo Depot wet concrete puddles)
    const sizeX = mapData.bounds.maxX - mapData.bounds.minX + 10;
    const sizeZ = mapData.bounds.maxZ - mapData.bounds.minZ + 10;
    const groundGeo = new THREE.PlaneGeometry(sizeX, sizeZ);
    const groundMat = this.textureFactory.getMaterial(
      theme.groundTexture,
      Math.round(sizeX / 4),
      Math.round(sizeZ / 4)
    );
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    ground.userData = { isWorld: true, wallbangable: false, surface: theme.surfaceType };
    this.mapGroup.add(ground);
    this.worldMeshes.push(ground);

    // 4. Static World Architecture, Chamfered Crates/Containers, Baked Vertex AO, Colliders & Cornices
    const corniceKinds = new Set([
      'sandstone_wall',
      'plaster_wall',
      'kasbah_plaster',
      'kasbah_wall',
      'temple_stone',
    ]);
    const effectiveInteriorZones =
      Array.isArray(theme.interiorZones) && theme.interiorZones.length > 0
        ? theme.interiorZones
        : mapData.id === 'de_dustline' && (mapData.bounds?.maxX ?? 40) <= 44
          ? [{ minX: -39.5, maxX: -13.5, minZ: -8.5, maxZ: 15.5 }]
          : [];

    // Group static architectural boxes & crates by (texKind, wallbangable) so we merge each group
    // into a single draw call (cuts Sandstorm draw calls 3-5x while keeping wallbang & surface tags intact!)
    const boxBatches = new Map();
    const crateShadowGeos = [];

    for (const b of mapData.boxes) {
      const texKind = b.tex || 'sandstone_wall';
      const isCrate = texKind === 'crate';
      const isContainer = texKind.startsWith('container_');
      const hasCornice =
        Boolean(theme.addWallCornices) &&
        corniceKinds.has(texKind) &&
        b.h >= 6.0 &&
        (b.w >= 5.0 || b.d >= 5.0);

      let geo;
      if (isCrate) {
        geo = bakeCrateVertexAO(
          createChamferedBoxGeometry(b.w, b.h, b.d, 0.055),
          b.w,
          b.h,
          b.d,
          b.y
        );
      } else if (isContainer) {
        geo = bakeCrateVertexAO(
          createChamferedBoxGeometry(b.w, b.h, b.d, 0.065),
          b.w,
          b.h,
          b.d,
          b.y
        );
      } else {
        geo = createWallBoxGeometryWithAO(b, mapData.id, hasCornice, effectiveInteriorZones);
      }

      const hasVerticalBands =
        texKind === 'concrete_wall' || texKind === 'plaster_wall' || texKind === 'kasbah_plaster';
      const repX = isCrate ? 1 : Math.max(1, Math.round(Math.max(b.w, b.d) / 3.8));
      const repY = isCrate || hasVerticalBands ? 1 : Math.max(1, Math.round(b.h / 3.8));
      scaleGeometryUVs(geo, repX, repY);
      geo.translate(b.x, b.y + b.h / 2, b.z);

      const wallbangable = Boolean(b.wallbangable);
      const batchKey = `${texKind}|${wallbangable ? 1 : 0}`;
      let batch = boxBatches.get(batchKey);
      if (!batch) {
        batch = { texKind, wallbangable, geos: [] };
        boxBatches.set(batchKey, batch);
      }
      batch.geos.push(geo);

      // Soft grounded contact shadow under floor crates/containers (even when shadow maps are off!)
      if ((isCrate || isContainer) && b.y <= 0.12) {
        const sGeo = new THREE.PlaneGeometry(b.w + 0.36, b.d + 0.36);
        sGeo.rotateX(-Math.PI / 2);
        sGeo.translate(b.x, 0.018, b.z);
        crateShadowGeos.push(sGeo);
      }

      this.colliders.push({
        minX: b.x - b.w / 2,
        maxX: b.x + b.w / 2,
        minY: b.y,
        maxY: b.y + b.h,
        minZ: b.z - b.d / 2,
        maxZ: b.z + b.d / 2,
        wallbangable,
        surface: resolveImpactSurface(texKind),
      });

      if (theme.addWallCornices) {
        this._addWallCornice(b, shadowsEnabled);
      }
    }

    for (const batch of boxBatches.values()) {
      const mat = this.textureFactory.getMaterial(batch.texKind, 1, 1, { vertexColors: true });
      const merged = batch.geos.length === 1 ? batch.geos[0] : mergeGeometries(batch.geos, false);
      if (batch.geos.length > 1) {
        for (const g of batch.geos) {
          g.dispose();
        }
      }
      if (!merged) {
        continue;
      }
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = shadowsEnabled;
      mesh.receiveShadow = shadowsEnabled;
      mesh.userData = {
        isWorld: true,
        wallbangable: batch.wallbangable,
        materialKind: batch.texKind,
        surface: resolveImpactSurface(batch.texKind),
      };
      this.mapGroup.add(mesh);
      this.worldMeshes.push(mesh);
    }

    if (crateShadowGeos.length > 0) {
      const mergedShadows =
        crateShadowGeos.length === 1 ? crateShadowGeos[0] : mergeGeometries(crateShadowGeos, false);
      if (crateShadowGeos.length > 1) {
        for (const g of crateShadowGeos) {
          g.dispose();
        }
      }
      if (mergedShadows) {
        const shadowMat = this._trackMaterial(
          new THREE.MeshBasicMaterial({
            color: 0x05080d,
            transparent: true,
            opacity: 0.28,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -1,
          })
        );
        const shadowMesh = new THREE.Mesh(mergedShadows, shadowMat);
        shadowMesh.name = 'crate_contact_shadows';
        this.mapGroup.add(shadowMesh);
      }
    }

    // 5. Sloped Ramps (extruded wedge geometry with ground-seam vertex AO)
    for (const r of mapData.ramps || []) {
      const mesh = this._createRampMesh(r, shadowsEnabled);
      this.mapGroup.add(mesh);
      this.worldMeshes.push(mesh);
      this.ramps.push(r);
    }

    // 6. Stenciled Decals (Bombsites A/B, Directional Site Signs, 3jsAim Graffiti, Spray Wall)
    for (const d of mapData.decals || []) {
      const geo = new THREE.PlaneGeometry(d.w, d.h);
      const isSign = d.kind.startsWith('sign_site_');
      const mat = this.textureFactory.getMaterial(d.kind, 1, 1, {
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        roughness: isSign ? 0.7 : 0.88,
        metalness: 0.04,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(d.x, d.y, d.z);
      mesh.rotation.x = d.rotX || 0;
      mesh.rotation.y = d.rotY || 0;
      this.mapGroup.add(mesh);
    }

    // 7. Lean Sculpted Architectural Details & Instanced Environmental Props
    for (const prop of mapData.props || []) {
      this._buildProp(prop, shadowsEnabled);
    }
    this._flushInstancedProps(shadowsEnabled);

    // 8. Map-Specific Sculpted Landmarks (Instanced Cupolas/Amphorae; HVAC Conduits) + 3D Parallax Windows
    this._buildMapArchitecturalAccents(mapData, shadowsEnabled);
    this._buildParallaxWindows(mapData);

    // 9. Coherent Analytical Volumetric Config + 1,600 Camera-Wrapping Sunlit Dust Motes
    this._volumetricConfig = this._createVolumetricConfig(mapData);
    this._buildAmbientDust(mapData.bounds, theme);

    // 10. Index waypoints for fast bot graph lookup
    for (const wp of mapData.waypoints || []) {
      this.waypointMap.set(wp.id, wp);
    }

    this.scene.add(this.mapGroup);

    // If a renderer was supplied to constructor, capture IBL immediately; otherwise allow
    // CSGame to call captureEnvironment(renderer) explicitly or lazily fall back on first render.
    // Skip 6-face CubeCamera PMREM capture entirely on CPU software WebGL rasterizers.
    if (!this._softwareWebGL) {
      if (this._lastRenderer) {
        this.captureEnvironment(this._lastRenderer);
      } else if (this._skyMesh) {
        const buildId = this._envBuildId;
        this._skyMesh.onAfterRender = (renderer) => {
          if (this._skyMesh) {
            this._skyMesh.onAfterRender = () => {};
          }
          if (buildId === this._envBuildId && this._envCapturedForBuildId !== buildId) {
            this._lastRenderer = renderer;
            setTimeout(() => {
              if (buildId === this._envBuildId && this._envCapturedForBuildId !== buildId) {
                this.captureEnvironment(renderer);
              }
            }, 0);
          }
        };
      }
    }
  }

  _configureSunBasis(sunPos) {
    const pos = sunPos || [44, 58, 30];
    this._sunDir.set(pos[0], pos[1], pos[2]).normalize();
    const worldUp = new THREE.Vector3(0, 1, 0);
    if (Math.abs(this._sunDir.y) > 0.99) {
      worldUp.set(0, 0, 1);
    }
    // Exact camera lookAt orthonormal basis: z = sunDir, x = normalize(up x z), y = z x x
    this._sunRight.crossVectors(worldUp, this._sunDir).normalize();
    this._sunUp.crossVectors(this._sunDir, this._sunRight).normalize();
  }

  /**
   * Snap tight ±18m high-resolution dynamic sun shadow cascade onto light-space texel grid
   * around playerPos so gunfight shadows are 3x crisper and NEVER crawl or shimmer.
   */
  updateNearShadow(playerPos) {
    if (!this._sunLight || !this._shadowsEnabled) {
      return;
    }
    const px = playerPos?.x ?? 0;
    const py = playerPos?.y ?? 0;
    const pz = playerPos?.z ?? 0;

    const texelSize = (this._shadowHalfExtent * 2) / this._shadowMapSize;
    const rx = px * this._sunRight.x + py * this._sunRight.y + pz * this._sunRight.z;
    const ry = px * this._sunUp.x + py * this._sunUp.y + pz * this._sunUp.z;

    const snappedRx = Math.round(rx / texelSize) * texelSize;
    const snappedRy = Math.round(ry / texelSize) * texelSize;

    // Keep target on a fixed depth plane (dot(target, sunDir) = 0) so near/far never swim
    const tx = this._sunRight.x * snappedRx + this._sunUp.x * snappedRy;
    const ty = this._sunRight.y * snappedRx + this._sunUp.y * snappedRy;
    const tz = this._sunRight.z * snappedRx + this._sunUp.z * snappedRy;

    this._sunLight.target.position.set(tx, ty, tz);
    this._sunLight.position.set(
      tx + this._sunDir.x * this._shadowDist,
      ty + this._sunDir.y * this._shadowDist,
      tz + this._sunDir.z * this._shadowDist
    );
    this._sunLight.target.updateMatrixWorld();
    this._sunLight.updateMatrixWorld();
  }

  /**
   * Capture a real 128x128 HalfFloat CubeCamera probe inside the built map, compile it
   * through PMREMGenerator, assign `this.scene.environment`, and return the PMREM texture
   * so ViewmodelRenderer can also reflect the live map. Gracefully falls back in tests/mocks.
   */
  captureEnvironment(renderer, probePos = null) {
    const activeRenderer = renderer || this._lastRenderer;
    if (activeRenderer) {
      this._lastRenderer = activeRenderer;
    }
    const buildId = this._envBuildId;
    if (!activeRenderer || !this.currentMap || !this.scene) {
      return null;
    }

    const hasRealGL =
      typeof activeRenderer.getContext === 'function' &&
      Boolean(activeRenderer.getContext()) &&
      typeof activeRenderer.render === 'function' &&
      typeof activeRenderer.getRenderTarget === 'function' &&
      typeof activeRenderer.setRenderTarget === 'function';

    if (!hasRealGL) {
      return this._buildFallbackProceduralIBL(activeRenderer, this.currentMap.theme, buildId);
    }

    const pos = this._getEnvProbePosition(this.currentMap, probePos);
    const hidden = [];
    const hideTemporarily = (obj) => {
      if (obj && obj.visible) {
        obj.visible = false;
        hidden.push(obj);
      }
    };

    hideTemporarily(this._dustPoints);
    for (const shaft of this._fallbackLightShafts) {
      hideTemporarily(shaft);
    }
    this.scene.traverse((obj) => {
      if (obj.userData?.hideInEnvCapture) {
        hideTemporarily(obj);
      }
    });

    const prevEnv = this.scene.environment;
    const prevToneMapping = activeRenderer.toneMapping;
    const prevTarget = activeRenderer.getRenderTarget();
    let cubeRT = null;
    let pmrem = null;

    try {
      this.scene.environment = null;
      activeRenderer.toneMapping = THREE.NoToneMapping;

      cubeRT = new THREE.WebGLCubeRenderTarget(128, {
        type: THREE.HalfFloatType,
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
      });

      const cubeCamera = new THREE.CubeCamera(0.25, 280, cubeRT);
      cubeCamera.position.copy(pos);
      cubeCamera.update(activeRenderer, this.scene);

      pmrem = new THREE.PMREMGenerator(activeRenderer);
      pmrem.compileCubemapShader();
      const envRT = pmrem.fromCubemap(cubeRT.texture);

      if (buildId !== this._envBuildId) {
        envRT.dispose();
        return null;
      }

      if (this._envRenderTarget) {
        this._envRenderTarget.dispose();
      }
      this._envRenderTarget = envRT;
      this._envCapturedForBuildId = buildId;
      this.scene.environment = envRT.texture;
      return envRT.texture;
    } catch {
      this.scene.environment = prevEnv;
      return this._buildFallbackProceduralIBL(activeRenderer, this.currentMap.theme, buildId);
    } finally {
      if (cubeRT) {
        cubeRT.dispose();
      }
      if (pmrem) {
        pmrem.dispose();
      }
      activeRenderer.toneMapping = prevToneMapping;
      activeRenderer.setRenderTarget(prevTarget);
      for (const obj of hidden) {
        obj.visible = true;
      }
    }
  }

  _getEnvProbePosition(mapData, customPos) {
    if (customPos) {
      return new THREE.Vector3(customPos.x ?? 0, customPos.y ?? 3.6, customPos.z ?? 0);
    }
    if (mapData?.theme?.envProbePos) {
      const ep = mapData.theme.envProbePos;
      return new THREE.Vector3(ep.x ?? ep[0] ?? 0, ep.y ?? ep[1] ?? 4.2, ep.z ?? ep[2] ?? 0);
    }
    let primary;
    if (mapData?.id === 'de_warehouse') {
      primary = [0, 4.2, -4.0];
    } else if (mapData?.id === 'fy_aimyard') {
      primary = [0, 3.4, 3.0];
    } else if (mapData?.id === 'de_temple' || mapData?.id === 'de_mirage') {
      primary = [0, 4.6, 0.0];
    } else {
      primary = [0, 4.2, 2.0];
    }

    const isClear = (vx, vy, vz) =>
      !this.colliders.some(
        (c) =>
          vx >= c.minX - 0.5 &&
          vx <= c.maxX + 0.5 &&
          vy >= c.minY - 0.5 &&
          vy <= c.maxY + 0.5 &&
          vz >= c.minZ - 0.5 &&
          vz <= c.maxZ + 0.5
      );

    const candidates = [
      primary,
      [0, 4.6, 8.0],
      [0, 4.6, -8.0],
      [8.0, 4.6, 0.0],
      [-8.0, 4.6, 0.0],
      [0, 9.5, 0.0],
    ];
    for (const [cx, cy, cz] of candidates) {
      if (isClear(cx, cy, cz)) {
        return new THREE.Vector3(cx, cy, cz);
      }
    }
    return new THREE.Vector3(primary[0], 11.5, primary[2]);
  }

  /**
   * Toggle fallback additive skylight cones off when PostProcessPipeline GPU volumetrics
   * are active ('ultra'), keeping clean recessed HDR emissive skylight frames in all modes.
   */
  setVolumetricsActive(active) {
    this._volumetricsActive = Boolean(active);
    for (const shaft of this._fallbackLightShafts) {
      shaft.visible = !this._volumetricsActive;
    }
  }

  /**
   * Returns coherent analytical volumetric aperture config & split-tone grade hints
   * for PostProcessPipeline's quarter-res gobo volumetric light shafts & ACES final pass.
   */
  getVolumetricConfig() {
    return this._volumetricConfig;
  }

  _createVolumetricConfig(mapData) {
    const theme = mapData.theme;
    const sunDir = this._sunDir.clone();
    const sunColor = new THREE.Color(theme.sunColor ?? 0xfff0cc);

    const makeAperture = (x, y, z, hw, hh, hd, nx, ny, nz, type = 'skylight', intensity = 1.0) => ({
      x,
      y,
      z,
      hw,
      hh,
      hd,
      center: new THREE.Vector3(x, y, z),
      halfExtents: new THREE.Vector3(hw, hh, hd),
      normal: new THREE.Vector3(nx, ny, nz).normalize(),
      type,
      intensity,
    });

    const mapDataApertures = Array.isArray(mapData.volumetricApertures)
      ? mapData.volumetricApertures.map((ap) =>
          makeAperture(
            ap.x ?? 0,
            ap.y ?? 4.0,
            ap.z ?? 0,
            ap.hw ?? 2.4,
            ap.hh ?? 2.6,
            ap.hd ?? 1.5,
            ap.nx ?? 0,
            ap.ny ?? (ap.type === 'skylight' ? -1 : -0.25),
            ap.nz ?? (ap.type === 'skylight' ? 0 : 1),
            ap.type || 'portal',
            ap.intensity ?? 0.95
          )
        )
      : null;

    if (mapData.id === 'de_warehouse') {
      const skylights = (mapData.props || []).filter((p) => p.type === 'skylight_beam');
      const apertures =
        mapDataApertures && mapDataApertures.length > 0
          ? mapDataApertures
          : skylights.map((p) =>
              makeAperture(
                p.x,
                p.y,
                p.z,
                (p.w || 9.0) * 0.5,
                0.35,
                (p.d || 2.6) * 0.5,
                0,
                -1,
                0,
                'skylight',
                1.0
              )
            );
      const trussZPositions = (mapData.props || [])
        .filter((p) => p.type === 'roof_truss')
        .map((p) => p.z);

      return {
        mapId: mapData.id,
        skyStyle: theme.skyStyle || 'industrial',
        enabled: true,
        sunDir,
        sunColor,
        tint: new THREE.Color(0xbce0ff),
        density: 0.54,
        intensity: 0.86,
        anisotropy: 0.52,
        maxDistance: 56,
        hasTrussSlats: true,
        trussZPositions: trussZPositions.length > 0 ? trussZPositions : [-24, -12, 0, 12, 24],
        trussSpacing: 12.0,
        trussWidth: 0.55,
        ceilingY: 9.7,
        apertures,
        grade: {
          shadowTint: new THREE.Color(0x90aec8),
          highlightTint: new THREE.Color(0xfff0dc),
          contrast: 1.06,
          saturation: 1.04,
          exposure: 1.08,
          bloomStrength: 0.068,
        },
      };
    }

    if (mapData.id === 'de_dustline') {
      const apertures =
        mapDataApertures && mapDataApertures.length > 0
          ? mapDataApertures
          : [
              // Mid Doors sunlit vertical gap between wallbangable doors
              makeAperture(0, 2.6, -13.0, 1.9, 2.6, 1.4, 0, -0.35, 1, 'portal', 1.05),
              // B Tunnels north exit archway
              makeAperture(-31.2, 3.2, -7.0, 4.1, 3.2, 1.6, 0, -0.3, 1, 'portal', 0.95),
              // B Tunnels south entrance portal
              makeAperture(-35.5, 3.0, 14.0, 3.4, 3.0, 1.5, 0.2, -0.3, -1, 'portal', 0.85),
              // B Tunnels overhead shaft aperture casting golden beam into dark tunnel interior
              makeAperture(-26.0, 6.4, 3.5, 2.6, 0.45, 3.8, 0, -1, 0, 'skylight', 0.88),
            ];

      return {
        mapId: mapData.id,
        skyStyle: theme.skyStyle || 'desert',
        enabled: true,
        sunDir,
        sunColor,
        tint: new THREE.Color(0xffd694),
        density: 0.34,
        intensity: 0.58,
        anisotropy: 0.54,
        maxDistance: 78,
        baseHaze: 0.022,
        hasTrussSlats: false,
        trussZPositions: [],
        trussSpacing: 0,
        trussWidth: 0,
        ceilingY: 6.8,
        apertures,
        grade: {
          shadowTint: new THREE.Color(0x9cb4cf),
          highlightTint: new THREE.Color(0xffe6bc),
          contrast: 1.05,
          saturation: 1.06,
          exposure: 1.05,
          bloomStrength: 0.062,
          sunGlareStrength: 0.24,
        },
      };
    }

    if (mapData.id === 'de_temple') {
      const apertures =
        mapDataApertures && mapDataApertures.length > 0
          ? mapDataApertures
          : [
              // Central Sunstone shrine / Mid Plaza temple roof sunbeam shafts
              makeAperture(0, 7.6, -2.0, 4.2, 0.45, 4.2, 0, -1, 0, 'skylight', 1.05),
              // East Sun Altar ceremonial canopy shaft
              makeAperture(28.0, 7.8, -18.0, 3.8, 0.45, 3.8, 0, -1, 0, 'skylight', 0.98),
              // Donut / Temple Shrine interior sunlit archway portal
              makeAperture(14.0, 3.4, -10.0, 2.6, 3.0, 1.6, -1, -0.25, 0.2, 'portal', 0.92),
              // West Jaguar Vault / Dark Cave archway shaft
              makeAperture(-26.0, 3.4, -14.0, 3.2, 3.0, 1.6, 0.4, -0.25, 1, 'portal', 0.9),
            ];

      return {
        mapId: mapData.id,
        skyStyle: theme.skyStyle || 'jungle',
        enabled: true,
        sunDir,
        sunColor,
        tint: new THREE.Color(0xffe29a),
        density: 0.42,
        intensity: 0.74,
        anisotropy: 0.56,
        maxDistance: 78,
        baseHaze: 0.028,
        hasTrussSlats: false,
        trussZPositions: [],
        trussSpacing: 0,
        trussWidth: 0,
        ceilingY: 7.6,
        apertures,
        grade: {
          shadowTint: new THREE.Color(0x7cb89c),
          highlightTint: new THREE.Color(0xffe8b2),
          contrast: 1.06,
          saturation: 1.08,
          exposure: 1.06,
          bloomStrength: 0.072,
          sunGlareStrength: 0.26,
        },
      };
    }

    if (mapData.id === 'de_mirage') {
      const apertures =
        mapDataApertures && mapDataApertures.length > 0
          ? mapDataApertures
          : [
              // Palace doorway sunlit shaft spilling onto Site A courtyard
              makeAperture(34.0, 4.2, 6.0, 3.0, 3.2, 1.5, 0, -0.3, -1, 'portal', 1.05),
              // Mid Sniper Window recessed gallery shaft overlooking Mid
              makeAperture(-2.0, 3.8, -22.0, 2.8, 2.4, 1.4, 0, -0.28, 1, 'portal', 0.96),
              // B Apartments balcony & corridor sunlit portals
              makeAperture(-34.0, 4.4, 4.0, 3.0, 3.0, 1.5, 0, -0.3, -1, 'portal', 0.94),
              // Connector sunlit passage linking Mid and Site A
              makeAperture(14.0, 3.6, -12.0, 2.4, 2.8, 1.5, -0.8, -0.25, 0.5, 'portal', 0.88),
            ];

      return {
        mapId: mapData.id,
        skyStyle: theme.skyStyle || 'kasbah',
        enabled: true,
        sunDir,
        sunColor,
        tint: new THREE.Color(0xffcfa0),
        density: 0.36,
        intensity: 0.64,
        anisotropy: 0.54,
        maxDistance: 78,
        baseHaze: 0.022,
        hasTrussSlats: false,
        trussZPositions: [],
        trussSpacing: 0,
        trussWidth: 0,
        ceilingY: 7.4,
        apertures,
        grade: {
          shadowTint: new THREE.Color(0x8899d2),
          highlightTint: new THREE.Color(0xffd8b0),
          contrast: 1.05,
          saturation: 1.07,
          exposure: 1.06,
          bloomStrength: 0.065,
          sunGlareStrength: 0.25,
        },
      };
    }

    // fy_aimyard (3jsAim Pro Range): ultra-subtle clear athletic atmospheric depth
    return {
      mapId: mapData.id,
      skyStyle: theme.skyStyle || 'range',
      enabled: true,
      sunDir,
      sunColor,
      tint: new THREE.Color(0xe6f0fa),
      density: 0.08,
      intensity: 0.12,
      anisotropy: 0.5,
      maxDistance: 48,
      hasTrussSlats: false,
      trussZPositions: [],
      trussSpacing: 0,
      trussWidth: 0,
      ceilingY: 8.0,
      apertures: [],
      grade: {
        shadowTint: new THREE.Color(0xaab8c8),
        highlightTint: new THREE.Color(0xfff8ee),
        contrast: 1.03,
        saturation: 1.03,
        exposure: 1.04,
        bloomStrength: 0.052,
      },
    };
  }

  /**
   * Animate procedural HDR drifting-cloud sky & 1,600 camera-wrapping sunlit dust motes.
   */
  updateAtmosphere(dt = 0.016, camera = null, playerPos = null) {
    this._externalAtmosphereDriven = true;
    const safeDt = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0.016));
    this._atmosphereTime += safeDt;

    WORLD_ATMOSPHERE.uTime.value = this._atmosphereTime;
    if (this._skyMaterial?.uniforms?.uTime) {
      this._skyMaterial.uniforms.uTime.value = this._atmosphereTime;
    }
    if (this._sharedPropMats?.brazierFlame) {
      const t = this._atmosphereTime;
      this._sharedPropMats.brazierFlame.emissiveIntensity =
        4.0 + Math.sin(t * 7.4) * 0.42 + Math.sin(t * 13.1) * 0.22;
    }

    if (this._dustMaterial) {
      const u = this._dustMaterial.uniforms;
      u.uTime.value = this._atmosphereTime;

      const anchor = camera?.position || playerPos;
      if (anchor) {
        u.uBoxCenter.value.set(anchor.x ?? 0, anchor.y ?? 1.6, anchor.z ?? 0);
      }

      if (camera && typeof camera.fov === 'number') {
        const halfFovRad = THREE.MathUtils.degToRad(camera.fov * 0.5);
        const vpH = typeof window !== 'undefined' ? window.innerHeight || 800 : 800;
        const projScale = (vpH * 0.5) / Math.max(0.1, Math.tan(halfFovRad));
        u.uProjScale.value = projScale * 0.042;
      }
    }
  }

  _computeSunEquirectUV(sunPos, w, h) {
    const sx = sunPos[0];
    const sy = sunPos[1];
    const sz = sunPos[2];
    const len = Math.hypot(sx, sy, sz) || 1;
    const nx = sx / len;
    const ny = Math.max(-1, Math.min(1, sy / len));
    const nz = sz / len;
    const theta = Math.acos(ny);
    let phi = Math.atan2(nz, -nx);
    if (phi < 0) {
      phi += Math.PI * 2;
    }
    return {
      u: (phi / (Math.PI * 2)) * w,
      v: (theta / Math.PI) * h,
    };
  }

  _buildSky(theme) {
    const skyGeo = new THREE.SphereGeometry(
      220,
      this._softwareWebGL ? 16 : 40,
      this._softwareWebGL ? 12 : 24
    );
    const skyMat = this._trackMaterial(
      this._softwareWebGL
        ? new THREE.MeshBasicMaterial({
            color: theme?.skyTop ?? 0x4482d8,
            side: THREE.BackSide,
            depthWrite: false,
          })
        : createHdrSkyMaterial(theme, this._noiseTexture)
    );
    const sky = new THREE.Mesh(skyGeo, skyMat);
    sky.name = 'hdr_sky_dome';
    sky.renderOrder = -10;
    this._skyMesh = sky;
    this._skyMaterial = skyMat;
    this.mapGroup.add(sky);
    return sky;
  }

  /**
   * Fallback procedural equirectangular PMREM IBL used only if real CubeCamera capture is
   * unavailable (e.g., headless/mock WebGL context in unit tests).
   */
  _buildFallbackProceduralIBL(renderer, theme, buildId) {
    if (typeof document === 'undefined' || !renderer) {
      return null;
    }
    try {
      if (typeof renderer.getContext !== 'function' || !renderer.getContext()) {
        return null;
      }
      const w = 256;
      const h = 128;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const grad = ctx.createLinearGradient(0, 0, 0, h);
        if (theme.skyStyle === 'industrial') {
          grad.addColorStop(0.0, '#3a5474');
          grad.addColorStop(0.32, '#627c9c');
          grad.addColorStop(0.49, '#8b9eb2');
          grad.addColorStop(0.54, '#5a6068');
          grad.addColorStop(1.0, '#2c3138');
        } else if (theme.skyStyle === 'jungle') {
          grad.addColorStop(0.0, '#1d6870');
          grad.addColorStop(0.3, '#5ca69c');
          grad.addColorStop(0.49, '#e8d9a2');
          grad.addColorStop(0.55, '#647652');
          grad.addColorStop(1.0, '#324a34');
        } else if (theme.skyStyle === 'kasbah') {
          grad.addColorStop(0.0, '#1d58b5');
          grad.addColorStop(0.3, '#6ba2dd');
          grad.addColorStop(0.49, '#f4be92');
          grad.addColorStop(0.55, '#c48362');
          grad.addColorStop(1.0, '#7c4c34');
        } else if (theme.skyStyle === 'desert') {
          grad.addColorStop(0.0, '#4482d8');
          grad.addColorStop(0.3, '#88bced');
          grad.addColorStop(0.49, '#f6d8ac');
          grad.addColorStop(0.55, '#c29c6a');
          grad.addColorStop(1.0, '#7c5d3a');
        } else {
          grad.addColorStop(0.0, '#3e80d4');
          grad.addColorStop(0.32, '#86beee');
          grad.addColorStop(0.49, '#dce8f4');
          grad.addColorStop(0.55, '#7c828a');
          grad.addColorStop(1.0, '#484d54');
        }
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);

        const { u: sunU, v: sunV } = this._computeSunEquirectUV(theme.sunPos, w, h);
        const drawHotspot = (cx, cy) => {
          const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, 42);
          g.addColorStop(0.0, 'rgba(255, 252, 240, 1.0)');
          g.addColorStop(0.28, 'rgba(255, 236, 192, 0.72)');
          g.addColorStop(1.0, 'rgba(255, 224, 165, 0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(cx, cy, 42, 0, Math.PI * 2);
          ctx.fill();
        };
        drawHotspot(sunU, sunV);
        if (sunU < 44) {
          drawHotspot(sunU + w, sunV);
        } else if (sunU > w - 44) {
          drawHotspot(sunU - w, sunV);
        }
      }

      const envTex = this._trackTexture(new THREE.CanvasTexture(canvas));
      envTex.mapping = THREE.EquirectangularReflectionMapping;
      envTex.colorSpace = THREE.SRGBColorSpace;
      envTex.needsUpdate = true;

      const pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
      const rt = pmrem.fromEquirectangular(envTex);
      pmrem.dispose();
      if (buildId !== this._envBuildId) {
        rt.dispose();
        return null;
      }
      if (this._envRenderTarget) {
        this._envRenderTarget.dispose();
      }
      this._envRenderTarget = rt;
      this._envCapturedForBuildId = buildId;
      this.scene.environment = rt.texture;
      return rt.texture;
    } catch {
      return null;
    }
  }

  _addWallCornice(b, shadowsEnabled) {
    const isTempleStone = b.tex === 'temple_stone';
    const isPlaster = b.tex === 'plaster_wall' || b.tex === 'kasbah_plaster';
    const isDesertMasonry = b.tex === 'sandstone_wall' || b.tex === 'kasbah_wall' || isPlaster;
    if ((!isDesertMasonry && !isTempleStone) || b.h < 6.0 || (b.w < 5.0 && b.d < 5.0)) {
      return;
    }

    const trimTex = isTempleStone ? 'temple_carved' : 'terracotta_trim';
    const trimRep = Math.max(1, Math.round(Math.max(b.w, b.d) / 3.2));
    const trimMat = this.textureFactory.getMaterial(trimTex, trimRep, 1);

    // Chamfered architectural roofline coping (single beveled mesh per landmark wall)
    const capH = isTempleStone ? 0.34 : 0.28;
    const capGeo = createChamferedBoxGeometry(b.w + 0.28, capH, b.d + 0.28, 0.055);
    const cap = new THREE.Mesh(capGeo, trimMat);
    cap.position.set(b.x, b.y + b.h + capH / 2 - 0.02, b.z);
    cap.castShadow = shadowsEnabled;
    cap.receiveShadow = shadowsEnabled;
    this.mapGroup.add(cap);

    // Authentic Mediterranean protruding round cedar roof vigas on plaster & Kasbah buildings
    if (isPlaster && b.h >= 6.0 && b.y === 0) {
      const longAlongX = b.w >= b.d;
      const span = longAlongX ? b.w : b.d;
      if (span >= 5.5) {
        const beamCount = Math.min(5, Math.max(2, Math.floor(span / 2.8)));
        const step = (span - 1.4) / Math.max(1, beamCount - 1);
        const beamLen = (longAlongX ? b.d : b.w) + 0.68;
        const vigaGeo = new THREE.CylinderGeometry(0.085, 0.09, beamLen, 8);
        if (longAlongX) {
          vigaGeo.rotateX(Math.PI / 2);
        } else {
          vigaGeo.rotateZ(Math.PI / 2);
        }
        for (let i = 0; i < beamCount; i++) {
          const offset = -span / 2 + 0.7 + i * step;
          const beam = new THREE.Mesh(vigaGeo, this._sharedPropMats.woodBeam);
          beam.position.set(
            b.x + (longAlongX ? offset : 0),
            b.y + b.h - 0.55,
            b.z + (longAlongX ? 0 : offset)
          );
          beam.castShadow = shadowsEnabled;
          this.mapGroup.add(beam);
        }
      }
    }
  }

  _buildProp(p, shadowsEnabled) {
    switch (p.type) {
      case 'arch':
        this._buildArch(p, shadowsEnabled);
        break;
      case 'canopy':
        this._buildCanopy(p, shadowsEnabled);
        break;
      case 'lantern':
        this._buildLantern(p);
        break;
      case 'barrel':
        this._collectBarrel(p);
        break;
      case 'sandbags':
      case 'sandbag':
        this._collectSandbags(p);
        break;
      case 'cupola':
        this._collectCupola(p);
        break;
      case 'amphora':
        this._collectAmphora(p);
        break;
      case 'parallax_window':
        this._collectParallaxWindow(p);
        break;
      case 'obelisk':
        this._buildObelisk(p, shadowsEnabled);
        break;
      case 'brazier':
        this._collectBrazier(p);
        break;
      case 'vine_drape':
        this._buildVineDrape(p, shadowsEnabled);
        break;
      case 'roof_truss':
        this._buildRoofTruss(p);
        break;
      case 'skylight_beam':
        this._buildSkylightBeam(p);
        break;
      case 'wall_vent':
        this._buildWallVent(p);
        break;
      case 'bollard':
        this._collectBollard(p);
        break;
      case 'scoreboard_gantry':
        this._buildScoreboardGantry(p, shadowsEnabled);
        break;
      case 'spray_wall_frame':
        this._buildSprayWallFrame(p);
        break;
      case 'range_divider':
        this._buildRangeDivider(p, shadowsEnabled);
        break;
      default:
        break;
    }
  }

  /**
   * Lean 4-mesh sculpted doorway arch with baked vertex AO (base plinth + inner arch intrados).
   */
  _buildArch(p, shadowsEnabled) {
    const group = new THREE.Group();
    group.position.set(p.x, p.y || 0, p.z);
    group.rotation.y = p.rotY || 0;

    const span = p.span || 8.0;
    const height = p.height || 6.5;
    const depth = p.depth || 0.7;
    const halfSpan = span / 2;
    const rise = Math.min(1.65, span * 0.21);
    const springY = height - rise;

    const archTex =
      p.tex || (this.currentMap?.id === 'de_temple' ? 'temple_carved' : 'terracotta_trim');
    const trimMat = this.textureFactory.getMaterial(archTex, 2, 1, { vertexColors: true });

    // 2 Turned Cylindrical Pilasters with baked base & capital necking AO
    const pilGeo = bakeArchVertexAO(
      buildLathe(
        [
          [0.001, 0.0],
          [0.39, 0.0],
          [0.39, 0.26],
          [0.34, 0.36],
          [0.29, 0.44],
          [0.255, springY - 0.38],
          [0.285, springY - 0.3],
          [0.27, springY - 0.22],
          [0.36, springY - 0.08],
          [0.41, springY],
          [0.41, springY + 0.14],
          [0.001, springY + 0.14],
        ],
        16
      ),
      { isPilaster: true, springY }
    );

    for (const side of [-1, 1]) {
      const px = side * (halfSpan + 0.22);
      const col = new THREE.Mesh(pilGeo, trimMat);
      col.position.set(px, 0, 0);
      col.castShadow = shadowsEnabled;
      col.receiveShadow = shadowsEnabled;
      group.add(col);
    }

    // 1 Continuous Smooth Sculpted ExtrudeGeometry Arch Ring with intrados vertex AO
    const ringThick = 0.62;
    const innerRx = halfSpan;
    const innerRy = rise;
    const outerRx = halfSpan + ringThick;
    const outerRy = rise + ringThick;
    const steps = 26;

    const archShape = new THREE.Shape();
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI;
      const x = Math.cos(a) * outerRx;
      const y = springY + Math.sin(a) * outerRy;
      if (i === 0) {
        archShape.moveTo(x, y);
      } else {
        archShape.lineTo(x, y);
      }
    }
    for (let i = steps; i >= 0; i--) {
      const a = (i / steps) * Math.PI;
      const x = Math.cos(a) * innerRx;
      const y = springY + Math.sin(a) * innerRy;
      archShape.lineTo(x, y);
    }
    archShape.closePath();

    const archGeo = new THREE.ExtrudeGeometry(archShape, {
      depth: Math.max(0.2, depth - 0.12),
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.055,
      bevelSegments: 2,
    });
    archGeo.translate(0, 0, -Math.max(0.2, depth - 0.12) / 2);
    if (archGeo.attributes.uv) {
      const uv = archGeo.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * 0.25, uv.getY(i) * 0.25);
      }
      uv.needsUpdate = true;
    }
    archGeo.computeVertexNormals();
    bakeArchVertexAO(archGeo, { isPilaster: false, springY });

    const archMesh = new THREE.Mesh(archGeo, trimMat);
    archMesh.castShadow = shadowsEnabled;
    archMesh.receiveShadow = shadowsEnabled;
    group.add(archMesh);

    // 1 Proud Beveled Architectural Keystone crowning the apex
    const ksShape = new THREE.Shape();
    ksShape.moveTo(-0.26, -0.44);
    ksShape.lineTo(0.26, -0.44);
    ksShape.lineTo(0.38, 0.44);
    ksShape.lineTo(-0.38, 0.44);
    ksShape.closePath();
    const ksGeo = new THREE.ExtrudeGeometry(ksShape, {
      depth: depth + 0.08,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.045,
      bevelSegments: 2,
    });
    ksGeo.translate(0, 0, -(depth + 0.08) / 2);
    ksGeo.computeVertexNormals();
    bakeArchVertexAO(ksGeo, { isPilaster: false, springY });
    const keystone = new THREE.Mesh(ksGeo, trimMat);
    keystone.position.set(0, springY + rise + ringThick * 0.54, 0);
    keystone.castShadow = shadowsEnabled;
    keystone.receiveShadow = shadowsEnabled;
    group.add(keystone);

    this.mapGroup.add(group);
  }

  /**
   * Draped catenary market canopy with thin-cloth sun back-scattering & round timber poles.
   */
  _buildCanopy(p, shadowsEnabled) {
    const group = new THREE.Group();
    group.position.set(p.x, p.y, p.z);
    group.rotation.y = p.rotY || 0;

    const w = p.w || 4.5;
    const d = p.d || 6.5;
    const tilt = p.tilt || 0.14;
    const clothMat = this.textureFactory.getMaterial(
      p.tex || 'fabric_awning_red',
      Math.max(1, Math.round(w / 2)),
      Math.max(1, Math.round(d / 2)),
      { side: THREE.DoubleSide }
    );

    // Subdivided gently billowing catenary canvas roof
    const clothGeo = new THREE.PlaneGeometry(w, d, 10, 14);
    const pos = clothGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const ly = pos.getY(i);
      const u = (lx + w / 2) / w;
      const v = (ly + d / 2) / d;
      const sagAcross = 4 * u * (1 - u);
      const bayWave = Math.abs(Math.sin(v * Math.PI * 2));
      const sag = -(0.22 * sagAcross + 0.09 * bayWave * sagAcross);
      pos.setZ(i, sag);
    }
    clothGeo.computeVertexNormals();

    const cloth = new THREE.Mesh(clothGeo, clothMat);
    cloth.rotation.x = -Math.PI / 2;
    cloth.rotation.y = tilt;
    cloth.castShadow = shadowsEnabled;
    cloth.receiveShadow = shadowsEnabled;
    group.add(cloth);

    // Soft scalloped hanging valance strip along front lower edge
    const lowSide = tilt >= 0 ? 1 : -1;
    const halfWCos = (w / 2) * Math.cos(tilt);
    const edgeX = lowSide * halfWCos;
    const edgeY = -Math.abs(Math.sin(tilt)) * (w / 2);
    const valGeo = new THREE.PlaneGeometry(d, 0.44, 16, 2);
    const vPos = valGeo.attributes.position;
    for (let i = 0; i < vPos.count; i++) {
      const vx = vPos.getX(i);
      const vy = vPos.getY(i);
      if (vy < -0.1) {
        const scallop = Math.abs(Math.sin(((vx + d / 2) / d) * Math.PI * 6)) * 0.1;
        vPos.setY(i, vy + scallop);
      }
    }
    valGeo.computeVertexNormals();
    const valance = new THREE.Mesh(valGeo, clothMat);
    valance.position.set(edgeX, edgeY - 0.21, 0);
    valance.rotation.y = Math.PI / 2;
    group.add(valance);

    // Round wooden fascia poles + exact under-canopy diagonal knee-brace struts (zero cloth poke-through!)
    const beamMat = this._sharedPropMats.woodBeam;
    const poleGeo = new THREE.CylinderGeometry(0.055, 0.058, d + 0.28, 10);
    poleGeo.rotateX(Math.PI / 2);
    const frontBar = new THREE.Mesh(poleGeo, beamMat);
    frontBar.position.set(edgeX, edgeY - 0.04, 0);
    group.add(frontBar);

    const wallEdgeX = -edgeX;
    const wallEdgeY = Math.abs(Math.sin(tilt)) * (w / 2);
    const backBar = new THREE.Mesh(poleGeo, beamMat);
    backBar.position.set(wallEdgeX, wallEdgeY - 0.04, 0);
    group.add(backBar);

    // Compute exact strut endpoints strictly underneath the tilted sagging awning belly
    const reach = Math.min(w * 0.65, 2.6) * Math.cos(tilt);
    const reachFrac = reach / Math.max(0.01, halfWCos * 2);
    const clothSlopeAtEnd = wallEdgeY + (edgeY - wallEdgeY) * reachFrac;
    const maxSagAtEnd = 0.31 * 4 * reachFrac * (1 - reachFrac) * Math.cos(tilt);
    const startX = wallEdgeX;
    const startY = wallEdgeY - Math.max(1.0, Math.min(1.25, reach * 0.48));
    const endX = wallEdgeX + lowSide * reach;
    const endY = clothSlopeAtEnd - maxSagAtEnd - 0.11;
    const bDx = endX - startX;
    const bDy = endY - startY;
    const braceLen = Math.hypot(bDx, bDy);
    const braceAngle = Math.atan2(bDy, bDx);
    const braceMidX = (startX + endX) * 0.5;
    const braceMidY = (startY + endY) * 0.5;

    const braceGeo = new THREE.CylinderGeometry(0.042, 0.046, braceLen, 8);
    braceGeo.rotateZ(-Math.PI / 2);
    for (const zOff of [-d * 0.42, d * 0.42]) {
      const brace = new THREE.Mesh(braceGeo, beamMat);
      brace.position.set(braceMidX, braceMidY, zOff);
      brace.rotation.z = braceAngle;
      group.add(brace);
    }

    this.mapGroup.add(group);
  }

  /**
   * Sculpted wrought-iron desert lantern with curved TubeGeometry brackets & HDR lantern glow.
   */
  _buildLantern(p) {
    const group = new THREE.Group();
    group.position.set(p.x, p.y, p.z);

    const ironMat = this._sharedPropMats.darkIron;
    const glowMat = this._sharedPropMats.lanternGlow;
    const mount = p.mount || 'ceiling';

    let headX = 0;
    let headY = 0;
    let headZ = 0;

    if (mount === 'post') {
      const postH = p.postHeight || 4.8;
      const armX = p.armX ?? -1.0;
      const armZ = p.armZ ?? 0;
      const armLen = Math.hypot(armX, armZ) || 0.9;
      const armYaw = Math.atan2(armX, armZ);

      const postGeo = buildLathe(
        [
          [0.001, 0.0],
          [0.28, 0.0],
          [0.24, 0.24],
          [0.14, 0.42],
          [0.095, 0.6],
          [0.064, postH - 0.22],
          [0.105, postH - 0.14],
          [0.068, postH - 0.06],
          [0.082, postH + 0.05],
          [0.001, postH + 0.28],
        ],
        12
      );
      group.add(new THREE.Mesh(postGeo, ironMat));

      const armCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, postH - 0.55, 0.04),
        new THREE.Vector3(0, postH - 0.14, armLen * 0.38),
        new THREE.Vector3(0, postH - 0.02, armLen * 0.84),
        new THREE.Vector3(0, postH - 0.36, armLen),
      ]);
      const armMesh = new THREE.Mesh(
        new THREE.TubeGeometry(armCurve, 16, 0.032, 8, false),
        ironMat
      );
      armMesh.rotation.y = armYaw;
      group.add(armMesh);

      headX = armX;
      headY = postH - 0.68;
      headZ = armZ;
    } else if (mount === 'wall') {
      const armX = p.armX ?? 0;
      const armZ = p.armZ ?? 0.72;
      const armLen = Math.hypot(armX, armZ) || 0.72;
      const armYaw = Math.atan2(armX, armZ);

      const bracketCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, -0.32, 0.02),
        new THREE.Vector3(0, 0.08, armLen * 0.35),
        new THREE.Vector3(0, 0.18, armLen * 0.82),
        new THREE.Vector3(0, -0.04, armLen),
      ]);
      const bracketMesh = new THREE.Mesh(
        new THREE.TubeGeometry(bracketCurve, 14, 0.03, 8, false),
        ironMat
      );
      bracketMesh.rotation.y = armYaw;
      group.add(bracketMesh);

      headX = armX;
      headY = -0.34;
      headZ = armZ;
    } else {
      const ceilOffset = Math.max(0.45, (p.ceilingY ?? p.y + 0.9) - p.y);
      const chain = new THREE.Mesh(
        new THREE.CylinderGeometry(0.022, 0.022, ceilOffset - 0.2, 6),
        ironMat
      );
      chain.position.y = (ceilOffset + 0.2) * 0.5;
      group.add(chain);
    }

    const head = new THREE.Group();
    head.position.set(headX, headY, headZ);
    head.add(
      new THREE.Mesh(this._sharedPropGeos.lanternHood, ironMat),
      new THREE.Mesh(this._sharedPropGeos.lanternBase, ironMat),
      new THREE.Mesh(this._sharedPropGeos.lanternGlass, glowMat)
    );

    if (p.withLight !== false && (p.lightIntensity ?? 1.15) > 0) {
      this._pendingPointLights.push({
        parent: head,
        color: p.lightColor ?? 0xffb454,
        intensity: p.lightIntensity ?? 1.15,
        distance: p.lightDistance ?? 20,
        decay: 1.6,
        x: 0,
        y: -0.18,
        z: 0,
        priority: p.withLight === true ? 2 : 1,
      });
    }

    group.add(head);
    this.mapGroup.add(group);
  }

  /**
   * Carved tapered Mesoamerican stone obelisk monument (lean 2-mesh LatheGeometry + baked AO).
   */
  _buildObelisk(p, shadowsEnabled) {
    const group = new THREE.Group();
    group.position.set(p.x, p.y || 0, p.z);
    group.rotation.y = p.rotY || 0;

    const h = p.height || 5.4;
    const baseW = p.baseWidth || 1.5;
    // Inscribed square half-diagonal for 4-segment LatheGeometry rotated PI/4
    const rBase = baseW * 0.7071;
    const texKind = p.tex || 'temple_carved';
    const stoneMat = this.textureFactory.getMaterial(texKind, 1, Math.max(1, Math.round(h / 3.2)), {
      vertexColors: true,
    });

    const rawGeo = buildLathe(
      [
        [0.001, 0.0],
        [rBase * 1.12, 0.0],
        [rBase * 1.12, h * 0.08],
        [rBase * 0.94, h * 0.1],
        [rBase * 0.94, h * 0.17],
        [rBase * 0.74, h * 0.2],
        [rBase * 0.66, h * 0.44],
        [rBase * 0.72, h * 0.465],
        [rBase * 0.72, h * 0.5],
        [rBase * 0.62, h * 0.52],
        [rBase * 0.46, h * 0.82],
        [rBase * 0.52, h * 0.845],
        [rBase * 0.44, h * 0.875],
        [0.001, h],
      ],
      4
    );
    rawGeo.rotateY(Math.PI / 4);
    const monoGeo = rawGeo.toNonIndexed();
    rawGeo.dispose();
    monoGeo.computeVertexNormals();
    bakePropVertexAO(monoGeo, { groundBand: h * 0.12, groundDark: 0.62, underDark: 0.76 });

    const monument = new THREE.Mesh(monoGeo, stoneMat);
    monument.castShadow = shadowsEnabled;
    monument.receiveShadow = shadowsEnabled;
    group.add(monument);

    // Weathered ceremonial bronze-gold crown collar beneath pyramidion tip
    const collarGeo = buildLathe(
      [
        [rBase * 0.48, h * 0.825],
        [rBase * 0.56, h * 0.848],
        [rBase * 0.46, h * 0.872],
      ],
      4
    );
    collarGeo.rotateY(Math.PI / 4);
    const collarFlat = collarGeo.toNonIndexed();
    collarGeo.dispose();
    collarFlat.computeVertexNormals();
    const collar = new THREE.Mesh(collarFlat, this._sharedPropMats.templeBronze);
    collar.castShadow = shadowsEnabled;
    group.add(collar);

    this.mapGroup.add(group);
  }

  /**
   * Queue sculpted carved stone fire brazier for instanced batching + strictly budgeted PointLight.
   */
  _collectBrazier(p) {
    const scale = p.scale ?? (p.height ? p.height / 1.45 : 1.0);
    const y = p.y || 0;
    this._pendingBraziers.push({
      x: p.x,
      y,
      z: p.z,
      scale,
      rotY: p.rotY ?? (p.x * 3 + p.z * 7) % 6.28,
    });

    if (p.withLight !== false && (p.lightIntensity ?? 1.35) > 0) {
      this._pendingPointLights.push({
        parent: this.mapGroup,
        color: p.lightColor ?? 0xff9838,
        intensity: p.lightIntensity ?? 1.35,
        distance: p.lightDistance ?? 22,
        decay: 1.6,
        x: p.x,
        y: y + 1.72 * scale,
        z: p.z,
        priority: p.withLight === true ? 2 : 1,
      });
    }
  }

  /**
   * Smooth catenary hanging jungle vine garland with sun-back-scattering scalloped foliage drape.
   */
  _buildVineDrape(p, shadowsEnabled) {
    const group = new THREE.Group();
    group.position.set(p.x, p.y, p.z);
    group.rotation.y = p.rotY || 0;

    const span = p.span || 6.0;
    const drop = p.drop || 1.35;
    const strands = Math.max(1, Math.min(3, p.strands || 2));
    const seed = Math.abs(Math.round(p.x * 19 + p.z * 31)) * 0.17;

    // 1. Subdivided catenary scalloped leaf festoon (translucentCloth sun back-scattering!)
    const leafMat = this.textureFactory.getMaterial(
      p.tex || 'vine_canopy',
      Math.max(1, Math.round(span / 2.2)),
      1,
      { side: THREE.DoubleSide }
    );
    const drapeGeo = new THREE.PlaneGeometry(span, drop, 14, 4);
    const pos = drapeGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const ly = pos.getY(i); // +drop/2 at top, -drop/2 at bottom
      const u = (lx + span * 0.5) / span; // [0..1] across span
      const v = (drop * 0.5 - ly) / drop; // 0 at top edge, 1 at bottom hem
      const catenary = 4 * u * (1 - u);
      const scallop =
        Math.abs(Math.sin(u * Math.PI * 5 + seed)) * 0.26 +
        Math.abs(Math.sin(u * Math.PI * 9 - seed)) * 0.14;
      const topY = -drop * 0.36 * catenary;
      const botY = -drop * (0.52 + 0.62 * catenary + scallop);
      const finalY = topY + (botY - topY) * v;
      const waveZ = Math.sin(u * Math.PI * 3 + seed) * 0.14 * (0.35 + 0.65 * v);
      pos.setXYZ(i, lx, finalY, waveZ);
    }
    drapeGeo.computeVertexNormals();
    const foliage = new THREE.Mesh(drapeGeo, leafMat);
    foliage.castShadow = shadowsEnabled;
    foliage.receiveShadow = shadowsEnabled;
    group.add(foliage);

    // 2. Sculpted catenary woody jungle vine ropes sweeping beneath the festoon
    const vineMat = this._sharedPropMats.woodVine;
    for (let s = 0; s < strands; s++) {
      const depthSag = drop * (0.56 + s * 0.28);
      const zOff = (s - (strands - 1) * 0.5) * 0.18;
      const pts = [];
      const segs = 6;
      for (let k = 0; k <= segs; k++) {
        const u = k / segs;
        const x = (u - 0.5) * span;
        const sag = 4 * u * (1 - u) * depthSag;
        const sway = Math.sin(u * Math.PI * 2 + seed + s * 1.4) * 0.12;
        pts.push(new THREE.Vector3(x, -sag, zOff + sway));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const tubeGeo = new THREE.TubeGeometry(curve, 16, s === 0 ? 0.052 : 0.036, 6, false);
      group.add(new THREE.Mesh(tubeGeo, vineMat));
    }

    this.mapGroup.add(group);
  }

  _collectCupola(p) {
    this._pendingCupolas.push({
      x: p.x,
      y: p.y || 0,
      z: p.z,
      s: p.scale ?? p.s ?? 1.0,
    });
  }

  _collectAmphora(p) {
    this._pendingAmphorae.push({
      x: p.x,
      y: p.y || 0,
      z: p.z,
      s: p.scale ?? p.s ?? 1.0,
      rotY: p.rotY ?? (p.x * 5 + p.z * 3) % 6.28,
    });
  }

  _collectParallaxWindow(p) {
    const defaultStyle =
      this.currentMap?.id === 'de_temple'
        ? 'temple_alcove'
        : this.currentMap?.id === 'de_warehouse'
          ? 'industrial_clerestory'
          : 'desert_shutter';
    this._pendingParallaxWindows.push({
      x: p.x,
      y: p.y,
      z: p.z,
      w: p.w || 1.75,
      h: p.h || 2.1,
      rotY: p.rotY || 0,
      style: p.style || defaultStyle,
    });
  }

  _collectBarrel(p) {
    const tex = p.tex === 'barrel_blue' ? 'barrel_blue' : 'barrel_rust';
    this._pendingBarrels[tex].push({
      x: p.x,
      y: p.y || 0,
      z: p.z,
      rotY: (p.x * 7 + p.z * 13) % 6.28,
    });
  }

  _collectBollard(p) {
    this._pendingBollards.push({
      x: p.x,
      y: p.y || 0,
      z: p.z,
    });
  }

  _collectSandbags(p) {
    const rng = makePropRng(Math.round((p.x + 100) * 31 + (p.z + 100) * 17));
    const totalLen = p.length || 3.2;
    const rowCounts = [
      Math.max(2, Math.min(3, Math.round(totalLen / 1.05))),
      Math.max(2, Math.min(3, Math.round(totalLen / 1.12))),
      2,
    ];
    const bolsterRadius = 0.22;
    const canonicalLen = 0.68 + bolsterRadius * 2;
    const targetBody = Math.max(0.45, totalLen / Math.max(2, rowCounts[0]) - bolsterRadius * 1.65);
    const targetLen = targetBody + bolsterRadius * 2;
    const lenRatio = targetLen / canonicalLen;

    const rowH = bolsterRadius * 2 * 0.52;
    const stride = targetBody + bolsterRadius * 1.72;
    const baseRotY = p.rotY || 0;
    const cosR = Math.cos(baseRotY);
    const sinR = Math.sin(baseRotY);

    for (let row = 0; row < rowCounts.length; row++) {
      const count = rowCounts[row];
      const rowSpan = count * stride;
      for (let i = 0; i < count; i++) {
        const lx = -rowSpan / 2 + (i + 0.5) * stride + (row % 2 ? 0.08 : -0.06);
        const ly = rowH * 0.52 + row * (rowH * 0.9);
        const lz = (rng() - 0.5) * 0.09;

        const wx = p.x + lx * cosR + lz * sinR;
        const wy = (p.y || 0) + ly;
        const wz = p.z - lx * sinR + lz * cosR;

        this._pendingSandbags.push({
          x: wx,
          y: wy,
          z: wz,
          rotY: baseRotY + (rng() - 0.5) * 0.14,
          rotZ: (rng() - 0.5) * 0.05,
          sx: lenRatio * (0.96 + rng() * 0.08),
          sy: 0.94 + rng() * 0.12,
          sz: 0.96 + rng() * 0.08,
        });
      }
    }
  }

  /**
   * Flush identical static props into GPU-instanced InstancedMeshes to slash draw calls!
   */
  _flushInstancedProps(shadowsEnabled) {
    const dummy = new THREE.Object3D();

    // 1. Instanced ribbed steel oil drums (at most 2 draw calls total across entire map!)
    for (const texKind of ['barrel_rust', 'barrel_blue']) {
      const items = this._pendingBarrels[texKind];
      if (!items || items.length === 0) {
        continue;
      }
      const mat = this.textureFactory.getMaterial(texKind, 1, 1, { vertexColors: true });
      const inst = new THREE.InstancedMesh(this._sharedPropGeos.barrel, mat, items.length);
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        dummy.position.set(it.x, it.y, it.z);
        dummy.rotation.set(0, it.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.castShadow = shadowsEnabled;
      inst.receiveShadow = shadowsEnabled;
      this.mapGroup.add(inst);
    }

    // 2. Instanced safety bollards (body + hazard collar = 2 draw calls total!)
    if (this._pendingBollards.length > 0) {
      const count = this._pendingBollards.length;
      const bodyInst = new THREE.InstancedMesh(
        this._sharedPropGeos.bollardBody,
        this._sharedPropMats.bollardYellowAO,
        count
      );
      const bandInst = new THREE.InstancedMesh(
        this._sharedPropGeos.bollardBand,
        this._sharedPropMats.darkIron,
        count
      );
      for (let i = 0; i < count; i++) {
        const b = this._pendingBollards[i];
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        bodyInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(b.x, b.y + 0.62, b.z);
        dummy.updateMatrix();
        bandInst.setMatrixAt(i, dummy.matrix);
      }
      bodyInst.instanceMatrix.needsUpdate = true;
      bandInst.instanceMatrix.needsUpdate = true;
      bodyInst.castShadow = shadowsEnabled;
      bodyInst.receiveShadow = shadowsEnabled;
      this.mapGroup.add(bodyInst, bandInst);
    }

    // 3. Instanced sculpted sandbag bolsters (48 bags -> 1 draw call total!)
    if (this._pendingSandbags.length > 0) {
      const count = this._pendingSandbags.length;
      const bagMat = this.textureFactory.getMaterial('sandbag', 1, 1, { vertexColors: true });
      const bagInst = new THREE.InstancedMesh(this._sharedPropGeos.sandbagBolster, bagMat, count);
      for (let i = 0; i < count; i++) {
        const sb = this._pendingSandbags[i];
        dummy.position.set(sb.x, sb.y, sb.z);
        dummy.rotation.set(0, sb.rotY, sb.rotZ);
        dummy.scale.set(sb.sx, sb.sy, sb.sz);
        dummy.updateMatrix();
        bagInst.setMatrixAt(i, dummy.matrix);
      }
      bagInst.instanceMatrix.needsUpdate = true;
      bagInst.castShadow = shadowsEnabled;
      bagInst.receiveShadow = shadowsEnabled;
      this.mapGroup.add(bagInst);
    }

    // 4. Instanced rooftop desert/Kasbah cupolas (1 draw call total!)
    if (this._pendingCupolas.length > 0) {
      const count = this._pendingCupolas.length;
      const domeMat = this.textureFactory.getMaterial('copper_dome', 2, 1, { vertexColors: true });
      const domeInst = new THREE.InstancedMesh(this._sharedPropGeos.cupolaDome, domeMat, count);
      for (let i = 0; i < count; i++) {
        const c = this._pendingCupolas[i];
        dummy.position.set(c.x, c.y, c.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(c.s);
        dummy.updateMatrix();
        domeInst.setMatrixAt(i, dummy.matrix);
      }
      domeInst.instanceMatrix.needsUpdate = true;
      domeInst.castShadow = shadowsEnabled;
      this.mapGroup.add(domeInst);
    }

    // 5. Instanced terracotta amphora urns (1 draw call total!)
    if (this._pendingAmphorae.length > 0) {
      const count = this._pendingAmphorae.length;
      const clayMat = this.textureFactory.getMaterial('clay_terracotta', 1, 1, {
        vertexColors: true,
      });
      const urnInst = new THREE.InstancedMesh(this._sharedPropGeos.amphora, clayMat, count);
      for (let i = 0; i < count; i++) {
        const u = this._pendingAmphorae[i];
        dummy.position.set(u.x, u.y, u.z);
        dummy.rotation.set(0, u.rotY, 0);
        dummy.scale.setScalar(u.s);
        dummy.updateMatrix();
        urnInst.setMatrixAt(i, dummy.matrix);
      }
      urnInst.instanceMatrix.needsUpdate = true;
      urnInst.castShadow = shadowsEnabled;
      urnInst.receiveShadow = shadowsEnabled;
      this.mapGroup.add(urnInst);
    }

    // 6. Instanced carved temple fire braziers (stone bowl + HDR embers + HDR flame = 3 draw calls total!)
    if (this._pendingBraziers.length > 0) {
      const count = this._pendingBraziers.length;
      const stoneMat = this.textureFactory.getMaterial('temple_carved', 1, 1, {
        vertexColors: true,
      });
      const stoneInst = new THREE.InstancedMesh(this._sharedPropGeos.brazierStone, stoneMat, count);
      const emberInst = new THREE.InstancedMesh(
        this._sharedPropGeos.brazierEmbers,
        this._sharedPropMats.brazierEmbers,
        count
      );
      const flameInst = new THREE.InstancedMesh(
        this._sharedPropGeos.brazierFlame,
        this._sharedPropMats.brazierFlame,
        count
      );
      for (let i = 0; i < count; i++) {
        const br = this._pendingBraziers[i];
        dummy.position.set(br.x, br.y, br.z);
        dummy.rotation.set(0, br.rotY, 0);
        dummy.scale.setScalar(br.scale);
        dummy.updateMatrix();
        stoneInst.setMatrixAt(i, dummy.matrix);
        emberInst.setMatrixAt(i, dummy.matrix);
        flameInst.setMatrixAt(i, dummy.matrix);
      }
      stoneInst.instanceMatrix.needsUpdate = true;
      emberInst.instanceMatrix.needsUpdate = true;
      flameInst.instanceMatrix.needsUpdate = true;
      stoneInst.castShadow = shadowsEnabled;
      stoneInst.receiveShadow = shadowsEnabled;
      this.mapGroup.add(stoneInst, emberInst, flameInst);
    }

    // 7. Attach strictly budgeted static PointLights (<= 4 total per map, highest priority first!)
    if (this._pendingPointLights.length > 0) {
      const prioritized = [...this._pendingPointLights].sort(
        (a, b) => b.priority - a.priority || b.intensity - a.intensity
      );
      for (const req of prioritized) {
        if (this._mapPointLightsAdded >= this._mapPointLightBudget) {
          break;
        }
        this._tryAddMapPointLight(
          req.parent,
          req.color,
          req.intensity,
          req.distance,
          req.decay,
          req.x,
          req.y,
          req.z
        );
      }
    }
  }

  /**
   * Clean single-piece extruded steel I-beam roof girder + spun-aluminum HDR high-bay lamps.
   */
  _buildRoofTruss(p) {
    const group = new THREE.Group();
    group.position.set(0, p.y, p.z);

    const span = p.span || 70;
    const trussH = 1.05;
    const steelMat = this.textureFactory.getMaterial('steel_beam', 1, 1);
    const brushedMat = this._sharedPropMats.brushedSteel;
    const ledMat = this._sharedPropMats.ledWhite;

    const fw = 0.22;
    const ww = 0.065;
    const fh = 0.16;
    const hh = trussH / 2;
    const ibShape = new THREE.Shape();
    ibShape.moveTo(-fw, -hh);
    ibShape.lineTo(fw, -hh);
    ibShape.lineTo(fw, -hh + fh);
    ibShape.lineTo(ww, -hh + fh + 0.04);
    ibShape.lineTo(ww, hh - fh - 0.04);
    ibShape.lineTo(fw, hh - fh);
    ibShape.lineTo(fw, hh);
    ibShape.lineTo(-fw, hh);
    ibShape.lineTo(-fw, hh - fh);
    ibShape.lineTo(-ww, hh - fh - 0.04);
    ibShape.lineTo(-ww, -hh + fh + 0.04);
    ibShape.lineTo(-fw, -hh + fh);
    ibShape.closePath();

    const girderGeo = new THREE.ExtrudeGeometry(ibShape, {
      depth: span,
      bevelEnabled: false,
    });
    girderGeo.translate(0, 0, -span / 2);
    girderGeo.rotateY(Math.PI / 2);
    if (girderGeo.attributes.uv) {
      const uv = girderGeo.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * 0.28, uv.getY(i) * 0.65);
      }
      uv.needsUpdate = true;
    }
    girderGeo.computeVertexNormals();
    group.add(new THREE.Mesh(girderGeo, steelMat));

    const lightCount = p.lightCount || 3;
    const lensGeo = new THREE.CircleGeometry(0.46, 16);
    lensGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < lightCount; i++) {
      const lx = lightCount === 1 ? 0 : -span * 0.32 + (i / (lightCount - 1)) * (span * 0.64);
      const bell = new THREE.Mesh(this._sharedPropGeos.highBayBell, brushedMat);
      bell.position.set(lx, -hh - 0.56, 0);
      group.add(bell);

      const lens = new THREE.Mesh(lensGeo, ledMat);
      lens.position.set(lx, -hh - 0.54, 0);
      group.add(lens);
    }

    if (Math.abs(p.z) <= 14) {
      this._pendingPointLights.push({
        parent: group,
        color: 0xd4e8ff,
        intensity: 0.72,
        distance: 28,
        decay: 1.5,
        x: 0,
        y: -hh - 0.9,
        z: 0,
        priority: 1,
      });
    }

    this.mapGroup.add(group);
  }

  /**
   * Recessed HDR emissive skylight bay with chamfered dark-iron frame & steel mullion bars
   * (emissiveIntensity = 3.1 drives Karis bloom & real CubeCamera floor puddle reflections!).
   * Legacy additive cone is hidden whenever Ultra GPU volumetrics are active.
   */
  _buildSkylightBeam(p) {
    const group = new THREE.Group();
    group.position.set(p.x, p.y, p.z);

    const w = p.w || 9.0;
    const d = p.d || 2.6;
    const color = p.color || 0xcce4ff;

    const frame = new THREE.Mesh(
      createChamferedBoxGeometry(w + 0.55, 0.26, d + 0.55, 0.045),
      this._sharedPropMats.darkIron
    );
    group.add(frame);

    // Crisp recessed structural mullion bars across skylight opening
    const mullGeo = new THREE.CylinderGeometry(0.045, 0.045, d + 0.1, 6);
    mullGeo.rotateX(Math.PI / 2);
    for (const frac of [-0.25, 0, 0.25]) {
      const bar = new THREE.Mesh(mullGeo, this._sharedPropMats.darkIron);
      bar.position.set(w * frac, -0.14, 0);
      group.add(bar);
    }

    // HDR emissive skylight diffuser (intensity > 2.6 triggers Karis HDR bloom cleanly!)
    const paneMat = this._trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: new THREE.Color(color),
        emissiveIntensity: 3.1,
        roughness: 0.14,
        metalness: 0.0,
        side: THREE.DoubleSide,
      })
    );
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(w, d), paneMat);
    pane.rotation.x = Math.PI / 2;
    pane.position.y = -0.13;
    group.add(pane);

    // Subtle fallback shaft strictly for non-volumetric presets (hidden in Ultra!)
    const beamH = p.y - 0.8;
    const shaftGeo = new THREE.CylinderGeometry(
      Math.min(w, d) * 0.65,
      Math.max(w, d) * 0.62,
      beamH,
      14,
      1,
      true
    );
    const shaftMat = this._trackMaterial(
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.05,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    const shaft = new THREE.Mesh(shaftGeo, shaftMat);
    shaft.position.set(0.9, -beamH / 2 - 0.15, 0.6);
    shaft.rotation.z = 0.1;
    shaft.rotation.x = -0.06;
    shaft.visible = !this._volumetricsActive;
    this._fallbackLightShafts.push(shaft);
    group.add(shaft);

    this.mapGroup.add(group);
  }

  /**
   * Sculpted circular industrial turbine wall exhaust + sweeping galvanized HVAC vent pipe.
   */
  _buildWallVent(p) {
    const group = new THREE.Group();
    group.position.set(p.x, p.y, p.z);
    group.rotation.y = p.rotY || 0;

    const r = Math.min(p.w || 3.4, p.h || 1.7) * 0.52;
    const ironMat = this._sharedPropMats.darkIron;
    const steelMat = this._sharedPropMats.brushedSteel;
    const ductMat = this.textureFactory.getMaterial('galvanized_duct', 2, 1);

    const shroudGeo = buildLathe(
      [
        [r * 1.18, 0.0],
        [r * 1.18, 0.12],
        [r * 1.0, 0.14],
        [r * 0.96, 0.36],
        [r * 0.84, 0.36],
        [r * 0.84, 0.08],
      ],
      18
    );
    shroudGeo.rotateX(Math.PI / 2);
    group.add(new THREE.Mesh(shroudGeo, steelMat));

    const core = new THREE.Mesh(new THREE.CircleGeometry(r * 0.84, 18), ironMat);
    core.position.z = 0.1;
    group.add(core);

    const ductCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0.18),
      new THREE.Vector3(0, 0.1, 0.62),
      new THREE.Vector3(0, 0.72, 0.78),
      new THREE.Vector3(0, 2.55, 0.78),
      new THREE.Vector3(0, 3.1, 0.22),
    ]);
    const ductMesh = new THREE.Mesh(
      new THREE.TubeGeometry(ductCurve, 18, r * 0.36, 12, false),
      ductMat
    );
    group.add(ductMesh);

    this.mapGroup.add(group);
  }

  _buildScoreboardGantry(p, shadowsEnabled) {
    const group = new THREE.Group();
    group.position.set(p.x, p.y, p.z);

    const w = p.w || 18.0;
    const h = p.h || 2.6;
    const steelMat = this.textureFactory.getMaterial('steel_beam', 4, 1);
    const ironMat = this._sharedPropMats.darkIron;
    const ledMat = this._sharedPropMats.ledWhite;

    const cabinet = new THREE.Mesh(createChamferedBoxGeometry(w, h, 0.55, 0.06), ironMat);
    cabinet.castShadow = shadowsEnabled;
    group.add(cabinet);

    const boardTex = this.textureFactory.getTexture?.('range_scoreboard', 1, 1);
    const screenMat = this._trackMaterial(
      new THREE.MeshStandardMaterial({
        map: boardTex || null,
        emissiveMap: boardTex || null,
        emissive: 0xffffff,
        emissiveIntensity: 0.9,
        roughness: 0.24,
        metalness: 0.16,
      })
    );
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.35, h - 0.3), screenMat);
    screen.position.z = 0.29;
    group.add(screen);

    const postGeo = new THREE.CylinderGeometry(0.2, 0.23, p.y + h / 2, 12);
    const podGeo = new THREE.CylinderGeometry(0.24, 0.32, 0.42, 12);
    podGeo.rotateX(Math.PI / 2);
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, steelMat);
      post.position.set(side * (w / 2 - 0.4), -(p.y - h / 2) / 2, -0.15);
      post.castShadow = shadowsEnabled;
      group.add(post);

      const lampPod = new THREE.Mesh(podGeo, ironMat);
      lampPod.position.set(side * (w / 2 - 1.4), h / 2 + 0.34, 0.35);
      lampPod.rotation.x = 0.35;
      group.add(lampPod);

      const lampFace = new THREE.Mesh(new THREE.CircleGeometry(0.26, 12), ledMat);
      lampFace.position.set(side * (w / 2 - 1.4), h / 2 + 0.27, 0.55);
      lampFace.rotation.x = 0.35;
      group.add(lampFace);
    }

    this.mapGroup.add(group);
  }

  _buildSprayWallFrame(p) {
    const group = new THREE.Group();
    group.position.set(p.x, p.y, p.z);
    group.rotation.y = p.rotY || 0;

    const w = p.w || 4.8;
    const h = p.h || 4.8;
    const ironMat = this._sharedPropMats.darkIron;
    const orangeMat = this._sharedPropMats.accentOrange;
    const ledMat = this._sharedPropMats.ledWhite;

    const outerW = w / 2 + 0.16;
    const outerH = h / 2 + 0.16;
    const innerW = w / 2 - 0.02;
    const innerH = h / 2 - 0.02;
    const frameShape = new THREE.Shape();
    frameShape.moveTo(-outerW, -outerH);
    frameShape.lineTo(outerW, -outerH);
    frameShape.lineTo(outerW, outerH);
    frameShape.lineTo(-outerW, outerH);
    frameShape.closePath();
    const hole = new THREE.Path();
    hole.moveTo(-innerW, -innerH);
    hole.lineTo(innerW, -innerH);
    hole.lineTo(innerW, innerH);
    hole.lineTo(-innerW, innerH);
    hole.closePath();
    frameShape.holes.push(hole);

    const frameGeo = new THREE.ExtrudeGeometry(frameShape, {
      depth: 0.22,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.03,
      bevelSegments: 2,
    });
    group.add(new THREE.Mesh(frameGeo, ironMat));

    const accentStrip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.038, 0.038, w + 0.24, 10),
      orangeMat
    );
    accentStrip.rotation.z = Math.PI / 2;
    accentStrip.position.set(0, h / 2 + 0.19, 0.12);
    group.add(accentStrip);

    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, h / 2 + 0.16, 0.06),
      new THREE.Vector3(0, h / 2 + 0.36, 0.42),
      new THREE.Vector3(0, h / 2 + 0.18, 0.84),
    ]);
    const armGeo = new THREE.TubeGeometry(armCurve, 12, 0.032, 8, false);
    const hoodGeo = new THREE.ConeGeometry(0.24, 0.22, 12);
    for (const lx of [-w * 0.28, w * 0.28]) {
      const arm = new THREE.Mesh(armGeo, ironMat);
      arm.position.x = lx;
      const hood = new THREE.Mesh(hoodGeo, ironMat);
      hood.position.set(lx, h / 2 + 0.12, 0.85);
      hood.rotation.x = 0.55;
      const bulb = new THREE.Mesh(new THREE.CircleGeometry(0.2, 12), ledMat);
      bulb.position.set(lx, h / 2 + 0.03, 0.8);
      bulb.rotation.x = Math.PI / 2 + 0.55;
      group.add(arm, hood, bulb);
    }

    this._pendingPointLights.push({
      parent: group,
      color: 0xfff4e0,
      intensity: 0.85,
      distance: 12,
      decay: 1.8,
      x: 0,
      y: h / 2 - 0.2,
      z: 1.2,
      priority: 2,
    });

    this.mapGroup.add(group);
  }

  _buildRangeDivider(p, shadowsEnabled) {
    const group = new THREE.Group();
    group.position.set(p.x, p.y || 0, p.z);

    const d = p.d || 2.6;
    const h = p.h || 2.25;
    const ironMat = this._sharedPropMats.darkIron;
    const steelMat = this._sharedPropMats.brushedSteel;
    const orangeMat = this._sharedPropMats.accentOrange;
    const glassMat = this._sharedPropMats.ballisticGlass;

    const postGeo = new THREE.CylinderGeometry(0.055, 0.06, h, 10);
    for (const zOff of [-d / 2, d / 2]) {
      const post = new THREE.Mesh(postGeo, ironMat);
      post.position.set(0, h / 2, zOff);
      post.castShadow = shadowsEnabled;
      group.add(post);
    }

    const lowH = h * 0.46;
    const lowerPanel = new THREE.Mesh(createChamferedBoxGeometry(0.08, lowH, d, 0.015), steelMat);
    lowerPanel.position.set(0, lowH / 2 + 0.04, 0);
    lowerPanel.castShadow = shadowsEnabled;
    lowerPanel.receiveShadow = shadowsEnabled;
    group.add(lowerPanel);

    const railGeo = new THREE.CylinderGeometry(0.045, 0.045, d + 0.1, 10);
    railGeo.rotateX(Math.PI / 2);
    const rail = new THREE.Mesh(railGeo, orangeMat);
    rail.position.set(0, lowH + 0.08, 0);
    group.add(rail);

    const glassH = h - lowH - 0.16;
    const pane = new THREE.Mesh(new THREE.BoxGeometry(0.03, glassH, d - 0.12), glassMat);
    pane.position.set(0, lowH + 0.12 + glassH / 2, 0);
    group.add(pane);

    const topCap = new THREE.Mesh(railGeo, ironMat);
    topCap.position.set(0, h, 0);
    group.add(topCap);

    this.mapGroup.add(group);
  }

  /**
   * Signature map-specific sculpted landmarks placed strictly outside nav lanes & spawns:
   * - Legacy 80m desert fallback only if mapData.props did not supply explicit cupolas/amphorae
   * - Cargo Depot: Sweeping overhead galvanized industrial HVAC conduits along high perimeter walls
   */
  _buildMapArchitecturalAccents(mapData, shadowsEnabled) {
    const hasExplicitAccents =
      (this._pendingCupolas && this._pendingCupolas.length > 0) ||
      (this._pendingAmphorae && this._pendingAmphorae.length > 0);
    const isLegacyDustlineSize = (mapData.bounds?.maxX ?? 40) <= 44;

    if (mapData.id === 'de_dustline' && !hasExplicitAccents && isLegacyDustlineSize) {
      const dummy = new THREE.Object3D();
      const domeMat = this.textureFactory.getMaterial('copper_dome', 2, 1, { vertexColors: true });
      const clayMat = this.textureFactory.getMaterial('clay_terracotta', 1, 1, {
        vertexColors: true,
      });

      const cupolas = [
        { x: 39.2, y: 9.0, z: -39.2, s: 1.25 },
        { x: -39.2, y: 9.0, z: -39.2, s: 1.25 },
        { x: 39.2, y: 9.0, z: 39.2, s: 1.15 },
        { x: -39.2, y: 9.0, z: 39.2, s: 1.15 },
        { x: 16.0, y: 6.0, z: 23.5, s: 0.95 },
        { x: -16.0, y: 6.0, z: 23.5, s: 0.95 },
        { x: 36.2, y: 6.5, z: 13.0, s: 0.65 },
        { x: -21.0, y: 7.0, z: -7.0, s: 0.7 },
      ];
      const domeInst = new THREE.InstancedMesh(
        this._sharedPropGeos.cupolaDome,
        domeMat,
        cupolas.length
      );
      for (let i = 0; i < cupolas.length; i++) {
        const c = cupolas[i];
        dummy.position.set(c.x, c.y, c.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(c.s);
        dummy.updateMatrix();
        domeInst.setMatrixAt(i, dummy.matrix);
      }
      domeInst.instanceMatrix.needsUpdate = true;
      domeInst.castShadow = shadowsEnabled;
      this.mapGroup.add(domeInst);

      const urns = [
        { x: -13.7, y: 0, z: 25.8, s: 1.05 },
        { x: -13.1, y: 0, z: 26.3, s: 0.78 },
        { x: 13.7, y: 0, z: 25.8, s: 1.02 },
        { x: 13.1, y: 0, z: 26.3, s: 0.74 },
        { x: -38.1, y: 0, z: -37.8, s: 1.12 },
        { x: -37.2, y: 0, z: -38.3, s: 0.82 },
        { x: 38.0, y: 0, z: -37.8, s: 1.1 },
        { x: 37.1, y: 0, z: -38.2, s: 0.8 },
        { x: 38.1, y: 0, z: 15.2, s: 1.04 },
        { x: 37.5, y: 0, z: 15.9, s: 0.76 },
        { x: -11.0, y: 0, z: 18.2, s: 0.94 },
        { x: 33.1, y: 1.8, z: -16.2, s: 0.86 },
      ];
      const urnInst = new THREE.InstancedMesh(this._sharedPropGeos.amphora, clayMat, urns.length);
      for (let i = 0; i < urns.length; i++) {
        const u = urns[i];
        dummy.position.set(u.x, u.y, u.z);
        dummy.rotation.set(0, (u.x * 5 + u.z * 3) % 6.28, 0);
        dummy.scale.setScalar(u.s);
        dummy.updateMatrix();
        urnInst.setMatrixAt(i, dummy.matrix);
      }
      urnInst.instanceMatrix.needsUpdate = true;
      urnInst.castShadow = shadowsEnabled;
      urnInst.receiveShadow = shadowsEnabled;
      this.mapGroup.add(urnInst);
    } else if (mapData.id === 'de_warehouse') {
      const ductMat = this.textureFactory.getMaterial('galvanized_duct', 10, 1);

      for (const side of [-1, 1]) {
        const mainCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(side * 34.8, 7.8, -34.6),
          new THREE.Vector3(side * 33.9, 7.8, -33.2),
          new THREE.Vector3(side * 33.9, 7.8, 0),
          new THREE.Vector3(side * 33.9, 7.8, 33.2),
          new THREE.Vector3(side * 34.8, 7.8, 34.6),
        ]);
        const mainPipe = new THREE.Mesh(
          new THREE.TubeGeometry(mainCurve, 32, 0.42, 12, false),
          ductMat
        );
        this.mapGroup.add(mainPipe);

        const subCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(side * 34.8, 6.9, -34.6),
          new THREE.Vector3(side * 34.15, 6.9, -33.2),
          new THREE.Vector3(side * 34.15, 6.9, 0),
          new THREE.Vector3(side * 34.15, 6.9, 33.2),
          new THREE.Vector3(side * 34.8, 6.9, 34.6),
        ]);
        const subPipe = new THREE.Mesh(
          new THREE.TubeGeometry(subCurve, 32, 0.22, 10, false),
          this._sharedPropMats.brushedSteel
        );
        this.mapGroup.add(subPipe);
      }
    }
  }

  /**
   * Place decorative 2-triangle 3D parallax interior window quads on upper walls
   * (strictly non-colliding, high above eye level, clear of decals/vents/conduits).
   */
  _buildParallaxWindows(mapData) {
    if (this._softwareWebGL) {
      return;
    }
    const quadGeo = this._sharedPropGeos.parallaxQuad;

    // 1. Data-driven parallax_window props (supports desert_shutter, temple_alcove, industrial_clerestory!)
    if (this._pendingParallaxWindows && this._pendingParallaxWindows.length > 0) {
      const matByStyle = new Map();
      for (const s of this._pendingParallaxWindows) {
        const st = s.style || 'desert_shutter';
        let mat = matByStyle.get(st);
        if (!mat) {
          mat = this._trackMaterial(createParallaxWindowMaterial(st, this._noiseTexture));
          matByStyle.set(st, mat);
        }
        const mesh = new THREE.Mesh(quadGeo, mat);
        mesh.position.set(s.x, s.y, s.z);
        mesh.rotation.y = s.rotY;
        mesh.scale.set(s.w, s.h, 1);
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        this.mapGroup.add(mesh);
      }
      return;
    }

    let style = null;
    let specs = [];
    const isLegacyDustlineSize = (mapData.bounds?.maxX ?? 40) <= 44;

    if (mapData.id === 'de_dustline' && isLegacyDustlineSize) {
      style = 'desert_shutter';
      specs = [
        // T Spawn courtyard upper plaster windows
        { x: -14.17, y: 4.55, z: 23.5, w: 1.55, h: 1.95, rotY: Math.PI / 2 },
        { x: 14.17, y: 4.55, z: 23.5, w: 1.55, h: 1.95, rotY: -Math.PI / 2 },
        { x: -16.0, y: 4.65, z: 26.53, w: 1.5, h: 1.85, rotY: 0 },
        { x: 16.0, y: 4.65, z: 26.53, w: 1.5, h: 1.85, rotY: 0 },

        // Mid Doors upper flanking windows (both south Mid face & north CT face)
        { x: -9.5, y: 5.15, z: -11.72, w: 1.65, h: 2.0, rotY: 0 },
        { x: 7.4, y: 5.15, z: -11.72, w: 1.55, h: 2.0, rotY: 0 },
        { x: -9.5, y: 5.15, z: -14.28, w: 1.65, h: 2.0, rotY: Math.PI },
        { x: 7.4, y: 5.15, z: -14.28, w: 1.55, h: 2.0, rotY: Math.PI },

        // Long A Doors upper plaster bays
        { x: 19.2, y: 4.75, z: 14.13, w: 1.55, h: 1.9, rotY: 0 },
        { x: 22.8, y: 4.75, z: 14.13, w: 1.55, h: 1.9, rotY: 0 },
        { x: 36.2, y: 4.75, z: 14.13, w: 1.55, h: 1.9, rotY: 0 },
        { x: 19.2, y: 4.75, z: 11.87, w: 1.55, h: 1.9, rotY: Math.PI },
        { x: 36.2, y: 4.75, z: 11.87, w: 1.55, h: 1.9, rotY: Math.PI },

        // Site A / CT divider & Site B fortress upper walls
        { x: 15.23, y: 4.75, z: -24.0, w: 1.6, h: 1.95, rotY: Math.PI / 2 },
        { x: 12.77, y: 4.75, z: -24.0, w: 1.6, h: 1.95, rotY: -Math.PI / 2 },
        { x: -13.77, y: 5.0, z: -21.5, w: 1.65, h: 2.05, rotY: Math.PI / 2 },
        { x: -13.77, y: 5.0, z: -27.5, w: 1.65, h: 2.05, rotY: Math.PI / 2 },
        { x: -16.23, y: 5.0, z: -21.5, w: 1.65, h: 2.05, rotY: -Math.PI / 2 },
        { x: -16.23, y: 5.0, z: -27.5, w: 1.65, h: 2.05, rotY: -Math.PI / 2 },

        // High perimeter palace windows (clear of graffiti & signs!)
        { x: -26.0, y: 6.2, z: -38.97, w: 1.85, h: 2.3, rotY: 0 },
        { x: -10.0, y: 6.2, z: -38.97, w: 1.85, h: 2.3, rotY: 0 },
        { x: 10.0, y: 6.2, z: -38.97, w: 1.85, h: 2.3, rotY: 0 },
        { x: 26.0, y: 6.2, z: -38.97, w: 1.85, h: 2.3, rotY: 0 },
        { x: 38.97, y: 6.2, z: -28.5, w: 1.85, h: 2.3, rotY: -Math.PI / 2 },
        { x: 38.97, y: 6.2, z: -11.5, w: 1.85, h: 2.3, rotY: -Math.PI / 2 },
        { x: 38.97, y: 6.2, z: 2.0, w: 1.85, h: 2.3, rotY: -Math.PI / 2 },
        { x: 38.97, y: 6.2, z: 24.0, w: 1.85, h: 2.3, rotY: -Math.PI / 2 },
        { x: -38.97, y: 6.2, z: -28.0, w: 1.85, h: 2.3, rotY: Math.PI / 2 },
        { x: -38.97, y: 6.2, z: -16.0, w: 1.85, h: 2.3, rotY: Math.PI / 2 },
        { x: -38.97, y: 6.2, z: 24.0, w: 1.85, h: 2.3, rotY: Math.PI / 2 },
        { x: -24.0, y: 6.2, z: 38.97, w: 1.85, h: 2.3, rotY: Math.PI },
        { x: 24.0, y: 6.2, z: 38.97, w: 1.85, h: 2.3, rotY: Math.PI },
      ];
    } else if (mapData.id === 'de_warehouse') {
      style = 'industrial_clerestory';
      specs = [
        // North & South upper industrial clerestory ribbon bays (above wall vents at y=6.2)
        { x: -24.0, y: 8.2, z: -34.97, w: 6.2, h: 1.75, rotY: 0 },
        { x: -8.0, y: 8.2, z: -34.97, w: 6.2, h: 1.75, rotY: 0 },
        { x: 8.0, y: 8.2, z: -34.97, w: 6.2, h: 1.75, rotY: 0 },
        { x: 24.0, y: 8.2, z: -34.97, w: 6.2, h: 1.75, rotY: 0 },
        { x: -24.0, y: 8.2, z: 34.97, w: 6.2, h: 1.75, rotY: Math.PI },
        { x: -8.0, y: 8.2, z: 34.97, w: 6.2, h: 1.75, rotY: Math.PI },
        { x: 8.0, y: 8.2, z: 34.97, w: 6.2, h: 1.75, rotY: Math.PI },
        { x: 24.0, y: 8.2, z: 34.97, w: 6.2, h: 1.75, rotY: Math.PI },

        // East & West high clerestory windows cleanly above HVAC conduits (y=7.8 + 0.42 = 8.22)
        { x: -34.97, y: 8.95, z: -24.0, w: 6.4, h: 1.15, rotY: Math.PI / 2 },
        { x: -34.97, y: 8.95, z: -2.0, w: 6.4, h: 1.15, rotY: Math.PI / 2 },
        { x: -34.97, y: 8.95, z: 22.0, w: 6.4, h: 1.15, rotY: Math.PI / 2 },
        { x: 34.97, y: 8.95, z: -24.0, w: 6.4, h: 1.15, rotY: -Math.PI / 2 },
        { x: 34.97, y: 8.95, z: -2.0, w: 6.4, h: 1.15, rotY: -Math.PI / 2 },
        { x: 34.97, y: 8.95, z: 22.0, w: 6.4, h: 1.15, rotY: -Math.PI / 2 },

        // Mid partition upper clerestory observation windows facing Main Hall & Sites A/B
        { x: 11.87, y: 5.5, z: -6.0, w: 5.4, h: 1.55, rotY: -Math.PI / 2 },
        { x: 14.13, y: 5.5, z: -6.0, w: 5.4, h: 1.55, rotY: Math.PI / 2 },
        { x: -11.87, y: 5.5, z: -6.0, w: 5.4, h: 1.55, rotY: Math.PI / 2 },
        { x: -14.13, y: 5.5, z: -6.0, w: 5.4, h: 1.55, rotY: -Math.PI / 2 },
      ];
    }

    if (!style || specs.length === 0) {
      return;
    }

    const mat = this._trackMaterial(createParallaxWindowMaterial(style, this._noiseTexture));
    for (const s of specs) {
      const mesh = new THREE.Mesh(quadGeo, mat);
      mesh.position.set(s.x, s.y, s.z);
      mesh.rotation.y = s.rotY;
      mesh.scale.set(s.w, s.h, 1);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      this.mapGroup.add(mesh);
    }
  }

  /**
   * 1,600 camera-wrapping sunlit dust motes with modulo volume wrapping,
   * sub-pixel energy conservation (`min(1.0, px * px / 4.0)`), and directional sun forward-scatter.
   */
  _buildAmbientDust(bounds, theme) {
    if (this._softwareWebGL) {
      return;
    }
    const count = 1600;
    const rng = makePropRng((theme.fogColor || 0x123456) ^ 0x9e3779b9);
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count * 4);
    const phases = new Float32Array(count * 3);

    const maxY =
      theme.skyStyle === 'industrial'
        ? 9.0
        : theme.skyStyle === 'jungle'
          ? 8.2
          : theme.skyStyle === 'range'
            ? 5.6
            : 7.4;
    const boxExtX = 32.0;
    const boxExtY = maxY - 0.35;
    const boxExtZ = 32.0;

    for (let i = 0; i < count; i++) {
      // Normalized [0..1] seeds for camera-wrapping modulo box
      const sx = rng();
      const sy = rng();
      const sz = rng();
      const size = 0.65 + rng() * 0.95;

      positions[i * 3] = (sx - 0.5) * boxExtX;
      positions[i * 3 + 1] = 0.3 + sy * boxExtY;
      positions[i * 3 + 2] = (sz - 0.5) * boxExtZ;

      seeds[i * 4] = sx;
      seeds[i * 4 + 1] = sy;
      seeds[i * 4 + 2] = sz;
      seeds[i * 4 + 3] = size;

      phases[i * 3] = rng() * Math.PI * 2;
      phases[i * 3 + 1] = 0.35 + rng() * 0.65;
      phases[i * 3 + 2] = rng();
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 3));

    const dustColor = new THREE.Color(theme.dustColor || 0xf7d89c);
    const sunColor = new THREE.Color(theme.sunColor || 0xfff0cc);
    const baseOpacity =
      theme.skyStyle === 'range'
        ? Math.min(0.14, theme.dustOpacity ?? 0.12)
        : Math.max(0.24, (theme.dustOpacity ?? 0.16) * 1.65);

    const mat = this._trackMaterial(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uBoxCenter: { value: new THREE.Vector3(0, 1.7, 0) },
          uBoxExtents: { value: new THREE.Vector3(boxExtX, boxExtY, boxExtZ) },
          uMinY: { value: 0.3 },
          uMaxY: { value: maxY },
          uBoundsMin: { value: new THREE.Vector2(bounds.minX + 1.5, bounds.minZ + 1.5) },
          uBoundsMax: { value: new THREE.Vector2(bounds.maxX - 1.5, bounds.maxZ - 1.5) },
          uSunDir: WORLD_ATMOSPHERE.uSunDir,
          uColor: { value: dustColor },
          uSunColor: { value: sunColor },
          uOpacity: { value: baseOpacity },
          uProjScale: { value: 26.0 },
        },
        vertexShader: `
          attribute vec4 aSeed;
          attribute vec3 aPhase;
          uniform float uTime;
          uniform vec3 uBoxCenter;
          uniform vec3 uBoxExtents;
          uniform float uMinY;
          uniform float uMaxY;
          uniform vec2 uBoundsMin;
          uniform vec2 uBoundsMax;
          uniform vec3 uSunDir;
          uniform float uProjScale;

          varying float vAlpha;
          varying float vSunBoost;

          void main() {
            float speed = aPhase.y;
            float ph = aPhase.x;
            float t = uTime * speed + ph;

            vec3 drift = vec3(
              uTime * (0.24 + 0.18 * aPhase.z) + sin(t * 0.48) * 0.72,
              uTime * (0.09 + 0.08 * speed) + cos(t * 0.36) * 0.25,
              uTime * (0.19 + 0.16 * (1.0 - aPhase.z)) + cos(t * 0.42) * 0.72
            );

            // Camera-wrapping modulo volume in XZ + bounded architectural height band in Y
            vec2 wrappedXZ = mod(aSeed.xz * uBoxExtents.xz + drift.xz - uBoxCenter.xz, uBoxExtents.xz)
              - uBoxExtents.xz * 0.5;
            float wrappedY = uMinY + mod(aSeed.y * uBoxExtents.y + drift.y, uBoxExtents.y);

            vec3 worldPos = vec3(uBoxCenter.x + wrappedXZ.x, wrappedY, uBoxCenter.z + wrappedXZ.y);

            // Keep motes strictly inside map perimeter walls (never floating outside bounds)
            float inBounds =
              step(uBoundsMin.x, worldPos.x) * step(worldPos.x, uBoundsMax.x) *
              step(uBoundsMin.y, worldPos.z) * step(worldPos.z, uBoundsMax.y);

            vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);
            float dist = max(0.7, -mvPos.z);

            // Sub-pixel energy conservation: prevent 1px distant sparkling/snow!
            float px = (aSeed.w * uProjScale) / dist;
            float energy = min(1.0, (px * px) / 4.0);
            gl_PointSize = clamp(px, 1.0, 3.6);

            // Smooth near-camera, box-edge & ceiling/floor fades
            float nearFade = smoothstep(1.2, 3.4, dist);
            vec2 boxNorm = abs(wrappedXZ) / (uBoxExtents.xz * 0.5);
            float edgeFade = 1.0 - smoothstep(0.72, 1.0, max(boxNorm.x, boxNorm.y));
            float heightFade =
              smoothstep(uMinY, uMinY + 0.65, worldPos.y) *
              (1.0 - smoothstep(uMaxY - 1.1, uMaxY, worldPos.y));

            // Sun forward-scattering shimmer
            vec3 viewDir = normalize(worldPos - cameraPosition);
            float sunDot = max(dot(viewDir, uSunDir), 0.0);
            vSunBoost = pow(sunDot, 4.0);

            float twinkle = 0.62 + 0.38 * sin(t * 1.45 + aPhase.z * 6.2831);
            vAlpha = inBounds * nearFade * edgeFade * heightFade * energy * twinkle * (0.45 + 0.95 * vSunBoost);

            gl_Position = projectionMatrix * mvPos;
          }
        `,
        fragmentShader: `
          uniform vec3 uColor;
          uniform vec3 uSunColor;
          uniform float uOpacity;
          varying float vAlpha;
          varying float vSunBoost;

          void main() {
            if (vAlpha <= 0.002) discard;
            float d = length(gl_PointCoord - vec2(0.5));
            if (d > 0.5) discard;
            float soft = smoothstep(0.5, 0.08, d);
            vec3 col = mix(uColor, uSunColor * 1.35, clamp(vSunBoost * 0.85, 0.0, 1.0));
            gl_FragColor = vec4(col, soft * vAlpha * uOpacity);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.NormalBlending,
        toneMapped: true,
      })
    );

    const points = new THREE.Points(geo, mat);
    points.name = 'sunlit_dust_motes';
    points.frustumCulled = false;
    points.onBeforeRender = (_renderer, _scene, camera) => {
      if (!this._externalAtmosphereDriven) {
        const now = performance.now() * 0.001;
        mat.uniforms.uTime.value = now;
        if (this._skyMaterial) {
          this._skyMaterial.uniforms.uTime.value = now;
        }
        if (camera?.position) {
          mat.uniforms.uBoxCenter.value.copy(camera.position);
        }
      }
    };
    this._dustPoints = points;
    this._dustMaterial = mat;
    this.mapGroup.add(points);
  }

  _createRampMesh(r, shadowsEnabled) {
    const w = r.maxX - r.minX;
    const d = r.maxZ - r.minZ;
    const cx = (r.minX + r.maxX) / 2;
    const cz = (r.minZ + r.maxZ) / 2;

    const vertices = [];
    const addQuad = (a, b, c, dPt) => {
      vertices.push(...a, ...b, ...c, ...a, ...c, ...dPt);
    };
    const addTri = (a, b, c) => {
      vertices.push(...a, ...b, ...c);
    };

    const yNW = r.yAtMin;
    const yNE = r.axis === 'z' ? r.yAtMin : r.yAtMax;
    const ySW = r.axis === 'z' ? r.yAtMax : r.yAtMin;
    const ySE = r.yAtMax;

    const x0 = -w / 2;
    const x1 = w / 2;
    const z0 = -d / 2;
    const z1 = d / 2;

    // Top sloped surface (winding CCW looking down -> normal +Y)
    addQuad([x0, yNW, z0], [x0, ySW, z1], [x1, ySE, z1], [x1, yNE, z0]);
    if (yNW > 0 || yNE > 0) {
      addQuad([x1, yNE, z0], [x1, 0, z0], [x0, 0, z0], [x0, yNW, z0]);
    }
    if (ySW > 0 || ySE > 0) {
      addQuad([x0, ySW, z1], [x0, 0, z1], [x1, 0, z1], [x1, ySE, z1]);
    }
    addTri([x0, 0, z0], [x0, 0, z1], [x0, ySW, z1]);
    addTri([x0, 0, z0], [x0, ySW, z1], [x0, yNW, z0]);
    addTri([x1, 0, z1], [x1, 0, z0], [x1, yNE, z0]);
    addTri([x1, 0, z1], [x1, yNE, z0], [x1, ySE, z1]);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    const uvs = [];
    for (let i = 0; i < vertices.length; i += 3) {
      uvs.push(vertices[i] * 0.25, vertices[i + 2] * 0.25);
    }
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    bakeRampVertexAO(geo);

    const mat = this.textureFactory.getMaterial(r.tex || 'sandstone_wall', 2, 2, {
      vertexColors: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(cx, 0, cz);
    mesh.castShadow = shadowsEnabled;
    mesh.receiveShadow = shadowsEnabled;
    mesh.userData = { isWorld: true, wallbangable: false };
    return mesh;
  }

  /**
   * Compute highest walkable floor height under (x, z) given current foot height y and step tolerance
   */
  getFloorHeightAt(x, z, currentFeetY, stepHeight = 0.55) {
    let floorY = 0;

    for (const r of this.ramps) {
      if (x >= r.minX - 0.3 && x <= r.maxX + 0.3 && z >= r.minZ - 0.3 && z <= r.maxZ + 0.3) {
        let t;
        if (r.axis === 'z') {
          t = Math.max(0, Math.min(1, (z - r.minZ) / Math.max(0.001, r.maxZ - r.minZ)));
        } else {
          t = Math.max(0, Math.min(1, (x - r.minX) / Math.max(0.001, r.maxX - r.minX)));
        }
        const rampY = r.yAtMin + (r.yAtMax - r.yAtMin) * t;
        if (rampY <= currentFeetY + stepHeight + 0.35 && rampY > floorY) {
          floorY = rampY;
        }
      }
    }

    for (const b of this.colliders) {
      if (x >= b.minX - 0.32 && x <= b.maxX + 0.32 && z >= b.minZ - 0.32 && z <= b.maxZ + 0.32) {
        if (b.maxY <= currentFeetY + stepHeight && b.maxY > floorY) {
          floorY = b.maxY;
        }
      }
    }

    return floorY;
  }

  /**
   * Resolve horizontal cylinder vs AABB collisions (with step-up forgiveness for low ledges/ramps)
   */
  resolveHorizontalCollision(pos, radius, height, stepHeight = 0.52) {
    for (let pass = 0; pass < 2; pass++) {
      for (const b of this.colliders) {
        if (b.maxY <= pos.y + stepHeight || b.minY >= pos.y + height) {
          continue;
        }
        const closestX = Math.max(b.minX, Math.min(pos.x, b.maxX));
        const closestZ = Math.max(b.minZ, Math.min(pos.z, b.maxZ));
        const dx = pos.x - closestX;
        const dz = pos.z - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq < radius * radius) {
          if (distSq > 0.00001) {
            const dist = Math.sqrt(distSq);
            const push = radius - dist;
            pos.x += (dx / dist) * push;
            pos.z += (dz / dist) * push;
          } else {
            const penLeft = Math.abs(pos.x - b.minX);
            const penRight = Math.abs(b.maxX - pos.x);
            const penTop = Math.abs(pos.z - b.minZ);
            const penBottom = Math.abs(b.maxZ - pos.z);
            const m = Math.min(penLeft, penRight, penTop, penBottom);
            if (m === penLeft) {
              pos.x = b.minX - radius;
            } else if (m === penRight) {
              pos.x = b.maxX + radius;
            } else if (m === penTop) {
              pos.z = b.minZ - radius;
            } else {
              pos.z = b.maxZ + radius;
            }
          }
        }
      }
    }
  }

  /**
   * Check if a point is inside Bombsite A or B
   * @returns {Object|null}
   */
  getBombsiteAt(pos) {
    if (!this.currentMap) {
      return null;
    }
    for (const site of Object.values(this.currentMap.bombsites)) {
      const dx = pos.x - site.x;
      const dz = pos.z - site.z;
      const dy = Math.abs(pos.y - site.y);
      if (dx * dx + dz * dz <= site.radius * site.radius && dy < 2.8) {
        return site;
      }
    }
    return null;
  }

  /**
   * Get human-readable tactical callout name for radar display (e.g. "LONG A", "MID DOORS")
   */
  getCalloutAt(x, z) {
    if (!this.currentMap) {
      return '';
    }
    for (const c of this.currentMap.callouts || []) {
      if (x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ) {
        return c.name;
      }
    }
    return this.currentMap.displayName.toUpperCase();
  }

  /**
   * Shortest waypoint path (BFS) between two 3D points for bot navigation
   */
  findPath(fromPos, toPos) {
    const waypoints = this.currentMap?.waypoints || [];
    if (waypoints.length === 0) {
      return [{ x: toPos.x, y: toPos.y, z: toPos.z }];
    }

    const nearest = (p) => {
      let best = waypoints[0];
      let bestD = Infinity;
      for (const wp of waypoints) {
        const d = (wp.x - p.x) ** 2 + (wp.z - p.z) ** 2;
        if (d < bestD) {
          bestD = d;
          best = wp;
        }
      }
      return best;
    };

    const start = nearest(fromPos);
    const goal = nearest(toPos);
    if (start.id === goal.id) {
      return [{ x: toPos.x, y: toPos.y, z: toPos.z }];
    }

    const queue = [[start.id]];
    const visited = new Set([start.id]);
    while (queue.length > 0) {
      const path = queue.shift();
      const tail = path[path.length - 1];
      if (tail === goal.id) {
        const pts = path.map((id) => {
          const wp = this.waypointMap.get(id);
          return { x: wp.x, y: wp.y, z: wp.z };
        });
        pts.push({ x: toPos.x, y: toPos.y, z: toPos.z });
        return pts;
      }
      const node = this.waypointMap.get(tail);
      for (const nxt of node?.links || []) {
        if (!visited.has(nxt) && this.waypointMap.has(nxt)) {
          visited.add(nxt);
          queue.push([...path, nxt]);
        }
      }
    }

    return [{ x: toPos.x, y: toPos.y, z: toPos.z }];
  }
}
