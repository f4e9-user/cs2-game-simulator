import { addAmateurSquad } from './amateurFixture.js';
import { PLANS_PER_YEAR } from '../../../../shared/calendar.js';
import { buildSessionPayload } from '../insights/index.js';
import { browseTournaments } from '../tournamentReport.js';
import { tickWorldClubRuntimes } from '../worldClubs.js';
import { describe, expect, it } from 'vitest';
import { getTournament } from '../../data/tournaments.js';
import type { GameSession, TournamentInstanceMatch } from '../../types.js';
import { applyChoice, createSession, endActionPhase, initPlayer } from '../gameEngine.js';
import { cupDay, moveToMatch, travelWindow } from '../matchDays.js';
import { evaluateStagePressure } from '../stageProgression.js';
import {
  completeTournamentInstance,
  createTournamentInstance,
  drawTournamentInstance,
  recordPlayerMatchInInstance,
  summarizeTournamentInstance,
} from '../tournamentInstance.js';
import { assignPendingMatchOpponent } from '../worldClubs.js';

function registration(id: string, playerEntry = true) {
  const t = getTournament(id)!;
  const player = initPlayer({
    name: '赛程测试',
    traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
    backgroundId: '',
  });
  player.stats = { money: 300, agility: 15, intelligence: 14, mentality: 15, constitution: 16, experience: 13 };
  player.stage = 'pro';
  player.round = 20;
  player.week = 20;
  const session = createSession(player, 204);
  if (playerEntry) addAmateurSquad(session);
  const draw = drawTournamentInstance(createTournamentInstance(session, t, { playerEntry }));
  session.activeTournamentInstance = draw;
  if (!playerEntry) return session;
  const assigned = assignPendingMatchOpponent(session, {
    tournamentId: t.id,
    name: t.name,
    tier: t.tier,
    progressionTier: t.progressionTier,
    tournamentInstanceId: draw.id,
    stageIndex: 0,
    stageLosses: 0,
    resolveYear: player.year,
    resolveWeek: player.week,
    resolveDay: draw.format === 'gsl' ? 2 : cupDay(t.bracket.length, 0),
    currentDay: 1,
  });
  assigned.session.player.pendingMatch = assigned.pendingMatch;
  return assigned.session;
}

function loser(m: TournamentInstanceMatch) {
  return m.teamAClubId === m.winnerClubId ? m.teamBClubId : m.teamAClubId;
}

describe('GSL draws', () => {
  it.each([
    ['y1-s-main-01', 4],
    ['y1-major-01', 8],
  ] as const)('uses one shared draw for all %s groups, with two qualifiers in opposite halves', (id, n) => {
    const draw = registration(id, false).activeTournamentInstance!;
    expect(draw.format).toBe('gsl');
    expect(draw.stages[0]!.matches).toHaveLength(2 * n);
    expect(draw.stages.slice(1).every((s) => s.matches.length === 0)).toBe(true);
    const done = completeTournamentInstance(draw, false);
    const matches = done.stages.flatMap((s) => s.matches);
    expect(matches).toHaveLength(n * 5 + n * 2 - 1);
    expect(new Set(matches.map((m) => m.id)).size).toBe(matches.length);
    const playoffs = done.stages.find((s) => s.type !== 'group')!.matches;
    expect(playoffs).toHaveLength(n);
    const groups = new Set(done.teams.map((t) => t.groupId));
    expect(groups.size).toBe(n);
    for (const g of groups) {
      expect(g).toBeTruthy();
      const members = done.teams.filter((t) => t.groupId === g);
      expect(members.map((t) => Math.floor((t.seed - 1) / n))).toEqual([0, 1, 2, 3]);
      const games = matches.filter((m) => m.groupId === g);
      expect(games.map((m) => m.groupRound)).toEqual(['opening', 'opening', 'winners', 'losers', 'decider']);
      const [a, b, upper, lower, decider] = games;
      expect([upper!.teamAClubId, upper!.teamBClubId]).toEqual([a!.winnerClubId, b!.winnerClubId]);
      expect([lower!.teamAClubId, lower!.teamBClubId]).toEqual([loser(a!), loser(b!)]);
      expect([decider!.teamAClubId, decider!.teamBClubId]).toEqual([loser(upper!), lower!.winnerClubId]);
      expect(members.find((t) => t.clubId === loser(lower!))?.finalPlacement).toBe(3 * n + 1);
      expect(members.find((t) => t.clubId === loser(decider!))?.finalPlacement).toBe(2 * n + 1);
      const first = playoffs.findIndex((m) => m.teamAClubId === upper!.winnerClubId);
      const second = playoffs.findIndex((m) => m.teamBClubId === decider!.winnerClubId);
      expect(first).toBeGreaterThanOrEqual(0);
      expect(second).toBeGreaterThanOrEqual(0);
      expect(first < n / 2).not.toBe(second < n / 2);
    }
    expect(completeTournamentInstance(JSON.parse(JSON.stringify(draw)), false).stages).toEqual(done.stages);
  });

  it('concedes the lower-bracket berth after a withdrawal, without adding a second played match', () => {
    const draw = registration('y1-s-main-01').activeTournamentInstance!;
    const withdrawn = recordPlayerMatchInInstance(draw, 0, false, undefined, '退赛', undefined, true);
    const completed = completeTournamentInstance(withdrawn, false);
    const summary = summarizeTournamentInstance(completed);
    expect(summary.playerMatches).toMatchObject([{ score: '退赛' }]);
    expect(summary.playerMatches?.[0]?.maps).toBeUndefined();
    expect(summary.playerFinalPlacement).toBe(13);
    expect(
      completed.stages
        .slice(1)
        .flatMap((s) => s.matches)
        .some((m) => [m.teamAClubId, m.teamBClubId].includes(draw.playerTeamClubId!)),
    ).toBe(false);
  });
});

// Drive the same action, event, map, break and confirmation sequence as the
// client. Only the outcome is forced, so both branches are reproducible.
function play(session: GameSession, win: boolean) {
  const pending = session.player.pendingMatch!;
  const round = session.player.round;
  session.player.forceMatchResult = win ? 'win' : 'loss';
  if (!session.currentEvent) session = endActionPhase(session).session;
  for (let step = 0; step < 18; step++) {
    const travel = travelWindow(session);
    if (travel) session = moveToMatch(session, travel.key, 'match');
    const choices = session.currentEvent!.choices;
    const selected =
      choices.find((c) => c.id === 'series-confirm') ??
      choices.find((c) => c.id === 'match-play') ??
      choices.find((c) => c.id === 'break-recover') ??
      choices[0]!;
    const resolved = applyChoice(session, selected.id);
    session = resolved.session;
    if (resolved.result.eventId === `tournament-${pending.tournamentId}--${pending.stageIndex}`) {
      expect(resolved.result.success).toBe(win);
      expect(resolved.result.matchDay).toBe(pending.resolveDay);
      return session;
    }
    expect(session.player.round, resolved.result.eventId).toBe(round);
  }
  throw new Error('The scheduled series did not finish');
}

describe('daily GSL player schedule', () => {
  it('ends the week once on an opening-day injury withdrawal', () => {
    const save = registration('y1-s-main-01');
    save.player.restRounds = 2;
    let scheduled = endActionPhase(save).session;
    const travel = travelWindow(scheduled);
    if (travel) scheduled = moveToMatch(scheduled, travel.key, 'match');
    const { session, result } = applyChoice(scheduled, 'forfeit-injury');
    expect(result.matchDay).toBe(2);
    expect(session.player.pendingMatch).toBeNull();
    expect(session.player.week).toBe(21);
    expect(session.player.economy?.accounts).toHaveLength(1);
    expect(session.player.tournamentParticipations).toBe(0);
    expect(session.tournamentHistory?.[0]?.playerMatches).toMatchObject([{ score: '退赛' }]);
  });

  it.each([
    ['y1-s-main-01', 'WWWWW', [2, 3, 3, 5, 7], 1],
    ['y1-s-main-01', 'LL', [2, 3], 13],
    ['y1-s-main-01', 'WLWL', [2, 3, 5, 3], 5],
    ['y1-major-01', 'LWWWWWW', [2, 3, 5, 1, 3, 5, 7], 1],
    ['y1-major-01', 'WLL', [2, 3, 5], 17],
  ] as const)('settles %s %s once per week and records every actual opponent', (id, route, days, rank) => {
    let s = registration(id);
    const opponents: string[] = [];
    const groupGames = route.startsWith('WW') || route === 'LL' ? 2 : 3;
    for (let i = 0; i < route.length; i++) {
      const pending = s.player.pendingMatch!;
      const current = s.activeTournamentInstance!.stages[pending.stageIndex]!.matches.find(
        (m) => m.playerMatch && !m.completed,
      )!;
      expect(pending.resolveDay).toBe(days[i]);
      expect(pending.opponent?.clubId).toBe(current.teamBClubId);
      expect(pending.groupRound).toBe(current.groupRound ?? 'knockout');
      opponents.push(current.teamBClubId);
      s = play(JSON.parse(JSON.stringify(s)) as GameSession, route[i] === 'W');
      const weeksSettled =
        Number(i + 1 >= groupGames) + Number(i + 1 === route.length && route.length > groupGames);
      expect(s.player.round).toBe(20 + weeksSettled);
      expect(s.player.week).toBe(20 + weeksSettled);
      expect(s.player.economy?.accounts ?? []).toHaveLength(weeksSettled);
      if (i + 1 < groupGames) expect(s.player.economy?.pending?.prize ?? 0).toBe(0);
      expect(s.player.tournamentParticipations).toBe(1);
      if (i + 1 < route.length) {
        expect(s.phase).toBe(i + 1 === groupGames ? 'action' : 'event');
        expect(Boolean(s.currentEvent)).toBe(i + 1 !== groupGames);
      }
    }
    expect(s.player.pendingMatch).toBeNull();
    expect(s.activeTournamentInstance).toBeNull();
    const summary = s.tournamentHistory![0]!;
    expect(summary.playerFinalPlacement).toBe(rank);
    expect(summary.playerMatches?.map((m) => m.teamBClubId)).toEqual(opponents);
    expect(summary.playerMatches?.every((m) => m.maps?.length && m.completed)).toBe(true);
    const noDeepRun = evaluateStagePressure(s, s.player).pressure.reasons.includes(
      '本赛季没有 S 级或 Major 深度成绩',
    );
    expect(noDeepRun).toBe(route.length === groupGames);
  });
});

describe('match-day clock and publishing', () => {
  it('stops on a real date, blocks double submits and treats every rest day equally across a reload', () => {
    const save = play(play(registration('y1-s-main-01'), true), true);
    const first = endActionPhase(save).session;
    first.player.volatile.fatigue = 30;
    const travel = travelWindow(first)!;
    expect(travel).toMatchObject({ from: 1, to: 3 });
    const fast = moveToMatch(first, travel.key, 'match');
    const middle = moveToMatch(first, travel.key, 'day');
    expect(middle.player.volatile.fatigue).toBe(27);
    expect(() => moveToMatch(middle, travel.key, 'day')).toThrow();
    const last = moveToMatch(JSON.parse(JSON.stringify(middle)), travelWindow(middle)!.key, 'day');
    expect(last.player.volatile.fatigue).toBe(24);
    expect(last.player).toEqual(JSON.parse(JSON.stringify(fast.player)));
    expect(last.history.length).toBe(first.history.length);
    expect(travelWindow(fast)).toBeUndefined();
    expect(() => moveToMatch(fast, travel.key, 'match')).toThrow();
  });

  it('publishes the rest of the event after elimination, not before the final week', () => {
    const early = play(play(registration('y1-major-01'), false), false);
    const draw = early.worldClubs!.pendingPlayoffs!.draw;
    expect(draw.stages[2]!.matches).toHaveLength(8);
    expect(draw.stages[2]!.matches.every((m) => !m.completed && !m.score)).toBe(true);
    expect(early.tournamentHistory?.[0]?.awards).toBeUndefined();
    expect(buildSessionPayload(early).worldClubs).not.toHaveProperty('pendingPlayoffs');
    expect(browseTournaments(early).entries.find((e) => e.id === draw.tournamentId)?.status).toBe('in-progress');
    const next = tickWorldClubRuntimes({ ...early, player: { ...early.player, round: 22, week: 22 } }, 22);
    expect(next.worldClubs?.pendingPlayoffs).toBeUndefined();
    const finals = next.tournamentHistory![0]!;
    expect(finals.championClubId).toBeTruthy();
    expect(finals.playerFinalPlacement).toBe(25);
    expect(next.worldClubs?.reports?.index.filter((e) => e.id === draw.tournamentId)).toHaveLength(1);
    expect(tickWorldClubRuntimes(next, 22).worldClubs?.majorHistory).toEqual(next.worldClubs?.majorHistory);
  });

  it('simulates a delegated series when playing injured instead of assigning a score', () => {
    const save = registration('y1-s-main-01');
    save.player.restRounds = 2;
    const { session, result } = applyChoice(endActionPhase(save).session, 'reduce-role');
    expect(result.seriesMaps?.length).toBeGreaterThanOrEqual(2);
    expect(result.seriesMaps?.length).toBe(result.seriesScore!.player + result.seriesScore!.opponent);
    const game = session.activeTournamentInstance!.stages[0]!.matches.find((m) => m.completed && m.playerMatch)!;
    expect(game.maps?.map((m) => m.mapName)).toEqual(game.veto!.maps.slice(0, game.maps!.length));
    expect(game.roundCalls?.every((c) => !c.manual)).toBe(true);
    expect(session.worldClubs?.media?.posts.filter((p) => p.kind === 'decision') ?? []).toHaveLength(0);
  });

  it('advances from the last plan into the following season once', () => {
    const save = registration('y1-major-01');
    Object.assign(save.player, { week: PLANS_PER_YEAR, round: PLANS_PER_YEAR - 1 });
    save.player.pendingMatch!.resolveWeek = PLANS_PER_YEAR;
    const next = play(play(save, true), true);
    expect(next.player).toMatchObject({ year: 2, week: 1, round: PLANS_PER_YEAR });
    expect(next.player.pendingMatch).toMatchObject({
      resolveYear: 2,
      resolveWeek: 1,
      resolveDay: 1,
      groupRound: 'knockout',
    });
    expect(next.worldClubs!.season).toBe(2);
    expect(play(next, true).player.pendingMatch).toMatchObject({ resolveYear: 2, resolveWeek: 1, resolveDay: 3 });
  });
});

describe('short events and previous saves', () => {
  it.each([
    ['y1-c-01', 'W', [7], 1],
    ['y1-b-02', 'WW', [6, 7], 1],
    ['y1-a-01', 'WLWWW', [2, 4, 6, 5, 7], 2],
  ] as const)('plays %s on its scheduled days', (id, route, days, weeks) => {
    let s = registration(id);
    for (const [i, win] of Array.from(route).entries()) {
      expect(s.player.pendingMatch?.resolveDay).toBe(days[i]);
      s = play(s, win === 'W');
    }
    expect(s.player.week).toBe(20 + weeks);
    expect(s.player.economy?.accounts).toHaveLength(weeks);
    expect(s.player.pendingMatch).toBeNull();
    expect(s.tournamentHistory?.[0]?.playerFinalPlacement).toBe(1);
  });
  it('retains the original inter-week booking in a legacy draw with no weekdays', () => {
    const s = registration('y1-b-02');
    delete s.player.pendingMatch!.resolveDay;
    delete s.player.pendingMatch!.currentDay;
    const next = play(s, true);
    expect(next.player.week).toBe(21);
    expect(next.player.pendingMatch).toMatchObject({ stageIndex: 1, resolveWeek: 22 });
    expect(next.player.pendingMatch?.resolveDay).toBeUndefined();
  });
});
