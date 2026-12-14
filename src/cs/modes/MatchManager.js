/**
 * MatchManager - Manages Competitive 5v5 Bomb Defusal (MR3/MR6/MR12), Team Deathmatch,
 * Arms Race (Gun Game), and 3jsAim Pro 3D Range rules, timers, scoring & halftime swap.
 */

import { GAME_MODE, ROUND_PHASE, TEAM } from '../constants.js';
import { ARMS_RACE_LADDER } from '../weapons/WeaponCatalog.js';

export class MatchManager {
  constructor() {
    this.mode = GAME_MODE.COMPETITIVE;
    this.mrFormat = 6; // MR6 = 6 rounds per half, first to 7 (or MR12 = first to 13)
    this.phase = ROUND_PHASE.FREEZE;

    this.roundNumber = 1;
    this.halfSwapped = false;
    this.score = {
      [TEAM.CT]: 0,
      [TEAM.T]: 0,
    };

    // Timers (seconds)
    this.phaseTimer = 0;
    this.freezeElapsed = 0;
    this.freezeGraceDuration = 1.5;
    this.freezeDuration = 10;
    this.liveDuration = 115;
    this.roundEndDuration = 4.5;
    this.dmDuration = 300;
    this.dmTargetKills = 50;

    // Round end info
    this.lastRoundWinner = null;
    this.lastRoundReason = '';
    this.lastMvp = null;
    this.matchWinner = null;

    // Track per-round contributions for MVP selection
    this.roundKills = new Map();
    this.roundPlanterId = null;
    this.roundDefuserId = null;
  }

  getWinTarget() {
    return this.mrFormat + 1;
  }

  getHalftimeRound() {
    return this.mrFormat;
  }

  startMatch({
    mode = GAME_MODE.COMPETITIVE,
    mrFormat = 6,
    freezeDuration,
    liveDuration,
    dmTargetKills,
  } = {}) {
    this.mode = mode;
    this.mrFormat = mrFormat === 3 ? 3 : mrFormat === 12 ? 12 : 6;

    const parsedFreeze = Number(freezeDuration);
    this.freezeDuration = Number.isFinite(parsedFreeze) && parsedFreeze > 0 ? parsedFreeze : 10;
    this.freezeGraceDuration = Math.min(1.5, this.freezeDuration * 0.5);

    const parsedLive = Number(liveDuration);
    this.liveDuration = Number.isFinite(parsedLive) && parsedLive > 0 ? parsedLive : 115;

    const parsedDmTarget = Number(dmTargetKills);
    this.dmTargetKills =
      Number.isFinite(parsedDmTarget) && parsedDmTarget > 0 ? Math.floor(parsedDmTarget) : 50;

    this.roundNumber = 1;
    this.halfSwapped = false;
    this.score[TEAM.CT] = 0;
    this.score[TEAM.T] = 0;
    this.matchWinner = null;
    this.lastRoundWinner = null;
    this.lastRoundReason = '';
    this.lastMvp = null;
    this.freezeElapsed = 0;
    this.resetRoundTrackers();

    if (this.mode === GAME_MODE.COMPETITIVE) {
      this.phase = ROUND_PHASE.FREEZE;
      this.phaseTimer = this.freezeDuration;
    } else if (this.mode === GAME_MODE.DEATHMATCH) {
      this.phase = ROUND_PHASE.LIVE;
      this.phaseTimer = this.dmDuration;
    } else {
      // Arms Race & Aim Range
      this.phase = ROUND_PHASE.LIVE;
      this.phaseTimer = 0;
    }
  }

  /**
   * Mirror host-authoritative match state cleanly on guest clients without timer drift.
   * @param {Object} sync
   */
  applyRemoteSync(sync) {
    if (!sync || typeof sync !== 'object') {
      return;
    }
    if (typeof sync.phase === 'string' && sync.phase) {
      if (this.phase !== sync.phase && sync.phase === ROUND_PHASE.FREEZE) {
        this.freezeElapsed = 0;
      }
      this.phase = sync.phase;
    }
    if (sync.phaseTimer !== undefined && sync.phaseTimer !== null) {
      const pt = Number(sync.phaseTimer);
      if (Number.isFinite(pt)) {
        this.phaseTimer = Math.max(0, pt);
      }
    }
    if (sync.roundNumber !== undefined && sync.roundNumber !== null) {
      const rn = Math.floor(Number(sync.roundNumber));
      if (Number.isFinite(rn) && rn >= 1) {
        this.roundNumber = rn;
      }
    }
    if (typeof sync.halfSwapped === 'boolean') {
      this.halfSwapped = sync.halfSwapped;
    }
    if (sync.score && typeof sync.score === 'object') {
      if (sync.score[TEAM.CT] !== undefined && Number.isFinite(Number(sync.score[TEAM.CT]))) {
        this.score[TEAM.CT] = Math.max(0, Math.floor(Number(sync.score[TEAM.CT])));
      }
      if (sync.score[TEAM.T] !== undefined && Number.isFinite(Number(sync.score[TEAM.T]))) {
        this.score[TEAM.T] = Math.max(0, Math.floor(Number(sync.score[TEAM.T])));
      }
    }
    if (sync.matchWinner !== undefined) {
      this.matchWinner = sync.matchWinner;
    }
    if (sync.lastRoundWinner !== undefined) {
      this.lastRoundWinner = sync.lastRoundWinner;
    }
    if (typeof sync.lastRoundReason === 'string') {
      this.lastRoundReason = sync.lastRoundReason;
    }
    if (sync.lastMvp !== undefined) {
      this.lastMvp = sync.lastMvp;
    }
  }

  resetRoundTrackers() {
    this.roundKills.clear();
    this.roundPlanterId = null;
    this.roundDefuserId = null;
  }

  recordKill(killerId, killerTeam) {
    if (killerId) {
      this.roundKills.set(killerId, (this.roundKills.get(killerId) || 0) + 1);
    }
    if (this.mode === GAME_MODE.DEATHMATCH && killerTeam && this.phase === ROUND_PHASE.LIVE) {
      this.score[killerTeam] = (this.score[killerTeam] || 0) + 1;
      if (this.score[killerTeam] >= this.dmTargetKills) {
        this.matchWinner = killerTeam;
        this.phase = ROUND_PHASE.MATCH_END;
        return { event: 'match_end', winner: killerTeam };
      }
    }
    return null;
  }

  /**
   * Advance Arms Race weapon tier on kill. Returns { upgraded, weaponId, won }
   */
  advanceArmsRace(actor, wasKnifeKill = false) {
    if (this.mode !== GAME_MODE.ARMS_RACE) {
      return null;
    }
    const maxTier = ARMS_RACE_LADDER.length - 1;
    const isFinalKnifeTier = actor.armsRaceTier >= maxTier;

    if (isFinalKnifeTier && wasKnifeKill) {
      this.matchWinner = actor.name || actor.id;
      this.phase = ROUND_PHASE.MATCH_END;
      return { upgraded: false, weaponId: 'knife', won: true };
    }

    actor.armsRaceKillsOnTier = (actor.armsRaceKillsOnTier || 0) + 1;
    const killsNeeded = isFinalKnifeTier ? 1 : 2;
    if (actor.armsRaceKillsOnTier >= killsNeeded && !isFinalKnifeTier) {
      actor.armsRaceTier = Math.min(maxTier, (actor.armsRaceTier || 0) + 1);
      actor.armsRaceKillsOnTier = 0;
      return {
        upgraded: true,
        weaponId: ARMS_RACE_LADDER[actor.armsRaceTier],
        won: false,
      };
    }
    return {
      upgraded: false,
      weaponId: ARMS_RACE_LADDER[actor.armsRaceTier || 0],
      won: false,
    };
  }

  onBombPlanted(planterId) {
    if (this.mode !== GAME_MODE.COMPETITIVE || this.phase !== ROUND_PHASE.LIVE) {
      return false;
    }
    this.roundPlanterId = planterId;
    this.phase = ROUND_PHASE.BOMB_PLANTED;
    return true;
  }

  /**
   * Conclude current Competitive round and check for Halftime or Match Victory
   * @param {string} winnerTeam
   * @param {string} reason - 'elimination' | 'bomb_exploded' | 'bomb_defused' | 'time_expired'
   * @param {Array<Object>} allEntities - [{ id, name, team }]
   */
  endCompetitiveRound(winnerTeam, reason, allEntities = []) {
    if (this.phase === ROUND_PHASE.ROUND_END || this.phase === ROUND_PHASE.MATCH_END) {
      return null;
    }
    if (reason === 'bomb_defused') {
      this.roundDefuserId = this.roundDefuserId || null;
    }

    this.score[winnerTeam] = (this.score[winnerTeam] || 0) + 1;
    this.lastRoundWinner = winnerTeam;
    this.lastRoundReason = reason;
    this.lastMvp = this._pickMvp(winnerTeam, reason, allEntities);
    this.phase = ROUND_PHASE.ROUND_END;
    this.phaseTimer = this.roundEndDuration;

    // Check if match is won!
    const winTarget = this.getWinTarget();
    if (this.score[TEAM.CT] >= winTarget || this.score[TEAM.T] >= winTarget) {
      this.matchWinner = this.score[TEAM.CT] >= winTarget ? TEAM.CT : TEAM.T;
      this.phase = ROUND_PHASE.MATCH_END;
      return {
        winnerTeam,
        reason,
        mvp: this.lastMvp,
        matchEnded: true,
        matchWinner: this.matchWinner,
      };
    }

    // Draw check at MR*2 total rounds (e.g. 6-6 in MR6)
    const totalRounds = this.score[TEAM.CT] + this.score[TEAM.T];
    if (totalRounds >= this.mrFormat * 2) {
      this.matchWinner =
        this.score[TEAM.CT] > this.score[TEAM.T]
          ? TEAM.CT
          : this.score[TEAM.T] > this.score[TEAM.CT]
            ? TEAM.T
            : 'DRAW';
      this.phase = ROUND_PHASE.MATCH_END;
      return {
        winnerTeam,
        reason,
        mvp: this.lastMvp,
        matchEnded: true,
        matchWinner: this.matchWinner,
      };
    }

    return {
      winnerTeam,
      reason,
      mvp: this.lastMvp,
      matchEnded: false,
    };
  }

  _pickMvp(winnerTeam, reason, allEntities) {
    if (reason === 'bomb_defused' && this.roundDefuserId) {
      const e = allEntities.find((x) => x.id === this.roundDefuserId);
      if (e) {
        return { id: e.id, name: e.name, reason: 'defusing the C4' };
      }
    }
    if (reason === 'bomb_exploded' && this.roundPlanterId) {
      const e = allEntities.find((x) => x.id === this.roundPlanterId);
      if (e) {
        return { id: e.id, name: e.name, reason: 'planting the C4' };
      }
    }
    // Otherwise highest round kills on winning team
    let best = null;
    let bestKills = -1;
    for (const e of allEntities) {
      if (e.team !== winnerTeam) {
        continue;
      }
      const k = this.roundKills.get(e.id) || 0;
      if (k > bestKills) {
        bestKills = k;
        best = e;
      }
    }
    if (best) {
      return {
        id: best.id,
        name: best.name,
        reason:
          bestKills > 0
            ? `${bestKills} elimination${bestKills > 1 ? 's' : ''}`
            : 'tactical dominance',
      };
    }
    return null;
  }

  /**
   * Check whether all Defenders (CT) or all Strikers (T) are eliminated in Competitive mode.
   * Eliminating every Defender ALWAYS ends the round immediately in a Striker (T) victory,
   * even if C4 has already been planted (or if all Strikers also perished post-plant).
   */
  checkElimination({ ctAlive, tAlive, bombPlanted }) {
    if (this.mode !== GAME_MODE.COMPETITIVE) {
      return null;
    }
    if (this.phase !== ROUND_PHASE.LIVE && this.phase !== ROUND_PHASE.BOMB_PLANTED) {
      return null;
    }

    if (ctAlive <= 0) {
      return { winner: TEAM.T, reason: 'elimination' };
    }
    // If all Strikers die while C4 is planted, living Defenders still have to defuse!
    const isBombPlanted = Boolean(bombPlanted) || this.phase === ROUND_PHASE.BOMB_PLANTED;
    if (tAlive <= 0 && !isBombPlanted) {
      return { winner: TEAM.CT, reason: 'elimination' };
    }
    return null;
  }

  /**
   * Skip remaining freeze time early when player presses Ready (Enter / F3).
   * Enforces a 1.5s freeze-entry grace period so residual input never skips buy time.
   * @returns {boolean} true if freeze was skipped, false otherwise
   */
  skipFreeze() {
    if (this.phase !== ROUND_PHASE.FREEZE || this.freezeElapsed < this.freezeGraceDuration) {
      return false;
    }
    this.phaseTimer = Math.min(this.phaseTimer, 0.05);
    return true;
  }

  /**
   * Step match phase timer. Returns transition event name when a phase finishes.
   */
  update(dt) {
    if (this.phase === ROUND_PHASE.MATCH_END || this.mode === GAME_MODE.AIM_RANGE) {
      return null;
    }

    if (this.mode === GAME_MODE.ARMS_RACE) {
      this.phaseTimer += dt;
      return null;
    }

    if (this.mode === GAME_MODE.DEATHMATCH) {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this.phaseTimer = 0;
        this.matchWinner =
          this.score[TEAM.CT] > this.score[TEAM.T]
            ? TEAM.CT
            : this.score[TEAM.T] > this.score[TEAM.CT]
              ? TEAM.T
              : 'DRAW';
        this.phase = ROUND_PHASE.MATCH_END;
        return 'match_end';
      }
      return null;
    }

    // Competitive Bomb Defusal timers
    if (this.phase === ROUND_PHASE.BOMB_PLANTED) {
      // BombSystem fuse controls the timer in this phase
      return null;
    }

    if (this.phase === ROUND_PHASE.FREEZE) {
      this.freezeElapsed += dt;
    }

    this.phaseTimer -= dt;
    if (this.phaseTimer > 0) {
      return null;
    }

    if (this.phase === ROUND_PHASE.FREEZE) {
      this.phase = ROUND_PHASE.LIVE;
      this.phaseTimer = this.liveDuration;
      this.freezeElapsed = 0;
      return 'round_live';
    }

    if (this.phase === ROUND_PHASE.LIVE) {
      return 'time_expired';
    }

    if (this.phase === ROUND_PHASE.ROUND_END) {
      // Check Halftime swap!
      const totalCompleted = this.score[TEAM.CT] + this.score[TEAM.T];
      if (!this.halfSwapped && totalCompleted === this.getHalftimeRound()) {
        this.halfSwapped = true;
        // Swap CT and T team scores cleanly for the side switch!
        const prevCT = this.score[TEAM.CT];
        this.score[TEAM.CT] = this.score[TEAM.T];
        this.score[TEAM.T] = prevCT;
        this.phase = ROUND_PHASE.HALFTIME;
        this.phaseTimer = 4.2;
        return 'halftime_swap';
      }
      this.roundNumber++;
      this.resetRoundTrackers();
      this.phase = ROUND_PHASE.FREEZE;
      this.phaseTimer = this.freezeDuration;
      this.freezeElapsed = 0;
      return 'new_round';
    }

    if (this.phase === ROUND_PHASE.HALFTIME) {
      this.roundNumber++;
      this.resetRoundTrackers();
      this.phase = ROUND_PHASE.FREEZE;
      this.phaseTimer = this.freezeDuration;
      this.freezeElapsed = 0;
      return 'new_round_after_halftime';
    }

    return null;
  }

  isBuyAllowed() {
    if (this.mode === GAME_MODE.DEATHMATCH || this.mode === GAME_MODE.AIM_RANGE) {
      return true;
    }
    if (this.mode === GAME_MODE.COMPETITIVE) {
      return (
        this.phase === ROUND_PHASE.FREEZE ||
        (this.phase === ROUND_PHASE.LIVE && this.liveDuration - this.phaseTimer <= 20)
      );
    }
    return false;
  }
}
