import { describe, expect, it, vi } from 'vitest';
import { economyOf } from '../../../../shared/economy.js';
import { getTournament } from '../../data/tournaments.js';
import { createSession, initPlayer } from '../gameEngine.js';
import { buildMatchResolveResult } from '../match.js';
import { consumeMatchBuffsForScope } from '../matchBuffs.js';
import { simulateMatch } from '../matchSimulator.js';
import { makeRng } from '../resolver.js';
import { applyShopPurchase, normalizeShopBonuses, pawnItem } from '../shop.js';

function shopSession() {
  const p = initPlayer({ name: 'ShopTester', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '' });
  p.stats.money = 2000;
  p.actionPoints = 100;
  p.stress = 40;
  p.fame = 34;
  p.stage = 'pro';
  return createSession(p, 1);
}

describe('shop balance and migration', () => {
  it('spends time on publicity, with diminishing heat and no competitive reputation', () => {
    const s = shopSession();
    const heat = economyOf(s.player).heat;
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    try {
      const first = applyShopPurchase(s, 'fan-meetup').player;
      expect(first.actionPoints).toBe(80);
      expect(first.fame).toBe(s.player.fame);
      expect(first.economy?.heat).toBe(heat + 10);
      const next = applyShopPurchase({ ...s, player: first }, 'pr-interview').player;
      expect(next.actionPoints).toBe(60);
      expect(next.fame).toBe(s.player.fame);
      expect(next.economy?.heat).toBe(heat + 14);
      s.player.actionPoints = 19;
      expect(() => applyShopPurchase(s, 'fan-meetup')).toThrow('1 AP');
      expect(s.player.stats.money).toBe(2000);
    } finally {
      random.mockRestore();
    }
  });

  it('keeps one preparation plan through a series, without purchasing a win bonus', () => {
    const s = shopSession();
    const p = applyShopPurchase(s, 'series-recovery').player;
    expect(p.actionPoints).toBe(85);
    const control = simulateMatch(s.player, 4, makeRng(80));
    const actual = simulateMatch(p, 4, makeRng(80));
    expect(actual.winProb).toBe(control.winProb);
    expect(actual.fatigueDelta).toBeLessThan(control.fatigueDelta);
    expect(consumeMatchBuffsForScope(p.buffs, 'per-map')).toEqual(p.buffs);
    expect(consumeMatchBuffsForScope(p.buffs, 'series')).toEqual([]);
    p.round++;
    p.week++;
    expect(() => applyShopPurchase({ ...s, player: p }, 'match-analysis')).toThrow('已有赛前安排');
  });

  it('applies separate pressure and XP tradeoffs to real match settlements', () => {
    const s = shopSession();
    const t = getTournament('y1-c-03')!;
    const sim = { ...simulateMatch(s.player, 4, makeRng(80)), won: false };
    const base = buildMatchResolveResult(s.player, sim, t, 0);
    const study = applyShopPurchase(s, 'match-analysis').player;
    expect(study.volatile.fatigue).toBe(s.player.volatile.fatigue + 6);
    const studyResult = buildMatchResolveResult(study, sim, t, 0);
    expect(studyResult.nextStats.experience).toBeGreaterThan(base.nextStats.experience);
    const calm = applyShopPurchase(s, 'mental-rehearsal').player;
    expect(calm.stress).toBe(34);
    const calmResult = buildMatchResolveResult(calm, sim, t, 0);
    expect(calmResult.chosenOutcome.stateDelta!.stress).toBeLessThan(base.chosenOutcome.stateDelta!.stress!);
    expect(calmResult.nextStats.experience).toBe(base.nextStats.experience);
  });

  it('converts old unlimited training boosts once and preserves shorter remaining durations', () => {
    const { player } = shopSession();
    player.buffs = [
      { id: 'agent-support', actionTag: 'all', label: '代理', growthMultiplier: 1.5, remainingUses: 9999 },
      { id: 'pro-gear', actionTag: 'ranked', label: '外设', growthMultiplier: 1.2, remainingUses: 4 },
    ];
    const migrated = normalizeShopBonuses(player);
    expect(migrated.buffs[0]).toMatchObject({ consumeOn: 'stress', remainingUses: 12 });
    expect(migrated.buffs[0]?.growthMultiplier).toBeUndefined();
    expect(migrated.buffs[1]).toMatchObject({ remainingUses: 4, growthMultiplier: 1.08 });
    expect(normalizeShopBonuses(migrated)).toBe(migrated);
  });

  it('limits upgrades to one per week, accounts for all tiers when pawning and preserves raw stats', () => {
    const s = shopSession();
    const initial = s.player.stats.constitution;
    for (let tier = 1; tier <= 4; tier++) {
      s.player = applyShopPurchase(s, 'pro-peripherals').player;
      expect(s.player.peripheralTier).toBe(tier);
      if (tier < 4) expect(() => applyShopPurchase(s, 'pro-peripherals')).toThrow('冷却');
      s.player.round++;
      s.player.week++;
    }
    expect(s.player.buffs.find(b => b.id === 'pro-gear')?.remainingUses).toBe(12);
    const pawn = pawnItem(s.player, 'pro-peripherals');
    expect(pawn.pawnValue).toBe(170);
    expect(pawn.player?.buffs.some(b => b.id === 'pro-gear')).toBe(false);
    s.player = applyShopPurchase({ ...s, player: pawn.player! }, 'ergo-chair').player;
    expect(s.player.stats.constitution).toBe(initial);
    const resale = pawnItem(s.player, 'ergo-chair');
    expect(resale.player?.stats.constitution).toBe(initial);
    expect(resale.player?.buffs.some(b => b.id === 'ergo-recovery')).toBe(false);
    expect(() => applyShopPurchase({ ...s, player: resale.player! }, 'ergo-chair')).toThrow('永久典当');
  });
});
