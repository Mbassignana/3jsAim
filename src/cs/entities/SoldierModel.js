/**
 * SoldierModel - True vertex-sculpted asymmetric anatomical Defender (CT) & Striker (T)
 * tactical operators with organically sculpted human cranial anatomy, form-fitting high-cut
 * ballistic headgear / folded cloth shemagh & knit watch-cap, continuous anatomical torso,
 * curved ballistic plate carrier / chest rig, sculpted limbs & combat boots, grounded radial
 * contact shadows, baked per-vertex AO, desert boot-to-knee grime, and grazing sky Fresnel rim.
 */

import * as THREE from 'three';

import { HITBOX_ZONE, TEAM } from '../constants.js';

const SHARED_TEXTURES = new Map();
const SHARED_GEOS = new Map();
const SHARED_GEO_SET = new Set();
const SHARED_MAT_SET = new Set();
let SHARED_WEAPON_MATS = null;

const ARM_UP = new THREE.Vector3(0, 1, 0);
const ARM_SCRATCH_DIR = new THREE.Vector3();

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(e0, e1, x) {
  if (Math.abs(e1 - e0) < 1e-6) {
    return x >= e1 ? 1 : 0;
  }
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function gauss(x, center, width) {
  const d = (x - center) / Math.max(1e-5, width);
  return Math.exp(-d * d);
}

function getSharedGeo(key, buildFn) {
  if (SHARED_GEOS.has(key)) {
    return SHARED_GEOS.get(key);
  }
  const geo = buildFn();
  ensureVertexColors(geo);
  SHARED_GEOS.set(key, geo);
  SHARED_GEO_SET.add(geo);
  return geo;
}

function ensureVertexColors(geo, defaultR = 1, defaultG = 1, defaultB = 1) {
  if (!geo || !geo.attributes || !geo.attributes.position) {
    return geo;
  }
  if (!geo.attributes.color) {
    const count = geo.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = defaultR;
      colors[i * 3 + 1] = defaultG;
      colors[i * 3 + 2] = defaultB;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  return geo;
}

function bakeVertexAO(geo, aoFn) {
  const pos = geo.attributes.position;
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
    const res = aoFn(x, y, z, nx, ny, nz);
    if (Array.isArray(res)) {
      colors[i * 3] = clamp01(res[0]);
      colors[i * 3 + 1] = clamp01(res[1]);
      colors[i * 3 + 2] = clamp01(res[2]);
    } else {
      const v = clamp01(res);
      colors[i * 3] = v;
      colors[i * 3 + 1] = v;
      colors[i * 3 + 2] = v;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function getOperatorTexture(key, drawFn, { srgb = true, size = 256, repeat = true } = {}) {
  if (SHARED_TEXTURES.has(key)) {
    return SHARED_TEXTURES.get(key);
  }
  if (typeof document === 'undefined') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    drawFn(ctx, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  SHARED_TEXTURES.set(key, tex);
  return tex;
}

// =========================================================================
// Procedural Tactical Fabric, Knit, Shemagh, Helmet & Contact Shadow Maps
// (Mock-Canvas Safe — Zero ctx.ellipse!)
// =========================================================================

function getUniformTextures(isCT) {
  const map = getOperatorTexture(isCT ? 'op_ct_uniform_v4' : 'op_t_uniform_v4', (ctx, w, h) => {
    ctx.fillStyle = isCT ? '#35495e' : '#857050';
    ctx.fillRect(0, 0, w, h);

    // Fine tactical ripstop grid micro-weave
    ctx.strokeStyle = isCT ? 'rgba(130, 165, 198, 0.11)' : 'rgba(232, 208, 162, 0.12)';
    ctx.lineWidth = 1;
    for (let i = 0; i < w; i += 6) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(w, i);
      ctx.stroke();
    }

    // Organic urban/desert multicam tonal patches (scale + arc, mock-safe)
    const patches = isCT
      ? ['rgba(28, 38, 52, 0.34)', 'rgba(66, 90, 116, 0.24)', 'rgba(18, 24, 34, 0.22)']
      : ['rgba(92, 74, 46, 0.34)', 'rgba(174, 150, 110, 0.26)', 'rgba(58, 50, 35, 0.24)'];
    for (let i = 0; i < 48; i++) {
      ctx.save();
      ctx.translate((i * 53) % w, (i * 79) % h);
      ctx.rotate((i % 7) * 0.45);
      ctx.scale(18 + (i % 5) * 8, 9 + (i % 4) * 5);
      ctx.fillStyle = patches[i % patches.length];
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Subtle folded garment shading & double-stitched tactical seams
    ctx.strokeStyle = isCT ? 'rgba(14, 22, 34, 0.36)' : 'rgba(48, 36, 22, 0.32)';
    ctx.lineWidth = 2;
    for (const y of [64, 192]) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
  });

  const bump = getOperatorTexture(
    'op_uniform_bump_v3',
    (ctx, w, h) => {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < w; i += 6) {
        ctx.fillStyle = 'rgba(170, 170, 170, 0.42)';
        ctx.fillRect(i, 0, 1.5, h);
        ctx.fillRect(0, i, w, 1.5);
      }
      ctx.strokeStyle = 'rgba(68, 68, 68, 0.38)';
      ctx.lineWidth = 5;
      for (let i = -h; i < w + h; i += 44) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + 58, h);
        ctx.stroke();
      }
    },
    { srgb: false }
  );

  return { map, bump };
}

function getWebbingVestTextures(isCT) {
  const map = getOperatorTexture(isCT ? 'op_ct_vest_v4' : 'op_t_vest_v4', (ctx, w, h) => {
    ctx.fillStyle = isCT ? '#242c37' : '#594a34';
    ctx.fillRect(0, 0, w, h);

    // Ballistic nylon micro-grain
    for (let y = 0; y < h; y += 3) {
      ctx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.05)';
      ctx.fillRect(0, y, w, 1.5);
    }

    // Horizontal modular webbing loops + bar-tack stitching + recessed troughs
    for (let y = 14; y < h; y += 34) {
      ctx.fillStyle = isCT ? '#354152' : '#735f42';
      ctx.fillRect(0, y, w, 16);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(0, y, w, 2.5);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.fillRect(0, y + 16, w, 5);
      ctx.strokeStyle = isCT ? '#141a22' : '#2d2316';
      ctx.lineWidth = 3;
      for (let x = 20; x < w; x += 36) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + 16);
        ctx.stroke();
      }
    }
  });

  const bump = getOperatorTexture(
    'op_vest_bump_v3',
    (ctx, w, h) => {
      ctx.fillStyle = '#585858';
      ctx.fillRect(0, 0, w, h);
      for (let y = 14; y < h; y += 34) {
        ctx.fillStyle = '#dcdcdc';
        ctx.fillRect(0, y, w, 16);
        ctx.fillStyle = '#1c1c1c';
        ctx.fillRect(0, y + 16, w, 4);
      }
    },
    { srgb: false }
  );

  return { map, bump };
}

function getShemaghTextures() {
  const map = getOperatorTexture('op_shemagh_map_v3', (ctx, w, h) => {
    ctx.fillStyle = '#b9a17a';
    ctx.fillRect(0, 0, w, h);

    // Authentic woven desert keffiyeh check & herringbone borders
    const cell = 16;
    for (let y = 0; y < h; y += cell) {
      for (let x = 0; x < w; x += cell) {
        const checker = ((x / cell + y / cell) & 1) === 0;
        ctx.fillStyle = checker ? 'rgba(66, 52, 34, 0.34)' : 'rgba(232, 214, 178, 0.14)';
        ctx.fillRect(x, y, cell - 2, cell - 2);
        ctx.strokeStyle = 'rgba(42, 32, 20, 0.38)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + cell, y + cell);
        ctx.stroke();
      }
    }

    // Subtle dark border stripe
    ctx.fillStyle = 'rgba(48, 36, 24, 0.45)';
    ctx.fillRect(0, 24, w, 8);
    ctx.fillRect(0, h - 32, w, 8);
  });

  const bump = getOperatorTexture(
    'op_shemagh_bump_v3',
    (ctx, w, h) => {
      ctx.fillStyle = '#7e7e7e';
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 4) {
        ctx.fillStyle = y % 8 === 0 ? '#9c9c9c' : '#646464';
        ctx.fillRect(0, y, w, 2);
      }
      for (let x = 0; x < w; x += 4) {
        ctx.fillStyle = 'rgba(180,180,180,0.32)';
        ctx.fillRect(x, 0, 1.5, h);
      }
    },
    { srgb: false }
  );

  return { map, bump };
}

function getWatchCapTextures() {
  const map = getOperatorTexture('op_watchcap_map_v3', (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#96292a');
    grad.addColorStop(0.65, '#832325');
    grad.addColorStop(1, '#681b1d');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Fine vertical ribbed knit columns
    for (let x = 0; x < w; x += 8) {
      ctx.fillStyle = 'rgba(255, 220, 210, 0.08)';
      ctx.fillRect(x, 0, 3, h);
      ctx.fillStyle = 'rgba(22, 6, 8, 0.24)';
      ctx.fillRect(x + 4, 0, 3, h);
    }
    // Fine horizontal knit loops
    for (let y = 0; y < h; y += 5) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.09)';
      ctx.fillRect(0, y, w, 1.5);
    }
  });

  const bump = getOperatorTexture(
    'op_watchcap_bump_v3',
    (ctx, w, h) => {
      ctx.fillStyle = '#787878';
      ctx.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 8) {
        ctx.fillStyle = '#c8c8c8';
        ctx.fillRect(x, 0, 4, h);
        ctx.fillStyle = '#3c3c3c';
        ctx.fillRect(x + 4, 0, 4, h);
      }
    },
    { srgb: false }
  );

  return { map, bump };
}

function getHelmetBumpTexture() {
  return getOperatorTexture(
    'op_helmet_pebble_bump_v3',
    (ctx, w, h) => {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 650; i++) {
        const x = (i * 97) % w;
        const y = (i * 59) % h;
        const v = i % 2 === 0 ? 156 : 102;
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(x, y, 2, 2);
      }
    },
    { srgb: false }
  );
}

function getBalaclavaTextures() {
  const map = getOperatorTexture('op_balaclava_map_v3', (ctx, w, h) => {
    ctx.fillStyle = '#252b35';
    ctx.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 5) {
      ctx.fillStyle = x % 10 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.1)';
      ctx.fillRect(x, 0, 2, h);
    }
    // Subtle flatlock tactical seam lines
    ctx.strokeStyle = 'rgba(12, 16, 22, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, 0);
    ctx.lineTo(w * 0.5, h);
    ctx.stroke();
  });

  const bump = getOperatorTexture(
    'op_balaclava_bump_v3',
    (ctx, w, h) => {
      ctx.fillStyle = '#7c7c7c';
      ctx.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 5) {
        ctx.fillStyle = '#a4a4a4';
        ctx.fillRect(x, 0, 2, h);
      }
    },
    { srgb: false }
  );

  return { map, bump };
}

function getSkinHeadTexture() {
  return getOperatorTexture(
    'op_skin_tone_v3',
    (ctx, w, h) => {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#be8c67');
      grad.addColorStop(0.5, '#c99670');
      grad.addColorStop(1, '#a97754');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      // Subtle weathered complexion micro-variation
      for (let i = 0; i < 160; i++) {
        const x = (i * 67) % w;
        const y = (i * 113) % h;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(145, 92, 62, 0.08)' : 'rgba(240, 198, 162, 0.07)';
        ctx.beginPath();
        ctx.arc(x, y, 5 + (i % 6), 0, Math.PI * 2);
        ctx.fill();
      }
    },
    { repeat: false }
  );
}

function getContactShadowTexture() {
  return getOperatorTexture(
    'op_contact_shadow_v3',
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const cx = w * 0.5;
      const cy = h * 0.5;

      // Broad soft ambient body occlusion halo
      const halo = ctx.createRadialGradient(cx, cy, 4, cx, cy, w * 0.48);
      halo.addColorStop(0, 'rgba(6, 8, 12, 0.62)');
      halo.addColorStop(0.45, 'rgba(8, 10, 15, 0.34)');
      halo.addColorStop(0.78, 'rgba(10, 12, 18, 0.10)');
      halo.addColorStop(1, 'rgba(10, 12, 18, 0.0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, w, h);

      // Twin grounded foot-contact occlusion lobes (scale + arc, zero ctx.ellipse)
      for (const sx of [-1, 1]) {
        ctx.save();
        ctx.translate(cx + sx * w * 0.145, cy - h * 0.02);
        ctx.scale(0.18, 0.26);
        const footGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, w * 0.5);
        footGrad.addColorStop(0, 'rgba(4, 6, 10, 0.72)');
        footGrad.addColorStop(0.55, 'rgba(4, 6, 10, 0.28)');
        footGrad.addColorStop(1, 'rgba(4, 6, 10, 0.0)');
        ctx.fillStyle = footGrad;
        ctx.beginPath();
        ctx.arc(0, 0, w * 0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    },
    { srgb: true, size: 128, repeat: false }
  );
}

// =========================================================================
// Guarded Shader Enhancements (Grazing Sky Fresnel Rim, Boot-to-Knee Dust,
// and Visor/Goggle Sun Specular Pinpoint — Safe for Three.js r159 + Headless)
// =========================================================================

function enhanceOperatorMaterial(
  mat,
  { rimColorHex = 0x8ec8ff, rimStrength = 0.22, dustStrength = 0.0, footWorldYOffset = 0 } = {}
) {
  const rimCol = new THREE.Color(rimColorHex);
  const cacheKey = `op_pbr_${rimColorHex.toString(16)}_${rimStrength.toFixed(2)}_${dustStrength.toFixed(2)}`;
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    if (!shader || !shader.vertexShader || !shader.fragmentShader) {
      return;
    }
    if (
      !shader.vertexShader.includes('#include <worldpos_vertex>') ||
      !shader.fragmentShader.includes('#include <color_fragment>') ||
      !shader.fragmentShader.includes('#include <dithering_fragment>')
    ) {
      return;
    }

    shader.uniforms.uOpRimColor = { value: rimCol };
    shader.uniforms.uOpRimStrength = { value: rimStrength };
    shader.uniforms.uOpDustStrength = { value: dustStrength };
    shader.uniforms.uOpFootOffset = { value: footWorldYOffset };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vOpWorldPos;
varying vec3 vOpLocalPos;
varying vec3 vOpWorldNormal;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 opWorldPos = modelMatrix * vec4( transformed, 1.0 );
vOpWorldPos = opWorldPos.xyz;
vOpLocalPos = position;
vOpWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uOpRimColor;
uniform float uOpRimStrength;
uniform float uOpDustStrength;
uniform float uOpFootOffset;
varying vec3 vOpWorldPos;
varying vec3 vOpLocalPos;
varying vec3 vOpWorldNormal;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
// Subtle world-space cloth micro-variation so fabric never looks flat or tiled
float opMicro = sin( vOpWorldPos.x * 13.0 + vOpWorldPos.y * 19.0 ) * cos( vOpWorldPos.z * 15.0 - vOpWorldPos.y * 11.0 );
diffuseColor.rgb *= ( 0.96 + 0.045 * opMicro );
if ( uOpDustStrength > 0.001 ) {
  float opFootH = clamp( vOpLocalPos.y + uOpFootOffset, 0.0, 1.0 );
  float opDust = ( 1.0 - smoothstep( 0.02, 0.48, opFootH ) ) * uOpDustStrength;
  float opSpeck = 0.78 + 0.22 * sin( vOpWorldPos.x * 27.0 + vOpWorldPos.z * 31.0 );
  // Linear-space warm desert earth/sand dust (#7d6649 -> linear ~0.20, 0.13, 0.068)
  vec3 opDesertDust = vec3( 0.20, 0.135, 0.072 );
  diffuseColor.rgb = mix( diffuseColor.rgb, opDesertDust, clamp( opDust * opSpeck, 0.0, 0.48 ) );
}`
      )
      .replace(
        '#include <dithering_fragment>',
        `// Subtle sky-weighted grazing Fresnel silhouette rim for crisp readability in tunnels & sunlight
vec3 opN = normalize( normal );
vec3 opV = normalize( vViewPosition );
float opNoV = clamp( dot( opN, opV ), 0.0, 1.0 );
float opFresnel = pow( 1.0 - opNoV, 3.6 );
float opSkyMask = 0.42 + 0.58 * clamp( vOpWorldNormal.y * 0.5 + 0.5, 0.0, 1.0 );
gl_FragColor.rgb += uOpRimColor * opFresnel * opSkyMask * uOpRimStrength;
#include <dithering_fragment>`
      );
  };
  return mat;
}

function enhanceVisorMaterial(
  mat,
  { edgeTintHex = 0x52ecff, sunDir = new THREE.Vector3(0.55, 0.72, 0.42) } = {}
) {
  const edgeCol = new THREE.Color(edgeTintHex);
  const sunNorm = sunDir.clone().normalize();
  const cacheKey = `op_visor_${edgeTintHex.toString(16)}`;
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    if (!shader || !shader.vertexShader || !shader.fragmentShader) {
      return;
    }
    if (
      !shader.vertexShader.includes('#include <worldpos_vertex>') ||
      !shader.fragmentShader.includes('#include <dithering_fragment>')
    ) {
      return;
    }

    shader.uniforms.uVisorEdgeColor = { value: edgeCol };
    shader.uniforms.uVisorSunDir = { value: sunNorm };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vVisorWorldNormal;
varying vec3 vVisorWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vVisorWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );
vVisorWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uVisorEdgeColor;
uniform vec3 uVisorSunDir;
varying vec3 vVisorWorldNormal;
varying vec3 vVisorWorldPos;`
      )
      .replace(
        '#include <dithering_fragment>',
        `vec3 visN = normalize( vVisorWorldNormal );
vec3 visView = normalize( cameraPosition - vVisorWorldPos );
float visNoV = clamp( abs( dot( visN, visView ) ), 0.0, 1.0 );
float visFresnel = pow( 1.0 - visNoV, 2.8 );
vec3 visH = normalize( uVisorSunDir + visView );
float visNoH = clamp( dot( visN, visH ), 0.0, 1.0 );
float visSunGlint = pow( visNoH, 180.0 ) * 2.2;
gl_FragColor.rgb += uVisorEdgeColor * visFresnel * 0.72 + vec3( 1.0, 0.97, 0.90 ) * visSunGlint;
#include <dithering_fragment>`
      );
  };
  return mat;
}

// =========================================================================
// Analytical 3D Vertex-Sculpting Surface Evaluators
// =========================================================================

/**
 * Evaluate exact 3D anatomical adult human head coordinates for any unit sphere direction (nx, ny, nz).
 * Operator faces -Z: nz < 0 is face (brow, eye sockets, nose, cheeks, chin), nz > 0 is occiput.
 */
function evalAnatomicalHead(nx, ny, nz, out) {
  const front = Math.max(0, -nz);
  const back = Math.max(0, nz);
  const absX = Math.abs(nx);

  // Base athletic human cranium envelope (realistic proportion vs shoulders — zero bobblehead!)
  let x = nx * 0.094;
  let y = ny * 0.128;
  let z = nz * 0.112;

  // 1. Cranial vault & parietal bosses (subtle broadening across upper rear skull)
  const parietal = gauss(ny, 0.42, 0.32) * smoothstep(-0.35, 0.35, nz);
  x *= 1.0 + 0.065 * parietal;

  // 2. Organic occipital back-of-skull curving inward smoothly at the nape
  const occiput = smoothstep(0.12, 0.72, back) * gauss(ny, 0.22, 0.42);
  z += 0.017 * occiput;
  const napeTuck = smoothstep(-0.18, -0.78, ny) * smoothstep(0.05, 0.65, back);
  z -= 0.024 * napeTuck;
  x *= 1.0 - 0.18 * napeTuck;

  // 3. Narrowed concave temples
  const templeMask = gauss(ny, 0.28, 0.2) * gauss(nz, -0.22, 0.34) * smoothstep(0.45, 0.85, absX);
  x *= 1.0 - 0.11 * templeMask;

  // 4. Pronounced subtle brow ridge (supraorbital arch)
  const browMask = gauss(ny, 0.23, 0.1) * smoothstep(0.35, 0.88, front) * (1.0 - 0.32 * absX);
  z -= 0.015 * browMask;
  y += 0.004 * browMask;

  // 5. Gently recessed paired eye orbital planes
  const eyeMask = gauss(absX, 0.34, 0.17) * gauss(ny, 0.08, 0.1) * smoothstep(0.48, 0.88, front);
  z += 0.013 * eyeMask;

  // 6. Sculpted nasal bridge, prominent nose tip & subtle nostril wings
  const noseFront = smoothstep(0.55, 0.92, front);
  const noseRidge =
    (gauss(ny, -0.1, 0.13) * 0.025 + gauss(ny, 0.05, 0.11) * 0.012) *
    gauss(nx, 0, 0.13) *
    noseFront;
  const nostrils = gauss(absX, 0.14, 0.07) * gauss(ny, -0.18, 0.06) * noseFront * 0.007;
  z -= noseRidge + nostrils;
  y -= gauss(ny, -0.15, 0.08) * gauss(nx, 0, 0.12) * noseFront * 0.004;

  // 7. Contoured zygomatic cheekbones
  const cheekMask = gauss(absX, 0.58, 0.2) * gauss(ny, -0.05, 0.14) * smoothstep(0.22, 0.78, front);
  x += Math.sign(nx) * 0.0085 * cheekMask;
  z -= 0.0075 * cheekMask;

  // 8. Angular tapered mandible / jawline narrowing cleanly to a distinct chin
  const lowerFace = smoothstep(-0.06, -0.82, ny);
  const jawTaper = 1.0 - 0.38 * lowerFace * (0.42 + 0.58 * front);
  x *= jawTaper;

  // Defined masculine jaw corner (gonion)
  const gonionMask = gauss(absX, 0.62, 0.18) * gauss(ny, -0.4, 0.16) * gauss(nz, -0.04, 0.28);
  x += Math.sign(nx) * 0.009 * gonionMask;

  // Distinct sculpted chin prominence (mental protuberance)
  const chinMask = gauss(nx, 0, 0.24) * gauss(ny, -0.7, 0.16) * smoothstep(0.2, 0.75, front);
  z -= 0.016 * chinMask;
  y -= 0.01 * chinMask;

  // Slight inward tuck beneath lower lip / supra-chin furrow
  const lipTuck = gauss(nx, 0, 0.28) * gauss(ny, -0.45, 0.08) * smoothstep(0.55, 0.9, front);
  z += 0.006 * lipTuck;

  // Under-chin plane sloping back into throat
  const submental = smoothstep(-0.62, -0.96, ny) * smoothstep(-0.25, 0.35, nz);
  y += 0.018 * submental;

  out.set(x, y, z);
  return out;
}

/**
 * Build a vertex-sculpted geometry from a subdivided SphereGeometry + analytical deformer + vertex AO.
 */
function buildSculptedSphere(
  wSegs,
  hSegs,
  deformFn,
  aoFn,
  {
    phiStart = 0,
    phiLength = Math.PI * 2,
    thetaStart = 0,
    thetaLength = Math.PI,
    uvScaleU = 1,
    uvScaleV = 1,
  } = {}
) {
  const geo = new THREE.SphereGeometry(
    1,
    wSegs,
    hSegs,
    phiStart,
    phiLength,
    thetaStart,
    thetaLength
  );
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    const nx = pos.getX(i);
    const ny = pos.getY(i);
    const nz = pos.getZ(i);
    deformFn(nx, ny, nz, v);
    pos.setXYZ(i, v.x, v.y, v.z);
    if (uv && (uvScaleU !== 1 || uvScaleV !== 1)) {
      uv.setXY(i, uv.getX(i) * uvScaleU, uv.getY(i) * uvScaleV);
    }
  }
  pos.needsUpdate = true;
  if (uv) {
    uv.needsUpdate = true;
  }
  geo.computeVertexNormals();
  if (aoFn) {
    bakeVertexAO(geo, aoFn);
  } else {
    ensureVertexColors(geo);
  }
  return geo;
}

/**
 * Build a vertex-sculpted anatomical tube/grid along Y from yMin..yMax with arbitrary asymmetric cross-section.
 */
function buildSculptedTubeGrid(
  radialSegs,
  heightSegs,
  yMin,
  yMax,
  evalPointFn,
  aoFn,
  { uvScaleU = 2.0, uvScaleV = 2.0, capBottom = true, capTop = true } = {}
) {
  const rows = heightSegs + 1;
  const cols = radialSegs + 1;
  const positions = [];
  const uvs = [];
  const indices = [];
  const p = new THREE.Vector3();

  // Optional bottom cap center
  let bottomCenterIdx = -1;
  if (capBottom) {
    evalPointFn(0, 0, p, true);
    bottomCenterIdx = 0;
    positions.push(p.x, yMin, p.z);
    uvs.push(0.5, 0);
  }

  const gridStart = positions.length / 3;
  for (let iy = 0; iy < rows; iy++) {
    const v = iy / heightSegs;
    const y = yMin + (yMax - yMin) * v;
    for (let ix = 0; ix < cols; ix++) {
      const u = ix / radialSegs;
      const angle = u * Math.PI * 2;
      evalPointFn(angle, v, p, false, y);
      positions.push(p.x, p.y, p.z);
      uvs.push(u * uvScaleU, v * uvScaleV);
    }
  }

  let topCenterIdx = -1;
  if (capTop) {
    evalPointFn(0, 1, p, true);
    topCenterIdx = positions.length / 3;
    positions.push(p.x, yMax, p.z);
    uvs.push(0.5, uvScaleV);
  }

  // Side quads (CCW outward when angle sweeps 0 -> 2PI around +Y: x = sin(a), z = cos(a))
  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ix = 0; ix < radialSegs; ix++) {
      const a = gridStart + iy * cols + ix;
      const b = a + 1;
      const c = gridStart + (iy + 1) * cols + ix;
      const d = c + 1;
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  if (capBottom) {
    for (let ix = 0; ix < radialSegs; ix++) {
      const a = gridStart + ix;
      const b = a + 1;
      indices.push(bottomCenterIdx, b, a);
    }
  }
  if (capTop) {
    const topRow = gridStart + heightSegs * cols;
    for (let ix = 0; ix < radialSegs; ix++) {
      const a = topRow + ix;
      const b = a + 1;
      indices.push(topCenterIdx, a, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  if (aoFn) {
    bakeVertexAO(geo, aoFn);
  } else {
    ensureVertexColors(geo);
  }
  return geo;
}

/**
 * Create a curved beveled extruded shape (e.g., SAPI ballistic plates & mag pouches curving around torso).
 */
function createCurvedExtrudedShape(
  shape,
  opts,
  { rotateY = 0, uvScale = 1, curveX = 0, aoFn = null } = {}
) {
  const geo = new THREE.ExtrudeGeometry(shape, opts);
  const depth = opts.depth || 0.05;
  geo.translate(0, 0, -depth / 2);
  if (rotateY) {
    geo.rotateY(rotateY);
  }
  if (curveX !== 0) {
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setZ(i, z + x * x * curveX);
    }
    pos.needsUpdate = true;
  }
  if (uvScale !== 1 && geo.attributes.uv) {
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * uvScale, uv.getY(i) * uvScale);
    }
    uv.needsUpdate = true;
  }
  geo.computeVertexNormals();
  if (aoFn) {
    bakeVertexAO(geo, aoFn);
  } else {
    ensureVertexColors(geo);
  }
  return geo;
}

function buildLatheProfile(points, segments = 16, aoFn = null) {
  const vecs = points.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(vecs, segments);
  geo.computeVertexNormals();
  if (aoFn) {
    bakeVertexAO(geo, aoFn);
  } else {
    ensureVertexColors(geo);
  }
  return geo;
}

/**
 * Sculpted anatomical arm segment (deltoid->bicep->elbow or elbow->forearm->wrist) oriented along +Y.
 */
function buildAnatomicalArmGeo(key, len, rStart, rMid, rEnd, isUpper) {
  return getSharedGeo(key, () => {
    const half = len * 0.5;
    return buildSculptedTubeGrid(
      16,
      14,
      -half,
      half,
      (angle, v, out, isCenter, y) => {
        if (isCenter) {
          out.set(0, y, 0);
          return;
        }
        // Taper profile along segment: v=0 is proximal (shoulder/elbow), v=1 is distal (elbow/wrist)
        const sinA = Math.sin(angle);
        const cosA = Math.cos(angle);
        let r;
        if (v < 0.5) {
          const t = smoothstep(0, 0.5, v);
          r = THREE.MathUtils.lerp(rStart, rMid, t);
        } else {
          const t = smoothstep(0.5, 1.0, v);
          r = THREE.MathUtils.lerp(rMid, rEnd, t);
        }

        // Rounded anatomical caps at ends so shoulder & elbow joints blend organically
        const endCap =
          Math.sqrt(Math.max(0.08, 1.0 - Math.pow(Math.max(0, (0.12 - v) / 0.12), 2) * 0.65)) *
          Math.sqrt(Math.max(0.08, 1.0 - Math.pow(Math.max(0, (v - 0.88) / 0.12), 2) * 0.65));
        r *= endCap;

        // Anatomical muscle contour + subtle tactical sleeve folds
        const bicepSwell = isUpper
          ? 1.0 + 0.11 * gauss(v, 0.34, 0.24) * Math.max(0, -cosA)
          : 1.0 + 0.12 * gauss(v, 0.26, 0.2) * (0.5 + 0.5 * Math.abs(sinA));
        const sleeveFold =
          1.0 + 0.032 * Math.sin(v * 18.0 + sinA * 2.2) * smoothstep(0.15, 0.85, v);
        // Rolled cuff lip near distal wrist on forearm
        const wristCuff = !isUpper ? 1.0 + 0.08 * gauss(v, 0.86, 0.06) : 1.0;

        out.set(
          sinA * r * bicepSwell * sleeveFold * wristCuff,
          y,
          cosA * r * 0.94 * sleeveFold * wristCuff
        );
      },
      (x, y, z, nx, ny) => {
        const v = (y + half) / Math.max(1e-4, len);
        // Darken armpit/proximal joint crease and distal wrist/elbow crease
        const jointAO = 0.66 + 0.34 * smoothstep(0.0, 0.22, v) * smoothstep(1.0, 0.82, v);
        const underAO = 0.86 + 0.14 * clamp01(ny * 0.5 + 0.5);
        return jointAO * underAO;
      },
      { uvScaleU: 1.8, uvScaleV: 2.2 }
    );
  });
}

// =========================================================================
// Shared Vertex-Sculpted Anatomical & Tactical Geometry Library
// =========================================================================

function getAnatomicalGeos() {
  const tmpHead = new THREE.Vector3();

  return {
    // ---------------------------------------------------------------------
    // 1. TRUE VERTEX-SCULPTED ANATOMICAL HUMAN HEAD (SphereGeometry(1,28,22))
    // ---------------------------------------------------------------------
    headAnatomical: getSharedGeo('sol_v3_head_anat', () =>
      buildSculptedSphere(
        28,
        22,
        (nx, ny, nz, out) => {
          evalAnatomicalHead(nx, ny, nz, out);
        },
        (x, y, z, nx, ny) => {
          // Baked per-vertex AO: helmet brim shadow, orbital sockets, under nose & under jawline
          const brimShadow = 0.62 + 0.38 * smoothstep(0.085, 0.02, y);
          const eyeSocketAO =
            1.0 -
            0.34 *
              gauss(Math.abs(x), 0.032, 0.018) *
              gauss(y, 0.012, 0.015) *
              smoothstep(-0.04, -0.095, z);
          const underNoseAO =
            1.0 - 0.28 * gauss(x, 0, 0.018) * gauss(y, -0.032, 0.012) * smoothstep(-0.06, -0.1, z);
          const jawUnderAO = 0.54 + 0.46 * smoothstep(-0.125, -0.055, y);
          const neckCreaseAO = 0.66 + 0.34 * smoothstep(-0.06, 0.04, ny);
          return Math.min(1, brimShadow * eyeSocketAO * underNoseAO * jawUnderAO * neckCreaseAO);
        },
        { uvScaleU: 1.0, uvScaleV: 1.0 }
      )
    ),

    // ---------------------------------------------------------------------
    // 2. DEFENDER (CT) HIGH-CUT ASYMMETRIC BALLISTIC HELMET
    // ---------------------------------------------------------------------
    ctHelmet: getSharedGeo('sol_v3_ct_helmet', () => {
      // High-res vertex-conformed asymmetric shell with real ear-cutout arches & occipital drop!
      const radialSegs = 32;
      const ringSegs = 16;
      const positions = [];
      const uvs = [];
      const indices = [];

      // Build outer shell + thickened beveled lower rim lip (18 rings: 0=crown -> 15=rim -> 16=bevel -> 17=inner lip)
      const totalRings = ringSegs + 3;
      const cols = radialSegs + 1;

      for (let ir = 0; ir < totalRings; ir++) {
        let theta;
        let offset;
        let rimDrop = 0;
        if (ir <= ringSegs) {
          const t = ir / ringSegs;
          theta = 0.03 + t * Math.PI * 0.52;
          offset = 0.0155 + 0.004 * smoothstep(0.65, 1.0, t);
        } else if (ir === ringSegs + 1) {
          theta = 0.03 + Math.PI * 0.535;
          offset = 0.0135;
          rimDrop = -0.005;
        } else {
          theta = 0.03 + Math.PI * 0.52;
          offset = 0.003;
          rimDrop = -0.003;
        }

        const sinT = Math.sin(theta);
        const cosT = Math.cos(theta);

        for (let ic = 0; ic < cols; ic++) {
          const u = ic / radialSegs;
          const phi = u * Math.PI * 2;
          const nx = Math.sin(phi) * sinT;
          const ny = cosT;
          const nz = Math.cos(phi) * sinT;

          evalAnatomicalHead(nx, ny, nz, tmpHead);

          // Asymmetric tactical shell shaping over cranium:
          const rimMask = smoothstep(0.45, 1.0, Math.min(1, ir / ringSegs));
          const absX = Math.abs(nx);

          // Curved high-cut ear arch cutout over both ears (|nx| > 0.62, nz near 0)
          const earArch = smoothstep(0.55, 0.88, absX) * gauss(nz, 0.03, 0.34) * rimMask;
          // Extended occipital rear shell protection dropping down over back of skull
          const rearDrop = smoothstep(0.32, 0.85, nz) * rimMask;
          // Slight crisp front brow peak raised cleanly above curved panoramic visor
          const browPeak = smoothstep(0.42, 0.92, -nz) * (1.0 - 0.42 * absX) * rimMask;
          // Subtle molded side accessory rail ridge along temples
          const railRidge =
            gauss(ny, 0.2, 0.1) * smoothstep(0.7, 0.94, absX) * gauss(nz, -0.05, 0.42);

          const len = Math.hypot(tmpHead.x, tmpHead.y, tmpHead.z) || 1;
          const radOffset = offset + 0.006 * railRidge;
          const vx = tmpHead.x + (tmpHead.x / len) * radOffset;
          let vy =
            tmpHead.y +
            (tmpHead.y / len) * radOffset +
            0.034 * earArch -
            0.028 * rearDrop +
            0.022 * browPeak +
            rimDrop;
          const vz =
            tmpHead.z + (tmpHead.z / len) * radOffset - 0.006 * browPeak + 0.009 * rearDrop;

          // Keep crown clean without sharp spikes
          if (ir === 0) {
            vy += 0.002;
          }

          positions.push(vx, vy, vz);
          uvs.push(u * 2.0, (ir / totalRings) * 1.4);
        }
      }

      for (let ir = 0; ir < totalRings - 1; ir++) {
        for (let ic = 0; ic < radialSegs; ic++) {
          const a = ir * cols + ic;
          const b = a + 1;
          const c = (ir + 1) * cols + ic;
          const d = c + 1;
          indices.push(a, c, d);
          indices.push(a, d, b);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      bakeVertexAO(geo, (x, y, z, nx, ny) => {
        // Darken under lower helmet rim lip & inner shell cavity
        const rimAO = 0.54 + 0.46 * smoothstep(-0.025, 0.055, y);
        const topAO = 0.86 + 0.14 * clamp01(ny * 0.5 + 0.5);
        return rimAO * topAO;
      });
      return geo;
    }),

    // Slim angled forehead NVG mount shroud + low-profile folded compact binocular housing
    ctNvgShroud: getSharedGeo('sol_v3_ct_nvg_shroud', () => {
      const s = new THREE.Shape();
      s.moveTo(-0.022, -0.024);
      s.lineTo(0.022, -0.024);
      s.lineTo(0.017, 0.022);
      s.lineTo(-0.017, 0.022);
      s.closePath();
      return createCurvedExtrudedShape(
        s,
        {
          depth: 0.014,
          bevelEnabled: true,
          bevelThickness: 0.004,
          bevelSize: 0.0035,
          bevelSegments: 2,
        },
        {
          curveX: 1.8,
          aoFn: (x, y, z) => 0.68 + 0.32 * smoothstep(0.01, -0.012, z),
        }
      );
    }),

    // Conforming panoramic CT ballistic visor with curved anatomical nose-bridge cutout
    ctVisor: getSharedGeo('sol_v3_ct_visor', () => {
      const uSegs = 24;
      const vSegs = 10;
      const positions = [];
      const uvs = [];
      const indices = [];

      for (let iv = 0; iv <= vSegs; iv++) {
        const tv = iv / vSegs; // 0 = top brow rim, 1 = bottom cheek/nose rim
        for (let iu = 0; iu <= uSegs; iu++) {
          const tu = iu / uSegs; // 0 = left temple, 0.5 = nose center, 1 = right temple
          const sx = (tu - 0.5) * 2.0; // -1..+1
          const azim = sx * 1.18; // ~±68° wrap around temples

          // Real anatomical nose-bridge arch along bottom edge + subtle brow contour on top
          const noseArch = gauss(sx, 0, 0.22) * 0.11 * tv;
          const templeSweep = sx * sx * 0.06 * tv;
          const theta = 1.19 + tv * (0.45 - noseArch - templeSweep);

          const sinT = Math.sin(theta);
          const cosT = Math.cos(theta);
          const nx = Math.sin(azim) * sinT;
          const ny = cosT;
          const nz = -Math.cos(azim) * sinT;

          evalAnatomicalHead(nx, ny, nz, tmpHead);
          const standOff = 0.0175 + 0.004 * (1.0 - Math.abs(sx) * 0.45);
          const vx = tmpHead.x + nx * standOff;
          const vy = tmpHead.y + ny * standOff * 0.4;
          const vz = tmpHead.z + nz * standOff;

          positions.push(vx, vy, vz);
          uvs.push(tu, tv);
        }
      }

      const cols = uSegs + 1;
      for (let iv = 0; iv < vSegs; iv++) {
        for (let iu = 0; iu < uSegs; iu++) {
          const a = iv * cols + iu;
          const b = a + 1;
          const c = (iv + 1) * cols + iu;
          const d = c + 1;
          indices.push(a, d, c);
          indices.push(a, b, d);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      ensureVertexColors(geo);
      return geo;
    }),

    // Contoured low-profile comms ear-pro cup hugging the head inside the high-cut helmet arch
    ctEarCup: getSharedGeo('sol_v3_ct_earcup', () =>
      buildSculptedSphere(
        14,
        10,
        (nx, ny, nz, out) => {
          // Flat inner cushion facing skull, rounded beveled outer acoustic shell
          const outer = smoothstep(-0.1, 0.9, nx);
          const x = nx * (0.015 + 0.007 * outer);
          const y = ny * 0.043 * (1.0 - 0.14 * Math.max(0, ny));
          const z = nz * 0.034;
          out.set(x, y, z);
        },
        (x, y, z, nx) => 0.64 + 0.36 * clamp01(nx * 0.5 + 0.5)
      )
    ),

    // Curved headset boom microphone sweeping from left ear cup to corner of balaclava
    ctBoomMic: getSharedGeo('sol_v3_ct_boom_mic', () => {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.104, -0.022, 0.006),
        new THREE.Vector3(-0.106, -0.042, -0.052),
        new THREE.Vector3(-0.072, -0.052, -0.098),
        new THREE.Vector3(-0.028, -0.052, -0.112),
      ]);
      const geo = new THREE.TubeGeometry(curve, 12, 0.0042, 6, false);
      ensureVertexColors(geo);
      return geo;
    }),

    // ---------------------------------------------------------------------
    // 3. STRIKER (T) FORM-FITTING CREASED KNIT WATCH-CAP + FOLDED SHEMAGH + GOGGLES
    // ---------------------------------------------------------------------
    tWatchCap: getSharedGeo('sol_v3_t_watchcap', () => {
      const radialSegs = 30;
      const ringSegs = 16;
      const totalRings = ringSegs + 2;
      const cols = radialSegs + 1;
      const positions = [];
      const uvs = [];
      const indices = [];

      for (let ir = 0; ir < totalRings; ir++) {
        const isInner = ir === totalRings - 1;
        const t = Math.min(1, ir / ringSegs);
        // Asymmetric cuff tilt (slightly higher over right temple, snug over left brow & rear skull)
        const baseTheta = 0.03 + t * Math.PI * 0.455;

        for (let ic = 0; ic < cols; ic++) {
          const u = ic / radialSegs;
          const phi = u * Math.PI * 2;
          const sinP = Math.sin(phi);
          const cosP = Math.cos(phi);

          // Asymmetric cuff line: sits lower in back/occiput, rises cleanly above goggles on front brow
          const cuffTilt = 0.1 * Math.max(0, cosP) - 0.1 * Math.max(0, -cosP) + 0.025 * sinP;
          const theta = Math.min(Math.PI * 0.56, baseTheta + cuffTilt * smoothstep(0.35, 1.0, t));
          const sinT = Math.sin(theta);
          const cosT = Math.cos(theta);

          const nx = sinP * sinT;
          const ny = cosT;
          const nz = cosP * sinT;
          evalAnatomicalHead(nx, ny, nz, tmpHead);

          // Thickened folded ribbed knit cuff near lower rim + subtle rear knit slouch + 3D pleats
          const cuffBulge = gauss(t, 0.86, 0.14) * 0.011;
          const slouchRear = smoothstep(0.15, 0.85, nz) * gauss(t, 0.42, 0.34) * 0.012;
          const ribPleats =
            (Math.sin(phi * 14.0 + t * 2.5) * 0.0022 + Math.cos(phi * 7.0 - t * 4.0) * 0.0018) *
            smoothstep(0.15, 0.9, t);
          const radOff = isInner ? 0.003 : 0.0095 + cuffBulge + ribPleats;

          const len = Math.hypot(tmpHead.x, tmpHead.y, tmpHead.z) || 1;
          const vx = tmpHead.x + (tmpHead.x / len) * radOff;
          const vy = tmpHead.y + (tmpHead.y / len) * radOff + 0.004 * slouchRear;
          const vz = tmpHead.z + (tmpHead.z / len) * radOff + slouchRear;

          positions.push(vx, vy, vz);
          uvs.push(u * 2.4, t * 1.4);
        }
      }

      for (let ir = 0; ir < totalRings - 1; ir++) {
        for (let ic = 0; ic < radialSegs; ic++) {
          const a = ir * cols + ic;
          const b = a + 1;
          const c = (ir + 1) * cols + ic;
          const d = c + 1;
          indices.push(a, c, d);
          indices.push(a, d, b);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      bakeVertexAO(geo, (x, y, z, nx, ny) => {
        // Darken folded cuff crease & underside
        const cuffCrease = 1.0 - 0.24 * gauss(y, 0.048, 0.014);
        const underAO = 0.62 + 0.38 * smoothstep(0.015, 0.085, y);
        const crownLit = 0.85 + 0.15 * clamp01(ny * 0.5 + 0.5);
        return cuffCrease * underAO * crownLit;
      });
      return geo;
    }),

    // Organically vertex-folded lower-face cloth shemagh wrap conforming over nose, cheeks & jaw
    tFaceShemagh: getSharedGeo('sol_v3_t_face_shemagh', () => {
      const radialSegs = 28;
      const ringSegs = 12;
      const cols = radialSegs + 1;
      const positions = [];
      const uvs = [];
      const indices = [];

      for (let ir = 0; ir <= ringSegs; ir++) {
        const tv = ir / ringSegs; // 0 = upper nose-bridge rim -> 1 = lower jaw/neck tuck
        for (let ic = 0; ic < cols; ic++) {
          const u = ic / radialSegs;
          const phi = u * Math.PI * 2;
          const sinP = Math.sin(phi);
          const cosP = Math.cos(phi);
          const front = Math.max(0, -cosP);

          // Upper edge peaks naturally up over the nose bridge and slopes lower along cheeks & nape
          const topTheta = 1.63 - 0.15 * Math.pow(front, 1.4) + 0.04 * sinP;
          const botTheta = 2.66 - 0.12 * Math.max(0, cosP);
          const theta = THREE.MathUtils.lerp(topTheta, botTheta, tv);

          const sinT = Math.sin(theta);
          const cosT = Math.cos(theta);
          const nx = sinP * sinT;
          const ny = cosT;
          const nz = cosP * sinT;

          evalAnatomicalHead(nx, ny, nz, tmpHead);

          // Real asymmetric 3D cloth folds sweeping diagonally across nose, cheeks & chin!
          const diagFold1 = Math.sin(tv * 13.5 + sinP * 2.8 - cosP * 1.4) * 0.0055;
          const diagFold2 = Math.cos(tv * 22.0 - sinP * 3.6 + cosP * 2.1) * 0.0028;
          const foldAmp = smoothstep(0.06, 0.3, tv) * smoothstep(1.0, 0.78, tv);
          const chinDrape = smoothstep(0.45, 0.95, tv) * front * 0.014;
          const offset = 0.009 + (diagFold1 + diagFold2) * foldAmp + chinDrape;

          const len = Math.hypot(tmpHead.x, tmpHead.y, tmpHead.z) || 1;
          const vx = tmpHead.x + (tmpHead.x / len) * offset;
          const vy = tmpHead.y + (tmpHead.y / len) * offset * 0.55 - chinDrape * 0.45;
          const vz = tmpHead.z + (tmpHead.z / len) * offset;

          positions.push(vx, vy, vz);
          uvs.push(u * 2.4, tv * 1.3);
        }
      }

      for (let ir = 0; ir < ringSegs; ir++) {
        for (let ic = 0; ic < radialSegs; ic++) {
          const a = ir * cols + ic;
          const b = a + 1;
          const c = (ir + 1) * cols + ic;
          const d = c + 1;
          indices.push(a, c, d);
          indices.push(a, d, b);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      bakeVertexAO(geo, (x, y) => {
        const foldCrease = 0.78 + 0.22 * Math.sin(y * 140.0 + x * 42.0);
        const chinShadow = 0.56 + 0.44 * smoothstep(-0.12, -0.02, y);
        return foldCrease * chinShadow;
      });
      return geo;
    }),

    // Organically vertex-folded draped shemagh scarf cascading asymmetrically over collar & upper sternum
    tNeckShemagh: getSharedGeo('sol_v3_t_neck_shemagh', () =>
      buildSculptedTubeGrid(
        28,
        14,
        -0.115,
        0.068,
        (angle, v, out, isCenter, y) => {
          if (isCenter) {
            out.set(0, y, 0);
            return;
          }
          const sinA = Math.sin(angle);
          const cosA = Math.cos(angle);
          const front = Math.max(0, -cosA);
          const back = Math.max(0, cosA);

          // Asymmetric draped V-bib hanging lower down the front sternum (NO uniform smooth donut!)
          const frontBibDrop = Math.pow(front, 1.55) * 0.088 * (1.0 - v);
          const asymTilt = sinA * 0.016 * (1.0 - v);
          const py = y - frontBibDrop + asymTilt;

          // Draped cloth envelope flaring organically onto the clavicles
          const baseRx = THREE.MathUtils.lerp(0.148, 0.095, smoothstep(0.05, 0.96, v));
          const baseRz = THREE.MathUtils.lerp(0.132, 0.098, smoothstep(0.05, 0.96, v));

          // Multi-layered asymmetric 3D folded fabric pleats & tucked overlap ridge
          const pleat1 = Math.sin(v * 18.0 + sinA * 2.4 + cosA * 1.9) * 0.011;
          const pleat2 = Math.cos(v * 31.0 - sinA * 4.2 + 0.7) * 0.0055;
          const overlapRidge = gauss(sinA - 0.25 * (1 - v), 0.15, 0.34) * front * 0.015;
          const edgePinch = smoothstep(0.0, 0.14, v) * smoothstep(1.0, 0.86, v);

          const rx = baseRx + (pleat1 + pleat2) * edgePinch;
          const rz = baseRz + (pleat1 + pleat2) * edgePinch + overlapRidge - 0.014 * back;

          out.set(sinA * rx, py, cosA * rz - 0.012 * front * (1.0 - v));
        },
        (x, y, z, nx, ny) => {
          // Deep crevice AO inside fabric pleats and beneath chin/collar overhang
          const foldAO = 0.74 + 0.26 * Math.sin(y * 115.0 + x * 32.0 + z * 28.0);
          const topTuckAO = 0.62 + 0.38 * smoothstep(0.068, 0.01, y);
          const bottomAO = 0.7 + 0.3 * smoothstep(-0.14, -0.02, y);
          const skyAO = 0.82 + 0.18 * clamp01(ny * 0.5 + 0.5);
          return foldAO * topTuckAO * bottomAO * skyAO;
        },
        { uvScaleU: 2.6, uvScaleV: 1.5, capBottom: false, capTop: false }
      )
    ),

    // Curved contoured combat goggles hugging brow ridge & dipping around sculpted nose bridge
    tGoggleFrame: getSharedGeo('sol_v3_t_goggle_frame', () => {
      const uSegs = 22;
      const vSegs = 8;
      const positions = [];
      const uvs = [];
      const indices = [];

      for (let iv = 0; iv <= vSegs; iv++) {
        const tv = iv / vSegs;
        for (let iu = 0; iu <= uSegs; iu++) {
          const tu = iu / uSegs;
          const sx = (tu - 0.5) * 2.0;
          const azim = sx * 0.96;

          // Deep anatomical nose-bridge cutout on bottom center + contoured dual-eye curves
          const noseBridgeCut = gauss(sx, 0, 0.2) * 0.16 * tv;
          const theta = 1.24 + tv * (0.33 - noseBridgeCut);
          const sinT = Math.sin(theta);
          const cosT = Math.cos(theta);
          const nx = Math.sin(azim) * sinT;
          const ny = cosT;
          const nz = -Math.cos(azim) * sinT;

          evalAnatomicalHead(nx, ny, nz, tmpHead);
          const bezelRim = Math.sin(tv * Math.PI) * 0.007;
          const standOff = 0.011 + bezelRim;

          positions.push(
            tmpHead.x + nx * standOff,
            tmpHead.y + ny * standOff * 0.5,
            tmpHead.z + nz * standOff
          );
          uvs.push(tu, tv);
        }
      }

      const cols = uSegs + 1;
      for (let iv = 0; iv < vSegs; iv++) {
        for (let iu = 0; iu < uSegs; iu++) {
          const a = iv * cols + iu;
          const b = a + 1;
          const c = (iv + 1) * cols + iu;
          const d = c + 1;
          indices.push(a, d, c);
          indices.push(a, b, d);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      bakeVertexAO(geo, (x, y) => 0.72 + 0.28 * smoothstep(-0.02, 0.04, y));
      return geo;
    }),

    tGoggleLens: getSharedGeo('sol_v3_t_goggle_lens', () => {
      const uSegs = 20;
      const vSegs = 6;
      const positions = [];
      const uvs = [];
      const indices = [];

      for (let iv = 0; iv <= vSegs; iv++) {
        const tv = iv / vSegs;
        for (let iu = 0; iu <= uSegs; iu++) {
          const tu = iu / uSegs;
          const sx = (tu - 0.5) * 2.0;
          const azim = sx * 0.85;
          const noseBridgeCut = gauss(sx, 0, 0.2) * 0.14 * tv;
          const theta = 1.28 + tv * (0.24 - noseBridgeCut);

          const sinT = Math.sin(theta);
          const cosT = Math.cos(theta);
          const nx = Math.sin(azim) * sinT;
          const ny = cosT;
          const nz = -Math.cos(azim) * sinT;

          evalAnatomicalHead(nx, ny, nz, tmpHead);
          const standOff = 0.0175;
          positions.push(
            tmpHead.x + nx * standOff,
            tmpHead.y + ny * standOff * 0.45,
            tmpHead.z + nz * standOff
          );
          uvs.push(tu, tv);
        }
      }

      const cols = uSegs + 1;
      for (let iv = 0; iv < vSegs; iv++) {
        for (let iu = 0; iu < uSegs; iu++) {
          const a = iv * cols + iu;
          const b = a + 1;
          const c = (iv + 1) * cols + iu;
          const d = c + 1;
          indices.push(a, d, c);
          indices.push(a, b, d);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      ensureVertexColors(geo);
      return geo;
    }),

    // Conformed rear elastic goggle strap hugging the watch-cap contour cleanly
    tGoggleStrap: getSharedGeo('sol_v3_t_goggle_strap', () =>
      buildSculptedTubeGrid(
        26,
        3,
        0.014,
        0.042,
        (angle, v, out, isCenter, y) => {
          if (isCenter) {
            out.set(0, y, 0);
            return;
          }
          const nx = Math.sin(angle);
          const nz = Math.cos(angle);
          evalAnatomicalHead(nx, y / 0.128, nz, tmpHead);
          const off = 0.013;
          const len = Math.hypot(tmpHead.x, tmpHead.z) || 1;
          out.set(tmpHead.x + (tmpHead.x / len) * off, y, tmpHead.z + (tmpHead.z / len) * off);
        },
        () => 0.76,
        { uvScaleU: 2.0, uvScaleV: 0.4, capBottom: false, capTop: false }
      )
    ),

    // ---------------------------------------------------------------------
    // 4. CONTINUOUS VERTEX-SCULPTED ANATOMICAL TORSO (Pelvis/Waist + Chest/Traps/Deltoids/Neck)
    // ---------------------------------------------------------------------
    stomach: getSharedGeo('sol_v3_stomach_anat', () =>
      buildSculptedTubeGrid(
        28,
        14,
        -0.095,
        0.26,
        (angle, v, out, isCenter, y) => {
          if (isCenter) {
            out.set(0, y, 0);
            return;
          }
          const sinA = Math.sin(angle);
          const cosA = Math.cos(angle);
          const absX = Math.abs(sinA);
          const front = Math.max(0, -cosA);
          const back = Math.max(0, cosA);

          // Continuous tailored tactical hip/pelvis -> tapered waist -> expanding lower ribcage
          let rx = 0.194;
          let rz = 0.126;
          if (v < 0.28) {
            const hipCurve = smoothstep(0.0, 0.28, v);
            rx = THREE.MathUtils.lerp(0.186, 0.204, hipCurve);
            rz = THREE.MathUtils.lerp(0.124, 0.134, hipCurve);
          } else if (v < 0.65) {
            const wCurve = smoothstep(0.28, 0.65, v);
            rx = THREE.MathUtils.lerp(0.204, 0.178, wCurve);
            rz = THREE.MathUtils.lerp(0.134, 0.122, wCurve);
          } else {
            const ribCurve = smoothstep(0.65, 1.0, v);
            rx = THREE.MathUtils.lerp(0.178, 0.194, ribCurve);
            rz = THREE.MathUtils.lerp(0.122, 0.128, ribCurve);
          }

          const glute = gauss(v, 0.22, 0.16) * back * (0.4 + 0.6 * absX) * 0.018;
          const shirtBlouse = gauss(v, 0.46, 0.11) * (0.008 + 0.004 * Math.sin(angle * 6.0));
          const lumbarCurve = gauss(v, 0.58, 0.18) * back * gauss(sinA, 0, 0.35) * -0.011;

          out.set(
            sinA * (rx + shirtBlouse),
            y,
            cosA * (rz + shirtBlouse + glute + lumbarCurve) - 0.006 * front * gauss(v, 0.5, 0.25)
          );
        },
        (x, y, z, nx, ny) => {
          const hipSeamAO = 0.78 + 0.22 * smoothstep(-0.09, 0.03, y);
          const beltShadow = 1.0 - 0.24 * gauss(y, 0.045, 0.032);
          const carrierOverhang = 0.76 + 0.24 * smoothstep(0.26, 0.16, y);
          const backRim = 0.88 + 0.12 * clamp01(ny * 0.5 + 0.5);
          return hipSeamAO * beltShadow * carrierOverhang * backRim;
        },
        { uvScaleU: 2.2, uvScaleV: 1.5 }
      )
    ),

    dutyBelt: getSharedGeo('sol_v3_duty_belt', () =>
      buildSculptedTubeGrid(
        26,
        6,
        0.015,
        0.078,
        (angle, v, out, isCenter, y) => {
          if (isCenter) {
            out.set(0, y, 0);
            return;
          }
          const sinA = Math.sin(angle);
          const cosA = Math.cos(angle);
          const bevel = Math.sin(v * Math.PI);
          const rx = 0.194 + 0.014 * bevel;
          const rz = 0.132 + 0.013 * bevel;
          out.set(sinA * rx, y, cosA * rz);
        },
        (x, y) => 0.68 + 0.32 * smoothstep(0.015, 0.055, y),
        { uvScaleU: 3.0, uvScaleV: 0.4, capBottom: false, capTop: false }
      )
    ),

    // Continuous anatomical chest + broad clavicle/trapezius slope + deltoid shoulder roots + sculpted neck!
    chest: getSharedGeo('sol_v3_chest_anat', () =>
      buildSculptedTubeGrid(
        32,
        22,
        0.21,
        0.72,
        (angle, v, out, isCenter, y) => {
          if (isCenter) {
            out.set(0, y, 0);
            return;
          }
          const sinA = Math.sin(angle);
          const cosA = Math.cos(angle);
          const absX = Math.abs(sinA);
          const front = Math.max(0, -cosA);
          const back = Math.max(0, cosA);

          // Continuous vertical silhouette:
          // v=0.00 (y=0.21): waist/lower ribs
          // v=0.58 (y=0.505): broad athletic chest + continuous rounded deltoid shoulder line
          // v=0.78 (y=0.608): muscular sloped trapezius tapering smoothly into collar
          // v=0.86..1.00 (y=0.65..0.72): realistic sculpted human neck tilted slightly forward
          let rx;
          let rz;
          if (v < 0.6) {
            const t = smoothstep(0.0, 0.6, v);
            rx = THREE.MathUtils.lerp(0.194, 0.252, Math.pow(t, 0.85));
            rz = THREE.MathUtils.lerp(0.128, 0.142, Math.sin(t * Math.PI * 0.72));
          } else if (v < 0.84) {
            // Smooth continuous clavicle & sloped trapezius transition (kills box-shoulder/ball-joint look!)
            const t = smoothstep(0.6, 0.84, v);
            rx = THREE.MathUtils.lerp(0.252, 0.068, Math.pow(t, 1.15));
            rz = THREE.MathUtils.lerp(0.132, 0.068, Math.pow(t, 1.05));
          } else {
            // Anatomical cylindrical-oval neck with sternocleidomastoid & subtle collar swell
            const t = smoothstep(0.84, 1.0, v);
            rx = THREE.MathUtils.lerp(0.068, 0.056, t);
            rz = THREE.MathUtils.lerp(0.068, 0.061, t);
          }

          // Sculpted pectoral muscles across upper front chest + subtle sternum cleft
          const pecHeight = gauss(v, 0.48, 0.17);
          const pecLobe = gauss(absX, 0.46, 0.28) * front * pecHeight * 0.017;
          const sternumCleft = gauss(sinA, 0, 0.16) * front * pecHeight * -0.007;

          // Scapula / latissimus back musculature + central spine furrow
          const backLobe = gauss(absX, 0.48, 0.26) * back * gauss(v, 0.52, 0.2) * 0.015;
          const spineFurrow = gauss(sinA, 0, 0.14) * back * gauss(v, 0.44, 0.28) * -0.009;

          // Rounded deltoid shoulder fullness at sides (y ~ 0.50)
          const deltoid = gauss(v, 0.58, 0.12) * smoothstep(0.65, 0.96, absX) * 0.018;

          // Sloped trapezius fullness descending from neck toward shoulders
          const trap = gauss(v, 0.74, 0.11) * (0.55 * absX + 0.45 * back) * 0.014;

          // Subtle folded combat shirt creases radiating near armpits & lower ribs
          const shirtCrease =
            Math.sin(v * 24.0 + absX * 5.0 - cosA * 2.0) *
            0.0032 *
            smoothstep(0.05, 0.25, v) *
            smoothstep(0.75, 0.55, v);

          // Natural forward cervical neck posture (-Z offset as v -> 1)
          const neckForwardZ = -0.014 * smoothstep(0.72, 1.0, v);

          out.set(
            sinA * (rx + deltoid + trap + shirtCrease),
            y,
            cosA * (rz + pecLobe + sternumCleft + backLobe + spineFurrow + shirtCrease) +
              neckForwardZ
          );
        },
        (x, y, z, nx, ny) => {
          // Baked per-vertex AO: armpit hollow, under collar/chin, under plate carrier edge
          const armpitAO =
            1.0 -
            0.44 * gauss(Math.abs(x), 0.185, 0.055) * gauss(y, 0.44, 0.065) * gauss(z, 0, 0.08);
          const neckCollarAO = 1.0 - 0.36 * gauss(y, 0.66, 0.045);
          const waistCreaseAO = 0.76 + 0.24 * smoothstep(0.21, 0.31, y);
          const skyAO = 0.85 + 0.15 * clamp01(ny * 0.5 + 0.5);
          return armpitAO * neckCollarAO * waistCreaseAO * skyAO;
        },
        { uvScaleU: 2.4, uvScaleV: 2.0 }
      )
    ),

    // ---------------------------------------------------------------------
    // 5. FORM-FITTING CURVED SAPI BALLISTIC PLATE CARRIER (CT) & CHEST RIG (T)
    // ---------------------------------------------------------------------
    ctFrontPlate: getSharedGeo('sol_v3_ct_front_plate', () => {
      const s = new THREE.Shape();
      s.moveTo(-0.138, -0.155);
      s.lineTo(0.138, -0.155);
      s.lineTo(0.154, -0.1);
      s.lineTo(0.148, 0.055);
      s.lineTo(0.092, 0.148);
      s.lineTo(-0.092, 0.148);
      s.lineTo(-0.148, 0.055);
      s.lineTo(-0.154, -0.1);
      s.closePath();
      return createCurvedExtrudedShape(
        s,
        {
          depth: 0.036,
          bevelEnabled: true,
          bevelThickness: 0.015,
          bevelSize: 0.014,
          bevelSegments: 3,
        },
        {
          uvScale: 3.2,
          curveX: 1.35, // Curves smoothly around the anatomical ribcage!
          aoFn: (x, y, z) => {
            const bottomAO = 0.62 + 0.38 * smoothstep(-0.16, -0.05, y);
            const innerAO = 0.65 + 0.35 * smoothstep(0.03, -0.02, z);
            return bottomAO * innerAO;
          },
        }
      );
    }),

    ctBackPlate: getSharedGeo('sol_v3_ct_back_plate', () => {
      const s = new THREE.Shape();
      s.moveTo(-0.135, -0.15);
      s.lineTo(0.135, -0.15);
      s.lineTo(0.148, -0.095);
      s.lineTo(0.144, 0.06);
      s.lineTo(0.094, 0.145);
      s.lineTo(-0.094, 0.145);
      s.lineTo(-0.144, 0.06);
      s.lineTo(-0.148, -0.095);
      s.closePath();
      return createCurvedExtrudedShape(
        s,
        {
          depth: 0.034,
          bevelEnabled: true,
          bevelThickness: 0.014,
          bevelSize: 0.013,
          bevelSegments: 3,
        },
        {
          uvScale: 3.2,
          curveX: -1.2,
          aoFn: (x, y, z) => {
            const bottomAO = 0.64 + 0.36 * smoothstep(-0.15, -0.04, y);
            const innerAO = 0.68 + 0.32 * smoothstep(-0.03, 0.02, z);
            return bottomAO * innerAO;
          },
        }
      );
    }),

    // Contoured cummerbund side wrap connecting front & back ballistic plates cleanly
    ctCummerbund: getSharedGeo('sol_v3_ct_cummerbund', () =>
      buildSculptedTubeGrid(
        26,
        6,
        0.265,
        0.385,
        (angle, v, out, isCenter, y) => {
          if (isCenter) {
            out.set(0, y, 0);
            return;
          }
          const sinA = Math.sin(angle);
          const cosA = Math.cos(angle);
          const bevel = 0.96 + 0.04 * Math.sin(v * Math.PI);
          out.set(sinA * 0.218 * bevel, y, cosA * 0.142 * bevel);
        },
        (x, y) => 0.56 + 0.44 * smoothstep(0.265, 0.34, y),
        { uvScaleU: 3.2, uvScaleV: 0.9, capBottom: false, capTop: false }
      )
    ),

    // Curved 3-bay sculpted rifle magazine shingle hugging the curved front carrier
    ctMagShingle: getSharedGeo('sol_v3_ct_mag_shingle', () => {
      const s = new THREE.Shape();
      s.moveTo(-0.126, -0.062);
      s.lineTo(0.126, -0.062);
      s.lineTo(0.128, 0.052);
      s.quadraticCurveTo(0.084, 0.072, 0.042, 0.052);
      s.quadraticCurveTo(0, 0.072, -0.042, 0.052);
      s.quadraticCurveTo(-0.084, 0.072, -0.128, 0.052);
      s.closePath();
      return createCurvedExtrudedShape(
        s,
        {
          depth: 0.042,
          bevelEnabled: true,
          bevelThickness: 0.012,
          bevelSize: 0.01,
          bevelSegments: 2,
        },
        {
          uvScale: 3.4,
          curveX: 1.5,
          aoFn: (x, y, z) => {
            const slotDark = 0.82 + 0.18 * Math.cos(x * 74.0);
            const bottomAO = 0.56 + 0.44 * smoothstep(-0.065, 0.02, y);
            const backAO = 0.65 + 0.35 * smoothstep(0.03, -0.02, z);
            return slotDark * bottomAO * backAO;
          },
        }
      );
    }),

    // Low-profile form-fitting curved deltoid shoulder plate hugging the upper arm cleanly
    ctDeltoidPad: getSharedGeo('sol_v3_ct_deltoid_pad', () => {
      const geo = buildSculptedSphere(
        14,
        10,
        (nx, ny, nz, out) => {
          // Smoothly tapered contoured ballistic pad (zero protruding wing corners!)
          const topTaper = 1.0 - 0.36 * smoothstep(0.15, 0.9, ny);
          const botTaper = 1.0 - 0.24 * smoothstep(0.0, -0.85, ny);
          out.set(nx * 0.03 * topTaper, ny * 0.078, nz * 0.068 * botTaper * topTaper);
        },
        (x, y, z, nx) => 0.68 + 0.32 * smoothstep(-0.08, 0.04, y) * (0.7 + 0.3 * Math.abs(nx)),
        {
          phiStart: Math.PI * 0.58,
          phiLength: Math.PI * 0.84,
          thetaStart: Math.PI * 0.2,
          thetaLength: Math.PI * 0.62,
        }
      );
      return geo;
    }),

    ctBadgeStrip: getSharedGeo('sol_v3_ct_badge_strip', () => {
      const s = new THREE.Shape();
      s.moveTo(-0.034, -0.012);
      s.lineTo(0.034, -0.012);
      s.lineTo(0.042, 0.0);
      s.lineTo(0.034, 0.012);
      s.lineTo(-0.034, 0.012);
      s.lineTo(-0.042, 0.0);
      s.closePath();
      return createCurvedExtrudedShape(
        s,
        {
          depth: 0.008,
          bevelEnabled: true,
          bevelThickness: 0.0025,
          bevelSize: 0.0025,
          bevelSegments: 2,
        },
        { rotateY: Math.PI / 2 }
      );
    }),

    ctBackPack: getSharedGeo('sol_v3_ct_backpack', () => {
      const s = new THREE.Shape();
      s.moveTo(-0.105, -0.115);
      s.lineTo(0.105, -0.115);
      s.quadraticCurveTo(0.125, -0.108, 0.122, -0.07);
      s.lineTo(0.108, 0.092);
      s.quadraticCurveTo(0.098, 0.126, 0.068, 0.126);
      s.lineTo(-0.068, 0.126);
      s.quadraticCurveTo(-0.098, 0.126, -0.108, 0.092);
      s.lineTo(-0.122, -0.07);
      s.quadraticCurveTo(-0.125, -0.108, -0.105, -0.115);
      return createCurvedExtrudedShape(
        s,
        {
          depth: 0.072,
          bevelEnabled: true,
          bevelThickness: 0.018,
          bevelSize: 0.015,
          bevelSegments: 3,
        },
        {
          uvScale: 3.0,
          curveX: -0.9,
          aoFn: (x, y, z) =>
            (0.62 + 0.38 * smoothstep(-0.12, 0.04, y)) * (0.7 + 0.3 * smoothstep(-0.04, 0.03, z)),
        }
      );
    }),

    // Contoured padded carrier / rig shoulder strap draping organically over the sloped trapezius
    shoulderStrap: getSharedGeo('sol_v3_shoulder_strap', () => {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0.44, -0.152),
        new THREE.Vector3(0.008, 0.565, -0.112),
        new THREE.Vector3(0.014, 0.624, -0.008),
        new THREE.Vector3(0.006, 0.558, 0.105),
        new THREE.Vector3(0, 0.43, 0.145),
      ]);
      const geo = new THREE.TubeGeometry(curve, 18, 0.022, 8, false);
      geo.scale(1.42, 1.0, 0.62);
      bakeVertexAO(geo, (x, y) => 0.68 + 0.32 * smoothstep(0.43, 0.61, y));
      return geo;
    }),

    // Curved Striker 4-cell tactical chest rig hugging the anatomical ribcage
    tChestRig: getSharedGeo('sol_v3_t_chest_rig', () => {
      const s = new THREE.Shape();
      s.moveTo(-0.162, -0.082);
      s.lineTo(0.162, -0.082);
      s.lineTo(0.175, -0.032);
      s.lineTo(0.162, 0.068);
      s.quadraticCurveTo(0.11, 0.088, 0.065, 0.068);
      s.quadraticCurveTo(0.0, 0.09, -0.065, 0.068);
      s.quadraticCurveTo(-0.11, 0.088, -0.162, 0.068);
      s.lineTo(-0.175, -0.032);
      s.closePath();
      return createCurvedExtrudedShape(
        s,
        {
          depth: 0.056,
          bevelEnabled: true,
          bevelThickness: 0.018,
          bevelSize: 0.014,
          bevelSegments: 3,
        },
        {
          uvScale: 3.4,
          curveX: 1.55,
          aoFn: (x, y, z) => {
            const cells = 0.8 + 0.2 * Math.cos(x * 68.0);
            const bot = 0.56 + 0.44 * smoothstep(-0.085, 0.02, y);
            const inner = 0.65 + 0.35 * smoothstep(0.035, -0.02, z);
            return cells * bot * inner;
          },
        }
      );
    }),

    hipPouch: getSharedGeo('sol_v3_hip_pouch', () => {
      const s = new THREE.Shape();
      s.moveTo(-0.042, -0.055);
      s.lineTo(0.042, -0.055);
      s.quadraticCurveTo(0.05, -0.045, 0.046, 0.042);
      s.quadraticCurveTo(0, 0.062, -0.046, 0.042);
      s.quadraticCurveTo(-0.05, -0.045, -0.042, -0.055);
      return createCurvedExtrudedShape(
        s,
        {
          depth: 0.038,
          bevelEnabled: true,
          bevelThickness: 0.01,
          bevelSize: 0.008,
          bevelSegments: 2,
        },
        {
          rotateY: Math.PI / 2,
          uvScale: 3.5,
          aoFn: (x, y) => 0.65 + 0.35 * smoothstep(-0.058, 0.035, y),
        }
      );
    }),

    // ---------------------------------------------------------------------
    // 6. SCULPTED ANATOMICAL LEGS, CARGO POCKETS, KNEES & LACE-UP BOOTS
    // ---------------------------------------------------------------------
    thigh: getSharedGeo('sol_v3_thigh_anat', () =>
      buildSculptedTubeGrid(
        18,
        16,
        -0.44,
        0.065,
        (angle, v, out, isCenter, y) => {
          if (isCenter) {
            out.set(0, y, 0);
            return;
          }
          const sinA = Math.sin(angle);
          const cosA = Math.cos(angle);
          const front = Math.max(0, -cosA);
          const back = Math.max(0, cosA);

          // Athletic anatomical thigh: broad hip root tapering smoothly down to knee
          const rBase = THREE.MathUtils.lerp(
            0.072,
            0.112,
            Math.pow(smoothstep(0.0, 0.92, v), 0.72)
          );
          const capTop = Math.sqrt(
            Math.max(0.16, 1.0 - Math.pow(Math.max(0, (v - 0.88) / 0.12), 2) * 0.72)
          );
          const quad = gauss(v, 0.58, 0.28) * front * 0.014;
          const ham = gauss(v, 0.68, 0.26) * back * 0.012;
          const trouserFold =
            Math.sin(v * 20.0 + sinA * 2.5) *
            0.003 *
            smoothstep(0.08, 0.25, v) *
            smoothstep(0.9, 0.7, v);

          out.set(
            sinA * (rBase * 0.96 + trouserFold) * capTop,
            y,
            cosA * (rBase * 1.04 + quad + ham + trouserFold) * capTop
          );
        },
        (x, y, z, nx, ny) => {
          const groinAO = 0.66 + 0.34 * smoothstep(0.06, -0.08, y);
          const kneeBehindAO = 1.0 - 0.28 * smoothstep(-0.34, -0.44, y) * smoothstep(0.0, 0.07, z);
          const sky = 0.86 + 0.14 * clamp01(ny * 0.5 + 0.5);
          return groinAO * kneeBehindAO * sky;
        },
        { uvScaleU: 1.8, uvScaleV: 2.0 }
      )
    ),

    // Sculpted angled BDU thigh cargo pocket molded with beveled flap
    cargoPocket: getSharedGeo('sol_v3_cargo_pocket', () => {
      const s = new THREE.Shape();
      s.moveTo(-0.056, -0.072);
      s.lineTo(0.056, -0.072);
      s.lineTo(0.06, 0.058);
      s.quadraticCurveTo(0, 0.074, -0.06, 0.058);
      s.closePath();
      return createCurvedExtrudedShape(
        s,
        {
          depth: 0.022,
          bevelEnabled: true,
          bevelThickness: 0.008,
          bevelSize: 0.008,
          bevelSegments: 2,
        },
        {
          rotateY: Math.PI / 2,
          uvScale: 3.0,
          aoFn: (x, y) => {
            const flapCrease = 1.0 - 0.24 * gauss(y, 0.032, 0.012);
            const bottom = 0.66 + 0.34 * smoothstep(-0.075, 0.02, y);
            return flapCrease * bottom;
          },
        }
      );
    }),

    // Sculpted anatomical calf & bloused combat trouser cuff
    shin: getSharedGeo('sol_v3_shin_anat', () =>
      buildSculptedTubeGrid(
        18,
        16,
        -0.31,
        0.045,
        (angle, v, out, isCenter, y) => {
          if (isCenter) {
            out.set(0, y, 0);
            return;
          }
          const sinA = Math.sin(angle);
          const cosA = Math.cos(angle);
          const back = Math.max(0, cosA);

          // Calf muscle (gastrocnemius) curve + bloused combat pant overhang at ankle collar
          const rBase = THREE.MathUtils.lerp(0.064, 0.076, smoothstep(0.0, 0.92, v));
          const calfSwell = gauss(v, 0.64, 0.22) * back * 0.019;
          const blouseOverhang = gauss(v, 0.14, 0.09) * 0.013;
          const crease = Math.sin(v * 24.0 + cosA * 2.5) * 0.0028 * smoothstep(0.06, 0.88, v);

          out.set(
            sinA * (rBase * 0.94 + blouseOverhang + crease),
            y,
            cosA * (rBase * 1.02 + calfSwell + blouseOverhang + crease)
          );
        },
        (x, y, z) => {
          // Baked AO behind knee & beneath bloused boot-cuff overhang
          const cuffAO = 0.62 + 0.38 * smoothstep(-0.31, -0.22, y);
          const kneeBackAO = 1.0 - 0.28 * smoothstep(-0.05, 0.04, y) * smoothstep(0.01, 0.07, z);
          return cuffAO * kneeBackAO;
        },
        { uvScaleU: 1.8, uvScaleV: 1.8 }
      )
    ),

    // Curved form-fitting tactical knee pad shell hugging the front (-Z) kneecap
    kneePad: getSharedGeo('sol_v3_kneepad', () => {
      const geo = buildSculptedSphere(
        14,
        10,
        (nx, ny, nz, out) => {
          const hexContour = 1.0 - 0.12 * Math.abs(ny) * Math.abs(nx);
          out.set(nx * 0.066 * hexContour, ny * 0.076 * hexContour, nz * 0.036);
        },
        (x, y, z, nx, ny, nz) => 0.66 + 0.34 * clamp01(-nz * 0.5 + 0.5),
        {
          phiStart: Math.PI * 1.05,
          phiLength: Math.PI * 0.9,
          thetaStart: Math.PI * 0.14,
          thetaLength: Math.PI * 0.72,
        }
      );
      return geo;
    }),

    kneeStrap: getSharedGeo('sol_v3_kneestrap', () => {
      const geo = new THREE.TorusGeometry(0.071, 0.0085, 6, 18);
      geo.rotateX(Math.PI / 2);
      geo.scale(0.96, 1.0, 1.06);
      bakeVertexAO(geo, () => 0.62);
      return geo;
    }),

    // Vertex-sculpted lace-up combat boot upper (ankle shaft + instep lace ridges + reinforced toe box + heel)
    bootUpper: getSharedGeo('sol_v3_boot_upper', () =>
      buildSculptedSphere(
        22,
        16,
        (nx, ny, nz, out) => {
          // Shift foot smoothly forward along -Z with raised ankle shaft (+Y) and contoured toe box (-Z, -Y)
          const isAnkle = smoothstep(0.05, 0.92, ny);
          const isFront = smoothstep(0.05, 0.92, -nz);
          const isBottom = smoothstep(0.1, -0.85, ny);

          let x = nx * THREE.MathUtils.lerp(0.064, 0.055, isAnkle);
          let y = ny * 0.088;
          let z = nz * THREE.MathUtils.lerp(0.112, 0.066, isAnkle) - 0.036 * (1.0 - isAnkle * 0.85);

          // Elongated ergonomic toe box & flat underfoot plane
          const toePush = isFront * isBottom * 0.052;
          z -= toePush;
          x *= 1.0 - 0.16 * isFront * isBottom;

          // Instep / lace tongue ridges along dorsal slope
          const laceZone =
            gauss(nx, 0, 0.38) * smoothstep(-0.15, 0.45, ny) * smoothstep(0.25, 0.85, -nz);
          const laceRibs = Math.sin(ny * 28.0 - nz * 24.0) * 0.0038 * laceZone;
          y += laceRibs;
          z -= laceRibs * 0.6;

          // Flatten bottom cleanly to meet lugged outsole
          if (y < -0.055) {
            y = -0.055 + (y + 0.055) * 0.18;
          }

          out.set(x, y, z);
        },
        (x, y) => {
          const ankleCollarAO = 0.65 + 0.35 * smoothstep(0.088, 0.01, y);
          const soleSeamAO = 0.64 + 0.36 * smoothstep(-0.06, -0.01, y);
          return ankleCollarAO * soleSeamAO;
        }
      )
    ),

    // Lugged contoured combat boot outsole flush at y = 0
    bootSole: getSharedGeo('sol_v3_boot_sole', () => {
      const s = new THREE.Shape();
      s.moveTo(-0.064, -0.072);
      s.lineTo(0.064, -0.072);
      s.quadraticCurveTo(0.072, 0.01, 0.068, 0.085);
      s.absarc(0, 0.085, 0.068, 0, Math.PI, false);
      s.quadraticCurveTo(-0.072, 0.01, -0.064, -0.072);
      const geo = createCurvedExtrudedShape(
        s,
        {
          depth: 0.024,
          bevelEnabled: true,
          bevelThickness: 0.006,
          bevelSize: 0.006,
          bevelSegments: 2,
        },
        {
          aoFn: (x, y, z) => 0.58 + 0.42 * smoothstep(-0.015, 0.015, z),
        }
      );
      geo.rotateX(-Math.PI / 2);
      return geo;
    }),

    // ---------------------------------------------------------------------
    // 7. SCULPTED GLOVED HAND & TACTICAL ARMBAND
    // ---------------------------------------------------------------------
    gloveHand: getSharedGeo('sol_v3_glove_hand', () =>
      buildSculptedSphere(
        14,
        10,
        (nx, ny, nz, out) => {
          // Ergonomic palm + knuckle ridge + curled finger cluster
          const front = Math.max(0, -nz);
          const knuckle = gauss(ny, 0.35, 0.25) * gauss(nz, -0.3, 0.35) * 0.006;
          out.set(nx * (0.042 - 0.006 * front), ny * 0.036 + knuckle, nz * 0.058);
        },
        (x, y, z, nx, ny) => 0.64 + 0.36 * clamp01(ny * 0.5 + 0.5)
      )
    ),

    tArmBand: getSharedGeo('sol_v3_t_armband', () => {
      const geo = new THREE.CylinderGeometry(0.066, 0.063, 0.082, 16);
      bakeVertexAO(geo, (x, y) => 0.76 + 0.24 * Math.cos(y * 30.0));
      return geo;
    }),

    // ---------------------------------------------------------------------
    // 8. SCULPTED SATCHEL C4, ALLY CHEVRON & CONTACT SHADOW
    // (All 21 third-person weapon meshes live in the shared weapon library below!)
    // ---------------------------------------------------------------------
    c4Satchel: getSharedGeo('sol_v3_c4_satchel', () => {
      const s = new THREE.Shape();
      s.moveTo(-0.102, -0.072);
      s.lineTo(0.102, -0.072);
      s.quadraticCurveTo(0.12, -0.068, 0.12, -0.052);
      s.lineTo(0.12, 0.052);
      s.quadraticCurveTo(0.12, 0.068, 0.102, 0.072);
      s.lineTo(-0.102, 0.072);
      s.quadraticCurveTo(-0.12, 0.068, -0.12, 0.052);
      s.lineTo(-0.12, -0.052);
      s.quadraticCurveTo(-0.12, -0.068, -0.102, -0.072);
      return createCurvedExtrudedShape(
        s,
        {
          depth: 0.078,
          bevelEnabled: true,
          bevelThickness: 0.016,
          bevelSize: 0.014,
          bevelSegments: 2,
        },
        {
          aoFn: (x, y) => 0.72 + 0.28 * smoothstep(-0.075, 0.05, y),
        }
      );
    }),

    allyChevron: getSharedGeo('sol_v3_ally_chevron', () => {
      const s = new THREE.Shape();
      s.moveTo(0, 0);
      s.lineTo(0.115, 0.095);
      s.lineTo(0.09, 0.125);
      s.lineTo(0, 0.048);
      s.lineTo(-0.09, 0.125);
      s.lineTo(-0.115, 0.095);
      s.closePath();
      return createCurvedExtrudedShape(s, {
        depth: 0.014,
        bevelEnabled: true,
        bevelThickness: 0.004,
        bevelSize: 0.004,
        bevelSegments: 2,
      });
    }),

    contactShadowDisc: getSharedGeo('sol_v3_contact_shadow', () => {
      const geo = new THREE.PlaneGeometry(0.92, 0.78);
      geo.rotateX(-Math.PI / 2);
      return geo;
    }),
  };
}

// =========================================================================
// Shared Third-Person Weapon Materials, Sculpted 21-Weapon Geometry Library
// & 5 Anatomical Arm Stances (Zero BoxGeometry, Zero Shader Recompiles!)
// =========================================================================

function registerSharedMat(mat) {
  SHARED_MAT_SET.add(mat);
  return mat;
}

function getSharedWeaponMaterials() {
  if (SHARED_WEAPON_MATS) {
    return SHARED_WEAPON_MATS;
  }
  SHARED_WEAPON_MATS = {
    gunSteel: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x353f4d,
        metalness: 0.8,
        roughness: 0.28,
        envMapIntensity: 1.35,
        vertexColors: true,
      })
    ),
    gunDarkPolymer: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e242d,
        metalness: 0.18,
        roughness: 0.62,
        envMapIntensity: 0.75,
        vertexColors: true,
      })
    ),
    gunAlloy: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x606d7e,
        metalness: 0.72,
        roughness: 0.32,
        envMapIntensity: 1.25,
        vertexColors: true,
      })
    ),
    gunBrushedSteel: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x9aa6b6,
        metalness: 0.86,
        roughness: 0.24,
        envMapIntensity: 1.5,
        vertexColors: true,
      })
    ),
    gunChrome: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xdce4ee,
        metalness: 0.92,
        roughness: 0.14,
        envMapIntensity: 1.8,
        vertexColors: true,
      })
    ),
    walnutWood: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x8f5429,
        metalness: 0.06,
        roughness: 0.56,
        envMapIntensity: 0.65,
        vertexColors: true,
      })
    ),
    awpOlive: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x495e37,
        metalness: 0.14,
        roughness: 0.58,
        envMapIntensity: 0.75,
        vertexColors: true,
      })
    ),
    scopeGlint: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x164c80,
        emissive: 0x2cb4ff,
        emissiveIntensity: 2.1,
        metalness: 0.85,
        roughness: 0.08,
        envMapIntensity: 1.85,
        vertexColors: true,
      })
    ),
    p90AmberMag: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xa67436,
        metalness: 0.14,
        roughness: 0.24,
        envMapIntensity: 1.1,
        transparent: true,
        opacity: 0.72,
        vertexColors: true,
      })
    ),
    brassDetail: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xcba64e,
        metalness: 0.82,
        roughness: 0.24,
        envMapIntensity: 1.4,
        vertexColors: true,
      })
    ),
    talonHandle: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x1a1f28,
        metalness: 0.22,
        roughness: 0.56,
        envMapIntensity: 0.8,
        vertexColors: true,
      })
    ),
    smokeBody: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x67727d,
        metalness: 0.45,
        roughness: 0.42,
        envMapIntensity: 0.95,
        vertexColors: true,
      })
    ),
    smokeBand: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x39a85a,
        metalness: 0.15,
        roughness: 0.5,
        vertexColors: true,
      })
    ),
    flashBody: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xcbd5df,
        metalness: 0.65,
        roughness: 0.3,
        envMapIntensity: 1.35,
        vertexColors: true,
      })
    ),
    flashBand: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x269aff,
        metalness: 0.2,
        roughness: 0.42,
        vertexColors: true,
      })
    ),
    heBody: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x455638,
        metalness: 0.34,
        roughness: 0.52,
        envMapIntensity: 0.8,
        vertexColors: true,
      })
    ),
    heBand: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xf2b534,
        metalness: 0.2,
        roughness: 0.44,
        vertexColors: true,
      })
    ),
    molotovGlass: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x865824,
        metalness: 0.1,
        roughness: 0.14,
        envMapIntensity: 1.5,
        transparent: true,
        opacity: 0.78,
        vertexColors: true,
      })
    ),
    molotovFuel: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xb8661e,
        metalness: 0.05,
        roughness: 0.3,
        vertexColors: true,
      })
    ),
    molotovRag: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9ccb2,
        metalness: 0.02,
        roughness: 0.9,
        vertexColors: true,
      })
    ),
    molotovFlameOuter: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xff6e18,
        emissive: 0xff5a08,
        emissiveIntensity: 3.1,
        roughness: 0.5,
        metalness: 0.0,
        vertexColors: true,
      })
    ),
    molotovFlameCore: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff0aa,
        emissive: 0xffdd55,
        emissiveIntensity: 4.2,
        roughness: 0.4,
        metalness: 0.0,
        vertexColors: true,
      })
    ),
    c4Brick: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xb59f6b,
        metalness: 0.05,
        roughness: 0.74,
        vertexColors: true,
      })
    ),
    c4Keypad: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x222830,
        metalness: 0.28,
        roughness: 0.52,
        vertexColors: true,
      })
    ),
    c4Screen: registerSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x1a3a22,
        emissive: 0x39ff68,
        emissiveIntensity: 1.55,
        roughness: 0.3,
        metalness: 0.1,
        vertexColors: true,
      })
    ),
  };
  return SHARED_WEAPON_MATS;
}

function makeWeaponExtrude(
  key,
  outlinePts,
  {
    depth = 0.04,
    bevelThickness = 0.007,
    bevelSize = 0.006,
    bevelSegments = 2,
    holes = null,
    rotateY = Math.PI / 2,
    aoMinY = -0.12,
    aoMaxY = 0.08,
  } = {}
) {
  return getSharedGeo(key, () => {
    const shape = new THREE.Shape();
    shape.moveTo(outlinePts[0][0], outlinePts[0][1]);
    for (let i = 1; i < outlinePts.length; i++) {
      shape.lineTo(outlinePts[i][0], outlinePts[i][1]);
    }
    shape.closePath();
    if (holes) {
      for (const holePts of holes) {
        const path = new THREE.Path();
        path.moveTo(holePts[0][0], holePts[0][1]);
        for (let i = 1; i < holePts.length; i++) {
          path.lineTo(holePts[i][0], holePts[i][1]);
        }
        path.closePath();
        shape.holes.push(path);
      }
    }
    return createCurvedExtrudedShape(
      shape,
      {
        depth,
        bevelEnabled: true,
        bevelThickness,
        bevelSize,
        bevelSegments,
      },
      {
        rotateY,
        aoFn: (x, y) => 0.64 + 0.36 * smoothstep(aoMinY, aoMaxY, y),
      }
    );
  });
}

function makeWeaponLatheForward(key, profilePts, segments = 12, aoVal = 0.88) {
  return getSharedGeo(key, () => {
    const geo = buildLatheProfile(profilePts, segments, () => aoVal);
    geo.rotateX(-Math.PI / 2);
    return geo;
  });
}

function makeWeaponLatheUp(key, profilePts, segments = 14, aoMinY = -0.08, aoMaxY = 0.08) {
  return getSharedGeo(key, () =>
    buildLatheProfile(profilePts, segments, (x, y) => 0.66 + 0.34 * smoothstep(aoMinY, aoMaxY, y))
  );
}

function makeWeaponCyl(key, rTop, rBot, len, segments = 10, rotateX = -Math.PI / 2, aoVal = 0.86) {
  return getSharedGeo(key, () => {
    const geo = new THREE.CylinderGeometry(rTop, rBot, len, segments);
    if (rotateX) {
      geo.rotateX(rotateX);
    }
    bakeVertexAO(geo, () => aoVal);
    return geo;
  });
}

function addWPart(group, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, castShadow = true) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = castShadow;
  m.receiveShadow = true;
  group.add(m);
  return m;
}

const ARM_L_SHOULDER = new THREE.Vector3(-0.228, 0.008, 0.004);
const ARM_R_SHOULDER = new THREE.Vector3(0.228, 0.008, 0.004);

const WEAPON_STANCE_POSES = {
  rifle: {
    lElbow: new THREE.Vector3(-0.158, -0.116, -0.222),
    lHand: new THREE.Vector3(0.105, -0.032, -0.495),
    rElbow: new THREE.Vector3(0.242, -0.128, -0.112),
    rHand: new THREE.Vector3(0.138, -0.068, -0.255),
    lGloveRot: [0, -0.52, 0],
    rGloveRot: [0, 0.25, 0],
    weaponPos: [0.135, -0.015, -0.35],
    weaponRot: [0, 0, 0],
  },
  pistol: {
    lElbow: new THREE.Vector3(-0.195, -0.085, -0.235),
    lHand: new THREE.Vector3(0.038, -0.036, -0.452),
    rElbow: new THREE.Vector3(0.215, -0.085, -0.225),
    rHand: new THREE.Vector3(0.062, -0.032, -0.445),
    lGloveRot: [0, -0.45, 0.12],
    rGloveRot: [0, 0.18, -0.08],
    weaponPos: [0.055, 0.015, -0.46],
    weaponRot: [0, 0, 0],
  },
  melee: {
    lElbow: new THREE.Vector3(-0.265, -0.145, -0.115),
    lHand: new THREE.Vector3(-0.125, -0.045, -0.295),
    rElbow: new THREE.Vector3(0.285, -0.125, -0.135),
    rHand: new THREE.Vector3(0.215, -0.025, -0.365),
    lGloveRot: [0.25, -0.65, 0.15],
    rGloveRot: [-0.2, 0.15, -0.25],
    weaponPos: [0.215, -0.02, -0.38],
    weaponRot: [0.12, -0.18, -0.22],
  },
  grenade: {
    lElbow: new THREE.Vector3(-0.215, -0.105, -0.165),
    lHand: new THREE.Vector3(-0.065, 0.015, -0.375),
    rElbow: new THREE.Vector3(0.335, -0.065, -0.115),
    rHand: new THREE.Vector3(0.265, 0.085, -0.255),
    lGloveRot: [-0.15, -0.35, 0],
    rGloveRot: [-0.45, 0.1, -0.15],
    weaponPos: [0.265, 0.098, -0.255],
    weaponRot: [0.08, 0, -0.12],
  },
  c4: {
    lElbow: new THREE.Vector3(-0.255, -0.145, -0.125),
    lHand: new THREE.Vector3(-0.118, -0.082, -0.335),
    rElbow: new THREE.Vector3(0.255, -0.145, -0.125),
    rHand: new THREE.Vector3(0.118, -0.082, -0.335),
    lGloveRot: [0.25, -0.75, 0.15],
    rGloveRot: [0.25, 0.75, -0.15],
    weaponPos: [0.0, -0.075, -0.35],
    weaponRot: [0.38, 0, 0],
  },
};

function buildGrenadeLeverAndRing(group, mats, topY, radius) {
  const leverGeo = getSharedGeo('tpw_nade_lever', () => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.024, 0),
      new THREE.Vector3(0.036, 0.022, 0),
      new THREE.Vector3(0.048, -0.015, 0),
      new THREE.Vector3(0.044, -0.075, 0),
    ]);
    const geo = new THREE.TubeGeometry(curve, 10, 0.006, 6, false);
    bakeVertexAO(geo, () => 0.85);
    return geo;
  });
  const ringGeo = getSharedGeo('tpw_nade_ring', () => {
    const geo = new THREE.TorusGeometry(0.015, 0.0032, 6, 14);
    bakeVertexAO(geo, () => 0.92);
    return geo;
  });
  addWPart(group, leverGeo, mats.gunAlloy, radius * 0.25, topY, 0);
  addWPart(group, ringGeo, mats.brassDetail, -radius * 0.72, topY + 0.014, 0, 0, Math.PI / 4, 0);
}

const THIRD_PERSON_WEAPON_SPECS = {
  // ======================== ASSAULT RIFLES ========================
  ak47: {
    stance: 'rifle',
    muzzlePos: [0, 0.024, -0.69],
    flashMode: 'normal',
    build(mats) {
      const g = new THREE.Group();
      // Oiled walnut angled stock
      const stockGeo = makeWeaponExtrude(
        'tpw_ak47_stock',
        [
          [-0.39, -0.088],
          [-0.39, 0.024],
          [-0.145, 0.046],
          [-0.145, -0.018],
        ],
        { depth: 0.038, bevelThickness: 0.008, bevelSize: 0.006 }
      );
      addWPart(g, stockGeo, mats.walnutWood);

      // Stamped steel receiver + angled dust cover + slant pistol grip
      const recGeo = makeWeaponExtrude(
        'tpw_ak47_rec',
        [
          [-0.155, -0.024],
          [-0.155, 0.052],
          [-0.115, 0.07],
          [0.145, 0.064],
          [0.165, 0.048],
          [0.165, -0.026],
          [-0.045, -0.032],
          [-0.085, -0.132],
          [-0.134, -0.122],
          [-0.112, -0.024],
        ],
        { depth: 0.044, bevelThickness: 0.008, bevelSize: 0.006 }
      );
      addWPart(g, recGeo, mats.gunSteel);

      // Sculpted walnut lower + upper handguard
      const hgGeo = makeWeaponExtrude(
        'tpw_ak47_hg',
        [
          [0.15, -0.018],
          [0.15, 0.054],
          [0.34, 0.05],
          [0.355, 0.012],
          [0.335, -0.016],
        ],
        { depth: 0.046, bevelThickness: 0.009, bevelSize: 0.007 }
      );
      addWPart(g, hgGeo, mats.walnutWood);

      // Angled gas tube + gas block above barrel
      const gasTubeGeo = makeWeaponCyl('tpw_ak47_gas', 0.011, 0.011, 0.24, 8, -Math.PI / 2, 0.82);
      addWPart(g, gasTubeGeo, mats.gunSteel, 0, 0.056, -0.28);
      const gasBlockGeo = makeWeaponExtrude(
        'tpw_ak47_gasblock',
        [
          [0.365, 0.015],
          [0.39, 0.064],
          [0.425, 0.062],
          [0.41, 0.015],
        ],
        { depth: 0.022, bevelThickness: 0.004, bevelSize: 0.003 }
      );
      addWPart(g, gasBlockGeo, mats.gunSteel);

      // Long barrel + front sight tower + slant brake
      const barrelGeo = makeWeaponLatheForward('tpw_ak47_barrel', [
        [0.001, 0.0],
        [0.017, 0.005],
        [0.015, 0.28],
        [0.022, 0.292],
        [0.022, 0.315],
        [0.014, 0.322],
        [0.014, 0.355],
        [0.018, 0.362],
        [0.018, 0.388],
        [0.001, 0.392],
      ]);
      addWPart(g, barrelGeo, mats.gunSteel, 0, 0.024, -0.295);
      const frontSightGeo = makeWeaponExtrude(
        'tpw_ak47_fsight',
        [
          [0.57, 0.022],
          [0.585, 0.086],
          [0.612, 0.086],
          [0.618, 0.022],
        ],
        { depth: 0.014, bevelThickness: 0.003, bevelSize: 0.002 }
      );
      addWPart(g, frontSightGeo, mats.gunSteel);

      // Iconic curved banana magazine
      const magGeo = getSharedGeo('tpw_ak47_mag', () => {
        const s = new THREE.Shape();
        s.moveTo(0.032, -0.022);
        s.lineTo(0.098, -0.022);
        s.quadraticCurveTo(0.132, -0.125, 0.196, -0.214);
        s.lineTo(0.138, -0.238);
        s.quadraticCurveTo(0.075, -0.142, 0.032, -0.022);
        return createCurvedExtrudedShape(
          s,
          {
            depth: 0.028,
            bevelEnabled: true,
            bevelThickness: 0.005,
            bevelSize: 0.004,
            bevelSegments: 2,
          },
          { rotateY: Math.PI / 2, aoFn: (x, y) => 0.64 + 0.36 * smoothstep(-0.02, -0.16, y) }
        );
      });
      addWPart(g, magGeo, mats.gunDarkPolymer);
      return g;
    },
  },

  m4a4: {
    stance: 'rifle',
    muzzlePos: [0, 0.024, -0.685],
    flashMode: 'normal',
    build(mats) {
      const g = new THREE.Group();
      // Collapsible tactical crane stock + flat-top receiver + pistol grip
      const bodyGeo = makeWeaponExtrude(
        'tpw_m4a4_body',
        [
          [-0.365, -0.072],
          [-0.365, 0.048],
          [-0.2, 0.044],
          [-0.145, 0.062],
          [0.185, 0.062],
          [0.185, -0.022],
          [0.115, -0.034],
          [-0.035, -0.034],
          [-0.068, -0.128],
          [-0.116, -0.12],
          [-0.096, -0.022],
          [-0.195, -0.012],
          [-0.265, -0.072],
        ],
        { depth: 0.044, bevelThickness: 0.008, bevelSize: 0.006 }
      );
      addWPart(g, bodyGeo, mats.gunSteel);

      // Top tactical optic + rail mount
      const opticMountGeo = makeWeaponExtrude(
        'tpw_m4a4_optic',
        [
          [-0.075, 0.058],
          [-0.055, 0.11],
          [0.065, 0.11],
          [0.085, 0.058],
        ],
        { depth: 0.032, bevelThickness: 0.005, bevelSize: 0.004 }
      );
      addWPart(g, opticMountGeo, mats.gunDarkPolymer);
      const opticLensGeo = makeWeaponCyl(
        'tpw_m4a4_lens',
        0.016,
        0.016,
        0.085,
        10,
        -Math.PI / 2,
        0.9
      );
      addWPart(g, opticLensGeo, mats.gunAlloy, 0, 0.094, -0.008);

      // Quad-rail tactical handguard
      const hgGeo = getSharedGeo('tpw_m4a4_hg', () => {
        const geo = new THREE.CapsuleGeometry(0.034, 0.21, 6, 12);
        geo.rotateX(Math.PI / 2);
        geo.scale(0.9, 1.05, 1.0);
        bakeVertexAO(geo, (x, y) => 0.7 + 0.3 * smoothstep(-0.035, 0.03, y));
        return geo;
      });
      addWPart(g, hgGeo, mats.gunDarkPolymer, 0, 0.022, -0.285);

      // Carbine barrel + front A-frame sight post + birdcage flash hider
      const barrelGeo = makeWeaponLatheForward('tpw_m4a4_barrel', [
        [0.001, 0.0],
        [0.018, 0.006],
        [0.016, 0.26],
        [0.022, 0.27],
        [0.022, 0.295],
        [0.014, 0.305],
        [0.014, 0.42],
        [0.02, 0.43],
        [0.02, 0.475],
        [0.001, 0.48],
      ]);
      addWPart(g, barrelGeo, mats.gunSteel, 0, 0.024, -0.2);
      const aSightGeo = makeWeaponExtrude(
        'tpw_m4a4_asight',
        [
          [0.45, 0.022],
          [0.47, 0.095],
          [0.5, 0.095],
          [0.515, 0.022],
        ],
        { depth: 0.014, bevelThickness: 0.003, bevelSize: 0.002 }
      );
      addWPart(g, aSightGeo, mats.gunDarkPolymer);

      // Curved STANAG rifle magazine
      const magGeo = makeWeaponExtrude(
        'tpw_m4a4_mag',
        [
          [0.04, -0.022],
          [0.106, -0.022],
          [0.128, -0.192],
          [0.062, -0.202],
        ],
        { depth: 0.028, bevelThickness: 0.005, bevelSize: 0.004 }
      );
      addWPart(g, magGeo, mats.gunAlloy);
      return g;
    },
  },

  m4a1s: {
    stance: 'rifle',
    muzzlePos: [0, 0.024, -0.805],
    flashMode: 'suppressed',
    build(mats) {
      const g = new THREE.Group();
      // Sleek matte dark carbine receiver, collapsible stock & low carry rail
      const bodyGeo = makeWeaponExtrude(
        'tpw_m4a1s_body',
        [
          [-0.355, -0.068],
          [-0.355, 0.046],
          [-0.19, 0.042],
          [-0.14, 0.06],
          [-0.08, 0.094],
          [0.09, 0.094],
          [0.125, 0.06],
          [0.18, 0.058],
          [0.18, -0.022],
          [0.11, -0.032],
          [-0.035, -0.032],
          [-0.068, -0.126],
          [-0.114, -0.118],
          [-0.094, -0.02],
          [-0.19, -0.012],
          [-0.26, -0.068],
        ],
        {
          depth: 0.042,
          bevelThickness: 0.007,
          bevelSize: 0.005,
          holes: [
            [
              [-0.055, 0.064],
              [0.065, 0.064],
              [0.052, 0.08],
              [-0.045, 0.08],
            ],
          ],
        }
      );
      addWPart(g, bodyGeo, mats.gunDarkPolymer);

      // Ribbed cylindrical tactical handguard
      const hgGeo = makeWeaponLatheForward('tpw_m4a1s_hg', [
        [0.001, 0.0],
        [0.031, 0.01],
        [0.029, 0.05],
        [0.032, 0.06],
        [0.029, 0.11],
        [0.032, 0.12],
        [0.029, 0.17],
        [0.032, 0.18],
        [0.028, 0.22],
        [0.001, 0.225],
      ]);
      addWPart(g, hgGeo, mats.gunSteel, 0, 0.024, -0.17);

      // Exposed barrel + front sight
      const barrelGeo = makeWeaponCyl(
        'tpw_m4a1s_barrel',
        0.013,
        0.015,
        0.12,
        10,
        -Math.PI / 2,
        0.86
      );
      addWPart(g, barrelGeo, mats.gunSteel, 0, 0.024, -0.43);

      // Prominent long matte cylindrical suppressor!
      const suppGeo = makeWeaponLatheForward(
        'tpw_m4a1s_supp',
        [
          [0.001, 0.0],
          [0.018, 0.005],
          [0.025, 0.02],
          [0.025, 0.305],
          [0.023, 0.325],
          [0.012, 0.33],
          [0.001, 0.326],
        ],
        14,
        0.8
      );
      addWPart(g, suppGeo, mats.gunDarkPolymer, 0, 0.024, -0.47);

      // Compact straight 20-round magazine
      const magGeo = makeWeaponExtrude(
        'tpw_m4a1s_mag',
        [
          [0.042, -0.022],
          [0.102, -0.022],
          [0.108, -0.148],
          [0.048, -0.154],
        ],
        { depth: 0.026, bevelThickness: 0.005, bevelSize: 0.004 }
      );
      addWPart(g, magGeo, mats.gunSteel);
      return g;
    },
  },

  famas: {
    stance: 'rifle',
    muzzlePos: [0, 0.026, -0.495],
    flashMode: 'normal',
    build(mats) {
      const g = new THREE.Group();
      // Distinctive compact bullpup chassis with prominent open top carry-handle arch!
      const bodyGeo = makeWeaponExtrude(
        'tpw_famas_body',
        [
          [-0.31, -0.075],
          [-0.31, 0.056],
          [-0.22, 0.058],
          [-0.185, 0.126],
          [0.135, 0.126],
          [0.175, 0.058],
          [0.21, 0.054],
          [0.21, -0.018],
          [0.065, -0.022],
          [0.045, -0.115],
          [-0.075, -0.125],
          [-0.115, -0.118],
          [-0.095, -0.024],
          [-0.24, -0.028],
          [-0.27, -0.075],
        ],
        {
          depth: 0.046,
          bevelThickness: 0.007,
          bevelSize: 0.005,
          holes: [
            // Open carry-handle arch cutout
            [
              [-0.155, 0.064],
              [0.115, 0.064],
              [0.1, 0.102],
              [-0.14, 0.102],
            ],
            // Full-hand bullpup trigger guard opening
            [
              [-0.068, -0.092],
              [0.024, -0.092],
              [0.032, -0.032],
              [-0.062, -0.032],
            ],
          ],
        }
      );
      addWPart(g, bodyGeo, mats.gunDarkPolymer);

      // Metallic side bipod ribs & top rail accent
      const railGeo = makeWeaponCyl('tpw_famas_rib', 0.007, 0.007, 0.28, 8, -Math.PI / 2, 0.88);
      addWPart(g, railGeo, mats.gunAlloy, 0.026, 0.038, -0.06);
      addWPart(g, railGeo, mats.gunAlloy, -0.026, 0.038, -0.06);

      // Stubby forward bullpup barrel
      const barrelGeo = makeWeaponLatheForward('tpw_famas_barrel', [
        [0.001, 0.0],
        [0.017, 0.005],
        [0.015, 0.22],
        [0.021, 0.232],
        [0.021, 0.275],
        [0.001, 0.28],
      ]);
      addWPart(g, barrelGeo, mats.gunSteel, 0, 0.026, -0.205);

      // Rear bullpup magazine behind pistol grip!
      const rearMagGeo = makeWeaponExtrude(
        'tpw_famas_mag',
        [
          [-0.225, -0.022],
          [-0.16, -0.022],
          [-0.152, -0.185],
          [-0.218, -0.19],
        ],
        { depth: 0.028, bevelThickness: 0.005, bevelSize: 0.004 }
      );
      addWPart(g, rearMagGeo, mats.gunAlloy);
      return g;
    },
  },

  galil: {
    stance: 'rifle',
    muzzlePos: [0, 0.024, -0.665],
    flashMode: 'normal',
    build(mats) {
      const g = new THREE.Group();
      // Rugged rifle with skeletonized folding buttstock + angled charging profile
      const bodyGeo = makeWeaponExtrude(
        'tpw_galil_body',
        [
          [-0.365, -0.072],
          [-0.365, 0.034],
          [-0.15, 0.05],
          [-0.11, 0.076],
          [0.04, 0.074],
          [0.14, 0.06],
          [0.16, -0.022],
          [-0.04, -0.03],
          [-0.082, -0.128],
          [-0.13, -0.12],
          [-0.108, -0.022],
          [-0.16, -0.018],
        ],
        {
          depth: 0.042,
          bevelThickness: 0.007,
          bevelSize: 0.005,
          holes: [
            [
              [-0.325, -0.046],
              [-0.182, -0.004],
              [-0.182, 0.022],
              [-0.325, 0.012],
            ],
          ],
        }
      );
      addWPart(g, bodyGeo, mats.gunSteel);

      // Chunky dark polymer handguard with top gas rib
      const hgGeo = makeWeaponExtrude(
        'tpw_galil_hg',
        [
          [0.145, -0.022],
          [0.145, 0.058],
          [0.355, 0.052],
          [0.365, -0.008],
          [0.335, -0.022],
        ],
        { depth: 0.048, bevelThickness: 0.009, bevelSize: 0.006 }
      );
      addWPart(g, hgGeo, mats.gunDarkPolymer);

      // Heavy rifle barrel + gas block + muzzle brake
      const barrelGeo = makeWeaponLatheForward('tpw_galil_barrel', [
        [0.001, 0.0],
        [0.018, 0.005],
        [0.016, 0.24],
        [0.023, 0.252],
        [0.023, 0.275],
        [0.015, 0.285],
        [0.015, 0.34],
        [0.021, 0.35],
        [0.021, 0.39],
        [0.001, 0.395],
      ]);
      addWPart(g, barrelGeo, mats.gunSteel, 0, 0.024, -0.265);

      // Extended 35-round magazine
      const extMagGeo = makeWeaponExtrude(
        'tpw_galil_mag',
        [
          [0.032, -0.022],
          [0.098, -0.022],
          [0.146, -0.242],
          [0.082, -0.254],
        ],
        { depth: 0.028, bevelThickness: 0.005, bevelSize: 0.004 }
      );
      addWPart(g, extMagGeo, mats.gunDarkPolymer);
      return g;
    },
  },

  // ======================== SNIPERS ========================
  awp: {
    stance: 'rifle',
    muzzlePos: [0, 0.036, -0.985],
    flashMode: 'heavy',
    build(mats) {
      const g = new THREE.Group();
      // Unmistakable long olive-green thumbhole sniper rifle chassis!
      const chassisGeo = makeWeaponExtrude(
        'tpw_awp_chassis',
        [
          [-0.405, -0.092],
          [-0.405, 0.044],
          [-0.29, 0.056],
          [-0.18, 0.044],
          [0.345, 0.042],
          [0.36, 0.014],
          [0.335, -0.022],
          [0.06, -0.028],
          [-0.04, -0.034],
          [-0.08, -0.118],
          [-0.155, -0.115],
          [-0.24, -0.092],
        ],
        {
          depth: 0.048,
          bevelThickness: 0.009,
          bevelSize: 0.006,
          holes: [
            // Signature thumbhole cutout!
            [
              [-0.325, -0.064],
              [-0.165, -0.072],
              [-0.155, 0.012],
              [-0.315, 0.016],
            ],
          ],
        }
      );
      addWPart(g, chassisGeo, mats.awpOlive);

      // Steel precision bolt-action receiver + bolt handle knob
      const recGeo = makeWeaponExtrude(
        'tpw_awp_rec',
        [
          [-0.145, 0.026],
          [-0.145, 0.068],
          [0.185, 0.068],
          [0.185, 0.026],
        ],
        { depth: 0.042, bevelThickness: 0.006, bevelSize: 0.005 }
      );
      addWPart(g, recGeo, mats.gunSteel);
      const boltKnobGeo = getSharedGeo('tpw_bolt_knob', () => {
        const geo = new THREE.SphereGeometry(0.015, 8, 6);
        bakeVertexAO(geo, () => 0.9);
        return geo;
      });
      addWPart(g, boltKnobGeo, mats.gunAlloy, 0.042, 0.042, 0.075);

      // Extra-long fluted sniper barrel + bold fluted muzzle brake!
      const barrelGeo = makeWeaponLatheForward(
        'tpw_awp_barrel',
        [
          [0.001, 0.0],
          [0.022, 0.008],
          [0.02, 0.34],
          [0.018, 0.56],
          [0.028, 0.572],
          [0.028, 0.595],
          [0.021, 0.6],
          [0.028, 0.608],
          [0.028, 0.635],
          [0.021, 0.642],
          [0.028, 0.65],
          [0.028, 0.675],
          [0.001, 0.68],
        ],
        12,
        0.88
      );
      addWPart(g, barrelGeo, mats.gunSteel, 0, 0.036, -0.295);

      // Prominent telescopic sniper scope on dual ring mounts!
      const scopeGeo = makeWeaponLatheForward(
        'tpw_awp_scope',
        [
          [0.001, 0.0],
          [0.023, 0.004],
          [0.023, 0.065],
          [0.016, 0.088],
          [0.016, 0.245],
          [0.031, 0.288],
          [0.031, 0.375],
          [0.027, 0.382],
          [0.001, 0.376],
        ],
        14,
        0.84
      );
      addWPart(g, scopeGeo, mats.gunDarkPolymer, 0, 0.118, 0.105);

      const ringGeo = makeWeaponCyl('tpw_scope_ring', 0.016, 0.016, 0.044, 8, 0, 0.78);
      addWPart(g, ringGeo, mats.gunSteel, 0, 0.086, 0.01);
      addWPart(g, ringGeo, mats.gunSteel, 0, 0.086, -0.12);

      // Glowing blue ocular & objective sniper scope glint lenses!
      const objLensGeo = makeWeaponCyl(
        'tpw_awp_obj_lens',
        0.027,
        0.027,
        0.008,
        12,
        -Math.PI / 2,
        1.0
      );
      addWPart(g, objLensGeo, mats.scopeGlint, 0, 0.118, -0.276, 0, 0, 0, false);
      const ocuLensGeo = makeWeaponCyl(
        'tpw_awp_ocu_lens',
        0.019,
        0.019,
        0.008,
        12,
        -Math.PI / 2,
        1.0
      );
      addWPart(g, ocuLensGeo, mats.scopeGlint, 0, 0.118, 0.106, 0, 0, 0, false);

      // Compact .338 magazine
      const magGeo = makeWeaponExtrude(
        'tpw_awp_mag',
        [
          [0.02, -0.022],
          [0.108, -0.022],
          [0.108, -0.118],
          [0.02, -0.118],
        ],
        { depth: 0.03, bevelThickness: 0.005, bevelSize: 0.004 }
      );
      addWPart(g, magGeo, mats.gunDarkPolymer);
      return g;
    },
  },

  ssg08: {
    stance: 'rifle',
    muzzlePos: [0, 0.034, -0.865],
    flashMode: 'heavy',
    build(mats) {
      const g = new THREE.Group();
      // Sleek slate-grey lightweight bolt-action rifle chassis
      const chassisGeo = makeWeaponExtrude(
        'tpw_ssg08_chassis',
        [
          [-0.375, -0.078],
          [-0.375, 0.032],
          [-0.22, 0.044],
          [0.275, 0.04],
          [0.295, 0.014],
          [0.27, -0.016],
          [-0.035, -0.024],
          [-0.078, -0.112],
          [-0.125, -0.104],
          [-0.112, -0.022],
          [-0.21, -0.028],
        ],
        { depth: 0.04, bevelThickness: 0.008, bevelSize: 0.005 }
      );
      addWPart(g, chassisGeo, mats.gunAlloy);

      // Slim bolt-action receiver & bolt knob
      const recGeo = makeWeaponExtrude(
        'tpw_ssg08_rec',
        [
          [-0.125, 0.024],
          [-0.125, 0.062],
          [0.165, 0.062],
          [0.165, 0.024],
        ],
        { depth: 0.036, bevelThickness: 0.005, bevelSize: 0.004 }
      );
      addWPart(g, recGeo, mats.gunDarkPolymer);
      const boltKnobGeo = getSharedGeo('tpw_bolt_knob', () => {
        const geo = new THREE.SphereGeometry(0.015, 8, 6);
        bakeVertexAO(geo, () => 0.9);
        return geo;
      });
      addWPart(g, boltKnobGeo, mats.gunBrushedSteel, 0.038, 0.038, 0.06);

      // Long slender lightweight sniper barrel
      const barrelGeo = makeWeaponLatheForward('tpw_ssg08_barrel', [
        [0.001, 0.0],
        [0.018, 0.006],
        [0.014, 0.56],
        [0.018, 0.575],
        [0.018, 0.6],
        [0.001, 0.605],
      ]);
      addWPart(g, barrelGeo, mats.gunSteel, 0, 0.034, -0.255);

      // Slender mounted sniper scope with glowing blue glint
      const scopeGeo = makeWeaponLatheForward(
        'tpw_ssg08_scope',
        [
          [0.001, 0.0],
          [0.02, 0.004],
          [0.02, 0.055],
          [0.014, 0.075],
          [0.014, 0.215],
          [0.026, 0.255],
          [0.026, 0.325],
          [0.001, 0.328],
        ],
        12,
        0.84
      );
      addWPart(g, scopeGeo, mats.gunDarkPolymer, 0, 0.108, 0.09);
      const ringGeo = makeWeaponCyl('tpw_scope_ring', 0.016, 0.016, 0.044, 8, 0, 0.78);
      addWPart(g, ringGeo, mats.gunAlloy, 0, 0.08, 0.01);
      addWPart(g, ringGeo, mats.gunAlloy, 0, 0.08, -0.105);

      const objLensGeo = makeWeaponCyl(
        'tpw_ssg08_obj_lens',
        0.022,
        0.022,
        0.007,
        12,
        -Math.PI / 2,
        1.0
      );
      addWPart(g, objLensGeo, mats.scopeGlint, 0, 0.108, -0.237, 0, 0, 0, false);
      const ocuLensGeo = makeWeaponCyl(
        'tpw_ssg08_ocu_lens',
        0.017,
        0.017,
        0.007,
        12,
        -Math.PI / 2,
        1.0
      );
      addWPart(g, ocuLensGeo, mats.scopeGlint, 0, 0.108, 0.091, 0, 0, 0, false);

      return g;
    },
  },

  // ======================== SMGs & SHOTGUN ========================
  mp9: {
    stance: 'rifle',
    muzzlePos: [0, 0.028, -0.335],
    flashMode: 'compact',
    build(mats) {
      const g = new THREE.Group();
      // Compact tactical SMG receiver + folded rear stock + integrated front vertical foregrip
      const bodyGeo = makeWeaponExtrude(
        'tpw_mp9_body',
        [
          [-0.22, -0.026],
          [-0.22, 0.048],
          [-0.125, 0.056],
          [0.195, 0.056],
          [0.195, -0.018],
          [0.162, -0.024],
          [0.148, -0.118],
          [0.108, -0.116],
          [0.115, -0.024],
          [-0.015, -0.024],
          [-0.042, -0.122],
          [-0.092, -0.118],
          [-0.082, -0.022],
        ],
        { depth: 0.042, bevelThickness: 0.007, bevelSize: 0.005 }
      );
      addWPart(g, bodyGeo, mats.gunDarkPolymer);

      // Metallic upper shroud & rail + folded side-stock strut
      const upperGeo = makeWeaponExtrude(
        'tpw_mp9_upper',
        [
          [-0.11, 0.042],
          [-0.11, 0.072],
          [0.18, 0.072],
          [0.18, 0.042],
        ],
        { depth: 0.036, bevelThickness: 0.005, bevelSize: 0.004 }
      );
      addWPart(g, upperGeo, mats.gunAlloy);
      const foldedStockGeo = makeWeaponCyl(
        'tpw_mp9_fold',
        0.008,
        0.008,
        0.24,
        8,
        -Math.PI / 2,
        0.8
      );
      addWPart(g, foldedStockGeo, mats.gunSteel, 0.029, 0.024, 0.04);

      // Stubby SMG barrel
      const barrelGeo = makeWeaponLatheForward('tpw_mp9_barrel', [
        [0.001, 0.0],
        [0.016, 0.005],
        [0.016, 0.11],
        [0.021, 0.12],
        [0.021, 0.14],
        [0.001, 0.142],
      ]);
      addWPart(g, barrelGeo, mats.gunSteel, 0, 0.028, -0.185);

      // Extended vertical grip magazine
      const magGeo = makeWeaponExtrude(
        'tpw_mp9_mag',
        [
          [-0.085, -0.06],
          [-0.042, -0.06],
          [-0.018, -0.252],
          [-0.062, -0.258],
        ],
        { depth: 0.024, bevelThickness: 0.004, bevelSize: 0.003 }
      );
      addWPart(g, magGeo, mats.gunDarkPolymer);
      return g;
    },
  },

  mac10: {
    stance: 'rifle',
    muzzlePos: [0, 0.026, -0.268],
    flashMode: 'compact',
    build(mats) {
      const g = new THREE.Group();
      // Compact stubby stamped-steel machine pistol body + retracted wire rear loop
      const bodyGeo = makeWeaponExtrude(
        'tpw_mac10_body',
        [
          [-0.195, -0.015],
          [-0.195, 0.042],
          [-0.125, 0.042],
          [-0.12, 0.074],
          [0.145, 0.074],
          [0.145, -0.022],
          [0.01, -0.024],
          [-0.02, -0.116],
          [-0.078, -0.116],
          [-0.085, -0.02],
          [-0.13, -0.015],
        ],
        { depth: 0.046, bevelThickness: 0.007, bevelSize: 0.005 }
      );
      addWPart(g, bodyGeo, mats.gunSteel);

      // Front strap/foregrip lug for support hand
      const strapGeo = makeWeaponExtrude(
        'tpw_mac10_strap',
        [
          [0.095, -0.02],
          [0.142, -0.02],
          [0.132, -0.102],
          [0.088, -0.098],
        ],
        { depth: 0.026, bevelThickness: 0.005, bevelSize: 0.004 }
      );
      addWPart(g, strapGeo, mats.gunDarkPolymer);

      // Thick stubby threaded barrel
      const barrelGeo = makeWeaponLatheForward('tpw_mac10_barrel', [
        [0.001, 0.0],
        [0.019, 0.005],
        [0.019, 0.105],
        [0.015, 0.115],
        [0.001, 0.118],
      ]);
      addWPart(g, barrelGeo, mats.gunDarkPolymer, 0, 0.026, -0.14);

      // Long unmistakable vertical stick magazine!
      const magGeo = makeWeaponExtrude(
        'tpw_mac10_mag',
        [
          [-0.072, -0.08],
          [-0.026, -0.08],
          [-0.005, -0.278],
          [-0.052, -0.282],
        ],
        { depth: 0.026, bevelThickness: 0.004, bevelSize: 0.003 }
      );
      addWPart(g, magGeo, mats.gunSteel);
      return g;
    },
  },

  p90: {
    stance: 'rifle',
    muzzlePos: [0, 0.022, -0.32],
    flashMode: 'compact',
    build(mats) {
      const g = new THREE.Group();
      // Unmistakable futuristic bullpup PDW frame with dual thumbhole cutouts!
      const bodyGeo = makeWeaponExtrude(
        'tpw_p90_body',
        [
          [-0.295, -0.088],
          [-0.295, 0.062],
          [0.155, 0.062],
          [0.215, 0.044],
          [0.215, -0.052],
          [0.165, -0.09],
          [-0.25, -0.092],
        ],
        {
          depth: 0.048,
          bevelThickness: 0.008,
          bevelSize: 0.006,
          holes: [
            // Rear ergonomic thumbhole
            [
              [-0.23, -0.062],
              [-0.105, -0.062],
              [-0.105, 0.014],
              [-0.225, 0.014],
            ],
            // Front bullpup trigger/foregrip cutout
            [
              [-0.04, -0.062],
              [0.09, -0.062],
              [0.1, 0.016],
              [-0.03, 0.016],
            ],
          ],
        }
      );
      addWPart(g, bodyGeo, mats.gunDarkPolymer);

      // Translucent amber horizontal 50-round top magazine!
      const topMagGeo = makeWeaponExtrude(
        'tpw_p90_topmag',
        [
          [-0.225, 0.056],
          [-0.225, 0.094],
          [0.135, 0.094],
          [0.145, 0.056],
        ],
        { depth: 0.046, bevelThickness: 0.006, bevelSize: 0.005 }
      );
      addWPart(g, topMagGeo, mats.p90AmberMag);

      // Subtle brass ammunition strip gleaming inside the translucent top magazine
      const ammoStripGeo = makeWeaponCyl('tpw_p90_ammo', 0.011, 0.011, 0.28, 8, -Math.PI / 2, 0.94);
      addWPart(g, ammoStripGeo, mats.brassDetail, 0, 0.075, 0.04, 0, 0, 0, false);

      // Elevated front reflex optic bridge
      const bridgeGeo = makeWeaponExtrude(
        'tpw_p90_bridge',
        [
          [0.125, 0.054],
          [0.145, 0.114],
          [0.215, 0.114],
          [0.225, 0.048],
        ],
        { depth: 0.036, bevelThickness: 0.005, bevelSize: 0.004 }
      );
      addWPart(g, bridgeGeo, mats.gunSteel);

      // Recessed compact muzzle
      const barrelGeo = makeWeaponLatheForward('tpw_p90_barrel', [
        [0.001, 0.0],
        [0.017, 0.005],
        [0.016, 0.095],
        [0.02, 0.105],
        [0.001, 0.11],
      ]);
      addWPart(g, barrelGeo, mats.gunSteel, 0, 0.022, -0.205);
      return g;
    },
  },

  nova: {
    stance: 'rifle',
    muzzlePos: [0, 0.038, -0.775],
    flashMode: 'heavy',
    build(mats) {
      const g = new THREE.Group();
      // Classic oiled walnut shotgun full stock & swept wrist grip
      const stockGeo = makeWeaponExtrude(
        'tpw_nova_stock',
        [
          [-0.395, -0.098],
          [-0.395, 0.018],
          [-0.135, 0.034],
          [-0.06, 0.042],
          [-0.06, -0.014],
          [-0.145, -0.038],
        ],
        { depth: 0.04, bevelThickness: 0.009, bevelSize: 0.006 }
      );
      addWPart(g, stockGeo, mats.walnutWood);

      // Contoured blued steel shotgun receiver
      const recGeo = makeWeaponExtrude(
        'tpw_nova_rec',
        [
          [-0.075, -0.02],
          [-0.075, 0.058],
          [0.165, 0.058],
          [0.175, -0.016],
        ],
        { depth: 0.044, bevelThickness: 0.008, bevelSize: 0.006 }
      );
      addWPart(g, recGeo, mats.gunSteel);

      // Long upper 12-gauge barrel
      const barrelGeo = makeWeaponLatheForward('tpw_nova_barrel', [
        [0.001, 0.0],
        [0.02, 0.006],
        [0.019, 0.6],
        [0.021, 0.612],
        [0.001, 0.615],
      ]);
      addWPart(g, barrelGeo, mats.gunSteel, 0, 0.04, -0.15);

      // Under-barrel tubular magazine + knurled end cap
      const tubeGeo = makeWeaponLatheForward('tpw_nova_tube', [
        [0.001, 0.0],
        [0.018, 0.005],
        [0.018, 0.495],
        [0.022, 0.505],
        [0.022, 0.525],
        [0.001, 0.53],
      ]);
      addWPart(g, tubeGeo, mats.gunDarkPolymer, 0, 0.008, -0.15);

      // Chunky ribbed walnut pump-action forend!
      const pumpGeo = makeWeaponLatheForward(
        'tpw_nova_pump',
        [
          [0.018, 0.0],
          [0.032, 0.014],
          [0.034, 0.035],
          [0.029, 0.05],
          [0.034, 0.068],
          [0.029, 0.085],
          [0.034, 0.105],
          [0.029, 0.122],
          [0.034, 0.142],
          [0.029, 0.16],
          [0.034, 0.18],
          [0.031, 0.215],
          [0.018, 0.232],
        ],
        12,
        0.84
      );
      addWPart(g, pumpGeo, mats.walnutWood, 0, 0.006, -0.245);
      return g;
    },
  },

  // ======================== PISTOLS ========================
  usps: {
    stance: 'pistol',
    muzzlePos: [0, 0.038, -0.398],
    flashMode: 'suppressed',
    build(mats) {
      const g = new THREE.Group();
      // Compact dark tactical pistol frame + grip
      const frameGeo = makeWeaponExtrude(
        'tpw_usps_frame',
        [
          [-0.072, -0.118],
          [-0.015, -0.112],
          [0.012, -0.024],
          [0.088, -0.026],
          [0.102, 0.002],
          [0.165, 0.002],
          [0.165, 0.024],
          [-0.062, 0.024],
          [-0.052, -0.016],
        ],
        { depth: 0.032, bevelThickness: 0.005, bevelSize: 0.004 }
      );
      addWPart(g, frameGeo, mats.gunDarkPolymer);

      // Matte gunmetal tactical slide
      const slideGeo = makeWeaponExtrude(
        'tpw_usps_slide',
        [
          [-0.064, 0.018],
          [-0.064, 0.058],
          [0.174, 0.058],
          [0.174, 0.018],
        ],
        { depth: 0.03, bevelThickness: 0.005, bevelSize: 0.004 }
      );
      addWPart(g, slideGeo, mats.gunSteel);

      // Prominent long matte cylindrical pistol suppressor!
      const suppGeo = makeWeaponLatheForward(
        'tpw_usps_supp',
        [
          [0.001, 0.0],
          [0.014, 0.004],
          [0.0195, 0.016],
          [0.0195, 0.212],
          [0.017, 0.222],
          [0.001, 0.22],
        ],
        14,
        0.8
      );
      addWPart(g, suppGeo, mats.gunDarkPolymer, 0, 0.038, -0.168);
      return g;
    },
  },

  glock: {
    stance: 'pistol',
    muzzlePos: [0, 0.036, -0.195],
    flashMode: 'compact',
    build(mats) {
      const g = new THREE.Group();
      // Sleek all-black polymer frame & raked grip
      const frameGeo = makeWeaponExtrude(
        'tpw_glock_frame',
        [
          [-0.078, -0.114],
          [-0.02, -0.106],
          [0.012, -0.022],
          [0.086, -0.022],
          [0.098, 0.002],
          [0.158, 0.002],
          [0.158, 0.022],
          [-0.058, 0.022],
          [-0.05, -0.015],
        ],
        { depth: 0.032, bevelThickness: 0.005, bevelSize: 0.004 }
      );
      addWPart(g, frameGeo, mats.gunDarkPolymer);

      // Sleek flat-top beveled black tactical slide
      const slideGeo = makeWeaponExtrude(
        'tpw_glock_slide',
        [
          [-0.062, 0.018],
          [-0.062, 0.055],
          [0.168, 0.055],
          [0.168, 0.018],
        ],
        { depth: 0.03, bevelThickness: 0.005, bevelSize: 0.004 }
      );
      addWPart(g, slideGeo, mats.gunSteel);

      const crownGeo = makeWeaponCyl('tpw_glock_crown', 0.011, 0.011, 0.032, 8, -Math.PI / 2, 0.88);
      addWPart(g, crownGeo, mats.gunAlloy, 0, 0.036, -0.168);
      return g;
    },
  },

  p250: {
    stance: 'pistol',
    muzzlePos: [0, 0.036, -0.192],
    flashMode: 'compact',
    build(mats) {
      const g = new THREE.Group();
      // Compact dark polymer grip frame
      const frameGeo = makeWeaponExtrude(
        'tpw_p250_frame',
        [
          [-0.07, -0.11],
          [-0.014, -0.104],
          [0.012, -0.02],
          [0.082, -0.022],
          [0.094, 0.002],
          [0.15, 0.002],
          [0.15, 0.022],
          [-0.056, 0.022],
          [-0.048, -0.014],
        ],
        { depth: 0.032, bevelThickness: 0.005, bevelSize: 0.004 }
      );
      addWPart(g, frameGeo, mats.gunDarkPolymer);

      // Unmistakable two-tone gleaming brushed-steel stainless slide!
      const slideGeo = makeWeaponExtrude(
        'tpw_p250_slide',
        [
          [-0.06, 0.018],
          [-0.06, 0.058],
          [0.162, 0.058],
          [0.162, 0.018],
        ],
        { depth: 0.032, bevelThickness: 0.006, bevelSize: 0.004 }
      );
      addWPart(g, slideGeo, mats.gunBrushedSteel);

      const crownGeo = makeWeaponCyl('tpw_p250_crown', 0.011, 0.011, 0.03, 8, -Math.PI / 2, 0.85);
      addWPart(g, crownGeo, mats.gunSteel, 0, 0.036, -0.162);
      return g;
    },
  },

  deagle: {
    stance: 'pistol',
    muzzlePos: [0, 0.044, -0.305],
    flashMode: 'heavy',
    build(mats) {
      const g = new THREE.Group();
      // Chunky matte-black ergonomic wrap-around grip
      const gripGeo = makeWeaponExtrude(
        'tpw_deagle_grip',
        [
          [-0.088, -0.128],
          [-0.022, -0.122],
          [0.016, -0.02],
          [0.045, 0.014],
          [-0.062, 0.014],
        ],
        { depth: 0.038, bevelThickness: 0.006, bevelSize: 0.005 }
      );
      addWPart(g, gripGeo, mats.gunDarkPolymer);

      // Massive gleaming brushed-chrome .50 caliber hand cannon slide & heavy sloped barrel rib!
      const bodyGeo = makeWeaponExtrude(
        'tpw_deagle_body',
        [
          [-0.078, 0.008],
          [-0.078, 0.068],
          [-0.04, 0.076],
          [0.278, 0.074],
          [0.285, 0.046],
          [0.268, 0.014],
          [0.11, 0.006],
          [0.095, -0.026],
          [0.015, -0.026],
        ],
        { depth: 0.038, bevelThickness: 0.007, bevelSize: 0.005 }
      );
      addWPart(g, bodyGeo, mats.gunChrome);

      // Heavy .50 bore muzzle crown
      const muzzleGeo = makeWeaponCyl(
        'tpw_deagle_muzzle',
        0.015,
        0.015,
        0.03,
        10,
        -Math.PI / 2,
        0.8
      );
      addWPart(g, muzzleGeo, mats.gunSteel, 0, 0.044, -0.282);
      return g;
    },
  },

  // ======================== MELEE, GRENADES & C4 ========================
  knife: {
    stance: 'melee',
    muzzlePos: [0, -0.05, -0.27],
    flashMode: 'none',
    build(mats) {
      const g = new THREE.Group();
      // Curved matte G10/carbon Talon Blade ergonomic handle
      const handleGeo = getSharedGeo('tpw_knife_handle', () => {
        const s = new THREE.Shape();
        s.moveTo(-0.055, -0.012);
        s.quadraticCurveTo(0.01, 0.034, 0.088, 0.024);
        s.lineTo(0.082, -0.012);
        s.quadraticCurveTo(0.015, -0.004, -0.048, -0.034);
        s.closePath();
        return createCurvedExtrudedShape(
          s,
          {
            depth: 0.02,
            bevelEnabled: true,
            bevelThickness: 0.005,
            bevelSize: 0.004,
            bevelSegments: 2,
          },
          { rotateY: Math.PI / 2, aoFn: (x, y) => 0.7 + 0.3 * smoothstep(-0.03, 0.03, y) }
        );
      });
      addWPart(g, handleGeo, mats.talonHandle);

      // Signature Talon Blade finger retention ring!
      const ringGeo = getSharedGeo('tpw_knife_ring', () => {
        const geo = new THREE.TorusGeometry(0.024, 0.0065, 8, 16);
        geo.rotateY(Math.PI / 2);
        bakeVertexAO(geo, () => 0.92);
        return geo;
      });
      addWPart(g, ringGeo, mats.gunChrome, 0, -0.028, 0.068);

      // Gleaming curved metallic tiger-claw blade!
      const bladeGeo = getSharedGeo('tpw_knife_blade', () => {
        const s = new THREE.Shape();
        s.moveTo(0.075, 0.026);
        s.quadraticCurveTo(0.195, 0.025, 0.285, -0.092);
        s.quadraticCurveTo(0.205, -0.018, 0.078, -0.014);
        s.closePath();
        return createCurvedExtrudedShape(
          s,
          {
            depth: 0.008,
            bevelEnabled: true,
            bevelThickness: 0.003,
            bevelSize: 0.0025,
            bevelSegments: 2,
          },
          { rotateY: Math.PI / 2, aoFn: () => 0.96 }
        );
      });
      addWPart(g, bladeGeo, mats.gunChrome);
      return g;
    },
  },

  smoke: {
    stance: 'grenade',
    muzzlePos: [0, 0, 0],
    flashMode: 'none',
    build(mats) {
      const g = new THREE.Group();
      // Cylindrical steel tactical smoke canister
      const bodyGeo = makeWeaponLatheUp('tpw_smoke_body', [
        [0.001, -0.078],
        [0.036, -0.078],
        [0.04, -0.068],
        [0.04, 0.058],
        [0.034, 0.072],
        [0.02, 0.076],
        [0.02, 0.098],
        [0.001, 0.1],
      ]);
      addWPart(g, bodyGeo, mats.smokeBody);

      // Bright green smoke identification band
      const bandGeo = makeWeaponCyl('tpw_smoke_band', 0.0415, 0.0415, 0.034, 14, 0, 0.94);
      addWPart(g, bandGeo, mats.smokeBand, 0, 0.012, 0);

      buildGrenadeLeverAndRing(g, mats, 0.082, 0.04);
      return g;
    },
  },

  flashbang: {
    stance: 'grenade',
    muzzlePos: [0, 0, 0],
    flashMode: 'none',
    build(mats) {
      const g = new THREE.Group();
      // Bright silver-aluminum stun canister with stepped port shoulders
      const bodyGeo = makeWeaponLatheUp('tpw_flash_body', [
        [0.001, -0.074],
        [0.034, -0.074],
        [0.039, -0.062],
        [0.037, -0.045],
        [0.039, -0.035],
        [0.039, 0.042],
        [0.036, 0.056],
        [0.039, 0.064],
        [0.02, 0.072],
        [0.02, 0.094],
        [0.001, 0.096],
      ]);
      addWPart(g, bodyGeo, mats.flashBody);

      // Vivid sky-blue stun stripe band
      const bandGeo = makeWeaponCyl('tpw_flash_band', 0.0405, 0.0405, 0.03, 14, 0, 0.95);
      addWPart(g, bandGeo, mats.flashBand, 0, 0.004, 0);

      buildGrenadeLeverAndRing(g, mats, 0.078, 0.039);
      return g;
    },
  },

  hegrenade: {
    stance: 'grenade',
    muzzlePos: [0, 0, 0],
    flashMode: 'none',
    build(mats) {
      const g = new THREE.Group();
      // Ovoid ribbed olive-drab fragmentation body
      const bodyGeo = makeWeaponLatheUp('tpw_he_body', [
        [0.001, -0.066],
        [0.024, -0.062],
        [0.042, -0.042],
        [0.048, -0.012],
        [0.048, 0.018],
        [0.04, 0.046],
        [0.024, 0.062],
        [0.018, 0.068],
        [0.018, 0.09],
        [0.001, 0.092],
      ]);
      addWPart(g, bodyGeo, mats.heBody);

      // Hazard yellow-amber explosive collar band
      const bandGeo = makeWeaponCyl('tpw_he_band', 0.0488, 0.0488, 0.022, 14, 0, 0.95);
      addWPart(g, bandGeo, mats.heBand, 0, 0.016, 0);

      buildGrenadeLeverAndRing(g, mats, 0.074, 0.045);
      return g;
    },
  },

  molotov: {
    stance: 'grenade',
    muzzlePos: [0, 0.15, 0],
    flashMode: 'none',
    build(mats) {
      const g = new THREE.Group();
      // Amber-green translucent glass bottle
      const bottleGeo = makeWeaponLatheUp('tpw_molly_bottle', [
        [0.001, -0.088],
        [0.036, -0.088],
        [0.041, -0.076],
        [0.041, 0.018],
        [0.034, 0.045],
        [0.018, 0.072],
        [0.016, 0.118],
        [0.02, 0.124],
        [0.013, 0.126],
        [0.001, 0.12],
      ]);
      addWPart(g, bottleGeo, mats.molotovGlass);

      // Liquid fuel fill inside bottle
      const fuelGeo = makeWeaponCyl('tpw_molly_fuel', 0.034, 0.035, 0.092, 12, 0, 0.9);
      addWPart(g, fuelGeo, mats.molotovFuel, 0, -0.034, 0, 0, 0, 0, false);

      // Stuffed cloth wick draping out of bottle mouth
      const ragGeo = getSharedGeo('tpw_molly_rag', () => {
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(0, 0.11, 0),
          new THREE.Vector3(0.012, 0.155, -0.008),
          new THREE.Vector3(0.038, 0.135, -0.022),
          new THREE.Vector3(0.052, 0.095, -0.024),
        ]);
        const geo = new THREE.TubeGeometry(curve, 10, 0.011, 6, false);
        bakeVertexAO(geo, () => 0.88);
        return geo;
      });
      addWPart(g, ragGeo, mats.molotovRag);

      // Fiery glowing HDR wick flame group (flickers smoothly in SoldierModel.update!)
      const flameGroup = new THREE.Group();
      flameGroup.position.set(0.012, 0.165, -0.008);
      const outerFlameGeo = makeWeaponLatheUp('tpw_molly_flame_out', [
        [0.001, -0.01],
        [0.026, 0.01],
        [0.029, 0.035],
        [0.018, 0.068],
        [0.001, 0.098],
      ]);
      const innerFlameGeo = makeWeaponLatheUp('tpw_molly_flame_in', [
        [0.001, -0.004],
        [0.015, 0.012],
        [0.016, 0.032],
        [0.001, 0.062],
      ]);
      addWPart(flameGroup, outerFlameGeo, mats.molotovFlameOuter, 0, 0, 0, 0, 0, 0, false);
      addWPart(flameGroup, innerFlameGeo, mats.molotovFlameCore, 0, 0.004, 0, 0, 0, 0, false);
      g.add(flameGroup);
      g.userData.molotovFlame = flameGroup;
      return g;
    },
  },

  c4: {
    stance: 'c4',
    muzzlePos: [0, 0, 0],
    flashMode: 'none',
    build(mats, instanceCtx) {
      const g = new THREE.Group();
      const geos = getAnatomicalGeos();

      // Main khaki-tan Satchel C4 explosive brick pack
      addWPart(g, geos.c4Satchel, mats.c4Brick, 0, 0, 0);

      // Tactical strap bands & dark keypad housing on front face (-Z faces outward, +Y faces top when tilted)
      const strapGeo = makeWeaponExtrude(
        'tpw_c4_strap',
        [
          [-0.016, -0.076],
          [0.016, -0.076],
          [0.016, 0.076],
          [-0.016, 0.076],
        ],
        { depth: 0.098, bevelThickness: 0.004, bevelSize: 0.003, rotateY: 0 }
      );
      addWPart(g, strapGeo, mats.c4Keypad, -0.068, 0, 0);
      addWPart(g, strapGeo, mats.c4Keypad, 0.068, 0, 0);

      // Raised keypad & detonator module on top/front face
      const keypadGeo = makeWeaponExtrude(
        'tpw_c4_keypad',
        [
          [-0.052, -0.056],
          [0.052, -0.056],
          [0.052, 0.056],
          [-0.052, 0.056],
        ],
        { depth: 0.022, bevelThickness: 0.005, bevelSize: 0.004, rotateY: 0 }
      );
      addWPart(g, keypadGeo, mats.c4Keypad, 0, 0, -0.048);

      // Glowing green LCD display strip on keypad
      const screenGeo = makeWeaponExtrude(
        'tpw_c4_screen',
        [
          [-0.038, 0.016],
          [0.038, 0.016],
          [0.038, 0.042],
          [-0.038, 0.042],
        ],
        { depth: 0.008, bevelThickness: 0.002, bevelSize: 0.002, rotateY: 0 }
      );
      addWPart(g, screenGeo, mats.c4Screen, 0, 0, -0.06, 0, 0, 0, false);

      // Coiled detonator wire loop
      const wireGeo = getSharedGeo('tpw_c4_wire', () => {
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(-0.045, 0.042, -0.046),
          new THREE.Vector3(-0.082, 0.078, -0.036),
          new THREE.Vector3(-0.095, 0.048, -0.015),
        ]);
        const geo = new THREE.TubeGeometry(curve, 10, 0.0055, 6, false);
        bakeVertexAO(geo, () => 0.85);
        return geo;
      });
      addWPart(g, wireGeo, mats.heBand);

      // Blinking HDR red LED synced with instanceCtx.c4LedMat!
      const ledGeo = getSharedGeo('sol_v3_c4_led', () => new THREE.SphereGeometry(0.021, 10, 8));
      const ledMat = instanceCtx?.c4LedMat || mats.molotovFlameOuter;
      addWPart(g, ledGeo, ledMat, 0.042, 0.042, -0.062, 0, 0, 0, false);
      return g;
    },
  },
};

export const THIRD_PERSON_WEAPON_IDS = Object.keys(THIRD_PERSON_WEAPON_SPECS);

export class SoldierModel {
  /**
   * @param {string} entityId
   * @param {string} team - TEAM.CT or TEAM.T
   * @param {boolean} isRemotePlayer
   */
  constructor(entityId, team, isRemotePlayer = false) {
    this.entityId = entityId;
    this.team = team;
    this.isRemotePlayer = isRemotePlayer;
    this.group = new THREE.Group();
    this.hitboxMeshes = [];

    this.walkPhase = 0;
    this.idlePhase = Math.random() * Math.PI * 2;
    this.deathProgress = 0;
    this.isDead = false;
    this.isAlly = false;
    this.crouchAmount = 0;
    this.hitFlashTimer = 0;
    this.muzzleFlashTimer = 0;
    this.recoilKick = 0;

    this.c4Mesh = null;
    this.c4LedMat = null;
    this.muzzleFlashGroup = null;
    this.allyMarker = null;
    this.contactShadow = null;
    this.hitFlashMats = [];

    // Equipped third-person weapon & stance state
    this.currentWeaponId = null;
    this.currentStance = null;
    this._weaponFlashMode = 'normal';
    this._hasBomb = false;
    this._weaponMeshCache = new Map();
    this._weaponBasePos = new THREE.Vector3(0.135, -0.015, -0.35);
    this._weaponBaseRot = new THREE.Euler(0, 0, 0);
    this._molotovFlame = null;
    this._armRig = null;
    this.weaponHolder = null;

    this._build();
  }

  _tagHitbox(mesh, zone) {
    mesh.userData = {
      entityId: this.entityId,
      team: this.team,
      hitboxZone: zone,
      isSoldierHitbox: true,
    };
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.hitboxMeshes.push(mesh);
    return mesh;
  }

  _addPart(parent, geo, mat, x, y, z, rx = 0, ry = 0, rz = 0, castShadow = true) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  _createPoseableArmSegment(parent, baseLen, rStart, rMid, rEnd, isUpper, mat, hitboxZone = null) {
    const key = `sol_v3_arm_pose_${isUpper ? 'u' : 'f'}_${baseLen.toFixed(3)}_${rStart.toFixed(3)}_${rEnd.toFixed(3)}`;
    const geo = buildAnatomicalArmGeo(key, baseLen, rStart, rMid, rEnd, isUpper);
    const mesh = new THREE.Mesh(geo, mat);
    if (hitboxZone) {
      this._tagHitbox(mesh, hitboxZone);
    } else {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
    parent.add(mesh);
    return { mesh, baseLen };
  }

  _positionArmSegment(seg, startVec, endVec) {
    ARM_SCRATCH_DIR.subVectors(endVec, startVec);
    const len = Math.max(0.06, ARM_SCRATCH_DIR.length());
    seg.mesh.position.addVectors(startVec, endVec).multiplyScalar(0.5);
    ARM_SCRATCH_DIR.divideScalar(len);
    seg.mesh.quaternion.setFromUnitVectors(ARM_UP, ARM_SCRATCH_DIR);
    seg.mesh.scale.set(1, len / seg.baseLen, 1);
  }

  _build() {
    const isCT = this.team === TEAM.CT;
    const geos = getAnatomicalGeos();
    const { map: uniformTex, bump: uniformBump } = getUniformTextures(isCT);
    const { map: vestTex, bump: vestBump } = getWebbingVestTextures(isCT);
    const { map: shemaghTex, bump: shemaghBump } = getShemaghTextures();
    const { map: watchCapTex, bump: watchCapBump } = getWatchCapTextures();
    const { map: balaclavaTex, bump: balaclavaBump } = getBalaclavaTextures();
    const helmetBump = getHelmetBumpTexture();
    const skinTex = getSkinHeadTexture();

    const rimHex = isCT ? 0xb4dcff : 0xffd7a4;

    this.bodyMat = enhanceOperatorMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: uniformTex,
        bumpMap: uniformBump,
        bumpScale: 0.016,
        roughness: 0.82,
        metalness: 0.04,
        envMapIntensity: 0.55,
        vertexColors: true,
      }),
      { rimColorHex: rimHex, rimStrength: 0.15 }
    );

    const vestMat = enhanceOperatorMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: vestTex,
        bumpMap: vestBump,
        bumpScale: 0.024,
        roughness: 0.74,
        metalness: isCT ? 0.14 : 0.08,
        envMapIntensity: 0.68,
        vertexColors: true,
      }),
      { rimColorHex: rimHex, rimStrength: 0.14 }
    );

    const helmetMat = enhanceOperatorMaterial(
      new THREE.MeshStandardMaterial({
        color: isCT ? 0x2c3c4f : 0xffffff,
        map: isCT ? null : watchCapTex,
        bumpMap: isCT ? helmetBump : watchCapBump,
        bumpScale: isCT ? 0.01 : 0.022,
        roughness: isCT ? 0.44 : 0.86,
        metalness: isCT ? 0.18 : 0.02,
        envMapIntensity: isCT ? 0.85 : 0.44,
        vertexColors: true,
      }),
      { rimColorHex: rimHex, rimStrength: isCT ? 0.18 : 0.16 }
    );

    this.hitFlashMats = [this.bodyMat, vestMat, helmetMat];

    // Pants + lower leg uniform carry a real boot-to-knee desert dust/grime gradient
    const pantsMat = enhanceOperatorMaterial(
      new THREE.MeshStandardMaterial({
        color: isCT ? 0xb8c5d4 : 0xdccfb8,
        map: uniformTex,
        bumpMap: uniformBump,
        bumpScale: 0.015,
        roughness: 0.86,
        envMapIntensity: 0.48,
        vertexColors: true,
      }),
      { rimColorHex: rimHex, rimStrength: 0.13, dustStrength: 0.34, footWorldYOffset: 0.36 }
    );

    const armorMat = enhanceOperatorMaterial(
      new THREE.MeshStandardMaterial({
        color: isCT ? 0x202730 : 0x353029,
        roughness: 0.46,
        metalness: 0.26,
        envMapIntensity: 0.82,
        vertexColors: true,
      }),
      { rimColorHex: rimHex, rimStrength: 0.16 }
    );

    const pouchMat = enhanceOperatorMaterial(
      new THREE.MeshStandardMaterial({
        color: isCT ? 0x2e3946 : 0x6a573d,
        map: vestTex,
        bumpMap: vestBump,
        bumpScale: 0.018,
        roughness: 0.8,
        envMapIntensity: 0.52,
        vertexColors: true,
      }),
      { rimColorHex: rimHex, rimStrength: 0.13 }
    );

    const shemaghMat = enhanceOperatorMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: shemaghTex,
        bumpMap: shemaghBump,
        bumpScale: 0.022,
        roughness: 0.9,
        envMapIntensity: 0.44,
        vertexColors: true,
      }),
      { rimColorHex: rimHex, rimStrength: 0.15 }
    );

    const bootMat = enhanceOperatorMaterial(
      new THREE.MeshStandardMaterial({
        color: isCT ? 0x1e2228 : 0x4e3c29,
        bumpMap: helmetBump,
        bumpScale: 0.012,
        roughness: 0.82,
        metalness: 0.08,
        envMapIntensity: 0.52,
        vertexColors: true,
      }),
      { rimColorHex: rimHex, rimStrength: 0.1, dustStrength: 0.28, footWorldYOffset: 0.08 }
    );

    const soleMat = new THREE.MeshStandardMaterial({
      color: 0x171a20,
      roughness: 0.94,
      vertexColors: true,
    });

    const gloveMat = enhanceOperatorMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x2a303a,
        roughness: 0.7,
        metalness: 0.12,
        vertexColors: true,
      }),
      { rimColorHex: rimHex, rimStrength: 0.16 }
    );

    const headCoreMat = enhanceOperatorMaterial(
      new THREE.MeshStandardMaterial({
        color: isCT ? 0xffffff : 0xffffff,
        map: isCT ? balaclavaTex : skinTex,
        bumpMap: isCT ? balaclavaBump : null,
        bumpScale: isCT ? 0.016 : 0,
        roughness: isCT ? 0.86 : 0.66,
        metalness: 0.02,
        envMapIntensity: isCT ? 0.5 : 0.62,
        vertexColors: true,
      }),
      { rimColorHex: rimHex, rimStrength: 0.18 }
    );

    const visorMat = enhanceVisorMaterial(
      new THREE.MeshStandardMaterial({
        color: isCT ? 0x1a5670 : 0x8f5614,
        emissive: isCT ? 0x0e6e9c : 0x4c2404,
        emissiveIntensity: isCT ? 0.72 : 0.36,
        metalness: 0.78,
        roughness: 0.08,
        envMapIntensity: 1.75,
        side: THREE.DoubleSide,
      }),
      { edgeTintHex: isCT ? 0x56f0ff : 0xffbd48 }
    );

    const gunMetalMat = new THREE.MeshStandardMaterial({
      color: 0x3b4553,
      metalness: 0.76,
      roughness: 0.28,
      envMapIntensity: 1.3,
      vertexColors: true,
    });

    const badgeMat = new THREE.MeshStandardMaterial({
      color: isCT ? 0x4cd6ff : 0xf4ad3c,
      emissive: isCT ? 0x1888bd : 0x6e3b06,
      emissiveIntensity: isCT ? 0.95 : 0.55,
      roughness: 0.3,
      metalness: 0.22,
      vertexColors: true,
    });

    // =====================================================================
    // Grounded Soft Radial Contact-Shadow Decal Disc (y = 0.015, hides on death!)
    // =====================================================================
    const shadowTex = getContactShadowTexture();
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      color: 0x0b0e14,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    this.contactShadow = new THREE.Mesh(geos.contactShadowDisc, contactShadowMat);
    this.contactShadow.position.set(0, 0.015, -0.015);
    this.contactShadow.castShadow = false;
    this.contactShadow.receiveShadow = false;
    this.contactShadow.renderOrder = 1;
    this.group.add(this.contactShadow);

    this.bodyRoot = new THREE.Group();
    this.group.add(this.bodyRoot);

    // =====================================================================
    // Sculpted Anatomical Legs (Thighs + Cargo Pockets + Knees + Calves + Boots)
    // =====================================================================
    const buildLeg = (side) => {
      const hip = new THREE.Group();
      hip.position.set(side * 0.118, 0.87, 0);

      // Sculpted anatomical thigh hitbox
      const thigh = this._tagHitbox(new THREE.Mesh(geos.thigh, pantsMat), HITBOX_ZONE.LIMB);
      hip.add(thigh);

      // Molded tactical cargo pocket on outer thigh
      this._addPart(
        hip,
        geos.cargoPocket,
        pantsMat,
        side * 0.089,
        -0.175,
        0.004,
        0.04,
        0,
        -side * 0.06
      );

      // Articulated knee & lower shin pivot
      const shinGroup = new THREE.Group();
      shinGroup.position.set(0, -0.43, 0);
      hip.add(shinGroup);

      // Contoured armored knee pad hugging kneecap + dual retaining straps behind knee
      this._addPart(shinGroup, geos.kneePad, armorMat, 0, -0.012, -0.048, 0.05);
      this._addPart(shinGroup, geos.kneeStrap, armorMat, 0, 0.014, 0.004);
      this._addPart(shinGroup, geos.kneeStrap, armorMat, 0, -0.042, 0.004);

      // Sculpted anatomical calf/shin hitbox
      const shin = this._tagHitbox(new THREE.Mesh(geos.shin, pantsMat), HITBOX_ZONE.LIMB);
      shinGroup.add(shin);

      // Sculpted lace-up combat boot upper + contoured lugged sole flush at world y=0
      const boot = this._tagHitbox(new THREE.Mesh(geos.bootUpper, bootMat), HITBOX_ZONE.LIMB);
      boot.position.set(0, -0.355, -0.012);
      shinGroup.add(boot);
      this._addPart(shinGroup, geos.bootSole, soleMat, 0, -0.422, -0.036);

      return { hip, shinGroup };
    };

    const leftLegBuilt = buildLeg(-1);
    const rightLegBuilt = buildLeg(1);
    this.leftLeg = leftLegBuilt.hip;
    this.leftShin = leftLegBuilt.shinGroup;
    this.rightLeg = rightLegBuilt.hip;
    this.rightShin = rightLegBuilt.shinGroup;
    this.bodyRoot.add(this.leftLeg, this.rightLeg);

    // =====================================================================
    // Continuous Anatomical Upper Body (Pelvis, Duty Belt, Chest, Trapezius, Rig)
    // =====================================================================
    this.upperBody = new THREE.Group();
    this.upperBody.position.set(0, 0.87, 0);
    this.bodyRoot.add(this.upperBody);

    // Anatomical pelvis & waist hitbox
    const stomach = this._tagHitbox(
      new THREE.Mesh(geos.stomach, this.bodyMat),
      HITBOX_ZONE.STOMACH
    );
    this.upperBody.add(stomach);

    // Contoured tactical duty belt + hip utility pouches
    this._addPart(this.upperBody, geos.dutyBelt, armorMat, 0, 0, 0);
    this._addPart(this.upperBody, geos.hipPouch, pouchMat, -0.198, 0.042, 0.012, 0, 0, 0.06);
    this._addPart(this.upperBody, geos.hipPouch, pouchMat, 0.198, 0.042, 0.018, 0, 0, -0.06);

    // Continuous anatomical chest + clavicle/trapezius slope + deltoid roots + neck hitbox
    const chest = this._tagHitbox(new THREE.Mesh(geos.chest, this.bodyMat), HITBOX_ZONE.CHEST);
    this.upperBody.add(chest);

    if (isCT) {
      // Defender (CT): Curved form-fitting SAPI plate carrier (front + back + cummerbund + straps)
      const frontPlate = this._tagHitbox(
        new THREE.Mesh(geos.ctFrontPlate, vestMat),
        HITBOX_ZONE.CHEST
      );
      frontPlate.position.set(0, 0.415, -0.146);
      this.upperBody.add(frontPlate);

      const backPlate = this._tagHitbox(
        new THREE.Mesh(geos.ctBackPlate, vestMat),
        HITBOX_ZONE.CHEST
      );
      backPlate.position.set(0, 0.415, 0.136);
      this.upperBody.add(backPlate);

      this._addPart(this.upperBody, geos.ctCummerbund, vestMat, 0, 0, 0);

      for (const side of [-1, 1]) {
        const strap = this._addPart(
          this.upperBody,
          geos.shoulderStrap,
          vestMat,
          side * 0.105,
          0,
          0
        );
        if (side < 0) {
          strap.scale.x = -1;
        }
      }

      // Curved 3-bay contoured rifle magazine shingle hugging front carrier
      this._addPart(this.upperBody, geos.ctMagShingle, pouchMat, 0, 0.335, -0.172, -0.04);

      // Low-profile curved deltoid shoulder plates hugging anatomical deltoid contour cleanly
      for (const side of [-1, 1]) {
        const pad = this._addPart(
          this.upperBody,
          geos.ctDeltoidPad,
          armorMat,
          side * 0.226,
          0.486,
          -0.005,
          0,
          side < 0 ? Math.PI : 0,
          -side * 0.24
        );
        pad.receiveShadow = true;
        this._addPart(
          this.upperBody,
          geos.ctBadgeStrip,
          badgeMat,
          side * 0.252,
          0.495,
          -0.008,
          0,
          0,
          -side * 0.22
        );
      }

      // Slim contoured tactical assault pack & radio whip antenna
      this._addPart(this.upperBody, geos.ctBackPack, pouchMat, 0, 0.425, 0.176);
      const antennaGeo = getSharedGeo(
        'sol_v3_antenna',
        () => new THREE.CylinderGeometry(0.0035, 0.006, 0.24, 6)
      );
      this._addPart(this.upperBody, antennaGeo, gunMetalMat, -0.125, 0.66, 0.118, -0.14, 0, 0.14);
    } else {
      // Striker (T): Curved desert 4-bay tactical chest rig + contoured trapezius shoulder straps
      const rigFront = this._tagHitbox(new THREE.Mesh(geos.tChestRig, vestMat), HITBOX_ZONE.CHEST);
      rigFront.position.set(0, 0.365, -0.156);
      rigFront.rotation.x = -0.04;
      this.upperBody.add(rigFront);

      for (const side of [-1, 1]) {
        const strap = this._addPart(
          this.upperBody,
          geos.shoulderStrap,
          vestMat,
          side * 0.112,
          0,
          0
        );
        if (side < 0) {
          strap.scale.x = -1;
        }
      }

      // Organically vertex-folded draped cloth shemagh scarf cascading over collar & upper sternum
      this._addPart(this.upperBody, geos.tNeckShemagh, shemaghMat, 0, 0.625, -0.008, 0.06);
    }

    // =====================================================================
    // True Vertex-Sculpted Asymmetric Anatomical Head + Form-Fitting Headgear
    // =====================================================================
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 0.765, -0.014);

    // Genuine vertex-sculpted human cranium, brow, orbitals, nose, cheekbones, angular jaw & chin
    const headCore = this._tagHitbox(
      new THREE.Mesh(geos.headAnatomical, headCoreMat),
      HITBOX_ZONE.HEAD
    );
    this.headGroup.add(headCore);

    if (isCT) {
      // Asymmetric high-cut ballistic helmet tightly conformed over sculpted cranium
      const helmet = this._tagHitbox(new THREE.Mesh(geos.ctHelmet, helmetMat), HITBOX_ZONE.HEAD);
      helmet.position.set(0, 0.004, 0.002);
      helmet.rotation.x = 0.04;
      this.headGroup.add(helmet);

      // Slim angled forehead NVG shroud hugging helmet brow slope (NO goofy vertical tubes!)
      this._addPart(this.headGroup, geos.ctNvgShroud, armorMat, 0, 0.086, -0.126, -0.44);

      // Conforming panoramic ballistic visor wrapping brow, nose bridge & cheekbones
      this._addPart(this.headGroup, geos.ctVisor, visorMat, 0, 0.004, 0, 0, 0, 0, false);

      // Contoured low-profile comms ear-pro cups tucked cleanly inside high-cut ear arches + boom mic
      for (const side of [-1, 1]) {
        this._addPart(
          this.headGroup,
          geos.ctEarCup,
          armorMat,
          side * 0.102,
          -0.012,
          0.006,
          0,
          side < 0 ? Math.PI : 0,
          side * 0.06
        );
      }
      this._addPart(this.headGroup, geos.ctBoomMic, gunMetalMat, 0, 0, 0, 0, 0, 0, false);
    } else {
      // Form-fitting creased tactical knit watch-cap conformed over sculpted cranium (NO flat beret!)
      const watchCap = this._tagHitbox(new THREE.Mesh(geos.tWatchCap, helmetMat), HITBOX_ZONE.HEAD);
      watchCap.position.set(0, 0.003, 0.002);
      this.headGroup.add(watchCap);

      // Organically vertex-folded cloth shemagh wrapping lower face (nose bridge, cheeks, jaw)
      this._addPart(this.headGroup, geos.tFaceShemagh, shemaghMat, 0, 0.0, 0);

      // Curved contoured combat goggles hugging brow & nose bridge + recessed rear strap
      this._addPart(this.headGroup, geos.tGoggleFrame, armorMat, 0, 0.004, 0);
      this._addPart(this.headGroup, geos.tGoggleLens, visorMat, 0, 0.004, 0, 0, 0, 0, false);
      this._addPart(this.headGroup, geos.tGoggleStrap, armorMat, 0, 0.004, 0.002);
    }

    this.upperBody.add(this.headGroup);

    // =====================================================================
    // Sculpted Satchel C4 Pack on Back (Visible when Carrying Bomb)
    // =====================================================================
    this.c4Mesh = new THREE.Group();
    this.c4Mesh.position.set(0, 0.425, 0.21);
    const c4BrickMat = new THREE.MeshStandardMaterial({
      color: 0xb59f6b,
      roughness: 0.74,
      vertexColors: true,
    });
    this._addPart(this.c4Mesh, geos.c4Satchel, c4BrickMat, 0, 0, 0);
    this.c4LedMat = new THREE.MeshStandardMaterial({
      color: 0x3b0707,
      emissive: 0xff2222,
      emissiveIntensity: 3.6,
      roughness: 0.2,
      vertexColors: true,
    });
    const ledGeo = getSharedGeo('sol_v3_c4_led', () => new THREE.SphereGeometry(0.021, 10, 8));
    this._addPart(this.c4Mesh, ledGeo, this.c4LedMat, 0.042, 0.026, 0.052, 0, 0, 0, false);
    this.c4Mesh.visible = false;
    this.upperBody.add(this.c4Mesh);

    // =====================================================================
    // Poseable Anatomical Arms + Gloved Hands + Swappable 21-Weapon Mount
    // =====================================================================
    this.armsGroup = new THREE.Group();
    this.armsGroup.position.set(0, 0.51, 0);

    const leftUpper = this._createPoseableArmSegment(
      this.armsGroup,
      0.22,
      0.068,
      0.06,
      0.05,
      true,
      this.bodyMat,
      HITBOX_ZONE.LIMB
    );
    const leftFore = this._createPoseableArmSegment(
      this.armsGroup,
      0.28,
      0.052,
      0.053,
      0.04,
      false,
      this.bodyMat,
      HITBOX_ZONE.LIMB
    );
    const leftGlove = this._addPart(this.armsGroup, geos.gloveHand, gloveMat, 0, 0, 0);

    const rightUpper = this._createPoseableArmSegment(
      this.armsGroup,
      0.22,
      0.068,
      0.06,
      0.05,
      true,
      this.bodyMat,
      HITBOX_ZONE.LIMB
    );
    const rightFore = this._createPoseableArmSegment(
      this.armsGroup,
      0.28,
      0.052,
      0.053,
      0.04,
      false,
      this.bodyMat,
      HITBOX_ZONE.LIMB
    );
    const rightGlove = this._addPart(this.armsGroup, geos.gloveHand, gloveMat, 0, 0, 0);

    // Striker amber-gold woven tactical arm-bands wrapping upper sleeves for instant silhouette clarity
    let leftBand = null;
    let rightBand = null;
    if (!isCT) {
      leftBand = new THREE.Mesh(geos.tArmBand, badgeMat);
      leftBand.castShadow = true;
      this.armsGroup.add(leftBand);

      rightBand = new THREE.Mesh(geos.tArmBand, badgeMat);
      rightBand.castShadow = true;
      this.armsGroup.add(rightBand);
    }

    this._armRig = {
      leftUpper,
      leftFore,
      leftGlove,
      rightUpper,
      rightFore,
      rightGlove,
      leftBand,
      rightBand,
    };

    // Swappable 3D weapon mount + HDR volumetric barrel muzzle flash
    this.rifleGroup = new THREE.Group();
    this.rifleGroup.position.copy(this._weaponBasePos);

    this.weaponHolder = new THREE.Group();
    this.rifleGroup.add(this.weaponHolder);

    // 3D Volumetric HDR Muzzle Flash (repositioned per weapon barrel tip!)
    this.muzzleFlashGroup = new THREE.Group();
    this.muzzleFlashGroup.position.set(0, 0.024, -0.69);
    const mfOuterMat = new THREE.MeshStandardMaterial({
      color: 0x000000,
      emissive: 0xff8c22,
      emissiveIntensity: 2.6,
      roughness: 1.0,
      metalness: 0.0,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mfCoreMat = new THREE.MeshStandardMaterial({
      color: 0x000000,
      emissive: 0xfff4c2,
      emissiveIntensity: 4.4,
      roughness: 1.0,
      metalness: 0.0,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const mfConeGeo = getSharedGeo('sol_v3_mf_cone', () => new THREE.ConeGeometry(0.095, 0.36, 6));
    const mfCone = new THREE.Mesh(mfConeGeo, mfOuterMat);
    mfCone.rotation.x = -Math.PI / 2;
    mfCone.position.z = -0.17;
    this.muzzleFlashGroup.add(mfCone);

    const mfPetalGeo = getSharedGeo(
      'sol_v3_mf_petal',
      () => new THREE.ConeGeometry(0.042, 0.19, 5)
    );
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const petal = new THREE.Mesh(mfPetalGeo, mfOuterMat);
      petal.rotation.z = a;
      petal.position.set(-Math.sin(a) * 0.075, Math.cos(a) * 0.075, -0.03);
      this.muzzleFlashGroup.add(petal);
    }

    const mfCoreGeo = getSharedGeo('sol_v3_mf_core', () => new THREE.OctahedronGeometry(0.075, 1));
    const mfCore = new THREE.Mesh(mfCoreGeo, mfCoreMat);
    mfCore.position.z = -0.03;
    this.muzzleFlashGroup.add(mfCore);

    this.muzzleFlashGroup.visible = false;
    this.rifleGroup.add(this.muzzleFlashGroup);

    this.armsGroup.add(this.rifleGroup);
    this.upperBody.add(this.armsGroup);

    // Equip default faction rifle immediately so freshly spawned operators are fully armed & posed
    this.setWeapon(isCT ? 'm4a4' : 'ak47');

    // =====================================================================
    // Floating Allied Teammate Overhead Chevron Marker (setIsAlly)
    // =====================================================================
    this.allyMarker = this._buildAllyChevronMarker(geos.allyChevron);
    this.allyMarker.position.set(0, 1.24, 0);
    this.allyMarker.visible = false;
    this.upperBody.add(this.allyMarker);
  }

  _applyStance(stance) {
    const pose = WEAPON_STANCE_POSES[stance] || WEAPON_STANCE_POSES.rifle;
    this.currentStance = stance;

    if (this._armRig) {
      const rig = this._armRig;
      this._positionArmSegment(rig.leftUpper, ARM_L_SHOULDER, pose.lElbow);
      this._positionArmSegment(rig.leftFore, pose.lElbow, pose.lHand);
      rig.leftGlove.position.copy(pose.lHand);
      rig.leftGlove.rotation.set(pose.lGloveRot[0], pose.lGloveRot[1], pose.lGloveRot[2]);

      this._positionArmSegment(rig.rightUpper, ARM_R_SHOULDER, pose.rElbow);
      this._positionArmSegment(rig.rightFore, pose.rElbow, pose.rHand);
      rig.rightGlove.position.copy(pose.rHand);
      rig.rightGlove.rotation.set(pose.rGloveRot[0], pose.rGloveRot[1], pose.rGloveRot[2]);

      if (rig.leftBand) {
        rig.leftBand.position.lerpVectors(ARM_L_SHOULDER, pose.lElbow, 0.38);
        ARM_SCRATCH_DIR.subVectors(pose.lElbow, ARM_L_SHOULDER).normalize();
        rig.leftBand.quaternion.setFromUnitVectors(ARM_UP, ARM_SCRATCH_DIR);
      }
      if (rig.rightBand) {
        rig.rightBand.position.lerpVectors(ARM_R_SHOULDER, pose.rElbow, 0.38);
        ARM_SCRATCH_DIR.subVectors(pose.rElbow, ARM_R_SHOULDER).normalize();
        rig.rightBand.quaternion.setFromUnitVectors(ARM_UP, ARM_SCRATCH_DIR);
      }
    }

    this._weaponBasePos.set(pose.weaponPos[0], pose.weaponPos[1], pose.weaponPos[2]);
    this._weaponBaseRot.set(pose.weaponRot[0], pose.weaponRot[1], pose.weaponRot[2]);
    if (this.rifleGroup) {
      this.rifleGroup.position.set(
        this._weaponBasePos.x,
        this._weaponBasePos.y,
        this._weaponBasePos.z + this.recoilKick * 0.045
      );
      this.rifleGroup.rotation.copy(this._weaponBaseRot);
    }
  }

  _syncBackC4Visibility() {
    if (this.c4Mesh) {
      this.c4Mesh.visible = this._hasBomb && this.currentWeaponId !== 'c4';
    }
  }

  /**
   * Swap the operator's held 3D weapon & matching arm pose to match any weapon in WeaponCatalog.
   * Idempotent no-op when weaponId === this.currentWeaponId. Uses shared geometries & shared PBR
   * materials for 0ms shader recompile and zero GC churn on weapon switches.
   * @param {string} weaponId
   */
  setWeapon(weaponId) {
    const fallbackId = this.team === TEAM.CT ? 'm4a4' : 'ak47';
    const resolvedId = THIRD_PERSON_WEAPON_SPECS[weaponId] ? weaponId : fallbackId;
    if (resolvedId === this.currentWeaponId) {
      return;
    }

    const spec = THIRD_PERSON_WEAPON_SPECS[resolvedId];
    if (!spec) {
      return;
    }

    // Detach previous weapon group cleanly (remains cached for zero-alloc quick-switching!)
    if (this.weaponHolder && this.currentWeaponId) {
      const prevGrp = this._weaponMeshCache.get(this.currentWeaponId);
      if (prevGrp && prevGrp.parent === this.weaponHolder) {
        this.weaponHolder.remove(prevGrp);
      }
    }

    let nextGrp = this._weaponMeshCache.get(resolvedId);
    if (!nextGrp) {
      const mats = getSharedWeaponMaterials();
      nextGrp = spec.build(mats, { c4LedMat: this.c4LedMat });
      this._weaponMeshCache.set(resolvedId, nextGrp);
    }
    if (this.weaponHolder) {
      this.weaponHolder.add(nextGrp);
    }

    this.currentWeaponId = resolvedId;
    this._weaponFlashMode = spec.flashMode || 'normal';
    this._molotovFlame = nextGrp.userData?.molotovFlame || null;

    if (this.currentStance !== spec.stance) {
      this._applyStance(spec.stance);
    }

    if (this.muzzleFlashGroup) {
      this.muzzleFlashGroup.position.set(spec.muzzlePos[0], spec.muzzlePos[1], spec.muzzlePos[2]);
      if (this._weaponFlashMode === 'none') {
        this.muzzleFlashTimer = 0;
        this.muzzleFlashGroup.visible = false;
      }
    }

    this._syncBackC4Visibility();
  }

  _buildAllyChevronMarker(chevronGeo) {
    const marker = new THREE.Group();

    const chevronMat = new THREE.MeshBasicMaterial({
      color: 0x38e8ff,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const goldMat = new THREE.MeshBasicMaterial({
      color: 0xffd54f,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    for (const rotY of [0, Math.PI / 2]) {
      const chevron = new THREE.Mesh(chevronGeo, chevronMat);
      chevron.rotation.y = rotY;
      marker.add(chevron);
    }

    const pipGeo = getSharedGeo('sol_v3_ally_pip', () => new THREE.OctahedronGeometry(0.036, 0));
    const pip = new THREE.Mesh(pipGeo, goldMat);
    pip.position.set(0, 0.11, 0);
    marker.add(pip);

    return marker;
  }

  setHasBomb(hasBomb) {
    this._hasBomb = Boolean(hasBomb);
    this._syncBackC4Visibility();
  }

  /**
   * Display a crisp floating cyan/gold overhead chevron above living allied teammates.
   * @param {boolean} isAlly
   */
  setIsAlly(isAlly) {
    this.isAlly = Boolean(isAlly);
    if (this.allyMarker) {
      this.allyMarker.visible = this.isAlly && !this.isDead;
    }
  }

  /**
   * Trigger a brief bright 3D muzzle flash & subtle weapon kick at the active barrel tip when shooting.
   * Automatically disabled for melee/grenades/C4 and scaled subtly compact for suppressed firearms.
   * @param {number} [duration=0.068]
   */
  triggerMuzzleFlash(duration = 0.068) {
    if (this.isDead) {
      return;
    }
    if (this._weaponFlashMode === 'none') {
      this.muzzleFlashTimer = 0;
      this.recoilKick = this.currentStance === 'melee' ? 0.4 : 0;
      if (this.muzzleFlashGroup) {
        this.muzzleFlashGroup.visible = false;
      }
      return;
    }

    const isSuppressed = this._weaponFlashMode === 'suppressed';
    this.muzzleFlashTimer = isSuppressed ? Math.min(duration, 0.045) : duration;
    this.recoilKick = isSuppressed ? 0.72 : 1.0;

    if (this.muzzleFlashGroup) {
      this.muzzleFlashGroup.visible = true;
      this.muzzleFlashGroup.rotation.z = Math.random() * Math.PI * 2;
      let scaleBase = 0.85;
      let scaleSpread = 0.4;
      let zBase = 0.9;
      if (isSuppressed) {
        scaleBase = 0.34;
        scaleSpread = 0.12;
        zBase = 0.38;
      } else if (this._weaponFlashMode === 'compact') {
        scaleBase = 0.62;
        scaleSpread = 0.22;
        zBase = 0.68;
      } else if (this._weaponFlashMode === 'heavy') {
        scaleBase = 1.22;
        scaleSpread = 0.36;
        zBase = 1.28;
      }
      const s = scaleBase + Math.random() * scaleSpread;
      this.muzzleFlashGroup.scale.set(s, s, zBase + Math.random() * scaleSpread * 0.85);
    }
  }

  flashHit() {
    this.hitFlashTimer = 0.1;
  }

  setDead(dead) {
    this.isDead = Boolean(dead);
    if (this.isDead) {
      this.muzzleFlashTimer = 0;
      if (this.muzzleFlashGroup) {
        this.muzzleFlashGroup.visible = false;
      }
      if (this.allyMarker) {
        this.allyMarker.visible = false;
      }
      if (this.contactShadow) {
        this.contactShadow.visible = false;
      }
    } else {
      this.deathProgress = 0;
      this.recoilKick = 0;
      this.bodyRoot.rotation.set(0, 0, 0);
      this.bodyRoot.position.y = 0;
      this.group.visible = true;
      if (this.allyMarker) {
        this.allyMarker.visible = this.isAlly;
      }
      if (this.contactShadow) {
        this.contactShadow.visible = true;
      }
    }
  }

  update(dt, { speed = 0, isCrouching = false, isBlinded = false, aimPitch = 0 } = {}) {
    this.idlePhase += dt;

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
      const hex = this.hitFlashTimer > 0 ? 0x6b1212 : 0x000000;
      for (const mat of this.hitFlashMats) {
        mat.emissive.setHex(hex);
      }
    }

    // Fade 3D weapon muzzle flash
    if (this.muzzleFlashTimer > 0) {
      this.muzzleFlashTimer = Math.max(0, this.muzzleFlashTimer - dt);
      if (this.muzzleFlashGroup) {
        this.muzzleFlashGroup.visible =
          this.muzzleFlashTimer > 0 && !this.isDead && this._weaponFlashMode !== 'none';
      }
    }

    if (this.isDead) {
      this.deathProgress = Math.min(1, this.deathProgress + dt * 4.5);
      this.bodyRoot.rotation.x = this.deathProgress * (Math.PI / 2);
      this.bodyRoot.position.y = this.deathProgress * 0.16;
      return;
    }

    // Smooth crouch drop
    const targetCrouch = isCrouching ? 1 : 0;
    this.crouchAmount += (targetCrouch - this.crouchAmount) * Math.min(1, dt * 12);
    this.upperBody.position.y = 0.87 - this.crouchAmount * 0.34;
    this.leftLeg.scale.y = 1 - this.crouchAmount * 0.38;
    this.rightLeg.scale.y = 1 - this.crouchAmount * 0.38;

    // Articulated leg swing & natural trailing knee bend while moving
    if (speed > 0.25) {
      this.walkPhase += dt * (4.5 + speed * 1.45);
      const swing = Math.sin(this.walkPhase) * 0.56;
      this.leftLeg.rotation.x = swing;
      this.rightLeg.rotation.x = -swing;
      this.leftShin.rotation.x = -Math.max(0, -swing) * 0.52;
      this.rightShin.rotation.x = -Math.max(0, swing) * 0.52;
      this.upperBody.rotation.z = Math.cos(this.walkPhase) * 0.024;
    } else {
      const decay = Math.exp(-10 * dt);
      this.leftLeg.rotation.x *= decay;
      this.rightLeg.rotation.x *= decay;
      this.leftShin.rotation.x *= decay;
      this.rightShin.rotation.x *= decay;
      this.upperBody.rotation.z *= decay;
    }

    // Weapon recoil recovery
    if (this.recoilKick > 0) {
      this.recoilKick = Math.max(0, this.recoilKick - dt * 9.0);
    }
    if (this.rifleGroup) {
      this.rifleGroup.position.set(
        this._weaponBasePos.x,
        this._weaponBasePos.y,
        this._weaponBasePos.z + this.recoilKick * 0.045
      );
    }

    // Arms either aim forward (with subtle recoil pitch) or shield eyes when blinded
    if (isBlinded) {
      this.armsGroup.rotation.x = 1.1;
      this.headGroup.rotation.y = Math.sin(this.idlePhase * 12) * 0.35;
    } else {
      const clampedPitch = Math.max(-0.5, Math.min(0.5, aimPitch));
      this.armsGroup.rotation.x = clampedPitch + this.recoilKick * 0.08;
      this.headGroup.rotation.y = 0;
    }

    // Blinking HDR Satchel C4 LED (both on back satchel and when held in hands)
    const c4Active = Boolean((this.c4Mesh && this.c4Mesh.visible) || this.currentWeaponId === 'c4');
    if (c4Active && this.c4LedMat) {
      const on = Math.sin(this.idlePhase * 9.0) > 0;
      this.c4LedMat.color.setHex(on ? 0xff2222 : 0x2b0505);
      this.c4LedMat.emissiveIntensity = on ? 3.8 : 0.15;
    }

    // Living HDR flame flicker when holding an Incendiary / Molotov
    if (this.currentWeaponId === 'molotov' && this._molotovFlame) {
      const flicker =
        0.88 + 0.22 * Math.sin(this.idlePhase * 22.0) + 0.1 * Math.cos(this.idlePhase * 37.0);
      this._molotovFlame.scale.set(0.92 + 0.08 * flicker, flicker, 0.92 + 0.08 * flicker);
    }

    // Gentle hover & slow spin on allied overhead chevron marker
    if (this.allyMarker && this.allyMarker.visible) {
      this.allyMarker.position.y = 1.24 + Math.sin(this.idlePhase * 3.4) * 0.04;
      this.allyMarker.rotation.y += dt * 1.4;
    }
  }

  dispose() {
    const geos = new Set();
    const mats = new Set();
    this.group.traverse((obj) => {
      if (obj.geometry && !SHARED_GEO_SET.has(obj.geometry)) {
        geos.add(obj.geometry);
      }
      if (obj.material) {
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => {
            if (!SHARED_MAT_SET.has(m)) {
              mats.add(m);
            }
          });
        } else if (!SHARED_MAT_SET.has(obj.material)) {
          mats.add(obj.material);
        }
      }
    });
    this._weaponMeshCache.clear();
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
  }
}
