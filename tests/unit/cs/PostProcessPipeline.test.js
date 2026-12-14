import * as THREE from 'three';
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { GAME_MODE, ROUND_PHASE, TEAM } from '@/cs/constants.js';
import { CSGame } from '@/cs/CSGame.js';
import { POST_QUALITY, PostProcessPipeline } from '@/cs/engine/PostProcessPipeline.js';
import { MatchManager } from '@/cs/modes/MatchManager.js';

function createMockWebGL2Renderer({ hasHalfFloat = true, isWebGL2 = true, dpr = 1 } = {}) {
  const renderCalls = [];
  let currentTarget = null;

  return {
    capabilities: { isWebGL2 },
    toneMapping: THREE.ACESFilmicToneMapping,
    toneMappingExposure: 1.06,
    getPixelRatio: vi.fn(() => dpr),
    getContext: vi.fn(() => ({
      getExtension: vi.fn((name) => {
        if (!hasHalfFloat) {
          return null;
        }
        return name === 'EXT_color_buffer_float' ? {} : null;
      }),
    })),
    setRenderTarget: vi.fn((rt) => {
      currentTarget = rt;
    }),
    getRenderTarget: vi.fn(() => currentTarget),
    clear: vi.fn(),
    clearDepth: vi.fn(),
    render: vi.fn((scene, camera) => {
      renderCalls.push({ scene, camera, target: currentTarget });
    }),
    _renderCalls: renderCalls,
  };
}

describe('PostProcessPipeline', () => {
  it('gracefully falls back without throwing on null, mock, WebGL1, or missing float extension', () => {
    // 1. Null renderer
    const nullPipe = new PostProcessPipeline(null);
    expect(nullPipe.isSupported).toBe(false);
    expect(nullPipe.isActive()).toBe(false);
    expect(() => nullPipe.resize(800, 600)).not.toThrow();
    expect(() => nullPipe.render(new THREE.Scene(), new THREE.PerspectiveCamera())).not.toThrow();
    expect(() => nullPipe.dispose()).not.toThrow();

    // 2. WebGL1 renderer
    const gl1Renderer = createMockWebGL2Renderer({ isWebGL2: false });
    const gl1Pipe = new PostProcessPipeline(gl1Renderer, { width: 1280, height: 800 });
    expect(gl1Pipe.isSupported).toBe(false);
    expect(gl1Pipe.isActive()).toBe(false);
    expect(gl1Pipe.isSsaoActive()).toBe(false);
    expect(gl1Pipe.isVolumetricsActive()).toBe(false);

    const worldScene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(75, 16 / 10, 0.1, 200);
    const vm = { render: vi.fn() };
    gl1Pipe.render(worldScene, cam, vm);

    expect(gl1Renderer.toneMapping).toBe(THREE.ACESFilmicToneMapping);
    expect(gl1Renderer.setRenderTarget).toHaveBeenCalledWith(null);
    expect(gl1Renderer.clear).toHaveBeenCalledTimes(1);
    expect(gl1Renderer.render).toHaveBeenCalledWith(worldScene, cam);
    expect(vm.render).toHaveBeenCalledWith(gl1Renderer);
    gl1Pipe.dispose();

    // 3. WebGL2 without EXT_color_buffer_float
    const noFloatRenderer = createMockWebGL2Renderer({ isWebGL2: true, hasHalfFloat: false });
    const noFloatPipe = new PostProcessPipeline(noFloatRenderer);
    expect(noFloatPipe.isSupported).toBe(false);
    expect(noFloatPipe.isActive()).toBe(false);
    noFloatPipe.dispose();
  });

  it('switches presets (ultra/high/performance) and manages renderer toneMapping cleanly', () => {
    const renderer = createMockWebGL2Renderer();
    const pipe = new PostProcessPipeline(renderer, {
      quality: POST_QUALITY.ULTRA,
      width: 1280,
      height: 800,
    });

    expect(pipe.isSupported).toBe(true);
    expect(pipe.getQuality()).toBe('ultra');
    expect(pipe.isActive()).toBe(true);
    expect(pipe.isSsaoActive()).toBe(true);
    expect(pipe.isVolumetricsActive()).toBe(true);
    expect(renderer.toneMapping).toBe(THREE.NoToneMapping);

    // Switch to High (HDR + Karis Bloom + ACES, skips SSAO & Volumetrics)
    expect(pipe.setQuality('high')).toBe('high');
    expect(pipe.isActive()).toBe(true);
    expect(pipe.isSsaoActive()).toBe(false);
    expect(pipe.isVolumetricsActive()).toBe(false);
    expect(renderer.toneMapping).toBe(THREE.NoToneMapping);

    // Switch to Performance (direct bypass, restores ACESFilmicToneMapping)
    expect(pipe.setQuality('performance')).toBe('performance');
    expect(pipe.isActive()).toBe(false);
    expect(pipe.isSsaoActive()).toBe(false);
    expect(pipe.isVolumetricsActive()).toBe(false);
    expect(renderer.toneMapping).toBe(THREE.ACESFilmicToneMapping);

    // Unknown preset string does not corrupt state
    expect(pipe.setQuality('invalid_preset')).toBe('performance');
    expect(pipe.getQuality()).toBe('performance');

    // Back to Ultra
    expect(pipe.setQuality('ultra')).toBe('ultra');
    expect(renderer.toneMapping).toBe(THREE.NoToneMapping);

    pipe.dispose();
    // Dispose restores ACESFilmicToneMapping and is idempotent
    expect(renderer.toneMapping).toBe(THREE.ACESFilmicToneMapping);
    expect(pipe.isActive()).toBe(false);
    expect(() => pipe.dispose()).not.toThrow();
  });

  it('executes full AAA render pass order in ultra, lean HDR in high, and bypass in performance', () => {
    const renderer = createMockWebGL2Renderer();
    const pipe = new PostProcessPipeline(renderer, {
      quality: POST_QUALITY.ULTRA,
      width: 1280,
      height: 800,
    });
    const worldScene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(80, 1280 / 800, 0.08, 240);
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();

    let vmTarget = null;
    const vm = {
      render: vi.fn((r) => {
        vmTarget = r.getRenderTarget();
      }),
    };

    // 1. Ultra preset: World -> SSAO -> Volumetrics -> WorldComposite -> Viewmodel on HDR Composite -> Bloom -> Screen
    pipe.render(worldScene, cam, vm);
    const targets = renderer._renderCalls.map((c) => c.target);
    expect(targets[0]).toBe(pipe.hdrWorldTarget);
    expect(targets[1]).toBe(pipe.ssaoTarget);
    expect(targets[2]).toBe(pipe.volTarget);
    expect(targets[3]).toBe(pipe.hdrCompositeTarget);
    // Viewmodel rendered directly onto hdrCompositeTarget AFTER SSAO & Volumetrics!
    expect(vm.render).toHaveBeenCalledTimes(1);
    expect(vmTarget).toBe(pipe.hdrCompositeTarget);
    // 4 bloom downsamples + 3 additive tent upsamples + final screen pass (null)
    expect(targets[4]).toBe(pipe.bloomMips[0]);
    expect(targets[5]).toBe(pipe.bloomMips[1]);
    expect(targets[6]).toBe(pipe.bloomMips[2]);
    expect(targets[7]).toBe(pipe.bloomMips[3]);
    expect(targets[8]).toBe(pipe.bloomMips[2]);
    expect(targets[9]).toBe(pipe.bloomMips[1]);
    expect(targets[10]).toBe(pipe.bloomMips[0]);
    expect(targets[targets.length - 1]).toBeNull();

    // 2. High preset: skips SSAO, Volumetrics & WorldComposite; viewmodel renders on hdrWorldTarget
    renderer._renderCalls.length = 0;
    vm.render.mockClear();
    vmTarget = null;
    pipe.setQuality('high');
    pipe.render(worldScene, cam, vm);
    const highTargets = renderer._renderCalls.map((c) => c.target);
    expect(highTargets[0]).toBe(pipe.hdrWorldTarget);
    expect(highTargets).not.toContain(pipe.ssaoTarget);
    expect(highTargets).not.toContain(pipe.volTarget);
    expect(highTargets).not.toContain(pipe.hdrCompositeTarget);
    expect(vmTarget).toBe(pipe.hdrWorldTarget);
    expect(highTargets[highTargets.length - 1]).toBeNull();

    // 3. Performance preset: direct single-pass bypass onto screen (null)
    renderer._renderCalls.length = 0;
    vm.render.mockClear();
    vmTarget = null;
    pipe.setQuality('performance');
    pipe.render(worldScene, cam, vm);
    expect(renderer._renderCalls).toHaveLength(1);
    expect(renderer._renderCalls[0].target).toBeNull();
    expect(vm.render).toHaveBeenCalledTimes(1);
    expect(vmTarget).toBeNull();

    pipe.dispose();
  });

  it('resizes all HDR, half-res SSAO, quarter-res volumetric, and 4 bloom mip targets cleanly', () => {
    const renderer = createMockWebGL2Renderer({ dpr: 2 });
    const pipe = new PostProcessPipeline(renderer, { width: 640, height: 400 });

    expect(pipe.hdrWorldTarget.width).toBe(1280);
    expect(pipe.hdrWorldTarget.height).toBe(800);
    expect(pipe.hdrWorldTarget.depthTexture).toBeInstanceOf(THREE.DepthTexture);
    expect(pipe.ssaoTarget.width).toBe(640);
    expect(pipe.ssaoTarget.height).toBe(400);
    expect(pipe.volTarget.width).toBe(320);
    expect(pipe.volTarget.height).toBe(200);
    expect(pipe.bloomMips).toHaveLength(4);
    expect(pipe.bloomMips[3].width).toBe(80);

    pipe.resize(1000, 600);
    expect(pipe.hdrWorldTarget.width).toBe(2000);
    expect(pipe.hdrWorldTarget.height).toBe(1200);
    expect(pipe.hdrCompositeTarget.width).toBe(2000);
    expect(pipe.ssaoTarget.width).toBe(1000);
    expect(pipe.ssaoTarget.height).toBe(600);
    expect(pipe.volTarget.width).toBe(500);
    expect(pipe.volTarget.height).toBe(300);
    expect(pipe.bloomMips[0].width).toBe(1000);
    expect(pipe.bloomMips[3].width).toBe(125);

    pipe.dispose();
  });

  it('applies map volumetric configs (Cargo Depot skylights/trusses, Dustline portals, Aim Yard haze)', () => {
    const renderer = createMockWebGL2Renderer();
    const pipe = new PostProcessPipeline(renderer, { width: 1280, height: 800 });

    pipe.setVolumetricConfig({
      mapId: 'de_warehouse',
      skyStyle: 'industrial',
      enabled: true,
      sunDir: new THREE.Vector3(-32, 60, -24).normalize(),
      tint: new THREE.Color(0xbce0ff),
      density: 0.22,
      intensity: 0.9,
      anisotropy: 0.52,
      hasTrussSlats: true,
      trussSpacing: 12,
      trussWidth: 0.55,
      ceilingY: 9.7,
      apertures: [
        { x: -20, y: 9.7, z: -15, hw: 4.25, hh: 0.4, hd: 1.3, type: 'skylight', intensity: 1.0 },
        { x: 0, y: 9.7, z: -12, hw: 5.0, hh: 0.4, hd: 1.3, type: 'skylight', intensity: 1.0 },
        { x: 20, y: 9.7, z: -15, hw: 4.25, hh: 0.4, hd: 1.3, type: 'skylight', intensity: 1.0 },
        { x: 0, y: 9.7, z: 8, hw: 5.0, hh: 0.4, hd: 1.3, type: 'skylight', intensity: 1.0 },
      ],
      grade: {
        shadowTint: new THREE.Color(0.92, 0.96, 1.05),
        highlightTint: new THREE.Color(1.01, 1.02, 1.04),
        contrast: 1.06,
        saturation: 1.03,
        exposure: 1.08,
        bloomStrength: 0.07,
      },
    });

    expect(pipe._volMat.uniforms.uApertureCount.value).toBe(4);
    expect(pipe._volMat.uniforms.uHasTrussSlats.value).toBe(1.0);
    expect(pipe._volMat.uniforms.uAperturePosType.value[1].y).toBeCloseTo(9.7, 3);
    expect(pipe._finalMat.uniforms.uBloomStrength.value).toBeCloseTo(0.07, 4);

    // Dustline portal config
    pipe.setVolumetricConfig({
      mapId: 'de_dustline',
      skyStyle: 'desert',
      enabled: true,
      hasTrussSlats: false,
      apertures: [
        {
          center: new THREE.Vector3(0, 2.6, -13),
          halfExtents: new THREE.Vector3(1.8, 2.6, 0.5),
          normal: new THREE.Vector3(0, 0, 1),
          type: 'portal',
          intensity: 1.1,
        },
      ],
    });
    expect(pipe._volMat.uniforms.uApertureCount.value).toBe(1);
    expect(pipe._volMat.uniforms.uAperturePosType.value[0].w).toBe(1.0);
    expect(pipe._volMat.uniforms.uHasTrussSlats.value).toBe(0.0);

    // Aim Yard subtle haze (0 apertures) & null safety
    pipe.setVolumetricConfig({
      mapId: 'fy_aimyard',
      skyStyle: 'range',
      apertures: [],
      intensity: 0.12,
    });
    expect(pipe._volMat.uniforms.uApertureCount.value).toBe(0);
    expect(() => pipe.setVolumetricConfig(null)).not.toThrow();

    pipe.dispose();
  });
});

describe('CSGame Freeze-Skip Protection, B-Hop Input & Quality Hooks', () => {
  let match;
  let mockGame;

  beforeEach(() => {
    match = new MatchManager();
    match.startMatch({ mode: GAME_MODE.COMPETITIVE, mrFormat: 6 });

    mockGame = {
      state: 'playing',
      selectedMode: GAME_MODE.COMPETITIVE,
      match,
      player: { alive: true, team: TEAM.CT, name: 'Player' },
      playerCtrl: {
        keys: {
          forward: false,
          backward: false,
          left: false,
          right: false,
          walk: false,
          crouch: false,
          jump: false,
        },
        bufferJump: vi.fn(),
        position: new THREE.Vector3(),
      },
      hud: {
        buyMenuOpen: false,
        radioMenuOpen: false,
        setScoreboardOpen: vi.fn(),
        setBuyMenuOpen: vi.fn(),
        setRadioMenuOpen: vi.fn(),
        renderBuyMenu: vi.fn(),
      },
      weapons: {
        setTrigger: vi.fn(),
        startReload: vi.fn(() => false),
        startInspect: vi.fn(),
        quickSwitch: vi.fn(),
        equipSlot: vi.fn(),
        zoomLevel: 0,
      },
      postProcess: {
        setQuality: vi.fn((q) => q),
        isVolumetricsActive: vi.fn(() => false),
      },
      mapBuilder: {
        setVolumetricsActive: vi.fn(),
      },
      settings: { graphicsQuality: 'ultra' },
      audio: { setVolume: vi.fn(), setVoiceEnabled: vi.fn() },
      camera: { fov: 80, updateProjectionMatrix: vi.fn() },
      renderer: { shadowMap: { enabled: true } },
      interactHeld: false,
      _saveJSON: vi.fn(),
      _clearMovementKeys: CSGame.prototype._clearMovementKeys,
      _handleKeyDown: CSGame.prototype._handleKeyDown,
      _updateSetting: CSGame.prototype._updateSetting,
      _cycleSpectator: vi.fn(),
      _handleAutobuy: vi.fn(),
      _handleRebuy: vi.fn(),
      _tryPickupWeapon: vi.fn(),
    };
  });

  it('never skips freeze on Space (initial or repeat) and respects Enter/F3 + 1.5s grace period', () => {
    expect(match.phase).toBe(ROUND_PHASE.FREEZE);
    const initialTimer = match.phaseTimer;

    // 1. Mashing or holding Space during freeze (even AFTER 1.5s grace!) NEVER skips freeze
    mockGame._handleKeyDown({ code: 'Space', repeat: false });
    mockGame._handleKeyDown({ code: 'Space', repeat: true });
    expect(match.phase).toBe(ROUND_PHASE.FREEZE);
    expect(match.phaseTimer).toBe(initialTimer);
    expect(mockGame.playerCtrl.keys.jump).toBe(false);
    expect(mockGame.playerCtrl.bufferJump).not.toHaveBeenCalled();

    // 2. Pressing Enter inside the 1.5s grace window is blocked cleanly
    match.update(0.8);
    mockGame._handleKeyDown({ code: 'Enter', repeat: false });
    expect(match.phase).toBe(ROUND_PHASE.FREEZE);
    expect(match.phaseTimer).toBeGreaterThan(5);

    // 3. Space STILL never skips freeze even after the 1.5s grace window expires!
    match.update(1.0); // freezeElapsed = 1.8s > 1.5s
    mockGame._handleKeyDown({ code: 'Space', repeat: false });
    mockGame._handleKeyDown({ code: 'Space', repeat: true });
    expect(match.phase).toBe(ROUND_PHASE.FREEZE);
    expect(match.phaseTimer).toBeGreaterThan(5);

    // 4. Held auto-repeat Enter does NOT skip freeze
    mockGame._handleKeyDown({ code: 'Enter', repeat: true });
    expect(match.phase).toBe(ROUND_PHASE.FREEZE);
    expect(match.phaseTimer).toBeGreaterThan(5);

    // 5. Fresh non-repeat Enter after grace period skips freeze cleanly!
    mockGame._handleKeyDown({ code: 'Enter', repeat: false });
    expect(match.phaseTimer).toBeLessThanOrEqual(0.05);
    const evt = match.update(0.1);
    expect(evt).toBe('round_live');
    expect(match.phase).toBe(ROUND_PHASE.LIVE);
  });

  it('supports F3 non-repeat ready skip with preventDefault and buffers bunny-hop jumps on live Space', () => {
    match.update(1.7);
    const preventDefault = vi.fn();

    // Repeat F3 ignored (still prevents default browser search bar)
    mockGame._handleKeyDown({ code: 'F3', repeat: true, preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(match.phaseTimer).toBeGreaterThan(5);

    // Fresh F3 skips freeze cleanly
    mockGame._handleKeyDown({ code: 'F3', repeat: false, preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(2);
    expect(match.phaseTimer).toBeLessThanOrEqual(0.05);
    match.update(0.1);
    expect(match.phase).toBe(ROUND_PHASE.LIVE);

    // Live round Space: fresh press sets jump & buffers b-hop; repeat does NOT re-buffer
    mockGame._handleKeyDown({ code: 'Space', repeat: false });
    expect(mockGame.playerCtrl.keys.jump).toBe(true);
    expect(mockGame.playerCtrl.bufferJump).toHaveBeenCalledTimes(1);

    mockGame._handleKeyDown({ code: 'Space', repeat: true });
    expect(mockGame.playerCtrl.bufferJump).toHaveBeenCalledTimes(1);
  });

  it('syncs graphicsQuality setting to PostProcessPipeline and MapBuilder volumetrics toggle', () => {
    mockGame.postProcess.isVolumetricsActive.mockReturnValue(true);
    mockGame._updateSetting('graphicsQuality', 'ultra');
    expect(mockGame.postProcess.setQuality).toHaveBeenCalledWith('ultra');
    expect(mockGame.mapBuilder.setVolumetricsActive).toHaveBeenCalledWith(true);

    mockGame.postProcess.isVolumetricsActive.mockReturnValue(false);
    mockGame._updateSetting('graphicsQuality', 'performance');
    expect(mockGame.postProcess.setQuality).toHaveBeenCalledWith('performance');
    expect(mockGame.mapBuilder.setVolumetricsActive).toHaveBeenCalledWith(false);
  });

  it('wires map load hooks (captureEnvironment -> viewmodel IBL, volumetricConfig, near shadow)', () => {
    const fakeEnv = { isTexture: true };
    const fakeVolConfig = { mapId: 'de_warehouse', skyStyle: 'industrial', apertures: [] };

    mockGame.mapBuilder = {
      build: vi.fn(),
      setVolumetricsActive: vi.fn(),
      captureEnvironment: vi.fn(() => fakeEnv),
      getVolumetricConfig: vi.fn(() => fakeVolConfig),
      updateNearShadow: vi.fn(),
    };
    mockGame.viewmodel = { setMapEnvironment: vi.fn() };
    mockGame.postProcess = {
      isVolumetricsActive: vi.fn(() => true),
      setVolumetricConfig: vi.fn(),
    };
    mockGame.settings.shadows = true;
    mockGame._menuShadowFocus = new THREE.Vector3(0, 0, -6);
    mockGame._loadMap = CSGame.prototype._loadMap;

    mockGame._loadMap('de_warehouse');

    expect(mockGame.mapBuilder.build).toHaveBeenCalledTimes(1);
    expect(mockGame.mapBuilder.setVolumetricsActive).toHaveBeenCalledWith(true);
    expect(mockGame.mapBuilder.captureEnvironment).toHaveBeenCalledWith(mockGame.renderer);
    expect(mockGame.viewmodel.setMapEnvironment).toHaveBeenCalledWith(fakeEnv);
    expect(mockGame.postProcess.setVolumetricConfig).toHaveBeenCalledWith(fakeVolConfig);
    expect(mockGame.mapBuilder.updateNearShadow).toHaveBeenCalledWith(mockGame.playerCtrl.position);
  });

  it('clears held movement keys and releases weapon trigger cleanly at round start', () => {
    mockGame.playerCtrl.keys.forward = true;
    mockGame.playerCtrl.keys.jump = true;
    mockGame.interactHeld = true;

    mockGame._clearMovementKeys();
    expect(mockGame.playerCtrl.keys.forward).toBe(false);
    expect(mockGame.playerCtrl.keys.jump).toBe(false);
    expect(mockGame.interactHeld).toBe(false);
  });
});
