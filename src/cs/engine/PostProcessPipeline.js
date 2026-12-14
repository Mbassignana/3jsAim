/**
 * PostProcessPipeline - Real-time 60+ FPS WebGL2/GLSL3 HDR post-processing pipeline.
 *
 * Render Order (Ultra preset):
 *   1. Main 3D world scene -> HalfFloat HDR target + DepthTexture
 *   2. Half-Res Luminance-Protected Depth SSAO (edge-aware normals, 8 golden-angle IGN taps)
 *   3. Quarter-Res Coherent Analytical gobo() Volumetric Light Shafts (18 IGN quadratic steps)
 *   4. Full-Res World Composite (bilateral SSAO + luminance protection + 4-tap rotated volumetric upsample)
 *   5. Depth-cleared 3D Viewmodel rendered directly onto HDR composite (immune to world SSAO/fog, gets Bloom+ACES)
 *   6. Karis-Weighted Dual-Filter 4-Mip Bloom Pyramid (Jimenez 13-tap down + 9-tap tent additive up)
 *   7. Unified Film-Grade Final Pass (ACES RRT+ODT, map split-tone grade, vignette, occluded sun glare,
 *      exact Linear->sRGB, and triangular-PDF dithering)
 *
 * Presets:
 *   - 'ultra':       Full HDR + Half-Res SSAO + Quarter-Res Volumetrics + Karis Bloom + ACES Film Grade
 *   - 'high':        HDR + Karis Bloom + ACES Film Grade (skips SSAO & volumetrics)
 *   - 'performance': Direct renderer.render(...) bypass (restores ACESFilmicToneMapping)
 *
 * Gracefully bypasses in WebGL1, mock, or headless/jsdom environments without throwing.
 */

import * as THREE from 'three';

export const POST_QUALITY = {
  ULTRA: 'ultra',
  HIGH: 'high',
  PERFORMANCE: 'performance',
};

const VALID_QUALITIES = new Set([POST_QUALITY.ULTRA, POST_QUALITY.HIGH, POST_QUALITY.PERFORMANCE]);

const MAX_APERTURES = 8;
const BLOOM_MIP_COUNT = 4;

// Per-map fallback film-grade & atmosphere presets
const MAP_GRADE_PRESETS = {
  desert: {
    shadowTint: new THREE.Vector3(0.95, 0.98, 1.05),
    highlightTint: new THREE.Vector3(1.05, 1.01, 0.94),
    contrast: 1.04,
    saturation: 1.06,
    exposure: 1.06,
    bloomStrength: 0.068,
    sunGlareStrength: 0.24,
    baseHaze: 0.024,
  },
  industrial: {
    shadowTint: new THREE.Vector3(0.93, 0.97, 1.06),
    highlightTint: new THREE.Vector3(1.01, 1.02, 1.05),
    contrast: 1.06,
    saturation: 1.03,
    exposure: 1.08,
    bloomStrength: 0.072,
    sunGlareStrength: 0.14,
    baseHaze: 0.032,
  },
  range: {
    shadowTint: new THREE.Vector3(0.98, 0.99, 1.01),
    highlightTint: new THREE.Vector3(1.01, 1.01, 1.0),
    contrast: 1.02,
    saturation: 1.02,
    exposure: 1.06,
    bloomStrength: 0.052,
    sunGlareStrength: 0.12,
    baseHaze: 0.012,
  },
};

function resolvePresetKey(config) {
  if (!config) {
    return 'desert';
  }
  if (config.skyStyle && MAP_GRADE_PRESETS[config.skyStyle]) {
    return config.skyStyle;
  }
  if (config.mapId === 'de_warehouse') {
    return 'industrial';
  }
  if (config.mapId === 'fy_aimyard') {
    return 'range';
  }
  return 'desert';
}

function normalizeTint(colorLike, fallbackVec3) {
  if (!colorLike) {
    return fallbackVec3.clone();
  }
  const r = typeof colorLike.r === 'number' ? colorLike.r : colorLike.x;
  const g = typeof colorLike.g === 'number' ? colorLike.g : colorLike.y;
  const b = typeof colorLike.b === 'number' ? colorLike.b : colorLike.z;
  if (typeof r !== 'number' || typeof g !== 'number' || typeof b !== 'number') {
    return fallbackVec3.clone();
  }
  const lum = Math.max(0.001, 0.2126 * r + 0.7152 * g + 0.0722 * b);
  // If caller already supplied a near-unit multiplier (e.g. 0.95..1.05), preserve it directly
  if (Math.abs(lum - 1.0) < 0.12 && Math.max(r, g, b) <= 1.25 && Math.min(r, g, b) >= 0.75) {
    return new THREE.Vector3(r, g, b);
  }
  // Otherwise normalize chromatic hue around 1.0 with tasteful ±12% cinematic cap
  const nr = r / lum;
  const ng = g / lum;
  const nb = b / lum;
  return new THREE.Vector3(
    1.0 + Math.max(-0.12, Math.min(0.12, (nr - 1.0) * 0.45)),
    1.0 + Math.max(-0.12, Math.min(0.12, (ng - 1.0) * 0.45)),
    1.0 + Math.max(-0.12, Math.min(0.12, (nb - 1.0) * 0.45))
  );
}

function readColorVec3(colorLike, fallback) {
  if (!colorLike) {
    return fallback.clone();
  }
  if (colorLike.isColor || typeof colorLike.r === 'number') {
    return new THREE.Vector3(colorLike.r, colorLike.g, colorLike.b);
  }
  if (typeof colorLike === 'number' || typeof colorLike === 'string') {
    const c = new THREE.Color(colorLike);
    return new THREE.Vector3(c.r, c.g, c.b);
  }
  if (typeof colorLike.x === 'number') {
    return new THREE.Vector3(colorLike.x, colorLike.y, colorLike.z);
  }
  return fallback.clone();
}

// ============================================================================
// GLSL ES 3.00 Shaders (RawShaderMaterial — zero Three.js prefix collisions)
// ============================================================================

const FULLSCREEN_VERTEX = /* glsl */ `
precision highp float;
in vec3 position;
out vec2 vUv;

void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Pass 1: Half-Res Depth SSAO with edge-aware finite-difference normals + 8 IGN golden-angle taps
const SSAO_FRAGMENT = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D tDepth;
uniform mat4 uInvProjection;
uniform mat4 uProjection;
uniform vec2 uDepthTexel;
uniform float uAspect;
uniform float uRadius;
uniform float uStrength;

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec3 viewPosFromDepth(vec2 uv, out float rawDepth) {
  rawDepth = texture(tDepth, clamp(uv, vec2(0.0005), vec2(0.9995))).r;
  vec3 ndc = vec3(uv * 2.0 - 1.0, rawDepth * 2.0 - 1.0);
  vec4 viewH = uInvProjection * vec4(ndc, 1.0);
  return viewH.xyz / max(viewH.w, 1e-6);
}

void main() {
  float dC;
  vec3 pC = viewPosFromDepth(vUv, dC);
  float linearZ = -pC.z;

  if (dC >= 0.99985 || linearZ > 42.0) {
    fragColor = vec4(1.0, min(linearZ, 240.0), 0.0, 1.0);
    return;
  }

  // Edge-aware finite-difference view-space normal reconstruction (zero silhouette dark halos)
  float dTmp;
  vec3 pL = viewPosFromDepth(vUv - vec2(uDepthTexel.x, 0.0), dTmp);
  vec3 pR = viewPosFromDepth(vUv + vec2(uDepthTexel.x, 0.0), dTmp);
  vec3 pD = viewPosFromDepth(vUv - vec2(0.0, uDepthTexel.y), dTmp);
  vec3 pU = viewPosFromDepth(vUv + vec2(0.0, uDepthTexel.y), dTmp);

  vec3 xa = pC - pL;
  vec3 xb = pR - pC;
  vec3 dx = abs(xa.z) < abs(xb.z) ? xa : xb;

  vec3 ya = pC - pD;
  vec3 yb = pU - pC;
  vec3 dy = abs(ya.z) < abs(yb.z) ? ya : yb;

  vec3 rawN = cross(dx, dy);
  float nLen = length(rawN);
  vec3 viewNormal = nLen > 1e-5 ? (rawN / nLen) : vec3(0.0, 0.0, 1.0);

  // Project world-space kernel radius to screen UV space, clamped for cache coherence
  float safeZ = max(0.35, linearZ);
  vec2 maxScreenRad = vec2(0.085 / max(uAspect, 0.5), 0.085);
  vec2 screenRad = min(
    vec2(uRadius * uProjection[0][0] * 0.5, uRadius * uProjection[1][1] * 0.5) / safeZ,
    maxScreenRad
  );

  float baseAngle = ign(gl_FragCoord.xy) * 6.28318530718;
  float occlusion = 0.0;
  float validWeight = 0.0;

  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float rFrac = sqrt((fi + 0.5) / 8.0);
    float ang = baseAngle + fi * 2.39996322973;
    vec2 sampleUv = vUv + vec2(cos(ang), sin(ang)) * (rFrac * screenRad);

    if (sampleUv.x < 0.001 || sampleUv.x > 0.999 || sampleUv.y < 0.001 || sampleUv.y > 0.999) {
      continue;
    }

    float dS;
    vec3 pS = viewPosFromDepth(sampleUv, dS);
    if (dS >= 0.99985) {
      validWeight += 1.0;
      continue;
    }

    vec3 v = pS - pC;
    float dist = sqrt(dot(v, v) + 1e-6);
    float ndotv = dot(viewNormal, v) / dist;

    // Range attenuation eliminates dark occlusion halos behind character/crate edges
    float rangeAtten = 1.0 - smoothstep(uRadius * 0.18, uRadius * 1.45, dist);
    float horizonBias = 0.055 + 0.008 * min(linearZ, 12.0);
    occlusion += max(0.0, ndotv - horizonBias) * rangeAtten;
    validWeight += 1.0;
  }

  float rawOcc = occlusion / max(1.0, validWeight);
  float distFade = 1.0 - smoothstep(6.0, 38.0, linearZ);
  float ao = clamp(1.0 - rawOcc * uStrength * distFade, 0.34, 1.0);

  fragColor = vec4(ao, linearZ, 0.0, 1.0);
}
`;

// Pass 2: Quarter-Res Coherent Analytical gobo() Volumetric Light Shafts
const VOLUMETRIC_FRAGMENT = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D tDepth;
uniform mat4 uInvProjection;
uniform mat4 uCamWorldMatrix;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uVolTint;
uniform float uVolEnabled;
uniform float uVolIntensity;
uniform float uVolDensity;
uniform float uAnisotropy;
uniform float uMaxDist;
uniform float uBaseHaze;
uniform float uHasTrussSlats;
uniform float uTrussSpacing;
uniform float uTrussWidth;
uniform float uCeilingY;
uniform int uApertureCount;
uniform vec4 uAperturePosType[${MAX_APERTURES}];
uniform vec4 uApertureExtInt[${MAX_APERTURES}];
uniform vec3 uApertureNormal[${MAX_APERTURES}];

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

float evalGobo(vec3 p) {
  float light = 0.0;
  float sunY = max(0.22, uSunDir.y);

  for (int i = 0; i < ${MAX_APERTURES}; i++) {
    if (i >= uApertureCount) {
      break;
    }

    vec4 posType = uAperturePosType[i];
    vec4 extInt = uApertureExtInt[i];
    vec3 apCenter = posType.xyz;
    float apType = posType.w;
    vec3 apExt = extInt.xyz;
    float apIntensity = extInt.w;

    if (apType < 0.5) {
      // Horizontal roof skylight shaft projected downward along -uSunDir
      float drop = apCenter.y - p.y;
      if (drop > 0.0 && drop < 16.0 && p.y > -0.25) {
        float tPlane = drop / sunY;
        vec2 hitXZ = p.xz + uSunDir.xz * tPlane;
        float penumbra = 0.42 + drop * 0.095;
        vec2 d = abs(hitXZ - apCenter.xz) - apExt.xz;
        float maskX = 1.0 - smoothstep(-penumbra * 0.35, penumbra, d.x);
        float maskZ = 1.0 - smoothstep(-penumbra * 0.35, penumbra, d.y);
        float beam = maskX * maskZ;

        if (beam > 0.001) {
          // Soft ceiling entry & vertical energy profile
          float vertFade = smoothstep(0.0, 0.75, drop) * (1.0 - smoothstep(1.2, 14.5, drop));
          beam *= vertFade;

          if (uHasTrussSlats > 0.5) {
            // Analytical roof truss shadow slats + skylight mullion crossbars
            float tTruss = max(0.0, (uCeilingY - 0.12) - p.y) / sunY;
            vec2 trussHit = p.xz + uSunDir.xz * tTruss;
            float spacing = max(2.0, uTrussSpacing);
            float tDist = abs(mod(trussHit.y + spacing * 0.5, spacing) - spacing * 0.5);
            float trussSlat = smoothstep(uTrussWidth * 0.45, uTrussWidth * 1.25, tDist);
            float mullionDist = abs(fract((hitXZ.x - apCenter.x) / 2.2 + 0.5) - 0.5) * 2.2;
            float mullionSlat = smoothstep(0.14, 0.32, mullionDist);
            beam *= mix(0.28, 1.0, trussSlat) * mix(0.62, 1.0, mullionSlat);
          }

          light += beam * apIntensity;
        }
      }
    } else {
      // Doorway / tunnel portal / roof vent shaft
      vec3 apN = uApertureNormal[i];
      float nLen = length(apN);
      vec3 n = nLen > 0.01 ? (apN / nLen) : vec3(0.0, 0.0, 1.0);
      float denom = dot(uSunDir, n);
      if (abs(denom) > 0.08) {
        float tPlane = dot(apCenter - p, n) / denom;
        if (tPlane > 0.0 && tPlane < 19.0) {
          vec3 hitPos = p + uSunDir * tPlane;
          vec3 rel = hitPos - apCenter;
          float penumbra = 0.45 + tPlane * 0.095;
          float beam = 0.0;

          if (abs(n.y) > 0.85) {
            // Horizontal roof vent opening (e.g. B Tunnel ceiling grate)
            vec2 d = abs(rel.xz) - apExt.xz;
            float mX = 1.0 - smoothstep(-penumbra * 0.3, penumbra, d.x);
            float mZ = 1.0 - smoothstep(-penumbra * 0.3, penumbra, d.y);
            beam = mX * mZ;
          } else {
            // Vertical doorway/arch portal (e.g. Mid Doors, B Tunnel entrance)
            vec3 tUp = vec3(0.0, 1.0, 0.0);
            vec3 tRight = normalize(cross(tUp, n));
            float localX = abs(dot(rel, tRight));
            float localY = abs(rel.y);
            float hw = abs(tRight.x) * apExt.x + abs(tRight.z) * apExt.z;
            float mX = 1.0 - smoothstep(-penumbra * 0.3, penumbra, localX - hw);
            float mY = 1.0 - smoothstep(-penumbra * 0.3, penumbra, localY - apExt.y);
            beam = mX * mY;
          }

          float portalFade = smoothstep(0.0, 1.1, tPlane) * (1.0 - smoothstep(2.0, 18.5, tPlane));
          light += beam * portalFade * apIntensity;
        }
      }
    }
  }

  // Subtle grounded atmospheric air haze (keeps silhouette contrast crisp on every map)
  float heightHaze = exp(-max(0.0, p.y) * 0.14) * uBaseHaze;
  return min(1.85, light + heightHaze);
}

void main() {
  float rawDepth = texture(tDepth, clamp(vUv, vec2(0.0005), vec2(0.9995))).r;
  vec3 ndc = vec3(vUv * 2.0 - 1.0, rawDepth * 2.0 - 1.0);
  vec4 viewH = uInvProjection * vec4(ndc, 1.0);
  vec3 viewPos = viewH.xyz / max(viewH.w, 1e-6);
  float linearZ = -viewPos.z;

  if (uVolEnabled < 0.5 || uVolIntensity <= 0.0001) {
    fragColor = vec4(0.0, 0.0, 0.0, min(linearZ, 240.0));
    return;
  }

  float sceneDist = (rawDepth >= 0.99985) ? uMaxDist : min(length(viewPos), uMaxDist);
  vec3 rayDirView = normalize(viewPos);
  vec3 rayDirWorld = normalize((uCamWorldMatrix * vec4(rayDirView, 0.0)).xyz);

  // Henyey-Greenstein forward scattering (g = 0.52) blended with side-view shaft visibility
  float cosTheta = dot(rayDirWorld, uSunDir);
  float g = clamp(uAnisotropy, 0.0, 0.88);
  float g2 = g * g;
  float hg = (1.0 - g2) / (12.5663706144 * pow(max(0.06, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
  float phase = mix(0.28, hg * 1.45, 0.72);

  // 18 IGN-jittered raymarch steps with quadratic spacing u * (0.35 + 0.65 * u)
  float jitter = ign(gl_FragCoord.xy);
  const int STEPS = 18;
  float invSteps = 1.0 / float(STEPS);
  float accum = 0.0;

  for (int i = 0; i < STEPS; i++) {
    float u = (float(i) + jitter) * invSteps;
    float t = u * (0.35 + 0.65 * u) * sceneDist;
    // Exact Jacobian d/du [u * (0.35 + 0.65 * u)] = 0.35 + 1.30 * u
    float ds = (0.35 + 1.30 * u) * invSteps * sceneDist;
    vec3 samplePos = uCamPos + rayDirWorld * t;
    float trans = exp(-t * 0.022);
    accum += evalGobo(samplePos) * ds * trans;
  }

  float energy = accum * phase * uVolDensity * uVolIntensity;
  vec3 scatter = min(uVolTint * energy, vec3(0.42));
  fragColor = vec4(scatter, min(linearZ, 240.0));
}
`;

// Pass 2.5: Full-Res World Composite (bilateral SSAO + luminance protection + 4-tap rotated volumetric upsample)
const WORLD_COMPOSITE_FRAGMENT = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D tWorld;
uniform sampler2D tDepth;
uniform sampler2D tSsao;
uniform sampler2D tVol;
uniform mat4 uInvProjection;
uniform vec2 uSsaoTexel;
uniform vec2 uVolTexel;

float linearDepthAt(vec2 uv) {
  float d = texture(tDepth, clamp(uv, vec2(0.0005), vec2(0.9995))).r;
  if (d >= 0.99985) {
    return 240.0;
  }
  vec4 viewH = uInvProjection * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return max(0.05, -(viewH.z / max(viewH.w, 1e-6)));
}

void main() {
  vec3 worldCol = max(texture(tWorld, vUv).rgb, vec3(0.0));
  float centerZ = linearDepthAt(vUv);

  // 1. Edge-preserving 5-tap bilateral SSAO upsample & denoise
  float aoSum = 0.0;
  float aoWeight = 0.0;
  float ssaoSigma = max(0.18, centerZ * 0.045);

  vec2 aoOffsets[5];
  aoOffsets[0] = vec2(0.0, 0.0);
  aoOffsets[1] = vec2(0.75, 0.75) * uSsaoTexel;
  aoOffsets[2] = vec2(-0.75, 0.75) * uSsaoTexel;
  aoOffsets[3] = vec2(0.75, -0.75) * uSsaoTexel;
  aoOffsets[4] = vec2(-0.75, -0.75) * uSsaoTexel;

  for (int i = 0; i < 5; i++) {
    vec2 s = texture(tSsao, clamp(vUv + aoOffsets[i], vec2(0.001), vec2(0.999))).rg;
    float w = exp(-abs(s.y - centerZ) / ssaoSigma);
    aoSum += s.x * w;
    aoWeight += w;
  }
  float bilateralAo = aoWeight > 1e-4 ? (aoSum / aoWeight) : texture(tSsao, vUv).r;

  // Luminance protection: keep bright skies, lights & emissives luminous while seams stay grounded
  float lum = dot(worldCol, vec3(0.2126, 0.7152, 0.0722));
  float lumProtect = smoothstep(1.4, 3.5, lum);
  float finalAo = mix(bilateralAo, 1.0, lumProtect);
  worldCol *= finalAo;

  // 2. Smooth 4-tap rotated bilateral upsample for quarter-res volumetric shafts
  vec3 volSum = vec3(0.0);
  float volWeight = 0.0;
  float volSigma = max(0.45, centerZ * 0.075);

  vec2 volOffsets[4];
  volOffsets[0] = vec2(0.70, 0.35) * uVolTexel;
  volOffsets[1] = vec2(-0.35, 0.70) * uVolTexel;
  volOffsets[2] = vec2(-0.70, -0.35) * uVolTexel;
  volOffsets[3] = vec2(0.35, -0.70) * uVolTexel;

  for (int i = 0; i < 4; i++) {
    vec4 v = texture(tVol, clamp(vUv + volOffsets[i], vec2(0.001), vec2(0.999)));
    float w = exp(-abs(v.a - centerZ) / volSigma) + 0.05;
    volSum += v.rgb * w;
    volWeight += w;
  }
  vec3 volScatter = volSum / max(volWeight, 1e-4);

  fragColor = vec4(worldCol + volScatter, 1.0);
}
`;

// Pass 3a: Jimenez 13-Tap Downsample + Soft HDR Prefilter + Karis Luminance Firefly Suppression (Pass 0)
const BLOOM_DOWNSAMPLE_FRAGMENT = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uUseKaris;
uniform float uThreshold;
uniform float uSoftKnee;

vec3 safePrefilter(vec3 c) {
  c = min(max(c, vec3(0.0)), vec3(32.0));
  if (uUseKaris < 0.5) {
    return c;
  }
  float br = max(c.r, max(c.g, c.b));
  float knee = uThreshold * uSoftKnee + 1e-5;
  float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
  soft = (soft * soft) / (4.0 * knee + 1e-5);
  float contrib = max(soft, br - uThreshold) / max(br, 1e-5);
  return c * max(0.0, contrib);
}

float karisWeight(vec3 c) {
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return 1.0 / (1.0 + lum);
}

vec3 sampleSrc(vec2 offset) {
  return safePrefilter(texture(tSrc, clamp(vUv + offset * uTexel, vec2(0.0005), vec2(0.9995))).rgb);
}

void main() {
  // Jimenez 13-tap filter layout
  vec3 a = sampleSrc(vec2(-2.0,  2.0));
  vec3 b = sampleSrc(vec2( 0.0,  2.0));
  vec3 c = sampleSrc(vec2( 2.0,  2.0));
  vec3 d = sampleSrc(vec2(-2.0,  0.0));
  vec3 e = sampleSrc(vec2( 0.0,  0.0));
  vec3 f = sampleSrc(vec2( 2.0,  0.0));
  vec3 g = sampleSrc(vec2(-2.0, -2.0));
  vec3 h = sampleSrc(vec2( 0.0, -2.0));
  vec3 i = sampleSrc(vec2( 2.0, -2.0));

  vec3 j = sampleSrc(vec2(-1.0,  1.0));
  vec3 k = sampleSrc(vec2( 1.0,  1.0));
  vec3 l = sampleSrc(vec2(-1.0, -1.0));
  vec3 m = sampleSrc(vec2( 1.0, -1.0));

  vec3 g0 = (j + k + l + m) * 0.25;
  vec3 g1 = (a + b + d + e) * 0.25;
  vec3 g2 = (b + c + e + f) * 0.25;
  vec3 g3 = (d + e + g + h) * 0.25;
  vec3 g4 = (e + f + h + i) * 0.25;

  vec3 result;
  if (uUseKaris > 0.5) {
    float w0 = karisWeight(g0) * 0.5;
    float w1 = karisWeight(g1) * 0.125;
    float w2 = karisWeight(g2) * 0.125;
    float w3 = karisWeight(g3) * 0.125;
    float w4 = karisWeight(g4) * 0.125;
    result = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / max(w0 + w1 + w2 + w3 + w4, 1e-5);
  } else {
    result = g0 * 0.5 + (g1 + g2 + g3 + g4) * 0.125;
  }

  fragColor = vec4(max(result, vec3(0.0)), 1.0);
}
`;

// Pass 3b: 9-Tap Tent Filter Additive Upsample
const BLOOM_UPSAMPLE_FRAGMENT = /* glsl */ `
precision highp float;
precision highp sampler2D;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uRadius;
uniform float uScale;

vec3 sampleSrc(vec2 offset) {
  return max(texture(tSrc, clamp(vUv + offset * uTexel * uRadius, vec2(0.0005), vec2(0.9995))).rgb, vec3(0.0));
}

void main() {
  vec3 a = sampleSrc(vec2(-1.0,  1.0));
  vec3 b = sampleSrc(vec2( 0.0,  1.0));
  vec3 c = sampleSrc(vec2( 1.0,  1.0));
  vec3 d = sampleSrc(vec2(-1.0,  0.0));
  vec3 e = sampleSrc(vec2( 0.0,  0.0));
  vec3 f = sampleSrc(vec2( 1.0,  0.0));
  vec3 g = sampleSrc(vec2(-1.0, -1.0));
  vec3 h = sampleSrc(vec2( 0.0, -1.0));
  vec3 i = sampleSrc(vec2( 1.0, -1.0));

  vec3 tent = (e * 4.0 + (b + d + f + h) * 2.0 + (a + c + g + i)) * (1.0 / 16.0);
  fragColor = vec4(tent * uScale, 1.0);
}
`;

// Pass 4: Unified Film-Grade Final Pass (Karis Bloom + Occluded Sun Glare + ACES RRT+ODT +
// Map Split-Tone Grade + Gentle Vignette + Exact Linear->sRGB + Triangular-PDF Dithering)
const FINAL_GRADE_FRAGMENT = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D tHdr;
uniform sampler2D tBloom;
uniform sampler2D tDepth;
uniform float uBloomStrength;
uniform float uExposure;
uniform vec3 uShadowTint;
uniform vec3 uHighlightTint;
uniform float uContrast;
uniform float uSaturation;
uniform float uAspect;
uniform vec2 uSunScreenPos;
uniform float uSunVisible;
uniform vec3 uSunGlareColor;
uniform float uSunGlareStrength;

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec3 RRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

vec3 ACESFilmic(vec3 color) {
  const mat3 ACESInputMat = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777)
  );
  const mat3 ACESOutputMat = mat3(
    vec3( 1.60475, -0.10208, -0.00327),
    vec3(-0.53108,  1.10813, -0.07276),
    vec3(-0.07367, -0.00605,  1.07602)
  );
  color = ACESInputMat * color;
  color = RRTAndODTFit(color);
  color = ACESOutputMat * color;
  return clamp(color, 0.0, 1.0);
}

vec3 linearToSrgb(vec3 c) {
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(max(c, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

void main() {
  vec3 col = max(texture(tHdr, vUv).rgb, vec3(0.0));
  vec3 bloom = max(texture(tBloom, vUv).rgb, vec3(0.0));
  col += bloom * uBloomStrength;

  // Optional subtle occluded sun lens glare (only when sky is unoccluded around sun disc)
  if (uSunVisible > 0.001 && uSunGlareStrength > 0.001) {
    vec2 sp = clamp(uSunScreenPos, vec2(0.005), vec2(0.995));
    float vis = 0.0;
    vis += step(0.99978, texture(tDepth, sp).r);
    vis += step(0.99978, texture(tDepth, clamp(sp + vec2( 0.006,  0.006), vec2(0.002), vec2(0.998))).r);
    vis += step(0.99978, texture(tDepth, clamp(sp + vec2(-0.006,  0.006), vec2(0.002), vec2(0.998))).r);
    vis += step(0.99978, texture(tDepth, clamp(sp + vec2( 0.006, -0.006), vec2(0.002), vec2(0.998))).r);
    vis += step(0.99978, texture(tDepth, clamp(sp + vec2(-0.006, -0.006), vec2(0.002), vec2(0.998))).r);
    float sunOpen = vis * 0.2;

    if (sunOpen > 0.01) {
      vec2 delta = (vUv - uSunScreenPos) * vec2(uAspect, 1.0);
      float dist = length(delta);
      float halo = exp(-dist * 4.2) * 0.16 + exp(-dist * 16.0) * 0.24;
      col += uSunGlareColor * (halo * sunOpen * uSunVisible * uSunGlareStrength);
    }
  }

  // Exact BakingLab / Three.js ACES exposure pre-scale (/ 0.6) so brightness matches Performance mode
  col *= (uExposure / 0.6);
  col = ACESFilmic(col);

  // Subtle map-tuned split-tone grade (shadows vs highlights) + contrast + saturation
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float shadowW = 1.0 - smoothstep(0.0, 0.48, lum);
  float highW = smoothstep(0.42, 1.0, lum);
  vec3 splitMult = mix(vec3(1.0), uShadowTint, shadowW * 0.65)
                 * mix(vec3(1.0), uHighlightTint, highW * 0.65);
  col *= splitMult;
  col = max(vec3(0.0), (col - 0.214) * uContrast + 0.214);
  float postLum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = clamp(mix(vec3(postLum), col, uSaturation), 0.0, 1.0);

  // Gentle edge vignette: 1.0 at center, ~0.82 at extreme corners
  float r = length((vUv - 0.5) * 1.41421356);
  float vignette = clamp(1.0 - 0.18 * pow(max(r, 1e-5), 2.5), 0.65, 1.0);
  col *= vignette;

  // Exact Linear -> sRGB encoding + zero-flicker triangular-PDF dithering (kills 8-bit sky banding)
  col = linearToSrgb(col);
  float dither = (ign(gl_FragCoord.xy) - ign(gl_FragCoord.xy + vec2(47.0, 17.0))) / 255.0;
  col = clamp(col + vec3(dither), 0.0, 1.0);

  fragColor = vec4(col, 1.0);
}
`;

// ============================================================================
// PostProcessPipeline Class
// ============================================================================

export class PostProcessPipeline {
  /**
   * @param {THREE.WebGLRenderer|null} renderer
   * @param {{ quality?: string, width?: number, height?: number, exposure?: number }} [options]
   */
  constructor(renderer, options = {}) {
    this.renderer = renderer || null;
    this.quality = VALID_QUALITIES.has(options.quality) ? options.quality : POST_QUALITY.ULTRA;
    this._baseExposure = typeof options.exposure === 'number' ? options.exposure : 1.06;
    this.width = Math.max(
      1,
      Math.floor(options.width || (typeof window !== 'undefined' ? window.innerWidth : 1280))
    );
    this.height = Math.max(
      1,
      Math.floor(options.height || (typeof window !== 'undefined' ? window.innerHeight : 720))
    );
    this.dpr = this._readPixelRatio();
    this.rtWidth = Math.max(1, Math.round(this.width * this.dpr));
    this.rtHeight = Math.max(1, Math.round(this.height * this.dpr));

    this.isSupported = this._detectSupport();
    this._disposed = false;
    this._volumetricConfig = null;

    // GPU resources (populated only when WebGL2 + HalfFloat RT is supported)
    this._quadScene = null;
    this._quadCamera = null;
    this._quadGeo = null;
    this._quadMesh = null;

    this.hdrWorldTarget = null;
    this.hdrCompositeTarget = null;
    this.ssaoTarget = null;
    this.volTarget = null;
    this.bloomMips = [];

    this._ssaoMat = null;
    this._volMat = null;
    this._worldCompMat = null;
    this._bloomDownMat = null;
    this._bloomUpMat = null;
    this._finalMat = null;

    // Reusable scratch vectors (zero per-frame allocations)
    this._sunDir = new THREE.Vector3(0.55, 0.72, 0.42).normalize();
    this._tmpCamPos = new THREE.Vector3();
    this._tmpCamFwd = new THREE.Vector3();
    this._tmpSunWorld = new THREE.Vector3();
    this._tmpSunNdc = new THREE.Vector3();

    if (this.isSupported) {
      try {
        this._initResources();
      } catch {
        this.isSupported = false;
        this._disposeGpuResources();
      }
    }

    this._syncRendererToneMapping();
    this.setVolumetricConfig(null);
  }

  _readPixelRatio() {
    if (this.renderer && typeof this.renderer.getPixelRatio === 'function') {
      return Math.max(1, Math.min(2, this.renderer.getPixelRatio() || 1));
    }
    return 1;
  }

  _detectSupport() {
    if (!this.renderer) {
      return false;
    }
    if (!this.renderer.capabilities || this.renderer.capabilities.isWebGL2 !== true) {
      return false;
    }
    if (typeof this.renderer.getContext !== 'function') {
      return false;
    }
    try {
      const gl = this.renderer.getContext();
      if (!gl || typeof gl.getExtension !== 'function') {
        return false;
      }
      const hasFloatColorBuffer = Boolean(
        gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')
      );
      return hasFloatColorBuffer;
    } catch {
      return false;
    }
  }

  _createRT(width, height, { depthBuffer = false, withDepthTexture = false } = {}) {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    const opts = {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer,
      stencilBuffer: false,
      generateMipmaps: false,
    };
    if (withDepthTexture) {
      const depthTex = new THREE.DepthTexture(w, h);
      depthTex.format = THREE.DepthFormat;
      depthTex.type = THREE.UnsignedIntType;
      depthTex.minFilter = THREE.NearestFilter;
      depthTex.magFilter = THREE.NearestFilter;
      depthTex.generateMipmaps = false;
      opts.depthTexture = depthTex;
    }
    return new THREE.WebGLRenderTarget(w, h, opts);
  }

  _initResources() {
    this._quadScene = new THREE.Scene();
    this._quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    // Single fullscreen triangle (no diagonal seam, minimal vertex work)
    this._quadGeo = new THREE.BufferGeometry();
    this._quadGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)
    );

    const w = this.rtWidth;
    const h = this.rtHeight;
    const halfW = Math.max(1, w >> 1);
    const halfH = Math.max(1, h >> 1);
    const quarterW = Math.max(1, w >> 2);
    const quarterH = Math.max(1, h >> 2);

    // Full-res HDR world target with DepthTexture + HDR composite target for Ultra + viewmodel
    this.hdrWorldTarget = this._createRT(w, h, { depthBuffer: true, withDepthTexture: true });
    this.hdrCompositeTarget = this._createRT(w, h, { depthBuffer: true, withDepthTexture: false });

    // Half-res SSAO & quarter-res Volumetrics
    this.ssaoTarget = this._createRT(halfW, halfH);
    this.volTarget = this._createRT(quarterW, quarterH);

    // 4-mip Karis dual-filter bloom pyramid (1/2, 1/4, 1/8, 1/16)
    this.bloomMips = [];
    let mw = halfW;
    let mh = halfH;
    for (let i = 0; i < BLOOM_MIP_COUNT; i++) {
      this.bloomMips.push(this._createRT(mw, mh));
      mw = Math.max(1, mw >> 1);
      mh = Math.max(1, mh >> 1);
    }

    const commonMatOpts = {
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERTEX,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false,
    };

    // Pass 1: SSAO Material
    this._ssaoMat = new THREE.RawShaderMaterial({
      ...commonMatOpts,
      fragmentShader: SSAO_FRAGMENT,
      uniforms: {
        tDepth: { value: this.hdrWorldTarget.depthTexture },
        uInvProjection: { value: new THREE.Matrix4() },
        uProjection: { value: new THREE.Matrix4() },
        uDepthTexel: { value: new THREE.Vector2(1 / w, 1 / h) },
        uAspect: { value: w / Math.max(1, h) },
        uRadius: { value: 0.68 },
        uStrength: { value: 1.32 },
      },
    });

    // Pass 2: Volumetric Shafts Material
    const apPosType = Array.from({ length: MAX_APERTURES }, () => new THREE.Vector4());
    const apExtInt = Array.from({ length: MAX_APERTURES }, () => new THREE.Vector4());
    const apNormal = Array.from({ length: MAX_APERTURES }, () => new THREE.Vector3(0, 0, 1));

    this._volMat = new THREE.RawShaderMaterial({
      ...commonMatOpts,
      fragmentShader: VOLUMETRIC_FRAGMENT,
      uniforms: {
        tDepth: { value: this.hdrWorldTarget.depthTexture },
        uInvProjection: { value: new THREE.Matrix4() },
        uCamWorldMatrix: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() },
        uSunDir: { value: this._sunDir.clone() },
        uVolTint: { value: new THREE.Vector3(1.0, 0.92, 0.78) },
        uVolEnabled: { value: 1.0 },
        uVolIntensity: { value: 0.55 },
        uVolDensity: { value: 0.16 },
        uAnisotropy: { value: 0.52 },
        uMaxDist: { value: 64.0 },
        uBaseHaze: { value: 0.022 },
        uHasTrussSlats: { value: 0.0 },
        uTrussSpacing: { value: 12.0 },
        uTrussWidth: { value: 0.55 },
        uCeilingY: { value: 9.7 },
        uApertureCount: { value: 0 },
        uAperturePosType: { value: apPosType },
        uApertureExtInt: { value: apExtInt },
        uApertureNormal: { value: apNormal },
      },
    });

    // Pass 2.5: Full-Res World Composite Material (Bilateral SSAO + Luminance Protection + Volumetrics)
    this._worldCompMat = new THREE.RawShaderMaterial({
      ...commonMatOpts,
      fragmentShader: WORLD_COMPOSITE_FRAGMENT,
      uniforms: {
        tWorld: { value: this.hdrWorldTarget.texture },
        tDepth: { value: this.hdrWorldTarget.depthTexture },
        tSsao: { value: this.ssaoTarget.texture },
        tVol: { value: this.volTarget.texture },
        uInvProjection: { value: new THREE.Matrix4() },
        uSsaoTexel: { value: new THREE.Vector2(1 / halfW, 1 / halfH) },
        uVolTexel: { value: new THREE.Vector2(1 / quarterW, 1 / quarterH) },
      },
    });

    // Pass 3a: Bloom Downsample (Jimenez 13-tap + Karis on Pass 0)
    this._bloomDownMat = new THREE.RawShaderMaterial({
      ...commonMatOpts,
      fragmentShader: BLOOM_DOWNSAMPLE_FRAGMENT,
      uniforms: {
        tSrc: { value: null },
        uTexel: { value: new THREE.Vector2(1 / w, 1 / h) },
        uUseKaris: { value: 1.0 },
        uThreshold: { value: 1.15 },
        uSoftKnee: { value: 0.45 },
      },
    });

    // Pass 3b: Bloom Tent Additive Upsample
    this._bloomUpMat = new THREE.RawShaderMaterial({
      ...commonMatOpts,
      blending: THREE.AdditiveBlending,
      transparent: true,
      fragmentShader: BLOOM_UPSAMPLE_FRAGMENT,
      uniforms: {
        tSrc: { value: null },
        uTexel: { value: new THREE.Vector2(1 / halfW, 1 / halfH) },
        uRadius: { value: 1.25 },
        uScale: { value: 0.72 },
      },
    });

    // Pass 4: Unified Film-Grade Final Pass
    this._finalMat = new THREE.RawShaderMaterial({
      ...commonMatOpts,
      fragmentShader: FINAL_GRADE_FRAGMENT,
      uniforms: {
        tHdr: { value: this.hdrWorldTarget.texture },
        tBloom: { value: this.bloomMips[0].texture },
        tDepth: { value: this.hdrWorldTarget.depthTexture },
        uBloomStrength: { value: 0.065 },
        uExposure: { value: this._baseExposure },
        uShadowTint: { value: MAP_GRADE_PRESETS.desert.shadowTint.clone() },
        uHighlightTint: { value: MAP_GRADE_PRESETS.desert.highlightTint.clone() },
        uContrast: { value: MAP_GRADE_PRESETS.desert.contrast },
        uSaturation: { value: MAP_GRADE_PRESETS.desert.saturation },
        uAspect: { value: w / Math.max(1, h) },
        uSunScreenPos: { value: new THREE.Vector2(0.5, 0.5) },
        uSunVisible: { value: 0.0 },
        uSunGlareColor: { value: new THREE.Vector3(1.0, 0.92, 0.76) },
        uSunGlareStrength: { value: 0.22 },
      },
    });

    this._quadMesh = new THREE.Mesh(this._quadGeo, this._finalMat);
    this._quadMesh.frustumCulled = false;
    this._quadScene.add(this._quadMesh);
  }

  _syncRendererToneMapping() {
    if (!this.renderer) {
      return;
    }
    if (this.isActive()) {
      this.renderer.toneMapping = THREE.NoToneMapping;
    } else {
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      if (typeof this.renderer.toneMappingExposure === 'number') {
        this.renderer.toneMappingExposure = this._baseExposure;
      }
    }
  }

  isActive() {
    return Boolean(
      !this._disposed && this.isSupported && this.quality !== POST_QUALITY.PERFORMANCE
    );
  }

  isSsaoActive() {
    return Boolean(this.isActive() && this.quality === POST_QUALITY.ULTRA);
  }

  isVolumetricsActive() {
    return Boolean(this.isActive() && this.quality === POST_QUALITY.ULTRA);
  }

  getQuality() {
    return this.quality;
  }

  /**
   * Switch graphics preset ('ultra' | 'high' | 'performance').
   * Restores ACESFilmicToneMapping in 'performance' mode and disables double-tonemapping in HDR modes.
   */
  setQuality(quality) {
    const normalized = typeof quality === 'string' ? quality.toLowerCase() : '';
    if (VALID_QUALITIES.has(normalized)) {
      this.quality = normalized;
    }
    this._syncRendererToneMapping();
    if (!this.isActive() && this.renderer && typeof this.renderer.setRenderTarget === 'function') {
      this.renderer.setRenderTarget(null);
    }
    return this.quality;
  }

  /**
   * Apply map-specific volumetric light shaft & split-tone film grade configuration.
   * Accepts output of MapBuilder.getVolumetricConfig().
   */
  setVolumetricConfig(config) {
    this._volumetricConfig = config || null;
    const presetKey = resolvePresetKey(config);
    const preset = MAP_GRADE_PRESETS[presetKey];

    // Update cached sun direction
    if (config?.sunDir) {
      this._sunDir
        .set(config.sunDir.x ?? 0.55, config.sunDir.y ?? 0.72, config.sunDir.z ?? 0.42)
        .normalize();
    } else {
      this._sunDir.set(0.55, 0.72, 0.42).normalize();
    }

    if (!this._volMat || !this._finalMat) {
      return;
    }

    const vu = this._volMat.uniforms;
    vu.uSunDir.value.copy(this._sunDir);
    vu.uVolEnabled.value = config?.enabled === false ? 0.0 : 1.0;

    const tintFallback =
      presetKey === 'industrial'
        ? new THREE.Vector3(0.76, 0.89, 1.05)
        : presetKey === 'range'
          ? new THREE.Vector3(0.96, 0.98, 1.0)
          : new THREE.Vector3(1.05, 0.91, 0.7);
    vu.uVolTint.value.copy(readColorVec3(config?.tint || config?.sunColor, tintFallback));

    // Calibrate density/intensity safely so shafts look crisp without ever white-outing
    const rawDensity = typeof config?.density === 'number' ? config.density : 0.16;
    const rawIntensity = typeof config?.intensity === 'number' ? config.intensity : 0.65;
    vu.uVolDensity.value = Math.max(0.0, Math.min(1.5, rawDensity));
    vu.uVolIntensity.value = Math.max(0.0, Math.min(2.5, rawIntensity));
    vu.uAnisotropy.value =
      typeof config?.anisotropy === 'number'
        ? Math.max(0.0, Math.min(0.88, config.anisotropy))
        : 0.52;
    vu.uMaxDist.value =
      typeof config?.maxDistance === 'number'
        ? Math.max(10.0, Math.min(120.0, config.maxDistance))
        : 64.0;
    vu.uBaseHaze.value = typeof config?.baseHaze === 'number' ? config.baseHaze : preset.baseHaze;

    // Truss slats (Cargo Depot industrial skylight shadows)
    vu.uHasTrussSlats.value = config?.hasTrussSlats ? 1.0 : 0.0;
    vu.uTrussSpacing.value =
      typeof config?.trussSpacing === 'number' && config.trussSpacing > 0
        ? config.trussSpacing
        : 12.0;
    vu.uTrussWidth.value =
      typeof config?.trussWidth === 'number' && config.trussWidth > 0 ? config.trussWidth : 0.55;
    vu.uCeilingY.value = typeof config?.ceilingY === 'number' ? config.ceilingY : 9.7;

    // Upload up to MAX_APERTURES analytical gobo apertures
    const apertures = Array.isArray(config?.apertures) ? config.apertures : [];
    const count = Math.min(MAX_APERTURES, apertures.length);
    vu.uApertureCount.value = count;
    for (let i = 0; i < count; i++) {
      const ap = apertures[i];
      const cx = ap.center?.x ?? ap.x ?? 0;
      const cy = ap.center?.y ?? ap.y ?? 9.7;
      const cz = ap.center?.z ?? ap.z ?? 0;
      const isPortal = ap.type === 'portal' ? 1.0 : 0.0;

      const hx = ap.halfExtents?.x ?? ap.hw ?? (ap.w ? ap.w * 0.5 : 3.0);
      const hy = ap.halfExtents?.y ?? ap.hh ?? (ap.h ? ap.h * 0.5 : 2.5);
      const hz = ap.halfExtents?.z ?? ap.hd ?? (ap.d ? ap.d * 0.5 : 1.5);
      const apInt = typeof ap.intensity === 'number' ? ap.intensity : 1.0;

      vu.uAperturePosType.value[i].set(cx, cy, cz, isPortal);
      vu.uApertureExtInt.value[i].set(hx, hy, hz, apInt);
      vu.uApertureNormal.value[i].set(
        ap.normal?.x ?? 0,
        ap.normal?.y ?? (isPortal > 0.5 ? 0 : -1),
        ap.normal?.z ?? (isPortal > 0.5 ? 1 : 0)
      );
    }

    // Update Final Film Grade uniforms
    const grade = config?.grade || {};
    const fu = this._finalMat.uniforms;
    fu.uShadowTint.value.copy(normalizeTint(grade.shadowTint, preset.shadowTint));
    fu.uHighlightTint.value.copy(normalizeTint(grade.highlightTint, preset.highlightTint));
    fu.uContrast.value =
      typeof grade.contrast === 'number'
        ? Math.max(0.85, Math.min(1.22, grade.contrast))
        : preset.contrast;
    fu.uSaturation.value =
      typeof grade.saturation === 'number'
        ? Math.max(0.8, Math.min(1.25, grade.saturation))
        : preset.saturation;
    fu.uExposure.value =
      typeof grade.exposure === 'number'
        ? Math.max(0.7, Math.min(1.45, grade.exposure))
        : preset.exposure;
    fu.uBloomStrength.value =
      typeof grade.bloomStrength === 'number'
        ? Math.max(0.0, Math.min(0.22, grade.bloomStrength))
        : preset.bloomStrength;
    fu.uSunGlareColor.value.copy(
      readColorVec3(config?.sunColor, new THREE.Vector3(1.0, 0.92, 0.78))
    );
    fu.uSunGlareStrength.value =
      typeof grade.sunGlareStrength === 'number'
        ? Math.max(0.0, Math.min(0.5, grade.sunGlareStrength))
        : preset.sunGlareStrength;
  }

  /**
   * Resize all GPU render targets cleanly without leaking textures or framebuffers.
   */
  resize(width, height) {
    this.width = Math.max(1, Math.floor(width || 1));
    this.height = Math.max(1, Math.floor(height || 1));
    this.dpr = this._readPixelRatio();

    const w = Math.max(1, Math.round(this.width * this.dpr));
    const h = Math.max(1, Math.round(this.height * this.dpr));
    if (w === this.rtWidth && h === this.rtHeight && this.hdrWorldTarget) {
      return;
    }
    this.rtWidth = w;
    this.rtHeight = h;

    if (!this.isSupported || this._disposed || !this.hdrWorldTarget) {
      return;
    }

    const halfW = Math.max(1, w >> 1);
    const halfH = Math.max(1, h >> 1);
    const quarterW = Math.max(1, w >> 2);
    const quarterH = Math.max(1, h >> 2);
    const aspect = w / Math.max(1, h);

    this.hdrWorldTarget.setSize(w, h);
    this.hdrCompositeTarget.setSize(w, h);
    this.ssaoTarget.setSize(halfW, halfH);
    this.volTarget.setSize(quarterW, quarterH);

    let mw = halfW;
    let mh = halfH;
    for (let i = 0; i < this.bloomMips.length; i++) {
      this.bloomMips[i].setSize(mw, mh);
      mw = Math.max(1, mw >> 1);
      mh = Math.max(1, mh >> 1);
    }

    this._ssaoMat.uniforms.uDepthTexel.value.set(1 / w, 1 / h);
    this._ssaoMat.uniforms.uAspect.value = aspect;
    this._worldCompMat.uniforms.uSsaoTexel.value.set(1 / halfW, 1 / halfH);
    this._worldCompMat.uniforms.uVolTexel.value.set(1 / quarterW, 1 / quarterH);
    this._finalMat.uniforms.uAspect.value = aspect;
  }

  _renderPass(material, target, clear = false) {
    this._quadMesh.material = material;
    this.renderer.setRenderTarget(target);
    if (clear) {
      this.renderer.clear(true, true, false);
    }
    this.renderer.render(this._quadScene, this._quadCamera);
  }

  _updateSunScreenUniforms(camera) {
    const fu = this._finalMat.uniforms;
    camera.getWorldPosition(this._tmpCamPos);
    camera.getWorldDirection(this._tmpCamFwd);

    const alignment = this._tmpCamFwd.dot(this._sunDir);
    if (alignment <= 0.12) {
      fu.uSunVisible.value = 0.0;
      return;
    }

    this._tmpSunWorld.copy(this._tmpCamPos).addScaledVector(this._sunDir, 200);
    this._tmpSunNdc.copy(this._tmpSunWorld).project(camera);

    const sx = this._tmpSunNdc.x * 0.5 + 0.5;
    const sy = this._tmpSunNdc.y * 0.5 + 0.5;
    const edgeDist = Math.max(Math.abs(this._tmpSunNdc.x), Math.abs(this._tmpSunNdc.y));
    const edgeFade = Math.max(0, Math.min(1, (1.35 - edgeDist) / 0.45));
    const facingFade = Math.max(0, Math.min(1, (alignment - 0.12) / 0.35));

    fu.uSunScreenPos.value.set(sx, sy);
    fu.uSunVisible.value = edgeFade * facingFade;
  }

  /**
   * Execute a full frame render (World -> [Ultra SSAO+Volumetrics] -> Viewmodel -> Karis Bloom -> ACES Grade)
   * or direct bypass in 'performance' / non-WebGL2 environments.
   *
   * @param {THREE.Scene} scene
   * @param {THREE.PerspectiveCamera} camera
   * @param {{ render: (renderer: THREE.WebGLRenderer) => void }|null} [viewmodel=null]
   */
  render(scene, camera, viewmodel = null) {
    if (!this.renderer || !scene || !camera) {
      return;
    }

    // Performance preset OR non-WebGL2 / mock fallback: direct zero-overhead bypass
    if (!this.isActive()) {
      this._syncRendererToneMapping();
      if (typeof this.renderer.setRenderTarget === 'function') {
        this.renderer.setRenderTarget(null);
      }
      if (typeof this.renderer.clear === 'function') {
        this.renderer.clear();
      }
      this.renderer.render(scene, camera);
      if (viewmodel && typeof viewmodel.render === 'function') {
        viewmodel.render(this.renderer);
      }
      return;
    }

    // Ensure no double-tonemapping during HDR passes
    if (this.renderer.toneMapping !== THREE.NoToneMapping) {
      this.renderer.toneMapping = THREE.NoToneMapping;
    }

    // 1. Render main 3D world into full-res HalfFloat HDR target + DepthTexture
    this.renderer.setRenderTarget(this.hdrWorldTarget);
    this.renderer.clear(true, true, false);
    this.renderer.render(scene, camera);

    // Sync camera matrices for depth-reconstructed passes
    let activeHdrTarget = this.hdrWorldTarget;

    if (this.quality === POST_QUALITY.ULTRA) {
      camera.getWorldPosition(this._tmpCamPos);

      // Pass 1: Half-Res Luminance-Protected Depth SSAO
      this._ssaoMat.uniforms.uInvProjection.value.copy(camera.projectionMatrixInverse);
      this._ssaoMat.uniforms.uProjection.value.copy(camera.projectionMatrix);
      this._renderPass(this._ssaoMat, this.ssaoTarget, false);

      // Pass 2: Quarter-Res Coherent Analytical gobo() Volumetric Light Shafts
      this._volMat.uniforms.uInvProjection.value.copy(camera.projectionMatrixInverse);
      this._volMat.uniforms.uCamWorldMatrix.value.copy(camera.matrixWorld);
      this._volMat.uniforms.uCamPos.value.copy(this._tmpCamPos);
      this._renderPass(this._volMat, this.volTarget, false);

      // Pass 2.5: Full-Res World Composite (Bilateral SSAO + Lum Protection + Rotated Bilateral Volumetrics)
      this._worldCompMat.uniforms.uInvProjection.value.copy(camera.projectionMatrixInverse);
      this._renderPass(this._worldCompMat, this.hdrCompositeTarget, false);

      activeHdrTarget = this.hdrCompositeTarget;
    }

    // 2. Render 3D Viewmodel depth-cleared directly onto active HDR target
    //    (Zero SSAO darkening & zero world volumetric fog on gun; muzzle flashes & optics get Karis Bloom + ACES!)
    if (viewmodel && typeof viewmodel.render === 'function') {
      this.renderer.setRenderTarget(activeHdrTarget);
      viewmodel.render(this.renderer);
    }

    // 3. Pass 3: Karis-Weighted Dual-Filter 4-Mip Bloom Pyramid
    let srcTex = activeHdrTarget.texture;
    let srcW = this.rtWidth;
    let srcH = this.rtHeight;
    for (let i = 0; i < this.bloomMips.length; i++) {
      const dst = this.bloomMips[i];
      this._bloomDownMat.uniforms.tSrc.value = srcTex;
      this._bloomDownMat.uniforms.uTexel.value.set(1 / Math.max(1, srcW), 1 / Math.max(1, srcH));
      this._bloomDownMat.uniforms.uUseKaris.value = i === 0 ? 1.0 : 0.0;
      this._renderPass(this._bloomDownMat, dst, false);
      srcTex = dst.texture;
      srcW = dst.width;
      srcH = dst.height;
    }

    // Additive 9-tap tent upsample back up to mip 0 (DO NOT clear destination!)
    for (let i = this.bloomMips.length - 1; i > 0; i--) {
      const src = this.bloomMips[i];
      const dst = this.bloomMips[i - 1];
      this._bloomUpMat.uniforms.tSrc.value = src.texture;
      this._bloomUpMat.uniforms.uTexel.value.set(
        1 / Math.max(1, src.width),
        1 / Math.max(1, src.height)
      );
      this._renderPass(this._bloomUpMat, dst, false);
    }

    // 4. Pass 4: Unified ACES RRT+ODT Film-Grade Final Pass -> Screen
    this._finalMat.uniforms.tHdr.value = activeHdrTarget.texture;
    this._finalMat.uniforms.tBloom.value = this.bloomMips[0].texture;
    if (this.quality === POST_QUALITY.ULTRA) {
      this._updateSunScreenUniforms(camera);
    } else {
      this._finalMat.uniforms.uSunVisible.value = 0.0;
    }
    this._renderPass(this._finalMat, null, true);
  }

  _disposeGpuResources() {
    if (this.hdrWorldTarget) {
      if (this.hdrWorldTarget.depthTexture) {
        this.hdrWorldTarget.depthTexture.dispose();
      }
      this.hdrWorldTarget.dispose();
      this.hdrWorldTarget = null;
    }
    if (this.hdrCompositeTarget) {
      this.hdrCompositeTarget.dispose();
      this.hdrCompositeTarget = null;
    }
    if (this.ssaoTarget) {
      this.ssaoTarget.dispose();
      this.ssaoTarget = null;
    }
    if (this.volTarget) {
      this.volTarget.dispose();
      this.volTarget = null;
    }
    for (const mip of this.bloomMips) {
      mip.dispose();
    }
    this.bloomMips = [];

    const mats = [
      this._ssaoMat,
      this._volMat,
      this._worldCompMat,
      this._bloomDownMat,
      this._bloomUpMat,
      this._finalMat,
    ];
    for (const m of mats) {
      if (m) {
        m.dispose();
      }
    }
    this._ssaoMat = null;
    this._volMat = null;
    this._worldCompMat = null;
    this._bloomDownMat = null;
    this._bloomUpMat = null;
    this._finalMat = null;

    if (this._quadGeo) {
      this._quadGeo.dispose();
      this._quadGeo = null;
    }
    this._quadMesh = null;
    this._quadScene = null;
    this._quadCamera = null;
  }

  dispose() {
    if (this._disposed) {
      return;
    }
    this._disposed = true;
    this._disposeGpuResources();
    if (this.renderer) {
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      if (typeof this.renderer.toneMappingExposure === 'number') {
        this.renderer.toneMappingExposure = this._baseExposure;
      }
      if (typeof this.renderer.setRenderTarget === 'function') {
        this.renderer.setRenderTarget(null);
      }
    }
  }
}
