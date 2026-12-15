/**
 * CrosshairRenderer - Crisp customizable tactical crosshair renderer
 * shared between the live in-game HUD overlay and the Settings live preview canvas.
 */

/**
 * Draw the configured tactical crosshair centered in `ctx`.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} width
 * @param {number} height
 * @param {Object} settings
 * @param {{ dynamicBloomPx?: number, hitMarkerTimer?: number, hitMarkerHeadshot?: boolean, hitMarkerKill?: boolean, drawPreviewBg?: boolean }} [opts]
 */
export function renderCrosshair(ctx, width, height, settings = {}, opts = {}) {
  if (!ctx) {
    return;
  }
  const w = width || 120;
  const h = height || 120;
  ctx.clearRect(0, 0, w, h);

  if (opts.drawPreviewBg) {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#1e293b');
    grad.addColorStop(0.5, '#334155');
    grad.addColorStop(1, '#0f172a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle target backdrop ring so users can judge crosshair contrast immediately
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, Math.min(w, h) * 0.32, 0, Math.PI * 2);
    ctx.stroke();
  }

  const cx = w / 2;
  const cy = h / 2;
  const style = settings.crosshairStyle || 'classic_dynamic';
  const size = Math.max(1, Math.min(24, Number(settings.crosshairSize) || 8));
  const baseGap = Math.max(0, Math.min(20, Number(settings.crosshairGap ?? 4)));
  const gap = baseGap + (style === 'classic_dynamic' ? opts.dynamicBloomPx || 0 : 0);
  const thick = Math.max(1, Math.min(6, Number(settings.crosshairThickness) || 2));
  const color = settings.crosshairColor || '#00ff88';
  const opacity = Math.max(0.2, Math.min(1, Number(settings.crosshairOpacity ?? 1)));
  const hasOutline = settings.crosshairOutline !== false;
  const hasDot = Boolean(settings.crosshairDot || style === 'dot');

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.fillStyle = color;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
  ctx.lineWidth = hasOutline ? 1.5 : 0;

  const drawBar = (x, y, bw, bh) => {
    if (hasOutline) {
      ctx.strokeRect(x, y, bw, bh);
    }
    ctx.fillRect(x, y, bw, bh);
  };

  if (style !== 'dot') {
    // Top (omitted for T-Shape Pro), Bottom, Left, Right arms
    if (style !== 't_shape') {
      drawBar(cx - thick / 2, cy - gap - size, thick, size);
    }
    drawBar(cx - thick / 2, cy + gap, thick, size);
    drawBar(cx - gap - size, cy - thick / 2, size, thick);
    drawBar(cx + gap, cy - thick / 2, size, thick);
  }

  if (hasDot) {
    const dotSize = Math.max(2, thick + (style === 'dot' ? 2 : 0));
    drawBar(cx - dotSize / 2, cy - dotSize / 2, dotSize, dotSize);
  }

  // Hit-marker X overlay (in-game HUD only)
  const hmTimer = opts.hitMarkerTimer || 0;
  if (hmTimer > 0) {
    const alpha = Math.min(1, hmTimer / 0.14);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = opts.hitMarkerKill
      ? '#ff3b30'
      : opts.hitMarkerHeadshot
        ? '#ffae00'
        : '#ffffff';
    ctx.lineWidth = opts.hitMarkerKill ? 2.6 : 2;
    const m0 = 5;
    const m1 = opts.hitMarkerKill ? 14 : 11;
    ctx.beginPath();
    ctx.moveTo(cx - m1, cy - m1);
    ctx.lineTo(cx - m0, cy - m0);
    ctx.moveTo(cx + m1, cy - m1);
    ctx.lineTo(cx + m0, cy - m0);
    ctx.moveTo(cx - m1, cy + m1);
    ctx.lineTo(cx - m0, cy + m0);
    ctx.moveTo(cx + m1, cy + m1);
    ctx.lineTo(cx + m0, cy + m0);
    ctx.stroke();
  }

  ctx.restore();
}
