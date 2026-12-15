/**
 * DamageTracker - Per-round tactical combat log tracking damage dealt to and taken from
 * every opponent, producing classic tactical shooter death/round-end breakdowns
 * (e.g., "Dealt 84 in 3 hits to Bot_Viper • Taken 108 in 1 hit (Headshot)").
 */

export class DamageTracker {
  constructor() {
    /** @type {Map<string, { id: string, name: string, damage: number, hits: number, headshots: number, killed: boolean }>} */
    this.dealt = new Map();
    /** @type {Map<string, { id: string, name: string, damage: number, hits: number, headshots: number, weaponName: string, killedLocal: boolean }>} */
    this.taken = new Map();
    this.lastKiller = null;
  }

  resetRound() {
    this.dealt.clear();
    this.taken.clear();
    this.lastKiller = null;
  }

  /**
   * Record damage the local player dealt to an enemy.
   */
  recordDealt({ targetId, targetName, damage, isHeadshot = false, killed = false }) {
    if (!targetId || !Number.isFinite(damage) || damage <= 0) {
      return;
    }
    const amt = Math.max(1, Math.round(damage));
    const existing = this.dealt.get(targetId);
    if (existing) {
      existing.damage += amt;
      existing.hits += 1;
      if (isHeadshot) {
        existing.headshots += 1;
      }
      if (killed) {
        existing.killed = true;
      }
      if (targetName) {
        existing.name = targetName;
      }
    } else {
      this.dealt.set(targetId, {
        id: targetId,
        name: targetName || targetId,
        damage: amt,
        hits: 1,
        headshots: isHeadshot ? 1 : 0,
        killed: Boolean(killed),
      });
    }
  }

  /**
   * Record damage the local player took from an attacker.
   */
  recordTaken({
    attackerId,
    attackerName,
    damage,
    isHeadshot = false,
    weaponName = '',
    killedLocal = false,
  }) {
    const key = attackerId || attackerName || 'unknown';
    if (!Number.isFinite(damage) || damage <= 0) {
      return;
    }
    const amt = Math.max(1, Math.round(damage));
    const existing = this.taken.get(key);
    if (existing) {
      existing.damage += amt;
      existing.hits += 1;
      if (isHeadshot) {
        existing.headshots += 1;
      }
      if (weaponName) {
        existing.weaponName = weaponName;
      }
      if (killedLocal) {
        existing.killedLocal = true;
      }
      if (attackerName) {
        existing.name = attackerName;
      }
    } else {
      this.taken.set(key, {
        id: key,
        name: attackerName || key,
        damage: amt,
        hits: 1,
        headshots: isHeadshot ? 1 : 0,
        weaponName: weaponName || '',
        killedLocal: Boolean(killedLocal),
      });
    }
    if (killedLocal) {
      this.lastKiller = {
        id: key,
        name: attackerName || key,
        weaponName: weaponName || '',
        isHeadshot: Boolean(isHeadshot),
      };
    }
  }

  /**
   * Build structured breakdown lines prioritizing the player's killer first, then other duels.
   * @param {string|null} [focusEnemyId=null]
   * @returns {{ killer: Object|null, entries: Array<{ id: string, name: string, dealtDamage: number, dealtHits: number, takenDamage: number, takenHits: number, killed: boolean, killedLocal: boolean, weaponName: string, isHeadshot: boolean }>, summaryText: string }}
   */
  getBreakdown(focusEnemyId = null) {
    const killerId = focusEnemyId || this.lastKiller?.id || null;
    const allIds = new Set([...this.dealt.keys(), ...this.taken.keys()]);
    const entries = [];

    for (const id of allIds) {
      const d = this.dealt.get(id);
      const t = this.taken.get(id);
      entries.push({
        id,
        name: t?.name || d?.name || id,
        dealtDamage: d?.damage || 0,
        dealtHits: d?.hits || 0,
        takenDamage: t?.damage || 0,
        takenHits: t?.hits || 0,
        killed: Boolean(d?.killed),
        killedLocal: Boolean(t?.killedLocal),
        weaponName: t?.weaponName || '',
        isHeadshot: Boolean(t?.headshots > 0),
      });
    }

    entries.sort((a, b) => {
      if (a.id === killerId) {
        return -1;
      }
      if (b.id === killerId) {
        return 1;
      }
      return b.dealtDamage + b.takenDamage - (a.dealtDamage + a.takenDamage);
    });

    const top = entries[0] || null;
    let summaryText = '';
    if (top) {
      const parts = [];
      if (top.takenDamage > 0) {
        const hitWord = top.takenHits === 1 ? 'hit' : 'hits';
        const hs = top.isHeadshot ? ' (Headshot)' : '';
        parts.push(`Taken ${top.takenDamage} in ${top.takenHits} ${hitWord} from ${top.name}${hs}`);
      }
      if (top.dealtDamage > 0) {
        const hitWord = top.dealtHits === 1 ? 'hit' : 'hits';
        parts.push(`Dealt ${top.dealtDamage} in ${top.dealtHits} ${hitWord} to ${top.name}`);
      }
      summaryText = parts.join(' • ');
    }

    return {
      killer: this.lastKiller,
      entries: entries.slice(0, 4),
      summaryText,
    };
  }
}
