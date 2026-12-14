import { describe, it, expect, beforeEach } from 'vitest';

import { ECONOMY, TEAM } from '@/cs/constants.js';
import { EconomySystem } from '@/cs/modes/EconomySystem.js';
import { WEAPON_SLOT } from '@/cs/weapons/WeaponCatalog.js';
import { CSWeaponSystem } from '@/cs/weapons/WeaponSystem.js';

describe('EconomySystem', () => {
  let econ;
  let buyer;

  beforeEach(() => {
    econ = new EconomySystem();
    const weapons = new CSWeaponSystem();
    weapons.resetForTeam(TEAM.CT, false);
    buyer = {
      team: TEAM.CT,
      money: 4500,
      armor: 0,
      hasHelmet: false,
      hasDefuseKit: false,
      weapons,
    };
  });

  it('escalates loss streak bonuses from $1400 up to $3400', () => {
    const r1 = econ.computeRoundEndRewards(TEAM.CT, 'elimination', false);
    expect(r1.CT).toBe(ECONOMY.WIN_ELIMINATION);
    expect(r1.T).toBe(1400);

    const r2 = econ.computeRoundEndRewards(TEAM.CT, 'elimination', false);
    expect(r2.T).toBe(1900);

    const r3 = econ.computeRoundEndRewards(TEAM.CT, 'elimination', false);
    expect(r3.T).toBe(2400);

    const r4 = econ.computeRoundEndRewards(TEAM.CT, 'elimination', false);
    expect(r4.T).toBe(2900);

    const r5 = econ.computeRoundEndRewards(TEAM.CT, 'elimination', false);
    expect(r5.T).toBe(3400);

    const r6 = econ.computeRoundEndRewards(TEAM.CT, 'elimination', false);
    expect(r6.T).toBe(3400); // Capped at max loss bonus
  });

  it('awards extra $800 to Strikers (T) when bomb was planted in a lost round', () => {
    const r1 = econ.computeRoundEndRewards(TEAM.CT, 'bomb_defused', true);
    expect(r1.CT).toBe(ECONOMY.WIN_BOMB_DEFUSED);
    expect(r1.T).toBe(1400 + ECONOMY.BOMB_PLANT_LOSS_BONUS);
  });

  it('caps player money at $16,000', () => {
    buyer.money = 15000;
    econ.addMoney(buyer, 3500);
    expect(buyer.money).toBe(ECONOMY.MAX_MONEY);
  });

  it('validates team restrictions and funds when buying weapons & gear', () => {
    // CT cannot buy Korsak-47
    const akRes = econ.buyItem(buyer, 'ak47');
    expect(akRes.ok).toBe(false);

    // CT buys Sentinel-4 ($3100) + Helmet ($1000) + Defuse Kit ($400) = $4500 exact!
    expect(econ.buyItem(buyer, 'm4a4').ok).toBe(true);
    expect(econ.buyItem(buyer, 'helmet').ok).toBe(true);
    expect(econ.buyItem(buyer, 'defuse_kit').ok).toBe(true);
    expect(buyer.money).toBe(0);
    expect(buyer.hasHelmet).toBe(true);
    expect(buyer.hasDefuseKit).toBe(true);
    expect(buyer.weapons.slots[WEAPON_SLOT.PRIMARY].id).toBe('m4a4');

    // Insufficient funds for smoke
    expect(econ.buyItem(buyer, 'smoke').ok).toBe(false);
  });

  it('F1 autobuy equips helmet, primary rifle, defuse kit, and utility with sufficient cash', () => {
    buyer.money = 5500;
    const bought = econ.autobuy(buyer);
    expect(bought).toContain('helmet');
    expect(bought).toContain('m4a4');
    expect(bought).toContain('defuse_kit');
    expect(buyer.weapons.slots[WEAPON_SLOT.PRIMARY].id).toBe('m4a4');
  });
});
