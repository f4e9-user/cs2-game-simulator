import type { Player, Stats } from '../types.js';
import { MONEY_MAX } from './constants.js';

// Save units are thousands of yuan. A small five-way payout can be less
// than one unit. Keep whole yuan through all subsequent wallet operations.
export function roundMoney(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function clampMoneyValue(v: number): number {
  return Math.max(0, Math.min(MONEY_MAX, roundMoney(v)));
}

export function applyMoneyDeltaToStats(stats: Stats, delta: number): Stats {
  return {
    ...stats,
    money: clampMoneyValue(stats.money + delta),
  };
}

export function applyMoneyTransaction(player: Player, delta: number): number {
  const before = player.stats.money;
  const after = clampMoneyValue(before + delta);
  player.stats = {
    ...player.stats,
    money: after,
  };
  return roundMoney(after - before);
}
