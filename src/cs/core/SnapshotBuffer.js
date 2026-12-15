/**
 * SnapshotBuffer - Timestamped snapshot interpolation buffer (~80 ms delay)
 * Smooths 20 Hz LAN/WAN peer & remote-bot transforms across packet jitter
 * without snapping or runaway extrapolation.
 */

export const DEFAULT_INTERP_DELAY_MS = 80;
const MAX_SNAPSHOTS = 12;
const MAX_EXTRAPOLATION_MS = 60;

function lerpAngle(a, b, t) {
  let diff = b - a;
  while (diff > Math.PI) {
    diff -= Math.PI * 2;
  }
  while (diff < -Math.PI) {
    diff += Math.PI * 2;
  }
  return a + diff * t;
}

export class SnapshotBuffer {
  constructor(interpDelayMs = DEFAULT_INTERP_DELAY_MS) {
    this.interpDelayMs = interpDelayMs;
    /** @type {Array<{ t: number, x: number, y: number, z: number, yaw: number, pitch: number, isCrouching: boolean }>} */
    this.samples = [];
  }

  clear() {
    this.samples.length = 0;
  }

  /**
   * Push a newly arrived network transform sample.
   * @param {number} arrivalMs - Monotonic client timestamp (`performance.now()`)
   * @param {{ x: number, y: number, z: number, yaw?: number, pitch?: number, isCrouching?: boolean }} state
   */
  push(arrivalMs, state) {
    if (!state || !Number.isFinite(arrivalMs)) {
      return;
    }
    const sample = {
      t: arrivalMs,
      x: Number(state.x) || 0,
      y: Number(state.y) || 0,
      z: Number(state.z) || 0,
      yaw: Number.isFinite(state.yaw) ? state.yaw : 0,
      pitch: Number.isFinite(state.pitch) ? state.pitch : 0,
      isCrouching: Boolean(state.isCrouching),
    };

    // Teleport guard: if entity respawned/teleported > 12m in one tick, reset buffer cleanly
    const prev = this.samples[this.samples.length - 1];
    if (prev) {
      const dx = sample.x - prev.x;
      const dy = sample.y - prev.y;
      const dz = sample.z - prev.z;
      if (dx * dx + dy * dy + dz * dz > 144) {
        this.samples.length = 0;
      } else if (arrivalMs <= prev.t) {
        // Keep timestamps strictly monotonic
        sample.t = prev.t + 1;
      }
    }

    this.samples.push(sample);
    if (this.samples.length > MAX_SNAPSHOTS) {
      this.samples.shift();
    }
  }

  /**
   * Sample interpolated transform at `nowMs - interpDelayMs`.
   * @param {number} nowMs
   * @returns {{ x: number, y: number, z: number, yaw: number, pitch: number, isCrouching: boolean } | null}
   */
  sample(nowMs) {
    const n = this.samples.length;
    if (n === 0) {
      return null;
    }
    if (n === 1) {
      return { ...this.samples[0] };
    }

    const renderTime = nowMs - this.interpDelayMs;

    // Earlier than oldest buffered snapshot -> return oldest cleanly
    if (renderTime <= this.samples[0].t) {
      return { ...this.samples[0] };
    }

    // Between two buffered snapshots -> exact linear/angular interpolation
    for (let i = n - 1; i > 0; i--) {
      const b = this.samples[i];
      const a = this.samples[i - 1];
      if (renderTime >= a.t && renderTime <= b.t) {
        const span = Math.max(1, b.t - a.t);
        const alpha = Math.max(0, Math.min(1, (renderTime - a.t) / span));
        return {
          x: a.x + (b.x - a.x) * alpha,
          y: a.y + (b.y - a.y) * alpha,
          z: a.z + (b.z - a.z) * alpha,
          yaw: lerpAngle(a.yaw, b.yaw, alpha),
          pitch: a.pitch + (b.pitch - a.pitch) * alpha,
          isCrouching: alpha < 0.5 ? a.isCrouching : b.isCrouching,
        };
      }
    }

    // Slightly ahead of latest snapshot -> gentle bounded extrapolation (max 60ms)
    const last = this.samples[n - 1];
    const prev = this.samples[n - 2];
    const dtSpan = Math.max(1, last.t - prev.t);
    const extraMs = Math.min(MAX_EXTRAPOLATION_MS, Math.max(0, renderTime - last.t));
    const ratio = extraMs / dtSpan;
    return {
      x: last.x + (last.x - prev.x) * ratio,
      y: last.y + (last.y - prev.y) * ratio,
      z: last.z + (last.z - prev.z) * ratio,
      yaw: last.yaw,
      pitch: last.pitch,
      isCrouching: last.isCrouching,
    };
  }
}
