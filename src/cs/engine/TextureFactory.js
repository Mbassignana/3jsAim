/**
 * TextureFactory - High-Res 512x512 Procedural PBR Canvas Textures for Three.js
 * Generates synchronized albedo, bump, and roughness maps for desert sandstone masonry,
 * Mediterranean plaster, stenciled military cargo crates, corrugated shipping containers,
 * industrial concrete with hazard banding, woven market awnings, sandbags, oil drums,
 * directional Bombsite signs, Spray Control Wall, and 3jsAim // MB street-art murals.
 */

import * as THREE from 'three';

import { enhanceWorldMaterial, getSharedNoiseTexture } from './WorldShaders.js';

const SURFACE_DEFAULTS = {
  sand_ground: {
    bumpScale: 0.068,
    metalness: 0.03,
    roughness: 1.0,
    envMapIntensity: 0.5,
    shader: { macroScale: 0.042, macroStrength: 0.2, roughnessBreakup: 0.14, baseWear: false },
  },
  sandstone_wall: {
    bumpScale: 0.088,
    metalness: 0.03,
    roughness: 1.0,
    envMapIntensity: 0.52,
    shader: { macroScale: 0.046, macroStrength: 0.22, roughnessBreakup: 0.15, baseWear: true },
  },
  plaster_wall: {
    bumpScale: 0.062,
    metalness: 0.02,
    roughness: 1.0,
    envMapIntensity: 0.48,
    shader: { macroScale: 0.052, macroStrength: 0.19, roughnessBreakup: 0.14, baseWear: true },
  },
  terracotta_trim: {
    bumpScale: 0.078,
    metalness: 0.05,
    roughness: 1.0,
    envMapIntensity: 0.58,
    shader: { macroScale: 0.065, macroStrength: 0.14, roughnessBreakup: 0.12, baseWear: true },
  },
  crate: {
    bumpScale: 0.088,
    metalness: 0.18,
    roughness: 1.0,
    envMapIntensity: 0.78,
    shader: { macroScale: 0.12, macroStrength: 0.11, roughnessBreakup: 0.1, baseWear: true },
  },
  wood_door: {
    bumpScale: 0.078,
    metalness: 0.18,
    roughness: 1.0,
    envMapIntensity: 0.72,
    shader: { macroScale: 0.1, macroStrength: 0.12, roughnessBreakup: 0.1, baseWear: false },
  },
  concrete_floor: {
    bumpScale: 0.048,
    metalness: 0.1,
    roughness: 1.0,
    envMapIntensity: 1.05,
    shader: {
      macroScale: 0.044,
      macroStrength: 0.18,
      roughnessBreakup: 0.16,
      baseWear: false,
      puddles: true,
    },
  },
  concrete_wall: {
    bumpScale: 0.065,
    metalness: 0.08,
    roughness: 1.0,
    envMapIntensity: 0.68,
    shader: { macroScale: 0.048, macroStrength: 0.2, roughnessBreakup: 0.16, baseWear: true },
  },
  range_floor: {
    bumpScale: 0.042,
    metalness: 0.1,
    roughness: 1.0,
    envMapIntensity: 0.82,
    shader: { macroScale: 0.05, macroStrength: 0.12, roughnessBreakup: 0.12, baseWear: false },
  },
  container_blue: {
    bumpScale: 0.105,
    metalness: 0.46,
    roughness: 1.0,
    envMapIntensity: 1.2,
    shader: { macroScale: 0.085, macroStrength: 0.14, roughnessBreakup: 0.14, baseWear: true },
  },
  container_red: {
    bumpScale: 0.105,
    metalness: 0.46,
    roughness: 1.0,
    envMapIntensity: 1.2,
    shader: { macroScale: 0.085, macroStrength: 0.14, roughnessBreakup: 0.14, baseWear: true },
  },
  container_olive: {
    bumpScale: 0.105,
    metalness: 0.46,
    roughness: 1.0,
    envMapIntensity: 1.2,
    shader: { macroScale: 0.085, macroStrength: 0.14, roughnessBreakup: 0.14, baseWear: true },
  },
  metal_catwalk: {
    bumpScale: 0.085,
    metalness: 0.58,
    roughness: 1.0,
    envMapIntensity: 1.15,
    shader: { macroScale: 0.075, macroStrength: 0.12, roughnessBreakup: 0.14, baseWear: false },
  },
  steel_beam: {
    bumpScale: 0.058,
    metalness: 0.64,
    roughness: 1.0,
    envMapIntensity: 1.25,
    shader: { macroScale: 0.075, macroStrength: 0.12, roughnessBreakup: 0.14, baseWear: false },
  },
  fabric_awning_red: {
    bumpScale: 0.045,
    metalness: 0.02,
    roughness: 1.0,
    envMapIntensity: 0.42,
    shader: {
      macroScale: 0.09,
      macroStrength: 0.12,
      roughnessBreakup: 0.08,
      baseWear: false,
      translucentCloth: true,
    },
  },
  fabric_awning_blue: {
    bumpScale: 0.045,
    metalness: 0.02,
    roughness: 1.0,
    envMapIntensity: 0.42,
    shader: {
      macroScale: 0.09,
      macroStrength: 0.12,
      roughnessBreakup: 0.08,
      baseWear: false,
      translucentCloth: true,
    },
  },
  fabric_awning_gold: {
    bumpScale: 0.045,
    metalness: 0.02,
    roughness: 1.0,
    envMapIntensity: 0.42,
    shader: {
      macroScale: 0.09,
      macroStrength: 0.12,
      roughnessBreakup: 0.08,
      baseWear: false,
      translucentCloth: true,
    },
  },
  barrel_rust: {
    bumpScale: 0.072,
    metalness: 0.48,
    roughness: 1.0,
    envMapIntensity: 1.2,
    shader: { macroScale: 0.12, macroStrength: 0.12, roughnessBreakup: 0.12, baseWear: true },
  },
  barrel_blue: {
    bumpScale: 0.072,
    metalness: 0.56,
    roughness: 1.0,
    envMapIntensity: 1.26,
    shader: { macroScale: 0.12, macroStrength: 0.12, roughnessBreakup: 0.12, baseWear: true },
  },
  sandbag: {
    bumpScale: 0.082,
    metalness: 0.02,
    roughness: 1.0,
    envMapIntensity: 0.45,
    shader: { macroScale: 0.12, macroStrength: 0.14, roughnessBreakup: 0.1, baseWear: true },
  },
  clay_terracotta: {
    bumpScale: 0.055,
    metalness: 0.06,
    roughness: 1.0,
    envMapIntensity: 0.8,
    shader: { macroScale: 0.14, macroStrength: 0.12, roughnessBreakup: 0.1, baseWear: true },
  },
  copper_dome: {
    bumpScale: 0.064,
    metalness: 0.42,
    roughness: 1.0,
    envMapIntensity: 1.22,
    shader: { macroScale: 0.08, macroStrength: 0.15, roughnessBreakup: 0.14, baseWear: false },
  },
  galvanized_duct: {
    bumpScale: 0.058,
    metalness: 0.72,
    roughness: 1.0,
    envMapIntensity: 1.32,
    shader: { macroScale: 0.08, macroStrength: 0.12, roughnessBreakup: 0.14, baseWear: false },
  },
  temple_stone: {
    bumpScale: 0.095,
    metalness: 0.03,
    roughness: 1.0,
    envMapIntensity: 0.48,
    shader: { macroScale: 0.044, macroStrength: 0.24, roughnessBreakup: 0.16, baseWear: true },
  },
  temple_ground: {
    bumpScale: 0.076,
    metalness: 0.03,
    roughness: 1.0,
    envMapIntensity: 0.54,
    shader: { macroScale: 0.04, macroStrength: 0.22, roughnessBreakup: 0.16, baseWear: false },
  },
  temple_carved: {
    bumpScale: 0.105,
    metalness: 0.06,
    roughness: 1.0,
    envMapIntensity: 0.58,
    shader: { macroScale: 0.058, macroStrength: 0.18, roughnessBreakup: 0.14, baseWear: true },
  },
  temple_pillar: {
    bumpScale: 0.092,
    metalness: 0.03,
    roughness: 1.0,
    envMapIntensity: 0.52,
    shader: { macroScale: 0.055, macroStrength: 0.2, roughnessBreakup: 0.14, baseWear: true },
  },
  vine_canopy: {
    bumpScale: 0.068,
    metalness: 0.02,
    roughness: 1.0,
    envMapIntensity: 0.44,
    shader: {
      macroScale: 0.085,
      macroStrength: 0.16,
      roughnessBreakup: 0.12,
      baseWear: false,
      translucentCloth: true,
    },
  },
  kasbah_plaster: {
    bumpScale: 0.066,
    metalness: 0.02,
    roughness: 1.0,
    envMapIntensity: 0.5,
    shader: { macroScale: 0.05, macroStrength: 0.2, roughnessBreakup: 0.14, baseWear: true },
  },
  kasbah_ground: {
    bumpScale: 0.064,
    metalness: 0.04,
    roughness: 1.0,
    envMapIntensity: 0.58,
    shader: { macroScale: 0.042, macroStrength: 0.18, roughnessBreakup: 0.14, baseWear: false },
  },
  kasbah_wall: {
    bumpScale: 0.088,
    metalness: 0.04,
    roughness: 1.0,
    envMapIntensity: 0.54,
    shader: { macroScale: 0.048, macroStrength: 0.21, roughnessBreakup: 0.15, baseWear: true },
  },
  fabric_awning_teal: {
    bumpScale: 0.046,
    metalness: 0.02,
    roughness: 1.0,
    envMapIntensity: 0.44,
    shader: {
      macroScale: 0.09,
      macroStrength: 0.12,
      roughnessBreakup: 0.08,
      baseWear: false,
      translucentCloth: true,
    },
  },
  fabric_awning_saffron: {
    bumpScale: 0.046,
    metalness: 0.02,
    roughness: 1.0,
    envMapIntensity: 0.44,
    shader: {
      macroScale: 0.09,
      macroStrength: 0.12,
      roughnessBreakup: 0.08,
      baseWear: false,
      translucentCloth: true,
    },
  },
};

function createSeededRng(seedStr) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class TextureFactory {
  constructor({ softwareWebGL = false } = {}) {
    this.softwareWebGL = Boolean(softwareWebGL);
    this.baseSets = new Map(); // kind -> { albedo, bump, roughness, clamp }
    this.cache = new Map(); // key -> THREE.CanvasTexture
    this.materials = new Map();
    this.noiseTexture = getSharedNoiseTexture();
  }

  getNoiseTexture() {
    return this.noiseTexture;
  }

  _createCanvas(w, h) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    return canvas;
  }

  _addGrain(ctx, w, h, amount, rng, monochrome = false) {
    if (this.softwareWebGL || !ctx || typeof ctx.getImageData !== 'function') {
      return;
    }
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) {
        continue;
      }
      const n = (rng() - 0.5) * amount;
      if (monochrome) {
        const v = Math.max(0, Math.min(255, d[i] + n));
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
      } else {
        d[i] = Math.max(0, Math.min(255, d[i] + n));
        d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
        d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  _fillGray(ctx, w, h, level) {
    const v = Math.max(0, Math.min(255, Math.round(level)));
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(0, 0, w, h);
  }

  _fillEllipse(ctx, x, y, rx, ry, rot = 0) {
    ctx.save();
    ctx.translate(x, y);
    if (rot) {
      ctx.rotate(rot);
    }
    ctx.scale(rx, ry);
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _setDash(ctx, pattern) {
    if (typeof ctx.setLineDash === 'function') {
      ctx.setLineDash(pattern);
    }
  }

  _wrapTexture(canvas, { repeatX = 1, repeatY = 1, clamp = false, srgb = true } = {}) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    if (this.softwareWebGL) {
      tex.anisotropy = 1;
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
    } else {
      tex.anisotropy = 8;
    }
    if (!clamp) {
      tex.repeat.set(repeatX, repeatY);
    }
    tex.needsUpdate = true;
    return tex;
  }

  _buildPBRTriple(w, h, drawFn) {
    const albedo = this._createCanvas(w, h);
    const bump = this._createCanvas(w, h);
    const roughness = this._createCanvas(w, h);
    const ctxOpts = { willReadFrequently: true };
    const aCtx = albedo.getContext('2d', ctxOpts);
    const bCtx = bump.getContext('2d', ctxOpts);
    const rCtx = roughness.getContext('2d', ctxOpts);
    if (aCtx && bCtx && rCtx) {
      drawFn(aCtx, bCtx, rCtx, w, h);
    }
    return { albedo, bump, roughness, clamp: false };
  }

  _buildDecalSingle(w, h, drawFn) {
    const albedo = this._createCanvas(w, h);
    const aCtx = albedo.getContext('2d', { willReadFrequently: true });
    if (aCtx) {
      drawFn(aCtx, w, h);
    }
    return { albedo, bump: null, roughness: null, clamp: true };
  }

  _getBaseSet(kind) {
    if (this.baseSets.has(kind)) {
      return this.baseSets.get(kind);
    }
    const rng = createSeededRng(`3jsaim_${kind}_v2`);
    let set;

    switch (kind) {
      case 'sand_ground':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          a.fillStyle = '#c9ac7d';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 148);
          this._fillGray(r, w, h, 212);

          // Sunlit sandstone ashlar pavers
          const rows = 4;
          const cols = 4;
          const cw = w / cols;
          const ch = h / rows;
          for (let row = 0; row < rows; row++) {
            const shift = (row % 2) * (cw * 0.5);
            for (let col = -1; col <= cols; col++) {
              const x = col * cw + shift;
              const y = row * ch;
              const tone = Math.floor((rng() - 0.5) * 20);
              a.fillStyle = `rgb(${205 + tone}, ${175 + tone}, ${128 + tone})`;
              a.fillRect(x + 3, y + 3, cw - 6, ch - 6);

              // Subtle top-left sunlit bevel & bottom-right shadow
              a.fillStyle = 'rgba(255, 240, 210, 0.16)';
              a.fillRect(x + 3, y + 3, cw - 6, 4);
              a.fillRect(x + 3, y + 3, 4, ch - 6);
              a.fillStyle = 'rgba(92, 68, 40, 0.22)';
              a.fillRect(x + 3, y + ch - 7, cw - 6, 4);
              a.fillRect(x + cw - 7, y + 3, 4, ch - 6);

              // Raised paver on bump map
              const bv = 166 + Math.floor((rng() - 0.5) * 20);
              b.fillStyle = `rgb(${bv},${bv},${bv})`;
              b.fillRect(x + 4, y + 4, cw - 8, ch - 8);

              // Slightly foot-worn center on roughness map
              const rv = 186 + Math.floor((rng() - 0.5) * 22);
              r.fillStyle = `rgb(${rv},${rv},${rv})`;
              r.fillRect(x + 6, y + 6, cw - 12, ch - 12);
            }
          }

          // Sandy mortar joints (recessed & very matte, both horizontal and staggered vertical seams)
          b.strokeStyle = 'rgb(52,52,52)';
          b.lineWidth = 6;
          r.strokeStyle = 'rgb(246,246,246)';
          r.lineWidth = 7;
          a.strokeStyle = 'rgba(116, 88, 56, 0.5)';
          a.lineWidth = 4;
          for (let row = 0; row <= rows; row++) {
            const y = row * ch;
            const shift = (row % 2) * (cw * 0.5);
            for (const ctx of [a, b, r]) {
              ctx.beginPath();
              ctx.moveTo(0, y);
              ctx.lineTo(w, y);
              ctx.stroke();
              if (row < rows) {
                for (let col = 0; col <= cols; col++) {
                  const vx = (col * cw + shift) % w;
                  ctx.beginPath();
                  ctx.moveTo(vx, y);
                  ctx.lineTo(vx, y + ch);
                  ctx.stroke();
                }
              }
            }
          }

          // Subtle mortar ambient occlusion softening & drifted sand pooling in crevices
          for (let row = 0; row < rows; row++) {
            const y = row * ch;
            const ao = a.createLinearGradient(0, y, 0, y + 18);
            ao.addColorStop(0, 'rgba(88, 64, 38, 0.24)');
            ao.addColorStop(1, 'rgba(88, 64, 38, 0)');
            a.fillStyle = ao;
            a.fillRect(0, y, w, 18);
          }

          // Wind-blown golden sand drifts & ripples across pavers
          for (let i = 0; i < 48; i++) {
            const sx = rng() * w;
            const sy = rng() * h;
            const len = 32 + rng() * 88;
            const th = 4 + rng() * 11;
            a.fillStyle = i % 3 === 0 ? 'rgba(238, 214, 168, 0.24)' : 'rgba(166, 132, 86, 0.16)';
            this._fillEllipse(a, sx, sy, len, th, -0.18);
            b.fillStyle = i % 2 === 0 ? 'rgba(195,195,195,0.22)' : 'rgba(120,120,120,0.18)';
            this._fillEllipse(b, sx, sy, len * 0.85, th * 0.7, -0.18);
            r.fillStyle = 'rgba(244,244,244,0.35)';
            this._fillEllipse(r, sx, sy, len, th, -0.18);
          }

          // Tiny desert gravel pebbles
          for (let i = 0; i < 260; i++) {
            const px = rng() * w;
            const py = rng() * h;
            const sz = 1.5 + rng() * 3.5;
            a.fillStyle = rng() > 0.45 ? 'rgba(105,80,52,0.34)' : 'rgba(245,226,188,0.34)';
            a.fillRect(px, py, sz, sz * 0.8);
            b.fillStyle = 'rgb(215,215,215)';
            b.fillRect(px, py, sz, sz * 0.8);
          }

          this._addGrain(a, w, h, 22, rng);
          this._addGrain(b, w, h, 26, rng, true);
          this._addGrain(r, w, h, 14, rng, true);
        });
        break;

      case 'sandstone_wall':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          // Deep recessed mortar bed
          a.fillStyle = '#8b7150';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 42);
          this._fillGray(r, w, h, 244);

          const rows = 8;
          const rowH = h / rows;
          const blockW = 128;

          for (let row = 0; row < rows; row++) {
            const offset = (row % 2) * (blockW / 2);
            for (let col = -1; col <= 4; col++) {
              const bx = col * blockW + offset;
              const by = row * rowH;
              const shade = 200 + Math.floor(rng() * 28);
              const warm = Math.floor((rng() - 0.5) * 14);
              const bw = blockW - 7;
              const bh = rowH - 7;

              // Mortar drop shadow under each stone
              a.fillStyle = 'rgba(54, 39, 24, 0.45)';
              a.fillRect(bx + 4, by + 5, bw, bh);

              // Dressed sandstone block face
              a.fillStyle = `rgb(${shade + warm}, ${shade - 20}, ${shade - 54})`;
              a.fillRect(bx + 3, by + 3, bw, bh);

              // Chiseled sunlit top bevel & bottom shadow bevel
              a.fillStyle = 'rgba(255, 242, 214, 0.25)';
              a.fillRect(bx + 3, by + 3, bw, 4);
              a.fillRect(bx + 3, by + 3, 4, bh);
              a.fillStyle = 'rgba(94, 68, 40, 0.26)';
              a.fillRect(bx + 3, by + bh - 1, bw, 4);
              a.fillRect(bx + bw - 1, by + 3, 4, bh);

              // Horizontal sandstone strata streaks inside stone
              for (let s = 0; s < 3; s++) {
                const sy = by + 10 + rng() * (bh - 16);
                a.fillStyle = s % 2 === 0 ? 'rgba(130, 98, 62, 0.14)' : 'rgba(246, 228, 194, 0.14)';
                a.fillRect(bx + 6, sy, bw - 10, 2 + rng() * 3);
              }

              // Subtle warm sedimentary stone mottling & chipped corner AO
              a.fillStyle = 'rgba(72, 50, 28, 0.16)';
              a.fillRect(bx + 3, by + 3, 12, 5);
              a.fillRect(bx + bw - 11, by + bh - 3, 12, 5);

              // Bump height per stone block (beveled bright core with micro-chisel slope)
              const bVal = 186 + Math.floor((rng() - 0.5) * 30);
              b.fillStyle = `rgb(${bVal - 44},${bVal - 44},${bVal - 44})`;
              b.fillRect(bx + 3, by + 3, bw, bh);
              b.fillStyle = `rgb(${bVal - 16},${bVal - 16},${bVal - 16})`;
              b.fillRect(bx + 5, by + 5, bw - 4, bh - 4);
              b.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
              b.fillRect(bx + 8, by + 8, bw - 10, bh - 10);

              // Roughness per stone block
              const rVal = 202 + Math.floor((rng() - 0.5) * 24);
              r.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
              r.fillRect(bx + 4, by + 4, bw - 2, bh - 2);

              // Occasional eroded sandstone pit or hairline crack
              if (rng() < 0.48) {
                const px = bx + 16 + rng() * (bw - 32);
                const py = by + 12 + rng() * (bh - 24);
                const erx = 5 + rng() * 9;
                const ery = 2 + rng() * 4;
                const erot = rng();
                a.fillStyle = 'rgba(72, 50, 28, 0.3)';
                this._fillEllipse(a, px, py, erx, ery, erot);
                b.fillStyle = 'rgb(78,78,78)';
                this._fillEllipse(b, px, py, erx, ery, erot);
              }
            }
          }

          // Dust & ground-bounce weathering gradient at bottom, sun bleach at top
          const botGrad = a.createLinearGradient(0, h * 0.62, 0, h);
          botGrad.addColorStop(0, 'rgba(84, 62, 38, 0)');
          botGrad.addColorStop(1, 'rgba(72, 52, 32, 0.38)');
          a.fillStyle = botGrad;
          a.fillRect(0, 0, w, h);

          const topGrad = a.createLinearGradient(0, 0, 0, h * 0.22);
          topGrad.addColorStop(0, 'rgba(255, 244, 222, 0.16)');
          topGrad.addColorStop(1, 'rgba(255, 244, 222, 0)');
          a.fillStyle = topGrad;
          a.fillRect(0, 0, w, h);

          this._addGrain(a, w, h, 20, rng);
          this._addGrain(b, w, h, 30, rng, true);
          this._addGrain(r, w, h, 16, rng, true);
        });
        break;

      case 'plaster_wall':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          a.fillStyle = '#e2d2b4';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 152);
          this._fillGray(r, w, h, 218);

          // Hand-troweled Mediterranean stucco clouding
          for (let i = 0; i < 85; i++) {
            const sx = rng() * w;
            const sy = rng() * h;
            const rad = 18 + rng() * 52;
            a.fillStyle = i % 2 === 0 ? 'rgba(165, 134, 96, 0.085)' : 'rgba(255, 246, 228, 0.09)';
            a.beginPath();
            a.arc(sx, sy, rad, 0, Math.PI * 2);
            a.fill();
            b.fillStyle = i % 2 === 0 ? 'rgba(170,170,170,0.14)' : 'rgba(134,134,134,0.14)';
            b.beginPath();
            b.arc(sx, sy, rad * 0.75, 0, Math.PI * 2);
            b.fill();
          }

          // Top carved Mediterranean cornice band & cast shadow
          a.fillStyle = '#ceb68d';
          a.fillRect(0, 0, w, 26);
          a.fillStyle = '#efe0c4';
          a.fillRect(0, 22, w, 5);
          a.fillStyle = 'rgba(72, 52, 30, 0.34)';
          a.fillRect(0, 27, w, 10);
          b.fillStyle = 'rgb(218,218,218)';
          b.fillRect(0, 0, w, 27);
          b.fillStyle = 'rgb(88,88,88)';
          b.fillRect(0, 27, w, 6);

          // Lower stone dado wainscoting & trim molding rail
          a.fillStyle = '#c4ab84';
          a.fillRect(0, h - 96, w, 96);
          a.fillStyle = '#9a7e56';
          a.fillRect(0, h - 104, w, 10);
          a.fillStyle = '#ebd8b8';
          a.fillRect(0, h - 107, w, 4);
          a.fillStyle = 'rgba(65, 48, 28, 0.28)';
          a.fillRect(0, h - 94, w, 8);
          b.fillStyle = 'rgb(225,225,225)';
          b.fillRect(0, h - 107, w, 13);
          b.fillStyle = 'rgb(172,172,172)';
          b.fillRect(0, h - 94, w, 94);
          r.fillStyle = 'rgb(185,185,185)';
          r.fillRect(0, h - 107, w, 15);

          // Subtle warm sun-baked stucco tonal variation & fine hairline trowel texture (seamless tiling!)
          for (let i = 0; i < 28; i++) {
            const sx = rng() * w;
            const sy = 44 + rng() * (h - 160);
            const len = 26 + rng() * 68;
            a.fillStyle = i % 2 === 0 ? 'rgba(206, 178, 138, 0.14)' : 'rgba(255, 246, 228, 0.13)';
            this._fillEllipse(a, sx, sy, len, 7 + rng() * 14, (rng() - 0.5) * 0.4);
          }

          // Subtle vertical sunlit limewash streaks near top cornice
          for (let i = 0; i < 10; i++) {
            const wx = rng() * w;
            const wh = 40 + rng() * 90;
            const wGrad = a.createLinearGradient(0, 28, 0, 28 + wh);
            wGrad.addColorStop(0, 'rgba(130, 102, 68, 0.12)');
            wGrad.addColorStop(1, 'rgba(130, 102, 68, 0)');
            a.fillStyle = wGrad;
            a.fillRect(wx, 28, 6 + rng() * 12, wh);
          }

          // Subtle base dirt & water streaks
          const dirt = a.createLinearGradient(0, h - 75, 0, h);
          dirt.addColorStop(0, 'rgba(82,62,40,0)');
          dirt.addColorStop(1, 'rgba(68,48,28,0.34)');
          a.fillStyle = dirt;
          a.fillRect(0, h - 75, w, 75);

          this._addGrain(a, w, h, 16, rng);
          this._addGrain(b, w, h, 22, rng, true);
          this._addGrain(r, w, h, 14, rng, true);
        });
        break;

      case 'terracotta_trim':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          a.fillStyle = '#c89b6a';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 175);
          this._fillGray(r, w, h, 204);

          // Carved architectural cornice dentils & dressed voussoir joints
          for (let x = 0; x < w; x += 64) {
            const shade = Math.floor((rng() - 0.5) * 16);
            a.fillStyle = `rgb(${198 + shade}, ${152 + shade}, ${104 + shade})`;
            a.fillRect(x + 2, 0, 60, h);
            a.fillStyle = 'rgba(72, 46, 24, 0.35)';
            a.fillRect(x, 0, 3, h);
            b.fillStyle = 'rgb(75,75,75)';
            b.fillRect(x, 0, 4, h);
          }

          // Decorative horizontal moldings
          for (const y of [48, 128, 384, 464]) {
            a.fillStyle = 'rgba(255, 232, 198, 0.3)';
            a.fillRect(0, y, w, 10);
            a.fillStyle = 'rgba(78, 52, 28, 0.36)';
            a.fillRect(0, y + 10, w, 8);
            b.fillStyle = 'rgb(235,235,235)';
            b.fillRect(0, y, w, 10);
            b.fillStyle = 'rgb(95,95,95)';
            b.fillRect(0, y + 10, w, 8);
          }

          this._addGrain(a, w, h, 18, rng);
          this._addGrain(b, w, h, 24, rng, true);
          this._addGrain(r, w, h, 12, rng, true);
        });
        break;

      case 'crate':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          a.fillStyle = '#9c7140';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 128);
          this._fillGray(r, w, h, 214);

          // Horizontal wooden planks with realistic grain fibers
          const plankH = 64;
          for (let y = 0; y < h; y += plankH) {
            const tone = Math.floor((rng() - 0.5) * 18);
            a.fillStyle = `rgb(${162 + tone}, ${118 + tone}, ${68 + Math.floor(tone * 0.6)})`;
            a.fillRect(0, y + 2, w, plankH - 4);

            // Fine horizontal wood grain streaks
            for (let g = 0; g < 16; g++) {
              const gy = y + 4 + rng() * (plankH - 8);
              a.fillStyle = g % 2 === 0 ? 'rgba(82, 52, 22, 0.17)' : 'rgba(222, 180, 120, 0.14)';
              a.fillRect(0, gy, w, 1.5 + rng() * 2.2);
              b.fillStyle = g % 2 === 0 ? 'rgb(118,118,118)' : 'rgb(142,142,142)';
              b.fillRect(0, gy, w, 1.5);
            }

            // Deep chamfered plank seam
            a.fillStyle = '#472d14';
            a.fillRect(0, y, w, 4);
            b.fillStyle = 'rgb(38,38,38)';
            b.fillRect(0, y, w, 5);
          }

          // Heavy perimeter frame & diagonal structural batten
          const frameW = 44;
          const drawTimberBar = (x, y, bw, bh) => {
            a.fillStyle = '#7b542b';
            a.fillRect(x, y, bw, bh);
            a.strokeStyle = '#3f2812';
            a.lineWidth = 3;
            a.strokeRect(x + 1.5, y + 1.5, bw - 3, bh - 3);
            a.fillStyle = 'rgba(230, 188, 128, 0.18)';
            a.fillRect(x + 3, y + 3, bw - 6, 4);
            b.fillStyle = 'rgb(210,210,210)';
            b.fillRect(x + 2, y + 2, bw - 4, bh - 4);
            r.fillStyle = 'rgb(198,198,198)';
            r.fillRect(x + 2, y + 2, bw - 4, bh - 4);
          };

          // Diagonal brace first (behind outer frame corners)
          for (const [ctx, color, width] of [
            [a, '#402812', 42],
            [a, '#825a30', 36],
            [b, 'rgb(192,192,192)', 38],
          ]) {
            ctx.save();
            ctx.strokeStyle = color;
            ctx.lineWidth = width;
            ctx.beginPath();
            ctx.moveTo(34, 34);
            ctx.lineTo(w - 34, h - 34);
            ctx.stroke();
            ctx.restore();
          }

          drawTimberBar(0, 0, w, frameW);
          drawTimberBar(0, h - frameW, w, frameW);
          drawTimberBar(0, frameW, frameW, h - frameW * 2);
          drawTimberBar(w - frameW, frameW, frameW, h - frameW * 2);

          // Deep recessed panel ambient-occlusion shadows inside timber frame for crisp 3D depth
          const aoDepth = 34;
          const aoTop = a.createLinearGradient(0, frameW, 0, frameW + aoDepth);
          aoTop.addColorStop(0, 'rgba(26, 15, 6, 0.52)');
          aoTop.addColorStop(1, 'rgba(26, 15, 6, 0)');
          a.fillStyle = aoTop;
          a.fillRect(frameW, frameW, w - frameW * 2, aoDepth);

          const aoBot = a.createLinearGradient(0, h - frameW, 0, h - frameW - aoDepth);
          aoBot.addColorStop(0, 'rgba(26, 15, 6, 0.46)');
          aoBot.addColorStop(1, 'rgba(26, 15, 6, 0)');
          a.fillStyle = aoBot;
          a.fillRect(frameW, h - frameW - aoDepth, w - frameW * 2, aoDepth);

          const aoLeft = a.createLinearGradient(frameW, 0, frameW + aoDepth, 0);
          aoLeft.addColorStop(0, 'rgba(26, 15, 6, 0.48)');
          aoLeft.addColorStop(1, 'rgba(26, 15, 6, 0)');
          a.fillStyle = aoLeft;
          a.fillRect(frameW, frameW, aoDepth, h - frameW * 2);

          const aoRight = a.createLinearGradient(w - frameW, 0, w - frameW - aoDepth, 0);
          aoRight.addColorStop(0, 'rgba(26, 15, 6, 0.44)');
          aoRight.addColorStop(1, 'rgba(26, 15, 6, 0)');
          a.fillStyle = aoRight;
          a.fillRect(w - frameW - aoDepth, frameW, aoDepth, h - frameW * 2);

          // Crisp recessed step shadow on bump map around inner frame border
          b.strokeStyle = 'rgb(28,28,28)';
          b.lineWidth = 6;
          b.strokeRect(frameW + 2, frameW + 2, w - frameW * 2 - 4, h - frameW * 2 - 4);

          // Forged dark iron corner L-brackets with rivets
          const brackets = [
            [0, 0, 1, 1],
            [w, 0, -1, 1],
            [0, h, 1, -1],
            [w, h, -1, -1],
          ];
          for (const [cx, cy, sx, sy] of brackets) {
            a.save();
            b.save();
            r.save();
            a.translate(cx, cy);
            a.scale(sx, sy);
            b.translate(cx, cy);
            b.scale(sx, sy);
            r.translate(cx, cy);
            r.scale(sx, sy);

            a.fillStyle = '#2d3238';
            a.fillRect(4, 4, 86, 26);
            a.fillRect(4, 4, 26, 86);
            a.fillStyle = 'rgba(180, 195, 210, 0.22)';
            a.fillRect(6, 6, 82, 3);
            a.fillRect(6, 6, 3, 82);

            b.fillStyle = 'rgb(236,236,236)';
            b.fillRect(4, 4, 86, 26);
            b.fillRect(4, 4, 26, 86);

            // Metallic low roughness on iron brackets!
            r.fillStyle = 'rgb(88,88,88)';
            r.fillRect(4, 4, 86, 26);
            r.fillRect(4, 4, 26, 86);

            // Bolts / dome rivets
            for (const [rx, ry] of [
              [17, 17],
              [48, 17],
              [74, 17],
              [17, 48],
              [17, 74],
            ]) {
              a.fillStyle = '#535b64';
              a.beginPath();
              a.arc(rx, ry, 5.2, 0, Math.PI * 2);
              a.fill();
              a.fillStyle = '#1b1f24';
              a.beginPath();
              a.arc(rx + 1, ry + 1, 2.2, 0, Math.PI * 2);
              a.fill();
              b.fillStyle = 'rgb(255,255,255)';
              b.beginPath();
              b.arc(rx, ry, 5.2, 0, Math.PI * 2);
              b.fill();
              r.fillStyle = 'rgb(65,65,65)';
              r.beginPath();
              r.arc(rx, ry, 5.2, 0, Math.PI * 2);
              r.fill();
            }

            a.restore();
            b.restore();
            r.restore();
          }

          // Military cargo stencils ("SECTOR 04", arrows, fragile icon, lot code)
          a.save();
          a.fillStyle = 'rgba(26, 22, 16, 0.72)';
          a.font = 'bold 34px monospace';
          a.fillText('SECTOR 04', 76, 134);
          a.font = 'bold 18px monospace';
          a.fillText('ORDNANCE // LOT 3JS-09', 76, 162);

          // Upward cargo arrows (bottom-left quadrant)
          a.strokeStyle = 'rgba(26, 22, 16, 0.74)';
          a.lineWidth = 6;
          for (const ax of [92, 126]) {
            a.beginPath();
            a.moveTo(ax, 422);
            a.lineTo(ax, 368);
            a.lineTo(ax - 11, 382);
            a.moveTo(ax, 368);
            a.lineTo(ax + 11, 382);
            a.stroke();
          }
          a.fillRect(74, 428, 70, 6);

          // Red stenciled "FRAGILE" box (top-right)
          a.strokeStyle = 'rgba(175, 42, 32, 0.74)';
          a.fillStyle = 'rgba(175, 42, 32, 0.74)';
          a.lineWidth = 4;
          a.strokeRect(304, 86, 138, 42);
          a.font = 'bold 24px monospace';
          a.fillText('FRAGILE', 320, 115);

          // Semi-gloss sheen on painted stencils
          r.fillStyle = 'rgb(155,155,155)';
          r.fillRect(74, 104, 210, 66);
          r.fillRect(304, 86, 138, 42);
          a.restore();

          // Edge scuffing
          for (let i = 0; i < 45; i++) {
            a.fillStyle = 'rgba(42, 28, 14, 0.14)';
            a.fillRect(rng() * w, rng() * h, 10 + rng() * 24, 2 + rng() * 5);
          }

          this._addGrain(a, w, h, 18, rng);
          this._addGrain(b, w, h, 20, rng, true);
          this._addGrain(r, w, h, 12, rng, true);
        });
        break;

      case 'wood_door':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          a.fillStyle = '#6c4829';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 148);
          this._fillGray(r, w, h, 212);

          // Vertical seasoned timber planks
          const plankW = 64;
          for (let x = 0; x < w; x += plankW) {
            const tone = Math.floor((rng() - 0.5) * 20);
            a.fillStyle = `rgb(${112 + tone}, ${74 + Math.floor(tone * 0.7)}, ${42 + Math.floor(tone * 0.5)})`;
            a.fillRect(x + 2, 0, plankW - 4, h);

            for (let g = 0; g < 18; g++) {
              const gx = x + 4 + rng() * (plankW - 8);
              a.fillStyle = g % 2 === 0 ? 'rgba(42, 24, 10, 0.2)' : 'rgba(175, 130, 82, 0.12)';
              a.fillRect(gx, 0, 1.5 + rng() * 2.5, h);
              b.fillStyle = g % 2 === 0 ? 'rgb(130,130,130)' : 'rgb(160,160,160)';
              b.fillRect(gx, 0, 1.8, h);
            }

            a.fillStyle = '#2d1a0b';
            a.fillRect(x, 0, 4, h);
            b.fillStyle = 'rgb(34,34,34)';
            b.fillRect(x, 0, 5, h);
          }

          // Forged iron cross-straps with hammered rivets
          for (const sy of [82, 246, h - 112]) {
            const sh = sy === 246 ? 24 : 34;
            a.fillStyle = '#262b30';
            a.fillRect(0, sy, w, sh);
            a.fillStyle = 'rgba(180, 196, 214, 0.2)';
            a.fillRect(0, sy + 2, w, 3);
            a.fillStyle = 'rgba(10, 12, 14, 0.45)';
            a.fillRect(0, sy + sh, w, 6);

            b.fillStyle = 'rgb(232,232,232)';
            b.fillRect(0, sy, w, sh);
            r.fillStyle = 'rgb(92,92,92)';
            r.fillRect(0, sy, w, sh);

            for (let rx = 32; rx < w; rx += 64) {
              a.fillStyle = '#4e5660';
              a.beginPath();
              a.arc(rx, sy + sh / 2, 5.5, 0, Math.PI * 2);
              a.fill();
              b.fillStyle = 'rgb(255,255,255)';
              b.beginPath();
              b.arc(rx, sy + sh / 2, 5.5, 0, Math.PI * 2);
              b.fill();
            }
          }

          // Heavy iron door handle escutcheon plate
          a.fillStyle = '#202428';
          a.fillRect(w - 92, 224, 46, 86);
          a.strokeStyle = '#5a626b';
          a.lineWidth = 4;
          a.strokeRect(w - 86, 232, 34, 70);
          b.fillStyle = 'rgb(245,245,245)';
          b.fillRect(w - 92, 224, 46, 86);
          r.fillStyle = 'rgb(80,80,80)';
          r.fillRect(w - 92, 224, 46, 86);

          this._addGrain(a, w, h, 16, rng);
          this._addGrain(b, w, h, 18, rng, true);
          this._addGrain(r, w, h, 12, rng, true);
        });
        break;

      case 'concrete_floor':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          a.fillStyle = '#6f757e';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 148);
          this._fillGray(r, w, h, 178);

          // Subtle tonal concrete aggregate patches & satin worn areas
          for (let i = 0; i < 65; i++) {
            const cx = rng() * w;
            const cy = rng() * h;
            const rad = 24 + rng() * 68;
            a.fillStyle = i % 3 === 0 ? 'rgba(42, 46, 52, 0.11)' : 'rgba(165, 172, 180, 0.08)';
            a.beginPath();
            a.arc(cx, cy, rad, 0, Math.PI * 2);
            a.fill();
            r.fillStyle = i % 4 === 0 ? 'rgba(118,118,118,0.28)' : 'rgba(205,205,205,0.22)';
            r.beginPath();
            r.arc(cx, cy, rad, 0, Math.PI * 2);
            r.fill();
          }

          // Saw-cut concrete expansion joints (2x2 slab grid)
          for (const pos of [0, w / 2]) {
            a.fillStyle = 'rgba(30, 34, 40, 0.65)';
            a.fillRect(pos, 0, 5, h);
            a.fillRect(0, pos, w, 5);
            a.fillStyle = 'rgba(190, 198, 206, 0.18)';
            a.fillRect(pos + 5, 0, 2, h);
            a.fillRect(0, pos + 5, w, 2);

            b.fillStyle = 'rgb(42,42,42)';
            b.fillRect(pos, 0, 6, h);
            b.fillRect(0, pos, w, 6);

            r.fillStyle = 'rgb(240,240,240)';
            r.fillRect(pos, 0, 6, h);
            r.fillRect(0, pos, w, 6);
          }

          // Subtle tire / forklift skid arcs & tiny aggregate flecks
          a.strokeStyle = 'rgba(36, 40, 46, 0.14)';
          a.lineWidth = 10;
          a.beginPath();
          a.moveTo(40, 120);
          a.lineTo(180, 150);
          a.lineTo(310, 196);
          a.lineTo(470, 250);
          a.stroke();

          this._addGrain(a, w, h, 20, rng);
          this._addGrain(b, w, h, 24, rng, true);
          this._addGrain(r, w, h, 18, rng, true);
        });
        break;

      case 'range_floor':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          a.fillStyle = '#7b828b';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 148);
          this._fillGray(r, w, h, 168);

          // Crisp concrete panels with subtle tactical training grid lines
          for (let i = 0; i < 40; i++) {
            a.fillStyle = i % 2 === 0 ? 'rgba(205,212,220,0.06)' : 'rgba(42,48,56,0.08)';
            a.beginPath();
            a.arc(rng() * w, rng() * h, 24 + rng() * 56, 0, Math.PI * 2);
            a.fill();
          }

          // Expansion seams
          a.fillStyle = 'rgba(36, 40, 46, 0.45)';
          a.fillRect(0, 0, w, 4);
          a.fillRect(0, 0, 4, h);
          b.fillStyle = 'rgb(52,52,52)';
          b.fillRect(0, 0, w, 5);
          b.fillRect(0, 0, 5, h);

          // Tactical painted calibration cross-ticks in center of each tile
          a.strokeStyle = 'rgba(255, 165, 40, 0.32)';
          a.lineWidth = 3;
          a.beginPath();
          a.moveTo(w / 2 - 18, h / 2);
          a.lineTo(w / 2 + 18, h / 2);
          a.moveTo(w / 2, h / 2 - 18);
          a.lineTo(w / 2, h / 2 + 18);
          a.stroke();

          a.strokeStyle = 'rgba(235, 242, 250, 0.16)';
          a.lineWidth = 2;
          a.strokeRect(18, 18, w - 36, h - 36);

          this._addGrain(a, w, h, 16, rng);
          this._addGrain(b, w, h, 20, rng, true);
          this._addGrain(r, w, h, 16, rng, true);
        });
        break;

      case 'concrete_wall':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          a.fillStyle = '#8b929c';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 148);
          this._fillGray(r, w, h, 210);

          // Architectural poured formwork concrete panel joints & tie-rod cone holes
          for (let x = 0; x < w; x += 256) {
            for (let y = 0; y < h - 64; y += 224) {
              const tone = Math.floor((rng() - 0.5) * 12);
              a.fillStyle = `rgb(${139 + tone}, ${146 + tone}, ${156 + tone})`;
              a.fillRect(x + 2, y + 2, 252, 220);

              a.fillStyle = 'rgba(38, 42, 48, 0.45)';
              a.fillRect(x, y, 3, 224);
              a.fillRect(x, y, 256, 3);
              b.fillStyle = 'rgb(60,60,60)';
              b.fillRect(x, y, 4, 224);
              b.fillRect(x, y, 256, 4);

              // Formwork tie-rod indentations
              for (const [tx, ty] of [
                [x + 56, y + 54],
                [x + 200, y + 54],
                [x + 56, y + 170],
                [x + 200, y + 170],
              ]) {
                a.fillStyle = 'rgba(42, 46, 54, 0.55)';
                a.beginPath();
                a.arc(tx, ty, 6, 0, Math.PI * 2);
                a.fill();
                b.fillStyle = 'rgb(30,30,30)';
                b.beginPath();
                b.arc(tx, ty, 6.5, 0, Math.PI * 2);
                b.fill();
              }
            }
          }

          // Vertical moisture / subtle rust weathering drips from top
          for (let i = 0; i < 16; i++) {
            const dx = rng() * w;
            const len = 60 + rng() * 160;
            const grad = a.createLinearGradient(0, 0, 0, len);
            grad.addColorStop(0, 'rgba(62, 54, 46, 0.24)');
            grad.addColorStop(1, 'rgba(62, 54, 46, 0)');
            a.fillStyle = grad;
            a.fillRect(dx, 0, 4 + rng() * 10, len);
          }

          // Steel protective bumper rail above hazard stripe
          a.fillStyle = '#3c434c';
          a.fillRect(0, h - 68, w, 12);
          a.fillStyle = 'rgba(220, 232, 245, 0.22)';
          a.fillRect(0, h - 67, w, 3);
          b.fillStyle = 'rgb(232,232,232)';
          b.fillRect(0, h - 68, w, 12);
          r.fillStyle = 'rgb(96,96,96)';
          r.fillRect(0, h - 68, w, 12);

          // Bold industrial yellow/black diagonal hazard chevron kickboard
          const stripeH = 56;
          a.fillStyle = '#1f2328';
          a.fillRect(0, h - stripeH, w, stripeH);
          a.fillStyle = '#e0a81e';
          for (let x = -64; x < w + 64; x += 64) {
            a.beginPath();
            a.moveTo(x, h);
            a.lineTo(x + 30, h);
            a.lineTo(x + 60, h - stripeH);
            a.lineTo(x + 30, h - stripeH);
            a.closePath();
            a.fill();
          }
          // Subtle scuffing over hazard band
          a.fillStyle = 'rgba(28, 30, 34, 0.16)';
          a.fillRect(0, h - 14, w, 14);
          r.fillStyle = 'rgb(138,138,138)';
          r.fillRect(0, h - stripeH, w, stripeH);

          this._addGrain(a, w, h, 18, rng);
          this._addGrain(b, w, h, 22, rng, true);
          this._addGrain(r, w, h, 14, rng, true);
        });
        break;

      case 'container_blue':
      case 'container_red':
      case 'container_olive': {
        const palettes = {
          container_blue: {
            base: '#3b74ad',
            hi: '#5d98d1',
            dark: '#22476d',
            code: '3JSU 402819',
          },
          container_red: {
            base: '#ba4438',
            hi: '#dc6355',
            dark: '#75251d',
            code: '3JSU 781044',
          },
          container_olive: {
            base: '#64804c',
            hi: '#82a366',
            dark: '#3d512c',
            code: '3JSU 519302',
          },
        };
        const pal = palettes[kind];
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          a.fillStyle = pal.base;
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 128);
          this._fillGray(r, w, h, 128);

          // Trapezoidal vertical corrugated steel ribs (catches dramatic specular & bump!)
          const ribW = 32;
          for (let x = 0; x < w; x += ribW) {
            // Deep recessed valley with ambient occlusion
            a.fillStyle = pal.dark;
            a.fillRect(x, 22, 10, h - 44);
            a.fillStyle = 'rgba(0, 0, 0, 0.22)';
            a.fillRect(x + 2, 22, 6, h - 44);
            // Rising lit bevel
            a.fillStyle = pal.hi;
            a.fillRect(x + 10, 22, 6, h - 44);
            // Flat crest
            a.fillStyle = pal.base;
            a.fillRect(x + 16, 22, 10, h - 44);
            // Falling shadow slope
            a.fillStyle = 'rgba(0, 0, 0, 0.34)';
            a.fillRect(x + 26, 22, 6, h - 44);

            // High-contrast corrugated wave on bump map
            b.fillStyle = 'rgb(38,38,38)';
            b.fillRect(x, 22, 10, h - 44);
            b.fillStyle = 'rgb(162,162,162)';
            b.fillRect(x + 10, 22, 6, h - 44);
            b.fillStyle = 'rgb(242,242,242)';
            b.fillRect(x + 16, 22, 10, h - 44);
            b.fillStyle = 'rgb(122,122,122)';
            b.fillRect(x + 26, 22, 6, h - 44);

            // Shinier rubbed crest edges vs dustier matte valleys on roughness map
            r.fillStyle = 'rgb(166,166,166)';
            r.fillRect(x, 22, 10, h - 44);
            r.fillStyle = 'rgb(96,96,96)';
            r.fillRect(x + 10, 22, 16, h - 44);
          }

          // Heavy welded structural top/bottom rails & corner posts
          a.fillStyle = pal.dark;
          a.fillRect(0, 0, w, 26);
          a.fillRect(0, h - 26, w, 26);
          a.fillRect(0, 0, 24, h);
          a.fillRect(w - 24, 0, 24, h);
          a.strokeStyle = 'rgba(255,255,255,0.12)';
          a.lineWidth = 3;
          a.strokeRect(24, 26, w - 48, h - 52);

          b.fillStyle = 'rgb(245,245,245)';
          b.fillRect(0, 0, w, 24);
          b.fillRect(0, h - 24, w, 24);
          b.fillRect(0, 0, 22, h);
          b.fillRect(w - 22, 0, 22, h);

          // Rivets along top/bottom rail
          for (let rx = 20; rx < w; rx += 32) {
            for (const ry of [13, h - 13]) {
              a.fillStyle = 'rgba(210, 222, 236, 0.35)';
              a.beginPath();
              a.arc(rx, ry, 3.2, 0, Math.PI * 2);
              a.fill();
              b.fillStyle = 'rgb(255,255,255)';
              b.beginPath();
              b.arc(rx, ry, 3.5, 0, Math.PI * 2);
              b.fill();
            }
          }

          // Subtle weathered rust patches & edge paint scuffs (rough & matte!)
          for (let i = 0; i < 28; i++) {
            const rx = rng() * w;
            const ry = i < 16 ? h - 24 - rng() * 90 : rng() * h;
            const rw = 8 + rng() * 28;
            const rh = 6 + rng() * 22;
            const rot = rng() * 0.4;
            a.fillStyle = i % 2 === 0 ? 'rgba(130, 62, 28, 0.34)' : 'rgba(92, 42, 20, 0.28)';
            this._fillEllipse(a, rx, ry, rw, rh, rot);
            r.fillStyle = 'rgb(228,228,228)';
            this._fillEllipse(r, rx, ry, rw, rh, rot);
          }

          // White maritime shipping ID stencil
          a.fillStyle = 'rgba(242, 246, 250, 0.84)';
          a.font = 'bold 26px monospace';
          a.fillText(pal.code, 42, 74);
          a.font = 'bold 15px monospace';
          a.fillText('MAX GROSS  30,480 KG', 42, 98);
          a.fillText('TARE        2,240 KG', 42, 118);

          // Small yellow caution stripe corner plate
          a.fillStyle = '#e0a81e';
          a.fillRect(w - 86, 42, 44, 14);
          a.fillStyle = '#1d2126';
          a.fillRect(w - 72, 42, 14, 14);

          this._addGrain(a, w, h, 14, rng);
          this._addGrain(b, w, h, 14, rng, true);
          this._addGrain(r, w, h, 16, rng, true);
        });
        break;
      }

      case 'metal_catwalk':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          // Dark recessed grating void
          a.fillStyle = '#252a30';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 35);
          this._fillGray(r, w, h, 226);

          // Crisp diamond steel tread mesh bars
          const step = 32;
          for (const [ctx, color, lw] of [
            [a, '#58626e', 7],
            [a, '#838f9d', 2.5],
            [b, 'rgb(225,225,225)', 7],
            [r, 'rgb(92,92,92)', 7],
          ]) {
            ctx.strokeStyle = color;
            ctx.lineWidth = lw;
            for (let i = -w; i < w * 2; i += step) {
              ctx.beginPath();
              ctx.moveTo(i, 0);
              ctx.lineTo(i + h, h);
              ctx.stroke();
              ctx.beginPath();
              ctx.moveTo(i + h, 0);
              ctx.lineTo(i, h);
              ctx.stroke();
            }
          }

          // Heavy riveted steel side deck rails with safety yellow lip
          a.fillStyle = '#3b424c';
          a.fillRect(0, 0, w, 24);
          a.fillRect(0, h - 24, w, 24);
          a.fillStyle = '#d9a422';
          a.fillRect(0, 22, w, 6);
          a.fillRect(0, h - 28, w, 6);
          b.fillStyle = 'rgb(245,245,245)';
          b.fillRect(0, 0, w, 24);
          b.fillRect(0, h - 24, w, 24);
          r.fillStyle = 'rgb(104,104,104)';
          r.fillRect(0, 0, w, 24);
          r.fillRect(0, h - 24, w, 24);

          this._addGrain(a, w, h, 12, rng);
          this._addGrain(b, w, h, 14, rng, true);
        });
        break;

      case 'steel_beam':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          a.fillStyle = '#363d46';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 136);
          this._fillGray(r, w, h, 114);

          // Flange highlight & web recess
          a.fillStyle = '#4c5560';
          a.fillRect(0, 0, w, 46);
          a.fillRect(0, h - 46, w, 46);
          a.fillStyle = '#242930';
          a.fillRect(0, 46, w, 12);
          a.fillRect(0, h - 58, w, 12);

          b.fillStyle = 'rgb(220,220,220)';
          b.fillRect(0, 0, w, 46);
          b.fillRect(0, h - 46, w, 46);

          // Structural rivets
          for (let rx = 32; rx < w; rx += 64) {
            for (const ry of [23, h - 23]) {
              a.fillStyle = '#687380';
              a.beginPath();
              a.arc(rx, ry, 6, 0, Math.PI * 2);
              a.fill();
              b.fillStyle = 'rgb(255,255,255)';
              b.beginPath();
              b.arc(rx, ry, 6, 0, Math.PI * 2);
              b.fill();
            }
          }

          this._addGrain(a, w, h, 14, rng);
          this._addGrain(r, w, h, 18, rng, true);
        });
        break;

      case 'fabric_awning_red':
      case 'fabric_awning_blue':
      case 'fabric_awning_gold': {
        const stripeColors = {
          fabric_awning_red: ['#b83b2a', '#efe3cc'],
          fabric_awning_blue: ['#2c5d88', '#efe6d5'],
          fabric_awning_gold: ['#d48d24', '#f2e4c9'],
        };
        const [c1, c2] = stripeColors[kind];
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          this._fillGray(b, w, h, 148);
          this._fillGray(r, w, h, 232);

          const stripeW = 64;
          for (let x = 0; x < w; x += stripeW) {
            a.fillStyle = (x / stripeW) % 2 === 0 ? c1 : c2;
            a.fillRect(x, 0, stripeW, h);
            // Subtle stitched seam between stripes
            a.fillStyle = 'rgba(40, 26, 16, 0.22)';
            a.fillRect(x, 0, 3, h);
            b.fillStyle = 'rgb(112,112,112)';
            b.fillRect(x, 0, 4, h);
          }

          // Woven canvas cross-hatch fiber texture
          a.strokeStyle = 'rgba(80, 58, 38, 0.08)';
          a.lineWidth = 1;
          b.strokeStyle = 'rgba(180,180,180,0.22)';
          b.lineWidth = 1;
          for (let i = 0; i < w; i += 6) {
            a.beginPath();
            a.moveTo(i, 0);
            a.lineTo(i, h);
            a.moveTo(0, i);
            a.lineTo(w, i);
            a.stroke();
            b.beginPath();
            b.moveTo(0, i);
            b.lineTo(w, i);
            b.stroke();
          }

          // Sun-bleached center fade
          const fade = a.createLinearGradient(0, 0, 0, h);
          fade.addColorStop(0, 'rgba(255, 245, 224, 0.14)');
          fade.addColorStop(0.5, 'rgba(255, 245, 224, 0)');
          fade.addColorStop(1, 'rgba(72, 48, 26, 0.16)');
          a.fillStyle = fade;
          a.fillRect(0, 0, w, h);

          this._addGrain(a, w, h, 14, rng);
          this._addGrain(b, w, h, 18, rng, true);
        });
        break;
      }

      case 'barrel_rust':
      case 'barrel_blue': {
        const isRust = kind === 'barrel_rust';
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          a.fillStyle = isRust ? '#8f3526' : '#295078';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 134);
          this._fillGray(r, w, h, isRust ? 158 : 122);

          // Center white/yellow industrial label band
          a.fillStyle = isRust ? '#dfd2b8' : '#e0aa22';
          a.fillRect(0, 178, w, 152);
          a.fillStyle = '#1f2328';
          a.fillRect(0, 178, w, 8);
          a.fillRect(0, 322, w, 8);

          // Two raised steel rolling hoops
          for (const hy of [146, 350]) {
            a.fillStyle = 'rgba(255,255,255,0.22)';
            a.fillRect(0, hy, w, 8);
            a.fillStyle = 'rgba(0,0,0,0.4)';
            a.fillRect(0, hy + 10, w, 8);
            b.fillStyle = 'rgb(248,248,248)';
            b.fillRect(0, hy, w, 16);
          }

          // Hazard warning diamond on barrel side
          a.save();
          a.translate(w / 2, 254);
          a.rotate(Math.PI / 4);
          a.fillStyle = '#d93025';
          a.fillRect(-34, -34, 68, 68);
          a.strokeStyle = '#111';
          a.lineWidth = 5;
          a.strokeRect(-34, -34, 68, 68);
          a.restore();

          // Rust & grime scuffs
          for (let i = 0; i < 30; i++) {
            const rx = rng() * w;
            const ry = rng() * h;
            const erw = 10 + rng() * 24;
            const erh = 5 + rng() * 14;
            const erot = rng();
            a.fillStyle = 'rgba(92, 42, 18, 0.34)';
            this._fillEllipse(a, rx, ry, erw, erh, erot);
            r.fillStyle = 'rgb(232,232,232)';
            this._fillEllipse(r, rx, ry, erw, erh, erot);
          }

          this._addGrain(a, w, h, 16, rng);
          this._addGrain(b, w, h, 16, rng, true);
        });
        break;
      }

      case 'sandbag':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          a.fillStyle = '#9d8968';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 140);
          this._fillGray(r, w, h, 236);

          // Woven coarse burlap cross-threads
          for (let y = 0; y < h; y += 8) {
            a.fillStyle = y % 16 === 0 ? 'rgba(65, 52, 34, 0.16)' : 'rgba(218, 200, 166, 0.12)';
            a.fillRect(0, y, w, 3);
            b.fillStyle = y % 16 === 0 ? 'rgb(112,112,112)' : 'rgb(176,176,176)';
            b.fillRect(0, y, w, 3);
          }
          for (let x = 0; x < w; x += 8) {
            a.fillStyle = x % 16 === 0 ? 'rgba(65, 52, 34, 0.13)' : 'rgba(218, 200, 166, 0.1)';
            a.fillRect(x, 0, 3, h);
            b.fillStyle = x % 16 === 0 ? 'rgb(118,118,118)' : 'rgb(170,170,170)';
            b.fillRect(x, 0, 3, h);
          }

          // Center stitched seam, tie-cord gathers & plump shadow-crease occlusion
          const topFold = a.createLinearGradient(0, 0, 0, 92);
          topFold.addColorStop(0, 'rgba(54, 40, 24, 0.34)');
          topFold.addColorStop(1, 'rgba(54, 40, 24, 0)');
          a.fillStyle = topFold;
          a.fillRect(0, 0, w, 92);

          const botFold = a.createLinearGradient(0, h - 92, 0, h);
          botFold.addColorStop(0, 'rgba(54, 40, 24, 0)');
          botFold.addColorStop(1, 'rgba(54, 40, 24, 0.38)');
          a.fillStyle = botFold;
          a.fillRect(0, h - 92, w, 92);

          // Soft cloth wrinkles radiating across burlap pillow
          for (let i = 0; i < 18; i++) {
            const fx = rng() * w;
            const fy = 48 + rng() * (h - 96);
            const flen = 36 + rng() * 90;
            a.fillStyle = i % 2 === 0 ? 'rgba(52, 38, 22, 0.14)' : 'rgba(232, 212, 178, 0.12)';
            this._fillEllipse(a, fx, fy, flen, 5 + rng() * 8, (rng() - 0.5) * 0.35);
            b.fillStyle = i % 2 === 0 ? 'rgba(95,95,95,0.28)' : 'rgba(195,195,195,0.24)';
            this._fillEllipse(b, fx, fy, flen, 5 + rng() * 8, (rng() - 0.5) * 0.35);
          }

          a.strokeStyle = 'rgba(64, 48, 30, 0.52)';
          a.lineWidth = 4;
          this._setDash(a, [12, 8]);
          a.beginPath();
          a.moveTo(0, h / 2);
          a.lineTo(w, h / 2);
          a.stroke();
          this._setDash(a, []);

          this._addGrain(a, w, h, 24, rng);
          this._addGrain(b, w, h, 32, rng, true);
        });
        break;

      case 'clay_terracotta':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          const baseGrad = a.createLinearGradient(0, 0, 0, h);
          baseGrad.addColorStop(0, '#c8774e');
          baseGrad.addColorStop(0.45, '#b6613b');
          baseGrad.addColorStop(1, '#8c4427');
          a.fillStyle = baseGrad;
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 140);
          this._fillGray(r, w, h, 176);

          // Wheel-thrown pottery turning rings
          for (let y = 0; y < h; y += 6) {
            const delta = Math.sin(y * 0.16) * 14 + (rng() - 0.5) * 10;
            a.fillStyle = delta > 0 ? 'rgba(242, 186, 144, 0.12)' : 'rgba(72, 32, 16, 0.14)';
            a.fillRect(0, y, w, 3);
            const bv = Math.max(80, Math.min(220, Math.round(140 + delta * 2.2)));
            b.fillStyle = `rgb(${bv},${bv},${bv})`;
            b.fillRect(0, y, w, 3);
          }

          // Hand-painted Mediterranean ochre & charcoal geometric shoulder band
          a.fillStyle = '#3c2419';
          a.fillRect(0, 144, w, 12);
          a.fillRect(0, 212, w, 12);
          a.fillStyle = '#e5c18c';
          a.fillRect(0, 156, w, 56);
          a.strokeStyle = '#6b2e1b';
          a.lineWidth = 6;
          for (let x = 0; x < w; x += 48) {
            a.beginPath();
            a.moveTo(x, 206);
            a.lineTo(x + 24, 162);
            a.lineTo(x + 48, 206);
            a.stroke();
          }
          // Slightly glazed painted band catches warm specular highlights
          r.fillStyle = 'rgb(112,112,112)';
          r.fillRect(0, 144, w, 80);

          // Subtle kiln mineral speckles & desert dust near base
          const dustGrad = a.createLinearGradient(0, h * 0.72, 0, h);
          dustGrad.addColorStop(0, 'rgba(196, 166, 124, 0)');
          dustGrad.addColorStop(1, 'rgba(196, 166, 124, 0.36)');
          a.fillStyle = dustGrad;
          a.fillRect(0, h * 0.72, w, h * 0.28);

          this._addGrain(a, w, h, 18, rng);
          this._addGrain(b, w, h, 20, rng, true);
          this._addGrain(r, w, h, 14, rng, true);
        });
        break;

      case 'copper_dome':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          const grad = a.createLinearGradient(0, 0, 0, h);
          grad.addColorStop(0, '#c89e64');
          grad.addColorStop(0.5, '#9d7c52');
          grad.addColorStop(1, '#6f5c44');
          a.fillStyle = grad;
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 138);
          this._fillGray(r, w, h, 124);

          // Standing-seam architectural cupola ribs
          const ribStep = 32;
          for (let x = 0; x < w; x += ribStep) {
            a.fillStyle = 'rgba(255, 232, 184, 0.24)';
            a.fillRect(x, 0, 4, h);
            a.fillStyle = 'rgba(38, 28, 18, 0.36)';
            a.fillRect(x + 4, 0, 4, h);
            b.fillStyle = 'rgb(238,238,238)';
            b.fillRect(x, 0, 5, h);
            b.fillStyle = 'rgb(64,64,64)';
            b.fillRect(x + 5, 0, 4, h);
            r.fillStyle = 'rgb(88,88,88)';
            r.fillRect(x, 0, 5, h);
          }

          // Subtle turquoise verdigris patina & sun-baked weathering patches
          for (let i = 0; i < 28; i++) {
            const px = rng() * w;
            const py = rng() * h;
            const rx = 14 + rng() * 34;
            const ry = 10 + rng() * 28;
            a.fillStyle = i % 3 === 0 ? 'rgba(92, 148, 132, 0.22)' : 'rgba(230, 198, 146, 0.14)';
            this._fillEllipse(a, px, py, rx, ry, rng() * 0.5);
            r.fillStyle = 'rgb(196,196,196)';
            this._fillEllipse(r, px, py, rx, ry, rng() * 0.5);
          }

          this._addGrain(a, w, h, 16, rng);
          this._addGrain(b, w, h, 18, rng, true);
        });
        break;

      case 'galvanized_duct':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          a.fillStyle = '#8b96a2';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 136);
          this._fillGray(r, w, h, 96);

          // Brushed metallic sheen streaks + subtle zinc spangle patches
          for (let i = 0; i < 48; i++) {
            const px = rng() * w;
            const py = rng() * h;
            const sz = 14 + rng() * 34;
            a.fillStyle = i % 2 === 0 ? 'rgba(220, 232, 245, 0.12)' : 'rgba(54, 62, 72, 0.14)';
            a.fillRect(px, py, sz, sz * 0.6);
            r.fillStyle = i % 2 === 0 ? 'rgb(74,74,74)' : 'rgb(122,122,122)';
            r.fillRect(px, py, sz, sz * 0.6);
          }

          // Spiral-lock HVAC duct seams & clamped pipe collar bands
          for (let x = 0; x < w; x += 64) {
            a.fillStyle = 'rgba(232, 242, 252, 0.26)';
            a.fillRect(x, 0, 3, h);
            a.fillStyle = 'rgba(26, 32, 38, 0.42)';
            a.fillRect(x + 3, 0, 4, h);
            b.fillStyle = 'rgb(232,232,232)';
            b.fillRect(x, 0, 4, h);
            b.fillStyle = 'rgb(52,52,52)';
            b.fillRect(x + 4, 0, 4, h);
          }

          // Subtle industrial grime near seams
          for (let i = 0; i < 20; i++) {
            a.fillStyle = 'rgba(42, 46, 52, 0.18)';
            this._fillEllipse(a, rng() * w, rng() * h, 16 + rng() * 32, 5 + rng() * 12, 0);
          }

          this._addGrain(a, w, h, 14, rng);
          this._addGrain(b, w, h, 16, rng, true);
          this._addGrain(r, w, h, 16, rng, true);
        });
        break;

      case 'temple_stone':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          // Deep mossy-earth mortar crevices
          a.fillStyle = '#3f4738';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 34);
          this._fillGray(r, w, h, 246);

          // 6 monumental hand-chiseled ashlar limestone courses summing cleanly to 512px
          const rowHeights = [88, 82, 86, 86, 84, 86];
          const rowBlockWidths = [
            [148, 124, 132, 108],
            [116, 152, 112, 132],
            [136, 118, 146, 112],
            [122, 142, 128, 120],
            [154, 114, 126, 118],
            [128, 136, 118, 130],
          ];
          const rowOffsets = [0, 56, 24, 84, 40, 68];

          let curY = 0;
          for (let row = 0; row < rowHeights.length; row++) {
            const rh = rowHeights[row];
            const widths = rowBlockWidths[row];
            const off = rowOffsets[row];
            let curX = -off;
            for (let pass = 0; pass < 2; pass++) {
              for (let col = 0; col < widths.length; col++) {
                const bwFull = widths[col];
                const bx = curX;
                curX += bwFull;
                if (bx + bwFull <= 0 || bx >= w) {
                  continue;
                }

                const bw = bwFull - 8;
                const bh = rh - 8;
                const base = 138 + Math.floor(rng() * 26);
                const warm = Math.floor((rng() - 0.42) * 14);
                const greenShift = Math.floor(rng() * 8);

                // Recessed mortar shadow behind chiseled block
                a.fillStyle = 'rgba(26, 32, 22, 0.52)';
                a.fillRect(bx + 5, curY + 6, bw, bh);

                // Dressed weathered limestone face
                a.fillStyle = `rgb(${base + warm}, ${base + greenShift - 2}, ${base - 18})`;
                a.fillRect(bx + 4, curY + 4, bw, bh);

                // Chiseled sunlit top-left bevel & bottom-right shadow
                a.fillStyle = 'rgba(232, 226, 198, 0.22)';
                a.fillRect(bx + 4, curY + 4, bw, 5);
                a.fillRect(bx + 4, curY + 4, 5, bh);
                a.fillStyle = 'rgba(42, 46, 34, 0.34)';
                a.fillRect(bx + 4, curY + bh - 1, bw, 5);
                a.fillRect(bx + bw - 1, curY + 4, 5, bh);

                // Diagonal hand-chisel tool marks & limestone strata
                for (let s = 0; s < 4; s++) {
                  const sy = curY + 12 + rng() * (bh - 20);
                  a.fillStyle =
                    s % 2 === 0 ? 'rgba(72, 74, 58, 0.16)' : 'rgba(218, 212, 184, 0.13)';
                  a.fillRect(bx + 8, sy, bw - 14, 2 + rng() * 3);
                }

                // Multi-step chiseled bump block profile
                const bv = 182 + Math.floor((rng() - 0.5) * 32);
                b.fillStyle = `rgb(${bv - 48},${bv - 48},${bv - 48})`;
                b.fillRect(bx + 4, curY + 4, bw, bh);
                b.fillStyle = `rgb(${bv - 18},${bv - 18},${bv - 18})`;
                b.fillRect(bx + 7, curY + 7, bw - 6, bh - 6);
                b.fillStyle = `rgb(${bv},${bv},${bv})`;
                b.fillRect(bx + 10, curY + 10, bw - 12, bh - 12);

                // Weathered damp limestone roughness variation
                const rv = 192 + Math.floor((rng() - 0.5) * 30);
                r.fillStyle = `rgb(${rv},${rv},${rv})`;
                r.fillRect(bx + 5, curY + 5, bw - 2, bh - 2);

                // Eroded stone pits & chipped corners
                if (rng() < 0.58) {
                  const px = bx + 16 + rng() * Math.max(10, bw - 32);
                  const py = curY + 14 + rng() * Math.max(10, bh - 28);
                  const erx = 5 + rng() * 11;
                  const ery = 2.5 + rng() * 5;
                  const erot = (rng() - 0.5) * 0.7;
                  a.fillStyle = 'rgba(42, 46, 34, 0.36)';
                  this._fillEllipse(a, px, py, erx, ery, erot);
                  b.fillStyle = 'rgb(64,64,64)';
                  this._fillEllipse(b, px, py, erx, ery, erot);
                }
              }
            }

            // Damp emerald/olive moss cushions tucked along mortar ledges
            for (let m = 0; m < 11; m++) {
              const mx = rng() * w;
              const my = curY + (rng() - 0.35) * 14;
              const mrx = 10 + rng() * 24;
              const mry = 4 + rng() * 9;
              a.fillStyle = m % 3 === 0 ? 'rgba(96, 128, 58, 0.44)' : 'rgba(54, 84, 42, 0.52)';
              this._fillEllipse(a, mx, my, mrx, mry, (rng() - 0.5) * 0.3);
              b.fillStyle = 'rgba(176,176,176,0.34)';
              this._fillEllipse(b, mx, my, mrx * 0.8, mry * 0.8, 0);
              r.fillStyle = 'rgba(244,244,244,0.65)';
              this._fillEllipse(r, mx, my, mrx, mry, 0);
            }

            curY += rh;
          }

          // Vertical damp lichen & rainwater streaks dripping down stone faces
          for (let i = 0; i < 22; i++) {
            const lx = rng() * w;
            const ly = rng() * (h * 0.7);
            const len = 55 + rng() * 140;
            const lw = 5 + rng() * 14;
            const lGrad = a.createLinearGradient(0, ly, 0, ly + len);
            lGrad.addColorStop(
              0,
              i % 3 === 0 ? 'rgba(66, 98, 48, 0.32)' : 'rgba(42, 48, 36, 0.26)'
            );
            lGrad.addColorStop(1, 'rgba(42, 48, 36, 0)');
            a.fillStyle = lGrad;
            a.fillRect(lx, ly, lw, len);
          }

          // Base jungle dampness gradient
          const botGrad = a.createLinearGradient(0, h * 0.65, 0, h);
          botGrad.addColorStop(0, 'rgba(42, 62, 34, 0)');
          botGrad.addColorStop(1, 'rgba(38, 56, 30, 0.42)');
          a.fillStyle = botGrad;
          a.fillRect(0, 0, w, h);

          this._addGrain(a, w, h, 24, rng);
          this._addGrain(b, w, h, 32, rng, true);
          this._addGrain(r, w, h, 18, rng, true);
        });
        break;

      case 'temple_ground':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          // Damp mossy jungle earth under weathered temple flagstones
          a.fillStyle = '#3d4e34';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 44);
          this._fillGray(r, w, h, 246);

          const rows = 4;
          const cols = 4;
          const cw = w / cols;
          const ch = h / rows;

          for (let row = 0; row < rows; row++) {
            const shift = (row % 2) * (cw * 0.5);
            for (let col = -1; col <= cols; col++) {
              const x = col * cw + shift;
              const y = row * ch;
              const tone = Math.floor((rng() - 0.5) * 22);
              const warm = Math.floor((rng() - 0.4) * 10);

              // Worn sunlit limestone flagstone (bright enough for crisp player contrast!)
              a.fillStyle = `rgb(${164 + tone + warm}, ${158 + tone}, ${134 + tone})`;
              a.fillRect(x + 5, y + 5, cw - 10, ch - 10);

              // Chiseled edge bevels
              a.fillStyle = 'rgba(238, 232, 206, 0.2)';
              a.fillRect(x + 5, y + 5, cw - 10, 4);
              a.fillRect(x + 5, y + 5, 4, ch - 10);
              a.fillStyle = 'rgba(48, 52, 38, 0.28)';
              a.fillRect(x + 5, y + ch - 9, cw - 10, 4);
              a.fillRect(x + cw - 9, y + 5, 4, ch - 10);

              // Subtle worn flagstone hairline cracks
              if (rng() < 0.45) {
                a.strokeStyle = 'rgba(54, 58, 42, 0.34)';
                a.lineWidth = 2;
                a.beginPath();
                a.moveTo(x + 14 + rng() * 30, y + 12);
                a.lineTo(x + cw * 0.5 + (rng() - 0.5) * 24, y + ch * 0.52);
                a.lineTo(x + cw - 18 - rng() * 24, y + ch - 14);
                a.stroke();
              }

              // Raised flagstone on bump map
              const bv = 172 + Math.floor((rng() - 0.5) * 24);
              b.fillStyle = `rgb(${bv},${bv},${bv})`;
              b.fillRect(x + 6, y + 6, cw - 12, ch - 12);

              // Foot-polished stone centers catch subtle sunlight sheen on roughness map
              const rv = 174 + Math.floor((rng() - 0.5) * 24);
              r.fillStyle = `rgb(${rv},${rv},${rv})`;
              r.fillRect(x + 12, y + 12, cw - 24, ch - 24);
            }
          }

          // Lush moss tufts overflowing along flagstone mortar joints
          for (let row = 0; row < rows; row++) {
            const y = row * ch;
            const shift = (row % 2) * (cw * 0.5);
            for (let i = 0; i < 18; i++) {
              const mx = rng() * w;
              const my = y + (rng() - 0.5) * 14;
              const mrx = 8 + rng() * 20;
              const mry = 4 + rng() * 8;
              a.fillStyle = i % 3 === 0 ? 'rgba(98, 134, 56, 0.56)' : 'rgba(56, 92, 42, 0.62)';
              this._fillEllipse(a, mx, my, mrx, mry, (rng() - 0.5) * 0.35);
              b.fillStyle = 'rgba(155,155,155,0.4)';
              this._fillEllipse(b, mx, my, mrx * 0.75, mry * 0.75, 0);
              r.fillStyle = 'rgba(246,246,246,0.75)';
              this._fillEllipse(r, mx, my, mrx, mry, 0);
            }
            for (let col = 0; col < cols; col++) {
              const vx = (col * cw + shift) % w;
              for (let j = 0; j < 4; j++) {
                const my = y + 14 + rng() * (ch - 28);
                a.fillStyle = 'rgba(62, 98, 46, 0.52)';
                this._fillEllipse(
                  a,
                  vx + (rng() - 0.5) * 8,
                  my,
                  4 + rng() * 6,
                  8 + rng() * 14,
                  0.1
                );
              }
            }
          }

          // Fallen jungle leaf specks & temple stone gravel
          for (let i = 0; i < 110; i++) {
            const lx = rng() * w;
            const ly = rng() * h;
            const lrx = 3.5 + rng() * 6.5;
            const lry = 1.6 + rng() * 3.0;
            const lrot = rng() * Math.PI;
            const leafType = i % 4;
            a.fillStyle =
              leafType === 0
                ? 'rgba(138, 92, 44, 0.52)'
                : leafType === 1
                  ? 'rgba(72, 114, 48, 0.54)'
                  : leafType === 2
                    ? 'rgba(168, 132, 58, 0.44)'
                    : 'rgba(84, 78, 62, 0.36)';
            this._fillEllipse(a, lx, ly, lrx, lry, lrot);
            b.fillStyle = 'rgb(208,208,208)';
            this._fillEllipse(b, lx, ly, lrx * 0.7, lry * 0.7, lrot);
          }

          this._addGrain(a, w, h, 20, rng);
          this._addGrain(b, w, h, 26, rng, true);
          this._addGrain(r, w, h, 16, rng, true);
        });
        break;

      case 'temple_carved':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          // Carved Mesoamerican limestone relief base
          a.fillStyle = '#9a9076';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 116);
          this._fillGray(r, w, h, 210);

          const drawReliefRect = (x, y, rw, rh, raised = true) => {
            if (raised) {
              a.fillStyle = 'rgba(42, 38, 28, 0.42)';
              a.fillRect(x + 3, y + 3, rw, rh);
              a.fillStyle = '#bab090';
              a.fillRect(x, y, rw, rh);
              a.fillStyle = 'rgba(246, 238, 208, 0.28)';
              a.fillRect(x, y, rw, 3);
              a.fillRect(x, y, 3, rh);
              b.fillStyle = 'rgb(236,236,236)';
              b.fillRect(x, y, rw, rh);
              r.fillStyle = 'rgb(174,174,174)';
              r.fillRect(x, y, rw, rh);
            } else {
              a.fillStyle = '#4e4939';
              a.fillRect(x, y, rw, rh);
              b.fillStyle = 'rgb(38,38,38)';
              b.fillRect(x, y, rw, rh);
              r.fillStyle = 'rgb(242,242,242)';
              r.fillRect(x, y, rw, rh);
            }
          };

          // Horizontal molding divider bands
          for (const [my, mh] of [
            [0, 36],
            [174, 22],
            [328, 22],
            [468, 44],
          ]) {
            drawReliefRect(0, my, w, mh, true);
            a.fillStyle = 'rgba(42, 38, 28, 0.45)';
            a.fillRect(0, my + mh, w, 6);
            b.fillStyle = 'rgb(44,44,44)';
            b.fillRect(0, my + mh, w, 6);
          }

          // Top dentil teeth
          for (let x = 8; x < w; x += 32) {
            drawReliefRect(x, 8, 16, 20, false);
          }

          // Register 1 (y: 44..170): Stepped Mesoamerican geometric meander fret frieze
          drawReliefRect(0, 44, w, 126, false);
          // Warm ochre & jade patina pooled inside carved relief channels
          a.fillStyle = 'rgba(176, 108, 48, 0.28)';
          a.fillRect(0, 44, w, 126);
          for (let cx = 0; cx < w; cx += 128) {
            // Stepped pyramid crest + spiral fret hook
            drawReliefRect(cx + 8, 56, 112, 16, true);
            drawReliefRect(cx + 8, 56, 16, 102, true);
            drawReliefRect(cx + 8, 142, 92, 16, true);
            drawReliefRect(cx + 84, 88, 16, 70, true);
            drawReliefRect(cx + 42, 88, 58, 16, true);
            drawReliefRect(cx + 42, 88, 16, 38, true);
            drawReliefRect(cx + 42, 112, 28, 14, true);
            // Jade patina dot inside fret heart
            a.fillStyle = 'rgba(66, 134, 98, 0.42)';
            a.fillRect(cx + 28, 76, 12, 62);
            a.fillRect(cx + 104, 76, 16, 82);
          }

          // Register 2 (y: 200..324): Sun-disc & stepped-diamond ceremonial medallions
          drawReliefRect(0, 200, w, 124, false);
          a.fillStyle = 'rgba(62, 122, 92, 0.24)';
          a.fillRect(0, 200, w, 124);
          for (let cx = 0; cx < w; cx += 128) {
            const mx = cx + 64;
            const my = 262;
            // Stepped diamond border
            drawReliefRect(mx - 48, my - 14, 96, 28, true);
            drawReliefRect(mx - 34, my - 30, 68, 60, true);
            drawReliefRect(mx - 18, my - 46, 36, 92, true);
            // Inner recessed medallion cavity
            drawReliefRect(mx - 22, my - 22, 44, 44, false);
            // Warm ochre pigment ring & raised carved sun core
            a.fillStyle = 'rgba(188, 118, 52, 0.46)';
            a.beginPath();
            a.arc(mx, my, 20, 0, Math.PI * 2);
            a.fill();
            a.fillStyle = '#c8bc96';
            a.beginPath();
            a.arc(mx, my, 12, 0, Math.PI * 2);
            a.fill();
            b.fillStyle = 'rgb(245,245,245)';
            b.beginPath();
            b.arc(mx, my, 12, 0, Math.PI * 2);
            b.fill();
          }

          // Register 3 (y: 354..464): Geometric zig-zag chevron & stepped plinth frieze
          drawReliefRect(0, 354, w, 110, false);
          a.fillStyle = 'rgba(168, 102, 48, 0.24)';
          a.fillRect(0, 354, w, 110);
          for (let cx = 0; cx < w; cx += 64) {
            drawReliefRect(cx + 4, 364, 56, 16, true);
            drawReliefRect(cx + 14, 384, 36, 22, true);
            drawReliefRect(cx + 22, 410, 20, 22, true);
            drawReliefRect(cx + 6, 438, 52, 16, true);
          }

          // Subtle damp moss wisps & stone weathering across carving
          for (let i = 0; i < 34; i++) {
            const mx = rng() * w;
            const my = rng() * h;
            a.fillStyle = i % 2 === 0 ? 'rgba(64, 98, 52, 0.24)' : 'rgba(176, 118, 56, 0.14)';
            this._fillEllipse(a, mx, my, 10 + rng() * 24, 5 + rng() * 14, rng());
          }

          this._addGrain(a, w, h, 20, rng);
          this._addGrain(b, w, h, 26, rng, true);
          this._addGrain(r, w, h, 16, rng, true);
        });
        break;

      case 'temple_pillar':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          a.fillStyle = '#9b9680';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 140);
          this._fillGray(r, w, h, 198);

          // 8 vertical fluted concave limestone channels (64px each -> seamless wrap!)
          const fluteW = 64;
          for (let x = 0; x < w; x += fluteW) {
            const fGrad = a.createLinearGradient(x, 0, x + fluteW, 0);
            fGrad.addColorStop(0.0, '#c4beaa');
            fGrad.addColorStop(0.14, '#7d7a66');
            fGrad.addColorStop(0.5, '#646250');
            fGrad.addColorStop(0.84, '#928d77');
            fGrad.addColorStop(1.0, '#c4beaa');
            a.fillStyle = fGrad;
            a.fillRect(x, 0, fluteW, h);

            // Crisp flute arris crest highlight
            a.fillStyle = 'rgba(242, 236, 212, 0.26)';
            a.fillRect(x, 0, 5, h);
            a.fillStyle = 'rgba(38, 42, 32, 0.34)';
            a.fillRect(x + 6, 0, 4, h);

            // Smooth concave channel profile on bump map
            const bGrad = b.createLinearGradient(x, 0, x + fluteW, 0);
            bGrad.addColorStop(0.0, 'rgb(238,238,238)');
            bGrad.addColorStop(0.16, 'rgb(142,142,142)');
            bGrad.addColorStop(0.5, 'rgb(46,46,46)');
            bGrad.addColorStop(0.84, 'rgb(142,142,142)');
            bGrad.addColorStop(1.0, 'rgb(238,238,238)');
            b.fillStyle = bGrad;
            b.fillRect(x, 0, fluteW, h);

            // Recessed troughs slightly rougher than sunlit arris ridges
            r.fillStyle = 'rgb(220,220,220)';
            r.fillRect(x + 12, 0, fluteW - 24, h);
            r.fillStyle = 'rgb(174,174,174)';
            r.fillRect(x, 0, 10, h);
          }

          // Stacked stone drum joints & subtle carved collar rings
          for (const jy of [0, 170, 342]) {
            a.fillStyle = 'rgba(34, 38, 28, 0.65)';
            a.fillRect(0, jy, w, 6);
            a.fillStyle = 'rgba(226, 220, 194, 0.22)';
            a.fillRect(0, jy + 6, w, 4);
            b.fillStyle = 'rgb(30,30,30)';
            b.fillRect(0, jy, w, 7);
            r.fillStyle = 'rgb(244,244,244)';
            r.fillRect(0, jy, w, 8);
          }

          // Vertical moss & damp lichen streaks running down recessed flutes
          for (let i = 0; i < 26; i++) {
            const fluteIdx = Math.floor(rng() * 8);
            const mx = fluteIdx * fluteW + 14 + rng() * (fluteW - 28);
            const my = rng() * (h - 60);
            const mh = 45 + rng() * 140;
            const mGrad = a.createLinearGradient(0, my, 0, my + mh);
            mGrad.addColorStop(
              0,
              i % 3 === 0 ? 'rgba(92, 126, 54, 0.42)' : 'rgba(52, 82, 40, 0.48)'
            );
            mGrad.addColorStop(1, 'rgba(52, 82, 40, 0)');
            a.fillStyle = mGrad;
            a.fillRect(mx - 6, my, 12 + rng() * 14, mh);
            r.fillStyle = 'rgba(242,242,242,0.5)';
            r.fillRect(mx - 6, my, 14, mh * 0.7);
          }

          this._addGrain(a, w, h, 20, rng);
          this._addGrain(b, w, h, 24, rng, true);
          this._addGrain(r, w, h, 16, rng, true);
        });
        break;

      case 'vine_canopy':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          // Sun-dappled woven temple reed & palm matting base (back-scatters warmly!)
          a.fillStyle = '#5c6b36';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 126);
          this._fillGray(r, w, h, 224);

          // Woven reed warp & weft lattice
          const cell = 16;
          for (let y = 0; y < h; y += cell) {
            for (let x = 0; x < w; x += cell) {
              const odd = ((x / cell + y / cell) & 1) === 0;
              a.fillStyle = odd ? 'rgba(132, 142, 74, 0.38)' : 'rgba(72, 84, 42, 0.44)';
              a.fillRect(x + 1, y + 1, cell - 2, cell - 2);
              b.fillStyle = odd ? 'rgb(168,168,168)' : 'rgb(104,104,104)';
              b.fillRect(x + 1, y + 1, cell - 2, cell - 2);
            }
          }

          // Warm dappled sunlight pools filtering through jungle leaves
          for (let i = 0; i < 32; i++) {
            const sx = rng() * w;
            const sy = rng() * h;
            a.fillStyle = 'rgba(182, 198, 88, 0.24)';
            this._fillEllipse(a, sx, sy, 18 + rng() * 44, 14 + rng() * 34, rng() * Math.PI);
          }

          // Woody tangled jungle vine stems crisscrossing canopy
          for (let v = 0; v < 14; v++) {
            const x0 = rng() * w;
            const y0 = rng() * h;
            const ang = (rng() - 0.5) * Math.PI;
            const len = 180 + rng() * 260;
            const x1 = x0 + Math.cos(ang) * len;
            const y1 = y0 + Math.sin(ang) * len;
            a.strokeStyle = v % 2 === 0 ? '#4a3d26' : '#3a4a24';
            a.lineWidth = 4 + rng() * 5;
            a.beginPath();
            a.moveTo(x0, y0);
            a.lineTo((x0 + x1) * 0.5 + (rng() - 0.5) * 40, (y0 + y1) * 0.5 + (rng() - 0.5) * 40);
            a.lineTo(x1, y1);
            a.stroke();

            b.strokeStyle = 'rgb(218,218,218)';
            b.lineWidth = 5;
            b.beginPath();
            b.moveTo(x0, y0);
            b.lineTo(x1, y1);
            b.stroke();
          }

          // Layered lush tropical jungle leaves (dark emerald -> jade -> sunlit lime)
          const leafColors = [
            'rgba(40, 82, 40, 0.78)',
            'rgba(58, 108, 48, 0.76)',
            'rgba(86, 138, 56, 0.72)',
            'rgba(136, 172, 70, 0.62)',
          ];
          for (let i = 0; i < 165; i++) {
            const lx = rng() * w;
            const ly = rng() * h;
            const lrx = 12 + rng() * 22;
            const lry = 5 + rng() * 10;
            const rot = rng() * Math.PI * 2;
            const ci = Math.min(3, Math.floor(rng() * 4));
            a.fillStyle = leafColors[ci];
            this._fillEllipse(a, lx, ly, lrx, lry, rot);
            b.fillStyle = ci >= 2 ? 'rgb(224,224,224)' : 'rgb(176,176,176)';
            this._fillEllipse(b, lx, ly, lrx * 0.85, lry * 0.85, rot);
            // Waxy tropical leaves have slightly smoother specular sheen than dry matting
            r.fillStyle = ci >= 2 ? 'rgb(156,156,156)' : 'rgb(184,184,184)';
            this._fillEllipse(r, lx, ly, lrx * 0.8, lry * 0.8, rot);
          }

          this._addGrain(a, w, h, 16, rng);
          this._addGrain(b, w, h, 20, rng, true);
        });
        break;

      case 'kasbah_plaster':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          // Warm sun-baked rose-ochre / terracotta Moroccan tadelakt stucco
          a.fillStyle = '#da9e7c';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 150);
          this._fillGray(r, w, h, 214);

          // Hand-troweled rose-terracotta & pale limewash plaster clouding
          for (let i = 0; i < 95; i++) {
            const sx = rng() * w;
            const sy = rng() * h;
            const rad = 18 + rng() * 54;
            a.fillStyle =
              i % 3 === 0
                ? 'rgba(246, 224, 198, 0.11)'
                : i % 3 === 1
                  ? 'rgba(178, 102, 72, 0.095)'
                  : 'rgba(230, 174, 134, 0.10)';
            a.beginPath();
            a.arc(sx, sy, rad, 0, Math.PI * 2);
            a.fill();
            b.fillStyle = i % 2 === 0 ? 'rgba(168,168,168,0.14)' : 'rgba(132,132,132,0.14)';
            b.beginPath();
            b.arc(sx, sy, rad * 0.72, 0, Math.PI * 2);
            b.fill();
          }

          // Top Moroccan carved cream-ochre cornice band & blind-arcade dentils
          a.fillStyle = '#e8cba8';
          a.fillRect(0, 0, w, 30);
          a.fillStyle = '#b96948';
          a.fillRect(0, 24, w, 7);
          a.fillStyle = 'rgba(72, 38, 24, 0.34)';
          a.fillRect(0, 31, w, 10);
          b.fillStyle = 'rgb(226,226,226)';
          b.fillRect(0, 0, w, 30);
          b.fillStyle = 'rgb(84,84,84)';
          b.fillRect(0, 30, w, 6);
          for (let x = 16; x < w; x += 32) {
            a.fillStyle = 'rgba(148, 84, 56, 0.44)';
            a.beginPath();
            a.arc(x, 15, 7, Math.PI, 0);
            a.fill();
            b.fillStyle = 'rgb(112,112,112)';
            b.beginPath();
            b.arc(x, 15, 7, Math.PI, 0);
            b.fill();
          }

          // Subtle weathered limewash wear patches across mid stucco
          for (let i = 0; i < 24; i++) {
            const wx = rng() * w;
            const wy = 52 + rng() * (h - 178);
            const len = 24 + rng() * 64;
            a.fillStyle = i % 2 === 0 ? 'rgba(248, 234, 212, 0.16)' : 'rgba(176, 104, 72, 0.12)';
            this._fillEllipse(a, wx, wy, len, 8 + rng() * 16, (rng() - 0.5) * 0.35);
          }

          // Lower Moroccan terracotta & subtle teal-indigo geometric zellige dado wainscoting
          const dadoTop = h - 106;
          a.fillStyle = '#bd7554';
          a.fillRect(0, dadoTop, w, 106);
          // Carved sandstone chair rail
          a.fillStyle = '#edd2b0';
          a.fillRect(0, dadoTop - 10, w, 12);
          a.fillStyle = '#924f36';
          a.fillRect(0, dadoTop + 2, w, 5);
          b.fillStyle = 'rgb(232,232,232)';
          b.fillRect(0, dadoTop - 10, w, 14);
          r.fillStyle = 'rgb(164,164,164)';
          r.fillRect(0, dadoTop - 10, w, 16);

          // Glazed geometric diamond tile frieze along upper dado strip
          a.fillStyle = '#ead6ba';
          a.fillRect(0, dadoTop + 10, w, 34);
          for (let x = 0; x < w; x += 32) {
            a.fillStyle = (x / 32) % 2 === 0 ? '#246870' : '#b24b32';
            a.beginPath();
            a.moveTo(x + 16, dadoTop + 13);
            a.lineTo(x + 28, dadoTop + 27);
            a.lineTo(x + 16, dadoTop + 41);
            a.lineTo(x + 4, dadoTop + 27);
            a.closePath();
            a.fill();
            b.fillStyle = 'rgb(198,198,198)';
            b.fillRect(x + 2, dadoTop + 12, 28, 30);
          }
          // Ceramic glaze shines smoothly under palace sunlight!
          r.fillStyle = 'rgb(126,126,126)';
          r.fillRect(0, dadoTop + 10, w, 34);

          // Warm base courtyard dust fade
          const dust = a.createLinearGradient(0, h - 62, 0, h);
          dust.addColorStop(0, 'rgba(98, 58, 36, 0)');
          dust.addColorStop(1, 'rgba(84, 48, 28, 0.34)');
          a.fillStyle = dust;
          a.fillRect(0, h - 62, w, 62);

          this._addGrain(a, w, h, 16, rng);
          this._addGrain(b, w, h, 20, rng, true);
          this._addGrain(r, w, h, 14, rng, true);
        });
        break;

      case 'kasbah_ground':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          // Warm Moroccan sandstone mortar bed
          a.fillStyle = '#9e7c5a';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 50);
          this._fillGray(r, w, h, 244);

          // 4x4 patterned Moroccan courtyard flagstones with geometric inlays
          const rows = 4;
          const cols = 4;
          const cw = w / cols;
          const ch = h / rows;

          for (let row = 0; row < rows; row++) {
            for (let col = 0; col < cols; col++) {
              const x = col * cw;
              const y = row * ch;
              const tone = Math.floor((rng() - 0.5) * 18);

              // Warm honey-buff Moroccan courtyard sandstone slab
              a.fillStyle = `rgb(${214 + tone}, ${182 + tone}, ${140 + tone})`;
              a.fillRect(x + 4, y + 4, cw - 8, ch - 8);

              // Subtle sunlit top-left bevel & bottom-right shadow
              a.fillStyle = 'rgba(255, 242, 220, 0.22)';
              a.fillRect(x + 4, y + 4, cw - 8, 4);
              a.fillRect(x + 4, y + 4, 4, ch - 8);
              a.fillStyle = 'rgba(104, 68, 42, 0.22)';
              a.fillRect(x + 4, y + ch - 8, cw - 8, 4);
              a.fillRect(x + cw - 8, y + 4, 4, ch - 8);

              // Subtle cream-limestone inlaid geometric inner border frame
              a.strokeStyle = 'rgba(244, 228, 198, 0.45)';
              a.lineWidth = 3;
              a.strokeRect(x + 16, y + 16, cw - 32, ch - 32);
              a.strokeStyle = 'rgba(156, 94, 62, 0.28)';
              a.lineWidth = 1.5;
              a.strokeRect(x + 21, y + 21, cw - 42, ch - 42);

              // Raised stone slab on bump map
              const bv = 174 + Math.floor((rng() - 0.5) * 18);
              b.fillStyle = `rgb(${bv},${bv},${bv})`;
              b.fillRect(x + 5, y + 5, cw - 10, ch - 10);

              // Foot-worn smooth courtyard stone on roughness map
              const rv = 178 + Math.floor((rng() - 0.5) * 20);
              r.fillStyle = `rgb(${rv},${rv},${rv})`;
              r.fillRect(x + 8, y + 8, cw - 16, ch - 16);
            }
          }

          // Terracotta & subtle turquoise Moroccan diamond cabochon inlays at paver intersections
          for (let row = 0; row <= rows; row++) {
            for (let col = 0; col <= cols; col++) {
              const ix = col * cw;
              const iy = row * ch;
              const drawDiamond = (ctx, rad, color) => {
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.moveTo(ix, iy - rad);
                ctx.lineTo(ix + rad, iy);
                ctx.lineTo(ix, iy + rad);
                ctx.lineTo(ix - rad, iy);
                ctx.closePath();
                ctx.fill();
              };
              drawDiamond(a, 15, '#7e4a32');
              drawDiamond(a, 12, '#be6244');
              drawDiamond(a, 5.5, (row + col) % 2 === 0 ? '#2b6f75' : '#e8c99a');
              drawDiamond(b, 12, 'rgb(194,194,194)');
              drawDiamond(r, 12, 'rgb(134,134,134)');
            }
          }

          // Fine sunlit warm courtyard sand drifts
          for (let i = 0; i < 36; i++) {
            const sx = rng() * w;
            const sy = rng() * h;
            a.fillStyle = i % 2 === 0 ? 'rgba(244, 218, 182, 0.18)' : 'rgba(166, 118, 82, 0.13)';
            this._fillEllipse(a, sx, sy, 26 + rng() * 68, 5 + rng() * 12, -0.2);
          }

          this._addGrain(a, w, h, 18, rng);
          this._addGrain(b, w, h, 22, rng, true);
          this._addGrain(r, w, h, 14, rng, true);
        });
        break;

      case 'kasbah_wall':
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          // Warm mortar bed
          a.fillStyle = '#8b6248';
          a.fillRect(0, 0, w, h);
          this._fillGray(b, w, h, 44);
          this._fillGray(r, w, h, 242);

          const rows = 8;
          const rowH = h / rows;
          const blockW = 128;

          for (let row = 0; row < rows; row++) {
            const by = row * rowH;
            const isDecorativeBand = row === 2 || row === 6;

            if (isDecorativeBand) {
              // Decorative carved terracotta & cream-sandstone geometric Moroccan band
              a.fillStyle = '#c46c4a';
              a.fillRect(0, by + 2, w, rowH - 4);
              a.fillStyle = '#ecd2b0';
              a.fillRect(0, by + 2, w, 8);
              a.fillRect(0, by + rowH - 10, w, 8);
              b.fillStyle = 'rgb(212,212,212)';
              b.fillRect(0, by + 2, w, rowH - 4);
              r.fillStyle = 'rgb(162,162,162)';
              r.fillRect(0, by + 2, w, rowH - 4);

              // Recessed stepped brickwork diamonds & subtle teal tile insets
              for (let cx = 0; cx < w; cx += 64) {
                a.fillStyle = '#8e4028';
                a.fillRect(cx + 4, by + 13, 56, rowH - 26);
                a.fillStyle = '#dfad82';
                a.beginPath();
                a.moveTo(cx + 32, by + 15);
                a.lineTo(cx + 54, by + rowH / 2);
                a.lineTo(cx + 32, by + rowH - 15);
                a.lineTo(cx + 10, by + rowH / 2);
                a.closePath();
                a.fill();

                a.fillStyle = '#296c72';
                a.beginPath();
                a.moveTo(cx + 32, by + 22);
                a.lineTo(cx + 42, by + rowH / 2);
                a.lineTo(cx + 32, by + rowH - 22);
                a.lineTo(cx + 22, by + rowH / 2);
                a.closePath();
                a.fill();

                b.fillStyle = 'rgb(118,118,118)';
                b.fillRect(cx + 4, by + 13, 56, rowH - 26);
                b.fillStyle = 'rgb(236,236,236)';
                b.beginPath();
                b.moveTo(cx + 32, by + 15);
                b.lineTo(cx + 54, by + rowH / 2);
                b.lineTo(cx + 32, by + rowH - 15);
                b.lineTo(cx + 10, by + rowH / 2);
                b.closePath();
                b.fill();
              }
              continue;
            }

            // Warm dressed Moroccan rose-sandstone masonry courses
            const offset = (row % 2) * (blockW / 2);
            for (let col = -1; col <= 4; col++) {
              const bx = col * blockW + offset;
              const bw = blockW - 7;
              const bh = rowH - 7;
              const shade = 204 + Math.floor(rng() * 24);
              const rose = Math.floor((rng() - 0.3) * 14);

              a.fillStyle = 'rgba(66, 40, 26, 0.42)';
              a.fillRect(bx + 4, by + 5, bw, bh);

              a.fillStyle = `rgb(${shade + rose}, ${shade - 32}, ${shade - 68})`;
              a.fillRect(bx + 3, by + 3, bw, bh);

              // Sunlit chisel bevels
              a.fillStyle = 'rgba(255, 240, 220, 0.24)';
              a.fillRect(bx + 3, by + 3, bw, 4);
              a.fillRect(bx + 3, by + 3, 4, bh);
              a.fillStyle = 'rgba(104, 62, 38, 0.26)';
              a.fillRect(bx + 3, by + bh - 1, bw, 4);
              a.fillRect(bx + bw - 1, by + 3, 4, bh);

              // Subtle rose-sandstone veining
              for (let s = 0; s < 3; s++) {
                const sy = by + 10 + rng() * (bh - 16);
                a.fillStyle = s % 2 === 0 ? 'rgba(154, 92, 62, 0.14)' : 'rgba(250, 226, 198, 0.14)';
                a.fillRect(bx + 6, sy, bw - 10, 2 + rng() * 2.5);
              }

              const bVal = 186 + Math.floor((rng() - 0.5) * 26);
              b.fillStyle = `rgb(${bVal - 40},${bVal - 40},${bVal - 40})`;
              b.fillRect(bx + 3, by + 3, bw, bh);
              b.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
              b.fillRect(bx + 7, by + 7, bw - 8, bh - 8);

              const rVal = 198 + Math.floor((rng() - 0.5) * 22);
              r.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
              r.fillRect(bx + 4, by + 4, bw - 2, bh - 2);
            }
          }

          // Base terracotta dust & sunlit upper wash
          const botGrad = a.createLinearGradient(0, h * 0.65, 0, h);
          botGrad.addColorStop(0, 'rgba(98, 58, 36, 0)');
          botGrad.addColorStop(1, 'rgba(84, 48, 28, 0.34)');
          a.fillStyle = botGrad;
          a.fillRect(0, 0, w, h);

          this._addGrain(a, w, h, 18, rng);
          this._addGrain(b, w, h, 26, rng, true);
          this._addGrain(r, w, h, 14, rng, true);
        });
        break;

      case 'fabric_awning_teal':
      case 'fabric_awning_saffron': {
        const isTeal = kind === 'fabric_awning_teal';
        const cMain = isTeal ? '#1d787e' : '#d98b24';
        const cCream = '#f2e6cf';
        const cAccent = isTeal ? '#d9982b' : '#ad3d2a';
        set = this._buildPBRTriple(512, 512, (a, b, r, w, h) => {
          this._fillGray(b, w, h, 148);
          this._fillGray(r, w, h, 232);

          const stripeW = 64;
          for (let x = 0; x < w; x += stripeW) {
            const isColor = (x / stripeW) % 2 === 0;
            a.fillStyle = isColor ? cMain : cCream;
            a.fillRect(x, 0, stripeW, h);

            // Signature Moroccan souk pinstripe accents flanking ivory panels
            if (!isColor) {
              a.fillStyle = cAccent;
              a.fillRect(x + 7, 0, 5, h);
              a.fillRect(x + stripeW - 12, 0, 5, h);
            }

            // Stitched seam between canopy panels
            a.fillStyle = 'rgba(40, 26, 16, 0.22)';
            a.fillRect(x, 0, 3, h);
            b.fillStyle = 'rgb(110,110,110)';
            b.fillRect(x, 0, 4, h);
          }

          // Subtle woven diamond border trim near hem edge
          a.fillStyle = cAccent;
          for (let x = 16; x < w; x += 32) {
            a.beginPath();
            a.moveTo(x, h - 38);
            a.lineTo(x + 10, h - 28);
            a.lineTo(x, h - 18);
            a.lineTo(x - 10, h - 28);
            a.closePath();
            a.fill();
          }

          // Woven canvas cross-hatch fiber texture
          a.strokeStyle = 'rgba(80, 58, 38, 0.08)';
          a.lineWidth = 1;
          b.strokeStyle = 'rgba(182,182,182,0.22)';
          b.lineWidth = 1;
          for (let i = 0; i < w; i += 6) {
            a.beginPath();
            a.moveTo(i, 0);
            a.lineTo(i, h);
            a.moveTo(0, i);
            a.lineTo(w, i);
            a.stroke();
            b.beginPath();
            b.moveTo(0, i);
            b.lineTo(w, i);
            b.stroke();
          }

          // Sun-bleached center fade & shadow edge
          const fade = a.createLinearGradient(0, 0, 0, h);
          fade.addColorStop(0, 'rgba(255, 246, 228, 0.16)');
          fade.addColorStop(0.5, 'rgba(255, 246, 228, 0)');
          fade.addColorStop(1, 'rgba(72, 46, 26, 0.18)');
          a.fillStyle = fade;
          a.fillRect(0, 0, w, h);

          this._addGrain(a, w, h, 14, rng);
          this._addGrain(b, w, h, 18, rng, true);
        });
        break;
      }

      case 'site_a_decal':
      case 'site_b_decal': {
        const letter = kind === 'site_a_decal' ? 'A' : 'B';
        set = this._buildDecalSingle(512, 512, (ctx, w, h) => {
          ctx.clearRect(0, 0, w, h);

          // Distressed crimson tactical perimeter frame with corner brackets
          ctx.fillStyle = 'rgba(210, 42, 34, 0.16)';
          ctx.fillRect(32, 32, w - 64, h - 64);

          ctx.strokeStyle = 'rgba(222, 46, 38, 0.92)';
          ctx.lineWidth = 22;
          ctx.strokeRect(32, 32, w - 64, h - 64);

          // Inner dashed stencil guide
          ctx.strokeStyle = 'rgba(245, 210, 120, 0.65)';
          ctx.lineWidth = 5;
          this._setDash(ctx, [20, 14]);
          ctx.strokeRect(60, 60, w - 120, h - 120);
          this._setDash(ctx, []);

          // Bold stenciled site letter with dark offset shadow
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = '900 286px Impact, Arial Black, sans-serif';
          ctx.fillStyle = 'rgba(24, 10, 8, 0.45)';
          ctx.fillText(letter, w / 2 + 7, h / 2 + 24);
          ctx.fillStyle = 'rgba(235, 52, 42, 0.94)';
          ctx.fillText(letter, w / 2, h / 2 + 18);

          // Top & bottom tactical legends
          ctx.font = 'bold 40px monospace';
          ctx.fillStyle = 'rgba(246, 234, 206, 0.92)';
          ctx.fillText('BOMBSITE', w / 2, 92);
          ctx.font = 'bold 26px monospace';
          ctx.fillStyle = 'rgba(235, 52, 42, 0.88)';
          ctx.fillText('PLANT ZONE', w / 2, h - 82);

          // Subtle spray-paint mist speckles
          for (let i = 0; i < 240; i++) {
            ctx.fillStyle = i % 3 === 0 ? 'rgba(235, 52, 42, 0.35)' : 'rgba(20, 12, 10, 0.18)';
            ctx.fillRect(rng() * w, rng() * h, 2 + rng() * 5, 2 + rng() * 5);
          }
        });
        break;
      }

      case 'sign_site_a_right':
      case 'sign_site_a_left':
      case 'sign_site_b_right':
      case 'sign_site_b_left': {
        const isA = kind.includes('_a_');
        const isRight = kind.endsWith('_right');
        const label = isA ? 'SITE A' : 'SITE B';
        const arrow = isRight ? '→' : '←';
        set = this._buildDecalSingle(512, 256, (ctx, w, h) => {
          ctx.clearRect(0, 0, w, h);
          ctx.save();
          ctx.rotate(isRight ? -0.025 : 0.025);

          // Crisp high-visibility tactical stencil backing plate
          ctx.fillStyle = 'rgba(22, 20, 18, 0.72)';
          ctx.fillRect(24, 34, w - 48, h - 68);
          ctx.strokeStyle = isA ? 'rgba(255, 92, 68, 0.96)' : 'rgba(255, 196, 54, 0.96)';
          ctx.lineWidth = 10;
          ctx.strokeRect(24, 34, w - 48, h - 68);
          ctx.strokeStyle = 'rgba(255, 246, 224, 0.55)';
          ctx.lineWidth = 3;
          ctx.strokeRect(36, 46, w - 72, h - 92);

          // Bold high-contrast spray-painted directional text
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = '900 88px Impact, Arial Black, sans-serif';
          const text = isRight ? `${label} ${arrow}` : `${arrow} ${label}`;
          ctx.strokeStyle = 'rgba(12, 10, 8, 0.85)';
          ctx.lineWidth = 8;
          ctx.strokeText(text, w / 2, h / 2 + 4);
          ctx.fillStyle = isA ? '#ff644c' : '#ffcb47';
          ctx.fillText(text, w / 2, h / 2 + 4);

          // Crisp highlight pass on stencil edges
          ctx.fillStyle = 'rgba(255, 248, 232, 0.22)';
          ctx.fillRect(36, 46, w - 72, 8);

          // Subtle stencil paint drips
          ctx.fillStyle = isA ? 'rgba(255, 92, 68, 0.6)' : 'rgba(255, 192, 56, 0.6)';
          for (let i = 0; i < 7; i++) {
            const dx = 68 + rng() * (w - 136);
            const len = 10 + rng() * 24;
            ctx.fillRect(dx, h - 38, 4, len);
          }

          // Spray speckles
          for (let i = 0; i < 110; i++) {
            ctx.fillStyle = 'rgba(255, 224, 180, 0.2)';
            ctx.fillRect(24 + rng() * (w - 48), 32 + rng() * (h - 64), 3, 3);
          }
          ctx.restore();
        });
        break;
      }

      case 'graffiti_3jsaim':
        set = this._buildDecalSingle(512, 256, (ctx, w, h) => {
          ctx.clearRect(0, 0, w, h);

          // Urban spray-paint halo splatter behind mural
          const bgGlow = ctx.createRadialGradient(w * 0.5, h * 0.48, 22, w * 0.5, h * 0.48, 220);
          bgGlow.addColorStop(0, 'rgba(255, 102, 0, 0.28)');
          bgGlow.addColorStop(0.55, 'rgba(0, 212, 255, 0.14)');
          bgGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
          ctx.fillStyle = bgGlow;
          ctx.fillRect(0, 0, w, h);

          ctx.save();
          ctx.rotate(-0.045);

          // Bold diagonal underline slash
          ctx.fillStyle = 'rgba(0, 224, 255, 0.88)';
          ctx.beginPath();
          ctx.moveTo(48, 168);
          ctx.lineTo(448, 152);
          ctx.lineTo(436, 168);
          ctx.lineTo(40, 182);
          ctx.closePath();
          ctx.fill();

          // Crosshair street-art emblem on left
          ctx.strokeStyle = 'rgba(255, 196, 46, 0.92)';
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.arc(62, 110, 24, 0, Math.PI * 2);
          ctx.moveTo(62, 74);
          ctx.lineTo(62, 92);
          ctx.moveTo(62, 128);
          ctx.lineTo(62, 146);
          ctx.moveTo(26, 110);
          ctx.lineTo(44, 110);
          ctx.moveTo(80, 110);
          ctx.lineTo(98, 110);
          ctx.stroke();

          // 3D layered "3jsAim // MB" street-art lettering
          ctx.font = '900 84px Impact, Arial Black, sans-serif';
          ctx.fillStyle = 'rgba(12, 14, 18, 0.92)';
          ctx.fillText('3jsAim', 112, 142);

          ctx.strokeStyle = 'rgba(15, 18, 24, 0.95)';
          ctx.lineWidth = 11;
          ctx.strokeText('3jsAim', 105, 134);

          const textGrad = ctx.createLinearGradient(0, 62, 0, 144);
          textGrad.addColorStop(0, '#ffe066');
          textGrad.addColorStop(0.5, '#ff8811');
          textGrad.addColorStop(1, '#e83a14');
          ctx.fillStyle = textGrad;
          ctx.fillText('3jsAim', 105, 134);

          // Bold "// MB" tag
          ctx.font = '900 44px Impact, Arial Black, sans-serif';
          ctx.strokeStyle = '#12151a';
          ctx.lineWidth = 7;
          ctx.strokeText('// MB', 368, 134);
          ctx.fillStyle = '#00e5ff';
          ctx.fillText('// MB', 368, 134);

          // Sub-tag
          ctx.font = 'bold 24px monospace';
          ctx.fillStyle = 'rgba(255, 240, 200, 0.94)';
          ctx.fillText('TACTICAL STRIKE EDITION', 98, 208);

          // Street-art paint drips & spray mist
          ctx.fillStyle = 'rgba(255, 118, 20, 0.78)';
          for (const [dx, dy, len] of [
            [132, 138, 28],
            [210, 138, 42],
            [288, 136, 22],
            [394, 136, 36],
          ]) {
            ctx.fillRect(dx, dy, 4, len);
          }
          for (let i = 0; i < 160; i++) {
            ctx.fillStyle = i % 3 === 0 ? 'rgba(255, 148, 36, 0.45)' : 'rgba(0, 224, 255, 0.35)';
            const sx = 30 + rng() * (w - 60);
            const sy = 40 + rng() * (h - 70);
            ctx.fillRect(sx, sy, 2 + rng() * 3.5, 2 + rng() * 3.5);
          }
          ctx.restore();
        });
        break;

      case 'spray_target':
        set = this._buildDecalSingle(512, 512, (ctx, w, h) => {
          // Crisp ballistic paper backing on tactical board
          ctx.fillStyle = '#ede8dc';
          ctx.fillRect(0, 0, w, h);

          // Fine ballistic millimeter calibration grid
          ctx.strokeStyle = 'rgba(60, 74, 92, 0.14)';
          ctx.lineWidth = 1;
          for (let i = 32; i < w; i += 24) {
            ctx.beginPath();
            ctx.moveTo(i, 54);
            ctx.lineTo(i, h - 42);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(24, i);
            ctx.lineTo(w - 24, i);
            ctx.stroke();
          }

          // Top dark steel header bar
          ctx.fillStyle = '#1b212a';
          ctx.fillRect(0, 0, w, 54);
          ctx.fillStyle = '#ff8c1a';
          ctx.fillRect(0, 50, w, 4);
          ctx.fillStyle = '#f2f5f8';
          ctx.font = 'bold 24px monospace';
          ctx.textAlign = 'center';
          ctx.fillText('3jsAim // SPRAY CONTROL WALL', w / 2, 34);

          // Concentric precision bullseye rings
          const cx = w / 2;
          const cy = h / 2 + 12;
          const rings = [
            [184, '#242a32'],
            [144, '#e5dfd1'],
            [106, '#242a32'],
            [68, '#d93829'],
            [30, '#ffca28'],
            [8, '#14171c'],
          ];
          for (const [rad, col] of rings) {
            ctx.beginPath();
            ctx.arc(cx, cy, rad, 0, Math.PI * 2);
            ctx.fillStyle = col;
            ctx.fill();
          }

          // Crosshair calibration axes
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(cx - 196, cy);
          ctx.lineTo(cx + 196, cy);
          ctx.moveTo(cx, cy - 196);
          ctx.lineTo(cx, cy + 196);
          ctx.stroke();

          // Subtle human headshot/torso silhouette overlay outline
          ctx.strokeStyle = 'rgba(0, 212, 255, 0.55)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(cx, cy - 108, 30, 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeRect(cx - 64, cy - 72, 128, 170);

          // Footer instruction bar
          ctx.fillStyle = '#1b212a';
          ctx.fillRect(0, h - 42, w, 42);
          ctx.fillStyle = '#ffca28';
          ctx.font = 'bold 19px monospace';
          ctx.fillText('PRESS [R] TO CLEAR IMPACTS  •  [B] FREE ARMORY', w / 2, h - 15);

          // Crisp steel border
          ctx.strokeStyle = '#2d3540';
          ctx.lineWidth = 10;
          ctx.strokeRect(5, 5, w - 10, h - 10);
        });
        break;

      case 'range_scoreboard':
        set = this._buildDecalSingle(1024, 256, (ctx, w, h) => {
          // Dark anodized LED display chassis
          ctx.fillStyle = '#0e131b';
          ctx.fillRect(0, 0, w, h);

          // Subtle LED scanline grid
          ctx.fillStyle = 'rgba(0, 224, 255, 0.04)';
          for (let y = 0; y < h; y += 6) {
            ctx.fillRect(0, y, w, 2);
          }

          // Glowing orange & cyan border frame
          ctx.strokeStyle = '#ff8c1a';
          ctx.lineWidth = 10;
          ctx.strokeRect(10, 10, w - 20, h - 20);
          ctx.strokeStyle = 'rgba(0, 229, 255, 0.55)';
          ctx.lineWidth = 3;
          ctx.strokeRect(22, 22, w - 44, h - 44);

          // Header banner
          ctx.textAlign = 'center';
          ctx.fillStyle = '#ff9f1a';
          ctx.font = '900 72px Impact, Arial Black, sans-serif';
          ctx.fillText('3jsAim PRO // 3D BALLISTICS RANGE', w / 2, 112);

          // Telemetry divider bar
          ctx.fillStyle = '#00e5ff';
          ctx.fillRect(72, 134, w - 144, 4);

          // Drill quick-reference legend
          ctx.fillStyle = '#e2eef8';
          ctx.font = 'bold 30px monospace';
          ctx.fillText(
            '[B] ANY WEAPON   •   [H] HEADSHOT-ONLY   •   [M] MOVING TARGETS   •   [R] RESET WALL',
            w / 2,
            194
          );
        });
        break;

      case 'range_dist_10':
      case 'range_dist_20':
      case 'range_dist_30': {
        const distLabel = kind.endsWith('10') ? '10M' : kind.endsWith('20') ? '20M' : '30M';
        set = this._buildDecalSingle(256, 128, (ctx, w, h) => {
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = 'rgba(255, 165, 40, 0.85)';
          ctx.fillRect(0, h - 18, w, 10);
          ctx.font = '900 68px Impact, Arial Black, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = 'rgba(245, 248, 252, 0.88)';
          ctx.fillText(distLabel, w / 2, h / 2 - 6);
        });
        break;
      }

      default:
        set = this._buildDecalSingle(128, 128, (ctx, w, h) => {
          ctx.fillStyle = '#999999';
          ctx.fillRect(0, 0, w, h);
        });
        set.clamp = false;
    }

    this.baseSets.set(kind, set);
    return set;
  }

  getTexture(kind, repeatX = 1, repeatY = 1) {
    const key = `albedo_${kind}_${repeatX}_${repeatY}`;
    if (this.cache.has(key)) {
      return this.cache.get(key);
    }
    const base = this._getBaseSet(kind);
    const tex = this._wrapTexture(base.albedo, {
      repeatX,
      repeatY,
      clamp: base.clamp,
      srgb: true,
    });
    this.cache.set(key, tex);
    return tex;
  }

  getBumpTexture(kind, repeatX = 1, repeatY = 1) {
    const base = this._getBaseSet(kind);
    if (!base.bump) {
      return null;
    }
    const key = `bump_${kind}_${repeatX}_${repeatY}`;
    if (this.cache.has(key)) {
      return this.cache.get(key);
    }
    const tex = this._wrapTexture(base.bump, {
      repeatX,
      repeatY,
      clamp: base.clamp,
      srgb: false,
    });
    this.cache.set(key, tex);
    return tex;
  }

  getRoughnessTexture(kind, repeatX = 1, repeatY = 1) {
    const base = this._getBaseSet(kind);
    if (!base.roughness) {
      return null;
    }
    const key = `rough_${kind}_${repeatX}_${repeatY}`;
    if (this.cache.has(key)) {
      return this.cache.get(key);
    }
    const tex = this._wrapTexture(base.roughness, {
      repeatX,
      repeatY,
      clamp: base.clamp,
      srgb: false,
    });
    this.cache.set(key, tex);
    return tex;
  }

  getMaterial(kind, repeatX = 1, repeatY = 1, extra = {}) {
    const useWorldShader = extra.worldShader !== false;
    const key = [
      kind,
      repeatX,
      repeatY,
      extra.color ?? '',
      extra.transparent ? 1 : 0,
      extra.side ?? '',
      extra.emissive ?? '',
      extra.emissiveIntensity ?? '',
      extra.depthWrite === false ? 0 : 1,
      extra.polygonOffset ? 1 : 0,
      extra.vertexColors ? 1 : 0,
      useWorldShader ? 1 : 0,
    ].join('_');
    if (this.materials.has(key)) {
      return this.materials.get(key);
    }

    const map = this.getTexture(kind, repeatX, repeatY);

    if (this.softwareWebGL) {
      const lambertExtra = { ...extra };
      delete lambertExtra.worldShader;
      delete lambertExtra.roughness;
      delete lambertExtra.metalness;
      delete lambertExtra.envMapIntensity;
      delete lambertExtra.bumpMap;
      delete lambertExtra.bumpScale;
      delete lambertExtra.roughnessMap;
      const mat = new THREE.MeshLambertMaterial({
        map,
        ...lambertExtra,
      });
      this.materials.set(key, mat);
      return mat;
    }

    const bumpMap = extra.transparent ? null : this.getBumpTexture(kind, repeatX, repeatY);
    const roughnessMap = extra.transparent
      ? null
      : this.getRoughnessTexture(kind, repeatX, repeatY);
    const defaults = SURFACE_DEFAULTS[kind];

    const params = {
      map,
      roughness: defaults
        ? defaults.roughness
        : kind.startsWith('container') || kind === 'metal_catwalk'
          ? 0.45
          : 0.85,
      metalness: defaults
        ? defaults.metalness
        : kind.startsWith('container') || kind === 'metal_catwalk'
          ? 0.55
          : 0.05,
    };

    if (bumpMap) {
      params.bumpMap = bumpMap;
      params.bumpScale = defaults ? defaults.bumpScale : 0.04;
    }
    if (roughnessMap) {
      params.roughnessMap = roughnessMap;
    }
    if (defaults && typeof defaults.envMapIntensity === 'number') {
      params.envMapIntensity = defaults.envMapIntensity;
    }

    const materialExtra = { ...extra };
    delete materialExtra.worldShader;

    const mat = new THREE.MeshStandardMaterial({
      ...params,
      ...materialExtra,
    });

    if (useWorldShader) {
      const shaderOpts = extra.transparent
        ? {
            noiseTex: this.noiseTexture,
            macroStrength: 0.0,
            roughnessBreakup: 0.0,
            baseWear: false,
            puddles: false,
            translucentCloth: false,
            worldFog: true,
          }
        : {
            noiseTex: this.noiseTexture,
            ...(defaults?.shader || {
              macroScale: 0.06,
              macroStrength: 0.14,
              roughnessBreakup: 0.12,
              baseWear: true,
            }),
            worldFog: true,
          };
      enhanceWorldMaterial(mat, shaderOpts);
    }

    this.materials.set(key, mat);
    return mat;
  }

  dispose() {
    for (const tex of this.cache.values()) {
      tex.dispose();
    }
    for (const mat of this.materials.values()) {
      mat.dispose();
    }
    this.cache.clear();
    this.materials.clear();
    this.baseSets.clear();
  }
}
