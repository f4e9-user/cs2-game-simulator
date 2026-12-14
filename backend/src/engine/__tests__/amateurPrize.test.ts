import { describe, expect, it } from 'vitest';
import { AMATEUR_DUES, AMATEUR_WEEKLY, amateurBoard } from '../../../../shared/amateur.js';
import { MONEY_MAX } from '../../../../shared/currency.js';
import { applyMoneyTransaction } from '../money.js';
import { getTournament } from '../../data/tournaments.js';
import { applyAmateurCommand, recordAmateurMatch } from '../amateur.js';
import { applyChoice, createSession, endActionPhase, initPlayer } from '../gameEngine.js';
import { createTournamentInstance, drawTournamentInstance } from '../tournamentInstance.js';
import { assignPendingMatchOpponent } from '../worldClubs.js';

function squad() {
  const p = initPlayer({ name: '半夏', traitIds: ['aim-god', 'ice-cold', 'tactical-mind'], backgroundId: '' });
  const s = createSession(p, 377);
  const { candidates } = amateurBoard(s.id, p);
  return applyAmateurCommand(s, {
    round: p.round, action: 'create', name: '星光', role: 'IGL',
    memberIds: candidates.slice(1, 5).map(m => m.id),
  });
}

function fixture(id: string, outcome: 'win' | 'loss', injured = false) {
  const s = squad();
  const t = getTournament(id)!;
  const draw = drawTournamentInstance(createTournamentInstance(s, t, { playerEntry: true }));
  s.activeTournamentInstance = draw;
  const { week, year } = draw.starts!;
  Object.assign(s.player, { week, year, round: week - 1, forceMatchResult: outcome, restRounds: injured ? 2 : 0 });
  const entry = assignPendingMatchOpponent(s, {
    tournamentId: id, name: t.name, tier: t.tier, progressionTier: t.progressionTier,
    tournamentInstanceId: draw.id, stageIndex: 0, stageLosses: 0, resolveYear: year,
    resolveWeek: week, resolveDay: t.firstDay, currentDay: 1,
  });
  entry.session.player.pendingMatch = entry.pendingMatch;
  return endActionPhase(entry.session).session;
}

describe('five-player amateur prize settlement', () => {
  it.each([
    ['win', 1.6, 1, '全队奖金 ¥8,000，五人平分。你实际到账 ¥1,600。'],
    ['loss', 0.8, 0, '全队奖金 ¥4,000，五人平分。你实际到账 ¥800。'],
  ] as const)('credits the personal share of a BO1 %s exactly once', (outcome, paid, wins, receipt) => {
    const s = fixture('y1-c-01', outcome);
    const opening = s.player.amateur!.funds;
    const { session, result } = applyChoice(s, 'match-play');
    expect(session.player.amateur).toMatchObject({ matches: 1, wins, titles: wins, funds: opening - AMATEUR_WEEKLY });
    expect(result.teamSnapshot).toMatchObject({ clubId: s.player.amateur!.id, name: '星光', tier: 'amateur' });
    expect(result.passiveEffects).toContain(receipt);
    expect(session.player.amateur!.log.filter(line => line.includes(receipt))).toHaveLength(1);
    expect(session.player.economy!.accounts.at(-1)).toMatchObject({ prize: paid, bonus: 0, services: -AMATEUR_DUES });
    expect(session.player.economy!.pending?.prize).toBeUndefined();
  });

  it('keeps a sub-thousand prize available through ordinary expenses and reloads', () => {
    const s = squad();
    s.player.stats.money = 7;
    expect(applyMoneyTransaction(s.player, 0.4)).toBe(0.4);
    const loaded = JSON.parse(JSON.stringify(s.player));
    expect(applyMoneyTransaction(loaded, -2)).toBe(-2);
    expect(loaded.stats.money).toBe(5.4);
  });

  it('pays each stage once in a same-plan BO1 and BO3, including after a reload', () => {
    const s = fixture('y1-b-06', 'win');
    const first = applyChoice(s, 'match-play');
    expect(first.result.passiveEffects.join('')).toContain('全队奖金 ¥4,000');
    expect(first.session.player.amateur).toMatchObject({ matches: 1, wins: 1, titles: 0 });
    expect(first.session.player.economy?.pending?.prize).toBe(0.8);
    let current = first.session;
    for (const pick of ['match-play', 'break-recover', 'match-play']) {
      if (pick === 'match-play') current.player.forceMatchResult = 'win';
      const step = applyChoice(JSON.parse(JSON.stringify(current)), pick);
      current = step.session;
      expect(step.result.passiveEffects.join('')).not.toContain('五人平分');
      expect(current.player.amateur?.matches).toBe(1);
      expect(current.player.economy?.pending?.prize).toBe(0.8);
    }
    const final = applyChoice(current, 'series-confirm');
    expect(final.result.passiveEffects.join('')).toMatch(/全队奖金 ¥16,000.*到账 ¥3,200/);
    expect(final.session.player.amateur).toMatchObject({ matches: 2, wins: 2, titles: 1 });
    expect(final.session.player.amateur!.log.filter(line => line.includes('五人平分'))).toHaveLength(2);
    expect(final.session.player.economy!.accounts.at(-1)?.prize).toBe(4);
  });

  it('does not award money or match credit on an injury withdrawal', () => {
    const s = fixture('y1-c-01', 'win', true);
    const { session, result } = applyChoice(s, 'forfeit-injury');
    expect(result.passiveEffects.join('')).not.toContain('五人平分');
    expect(session.player.amateur).toMatchObject({ matches: 0, wins: 0, titles: 0 });
    expect(session.player.amateur!.log.join('')).not.toContain('五人平分');
    expect(session.player.economy!.accounts.at(-1)?.prize).toBe(0);
  });

  it('logs a group win without claiming a prize before qualification', () => {
    const team = recordAmateurMatch(squad().player.amateur!, true, false);
    expect(team.log[0]).toBe('第 1 场 · 胜利。');
    expect(team).toMatchObject({ matches: 1, wins: 1, titles: 0 });
  });

  it('reports only the actual wallet credit when reaching the balance cap', () => {
    const s = fixture('y1-c-01', 'win');
    s.player.stats.money = MONEY_MAX - 1;
    const { session, result } = applyChoice(s, 'match-play');
    expect(result.passiveEffects.join('')).toContain('实际到账 ¥1,000。余额已达上限。');
    expect(session.player.economy!.accounts.at(-1)?.prize).toBe(1);
  });
});
