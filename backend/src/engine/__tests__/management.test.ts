import { PLANS_PER_YEAR } from '../../../../shared/calendar.js';
import { describe, expect, it } from 'vitest';
import { economyOf } from '../../../../shared/economy.js';
import { managementView, memberReports } from '../../../../shared/management.js';
import { getTournament } from '../../data/tournaments.js';
import { getEventById } from '../../data/events/index.js';
import { applyChoice, endActionPhase } from '../choice.js';
import { toPublicEvent } from '../events.js';
import type { GameSession, Player, RoundResult } from '../../types.js';
import { generateTeamOffer, joinTeamFromOffer, renewalQuote, startContract } from '../club.js';
import { settleEconomy } from '../economy.js';
import { applyManagement, releaseFromClub, settleManagement } from '../management.js';
import { initPlayer } from '../player.js';
import { createSession } from '../session.js';
import { evaluateGoalProgress } from '../seasonGoal.js';

function signed(id = 'club-gilded-kite') {
  const player = initPlayer({ name: '舟', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '' });
  const s = createSession({ ...player, stage: 'pro', fame: 80, age: 28 }, 827);
  const offer = { ...generateTeamOffer(id, s), monthlySalary: 110, teamStatus: 'starter' as const };
  s.player = joinTeamFromOffer(s, s.player, offer, { contractDispute: false });
  s.player.economy = economyOf(s.player);
  return s;
}

function at(p: Player, round: number) {
  return { ...p, round, week: round % PLANS_PER_YEAR + 1, year: Math.floor(round / PLANS_PER_YEAR) + 1, actionPoints: 100 };
}

function close(s: GameSession, overrides: Partial<RoundResult> = {}) {
  const p = at(s.player, s.player.round + 1);
  const result: RoundResult = {
    round: p.round, playedRound: p.round, eventType: 'routine', eventId: 'routine-standard',
    eventTitle: '训练', choiceId: 'practice', choiceLabel: '训练', success: true, roll: 10, dc: 0,
    narrative: '', statChanges: {}, newStats: p.stats, stageBefore: p.stage, stageAfter: p.stage,
    tagsAdded: [], tagsRemoved: [], passiveEffects: [], qualificationChanges: [], stressChange: 0,
    fameChange: 0, feelChange: 0, tiltChange: 0, fatigueChange: 0, buffsAdded: [], createdAt: '', ...overrides,
  };
  const world = { ...s, player: p, history: [...s.history, result] };
  settleManagement(s, world, result);
  world.player = settleEconomy(s.player, world.player, result, 0, false, true);
  return world;
}

const match: Partial<RoundResult> = {
  eventType: 'match', eventId: 'tournament-y1-c-01--0', choiceId: 'match-play',
  matchStats: { rating: 1.15, kills: 14, deaths: 12, assists: 7, headshotRate: 0.43, teamScore: 13, enemyScore: 9 },
};

function assessment(s: GameSession, weak = 'player', round = 48) {
  const p = s.player = at(s.player, round - 1);
  prepareEvaluations(s, weak);
  s.worldClubs!.seasonSummaries = [{
    round, season: p.year, darkHorseClubIds: [], promotedClubIds: [], fallenClubIds: [], majorNewFaceClubIds: [],
    playerGoal: { clubId: p.team!.clubId, label: '获得 Major 席位', status: 'failed', progress: 0 },
  }];
  return close(s);
}

describe('professional negotiations', () => {
  it('prices recent official form without altering pay or carrying old contract multipliers', () => {
    const s = signed();
    const p = s.player = at(s.player, 120);
    const set = (rating: number) => {
      p.economy!.recent = Array.from({ length: 10 }, (_, i) => ({
        round: 101 + i, rating, won: true, strong: true, title: false,
      }));
      return renewalQuote(s);
    };
    const high = set(1.37);
    const low = set(0.68);
    expect(low).toBeLessThan(high * 0.8);
    expect(managementView(p).forecast).toBe(low);
    expect(p.team!.monthlySalary).toBe(110);
    expect(p.management!.contract?.monthlySalary).toBe(110);
    p.economy!.recent.push({ round: 24, rating: 2, won: true, title: true, strong: true });
    expect(renewalQuote(s)).toBe(low);
    expect(managementView(p).sample).toBe(10);
  });

  it('recovers only official scorecards on old saves, preserving group rematches and never paying backdated fees', () => {
    const s = signed();
    s.player = at(s.player, 120);
    s.player.management = undefined;
    const base = close(s, match).history.at(-1)!;
    const old = (round: number, extra: Partial<RoundResult> = {}): RoundResult => ({
      ...base, eventId: 'tournament-y2-a-01--0', round, playedRound: round, ...extra,
    });
    s.history = [
      old(24), old(25), old(25), old(26),
      old(31, { seriesStepKind: 'map' }), old(32, { choiceId: 'forfeit-injury' }),
      old(33, { eventId: 'tournament-context-ignored' }),
      old(105, { eventId: 'tourney-injury-y3-major-01-0', choiceId: 'play-injured' }),
      old(108, { seriesStepKind: 'final' }),
    ];
    const quote = renewalQuote(s);
    expect(generateTeamOffer(s.player.team!.clubId, s).monthlySalary).toBe(quote);
    expect(s.player.economy?.recent).toHaveLength(0);
    const renewed = startContract(s.player, s);
    expect(renewed.economy!.recent.map((row) => row.round)).toEqual([25, 26, 105, 108]);
    expect(renewed.economy!.recent.every((row) => row.strong)).toBe(true);
    expect(renewed.stats.money).toBe(s.player.stats.money);
    expect(renewed.management!.bonusPaid).toBe(0);
    expect(renewed.management!.matches).toHaveLength(0);
    expect(startContract(renewed, s).economy!.recent).toHaveLength(4);
    expect(managementView(renewed).forecast).toBe(quote);
  });

  it('freezes a single package, preserves temporary relief, and protects academy terms', () => {
    const s = signed();
    const view = managementView(s.player);
    expect(view.contract).toMatchObject({ kind: 'guarantee', monthlySalary: 110, appearance: 10, expiresRound: 48 });
    expect(view.offers.map((o) => o.kind)).toEqual(['guarantee', 'contender', 'veteran']);
    s.player.salaryTracker!.originalMonthlySalary = 110;
    s.player.salaryTracker!.salaryRestoreRound = 12;
    s.player = applyManagement(s, { type: 'contract', kind: 'contender', round: 0 });
    expect(s.player.management?.contract).toMatchObject({ monthlySalary: 80, appearance: 20 });
    expect(s.player.team!.monthlySalary).toBe(64);
    expect(s.player.salaryTracker!.originalMonthlySalary).toBe(80);
    expect(() => applyManagement(s, { type: 'contract', kind: 'guarantee', round: 0 })).toThrow();
    const academy = signed('club-local-wolves');
    expect(managementView(academy.player).offers).toHaveLength(0);
    expect(assessment(academy).player.management?.rotation).toBeUndefined();
  });

  it('uses one appearance per series, first five in 12 weeks, plus a separate Major win', () => {
    let s = signed();
    s.player = applyManagement(s, { type: 'contract', kind: 'contender', round: 0 });
    const opening = s.player.stats.money;
    s = close(s, { ...match, seriesStepKind: 'map' });
    s = close(s, { ...match, choiceId: 'forfeit-injury' });
    expect(s.player.stats.money).toBe(opening);
    for (let i = 0; i < 6; i++) s = close(s, { ...match, seriesStepKind: 'final' });
    expect(s.player.stats.money).toBe(opening + 100);
    expect(s.player.management!.matches).toHaveLength(6);
    expect(s.player.economy!.accounts.at(-1)!.bonus).toBe(0);
    const major = getTournament('y1-major-01')!;
    s = close(s, { ...match, eventId: `tournament-${major.id}--${major.bracket.length - 1}` });
    expect(s.player.economy!.accounts.at(-1)!.bonus).toBe(250);
    expect(s.player.management!.bonusCount).toBe(5);
    while (s.player.round < 12) s = close(s);
    expect(s.player.management!.bonusCount).toBe(0);
    s = close(s, match);
    expect(s.player.stats.money).toBe(opening + 370);
    expect(s.player.economy!.accounts.at(-1)!).toMatchObject({ bonus: 20, other: 0 });
    expect(memberReports(s.player)).toHaveLength(5);
    expect(memberReports(s.player).every((report) => report.played === 8)).toBe(true);
  });

  it('locks the default after the first free action and gates special terms by track record', () => {
    const s = signed();
    s.player.economy!.heat = 75;
    s.player.economy!.recent = Array.from({ length: 6 }, () => ({
      round: 0, rating: 1.4, won: true, strong: true, title: false,
    }));
    s.player = startContract(s.player, s);
    expect(managementView(s.player).offers.map((o) => o.kind)).toContain('core');
    const next = close(s);
    expect(managementView(next.player).offers.map((o) => o.kind)).toContain('commercial');
    expect(managementView(close(next).player).offers).toHaveLength(0);
    next.player = applyManagement(next, { type: 'contract', kind: 'commercial', round: 1 });
    next.player.economy!.lastBusiness = 1;
    const paid = close(next);
    expect(paid.player.economy!.accounts.at(-1)!.bonus).toBe(30);
    expect(close(paid).player.economy!.accounts.at(-1)!.bonus).toBe(0);
  });
});

describe('five-player reviews', () => {
  it('gives the reserve a real place, preserves the original world, and clears obsolete rumors', () => {
    const s = signed();
    const id = s.player.team!.clubId;
    const outgoing = s.player.roster![0]!;
    s.player.pendingDeparture!.slotId = outgoing.id;
    const old = s.worldClubs!.runtimeByClubId[id]!.fullRoster;
    const reserve = old[4]!;
    const next = assessment(s, outgoing.id);
    const club = next.worldClubs!.runtimeByClubId[id]!;
    expect(next.player.roster![0]!.id).toBe(reserve.id);
    expect(club.fullRoster.find((wp) => wp.id === outgoing.id)!.status).toBe('bench');
    expect(old.find((wp) => wp.id === outgoing.id)!.status).toBe('starter');
    expect(next.player.pendingDeparture?.slotId).not.toBe(outgoing.id);
    expect(next.player.team!.teamStatus).toBe('starter');
    expect(next.transferHistory?.[0]?.type).toBe('benching');
    expect(memberReports(next.player).find((r) => r.id === reserve.id)!.played).toBe(0);
    expect(next.player.roster!.map((tm) => tm.id)).toEqual(club.fullRoster.filter((wp) => wp.status === 'starter').map((wp) => wp.id));
  });

  it('holds a review while booked, returns after four weeks, and allows two scrims for early return', () => {
    const s = signed();
    s.player.pendingMatch = { tournamentId: 'y2-a-01', tier: 'a', name: 'A', stageIndex: 0, resolveWeek: 3, resolveYear: 2 };
    const booked = assessment(s);
    expect(booked.player.management?.rotation).toBeUndefined();
    expect(booked.player.management?.reviewPending).toContain('Major');
    expect(() => releaseFromClub(booked, '解约')).toThrow();
    booked.player.pendingMatch = null;
    const benched = close(booked);
    expect(benched.player.team?.teamStatus).toBe('rotation');
    expect(benched.player.team?.monthlySalary).toBe(110);
    let rested = benched;
    for (let i = 0; i < 4; i++) rested = close(rested);
    expect(rested.player.team?.teamStatus).toBe('starter');
    expect(rested.player.management?.restedWeeks).toBe(4);
    expect(rested.player.management?.rotation).toBeUndefined();
    benched.player = applyManagement(benched, { type: 'scrim', round: 49 });
    expect(() => applyManagement(benched, { type: 'watch', round: 49 })).toThrow();
    const ready = close(benched);
    ready.player = applyManagement(ready, { type: 'scrim', round: 50 });
    expect(ready.player.team?.teamStatus).toBe('starter');
    expect(ready.player.management?.rotation).toBeUndefined();
    expect(ready.player.management?.matches).toHaveLength(3);
    expect(ready.player.management?.bonusCount).toBe(0);
  });

  it('allows voluntary recovery or a trial and enforces action, roster, week and phase checks', () => {
    const s = signed();
    const teammateId = s.player.roster![0]!.id;
    const p = applyManagement(s, { type: 'talk', teammateId, round: 0 });
    expect(p.roster![0]!.chemistry).toBeGreaterThan(s.player.roster![0]!.chemistry!);
    expect(p.actionPoints).toBe(85);
    expect(() => applyManagement(s, { type: 'talk', teammateId: 'gone', round: 0 })).toThrow();
    expect(() => applyManagement(s, { type: 'watch', round: 0 })).toThrow();
    expect(() => applyManagement(s, { type: 'duo', teammateId, round: 4 })).toThrow();
    expect(() => applyManagement({ ...s, phase: 'event' }, { type: 'duo', teammateId, round: 0 })).toThrow();
    const benched = assessment(s);
    for (const type of ['watch', 'train', 'vacation', 'tryout'] as const) {
      const next = applyManagement(benched, { type, round: 48 });
      expect(next.actionPoints).toBeLessThan(100);
      expect(next.management!.rotation!.untilRound).toBe(52);
      expect(next.management!.log[0]).not.toBe(benched.player.management!.log[0]);
    }
  });

  it('only releases a repeatedly underperforming player after a fresh sample and keeps personal tickets', () => {
    const s = assessment(signed());
    let returned = s;
    for (let i = 0; i < 4; i++) returned = close(returned);
    returned.player.teamQualificationSlots = { 'a-main': 1 };
    returned.player.qualificationSlots = { 'b-seed': 1 };
    returned.player.salaryTracker!.lastPayRound = 94;
    const free = assessment(returned, 'player', 96);
    expect(free.player.team).toBeNull();
    expect(free.player.pendingDeparture).toBeUndefined();
    expect(free.player.qualificationSlots).toEqual({ 'b-seed': 1 });
    expect(free.player.teamQualificationSlots).toEqual({});
    expect(free.player.management?.contract).toBeUndefined();
    expect(free.player.management?.restedWeeks).toBe(4);
    expect(free.player.teamCareer?.longestTeamRounds).toBe(96);
    expect(free.player.economy!.accounts.at(-1)!.pay).toBe(55);
  });
});

function decide(s: GameSession, id = 'routine-standard', choice = 'rest-day', roll = 100) {
  return applyChoice({
    ...s, phase: 'event', currentEvent: toPublicEvent(getEventById(id)!),
  }, choice, roll);
}

function prepareEvaluations(s: GameSession, weak: string) {
  const p = s.player;
  const ratings = Object.fromEntries(['player', ...p.roster!.map((tm) => tm.id)].map((id) => [id, id === weak ? 0.62 : 1.21]));
  p.management!.matches = [3, 2, 1].map((ago) => ({ round: p.round - ago, won: false, ratings }));
}

describe('integrated management settlement', () => {
  it('settles the year with the actual board goal, then renews during rotation without unlocking the roster', () => {
    const s = signed();
    s.player = at(s.player, PLANS_PER_YEAR - 1);
    s.player.salaryTracker!.lastPayRound = PLANS_PER_YEAR - 4;
    s.player.pendingDeparture = undefined;
    prepareEvaluations(s, 'player');
    const rollover = decide(s);
    const next = rollover.session;
    expect(next.player.year).toBe(2);
    expect(next.worldClubs?.seasonSummaries?.[0]?.playerGoal?.status).toBe('failed');
    expect(next.player.management?.rotation).toEqual({ untilRound: PLANS_PER_YEAR + 4, scrims: 0 });
    expect(next.player.economy?.accounts.at(-1)?.pay).toBe(110);
    expect(rollover.result.passiveEffects.some((text) => text.includes('下放 4 周'))).toBe(true);
    const quote = renewalQuote(next);
    const renewed = decide(next, 'chain-contract-renewal', 'renew-stay').session;
    expect(renewed.player.team?.teamStatus).toBe('rotation');
    expect(renewed.player.management?.rotation?.untilRound).toBe(PLANS_PER_YEAR + 4);
    expect(renewed.player.management?.contract).toMatchObject({ signedRound: PLANS_PER_YEAR + 1, expiresRound: PLANS_PER_YEAR + 49, monthlySalary: quote });
    expect(renewed.player.management?.missedGoals).toBe(1);
    expect(renewed.player.management?.matches).toHaveLength(3);
    let active = decide(renewed).session;
    active = decide(active).session;
    expect(active.player.team?.teamStatus).toBe('rotation');
    const restored = decide(active);
    expect(restored.session.player.team?.teamStatus).toBe('starter');
    expect(restored.session.player.team?.monthlySalary).toBe(quote);
    expect(restored.session.player.management?.restedWeeks).toBe(4);
    expect(restored.result.passiveEffects.filter((text) => text.includes('首发'))).toHaveLength(1);
  });

  it('routes a failed rebuild through all five players, without an automatic pay cut or player demotion', () => {
    const s = signed();
    s.player = at(s.player, 28);
    s.player.pendingDeparture = undefined;
    const weakest = s.player.roster![1]!.id;
    prepareEvaluations(s, weakest);
    const result = decide(s, 'chain-rebuild-decision', 'prove-core', -100);
    expect(result.session.player.team).toMatchObject({ teamStatus: 'starter', monthlySalary: 110 });
    expect(result.session.player.roster?.some((tm) => tm.id === weakest)).toBe(false);
    expect(result.session.transferHistory?.[0]).toMatchObject({ playerId: weakest, type: 'benching' });
  });

  it('keeps a departing teammate’s replacement in the same slot in the player and world rosters', () => {
    const s = signed();
    s.player = at(s.player, 27);
    const id = s.player.roster![1]!.id;
    s.player.pendingDeparture = {
      ...s.player.pendingDeparture!, slotId: id, rumorShown: true, revealed: true,
      pressure: 150, baseWindowStartRound: 10, departureRound: 27, lastPressureRound: 27, destClubId: 'club-apex-gaming',
    };
    const result = decide(s);
    const p = result.session.player;
    const club = result.session.worldClubs!.runtimeByClubId[p.team!.clubId]!;
    expect(club.fullRoster.some((wp) => wp.id === id)).toBe(false);
    expect(p.roster!.map((tm) => tm.id)).toEqual(club.fullRoster.slice(0, 4).map((wp) => wp.id));
    expect(club.playerIds).toEqual(club.fullRoster.map((wp) => wp.id));
    expect(result.session.worldClubs!.runtimeByClubId['club-apex-gaming']!.fullRoster.some((wp) => wp.id === id)).toBe(true);
  });

  it('awards a real BO3 once, on confirmation, with one official score for every member', () => {
    const s = signed();
    s.player = at(s.player, 20);
    s.player.pendingDeparture = undefined;
    s.player.pendingMatch = { tournamentId: 'y1-b-01', tier: 'b', name: 'Academy League',
      stageIndex: 1, resolveYear: 1, resolveWeek: 21 };
    s.player.forceMatchResult = 'win';
    let cursor = endActionPhase(s).session;
    for (const id of ['match-play', 'break-recover', 'match-play']) {
      cursor = applyChoice(cursor, id).session;
      expect(cursor.player.management!.matches).toHaveLength(0);
      expect(cursor.player.management!.bonusCount).toBe(0);
    }
    const final = applyChoice(cursor, 'series-confirm');
    expect(final.session.player.economy!.accounts.at(-1)!.bonus).toBe(10);
    expect(final.session.player.management!.matches).toHaveLength(1);
    expect(memberReports(final.session.player).every((row) => row.played === 1)).toBe(true);
    expect(final.session.player.management!.matches[0]!.ratings.player).toBe(final.result.matchStats!.rating);
  });
});

describe('Major title objectives', () => {
  it('raises a qualifying elite club’s target next season and distinguishes semifinalists from champions', () => {
    const s = signed('club-zenith-legacy');
    s.player = at(s.player, PLANS_PER_YEAR - 1);
    s.player.pendingDeparture = undefined;
    const id = s.player.team!.clubId;
    s.tournamentHistory = [{
      id: 'sf', tournamentId: 'y1-major-01', season: 1, playerTeamClubId: id, playerFinalPlacement: 3,
    }];
    const next = decide(s).session;
    const runtime = next.worldClubs!.runtimeByClubId[id]!;
    const goal = next.player.team!.seasonGoal!;
    expect(goal).toMatchObject({ type: 'major-title', label: '夺得 Major 冠军', targetTier: 'major', season: 2 });
    expect(evaluateGoalProgress(next, runtime, goal).progress).toBe(0);
    next.tournamentHistory!.unshift({
      id: 'second', season: 2, tournamentId: 'y2-major-01', playerTeamClubId: id, playerFinalPlacement: 2,
    });
    expect(evaluateGoalProgress(next, runtime, goal)).toMatchObject({ progress: 0.5, partial: true, met: false });
    next.player.tierChampionships.major = 1;
    expect(evaluateGoalProgress(next, runtime, goal)).toMatchObject({ progress: 1, met: true });
    next.player.tierChampionships.major = 2;
    expect(evaluateGoalProgress(next, runtime, goal).progress).toBe(2);
  });
  it('does not copy a different club’s semifinal finish into the next objective', () => {
    const s = signed('club-zenith-legacy');
    s.player = at(s.player, PLANS_PER_YEAR - 1);
    s.tournamentHistory = [{
      id: 'sf', tournamentId: 'y1-major-01', season: 1, playerTeamClubId: 'club-sovereign', playerFinalPlacement: 3,
    }];
    const next = decide(s).session;
    expect(next.player.team?.seasonGoal?.type).toBe('major-playoffs');
  });
});
