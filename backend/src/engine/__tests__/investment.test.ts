import { describe, expect, it } from 'vitest';
import {
  emptyInvestment, investmentProfit, investmentValue, saleProceeds, type InvestmentCommand,
} from '../../../../shared/investment.js';
import { decodeSession, encodeSession } from '../../storage/sessionCodec.js';
import type { GameSession, WorldTournamentSnapshot } from '../../types.js';
import { MONEY_MAX } from '../constants.js';
import { applyInvestmentCommand, settleInvestment } from '../investment.js';
import { initPlayer } from '../player.js';
import { createSession } from '../session.js';

function openAccount() {
  const player = initPlayer({ name: '试算', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '' });
  player.stats.money = 200;
  return createSession(player, 317);
}

function buy(s: GameSession, amount: number, stockPercent = 50) {
  return applyInvestmentCommand(s, { type: 'buy', round: s.player.round, amount, stockPercent });
}
function sell(s: GameSession, percent: number) {
  return applyInvestmentCommand(s, { type: 'sell', round: s.player.round, percent });
}
function advance(s: GameSession) {
  s.player = settleInvestment({ ...s, player: { ...s.player, round: s.player.round + 1 } });
}

describe('weekly fictional market', () => {
  it.each([0, 25, 37, 50, 100])('allocates exactly %i percent to the stock, even with an odd deposit', stock => {
    const s = openAccount();
    const p = buy(s, 31, stock);
    expect(p.stats.money).toBe(169);
    expect(p.investment).toMatchObject({ stockYuan: 310 * stock, fundYuan: 310 * (100 - stock), costYuan: 31_000 });
    expect(investmentValue(p.investment)).toBe(31);
    expect(investmentProfit(p.investment)).toBe(0);
    expect(s.player.stats.money).toBe(200);
    expect(s.player.investment).toBeUndefined();
  });

  it('uses the same weekly quotes for a spectator, a holder, a repeat tick and a reloaded save', async () => {
    const s = openAccount();
    const other = { ...s };
    s.player = buy(s, 100);
    const saved = await decodeSession(await encodeSession(s));
    advance(s);
    advance(other);
    advance(saved);
    expect(saved.player.investment).toEqual(s.player.investment);
    expect(other.player.investment!.quotes).toEqual(s.player.investment!.quotes);
    expect(settleInvestment(s)).toBe(s.player);
    expect(s.player.stats.money).toBe(100);
    expect(s.player.investment!.stockYuan).not.toBe(50_000);
    expect(s.player.investment!.fundYuan).not.toBe(50_000);
  });

  it('changes quotes on a title result only in the corresponding week', () => {
    const s = openAccount();
    const final: WorldTournamentSnapshot = {
      tournamentId: 'y1-major', tournamentName: '群星杯', id: 'm', tier: 'major',
      year: 1, signupWeek: 1, resultYear: 1, resultWeek: 2, round: 2,
      participants: [], championClubId: 'club-a', runnerUpClubId: 'club-b', finalScore: '2:1', createdAt: '',
    };
    const withNews = { ...s, worldClubs: { ...s.worldClubs!, tournamentSnapshots: [final] } };
    advance(s);
    advance(withNews);
    expect(withNews.player.investment).toEqual(s.player.investment);
    advance(s);
    advance(withNews);
    const market = withNews.player.investment!;
    expect(market.news).toContain('群星杯');
    expect(market.quotes.at(-1)!.stock).not.toBe(s.player.investment!.quotes.at(-1)!.stock);
    advance(withNews);
    expect(withNews.player.investment!.news).not.toContain('群星杯');
  });

  it('keeps only twelve weeks of returns, allows losses and gains, and keeps legacy cash untouched', () => {
    const s = openAccount();
    s.player.round = 483;
    expect(investmentValue(s.player.investment)).toBe(0);
    expect(investmentProfit(s.player.investment)).toBe(0);
    advance(s);
    expect(s.player.investment!.quotes).toHaveLength(2);
    const moves: number[] = [];
    for (let i = 0; i < 96; i++) {
      const price = s.player.investment!.quotes.at(-1)!.stock;
      advance(s);
      moves.push(s.player.investment!.quotes.at(-1)!.stock - price);
    }
    expect(s.player.investment!.quotes).toHaveLength(13);
    expect(s.player.stats.money).toBe(200);
    expect(Math.min(...moves)).toBeLessThan(0);
    expect(Math.max(...moves)).toBeGreaterThan(0);
  });

  it('sells both positions pro rata without losing the fractional remainder and settles once at exit', () => {
    const s = openAccount();
    s.player.investment = { ...emptyInvestment(0), stockYuan: 50_300, fundYuan: 50_400, costYuan: 90_000 };
    expect(saleProceeds(s.player.investment, 50)).toBe(50);
    const sold = sell(s, 50);
    expect(sold.stats.money).toBe(250);
    expect(investmentValue(sold.investment)).toBe(50.7);
    expect(investmentProfit(sold.investment)).toBe(10.7);
    expect(sold.investment!.stockYuan).toBeLessThan(sold.investment!.fundYuan);
    s.player = { ...sold, round: 1 };
    const exit = sell(s, 100);
    expect(exit.stats.money).toBe(301);
    expect(exit.investment).toMatchObject({ stockYuan: 0, fundYuan: 0, costYuan: 0, realizedYuan: 11_000 });
    expect(investmentProfit(exit.investment)).toBe(11);
  });

  it('preserves cumulative profit through mixed purchases, withdrawals and re-entry', () => {
    const s = openAccount();
    let outlay = 0;
    for (let i = 0; i < 72; i++) {
      const oldCash = s.player.stats.money;
      s.player = i % 4 === 3 ? sell(s, 100) : i % 4 === 2 ? sell(s, 30) : buy(s, 10, 31 + i % 50);
      outlay += oldCash - s.player.stats.money;
      advance(s);
      expect(investmentProfit(s.player.investment)).toBeCloseTo(investmentValue(s.player.investment) - outlay, 6);
      expect(s.player.investment!.stockYuan).toBeGreaterThanOrEqual(0);
      expect(s.player.investment!.fundYuan).toBeGreaterThanOrEqual(0);
    }
    expect(investmentProfit(s.player.investment)).toBe(s.player.stats.money - 200);
  });

  it('rejects stale previews, double submissions, invalid inputs, overdraws and unavailable phases', () => {
    const s = openAccount();
    const invalid: unknown[] = [
      null, {}, { type: '__proto__', round: 0 }, { type: 'buy', round: 1, amount: 1, stockPercent: 50 },
      ...[-1, 0, 1.2, 201, NaN, Infinity, '5', undefined].map(amount => ({ type: 'buy', round: 0, amount, stockPercent: 50 })),
      ...[-1, 101, 1.5, '50', undefined].map(stockPercent => ({ type: 'buy', round: 0, amount: 10, stockPercent })),
    ];
    for (const cmd of invalid) {
      expect(() => applyInvestmentCommand(s, cmd as InvestmentCommand)).toThrow();
    }
    expect(() => sell(s, 100)).toThrow();
    expect(() => buy({ ...s, phase: 'event' }, 11)).toThrow();
    expect(() => buy({ ...s, status: 'ended' }, 11)).toThrow();
    s.player = buy(s, 50);
    expect(() => buy(s, 50)).toThrow(/每周/);
    expect(() => sell(s, 100)).toThrow(/每周/);
    advance(s);
    for (const percentage of [-1, 0, 1.5, 101, NaN, Infinity]) expect(() => sell(s, percentage)).toThrow();
    expect(() => sell(s, 1)).toThrow(/不足/);
    expect(s.player.stats.money).toBe(150);
    s.player.stats.money = MONEY_MAX;
    expect(() => sell(s, 100)).toThrow(/上限/);
    expect(s.player.investment!.costYuan).toBe(50_000);
  });
});
