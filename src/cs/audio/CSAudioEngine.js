/**
 * CSAudioEngine - Spatial 3D Procedural Web Audio Engine
 * Synthesizes punchy tactical weapon audio, headshot dinks, footsteps,
 * utility SFX, C4 beeps/explosions, and optional tactical radio voice callouts.
 */

export class CSAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.noiseBuffer = null;
    this.volume = 0.78;
    this.voiceEnabled = true;
    this.listenerPos = { x: 0, y: 1.7, z: 0 };
    this.listenerYaw = 0;
    this.occlusionProvider = null;
  }

  /**
   * Optional callback `(listenerPos, worldPos) => number` returning how many solid map walls
   * occlude the sound path so 3D gunshots & footsteps muffle cleanly behind masonry.
   * @param {((listenerPos: { x: number, y: number, z: number }, worldPos: { x: number, y: number, z: number }) => number) | null} fn
   */
  setOcclusionProvider(fn) {
    this.occlusionProvider = typeof fn === 'function' ? fn : null;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return true;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      return false;
    }
    try {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;

      // Soft dynamics compressor so overlapping gunfights stay loud & clean without clipping
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 18;
      comp.ratio.value = 6;
      comp.attack.value = 0.002;
      comp.release.value = 0.12;

      this.masterGain.connect(comp);
      comp.connect(this.ctx.destination);

      // Pre-generate 1.5s white noise buffer for gunshots, explosions, smoke, footsteps
      const sr = this.ctx.sampleRate;
      this.noiseBuffer = this.ctx.createBuffer(1, Math.floor(sr * 1.5), sr);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      return true;
    } catch {
      return false;
    }
  }

  setVolume(vol) {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.015);
    }
  }

  setVoiceEnabled(enabled) {
    this.voiceEnabled = Boolean(enabled);
  }

  updateListener(pos, yaw) {
    this.listenerPos.x = pos.x;
    this.listenerPos.y = pos.y;
    this.listenerPos.z = pos.z;
    this.listenerYaw = yaw;
  }

  /**
   * Create a destination node with stereo panning & distance rolloff for 3D world sounds
   * @param {{x:number,y:number,z:number}|null} worldPos
   * @param {number} maxDist
   * @returns {GainNode|null}
   */
  _createSpatialNode(worldPos, maxDist = 65) {
    if (!this.ctx || !this.masterGain) {
      return null;
    }
    const gain = this.ctx.createGain();
    if (!worldPos) {
      gain.gain.value = 1.0;
      gain.connect(this.masterGain);
      return gain;
    }

    const dx = worldPos.x - this.listenerPos.x;
    const dy = worldPos.y - this.listenerPos.y;
    const dz = worldPos.z - this.listenerPos.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist > maxDist) {
      return null;
    }

    let atten = Math.max(0.04, Math.pow(1 - dist / maxDist, 1.5));

    // Tactical acoustic wall occlusion: apply low-pass muffling when masonry blocks direct line of sight
    let occludingWalls = 0;
    if (this.occlusionProvider && dist > 1.2) {
      try {
        occludingWalls = Math.max(
          0,
          Number(this.occlusionProvider(this.listenerPos, worldPos)) || 0
        );
      } catch {
        occludingWalls = 0;
      }
    }
    if (occludingWalls > 0) {
      atten *= occludingWalls >= 2 ? 0.56 : 0.74;
    }
    gain.gain.value = atten;

    let tailNode = gain;
    if (occludingWalls > 0 && typeof this.ctx.createBiquadFilter === 'function') {
      const muffle = this.ctx.createBiquadFilter();
      muffle.type = 'lowpass';
      muffle.frequency.value = occludingWalls >= 2 ? 520 : 980;
      muffle.Q.value = 0.7;
      tailNode.connect(muffle);
      tailNode = muffle;
    }

    if (typeof this.ctx.createStereoPanner === 'function' && dist > 0.3) {
      // Right vector for Three.js YXZ camera with yaw around Y (forward = -sin(yaw), 0, -cos(yaw))
      const rightX = Math.cos(this.listenerYaw);
      const rightZ = -Math.sin(this.listenerYaw);
      const pan = Math.max(-0.95, Math.min(0.95, (dx * rightX + dz * rightZ) / dist));
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = pan;
      tailNode.connect(panner);
      panner.connect(this.masterGain);
    } else {
      tailNode.connect(this.masterGain);
    }
    return gain;
  }

  _playNoiseBurst(
    dest,
    {
      start = 0,
      duration = 0.15,
      filterType = 'bandpass',
      freq = 1000,
      q = 1,
      gainPeak = 0.5,
      freqEnd = null,
    }
  ) {
    if (!this.ctx || !this.noiseBuffer || !dest) {
      return;
    }
    const t = this.ctx.currentTime + start;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, t);
    filter.Q.value = q;
    if (freqEnd !== null) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t + duration);
    }

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(gainPeak, t + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, t + duration);

    src.connect(filter);
    filter.connect(env);
    env.connect(dest);
    src.start(t);
    src.stop(t + duration + 0.02);
  }

  _playTone(
    dest,
    { start = 0, duration = 0.12, type = 'sine', freq = 440, freqEnd = null, gainPeak = 0.3 }
  ) {
    if (!this.ctx || !dest) {
      return;
    }
    const t = this.ctx.currentTime + start;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (freqEnd !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t + duration);
    }

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(gainPeak, t + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, t + duration);

    osc.connect(env);
    env.connect(dest);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }

  /**
   * Play distinct layered gunshot sound per weapon profile
   */
  playWeaponFire(profile, worldPos = null) {
    if (!this.init()) {
      return;
    }
    const dest = this._createSpatialNode(
      worldPos,
      profile === 'awp' ? 110 : profile === 'usps' || profile === 'm4a1s' ? 32 : 75
    );
    if (!dest) {
      return;
    }

    switch (profile) {
      case 'ak47':
        // Deep bark + sharp metallic snap + mid crack
        this._playTone(dest, {
          type: 'sawtooth',
          freq: 165,
          freqEnd: 42,
          duration: 0.14,
          gainPeak: 0.55,
        });
        this._playNoiseBurst(dest, {
          filterType: 'bandpass',
          freq: 1650,
          freqEnd: 380,
          q: 0.9,
          duration: 0.18,
          gainPeak: 0.72,
        });
        this._playNoiseBurst(dest, {
          filterType: 'highpass',
          freq: 3400,
          duration: 0.045,
          gainPeak: 0.42,
        });
        break;
      case 'm4':
        // Crisp tight snap
        this._playTone(dest, {
          type: 'triangle',
          freq: 210,
          freqEnd: 58,
          duration: 0.1,
          gainPeak: 0.42,
        });
        this._playNoiseBurst(dest, {
          filterType: 'bandpass',
          freq: 2200,
          freqEnd: 650,
          q: 1.1,
          duration: 0.13,
          gainPeak: 0.62,
        });
        break;
      case 'm4a1s':
      case 'usps':
        // Iconic suppressed thwip!
        this._playTone(dest, {
          type: 'sine',
          freq: 340,
          freqEnd: 95,
          duration: 0.065,
          gainPeak: 0.28,
        });
        this._playNoiseBurst(dest, {
          filterType: 'bandpass',
          freq: 2800,
          freqEnd: 950,
          q: 2.2,
          duration: 0.075,
          gainPeak: 0.36,
        });
        break;
      case 'awp':
        // Thunderous cannon boom + long supersonic crack (bolt cycle audio triggered by onBoltEject)
        this._playTone(dest, {
          type: 'sawtooth',
          freq: 130,
          freqEnd: 28,
          duration: 0.34,
          gainPeak: 0.85,
        });
        this._playNoiseBurst(dest, {
          filterType: 'lowpass',
          freq: 2400,
          freqEnd: 180,
          duration: 0.46,
          gainPeak: 0.95,
        });
        this._playNoiseBurst(dest, {
          filterType: 'highpass',
          freq: 2800,
          duration: 0.08,
          gainPeak: 0.6,
        });
        break;
      case 'scout':
        this._playTone(dest, {
          type: 'triangle',
          freq: 180,
          freqEnd: 46,
          duration: 0.2,
          gainPeak: 0.62,
        });
        this._playNoiseBurst(dest, {
          filterType: 'bandpass',
          freq: 1900,
          freqEnd: 320,
          duration: 0.26,
          gainPeak: 0.72,
        });
        break;
      case 'deagle':
        // Piercing .50 cal crack
        this._playTone(dest, {
          type: 'sawtooth',
          freq: 240,
          freqEnd: 48,
          duration: 0.18,
          gainPeak: 0.68,
        });
        this._playNoiseBurst(dest, {
          filterType: 'bandpass',
          freq: 2100,
          freqEnd: 420,
          q: 0.7,
          duration: 0.24,
          gainPeak: 0.85,
        });
        break;
      case 'shotgun':
        this._playTone(dest, {
          type: 'sine',
          freq: 115,
          freqEnd: 32,
          duration: 0.26,
          gainPeak: 0.8,
        });
        this._playNoiseBurst(dest, {
          filterType: 'lowpass',
          freq: 1850,
          freqEnd: 240,
          duration: 0.32,
          gainPeak: 0.92,
        });
        break;
      case 'smg':
      case 'p90':
        this._playTone(dest, {
          type: 'triangle',
          freq: 270,
          freqEnd: 88,
          duration: 0.07,
          gainPeak: 0.34,
        });
        this._playNoiseBurst(dest, {
          filterType: 'bandpass',
          freq: 2400,
          freqEnd: 850,
          q: 1.3,
          duration: 0.085,
          gainPeak: 0.48,
        });
        break;
      case 'knife':
        this._playNoiseBurst(dest, {
          filterType: 'bandpass',
          freq: 1200,
          freqEnd: 3400,
          q: 2.0,
          duration: 0.11,
          gainPeak: 0.32,
        });
        break;
      default:
        // Viper-18 / Kestrel .40 crisp pistol pop
        this._playTone(dest, {
          type: 'triangle',
          freq: 250,
          freqEnd: 70,
          duration: 0.09,
          gainPeak: 0.38,
        });
        this._playNoiseBurst(dest, {
          filterType: 'bandpass',
          freq: 2300,
          freqEnd: 650,
          q: 1.0,
          duration: 0.11,
          gainPeak: 0.52,
        });
        break;
    }
  }

  playHeadshot(dinkedHelmet = true, worldPos = null) {
    if (!this.init()) {
      return;
    }
    const dest = this._createSpatialNode(worldPos, 45);
    if (!dest) {
      return;
    }
    if (dinkedHelmet) {
      // Iconic metallic helmet DINK!
      this._playTone(dest, {
        type: 'triangle',
        freq: 2150,
        freqEnd: 1620,
        duration: 0.14,
        gainPeak: 0.55,
      });
      this._playTone(dest, {
        type: 'sine',
        freq: 3480,
        freqEnd: 2700,
        duration: 0.11,
        gainPeak: 0.38,
      });
      this._playNoiseBurst(dest, {
        filterType: 'highpass',
        freq: 4200,
        duration: 0.035,
        gainPeak: 0.35,
      });
    } else {
      // Unarmored crisp headshot crunch
      this._playTone(dest, {
        type: 'sawtooth',
        freq: 520,
        freqEnd: 140,
        duration: 0.09,
        gainPeak: 0.45,
      });
      this._playNoiseBurst(dest, {
        filterType: 'bandpass',
        freq: 1800,
        duration: 0.06,
        gainPeak: 0.45,
      });
    }
  }

  playBodyHit(worldPos = null) {
    if (!this.init()) {
      return;
    }
    const dest = this._createSpatialNode(worldPos, 35);
    if (!dest) {
      return;
    }
    this._playTone(dest, { type: 'sine', freq: 190, freqEnd: 75, duration: 0.065, gainPeak: 0.32 });
    this._playNoiseBurst(dest, {
      filterType: 'lowpass',
      freq: 900,
      duration: 0.04,
      gainPeak: 0.24,
    });
  }

  /**
   * Visceral melee impact audio: metallic wall spark, crisp flesh slash, or lethal backstab crunch.
   */
  playKnifeHit({ isBackstab = false, isHeavy = false, isWorld = false, worldPos = null } = {}) {
    if (!this.init()) {
      return;
    }
    const dest = this._createSpatialNode(worldPos, 32);
    if (!dest) {
      return;
    }
    if (isWorld) {
      // Crisp metallic wall scrape / spark
      this._playTone(dest, {
        type: 'triangle',
        freq: 2950,
        freqEnd: 1700,
        duration: 0.095,
        gainPeak: 0.3,
      });
      this._playNoiseBurst(dest, {
        filterType: 'highpass',
        freq: 2800,
        duration: 0.055,
        gainPeak: 0.28,
      });
      return;
    }
    if (isBackstab) {
      // Visceral heavy backstab crunch + steel ring
      this._playTone(dest, {
        type: 'sawtooth',
        freq: 240,
        freqEnd: 52,
        duration: 0.16,
        gainPeak: 0.58,
      });
      this._playTone(dest, {
        type: 'triangle',
        freq: 1950,
        freqEnd: 920,
        duration: 0.11,
        gainPeak: 0.36,
      });
      this._playNoiseBurst(dest, {
        filterType: 'bandpass',
        freq: 1350,
        freqEnd: 420,
        q: 1.2,
        duration: 0.12,
        gainPeak: 0.52,
      });
      return;
    }
    // Crisp flesh slash / heavy stab thud
    this._playTone(dest, {
      type: 'triangle',
      freq: isHeavy ? 210 : 280,
      freqEnd: isHeavy ? 62 : 95,
      duration: isHeavy ? 0.12 : 0.085,
      gainPeak: isHeavy ? 0.48 : 0.36,
    });
    this._playNoiseBurst(dest, {
      filterType: 'bandpass',
      freq: isHeavy ? 1500 : 2100,
      freqEnd: 600,
      q: 1.5,
      duration: isHeavy ? 0.085 : 0.06,
      gainPeak: isHeavy ? 0.42 : 0.32,
    });
  }

  /**
   * Punchy multi-stage bolt-action sniper cocking or pump-action shotgun cycling audio
   * @param {boolean} [isPump=false]
   */
  playBoltCycle(isPump = false) {
    if (!this.init()) {
      return;
    }
    const dest = this._createSpatialNode(null);
    if (!dest) {
      return;
    }

    if (isPump) {
      // Pump-action chuck-back (forend slide rear + shell hull pop) -> chuck-forward lock
      this._playTone(dest, {
        start: 0,
        type: 'triangle',
        freq: 420,
        freqEnd: 190,
        duration: 0.055,
        gainPeak: 0.24,
      });
      this._playNoiseBurst(dest, {
        start: 0.005,
        filterType: 'bandpass',
        freq: 1350,
        freqEnd: 920,
        q: 1.8,
        duration: 0.09,
        gainPeak: 0.34,
      });
      this._playTone(dest, {
        start: 0.05,
        type: 'sine',
        freq: 2900,
        freqEnd: 2100,
        duration: 0.035,
        gainPeak: 0.07,
      });

      this._playNoiseBurst(dest, {
        start: 0.16,
        filterType: 'bandpass',
        freq: 1750,
        freqEnd: 2400,
        q: 2.0,
        duration: 0.08,
        gainPeak: 0.36,
      });
      this._playTone(dest, {
        start: 0.18,
        type: 'square',
        freq: 640,
        freqEnd: 310,
        duration: 0.045,
        gainPeak: 0.2,
      });
      return;
    }

    // Bolt-action sniper:
    // 1. Bolt handle lift click + steel slide back scrape
    this._playTone(dest, {
      start: 0,
      type: 'square',
      freq: 1180,
      freqEnd: 740,
      duration: 0.032,
      gainPeak: 0.15,
    });
    this._playNoiseBurst(dest, {
      start: 0.015,
      filterType: 'bandpass',
      freq: 2600,
      freqEnd: 1750,
      q: 3.2,
      duration: 0.095,
      gainPeak: 0.25,
    });

    // 2. Ejected brass casing metallic clink
    this._playTone(dest, {
      start: 0.06,
      type: 'sine',
      freq: 4250,
      freqEnd: 3820,
      duration: 0.075,
      gainPeak: 0.1,
    });
    this._playTone(dest, {
      start: 0.068,
      type: 'triangle',
      freq: 6100,
      freqEnd: 5600,
      duration: 0.05,
      gainPeak: 0.055,
    });

    // 3. Bolt push forward & chambering slide
    this._playNoiseBurst(dest, {
      start: 0.24,
      filterType: 'bandpass',
      freq: 1900,
      freqEnd: 2900,
      q: 2.8,
      duration: 0.085,
      gainPeak: 0.24,
    });
    this._playTone(dest, {
      start: 0.3,
      type: 'triangle',
      freq: 520,
      freqEnd: 210,
      duration: 0.045,
      gainPeak: 0.17,
    });

    // 4. Bolt handle lock-down detent snap
    this._playTone(dest, {
      start: 0.36,
      type: 'square',
      freq: 860,
      freqEnd: 1320,
      duration: 0.038,
      gainPeak: 0.16,
    });
    this._playNoiseBurst(dest, {
      start: 0.365,
      filterType: 'highpass',
      freq: 3800,
      duration: 0.025,
      gainPeak: 0.14,
    });
  }

  /**
   * Tailored weapon-specific multi-stage reload SFX
   * @param {string} [weaponId='ak47']
   */
  playReloadSound(weaponId = 'ak47') {
    if (!this.init()) {
      return;
    }
    const dest = this._createSpatialNode(null);
    if (!dest) {
      return;
    }

    if (weaponId === 'nova') {
      // Tilt shotgun -> rhythmic shell clicks into tube -> final pump rack
      this._playNoiseBurst(dest, {
        start: 0.08,
        filterType: 'bandpass',
        freq: 1100,
        duration: 0.05,
        gainPeak: 0.14,
      });
      const shellTimes = [0.42, 0.85, 1.28, 1.7];
      for (const st of shellTimes) {
        this._playTone(dest, {
          start: st,
          type: 'triangle',
          freq: 820,
          freqEnd: 1240,
          duration: 0.032,
          gainPeak: 0.16,
        });
        this._playNoiseBurst(dest, {
          start: st + 0.015,
          filterType: 'bandpass',
          freq: 2100,
          q: 2.4,
          duration: 0.04,
          gainPeak: 0.16,
        });
      }
      this._playNoiseBurst(dest, {
        start: 2.18,
        filterType: 'bandpass',
        freq: 1400,
        freqEnd: 950,
        q: 1.8,
        duration: 0.08,
        gainPeak: 0.28,
      });
      this._playNoiseBurst(dest, {
        start: 2.38,
        filterType: 'bandpass',
        freq: 1800,
        freqEnd: 2500,
        q: 2.0,
        duration: 0.075,
        gainPeak: 0.3,
      });
      this._playTone(dest, {
        start: 2.4,
        type: 'square',
        freq: 620,
        freqEnd: 320,
        duration: 0.04,
        gainPeak: 0.18,
      });
      return;
    }

    if (weaponId === 'awp' || weaponId === 'ssg08') {
      // Heavy box-mag release -> fresh box-mag lock -> crisp bolt cycle check
      this._playTone(dest, {
        start: 0.22,
        type: 'square',
        freq: 540,
        freqEnd: 340,
        duration: 0.045,
        gainPeak: 0.16,
      });
      this._playNoiseBurst(dest, {
        start: 0.34,
        filterType: 'bandpass',
        freq: 1250,
        freqEnd: 820,
        q: 2.0,
        duration: 0.09,
        gainPeak: 0.22,
      });
      this._playTone(dest, {
        start: 1.38,
        type: 'triangle',
        freq: 380,
        freqEnd: 680,
        duration: 0.055,
        gainPeak: 0.22,
      });
      this._playNoiseBurst(dest, {
        start: 1.46,
        filterType: 'bandpass',
        freq: 1650,
        q: 2.2,
        duration: 0.06,
        gainPeak: 0.24,
      });
      this._playNoiseBurst(dest, {
        start: 2.2,
        filterType: 'bandpass',
        freq: 2450,
        freqEnd: 1700,
        q: 3.0,
        duration: 0.09,
        gainPeak: 0.22,
      });
      this._playTone(dest, {
        start: 2.48,
        type: 'square',
        freq: 840,
        freqEnd: 1280,
        duration: 0.04,
        gainPeak: 0.16,
      });
      return;
    }

    if (weaponId === 'p90') {
      // Top translucent mag unclip & lift -> drop fresh mag & palm slap -> side charging snap
      this._playTone(dest, {
        start: 0.24,
        type: 'square',
        freq: 920,
        freqEnd: 600,
        duration: 0.04,
        gainPeak: 0.14,
      });
      this._playNoiseBurst(dest, {
        start: 0.38,
        filterType: 'bandpass',
        freq: 1900,
        duration: 0.08,
        gainPeak: 0.2,
      });
      this._playTone(dest, {
        start: 1.5,
        type: 'triangle',
        freq: 310,
        freqEnd: 160,
        duration: 0.07,
        gainPeak: 0.26,
      });
      this._playNoiseBurst(dest, {
        start: 1.52,
        filterType: 'lowpass',
        freq: 1100,
        duration: 0.07,
        gainPeak: 0.28,
      });
      this._playNoiseBurst(dest, {
        start: 2.34,
        filterType: 'bandpass',
        freq: 2600,
        q: 2.5,
        duration: 0.06,
        gainPeak: 0.2,
      });
      this._playTone(dest, {
        start: 2.44,
        type: 'square',
        freq: 780,
        freqEnd: 1150,
        duration: 0.038,
        gainPeak: 0.15,
      });
      return;
    }

    if (
      weaponId === 'usps' ||
      weaponId === 'glock' ||
      weaponId === 'p250' ||
      weaponId === 'deagle'
    ) {
      const heavy = weaponId === 'deagle';
      // Grip mag release & slide out -> fresh mag click in -> top slide pull & snap forward
      this._playTone(dest, {
        start: 0.12,
        type: 'square',
        freq: heavy ? 680 : 920,
        freqEnd: heavy ? 420 : 620,
        duration: 0.032,
        gainPeak: 0.14,
      });
      this._playNoiseBurst(dest, {
        start: 0.2,
        filterType: 'bandpass',
        freq: heavy ? 1600 : 2200,
        q: 2.4,
        duration: 0.06,
        gainPeak: 0.17,
      });
      this._playTone(dest, {
        start: 0.98,
        type: 'triangle',
        freq: heavy ? 460 : 640,
        freqEnd: heavy ? 860 : 1080,
        duration: 0.045,
        gainPeak: 0.2,
      });
      this._playNoiseBurst(dest, {
        start: 1.02,
        filterType: 'bandpass',
        freq: 1900,
        q: 2.0,
        duration: 0.05,
        gainPeak: 0.2,
      });
      this._playNoiseBurst(dest, {
        start: 1.56,
        filterType: 'bandpass',
        freq: heavy ? 2100 : 2800,
        freqEnd: 1500,
        q: 3.0,
        duration: 0.065,
        gainPeak: heavy ? 0.28 : 0.2,
      });
      this._playTone(dest, {
        start: 1.68,
        type: 'square',
        freq: heavy ? 720 : 1040,
        freqEnd: heavy ? 1160 : 1480,
        duration: 0.038,
        gainPeak: heavy ? 0.2 : 0.15,
      });
      return;
    }

    // Assault rifles & SMGs (Korsak-47, Sentinel-4, Phantom-4S, Valkyrie-B, Nomad-556, Wasp-9, Rattler-10)
    const isHeavyAk = weaponId === 'ak47' || weaponId === 'galil';
    // 1. Mag catch & detach
    this._playTone(dest, {
      start: 0.16,
      type: 'square',
      freq: isHeavyAk ? 580 : 720,
      freqEnd: 390,
      duration: 0.042,
      gainPeak: 0.15,
    });
    this._playNoiseBurst(dest, {
      start: 0.28,
      filterType: 'bandpass',
      freq: isHeavyAk ? 1450 : 1850,
      q: 2.0,
      duration: 0.075,
      gainPeak: 0.2,
    });
    // 2. Fresh mag insert & lock
    this._playTone(dest, {
      start: 1.12,
      type: 'triangle',
      freq: isHeavyAk ? 410 : 540,
      freqEnd: isHeavyAk ? 780 : 940,
      duration: 0.055,
      gainPeak: 0.22,
    });
    this._playNoiseBurst(dest, {
      start: 1.18,
      filterType: 'bandpass',
      freq: 1750,
      q: 2.2,
      duration: 0.055,
      gainPeak: 0.24,
    });
    // 3. Charging handle pull back & bolt snap forward
    this._playNoiseBurst(dest, {
      start: 1.76,
      filterType: 'bandpass',
      freq: isHeavyAk ? 2200 : 2700,
      freqEnd: 1500,
      q: 2.8,
      duration: 0.08,
      gainPeak: 0.24,
    });
    this._playTone(dest, {
      start: 1.9,
      type: 'square',
      freq: isHeavyAk ? 660 : 880,
      freqEnd: isHeavyAk ? 1020 : 1340,
      duration: 0.045,
      gainPeak: 0.18,
    });
  }

  playReload(weaponId = 'ak47') {
    this.playReloadSound(weaponId);
  }

  playDryFire() {
    if (!this.init()) {
      return;
    }
    const dest = this._createSpatialNode(null);
    this._playTone(dest, {
      type: 'square',
      freq: 1400,
      freqEnd: 700,
      duration: 0.028,
      gainPeak: 0.18,
    });
  }

  playScopeZoom() {
    if (!this.init()) {
      return;
    }
    const dest = this._createSpatialNode(null);
    this._playTone(dest, {
      type: 'sine',
      freq: 980,
      freqEnd: 1240,
      duration: 0.035,
      gainPeak: 0.12,
    });
  }

  playFootstep(surface = 'sand', worldPos = null) {
    if (!this.init()) {
      return;
    }
    const dest = this._createSpatialNode(worldPos, 24);
    if (!dest) {
      return;
    }
    const freq = surface === 'metal' ? 1850 : surface === 'wood' ? 680 : 950;
    this._playNoiseBurst(dest, {
      filterType: 'bandpass',
      freq: freq + (Math.random() - 0.5) * 200,
      q: surface === 'metal' ? 3.5 : 1.4,
      duration: 0.055,
      gainPeak: worldPos ? 0.26 : 0.13,
    });
  }

  playBuyItem() {
    if (!this.init()) {
      return;
    }
    const dest = this._createSpatialNode(null);
    this._playTone(dest, {
      type: 'triangle',
      freq: 720,
      freqEnd: 1080,
      duration: 0.07,
      gainPeak: 0.18,
    });
    this._playTone(dest, {
      start: 0.06,
      type: 'triangle',
      freq: 1080,
      freqEnd: 1320,
      duration: 0.08,
      gainPeak: 0.16,
    });
  }

  playBombBeep(worldPos = null, urgent = false) {
    if (!this.init()) {
      return;
    }
    const dest = this._createSpatialNode(worldPos, 65);
    if (!dest) {
      return;
    }
    const freq = urgent ? 3350 : 2880;
    this._playTone(dest, { type: 'sine', freq, duration: 0.095, gainPeak: 0.34 });
  }

  playBombPlantKey() {
    if (!this.init()) {
      return;
    }
    const dest = this._createSpatialNode(null);
    this._playTone(dest, {
      type: 'square',
      freq: 1850 + Math.random() * 450,
      duration: 0.04,
      gainPeak: 0.12,
    });
  }

  playExplosion(worldPos = null, massive = false) {
    if (!this.init()) {
      return;
    }
    const dest = this._createSpatialNode(worldPos, massive ? 150 : 80);
    if (!dest) {
      return;
    }
    const dur = massive ? 1.4 : 0.75;
    this._playTone(dest, {
      type: 'sawtooth',
      freq: massive ? 90 : 120,
      freqEnd: 20,
      duration: dur,
      gainPeak: massive ? 0.95 : 0.8,
    });
    this._playNoiseBurst(dest, {
      filterType: 'lowpass',
      freq: 1500,
      freqEnd: 90,
      duration: dur,
      gainPeak: 0.95,
    });
  }

  playFlashbang(intensity = 1.0, worldPos = null) {
    if (!this.init()) {
      return;
    }
    const dest = this._createSpatialNode(worldPos, 55);
    if (dest) {
      this._playNoiseBurst(dest, {
        filterType: 'highpass',
        freq: 1400,
        duration: 0.18,
        gainPeak: 0.75,
      });
    }
    // Tinnitus high-pitched ear ringing proportional to blind intensity!
    if (intensity > 0.25) {
      const local = this._createSpatialNode(null);
      this._playTone(local, {
        type: 'sine',
        freq: 4350,
        freqEnd: 4100,
        duration: 1.5 + intensity * 2.1,
        gainPeak: 0.22 * intensity,
      });
    }
  }

  playSmokeDeploy(worldPos = null) {
    if (!this.init()) {
      return;
    }
    const dest = this._createSpatialNode(worldPos, 45);
    if (!dest) {
      return;
    }
    this._playNoiseBurst(dest, {
      filterType: 'bandpass',
      freq: 1200,
      freqEnd: 500,
      q: 0.8,
      duration: 0.95,
      gainPeak: 0.42,
    });
  }

  playMolotovBreak(worldPos = null) {
    if (!this.init()) {
      return;
    }
    const dest = this._createSpatialNode(worldPos, 45);
    if (!dest) {
      return;
    }
    this._playNoiseBurst(dest, {
      filterType: 'highpass',
      freq: 3800,
      duration: 0.14,
      gainPeak: 0.55,
    });
    this._playNoiseBurst(dest, {
      start: 0.08,
      filterType: 'bandpass',
      freq: 720,
      duration: 0.75,
      gainPeak: 0.35,
    });
  }

  playGrenadeBounce(worldPos = null) {
    if (!this.init()) {
      return;
    }
    const dest = this._createSpatialNode(worldPos, 30);
    if (!dest) {
      return;
    }
    this._playTone(dest, {
      type: 'triangle',
      freq: 860,
      freqEnd: 320,
      duration: 0.04,
      gainPeak: 0.2,
    });
  }

  /**
   * Optional tactical announcer callouts ("Bomb has been planted", "Defenders win the round", etc.)
   */
  announce(text) {
    if (!this.voiceEnabled) {
      return;
    }
    try {
      if (
        typeof window !== 'undefined' &&
        'speechSynthesis' in window &&
        window.SpeechSynthesisUtterance
      ) {
        window.speechSynthesis.cancel();
        const utter = new window.SpeechSynthesisUtterance(text);
        utter.rate = 1.06;
        utter.pitch = 0.82;
        utter.volume = Math.min(1, this.volume * 0.85);
        window.speechSynthesis.speak(utter);
      }
    } catch {
      // Ignore if speech synthesis unavailable in browser
    }
  }
}
