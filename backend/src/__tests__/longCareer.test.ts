import { describe, expect, it } from 'vitest';
import { getEventById } from '../data/events/index.js';
import { getTournament } from '../data/tournaments.js';
import { MONEY_MAX } from '../engine/constants.js';
import { pickEvent, toPublicEvent } from '../engine/events.js';
import { applyAction, applyChoice, createSession, generateTeamOffer, initPlayer, respondTeamOffer } from '../engine/gameEngine.js';
import { buildRiskInsights } from '../engine/insights/riskInsight.js';
import { transitionTargets } from '../engine/roleTransition.js';
import { createTournamentContext } from '../engine/tournamentContext.js';
import { SessionRepo } from '../storage/d1.js';
import { decodeSession, encodeSession } from '../storage/sessionCodec.js';

function setup() {
  const session = createSession(initPlayer({
    name: '远舟', traitIds: ['tactical-mind', 'scapegoat', 'support-soul'], backgroundId: '',
  }), 551);
  session.player.pendingOffer = generateTeamOffer('club-school-team', session);
  session.player = respondTeamOffer(session, true);
  Object.assign(session.player, {
    week: 5, round: 52, year: 2, activeRole: 'Support', preferredRole: 'IGL',
    forceNextEvent: 'chain-role-transition-start',
    tags: ['role-transition-eligible'],
    stats: { ...session.player.stats, intelligence: 4, mentality: 4, agility: 8, money: 22 },
  });
  return session;
}

describe('multi-season career regressions', () => {
  it.each([
    ['cheat-macro-tempt', 'decline-macro'],
    ['betting-old-friend', 'bet-refuse'],
    ['chain-dirty-money-pressure', null],
  ] as const)('warns only for career-ending choices in new and suspended %s events', async (id, safe) => {
    const session = setup();
    const event = toPublicEvent(getEventById(id)!);
    for (const choice of event.choices) {
      expect(Boolean(choice.careerWarning)).toBe(choice.id !== safe);
    }
    session.currentEvent = { ...event, choices: event.choices.map(({ id, label, description }) => ({ id, label, description })) };
    const data = JSON.stringify(session);
    const repo = new SessionRepo({ prepare: () => ({
      bind: () => ({ first: async () => ({ data }) }),
    }) } as unknown as D1Database);
    const loaded = await repo.load(session.id);
    expect(loaded?.currentEvent?.choices).toEqual(event.choices);
  });

  it.each([
    ['action-rest-day', 1],
    ['action-vacation', 3],
  ] as const)('shows tilt independently from stress and recovers it with %s', (action, amount) => {
    const session = setup();
    session.player.volatile = { feel: 2, fatigue: 0, tilt: 3 };
    session.player.stress = 0;
    session.player.stats.mentality = 20;
    expect(buildRiskInsights(session.player)).toContainEqual(expect.objectContaining({ id: 'tilt' }));
    const { player, actionResult } = applyAction(session, action);
    expect(actionResult.success).toBe(true);
    expect(actionResult.tiltChange).toBe(-amount);
    expect(player.volatile.tilt).toBe(3 - amount);
    expect(player.volatile.feel).toBeLessThan(2);
    expect(buildRiskInsights(player).some((risk) => risk.id === 'tilt')).toBe(amount < 3);
  });

  it('does not offer a training commitment with no possible destination', () => {
    const session = setup();
    const player = session.player;
    expect(transitionTargets(player)).toEqual([]);
    expect(pickEvent({ player, recentEventIds: [], rng: () => 0 })?.id).not.toBe('chain-role-transition-start');
    session.currentEvent = toPublicEvent(getEventById('chain-role-transition-start')!);
    const oldSave = applyChoice(session, 'commit-transition', 50);
    expect(oldSave.result.success).toBe(true);
    expect(oldSave.result.passiveEffects.join(' ')).toContain('暂不转型');
    expect(oldSave.session.player.tags).not.toContain('role-transition-cd');
  });

  it('opens the promised tryout once training is due, never for the current role', () => {
    const session = setup();
    session.player.stats.mentality = 15;
    session.player.stats.agility = 11;
    expect(transitionTargets(session.player)).toEqual(['Entry']);
    session.currentEvent = toPublicEvent(getEventById('chain-role-transition-start')!);
    const { session: next, result } = applyChoice(session, 'commit-transition', 50);
    const player = next.player;
    expect(player.roleTransition?.targetRole).toBe('Entry');
    expect(player.roleTransition?.startedRound).toBe(52);
    expect(result.passiveEffects.join(' ')).toContain('突破手');
    player.round = player.roleTransition!.resolveRound;
    player.forceNextEvent = null;
    expect(pickEvent({ player, recentEventIds: [], rng: () => 0.75 })?.id).toBe('chain-role-transition-resolve');
    const tournament = getTournament('y2-c-01')!;
    player.pendingMatch = {
      tournamentId: tournament.id, name: tournament.name, tier: tournament.tier,
      resolveWeek: player.week + 1, resolveYear: player.year, stageIndex: 0,
    };
    player.tournamentContext = createTournamentContext(player, player.pendingMatch, tournament);
    const pick = () => pickEvent({ player, recentEventIds: [], rng: () => 0.75 })?.id;
    expect(pick()).toBe('chain-role-transition-resolve');
    player.week++;
    expect(pick()).toBe('tournament-y2-c-01--0');
  });

  it.each([
    ['renew-stay', 50, 128],
    ['negotiate-raise', 50, 141],
    ['negotiate-raise', -100, 128],
  ] as const)('offers an overdue contract once and applies the terms of %s (%i)', (choice, bonus, salary) => {
    const session = setup();
    const p = session.player;
    p.forceNextEvent = null;
    p.team!.monthlySalary = 128;
    const pick = (player: typeof p) => pickEvent({ player, recentEventIds: [], rng: () => 0.4 });
    const negotiation = pick(p)!;
    expect(negotiation.id).toBe('chain-contract-renewal');
    session.currentEvent = toPublicEvent(negotiation);
    const { session: next } = applyChoice(session, choice, bonus);
    expect(next.player.contractRenewals).toBe(1);
    expect(next.player.team?.monthlySalary).toBe(salary);
    expect(next.player.tagExpiry['contract-cd']).toBe(next.player.round + 48);
    expect(pick(next.player)?.id).not.toBe(negotiation.id);
  });

  it('settles the original stint when declining renewal without starting another contract', () => {
    const session = setup();
    session.player.forceNextEvent = null;
    session.currentEvent = toPublicEvent(getEventById('chain-contract-renewal')!);
    const { session: next } = applyChoice(session, 'leave-team');
    expect(next.player.team).toBeNull();
    expect(next.player.activeRole).toBeNull();
    expect(next.player.roster).toBeNull();
    expect(next.player.salaryTracker).toBeNull();
    expect(next.player.teamCareer?.longestTeamRounds).toBeGreaterThanOrEqual(48);
    expect(next.player.contractRenewals).toBe(0);
  });

  it.each([
    [995, '月薪入账 +128K'],
    [MONEY_MAX - 4, '资金达到上限，本月工资实际到账 4K'],
    [MONEY_MAX, '资金达到上限，本月工资实际到账 0K'],
  ] as const)('credits the salary actually shown at a balance of %iK', (money, message) => {
    const session = setup();
    session.player.stats.money = money;
    session.player.team!.monthlySalary = 128;
    session.player.salaryTracker = { lastPayRound: 49, joinedRound: 1, payCycle: 4 };
    session.currentEvent = toPublicEvent(getEventById('media-abandoned-family')!);
    const { session: next, result } = applyChoice(session, 'stay-silent');
    expect(result.passiveEffects).toContain(message);
    if (money === 995) expect(next.player.stats.money).toBeGreaterThan(1100);
  });

  it('leaves ordinary save JSON readable and handles previously uncompressed saves', async () => {
    const session = setup();
    const data = await encodeSession(session);
    expect(JSON.parse(data).player.name).toBe('远舟');
    expect(await decodeSession(data)).toEqual(JSON.parse(JSON.stringify(session)));
  });

  it('round-trips a large multilingual career through the repository without trimming news or choices', async () => {
    const session = setup();
    session.player.forceNextEvent = null;
    session.currentEvent = toPublicEvent(getEventById('life-wrist-pain')!);
    const { result } = applyChoice(session, 'see-doctor', 50);
    session.history = Array.from({ length: 1152 }, (_, index) => ({
      ...result, playedRound: Math.floor(index / 2) + 1, narrative: '第' + index + '条记录 ⭐ ' + '对局结果'.repeat(110),
    }));
    session.weeklyNews = Array.from({ length: 576 }, (_, index) => ({
      id: String(index), eventId: 'world-' + index, type: 'broadcast', title: '赛季播报', narrative: '完整保留新闻', createdAt: result.createdAt,
    }));
    let raw = '';
    const repo = new SessionRepo({ prepare: () => ({
      bind: (...args: unknown[]) => ({
        run: async () => { raw = String(args[6]); },
        first: async () => ({ data: raw }),
      }),
    }) } as unknown as D1Database);
    expect(new TextEncoder().encode(JSON.stringify(session)).length).toBeGreaterThan(2_000_000);
    await repo.save(session);
    expect(raw.length).toBeLessThan(1_000_000);
    const restored = await repo.load(session.id);
    expect(restored?.history).toEqual(session.history);
    expect(restored?.weeklyNews).toEqual(session.weeklyNews);
    expect(restored?.player.name).toBe('远舟');
  });
});
