/**
 * TacticalRadar - Circular clipped tactical radar canvas renderer.
 *
 * Features:
 *  - Clean circular bezel clip with subtle range rings & North indicator
 *  - Accurate rotated map geometry, Bombsites A/B, active smoke circles, pulsing C4
 *  - Teammate dots with directional vision cones, elevation arrows (▲/▼), and off-radar rim chevrons
 *  - Enemy dots rendered STRICTLY from verified `radarContacts` (LOS / unsuppressed fire)
 *    with fading `?` markers for last-known positions — zero AFK spawn or through-wall leaks!
 */

import { TEAM } from '../constants.js';
import { BOMB_STATE } from '../entities/BombSystem.js';

const ELEVATION_THRESHOLD = 1.8;

function getPos(entity) {
  return entity?.position || entity?.pos || null;
}

function drawElevationArrow(ctx, x, y, deltaY, color) {
  if (!Number.isFinite(deltaY) || Math.abs(deltaY) < ELEVATION_THRESHOLD) {
    return;
  }
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  if (deltaY > 0) {
    // Target is above player: tiny upward chevron above dot
    ctx.moveTo(x, y - 9.5);
    ctx.lineTo(x + 3.2, y - 5.5);
    ctx.lineTo(x - 3.2, y - 5.5);
  } else {
    // Target is below player: tiny downward chevron below dot
    ctx.moveTo(x, y + 9.5);
    ctx.lineTo(x + 3.2, y + 5.5);
    ctx.lineTo(x - 3.2, y + 5.5);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawRimChevron(ctx, angleRad, radius, color, size = 5) {
  ctx.save();
  ctx.rotate(angleRad);
  ctx.translate(radius, 0);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(size * 0.7, 0);
  ctx.lineTo(-size * 0.6, -size * 0.6);
  ctx.lineTo(-size * 0.25, 0);
  ctx.lineTo(-size * 0.6, size * 0.6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Render the tactical radar into `ctx`.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ width: number, height: number }} canvas
 * @param {{
 *   playerCtrl: Object,
 *   player: Object,
 *   bots?: Array<Object>,
 *   peers?: Map<string, Object> | null,
 *   remoteBots?: Map<string, Object> | null,
 *   bomb?: Object,
 *   mapBuilder?: Object,
 *   effects?: Object,
 *   radarContacts?: Array<{ id: string, team: string, x: number, y: number, z: number, state: 'visible' | 'last_known', fade: number }> | null
 * }} state
 */
export function renderTacticalRadar(ctx, canvas, state) {
  const mapData = state?.mapBuilder?.currentMap;
  if (!ctx || !canvas || !mapData || !state.playerCtrl || !state.player) {
    return;
  }

  const { playerCtrl, player, bots = [], peers, remoteBots, bomb, effects, radarContacts } = state;
  const w = canvas.width || 174;
  const h = canvas.height || 174;
  const cx = w / 2;
  const cy = h / 2;
  const radius = Math.min(cx, cy) - 2;
  const scale = 2.6;
  const playerY = playerCtrl.position?.y || 0;
  const playerYaw = playerCtrl.yaw || 0;

  ctx.clearRect(0, 0, w, h);

  // Outer dark circular radar backdrop + strict circular clip
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(11, 17, 26, 0.92)';
  ctx.fill();
  ctx.clip();

  // Subtle concentric range rings (12m, 24m)
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
  ctx.lineWidth = 1;
  for (const ringM of [12, 24]) {
    ctx.beginPath();
    ctx.arc(cx, cy, ringM * scale, 0, Math.PI * 2);
    ctx.stroke();
  }

  // World-space rotated layer (player's facing direction is ALWAYS UP!)
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(playerYaw);

  const toRadar = (wx, wz) => [
    (wx - playerCtrl.position.x) * scale,
    (wz - playerCtrl.position.z) * scale,
  ];

  // Map geometry footprint
  ctx.fillStyle = '#2d3a4d';
  ctx.strokeStyle = '#4c5e78';
  ctx.lineWidth = 1;
  for (const b of mapData.boxes || []) {
    if (b.h < 1.2) {
      continue;
    }
    const [rx, rz] = toRadar(b.x, b.z);
    const rw = b.w * scale;
    const rd = b.d * scale;
    ctx.fillRect(rx - rw / 2, rz - rd / 2, rw, rd);
  }

  // Bombsites A & B
  ctx.font = 'bold 11px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const site of Object.values(mapData.bombsites || {})) {
    const [sx, sz] = toRadar(site.x, site.z);
    ctx.fillStyle = 'rgba(231, 76, 60, 0.24)';
    ctx.beginPath();
    ctx.arc(sx, sz, site.radius * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.translate(sx, sz);
    ctx.rotate(-playerYaw); // Keep site letter upright!
    ctx.fillStyle = '#ff7b7b';
    ctx.fillText(site.id, 0, 0);
    ctx.restore();
  }

  // Active smoke clouds
  for (const sm of effects?.smokes || []) {
    if (!sm?.pos) {
      continue;
    }
    const [sx, sz] = toRadar(sm.pos.x, sm.pos.z);
    ctx.fillStyle = 'rgba(210, 224, 238, 0.62)';
    ctx.beginPath();
    ctx.arc(sx, sz, (sm.radius || 4.2) * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(238, 245, 255, 0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Planted C4 (both teams) or Dropped C4 (Strikers)
  if (
    bomb &&
    (bomb.state === BOMB_STATE.PLANTED ||
      (bomb.state === BOMB_STATE.DROPPED && player.team === TEAM.T))
  ) {
    const [bx, bz] = toRadar(bomb.position.x, bomb.position.z);
    const d = Math.hypot(bx, bz);
    const maxR = radius - 9;
    const isPlanted = bomb.state === BOMB_STATE.PLANTED;
    const bombColor = isPlanted ? '#ff2d2d' : '#ffd32a';
    if (d <= maxR) {
      const pulse = 4 + Math.sin(performance.now() * 0.015) * 2.2;
      ctx.fillStyle = bombColor;
      ctx.beginPath();
      ctx.arc(bx, bz, pulse, 0, Math.PI * 2);
      ctx.fill();
    } else {
      drawRimChevron(ctx, Math.atan2(bz, bx), radius - 7, bombColor, 6);
    }
  }

  // Collect ALL living allies (bots + remoteBots + human peers, strictly deduplicated & excluding spectators)
  const seenAllyIds = new Set();
  const allyColor = player.team === TEAM.CT ? '#5cb3ff' : '#f0b23a';
  const allyConeFill =
    player.team === TEAM.CT ? 'rgba(92, 179, 255, 0.18)' : 'rgba(240, 178, 58, 0.18)';

  const drawAlly = (id, pos, yaw) => {
    if (!pos || (id && seenAllyIds.has(id))) {
      return;
    }
    if (id) {
      seenAllyIds.add(id);
    }
    const [ax, az] = toRadar(pos.x, pos.z);
    const d = Math.hypot(ax, az);
    const maxR = radius - 9;
    if (d > maxR) {
      drawRimChevron(ctx, Math.atan2(az, ax), radius - 7, allyColor, 5.2);
      return;
    }

    // Teammate directional vision cone
    if (Number.isFinite(yaw)) {
      const lookAngle = Math.atan2(-Math.cos(yaw), -Math.sin(yaw));
      ctx.fillStyle = allyConeFill;
      ctx.beginPath();
      ctx.moveTo(ax, az);
      ctx.arc(ax, az, 19, lookAngle - 0.42, lookAngle + 0.42);
      ctx.closePath();
      ctx.fill();
    }

    ctx.fillStyle = allyColor;
    ctx.beginPath();
    ctx.arc(ax, az, 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(8, 12, 20, 0.9)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Upright elevation arrow
    ctx.save();
    ctx.translate(ax, az);
    ctx.rotate(-playerYaw);
    drawElevationArrow(ctx, 0, 0, (pos.y || 0) - playerY, allyColor);
    ctx.restore();
  };

  if (player.team !== TEAM.SPECTATOR) {
    for (const bot of bots) {
      if (!bot || !bot.alive || bot.team !== player.team) {
        continue;
      }
      drawAlly(bot.id, getPos(bot), bot.yaw);
    }
    if (peers && typeof peers.values === 'function') {
      for (const p of peers.values()) {
        if (!p || !p.alive || p.team === TEAM.SPECTATOR || p.team !== player.team) {
          continue;
        }
        drawAlly(p.id, getPos(p), p.yaw);
      }
    }
    if (remoteBots && typeof remoteBots.values === 'function') {
      for (const rb of remoteBots.values()) {
        if (!rb || !rb.alive || rb.team !== player.team) {
          continue;
        }
        drawAlly(rb.id, getPos(rb), rb.yaw);
      }
    }
  }

  // Draw ONLY verified spotted/firing enemy contacts (or fading '?' last-known markers).
  // NEVER draw unspotted/AFK remote peers or through-wall bots!
  if (Array.isArray(radarContacts) && radarContacts.length > 0) {
    const maxR = radius - 9;
    for (const c of radarContacts) {
      const [ex, ez] = toRadar(c.x, c.z);
      const d = Math.hypot(ex, ez);

      if (c.state === 'visible') {
        if (d <= maxR) {
          ctx.fillStyle = '#ff4757';
          ctx.beginPath();
          ctx.arc(ex, ez, 4.1, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
          ctx.lineWidth = 1;
          ctx.stroke();

          ctx.save();
          ctx.translate(ex, ez);
          ctx.rotate(-playerYaw);
          drawElevationArrow(ctx, 0, 0, (c.y || 0) - playerY, '#ff6b7a');
          ctx.restore();
        } else {
          // Subtle directional rim chevron ONLY for actively spotted/firing off-radar enemies
          drawRimChevron(ctx, Math.atan2(ez, ex), radius - 7, 'rgba(255, 71, 87, 0.9)', 5.2);
        }
      } else if (c.state === 'last_known' && d <= maxR) {
        // Fading '?' at exact last-known coordinate (never clamped if out of range!)
        ctx.save();
        ctx.translate(ex, ez);
        ctx.rotate(-playerYaw);
        ctx.globalAlpha = Math.max(0.15, Math.min(0.95, c.fade || 0.5));
        ctx.fillStyle = '#ff8a93';
        ctx.font = 'bold 11px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('?', 0, 0);
        ctx.restore();
      }
    }
  }

  ctx.restore(); // end rotated world layer

  // North compass pip on rim
  const northAngle = playerYaw - Math.PI / 2;
  const nx = cx + Math.cos(northAngle) * (radius - 8);
  const ny = cy + Math.sin(northAngle) * (radius - 8);
  ctx.fillStyle = 'rgba(226, 232, 240, 0.65)';
  ctx.font = 'bold 9px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('N', nx, ny);

  // Local player center arrow + FOV cone
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, 38, -Math.PI * 0.72, -Math.PI * 0.28);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(0, -6.5);
  ctx.lineTo(5, 5);
  ctx.lineTo(0, 2);
  ctx.lineTo(-5, 5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.restore(); // end circular clip

  // Crisp radar bezel border
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}
