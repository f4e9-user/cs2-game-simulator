import { formatMoney, localizeMoney } from '../../../../shared/currency.js';
import { describe, expect, it } from 'vitest';
import { businessOptions, economyOf } from '../../../../shared/economy.js';
import { PRIZE_SPLIT } from '../../data/clubs.js';
import { getTournament, stageRewardDelta } from '../../data/tournaments.js';
import type { Player, RoundResult } from '../../types.js';
import { generateTeamOffer, renewalQuote } from '../club.js';
import {
  applyEconomyCommand, applyPublicity, recordCash, reputationGain, salaryQuote, settleEconomy,
} from '../economy.js';
import { applyChoice, createSession, endActionPhase, initPlayer } from '../gameEngine.js';

function player(round = 0): Player {
  const p = initPlayer({ name: '收支测试', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '' });
  return {
    ...p, round, week: round % 52 + 1, year: 1 + Math.floor(round / 52), fame: 60, actionPoints: 100,
    stats: { agility: 24, intelligence: 18, mentality: 18, experience: 18, constitution: 18, money: 200 },
  };
}

function routine(p: Player): RoundResult {
  return {
    round: p.round + 1, eventId: 'routine-standard', eventType: 'routine', eventTitle: '训练',
    choiceId: 'structured-training', choiceLabel: '训练', success: true, roll: 10, dc: 0,
    narrative: '', statChanges: {}, newStats: p.stats, stageBefore: p.stage, stageAfter: p.stage,
    tagsAdded: [], tagsRemoved: [], passiveEffects: [], qualificationChanges: [], stressChange: 0,
    fameChange: 0, feelChange: 0, tiltChange: 0, fatigueChange: 0, buffsAdded: [], createdAt: '',
  };
}

function closeWeek(p: Player): Player {
  return settleEconomy(p, { ...p, round: p.round + 1 }, routine(p), 0, false, true);
}

describe('competition and reputation', () => {
  it.each([0, 1])('awards elimination money and points only on the second group loss (prior losses %i)', prior => {
    const p = player(19);
    p.fame = 10;
    p.stage = 'pro';
    p.team = {
      clubId: 'club-apex-gaming', name: 'Apex Gaming', tier: 'pro', tag: 'APX', region: '欧洲',
      monthlySalary: 40, joinedRound: 0, teamStatus: 'starter',
    };
    p.forceMatchResult = 'loss';
    p.actionPoints = 0;
    const t = getTournament('y1-s-main-01')!;
    p.pendingMatch = {
      tournamentId: t.id, tier: 's-class', name: 'IEM', displayName: t.displayName, progressionTier: 's-main',
      entryType: 'invite', resolveYear: p.year, resolveWeek: p.week, stageIndex: 1, stageLosses: prior,
    };
    let s = endActionPhase(createSession(p, 1)).session;
    for (const choice of ['match-play', 'break-recover', 'match-play']) {
      s = applyChoice(s, choice).session;
      expect(economyOf(s.player).recent).toHaveLength(0);
      expect(economyOf(s.player).accounts).toHaveLength(0);
      expect(economyOf(s.player).pending?.prize ?? 0).toBe(0);
    }
    const { session, result } = applyChoice(s, 'series-confirm');
    expect(result.success).toBe(false);
    const economy = economyOf(session.player);
    expect(economy.recent).toEqual([expect.objectContaining({ won: false, strong: true, title: false })]);
    expect(economy.accounts).toHaveLength(1);
    const paid = economy.accounts[0]!.prize;
    const reward = stageRewardDelta(t, 1, false, prior);
    if (prior === 0) {
      expect(session.player.pendingMatch).toMatchObject({ stageIndex: 1, stageLosses: 1 });
      expect(reward).toEqual({ points: 0, fame: 0 });
      expect(result.fameChange).toBe(0);
      expect(paid).toBe(0);
    } else {
      expect(session.player.pendingMatch).toBeNull();
      expect(reward.points).toBeGreaterThan(0);
      const gross = Math.floor(t.reward.money * t.bracket[1]!.rewardShareOnEarlyExit);
      expect(paid).toBe(Math.round(gross * PRIZE_SPLIT.pro));
      expect(paid).toBeGreaterThan(0);
    }
  });

  it('reserves top reputation for high-level results and leaves losses to reputation intact', () => {
    expect(reputationGain(48, 10)).toBe(2);
    expect(reputationGain(50, 10, 'b', true, true)).toBe(0);
    expect(reputationGain(68, 10, 'a', true, true)).toBe(2);
    expect(reputationGain(70, 10, 's-qualifier', true, true)).toBe(0);
    expect(reputationGain(70, 5, 's-main', false, true)).toBe(3);
    expect(reputationGain(70, 10, 'major', false, false)).toBe(0);
    expect(reputationGain(83, 10, 'major', false, true)).toBe(1);
    expect(reputationGain(88, 10, 'major', true, false)).toBe(1);
    expect(reputationGain(96, 10, 's-main', true, true)).toBe(1);
    expect(reputationGain(98, 10, 'major', true, true)).toBe(2);
    expect(reputationGain(98, -5, 'b')).toBe(-5);
  });
});

describe('publicity and commitments', () => {
  it('migrates old saves, diminishes repeated publicity and decays the opening heat only once every four weeks', () => {
    const p = player();
    expect(economyOf(p)).toMatchObject({ opening: 200, heat: 36, periodStart: 36 });
    const active = applyPublicity(applyPublicity(p, 8), 8);
    expect(active.economy).toMatchObject({ heat: 48, exposure: 12, publicEvents: 2, publicityTotal: 2 });
    expect(active.fame).toBe(p.fame);
    let current = active;
    for (let week = 1; week < 4; week++) current = closeWeek(current);
    expect(current.economy?.lastPeriod).toBeUndefined();
    const intermediate = settleEconomy(current, current, routine(current), 0, false, false);
    expect(intermediate.economy?.accounts).toHaveLength(3);
    expect(intermediate.economy?.heat).toBe(48);
    current = closeWeek(intermediate);
    expect(current.economy).toMatchObject({
      heat: 39, periodStart: 39, exposure: 0, publicEvents: 0, publicityTotal: 2,
      lastPeriod: { previous: 36, exposure: 12, current: 39 },
    });
    expect(applyPublicity(current, 8).economy?.heat).toBe(47);
    for (let week = 5; week <= 8; week++) current = closeWeek(current);
    expect(current.economy?.lastPeriod).toEqual({ previous: 39, exposure: 0, current: 29 });
  });

  it('shares one slot across brands and streams even from round zero, but unlocks the next period', () => {
    const s = createSession(player(), 6);
    const offered = businessOptions(s.player).brand;
    s.player = applyEconomyCommand(s, { action: 'brand', round: 0 });
    expect(s.player.stats.money).toBe(200 + offered.cash);
    expect(s.player.fame).toBe(60);
    expect(s.player.actionPoints).toBe(100 - offered.ap);
    expect(s.player.economy).toMatchObject({ commercialCount: 1, broadcasts: 0, pending: { media: offered.cash } });
    expect(() => applyEconomyCommand(s, { action: 'brand', round: 0 })).toThrow('本期已安排商务');
    for (let i = 1; i <= 3; i++) s.player = closeWeek(s.player);
    expect(() => applyEconomyCommand(s, { action: 'stream', round: 3 })).toThrow('本期已安排商务');
    s.player = closeWeek(s.player);
    expect(() => applyEconomyCommand(s, { action: 'stream', round: 3 })).toThrow('请刷新');
    expect(businessOptions(s.player).brand.title).not.toBe(offered.title);
    const stream = applyEconomyCommand(s, { action: 'stream', round: 4 });
    expect(stream.economy).toMatchObject({ lastBusiness: 4, commercialCount: 1, broadcasts: 1 });
    expect(stream.economy?.accounts.map(a => a.media)).toEqual([offered.cash, 0, 0, 0]);
  });

  it('limits projects by season separately from business and checks the budget before committing', () => {
    const s = createSession(player(50), 6);
    s.player = applyEconomyCommand(s, { action: 'study', round: 50 });
    expect(s.player.stats.money).toBe(140);
    expect(businessOptions(s.player).stream.reason).toBe('');
    s.player = closeWeek(s.player);
    expect(() => applyEconomyCommand(s, { action: 'family', round: 51 })).toThrow('本季已有安排');
    s.player = closeWeek(s.player);
    expect(applyEconomyCommand(s, { action: 'family', round: 52 }).stats.money).toBe(60);
    s.player.stats.money = 79;
    expect(() => applyEconomyCommand(s, { action: 'family', round: 52 })).toThrow('资金不足');
    expect(s.player.economy?.family).toBe(0);
  });
});

describe('weekly cash flow', () => {
  it('carries same-week payments into one closing statement and excludes prior-week rental receipts', () => {
    const before = player(10);
    for (const [field, value] of [
      ['pay', 22], ['bonus', 3], ['services', -6], ['services', -2], ['investment', -30], ['media', 7],
    ] as const) recordCash(before, field, value);
    const interim = settleEconomy(before, before, routine(before), 12, false, false);
    expect(interim.economy?.accounts).toHaveLength(0);
    expect(interim.economy?.pending).toMatchObject({ prize: 12, services: -8 });
    const after = settleEconomy(interim, {
      ...interim, round: 11, stats: { ...interim.stats, money: 203 },
      housing: { tier: 'owned-home', movedAtRound: 0, lastCost: { round: 11, rent: 5, net: 1 } },
    }, routine(interim), 0, false, true);
    expect(after.economy?.accounts).toEqual([{
      round: 11, opening: 200, closing: 203, pay: 22, bonus: 3, services: -8, investment: -30,
      media: 7, prize: 12, rent: 5, housing: -4, other: -4,
    }]);
    expect(after.economy?.pending).toBeUndefined();
    let next = closeWeek(after);
    expect(next.economy?.accounts[1]).toMatchObject({
      opening: 203, closing: 203, rent: 0, housing: 0, pay: 0, prize: 0, other: 0,
    });
    for (let i = 0; i < 11; i++) next = closeWeek(next);
    expect(next.economy?.accounts).toHaveLength(12);
    expect(next.economy?.accounts[0]!.round).toBe(12);
  });
});

describe('salary quotes', () => {
  it('derives offers and renewals from club budgets and form, even after a prior negotiated raise or temporary cut', () => {
    const p = player(120);
    p.team = {
      clubId: 'club-apex-gaming', name: 'Apex Gaming', tier: 'pro', tag: 'APX', region: '欧洲',
      monthlySalary: 40, joinedRound: 0, teamStatus: 'starter',
    };
    p.economy = { ...economyOf(p), recent: [{ round: 119, won: true, strong: true, title: true, rating: 1.35 }] };
    const s = createSession(p, 6);
    const quote = renewalQuote(s);
    expect(quote).toBeGreaterThan(40);
    expect(generateTeamOffer(p.team.clubId, s).monthlySalary).toBe(quote);
    s.player.team!.monthlySalary = Math.round(quote * 1.1);
    expect(renewalQuote(s)).toBe(quote);
    s.player.team!.monthlySalary = 800;
    s.player.salaryTracker = { lastPayRound: 120, joinedRound: 0, payCycle: 4, originalMonthlySalary: 1000 };
    expect(renewalQuote(s)).toBe(quote);
    expect(generateTeamOffer(p.team.clubId, s).monthlySalary).toBe(quote);
  });

  it('requires sustained top-level results for a title premium and excludes old titles', () => {
    const p = player(120);
    p.fame = 90;
    const baseline = salaryQuote(p, [40, 80], 1);
    const win = { round: 24, won: true, strong: true, title: true, rating: 1.35 };
    p.economy = { ...economyOf(p), recent: [win] };
    expect(salaryQuote(p, [40, 80], 1)).toBe(baseline);
    win.round = 25;
    const isolatedTitle = salaryQuote(p, [40, 80], 1);
    win.title = false;
    expect(salaryQuote(p, [40, 80], 1)).toBe(isolatedTitle);
    const recent = Array.from({ length: 5 }, (_, i) => ({ ...win, round: 100 + i }));
    p.economy.recent = [win, ...recent];
    win.title = true;
    const champion = salaryQuote(p, [40, 80], 1);
    win.title = false;
    expect(salaryQuote(p, [40, 80], 1)).toBeLessThan(champion);
    expect(salaryQuote(p, [40, 80], 1)).toBeGreaterThan(baseline);
    p.economy.recent = recent;
    const withoutTitle = salaryQuote(p, [40, 80], 1);
    p.economy.recent = [{ ...win, title: true, round: 24 }, ...recent];
    expect(salaryQuote(p, [40, 80], 1)).toBe(withoutTitle);
  });
});

it('formats existing balances and old financial text without changing names or video resolutions', () => {
  expect(formatMoney(10)).toBe('¥10,000');
  expect(formatMoney(1200)).toBe('¥120万');
  expect(formatMoney(-12.358)).toBe('-¥12,358');
  expect(localizeMoney('A4K 的 4K 视频，就诊花费 10K')).toBe('A4K 的 4K 视频，就诊花费 ¥10,000');
  expect(localizeMoney('月薪 85K → 101K')).toBe('月薪 ¥85,000 → ¥10.1万');
});
