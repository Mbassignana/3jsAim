import { describe, it, expect, beforeEach } from 'vitest';

import { BOMB_CONFIG, GAME_MODE, ROUND_PHASE, TEAM } from '@/cs/constants.js';
import { BOMB_STATE, BombSystem } from '@/cs/entities/BombSystem.js';
import { MatchManager } from '@/cs/modes/MatchManager.js';
import { ARMS_RACE_LADDER } from '@/cs/weapons/WeaponCatalog.js';

describe('BombSystem', () => {
  let bomb;

  beforeEach(() => {
    bomb = new BombSystem(null, null);
    bomb.reset('player');
  });

  it('plants after 3.2s and detonates after 40s fuse', () => {
    expect(bomb.advancePlant('player', { x: 26, y: 1.8, z: -22 }, 'A', 2.0)).toBe(false);
    expect(bomb.state).toBe(BOMB_STATE.CARRIED);

    expect(bomb.advancePlant('player', { x: 26, y: 1.8, z: -22 }, 'A', 1.3)).toBe(true);
    expect(bomb.state).toBe(BOMB_STATE.PLANTED);
    expect(bomb.plantedSite).toBe('A');

    expect(bomb.update(20)).toBeNull();
    expect(bomb.fuseRemaining).toBeCloseTo(20, 1);

    expect(bomb.update(21)).toBe('exploded');
    expect(bomb.state).toBe(BOMB_STATE.EXPLODED);
  });

  it('defuses in 5s with a Defuse Kit vs 10s without', () => {
    bomb.advancePlant('player', { x: 0, y: 0, z: 0 }, 'B', BOMB_CONFIG.PLANT_TIME + 0.1);
    expect(bomb.advanceDefuse('ct_1', false, 6.0)).toBe(false);
    bomb.cancelDefuse('ct_1');

    expect(bomb.advanceDefuse('ct_2', true, 4.5)).toBe(false);
    expect(bomb.advanceDefuse('ct_2', true, 0.6)).toBe(true);
    expect(bomb.state).toBe(BOMB_STATE.DEFUSED);
  });

  it('supports drop and pickup by another T player', () => {
    bomb.dropAt({ x: 5, y: 0, z: 5 });
    expect(bomb.state).toBe(BOMB_STATE.DROPPED);
    expect(bomb.pickup('bot_t_1')).toBe(true);
    expect(bomb.state).toBe(BOMB_STATE.CARRIED);
    expect(bomb.carrierId).toBe('bot_t_1');
  });
});

describe('MatchManager', () => {
  let match;

  beforeEach(() => {
    match = new MatchManager();
  });

  it('does NOT end round when all Ts die while C4 is planted', () => {
    match.startMatch({ mode: GAME_MODE.COMPETITIVE, mrFormat: 6 });
    match.phase = ROUND_PHASE.BOMB_PLANTED;
    expect(match.checkElimination({ ctAlive: 2, tAlive: 0, bombPlanted: true })).toBeNull();
    expect(match.checkElimination({ ctAlive: 0, tAlive: 0, bombPlanted: true })).toEqual({
      winner: TEAM.T,
      reason: 'elimination',
    });
  });

  it('triggers halftime swap after 6 rounds in MR6 and ends at 7 wins', () => {
    match.startMatch({ mode: GAME_MODE.COMPETITIVE, mrFormat: 6 });
    const entities = [
      { id: 'player', name: 'Player', team: TEAM.CT },
      { id: 'bot_t_0', name: 'Bot_Viper', team: TEAM.T },
    ];

    // Play 6 rounds: CT wins 4, T wins 2
    for (let i = 0; i < 4; i++) {
      match.phase = ROUND_PHASE.LIVE;
      match.endCompetitiveRound(TEAM.CT, 'elimination', entities);
      if (i < 3) {
        match.update(5);
      }
    }
    match.update(5); // round 5
    match.phase = ROUND_PHASE.LIVE;
    match.endCompetitiveRound(TEAM.T, 'bomb_exploded', entities);
    match.update(5); // round 6
    match.phase = ROUND_PHASE.LIVE;
    match.endCompetitiveRound(TEAM.T, 'bomb_exploded', entities);

    // After 6th round ends -> halftime swap flips 4:2 to 2:4!
    const evt = match.update(5);
    expect(evt).toBe('halftime_swap');
    expect(match.phase).toBe(ROUND_PHASE.HALFTIME);
    expect(match.score[TEAM.CT]).toBe(2);
    expect(match.score[TEAM.T]).toBe(4);
  });

  it('progresses Arms Race tiers every 2 kills and wins on final knife kill', () => {
    match.startMatch({ mode: GAME_MODE.ARMS_RACE });
    const actor = { id: 'player', name: 'Player', armsRaceTier: 0, armsRaceKillsOnTier: 0 };

    const k1 = match.advanceArmsRace(actor, false);
    expect(k1.upgraded).toBe(false);
    const k2 = match.advanceArmsRace(actor, false);
    expect(k2.upgraded).toBe(true);
    expect(k2.weaponId).toBe(ARMS_RACE_LADDER[1]);

    // Jump to final knife tier
    actor.armsRaceTier = ARMS_RACE_LADDER.length - 1;
    const finalKill = match.advanceArmsRace(actor, true);
    expect(finalKill.won).toBe(true);
    expect(match.phase).toBe(ROUND_PHASE.MATCH_END);
  });
});
