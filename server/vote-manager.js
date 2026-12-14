/**
 * Slash Command Parser & Server Vote Engine for Dedicated 3jsAim: Tactical Strike Servers.
 * Pure Node.js ESM (zero external dependencies).
 * Supports /name (/nick), /votemap, /votemode, /yes (/y, /f5), /no (/n, /f6), /maps, /modes, /status, /help.
 */

import { GAME_MODE } from '../src/cs/constants.js';

export const MAP_LABELS = {
  de_dustline: 'Sandstorm',
  de_temple: 'Sunstone',
  de_mirage: 'Kasbah',
  fy_aimyard: '3jsAim Pro Yard',
};

export const MODE_LABELS = {
  [GAME_MODE.COMPETITIVE]: 'Competitive 5v5 Bomb Defusal',
  [GAME_MODE.DEATHMATCH]: 'Team Deathmatch',
  [GAME_MODE.ARMS_RACE]: 'Arms Race',
};

export const MAP_ALIASES = {
  de_dustline: 'de_dustline',
  dustline: 'de_dustline',
  sandstorm: 'de_dustline',
  dust: 'de_dustline',
  sand: 'de_dustline',

  de_temple: 'de_temple',
  temple: 'de_temple',
  sunstone: 'de_temple',
  ruins: 'de_temple',
  sun: 'de_temple',

  de_mirage: 'de_mirage',
  kasbah: 'de_mirage',
  palace: 'de_mirage',

  fy_aimyard: 'fy_aimyard',
  aimyard: 'fy_aimyard',
  yard: 'fy_aimyard',
  range: 'fy_aimyard',
  proyard: 'fy_aimyard',
};

export const MODE_ALIASES = {
  competitive: GAME_MODE.COMPETITIVE,
  comp: GAME_MODE.COMPETITIVE,
  bomb: GAME_MODE.COMPETITIVE,
  defusal: GAME_MODE.COMPETITIVE,
  standard: GAME_MODE.COMPETITIVE,
  '5v5': GAME_MODE.COMPETITIVE,

  deathmatch: GAME_MODE.DEATHMATCH,
  tdm: GAME_MODE.DEATHMATCH,
  dm: GAME_MODE.DEATHMATCH,
  teamdeathmatch: GAME_MODE.DEATHMATCH,

  armsrace: GAME_MODE.ARMS_RACE,
  arms: GAME_MODE.ARMS_RACE,
  gungame: GAME_MODE.ARMS_RACE,
  arms_race: GAME_MODE.ARMS_RACE,
  gg: GAME_MODE.ARMS_RACE,
};

export const SLASH_HELP_TEXT =
  'Commands: /name <callsign>, /votemap <sandstorm|sunstone|kasbah|aimyard>, /votemode <competitive|tdm|armsrace>, /yes (F5), /no (F6), /maps, /modes, /status';

/**
 * Sanitize a player callsign: strips control characters, collapses runs of whitespace
 * to single spaces, trims, and bounds length to 1..maxLen (default 16).
 * Returns an empty string when no usable characters remain.
 * @param {string} raw
 * @param {number} [maxLen=16]
 * @returns {string}
 */
export function sanitizeCallsign(raw, maxLen = 16) {
  if (typeof raw !== 'string') {
    return '';
  }
  const limit = Number.isInteger(maxLen) && maxLen > 0 ? maxLen : 16;
  let cleaned = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code === 9 || code === 10 || code === 13) {
      cleaned += ' ';
    } else if (code < 32 || (code >= 127 && code <= 159)) {
      // Strip C0/DEL/C1 control characters
    } else {
      cleaned += raw[i];
    }
  }
  return cleaned.replace(/\s+/g, ' ').trim().slice(0, limit).trim();
}

function resolveAlias(table, rawQuery) {
  if (typeof rawQuery !== 'string') {
    return null;
  }
  const exact = rawQuery.trim().toLowerCase();
  if (!exact) {
    return null;
  }
  if (table[exact]) {
    return table[exact];
  }
  const compact = exact.replace(/[\s_-]+/g, '');
  if (table[compact]) {
    return table[compact];
  }
  return null;
}

/**
 * Parse a chat message into a structured slash command, or return null for regular chat text.
 * @param {string} text
 * @returns {Object|null}
 */
export function parseSlashCommand(text) {
  if (typeof text !== 'string') {
    return null;
  }
  const trimmed = text.trim();
  if (!trimmed.startsWith('/')) {
    return null;
  }

  const body = trimmed.slice(1).trim();
  if (!body) {
    return {
      command: 'unknown',
      ok: false,
      rawCommand: '',
      error: 'Empty command. Type /help for available commands.',
    };
  }

  const spaceIdx = body.search(/\s/);
  const cmd = (spaceIdx === -1 ? body : body.slice(0, spaceIdx)).toLowerCase();
  const arg = spaceIdx === -1 ? '' : body.slice(spaceIdx + 1).trim();

  if (cmd === 'name' || cmd === 'nick') {
    const cleanName = sanitizeCallsign(arg, 16);
    if (!cleanName) {
      return {
        ok: false,
        command: 'name',
        error: 'Usage: /name <Callsign>',
      };
    }
    return {
      ok: true,
      command: 'name',
      name: cleanName,
    };
  }

  if (cmd === 'votemap' || cmd === 'mapvote') {
    if (!arg) {
      return {
        command: 'votemap',
        ok: false,
        query: '',
        error: 'Usage: /votemap <sandstorm | sunstone | kasbah | aimyard>',
      };
    }
    const mapId = resolveAlias(MAP_ALIASES, arg);
    if (!mapId) {
      return {
        command: 'votemap',
        ok: false,
        query: arg,
        error: `Unknown map "${arg}". Available maps: Sandstorm, Sunstone, Kasbah, 3jsAim Pro Yard.`,
      };
    }
    return {
      command: 'votemap',
      ok: true,
      kind: 'map',
      target: mapId,
      targetLabel: MAP_LABELS[mapId] || mapId,
    };
  }

  if (cmd === 'votemode' || cmd === 'modevote') {
    if (!arg) {
      return {
        command: 'votemode',
        ok: false,
        query: '',
        error: 'Usage: /votemode <competitive | tdm | armsrace>',
      };
    }
    const modeId = resolveAlias(MODE_ALIASES, arg);
    if (!modeId) {
      return {
        command: 'votemode',
        ok: false,
        query: arg,
        error: `Unknown mode "${arg}". Available modes: Competitive (competitive), Team Deathmatch (tdm), Arms Race (armsrace).`,
      };
    }
    return {
      command: 'votemode',
      ok: true,
      kind: 'mode',
      target: modeId,
      targetLabel: MODE_LABELS[modeId] || modeId,
    };
  }

  if (cmd === 'yes' || cmd === 'y' || cmd === 'f5') {
    return { command: 'vote', ok: true, choice: 'yes' };
  }

  if (cmd === 'no' || cmd === 'n' || cmd === 'f6') {
    return { command: 'vote', ok: true, choice: 'no' };
  }

  if (cmd === 'maps') {
    return { command: 'maps', ok: true };
  }

  if (cmd === 'modes') {
    return { command: 'modes', ok: true };
  }

  if (cmd === 'status') {
    return { command: 'status', ok: true };
  }

  if (cmd === 'help' || cmd === '?') {
    return { command: 'help', ok: true };
  }

  return {
    command: 'unknown',
    ok: false,
    rawCommand: cmd,
    error: `Unknown command "/${cmd}". Type /help for available commands.`,
  };
}

function normalizeEligibleSet(eligibleIds, fallbackId = null) {
  const set = new Set();
  if (Array.isArray(eligibleIds) || eligibleIds instanceof Set) {
    for (const id of eligibleIds) {
      if (id !== null && id !== undefined && String(id).trim()) {
        set.add(String(id));
      }
    }
  }
  if (set.size === 0 && fallbackId) {
    set.add(String(fallbackId));
  }
  return set;
}

export class VoteManager {
  /**
   * @param {Object} [options]
   * @param {number} [options.durationMs=20000]
   * @param {number} [options.cooldownMs=15000]
   * @param {() => number} [options.nowFn=Date.now]
   */
  constructor({ durationMs = 20000, cooldownMs = 15000, nowFn = Date.now } = {}) {
    this.durationMs =
      Number.isFinite(Number(durationMs)) && Number(durationMs) > 0
        ? Number(durationMs)
        : 20000;
    this.cooldownMs =
      Number.isFinite(Number(cooldownMs)) && Number(cooldownMs) >= 0
        ? Number(cooldownMs)
        : 15000;
    this.nowFn = typeof nowFn === 'function' ? nowFn : Date.now;

    this.activeVote = null;
    /** @type {Map<string, number>} */
    this.cooldowns = new Map();
    this._nextVoteId = 1;
  }

  _tally(vote) {
    let yesCount = 0;
    let noCount = 0;
    const eligible = vote.eligibleIds;
    for (const [voterId, choice] of vote.votes.entries()) {
      if (eligible.size > 0 && !eligible.has(voterId)) {
        continue;
      }
      if (choice === 'yes') {
        yesCount++;
      } else if (choice === 'no') {
        noCount++;
      }
    }
    const totalEligible = Math.max(1, eligible.size);
    const neededYes = Math.floor(totalEligible / 2) + 1;
    const failThreshold = Math.ceil(totalEligible / 2);
    return { yesCount, noCount, totalEligible, neededYes, failThreshold };
  }

  _buildResult(vote, passed, reason, tally) {
    return {
      id: vote.id,
      kind: vote.kind,
      target: vote.target,
      targetLabel: vote.targetLabel,
      initiatorId: vote.initiatorId,
      initiatorName: vote.initiatorName,
      passed: Boolean(passed),
      reason,
      yesCount: tally.yesCount,
      noCount: tally.noCount,
      totalEligible: tally.totalEligible,
    };
  }

  _applyFailureCooldown(initiatorId, now) {
    if (initiatorId && this.cooldownMs > 0) {
      this.cooldowns.set(initiatorId, now + this.cooldownMs);
    }
  }

  /**
   * Start a new server-wide map or mode vote.
   */
  startVote({
    initiatorId,
    initiatorName,
    kind,
    target,
    targetLabel = null,
    eligibleIds = [],
  } = {}) {
    const now = this.nowFn();

    // Auto-clear expired vote if caller hasn't polled checkExpiry yet
    if (this.activeVote && now >= this.activeVote.expiresAt) {
      this.checkExpiry();
    }

    if (this.activeVote) {
      return {
        ok: false,
        resolved: false,
        passed: false,
        reason: 'A vote is already in progress',
        snapshot: this.getSnapshot(),
      };
    }

    if (kind !== 'map' && kind !== 'mode') {
      return {
        ok: false,
        resolved: false,
        passed: false,
        reason: 'Invalid vote kind',
        snapshot: null,
      };
    }

    if (!initiatorId || !target) {
      return {
        ok: false,
        resolved: false,
        passed: false,
        reason: 'Missing vote initiator or target',
        snapshot: null,
      };
    }

    const cleanInitiatorId = String(initiatorId);
    const cooldownUntil = this.cooldowns.get(cleanInitiatorId) || 0;
    if (now < cooldownUntil) {
      const retryAfterSec = Math.ceil((cooldownUntil - now) / 1000);
      return {
        ok: false,
        resolved: false,
        passed: false,
        retryAfterSec,
        reason: `Vote cooldown active — wait ${retryAfterSec}s before calling another vote`,
        snapshot: null,
      };
    }

    const eligibleSet = normalizeEligibleSet(eligibleIds, cleanInitiatorId);
    eligibleSet.add(cleanInitiatorId);

    const resolvedLabel =
      targetLabel ||
      (kind === 'map' ? MAP_LABELS[target] : MODE_LABELS[target]) ||
      String(target);

    const vote = {
      id: `vote_${this._nextVoteId++}`,
      kind,
      target: String(target),
      targetLabel: resolvedLabel,
      initiatorId: cleanInitiatorId,
      initiatorName: String(initiatorName || cleanInitiatorId),
      eligibleIds: eligibleSet,
      votes: new Map([[cleanInitiatorId, 'yes']]),
      startedAt: now,
      expiresAt: now + this.durationMs,
    };

    const tally = this._tally(vote);
    if (eligibleSet.size <= 1 || tally.yesCount > tally.totalEligible / 2) {
      const result = this._buildResult(vote, true, 'passed', tally);
      return {
        ok: true,
        resolved: true,
        passed: true,
        result,
        snapshot: null,
      };
    }

    this.activeVote = vote;
    return {
      ok: true,
      resolved: false,
      passed: false,
      result: null,
      snapshot: this.getSnapshot(),
    };
  }

  /**
   * Cast or update a voter's ballot ('yes' or 'no').
   */
  castVote({ voterId, choice, eligibleIds = null } = {}) {
    if (!this.activeVote) {
      return {
        ok: false,
        resolved: false,
        passed: false,
        reason: 'No active vote',
        snapshot: null,
      };
    }

    const normalizedChoice = String(choice || '').toLowerCase();
    if (normalizedChoice !== 'yes' && normalizedChoice !== 'no') {
      return {
        ok: false,
        resolved: false,
        passed: false,
        reason: 'Vote choice must be "yes" or "no"',
        snapshot: this.getSnapshot(),
      };
    }

    const now = this.nowFn();
    if (now >= this.activeVote.expiresAt) {
      const expired = this.checkExpiry(eligibleIds);
      return {
        ok: false,
        resolved: true,
        passed: Boolean(expired?.passed),
        reason: 'Vote already expired',
        result: expired,
        snapshot: null,
      };
    }

    const vote = this.activeVote;
    if (eligibleIds !== null && eligibleIds !== undefined) {
      vote.eligibleIds = normalizeEligibleSet(eligibleIds);
    }

    const cleanVoterId = String(voterId || '');
    if (!cleanVoterId || (vote.eligibleIds.size > 0 && !vote.eligibleIds.has(cleanVoterId))) {
      return {
        ok: false,
        resolved: false,
        passed: false,
        reason: 'Player is not eligible for this vote',
        snapshot: this.getSnapshot(),
      };
    }

    vote.votes.set(cleanVoterId, normalizedChoice);

    const tally = this._tally(vote);
    if (tally.yesCount > tally.totalEligible / 2) {
      this.activeVote = null;
      const result = this._buildResult(vote, true, 'passed', tally);
      return {
        ok: true,
        resolved: true,
        passed: true,
        result,
        snapshot: null,
      };
    }

    if (tally.noCount >= tally.failThreshold) {
      this._applyFailureCooldown(vote.initiatorId, now);
      this.activeVote = null;
      const result = this._buildResult(vote, false, 'rejected', tally);
      return {
        ok: true,
        resolved: true,
        passed: false,
        result,
        snapshot: null,
      };
    }

    return {
      ok: true,
      resolved: false,
      passed: false,
      result: null,
      snapshot: this.getSnapshot(),
    };
  }

  /**
   * Remove a disconnecting player from the active vote and re-evaluate majority.
   */
  removeVoter(voterId, remainingEligibleIds = null) {
    if (!this.activeVote) {
      return { resolved: false, passed: false, result: null, snapshot: null };
    }

    const vote = this.activeVote;
    const cleanVoterId = String(voterId || '');
    vote.votes.delete(cleanVoterId);
    vote.eligibleIds.delete(cleanVoterId);

    if (remainingEligibleIds !== null && remainingEligibleIds !== undefined) {
      vote.eligibleIds = normalizeEligibleSet(remainingEligibleIds);
    }

    if (vote.eligibleIds.size === 0) {
      const tally = { yesCount: 0, noCount: 0, totalEligible: 0, neededYes: 1, failThreshold: 1 };
      this.activeVote = null;
      return {
        resolved: true,
        passed: false,
        result: this._buildResult(vote, false, 'cancelled', tally),
        snapshot: null,
      };
    }

    const now = this.nowFn();
    const tally = this._tally(vote);
    if (tally.yesCount > tally.totalEligible / 2) {
      this.activeVote = null;
      return {
        resolved: true,
        passed: true,
        result: this._buildResult(vote, true, 'passed', tally),
        snapshot: null,
      };
    }

    if (tally.noCount >= tally.failThreshold) {
      this._applyFailureCooldown(vote.initiatorId, now);
      this.activeVote = null;
      return {
        resolved: true,
        passed: false,
        result: this._buildResult(vote, false, 'rejected', tally),
        snapshot: null,
      };
    }

    return {
      resolved: false,
      passed: false,
      result: null,
      snapshot: this.getSnapshot(),
    };
  }

  /**
   * Check whether the active vote has reached its deadline and resolve it cleanly.
   * Passes on timeout only if `yes > no && yes >= Math.ceil(total / 2)`.
   */
  checkExpiry(eligibleIds = null) {
    if (!this.activeVote) {
      return null;
    }
    const now = this.nowFn();
    if (now < this.activeVote.expiresAt) {
      return null;
    }

    const vote = this.activeVote;
    if (eligibleIds !== null && eligibleIds !== undefined) {
      vote.eligibleIds = normalizeEligibleSet(eligibleIds);
    }

    const tally = this._tally(vote);
    const passed =
      tally.yesCount > tally.noCount && tally.yesCount >= Math.ceil(tally.totalEligible / 2);

    if (!passed) {
      this._applyFailureCooldown(vote.initiatorId, now);
    }
    this.activeVote = null;
    return this._buildResult(vote, passed, passed ? 'timeout_passed' : 'timeout_failed', tally);
  }

  /**
   * Snapshot of the currently active vote for HUD display & late-joining clients.
   */
  getSnapshot() {
    if (!this.activeVote) {
      return null;
    }
    const vote = this.activeVote;
    const now = this.nowFn();
    const tally = this._tally(vote);
    const remainingMs = Math.max(0, vote.expiresAt - now);
    return {
      id: vote.id,
      kind: vote.kind,
      target: vote.target,
      targetLabel: vote.targetLabel,
      initiatorId: vote.initiatorId,
      initiatorName: vote.initiatorName,
      yesCount: tally.yesCount,
      noCount: tally.noCount,
      neededYes: tally.neededYes,
      totalEligible: tally.totalEligible,
      remainingSec: Math.ceil(remainingMs / 1000),
      expiresAt: vote.expiresAt,
    };
  }
}
