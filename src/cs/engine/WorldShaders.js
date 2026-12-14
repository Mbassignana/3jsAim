/**
 * WorldShaders - Shared 4-channel seamless noise DataTexture, PBR world material
 * shader enhancements (world-space macro breakup, base sand/grime accumulation,
 * wet concrete puddles with Fresnel sky sheen, cloth sun back-scattering, and
 * height-exponential directional sun in-scattering fog), animated HDR drifting-cloud
 * sky shader, and 2-triangle tangent-space 3D parallax interior window shaders.
 */

import * as THREE from 'three';

let sharedNoiseTexture = null;

/**
 * Shared live atmosphere uniform objects referenced by all enhanced world materials
 * so switching maps or ticking time updates every shader with zero recompilation.
 */
export const WORLD_ATMOSPHERE = {
  uSunDir: { value: new THREE.Vector3(0.55, 0.72, 0.38).normalize() },
  uSunColor: { value: new THREE.Color(0xfff0cc) },
  uFogColor: { value: new THREE.Color(0xd8c4a4) },
  uFogSunColor: { value: new THREE.Color(0xffdfa8) },
  uFogDensity: { value: 0.0085 },
  uFogHeightFalloff: { value: 0.045 },
  uFogStart: { value: 18.0 },
  uSkyHorizonColor: { value: new THREE.Color(0xf4cfa0) },
  uSandDriftColor: { value: new THREE.Color(0xb89668) },
  uSandDriftStrength: { value: 1.0 },
  uPuddleStrength: { value: 0.0 },
  uTime: { value: 0.0 },
};

function hash2D(ix, iy, seed) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Fast power-of-two periodic tileable value noise evaluated over a precomputed grid.
 */
function buildPeriodicOctave(size, period, seed) {
  const mask = period - 1;
  const grid = new Float32Array(period * period);
  for (let gy = 0; gy < period; gy++) {
    const row = gy * period;
    for (let gx = 0; gx < period; gx++) {
      grid[row + gx] = hash2D(gx, gy, seed);
    }
  }

  const out = new Float32Array(size * size);
  const scale = period / size;
  const x0Arr = new Int32Array(size);
  const x1Arr = new Int32Array(size);
  const uxArr = new Float32Array(size);

  for (let x = 0; x < size; x++) {
    const fx = x * scale;
    const ix = Math.floor(fx);
    const tx = fx - ix;
    x0Arr[x] = ix & mask;
    x1Arr[x] = (ix + 1) & mask;
    uxArr[x] = tx * tx * tx * (tx * (tx * 6 - 15) + 10);
  }

  for (let y = 0; y < size; y++) {
    const fy = y * scale;
    const iy = Math.floor(fy);
    const ty = fy - iy;
    const y0 = (iy & mask) * period;
    const y1 = ((iy + 1) & mask) * period;
    const uy = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
    const outRow = y * size;

    for (let x = 0; x < size; x++) {
      const x0 = x0Arr[x];
      const x1 = x1Arr[x];
      const ux = uxArr[x];
      const a = grid[y0 + x0];
      const b = grid[y0 + x1];
      const c = grid[y1 + x0];
      const d = grid[y1 + x1];
      const top = a + (b - a) * ux;
      const bot = c + (d - c) * ux;
      out[outRow + x] = top + (bot - top) * uy;
    }
  }

  return out;
}

/**
 * Precompute a seamless tileable 512x512 RGBA multi-octave noise DataTexture:
 * - R: low-frequency clouds & macro architectural weathering stains
 * - G: mid-frequency domain warp & grime streaks
 * - B: fine surface grain & sand ripples
 * - A: high-frequency micro-speckle / mineral grit
 * Safe in headless/jsdom environments (uses plain Uint8Array, zero DOM/WebGL calls).
 */
export function createSharedNoiseTexture(size = 512) {
  const count = size * size;
  const data = new Uint8Array(count * 4);

  const o4 = buildPeriodicOctave(size, 4, 11);
  const o8a = buildPeriodicOctave(size, 8, 29);
  const o16a = buildPeriodicOctave(size, 16, 47);

  const o8b = buildPeriodicOctave(size, 8, 73);
  const o16b = buildPeriodicOctave(size, 16, 97);
  const o32b = buildPeriodicOctave(size, 32, 131);

  const o32c = buildPeriodicOctave(size, 32, 167);
  const o64c = buildPeriodicOctave(size, 64, 199);

  const o64d = buildPeriodicOctave(size, 64, 241);
  const o128d = buildPeriodicOctave(size, 128, 283);

  for (let i = 0; i < count; i++) {
    const r = o4[i] * 0.56 + o8a[i] * 0.3 + o16a[i] * 0.14;
    const g = o8b[i] * 0.5 + o16b[i] * 0.32 + o32b[i] * 0.18;
    const b = o32c[i] * 0.62 + o64c[i] * 0.38;
    const a = o64d[i] * 0.45 + o128d[i] * 0.55;

    const idx = i * 4;
    data[idx] = Math.max(0, Math.min(255, Math.round(r * 255)));
    data[idx + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
    data[idx + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
    data[idx + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Returns the process-wide shared 512x512 4-channel seamless noise DataTexture.
 */
export function getSharedNoiseTexture() {
  if (!sharedNoiseTexture) {
    sharedNoiseTexture = createSharedNoiseTexture(512);
  }
  return sharedNoiseTexture;
}

/**
 * Synchronize global world-shader atmosphere uniforms to the active map theme.
 */
export function syncWorldAtmosphere(theme, mapId = 'de_dustline') {
  const sunPos = theme?.sunPos || [44, 58, 30];
  WORLD_ATMOSPHERE.uSunDir.value.set(sunPos[0], sunPos[1], sunPos[2]).normalize();
  WORLD_ATMOSPHERE.uSunColor.value.setHex(theme?.sunColor ?? 0xfff0cc);
  WORLD_ATMOSPHERE.uSkyHorizonColor.value.setHex(theme?.skyBottom ?? 0xf4cfa0);

  if (theme?.skyStyle === 'industrial' || mapId === 'de_warehouse') {
    WORLD_ATMOSPHERE.uFogColor.value.setHex(0x3a4859);
    WORLD_ATMOSPHERE.uFogSunColor.value.setHex(0x98bede);
    WORLD_ATMOSPHERE.uFogDensity.value = 0.0105;
    WORLD_ATMOSPHERE.uFogHeightFalloff.value = 0.035;
    WORLD_ATMOSPHERE.uFogStart.value = 12.0;
    WORLD_ATMOSPHERE.uSandDriftColor.value.setHex(0x282e36);
    WORLD_ATMOSPHERE.uSandDriftStrength.value = 0.82;
    WORLD_ATMOSPHERE.uPuddleStrength.value = 1.0;
  } else if (theme?.skyStyle === 'range' || mapId === 'fy_aimyard') {
    WORLD_ATMOSPHERE.uFogColor.value.setHex(0xbccede);
    WORLD_ATMOSPHERE.uFogSunColor.value.setHex(0xfff1d6);
    WORLD_ATMOSPHERE.uFogDensity.value = 0.0052;
    WORLD_ATMOSPHERE.uFogHeightFalloff.value = 0.05;
    WORLD_ATMOSPHERE.uFogStart.value = 24.0;
    WORLD_ATMOSPHERE.uSandDriftColor.value.setHex(0x58606a);
    WORLD_ATMOSPHERE.uSandDriftStrength.value = 0.55;
    WORLD_ATMOSPHERE.uPuddleStrength.value = 0.0;
  } else if (theme?.skyStyle === 'jungle' || mapId === 'de_temple') {
    // Sunstone jungle ruins: misty emerald-sage jungle haze & warm golden solar scatter
    WORLD_ATMOSPHERE.uFogColor.value.setHex(0x7c9c88);
    WORLD_ATMOSPHERE.uFogSunColor.value.setHex(0xffe5a4);
    WORLD_ATMOSPHERE.uFogDensity.value = 0.0068;
    WORLD_ATMOSPHERE.uFogHeightFalloff.value = 0.042;
    WORLD_ATMOSPHERE.uFogStart.value = 22.0;
    WORLD_ATMOSPHERE.uSandDriftColor.value.setHex(0x3a5234);
    WORLD_ATMOSPHERE.uSandDriftStrength.value = 0.95;
    WORLD_ATMOSPHERE.uPuddleStrength.value = 0.0;
  } else if (theme?.skyStyle === 'kasbah' || mapId === 'de_mirage') {
    // Kasbah palace courtyard: warm rose-sandstone horizon haze & apricot sun scatter
    WORLD_ATMOSPHERE.uFogColor.value.setHex(0xcfb5a2);
    WORLD_ATMOSPHERE.uFogSunColor.value.setHex(0xffd6a0);
    WORLD_ATMOSPHERE.uFogDensity.value = 0.0062;
    WORLD_ATMOSPHERE.uFogHeightFalloff.value = 0.044;
    WORLD_ATMOSPHERE.uFogStart.value = 24.0;
    WORLD_ATMOSPHERE.uSandDriftColor.value.setHex(0xb07c58);
    WORLD_ATMOSPHERE.uSandDriftStrength.value = 0.88;
    WORLD_ATMOSPHERE.uPuddleStrength.value = 0.0;
  } else {
    // Sunlit desert (Sandstorm): cool-slate shade away from sun, warm golden haze toward sun
    WORLD_ATMOSPHERE.uFogColor.value.setHex(0xcabca6);
    WORLD_ATMOSPHERE.uFogSunColor.value.setHex(0xffe0aa);
    WORLD_ATMOSPHERE.uFogDensity.value = 0.0064;
    WORLD_ATMOSPHERE.uFogHeightFalloff.value = 0.045;
    WORLD_ATMOSPHERE.uFogStart.value = 24.0;
    WORLD_ATMOSPHERE.uSandDriftColor.value.setHex(0xb89668);
    WORLD_ATMOSPHERE.uSandDriftStrength.value = 1.0;
    WORLD_ATMOSPHERE.uPuddleStrength.value = 0.0;
  }
}

/**
 * Enhance any MeshStandardMaterial via onBeforeCompile with:
 * - Triplanar world-space macro albedo & roughness breakup (eliminates tiling on 82m walls)
 * - Height-based base-wall sand drift / grime accumulation (y < 1.25) & upper sun-bleach
 * - Organic world-space concrete puddles with low roughness (0.07-0.16) & Fresnel sheen
 * - Thin-surface cloth sun back-scattering (for draped market canopies)
 * - Height-exponential atmospheric fog with directional sun in-scattering
 */
export function enhanceWorldMaterial(mat, opts = {}) {
  if (!mat || mat.userData?.worldEnhanced) {
    return mat;
  }

  const noiseTex = opts.noiseTex || getSharedNoiseTexture();
  const atmosphere = opts.atmosphere || WORLD_ATMOSPHERE;
  const macroScale = opts.macroScale ?? 0.048;
  const macroStrength = opts.macroStrength ?? 0.18;
  const roughnessBreakup = opts.roughnessBreakup ?? 0.14;
  const baseWear = opts.baseWear !== false;
  const puddles = Boolean(opts.puddles);
  const translucentCloth = Boolean(opts.translucentCloth);
  const worldFog = opts.worldFog !== false;

  const cacheKey = `world_pbr_bw${baseWear ? 1 : 0}_pd${puddles ? 1 : 0}_tc${translucentCloth ? 1 : 0}_fg${worldFog ? 1 : 0}`;
  mat.userData = mat.userData || {};
  mat.userData.worldEnhanced = true;
  mat.userData.worldShaderCacheKey = cacheKey;
  mat.customProgramCacheKey = () => cacheKey;

  const prevCompile = mat.onBeforeCompile;

  mat.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') {
      prevCompile(shader, renderer);
    }

    shader.uniforms.uWorldNoiseTex = { value: noiseTex };
    shader.uniforms.uSunDir = atmosphere.uSunDir;
    shader.uniforms.uSunColor = atmosphere.uSunColor;
    shader.uniforms.uFogColor = atmosphere.uFogColor;
    shader.uniforms.uFogSunColor = atmosphere.uFogSunColor;
    shader.uniforms.uFogDensity = atmosphere.uFogDensity;
    shader.uniforms.uFogHeightFalloff = atmosphere.uFogHeightFalloff;
    shader.uniforms.uFogStart = atmosphere.uFogStart;
    shader.uniforms.uSkyHorizonColor = atmosphere.uSkyHorizonColor;
    shader.uniforms.uSandDriftColor = atmosphere.uSandDriftColor;
    shader.uniforms.uSandDriftStrength = atmosphere.uSandDriftStrength;
    shader.uniforms.uPuddleStrength = atmosphere.uPuddleStrength;
    shader.uniforms.uTime = atmosphere.uTime;
    shader.uniforms.uMacroScale = { value: macroScale };
    shader.uniforms.uMacroStrength = { value: macroStrength };
    shader.uniforms.uRoughnessBreakup = { value: roughnessBreakup };

    // Vertex shader: compute world position & world normal safely (including InstancedMesh!)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWsWorldPos;
varying vec3 vWsWorldNormal;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vec4 wsWorldPos4 = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  wsWorldPos4 = instanceMatrix * wsWorldPos4;
#endif
wsWorldPos4 = modelMatrix * wsWorldPos4;
vWsWorldPos = wsWorldPos4.xyz;
vec3 wsObjNorm = objectNormal;
#ifdef USE_INSTANCING
  wsObjNorm = mat3( instanceMatrix ) * wsObjNorm;
#endif
vWsWorldNormal = normalize( mat3( modelMatrix ) * wsObjNorm );`
      );

    // Fragment shader: declarations & fast triplanar noise helper
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
varying vec3 vWsWorldPos;
varying vec3 vWsWorldNormal;
uniform sampler2D uWorldNoiseTex;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uFogColor;
uniform vec3 uFogSunColor;
uniform float uFogDensity;
uniform float uFogHeightFalloff;
uniform float uFogStart;
uniform vec3 uSkyHorizonColor;
uniform vec3 uSandDriftColor;
uniform float uSandDriftStrength;
uniform float uPuddleStrength;
uniform float uTime;
uniform float uMacroScale;
uniform float uMacroStrength;
uniform float uRoughnessBreakup;

vec4 sampleWorldNoiseTriplanar(vec3 wp, vec3 wn, float scale) {
  vec3 w = abs(wn);
  w = max(w - 0.2, 0.001);
  w /= (w.x + w.y + w.z);
  vec4 nx = texture2D(uWorldNoiseTex, wp.zy * scale);
  vec4 ny = texture2D(uWorldNoiseTex, wp.xz * scale);
  vec4 nz = texture2D(uWorldNoiseTex, wp.xy * scale);
  return nx * w.x + ny * w.y + nz * w.z;
}`
    );

    // Color breakup, base-wall sand/grime accumulation, upper sun bleach & puddle mask
    const colorInject = [
      '#include <color_fragment>',
      'vec3 wsNormSafe = normalize(vWsWorldNormal);',
      'vec4 wsMacroNoise = sampleWorldNoiseTriplanar(vWsWorldPos, wsNormSafe, uMacroScale);',
      'vec4 wsDetailNoise = sampleWorldNoiseTriplanar(vWsWorldPos + vec3(17.3, 5.1, -11.7), wsNormSafe, uMacroScale * 3.6);',
      'if (uMacroStrength > 0.001) {',
      '  float wsMacroMod = (wsMacroNoise.r - 0.5) * 2.0 * uMacroStrength + (wsDetailNoise.g - 0.5) * (uMacroStrength * 0.45);',
      '  vec3 wsMineralShift = mix(vec3(0.965, 0.985, 1.02), vec3(1.035, 1.01, 0.965), wsMacroNoise.g);',
      '  diffuseColor.rgb *= clamp(1.0 + wsMacroMod, 0.72, 1.28);',
      '  diffuseColor.rgb *= mix(vec3(1.0), wsMineralShift, clamp(uMacroStrength * 2.4, 0.0, 0.65));',
      '}',
    ];

    if (baseWear) {
      colorInject.push(
        'float wsWallSide = 1.0 - smoothstep(0.65, 0.92, abs(wsNormSafe.y));',
        'float wsWearH = 1.25 + (wsMacroNoise.g - 0.5) * 0.72 + (wsDetailNoise.b - 0.5) * 0.26;',
        'float wsBaseMask = (1.0 - smoothstep(0.0, max(0.35, wsWearH), vWsWorldPos.y)) * wsWallSide * uSandDriftStrength;',
        'diffuseColor.rgb = mix(diffuseColor.rgb, uSandDriftColor * (0.82 + 0.34 * wsDetailNoise.b), clamp(wsBaseMask * 0.58, 0.0, 0.62));',
        'float wsHighBleach = smoothstep(2.6, 7.6, vWsWorldPos.y) * wsWallSide * (0.45 + 0.55 * wsMacroNoise.r);',
        'diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.06, 1.035, 0.985) + vec3(0.014, 0.011, 0.006), wsHighBleach * 0.38);'
      );
    }

    if (puddles) {
      colorInject.push(
        'float wsPuddleMask = 0.0;',
        'float wsWetHalo = 0.0;',
        'float wsPuddleUp = smoothstep(0.72, 0.95, wsNormSafe.y) * smoothstep(1.2, 0.25, abs(vWsWorldPos.y));',
        'if (uPuddleStrength > 0.001 && wsPuddleUp > 0.001) {',
        '  vec2 pUv = vWsWorldPos.xz * 0.052;',
        '  vec2 pWarp = (texture2D(uWorldNoiseTex, pUv * 1.55 + vec2(0.17, 0.63)).rg - 0.5) * 0.24;',
        '  vec4 pSample = texture2D(uWorldNoiseTex, pUv + pWarp);',
        '  vec4 pFine = texture2D(uWorldNoiseTex, vWsWorldPos.xz * 0.22);',
        '  float pVal = pSample.r * 0.66 + pSample.g * 0.24 + pFine.b * 0.10;',
        '  wsWetHalo = smoothstep(0.49, 0.61, pVal) * wsPuddleUp * uPuddleStrength;',
        '  wsPuddleMask = smoothstep(0.57, 0.66, pVal) * wsPuddleUp * uPuddleStrength;',
        '  diffuseColor.rgb *= mix(1.0, 0.44, wsWetHalo * 0.72 + wsPuddleMask * 0.28);',
        '}'
      );
    }

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      colorInject.join('\n')
    );

    // Roughness modulation (macro breakup + dry sand base + mirror-smooth puddles)
    const roughInject = [
      '#include <roughnessmap_fragment>',
      'if (uRoughnessBreakup > 0.001) {',
      '  roughnessFactor = clamp(roughnessFactor + (wsMacroNoise.g - 0.5) * uRoughnessBreakup + (wsDetailNoise.a - 0.5) * (uRoughnessBreakup * 0.45), 0.06, 0.98);',
      '}',
    ];
    if (baseWear) {
      roughInject.push(
        'roughnessFactor = mix(roughnessFactor, 0.94, clamp(wsBaseMask * 0.5, 0.0, 0.55));'
      );
    }
    if (puddles) {
      roughInject.push(
        'if (wsWetHalo > 0.001) {',
        '  roughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.34), wsWetHalo * (1.0 - wsPuddleMask));',
        '  roughnessFactor = mix(roughnessFactor, 0.07 + wsDetailNoise.a * 0.09, wsPuddleMask);',
        '}'
      );
    }
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      roughInject.join('\n')
    );

    // Smooth bump normal inside standing concrete puddles so specular reflections stay glassy
    if (puddles) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
if (wsPuddleMask > 0.001) {
  normal = normalize(mix(normal, nonPerturbedNormal, wsPuddleMask * 0.86));
}`
      );
    }

    // Lighting extensions: puddle Fresnel skylight sheen & thin-cloth sun back-scattering
    if (puddles || translucentCloth) {
      const lightInject = ['#include <lights_fragment_end>'];
      if (puddles) {
        lightInject.push(
          'if (wsPuddleMask > 0.001) {',
          '  float wsNdv = saturate(dot(geometryNormal, geometryViewDir));',
          '  float wsFresnel = pow(1.0 - wsNdv, 5.0);',
          '  vec3 wsPuddleSheen = mix(uSkyHorizonColor, vec3(0.76, 0.88, 1.0), 0.52) * (0.03 + 0.24 * wsFresnel);',
          '  reflectedLight.indirectSpecular += wsPuddleSheen * wsPuddleMask;',
          '}'
        );
      }
      if (translucentCloth) {
        lightInject.push(
          'vec3 wsClothN = wsNormSafe * (gl_FrontFacing ? 1.0 : -1.0);',
          'float wsBackScatter = max(-dot(wsClothN, uSunDir), 0.0) * 0.42;',
          'vec3 wsClothView = normalize(vWsWorldPos - cameraPosition);',
          'float wsForwardSun = pow(max(dot(wsClothView, uSunDir), 0.0), 4.0) * 0.24;',
          'reflectedLight.directDiffuse += diffuseColor.rgb * uSunColor * (wsBackScatter + wsForwardSun) * (0.78 + 0.22 * wsMacroNoise.r);'
        );
      }
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        lightInject.join('\n')
      );
    }

    // Height-exponential atmospheric fog with directional sun in-scattering (pre-tonemap linear HDR!)
    if (worldFog) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <tonemapping_fragment>',
          `{
  vec3 wsCamToFrag = vWsWorldPos - cameraPosition;
  float wsDist = length(wsCamToFrag);
  vec3 wsViewDir = wsCamToFrag / max(wsDist, 0.0001);
  float wsDistPast = max(0.0, wsDist - uFogStart);
  float wsAvgH = max(0.0, 0.5 * (cameraPosition.y + vWsWorldPos.y));
  float wsHeightAtten = exp(-wsAvgH * uFogHeightFalloff);
  float wsFogAmt = clamp(1.0 - exp(-wsDistPast * uFogDensity * wsHeightAtten), 0.0, 0.90);
  float wsSunAlign = max(dot(wsViewDir, uSunDir), 0.0);
  float wsSunScatter = pow(wsSunAlign, 6.0);
  vec3 wsFogCol = mix(uFogColor, uFogSunColor, clamp(wsSunScatter * 0.88, 0.0, 1.0));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, wsFogCol, wsFogAmt);
}
#include <tonemapping_fragment>`
        )
        .replace(
          '#include <fog_fragment>',
          '// Height-exponential sun in-scattering fog applied pre-tonemap'
        );
    }
  };

  mat.needsUpdate = true;
  return mat;
}

/**
 * Procedural HDR Drifting-Cloud Sky ShaderMaterial:
 * - Smooth Rayleigh & Mie sky dome gradient + subtle distant mesa/skyline horizon silhouette
 * - Domain-warped drifting clouds self-lit by a single sun-offset sample
 * - HDR sun disc (intensity > 3.0) + solar aureole driving Karis bloom & real CubeCamera IBL
 */
export function createHdrSkyMaterial(theme, noiseTex = null) {
  const sharedTex = noiseTex || getSharedNoiseTexture();
  const sunPos = theme?.sunPos || [44, 58, 30];
  const sunDir = new THREE.Vector3(sunPos[0], sunPos[1], sunPos[2]).normalize();
  const skyStyle = theme?.skyStyle || 'desert';
  const isIndustrial = skyStyle === 'industrial';
  const isRange = skyStyle === 'range';
  const isJungle = skyStyle === 'jungle';
  const isKasbah = skyStyle === 'kasbah';

  const skyZenith = new THREE.Color(
    theme?.skyTop ?? (isJungle ? 0x1d6870 : isKasbah ? 0x1d58b5 : 0x2665c4)
  );
  const skyMid = new THREE.Color(
    theme?.skyMid ?? (isJungle ? 0x5ca69c : isKasbah ? 0x6ba2dd : 0x6ea8e6)
  );
  const skyHorizon = new THREE.Color(
    theme?.skyBottom ?? (isJungle ? 0xe8d9a2 : isKasbah ? 0xf4be92 : 0xf4cfa0)
  );
  const groundColor = new THREE.Color(
    isIndustrial
      ? 0x232a34
      : isRange
        ? 0x5d6570
        : isJungle
          ? 0x324a34
          : isKasbah
            ? 0x9e6a4a
            : 0xa38056
  );
  const cloudLit = new THREE.Color(
    isIndustrial
      ? 0x9bb2c8
      : isRange
        ? 0xf7f9fc
        : isJungle
          ? 0xfff6dc
          : isKasbah
            ? 0xfff2e0
            : 0xfff5e2
  );
  const cloudShadow = new THREE.Color(
    isIndustrial
      ? 0x38485c
      : isRange
        ? 0x8ea8c6
        : isJungle
          ? 0x5e827a
          : isKasbah
            ? 0x8c97ba
            : 0x98acc4
  );
  const sunCore = new THREE.Color(
    isIndustrial ? 0xe8f4ff : isJungle ? 0xfff8de : isKasbah ? 0xfff6e2 : 0xfff8e6
  );
  const sunGlow = new THREE.Color(
    isIndustrial ? 0x9ec4eb : isJungle ? 0xffd984 : isKasbah ? 0xffbe82 : 0xffcf88
  );
  const silhouetteColor = new THREE.Color(
    isIndustrial
      ? 0x222c3a
      : isRange
        ? 0x7c92aa
        : isJungle
          ? 0x2e4c3f
          : isKasbah
            ? 0x9c6e58
            : 0xb8966e
  );
  const styleId = isIndustrial ? 1.0 : isRange ? 2.0 : isJungle ? 3.0 : isKasbah ? 4.0 : 0.0;

  return new THREE.ShaderMaterial({
    uniforms: {
      uNoiseTex: { value: sharedTex },
      uTime: { value: 0 },
      uSunDir: { value: sunDir },
      uSkyZenith: { value: skyZenith },
      uSkyMid: { value: skyMid },
      uSkyHorizon: { value: skyHorizon },
      uGroundColor: { value: groundColor },
      uCloudLit: { value: cloudLit },
      uCloudShadow: { value: cloudShadow },
      uSunCore: { value: sunCore },
      uSunGlow: { value: sunGlow },
      uSilhouetteColor: { value: silhouetteColor },
      uCloudCoverage: {
        value: isIndustrial ? 0.58 : isRange ? 0.34 : isJungle ? 0.48 : isKasbah ? 0.36 : 0.4,
      },
      uCloudContrast: { value: isIndustrial ? 0.55 : isJungle ? 0.78 : 0.72 },
      uSunDiscIntensity: { value: isIndustrial ? 3.4 : isJungle || isKasbah ? 4.8 : 4.6 },
      uStyleId: { value: styleId },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform sampler2D uNoiseTex;
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSkyZenith;
      uniform vec3 uSkyMid;
      uniform vec3 uSkyHorizon;
      uniform vec3 uGroundColor;
      uniform vec3 uCloudLit;
      uniform vec3 uCloudShadow;
      uniform vec3 uSunCore;
      uniform vec3 uSunGlow;
      uniform vec3 uSilhouetteColor;
      uniform float uCloudCoverage;
      uniform float uCloudContrast;
      uniform float uSunDiscIntensity;
      uniform float uStyleId;
      varying vec3 vDir;

      void main() {
        vec3 dir = normalize(vDir);
        float y = dir.y;
        float sunDot = max(dot(dir, uSunDir), 0.0);

        // Rayleigh multi-stop sky gradient
        vec3 sky;
        if (y >= 0.0) {
          float tMid = smoothstep(0.0, 0.32, y);
          float tTop = smoothstep(0.24, 0.88, y);
          sky = mix(uSkyHorizon, uSkyMid, tMid);
          sky = mix(sky, uSkyZenith, tTop);
        } else {
          float tGround = smoothstep(0.0, -0.32, y);
          sky = mix(uSkyHorizon, uGroundColor, tGround);
        }

        // Warm Mie atmospheric haze concentrated near horizon toward the sun
        float horizonBand = exp(-abs(y) * 5.2);
        float mieWide = pow(sunDot, 5.0) * (0.28 + 0.45 * horizonBand);
        float mieTight = pow(sunDot, 42.0) * 0.55;
        sky += uSunGlow * (mieWide + mieTight);

        // Domain-warped drifting clouds with single sun-offset self-lighting sample
        float cloudAlpha = 0.0;
        if (y > 0.012) {
          vec2 cloudUv = dir.xz / (y + 0.17) * 0.21;
          vec2 drift = vec2(uTime * 0.0042, uTime * 0.0019);
          vec4 warpSample = texture2D(uNoiseTex, cloudUv * 0.8 + drift * 0.65);
          vec2 warpedUv = cloudUv + (warpSample.rg - 0.5) * 0.17 + drift;
          vec4 cMain = texture2D(uNoiseTex, warpedUv);
          float rawDensity = cMain.r * 0.68 + cMain.g * 0.22 + cMain.b * 0.10;

          float threshold = 1.0 - uCloudCoverage;
          float density = smoothstep(threshold - 0.18, threshold + 0.24, rawDensity);
          float horizonFade = smoothstep(0.015, 0.17, y);
          cloudAlpha = density * horizonFade * 0.88;

          if (cloudAlpha > 0.002) {
            // Single sun-offset sample for self-shadowing & sunlit cloud crests
            vec2 sunStep = normalize(uSunDir.xz + vec2(0.0001)) * 0.036;
            float cSun = texture2D(uNoiseTex, warpedUv + sunStep).r;
            float selfLit = clamp((cMain.r - cSun) * 2.4 + 0.56, 0.0, 1.0);
            float silverLining = pow(sunDot, 10.0) * (1.0 - density * 0.55) * 0.65;
            vec3 cloudCol = mix(uCloudShadow, uCloudLit, mix(0.35, selfLit, uCloudContrast));
            cloudCol += uSunCore * silverLining;
            sky = mix(sky, cloudCol, cloudAlpha);
          }
        }

        // HDR Sun Disc & inner corona (intensity > 3.0 drives real Karis bloom!)
        float sunOcclude = 1.0 - cloudAlpha * 0.68;
        float aureole = pow(sunDot, 160.0) * 1.45 * sunOcclude;
        float sunDisc = smoothstep(0.9988, 0.99955, sunDot) * uSunDiscIntensity * sunOcclude;
        sky += uSunCore * (aureole + sunDisc);

        // Subtle distant horizon silhouettes (desert mesas / industrial skyline / jungle temples / kasbah minarets)
        float az = atan(dir.z, dir.x);
        float uAz = az * 0.15915494 + 0.5;
        float ridge = 0.0;
        float silOpacity = 0.55;
        if (uStyleId > 0.5 && uStyleId < 1.5) {
          // Industrial distant warehouse/crane skyline
          float b1 = step(0.45, fract(az * 3.8 + 0.2)) * 0.022;
          float b2 = step(0.68, fract(az * 7.5 + 0.7)) * 0.016;
          ridge = 0.016 + b1 + b2;
        } else if (uStyleId > 2.5 && uStyleId < 3.5) {
          // Sunstone tropical canopy + distant misty stepped stone ziggurat silhouettes
          float canopy = 0.022 + sin(az * 7.0) * 0.008 + cos(az * 17.0 + 0.6) * 0.005 + sin(az * 37.0) * 0.003;
          float pPhase = abs(fract(uAz * 3.0 + 0.12) - 0.5) * 2.0;
          float tier1 = step(pPhase, 0.22) * 0.022;
          float tier2 = step(pPhase, 0.14) * 0.018;
          float tier3 = step(pPhase, 0.075) * 0.014;
          float crown = step(pPhase, 0.036) * 0.009;
          ridge = max(canopy, 0.018 + tier1 + tier2 + tier3 + crown);
          silOpacity = 0.64;
        } else if (uStyleId > 3.5) {
          // Kasbah Mediterranean hills + terraced medina, rounded domes & slender minarets
          float hills = 0.015 + sin(az * 4.0) * 0.007 + cos(az * 9.0 + 0.8) * 0.004;
          float medina = 0.018 + step(0.36, fract(uAz * 18.0 + 0.1)) * 0.009 + step(0.64, fract(uAz * 31.0 + 0.4)) * 0.006;
          float dPhase = abs(fract(uAz * 5.0 + 0.18) - 0.5) * 2.0;
          float dNorm = min(1.0, dPhase / 0.14);
          float dome = sqrt(max(0.0, 1.0 - dNorm * dNorm)) * 0.022;
          float mPhase = abs(fract(uAz * 4.0 + 0.62) - 0.5) * 2.0;
          float minaret = max(step(mPhase, 0.024) * 0.044, step(mPhase, 0.010) * 0.055);
          ridge = max(hills, max(medina + dome, 0.016 + minaret));
          silOpacity = 0.58;
        } else {
          // Soft desert mesas / hills
          ridge = 0.016 + sin(az * 5.0) * 0.010 + cos(az * 11.0 + 1.2) * 0.006 + sin(az * 19.0) * 0.003;
        }
        float silMask = smoothstep(ridge + 0.006, ridge - 0.004, y) * smoothstep(-0.02, 0.004, y);
        sky = mix(sky, mix(uSilhouetteColor, uSkyHorizon, 0.40), silMask * silOpacity);

        gl_FragColor = vec4(sky, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: true,
  });
}

/**
 * 2-Triangle 3D Parallax Interior Window ShaderMaterial:
 * Tiny 5-step tangent-space parallax ray-cast with fwidth() anti-aliasing!
 * - 'desert_shutter': arched Mediterranean sandstone bay + recessed wooden louvered shutters + shadowed interior
 * - 'industrial_clerestory': deeply recessed steel-mullion factory clerestory bay with glowing sunlit sky/skylight glass
 * - 'temple_alcove': deep recessed Mesoamerican corbeled carved stone niche with creeping jungle vines & shadowed sanctuary
 */
export function createParallaxWindowMaterial(style = 'desert_shutter', noiseTex = null) {
  const sharedTex = noiseTex || getSharedNoiseTexture();
  const styleId = style === 'industrial_clerestory' ? 1.0 : style === 'temple_alcove' ? 2.0 : 0.0;

  return new THREE.ShaderMaterial({
    uniforms: {
      uNoiseTex: { value: sharedTex },
      uStyle: { value: styleId },
      uSunDir: WORLD_ATMOSPHERE.uSunDir,
      uSunColor: WORLD_ATMOSPHERE.uSunColor,
      uFogColor: WORLD_ATMOSPHERE.uFogColor,
      uFogSunColor: WORLD_ATMOSPHERE.uFogSunColor,
      uFogDensity: WORLD_ATMOSPHERE.uFogDensity,
      uFogHeightFalloff: WORLD_ATMOSPHERE.uFogHeightFalloff,
      uFogStart: WORLD_ATMOSPHERE.uFogStart,
    },
    extensions: {
      derivatives: true,
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vViewTS;

      void main() {
        vUv = uv;
        vec4 worldPos4 = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos4.xyz;

        vec3 T = normalize(mat3(modelMatrix) * vec3(1.0, 0.0, 0.0));
        vec3 B = normalize(mat3(modelMatrix) * vec3(0.0, 1.0, 0.0));
        vec3 N = normalize(mat3(modelMatrix) * vec3(0.0, 0.0, 1.0));
        vWorldNormal = N;

        vec3 toCam = cameraPosition - worldPos4.xyz;
        vViewTS = vec3(dot(toCam, T), dot(toCam, B), dot(toCam, N));

        gl_Position = projectionMatrix * viewMatrix * worldPos4;
      }
    `,
    fragmentShader: `
      uniform sampler2D uNoiseTex;
      uniform float uStyle;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform vec3 uFogSunColor;
      uniform float uFogDensity;
      uniform float uFogHeightFalloff;
      uniform float uFogStart;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vViewTS;

      float aaSmooth(float edge0, float edge1, float val) {
        float fw = max(fwidth(val), 0.002);
        return smoothstep(edge0 - fw, edge1 + fw, val);
      }

      void main() {
        vec2 uv = vUv;
        vec3 viewTS = normalize(vViewTS);
        float zSafe = max(abs(viewTS.z), 0.22);
        vec2 rayStep = (-viewTS.xy / zSafe);

        vec3 wn = normalize(vWorldNormal);
        float ndl = max(dot(wn, uSunDir), 0.0);
        vec4 macroN = texture2D(uNoiseTex, vWorldPos.xy * 0.08 + vWorldPos.zy * 0.08);
        vec3 col = vec3(0.0);

        if (uStyle < 0.5) {
          // === DESERT ARCHED SHUTTER BAY ===
          // Arched window opening SDF inside [0.14..0.86] x [0.10..0.88]
          vec2 p = uv - vec2(0.5, 0.54);
          float halfW = 0.34;
          float archR = 0.34;
          float boxD = max(abs(p.x) - halfW, max(-p.y - 0.42, p.y - 0.0));
          float circD = length(vec2(p.x, max(p.y, 0.0))) - archR;
          float archSdf = p.y > 0.0 ? circD : boxD;
          float fw = max(fwidth(archSdf), 0.004);
          float insideOpening = smoothstep(fw, -fw, archSdf);

          // Carved sandstone outer frame + proud stone sill
          vec3 frameStone = vec3(0.54, 0.43, 0.30) * (0.86 + 0.24 * macroN.r);
          float sillBand = smoothstep(0.12, 0.09, uv.y);
          float innerBevel = smoothstep(0.06, 0.0, abs(archSdf - 0.03));
          vec3 frameLit = frameStone * (0.42 + 0.72 * ndl + 0.14 * innerBevel);
          frameLit *= mix(1.0, 1.15, sillBand);
          // Subtle soft drop shadow beneath sill
          float sillShadow = smoothstep(0.0, 0.05, uv.y);
          frameLit *= (0.72 + 0.28 * sillShadow);

          // 5-step tangent-space parallax DDA into deep recessed shutter + dark room
          vec3 interiorCol = vec3(0.038, 0.025, 0.016);
          float hitDepth = 1.0;
          vec2 hitUv = uv;
          float roomDepth = 0.52;
          for (int i = 1; i <= 5; i++) {
            float d = float(i) / 5.0;
            vec2 sampleUv = uv + rayStep * (d * roomDepth);
            vec2 sp = sampleUv - vec2(0.5, 0.54);
            float sBox = max(abs(sp.x) - halfW, max(-sp.y - 0.42, sp.y - 0.0));
            float sCirc = length(vec2(sp.x, max(sp.y, 0.0))) - archR;
            float sSdf = sp.y > 0.0 ? sCirc : sBox;
            if (sSdf > 0.0 && hitDepth > 0.99) {
              hitDepth = d;
              hitUv = sampleUv;
            }
          }

          if (hitDepth < 0.99) {
            // Deep recessed plaster jamb / soffit reveal
            float depthAo = mix(0.75, 0.22, hitDepth);
            vec3 revealTone = vec3(0.46, 0.36, 0.24) * (0.35 + 0.55 * ndl) * depthAo;
            interiorCol = revealTone;
          } else {
            // Back room interior with faint warm shadowed plaster & cozy lantern bounce
            vec2 backUv = uv + rayStep * roomDepth;
            vec4 roomNoise = texture2D(uNoiseTex, backUv * 2.2);
            float warmCore = smoothstep(0.65, 0.08, length(backUv - vec2(0.5, 0.36)));
            interiorCol = vec3(0.055, 0.036, 0.022) * (0.7 + 0.5 * roomNoise.g)
              + vec3(0.24, 0.13, 0.045) * warmCore * (0.55 + 0.45 * macroN.g);
          }

          // Recessed wooden double-shutter louvers (at parallax depth 0.18) with fwidth AA!
          vec2 shutterUv = uv + rayStep * 0.14;
          float slatFreq = shutterUv.y * 17.0;
          float slatFw = max(fwidth(slatFreq), 0.04);
          float slatFrac = fract(slatFreq);
          float slatSolid = smoothstep(0.18 - slatFw, 0.18 + slatFw, slatFrac) *
                            (1.0 - smoothstep(0.78 - slatFw, 0.78 + slatFw, slatFrac));
          float centerStile = smoothstep(0.032 + fw, 0.014, abs(shutterUv.x - 0.5));
          float outerStile = smoothstep(0.30, 0.34, abs(shutterUv.x - 0.5));
          float crossRail = smoothstep(0.035 + fw, 0.015, abs(shutterUv.y - 0.48));
          float shutterMask = clamp(max(slatSolid * 0.85, max(centerStile, max(outerStile, crossRail))), 0.0, 1.0);

          vec3 woodCol = vec3(0.20, 0.12, 0.065) * (0.82 + 0.36 * texture2D(uNoiseTex, shutterUv * 3.5).b);
          float slatShade = 0.48 + 0.52 * slatFrac;
          vec3 shutterLit = woodCol * slatShade * (0.36 + 0.72 * ndl);

          vec3 cavityCol = mix(interiorCol, shutterLit, shutterMask);
          // Arch opening recess rim AO
          float rimAo = smoothstep(0.0, 0.07, -archSdf);
          cavityCol *= (0.58 + 0.42 * rimAo);

          col = mix(frameLit, cavityCol, insideOpening);
        } else if (uStyle < 1.5) {
          // === INDUSTRIAL CLERESTORY BAY ===
          float padX = 0.055;
          float padY = 0.09;
          float inX = aaSmooth(padX, padX + 0.008, uv.x) * (1.0 - aaSmooth(1.0 - padX - 0.008, 1.0 - padX, uv.x));
          float inY = aaSmooth(padY, padY + 0.012, uv.y) * (1.0 - aaSmooth(1.0 - padY - 0.012, 1.0 - padY, uv.y));
          float insideBay = inX * inY;

          // Dark industrial painted steel surround frame
          vec3 steelFrame = vec3(0.11, 0.13, 0.16) * (0.45 + 0.55 * ndl);

          // 5-step tangent-space parallax into deep concrete bay reveal & frosted sunlit glass
          float hitDepth = 1.0;
          float bayDepth = 0.44;
          for (int i = 1; i <= 5; i++) {
            float d = float(i) / 5.0;
            vec2 sUv = uv + rayStep * (d * bayDepth);
            if ((sUv.x < padX || sUv.x > 1.0 - padX || sUv.y < padY || sUv.y > 1.0 - padY) && hitDepth > 0.99) {
              hitDepth = d;
            }
          }

          vec3 interiorCol;
          if (hitDepth < 0.99) {
            float ao = mix(0.85, 0.30, hitDepth);
            interiorCol = vec3(0.16, 0.19, 0.23) * (0.45 + 0.55 * ndl) * ao;
          } else {
            // Back frosted industrial clerestory glass glowing softly with HDR daylight!
            vec2 glassUv = uv + rayStep * bayDepth;
            vec4 gNoise = texture2D(uNoiseTex, glassUv * 3.0);
            float skyGrad = mix(0.75, 1.35, clamp(glassUv.y, 0.0, 1.0));
            float grime = 0.72 + 0.28 * gNoise.r;
            // Subtle sunlit beam variation across clerestory panes (HDR > 1.6 for soft Karis bloom!)
            vec3 glassGlow = vec3(0.74, 0.88, 1.05) * skyGrad * grime * (1.35 + 0.55 * ndl);
            // Faint exterior structural louver slats behind frosted panes
            float louver = 0.82 + 0.18 * smoothstep(0.25, 0.75, fract(glassUv.y * 8.0));
            interiorCol = glassGlow * louver;
          }

          // Anti-aliased steel mullion grid bars (4 vertical bays x 2 horizontal rows)
          vec2 mullUv = uv + rayStep * 0.08;
          float vx = abs(fract(mullUv.x * 4.0) - 0.5);
          float vy = abs(fract(mullUv.y * 2.0) - 0.5);
          float fwX = max(fwidth(mullUv.x * 4.0), 0.02);
          float fwY = max(fwidth(mullUv.y * 2.0), 0.02);
          float barX = 1.0 - smoothstep(0.045 - fwX, 0.045 + fwX, 0.5 - vx);
          float barY = 1.0 - smoothstep(0.055 - fwY, 0.055 + fwY, 0.5 - vy);
          float mullMask = clamp(max(barX, barY), 0.0, 1.0);

          vec3 bayCol = mix(interiorCol, steelFrame * 1.15, mullMask);
          col = mix(steelFrame, bayCol, insideBay);
        } else {
          // === SUNSTONE TEMPLE CORBELED STONE ALCOVE WITH JUNGLE VINES ===
          // Wider Mesoamerican stepped corbeled arch opening SDF inside [0.11..0.89] x [0.09..0.89]
          float ax = abs(uv.x - 0.5);
          float topStep = uv.y > 0.78 ? 0.21 : (uv.y > 0.64 ? 0.30 : 0.39);
          float nicheDx = ax - topStep;
          float nicheDy = max(0.09 - uv.y, uv.y - 0.89);
          float nicheSdf = max(nicheDx, nicheDy);
          float fw = max(fwidth(nicheSdf), 0.004);
          float insideNiche = smoothstep(fw, -fw, nicheSdf);

          // Weathered mossy limestone outer lintel & stepped relief border (linear HDR matched to temple_stone!)
          vec4 stoneN = texture2D(uNoiseTex, uv * 2.6 + vWorldPos.xz * 0.04);
          vec3 limestone = vec3(0.155, 0.16, 0.125) * (0.80 + 0.30 * stoneN.r);
          // Subtle carved ochre/jade relief groove around niche perimeter
          float reliefRing = smoothstep(0.075, 0.052, nicheSdf) * smoothstep(0.015, 0.038, nicheSdf);
          vec3 frameStone = mix(limestone, vec3(0.21, 0.18, 0.115), reliefRing * 0.50);
          // Damp emerald moss clinging to lintel top & lower sill (linear greens)
          float mossMask = clamp((smoothstep(0.76, 0.96, uv.y) + smoothstep(0.18, 0.02, uv.y)) * (0.48 + 0.72 * stoneN.g), 0.0, 0.88);
          frameStone = mix(frameStone, vec3(0.05, 0.105, 0.038), mossMask * 0.68);
          float sillBand = smoothstep(0.10, 0.07, uv.y);
          vec3 frameLit = frameStone * (0.36 + 0.68 * ndl) * mix(1.0, 1.12, sillBand);
          frameLit *= (0.68 + 0.32 * smoothstep(0.0, 0.045, uv.y));

          // 5-step tangent-space parallax DDA into deep recessed temple stone niche
          float hitDepth = 1.0;
          float roomDepth = 0.64;
          for (int i = 1; i <= 5; i++) {
            float d = float(i) / 5.0;
            vec2 sUv = uv + rayStep * (d * roomDepth);
            float sax = abs(sUv.x - 0.5);
            float sTop = sUv.y > 0.78 ? 0.21 : (sUv.y > 0.64 ? 0.30 : 0.39);
            float sSdf = max(sax - sTop, max(0.09 - sUv.y, sUv.y - 0.89));
            if (sSdf > 0.0 && hitDepth > 0.99) {
              hitDepth = d;
            }
          }

          vec3 interiorCol;
          if (hitDepth < 0.99) {
            // Deep chiseled mossy stone jamb / corbeled soffit reveal (linear HDR)
            float depthAo = mix(0.72, 0.14, hitDepth);
            vec3 jambCol = mix(vec3(0.135, 0.14, 0.108), vec3(0.048, 0.098, 0.036), 0.32 * stoneN.g);
            interiorCol = jambCol * (0.30 + 0.56 * ndl) * depthAo;
          } else {
            // Shadowed deep temple sanctuary interior with faint warm amber brazier glow
            vec2 backUv = uv + rayStep * roomDepth;
            vec4 roomNoise = texture2D(uNoiseTex, backUv * 2.4);
            float emberCore = smoothstep(0.56, 0.06, length(backUv - vec2(0.5, 0.28)));
            interiorCol = vec3(0.012, 0.018, 0.013) * (0.65 + 0.55 * roomNoise.g)
              + vec3(0.18, 0.085, 0.024) * emberCore * (0.55 + 0.45 * macroN.g);
          }

          // Creeping emerald jungle vine strands hanging across upper alcove mouth (linear greens)
          vec2 vineUv = uv + rayStep * 0.10;
          float strandWave = sin(vineUv.x * 26.0 + macroN.r * 6.0) * 0.08 + sin(vineUv.x * 52.0) * 0.035;
          float hangLimit = 0.66 + strandWave - abs(vineUv.x - 0.5) * 0.42;
          float leafNoise = texture2D(uNoiseTex, vineUv * vec2(4.2, 5.5)).g;
          float vineMask = smoothstep(hangLimit - 0.06, hangLimit + 0.05, vineUv.y) * smoothstep(0.36, 0.62, leafNoise);
          vec3 vineCol = mix(vec3(0.038, 0.095, 0.035), vec3(0.095, 0.165, 0.052), leafNoise) * (0.44 + 0.64 * ndl);

          // Recessed stone rim AO inside niche
          float rimAo = smoothstep(0.0, 0.07, -nicheSdf);
          vec3 cavityCol = mix(interiorCol * (0.52 + 0.48 * rimAo), vineCol, clamp(vineMask * 0.90, 0.0, 1.0));
          col = mix(frameLit, cavityCol, insideNiche);
        }

        // Apply matching height-exponential + directional sun in-scattering world fog
        vec3 camToFrag = vWorldPos - cameraPosition;
        float dist = length(camToFrag);
        vec3 viewDir = camToFrag / max(dist, 0.0001);
        float distPast = max(0.0, dist - uFogStart);
        float avgH = max(0.0, 0.5 * (cameraPosition.y + vWorldPos.y));
        float fogAmt = clamp(1.0 - exp(-distPast * uFogDensity * exp(-avgH * uFogHeightFalloff)), 0.0, 0.90);
        float sunScatter = pow(max(dot(viewDir, uSunDir), 0.0), 6.0);
        vec3 fogCol = mix(uFogColor, uFogSunColor, clamp(sunScatter * 0.88, 0.0, 1.0));
        col = mix(col, fogCol, fogAmt);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    toneMapped: true,
  });
}
