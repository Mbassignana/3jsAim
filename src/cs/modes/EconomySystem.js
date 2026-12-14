/**
 * Tactical Round Economy System
 * Manages $800 pistol start, $16,000 cap, kill rewards, escalating loss bonuses,
 * buy validation, F1 Autobuy, and F2 Rebuy.
 */

import { ECONOMY, TEAM } from '../constants.js';
import { WEAPON_SLOT, WEAPONS } from '../weapons/WeaponCatalog.js';

export class EconomySystem {
  constructor() {
    this.lossStreak = {
      [TEAM.CT]: 0,
      [TEAM.T]: 0,
    };
    this.lastPurchase = [];
  }

  resetMatch() {
    this.lossStreak[TEAM.CT] = 0;
    this.lossStreak[TEAM.T] = 0;
    this.lastPurchase = [];
  }

  /**
   * Calculate round-end payouts for CT and T teams
   * @param {string} winnerTeam - TEAM.CT or TEAM.T
   * @param {string} reason - 'elimination' | 'bomb_exploded' | 'bomb_defused' | 'time_expired'
   * @param {boolean} bombWasPlanted
   * @returns {{ CT: number, T: number, lossStreakCT: number, lossStreakT: number }}
   */
  computeRoundEndRewards(winnerTeam, reason, bombWasPlanted = false) {
    const loserTeam = winnerTeam === TEAM.CT ? TEAM.T : TEAM.CT;

    let winAmount = ECONOMY.WIN_ELIMINATION;
    if (reason === 'bomb_exploded') {
      winAmount = ECONOMY.WIN_BOMB_EXPLODED;
    } else if (reason === 'bomb_defused') {
      winAmount = ECONOMY.WIN_BOMB_DEFUSED;
    } else if (reason === 'time_expired') {
      winAmount = ECONOMY.WIN_TIME_EXPIRED;
    }

    // Winner's loss bonus decrements by 1 on a round win
    this.lossStreak[winnerTeam] = Math.max(0, this.lossStreak[winnerTeam] - 1);

    // Loser's loss bonus increments up to max level (4 -> $3400)
    const lossLevel = Math.min(ECONOMY.LOSS_MAX_BONUS_LEVEL, this.lossStreak[loserTeam]);
    let loseAmount = ECONOMY.LOSS_BASE + lossLevel * ECONOMY.LOSS_INCREMENT;
    this.lossStreak[loserTeam] = Math.min(
      ECONOMY.LOSS_MAX_BONUS_LEVEL,
      this.lossStreak[loserTeam] + 1
    );

    // Strikers receive an extra $800 if they planted the bomb but still lost
    if (loserTeam === TEAM.T && bombWasPlanted) {
      loseAmount += ECONOMY.BOMB_PLANT_LOSS_BONUS;
    }

    return {
      [winnerTeam]: winAmount,
      [loserTeam]: loseAmount,
      lossStreakCT: this.lossStreak[TEAM.CT],
      lossStreakT: this.lossStreak[TEAM.T],
    };
  }

  /**
   * Add money clamped to [0, ECONOMY.MAX_MONEY]
   */
  addMoney(entity, amount) {
    entity.money = Math.max(0, Math.min(ECONOMY.MAX_MONEY, (entity.money || 0) + amount));
    return entity.money;
  }

  /**
   * Attempt to buy an item (weapon id, body armor, helmet, or defuse kit)
   * @param {Object} buyer - { team, money, armor, hasHelmet, hasDefuseKit, weapons }
   * @param {string} itemId
   * @param {boolean} recordForRebuy
   * @returns {{ ok: boolean, reason?: string, cost?: number, replaced?: Object }}
   */
  buyItem(buyer, itemId, recordForRebuy = true) {
    // Tactical Vest
    if (itemId === 'kevlar') {
      if (buyer.armor >= 100) {
        return { ok: false, reason: 'Armor already full' };
      }
      const cost = ECONOMY.KEVLAR_PRICE;
      if (buyer.money < cost) {
        return { ok: false, reason: 'Insufficient funds' };
      }
      buyer.money -= cost;
      buyer.armor = 100;
      if (recordForRebuy) {
        this._recordPurchase(itemId);
      }
      return { ok: true, cost };
    }

    // Armor + Helmet
    if (itemId === 'helmet') {
      if (buyer.armor >= 100 && buyer.hasHelmet) {
        return { ok: false, reason: 'Full armor & helmet already equipped' };
      }
      const cost = buyer.armor >= 100 ? ECONOMY.HELMET_PRICE : ECONOMY.FULL_ARMOR_PRICE;
      if (buyer.money < cost) {
        return { ok: false, reason: 'Insufficient funds' };
      }
      buyer.money -= cost;
      buyer.armor = 100;
      buyer.hasHelmet = true;
      if (recordForRebuy) {
        this._recordPurchase(itemId);
      }
      return { ok: true, cost };
    }

    // Defuse Kit (CT only)
    if (itemId === 'defuse_kit') {
      if (buyer.team !== TEAM.CT) {
        return { ok: false, reason: 'CT only' };
      }
      if (buyer.hasDefuseKit) {
        return { ok: false, reason: 'Already carrying Defuse Kit' };
      }
      if (buyer.money < ECONOMY.DEFUSE_KIT_PRICE) {
        return { ok: false, reason: 'Insufficient funds' };
      }
      buyer.money -= ECONOMY.DEFUSE_KIT_PRICE;
      buyer.hasDefuseKit = true;
      if (recordForRebuy) {
        this._recordPurchase(itemId);
      }
      return { ok: true, cost: ECONOMY.DEFUSE_KIT_PRICE };
    }

    // Weapon or grenade
    const def = WEAPONS[itemId];
    if (!def || def.price <= 0) {
      return { ok: false, reason: 'Invalid item' };
    }
    if (def.team !== 'BOTH' && def.team !== buyer.team) {
      return { ok: false, reason: `Restricted to ${def.team}` };
    }
    if (buyer.money < def.price) {
      return { ok: false, reason: 'Insufficient funds' };
    }

    if (def.slot === WEAPON_SLOT.GRENADE) {
      if (!buyer.weapons.hasGrenadeRoom(itemId)) {
        return { ok: false, reason: 'Grenade limit reached' };
      }
      buyer.money -= def.price;
      buyer.weapons.giveWeapon(itemId, false);
      if (recordForRebuy) {
        this._recordPurchase(itemId);
      }
      return { ok: true, cost: def.price };
    }

    // Check if already holding exact same weapon with full ammo
    const currentInSlot = buyer.weapons.slots[def.slot];
    if (currentInSlot && currentInSlot.id === itemId) {
      return { ok: false, reason: 'Already owned' };
    }

    buyer.money -= def.price;
    const replaced = buyer.weapons.giveWeapon(itemId, true);
    if (recordForRebuy) {
      this._recordPurchase(itemId);
    }
    return { ok: true, cost: def.price, replaced };
  }

  _recordPurchase(itemId) {
    if (this.lastPurchase.length > 8) {
      this.lastPurchase.shift();
    }
    this.lastPurchase.push(itemId);
  }

  /**
   * Smart F1 Autobuy prioritizing armor -> primary rifle/SMG -> defuse kit -> utility
   */
  autobuy(buyer) {
    const purchased = [];
    const tryBuy = (id) => {
      const res = this.buyItem(buyer, id, false);
      if (res.ok) {
        purchased.push(id);
      }
      return res.ok;
    };

    // 1. Armor + Helmet if enough for a rifle, else Tactical Vest
    if (buyer.money >= 3700) {
      tryBuy('helmet');
    } else if (buyer.money >= 650 && buyer.armor < 50) {
      tryBuy('kevlar');
    }

    // 2. Primary weapon by budget
    if (!buyer.weapons.slots[WEAPON_SLOT.PRIMARY]) {
      const rifleOrder =
        buyer.team === TEAM.CT ? ['m4a4', 'm4a1s', 'famas', 'mp9'] : ['ak47', 'galil', 'mac10'];
      for (const w of rifleOrder) {
        if (tryBuy(w)) {
          break;
        }
      }
    }

    // 3. Upgrade to helmet if we have spare cash
    if (buyer.money >= 1000 && !buyer.hasHelmet) {
      tryBuy('helmet');
    }

    // 4. Defuse kit for CT
    if (buyer.team === TEAM.CT && !buyer.hasDefuseKit && buyer.money >= 400) {
      tryBuy('defuse_kit');
    }

    // 5. Utility
    for (const nade of ['smoke', 'flashbang', 'hegrenade', 'molotov']) {
      if (buyer.money >= WEAPONS[nade].price) {
        tryBuy(nade);
      }
    }

    return purchased;
  }

  /**
   * F2 Rebuy previous round's items
   */
  rebuy(buyer) {
    const purchased = [];
    const copy = [...this.lastPurchase];
    for (const itemId of copy) {
      const res = this.buyItem(buyer, itemId, false);
      if (res.ok) {
        purchased.push(itemId);
      }
    }
    return purchased;
  }
}
