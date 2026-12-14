import { addAmateurSquad } from './amateurFixture.js';
import { describe, expect, it } from 'vitest';
import { getTournament, synthesizeMatchEvent } from '../../data/tournaments.js';
import type { GameSession } from '../../types.js';
import { getRoundPreview, resolvePendingChoice } from '../choiceResolution.js';
import { applyChoice, createSession, initPlayer } from '../gameEngine.js';
import { buildSessionPayload } from '../insights/index.js';
import { prepareKeyRound } from '../keyRounds.js';
import { moveToMatch, travelWindow } from '../matchDays.js';
import { playerMatchPlan } from '../matchReport.js';
import { prepareRoundEventPresentation } from '../roundPresentation.js';
import { createTournamentInstance } from '../tournamentInstance.js';
import { createTournamentSeriesSequence, type TournamentSeriesContext } from '../tournamentSeries.js';
import { assignPendingMatchOpponent } from '../worldClubs.js';
import { buildWorldOverview } from '../worldNews.js';

function eventSession(stageIndex = 0, tournamentId = 'y1-b-01'): GameSession {
  const t = getTournament(tournamentId)!;
  const session = createSession({
    ...initPlayer({ name: 'CallTester', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '' }),
    round: 20, year: 1, week: 20, actionPoints: 0, stage: 'youth',
    pendingMatch: {
      tournamentId, stageIndex, name: t.name, tier: t.tier, resolveYear: 1, resolveWeek: 20,
    },
  }, 1);
  session.id = 'fixed-round-test';
  addAmateurSquad(session);
  if (!stageIndex) {
    const draw = createTournamentInstance(session, t, { playerEntry: true });
    session.activeTournamentInstance = draw;
    const assigned = assignPendingMatchOpponent(session, {
      ...session.player.pendingMatch!, tournamentInstanceId: draw.id,
    });
    session.player.pendingMatch = assigned.pendingMatch;
    session.worldClubs = assigned.session.worldClubs;
  }
  const { currentEvent, activeEventSequence } = prepareRoundEventPresentation(session, synthesizeMatchEvent(t, stageIndex));
  return { ...session, currentEvent, activeEventSequence, phase: 'event' };
}

describe('key round decisions', () => {
  it.each(['y1-a-01', 'y1-c-03'])('dates a manual BO1 call at the fixture even if elimination closes the plan in %s', (id) => {
    const save = eventSession(0, id);
    const starts = save.activeTournamentInstance!.starts!;
    const day = getTournament(id)!.firstDay;
    Object.assign(save.player, starts, { round: starts.week - 1, day: 1 });
    Object.assign(save.player.pendingMatch!, { resolveWeek: starts.week, resolveDay: day, currentDay: 1 });
    const arrived = moveToMatch(save, travelWindow(save)!.key, 'match');
    const selected = getRoundPreview(arrived)!.choices[0]!;
    const { session, result } = applyChoice(arrived, selected.id);
    expect(result.success).toBe(false);
    expect(result.playedDate).toEqual({ ...starts, day });
    expect(session.player).toMatchObject({ week: starts.week + 1, day: 1 });
    const posts = session.worldClubs!.media!.posts.filter(p => p.kind === 'decision' && p.tournamentId === id);
    expect(posts.length).toBeGreaterThan(0);
    for (const post of posts) expect(post).toMatchObject({ season: starts.year, week: starts.week, day });
  });

  it('replays the same BO1 situation after reload without leaking a result or mutating the save', () => {
    const session = eventSession();
    const saved = JSON.stringify(session);
    const preview = getRoundPreview(session)!;
    const plan = playerMatchPlan(session)!;
    expect(preview.mapName).toBe(plan.veto.maps[0]);
    expect(preview.coachName).toBe(plan.home.coach.name);
    expect(preview.byTeammate).toBe(true);
    expect(session.player.amateur!.members.map(m => m.name)).toContain(preview.coachName);
    expect(preview.teamName).toBe(session.player.amateur!.name);
    expect(preview).toEqual(getRoundPreview(JSON.parse(saved)));
    expect(preview).toEqual(buildSessionPayload(session, {}).currentEvent?.roundPreview);
    expect(preview).not.toHaveProperty('roundWon');
    expect(preview).not.toHaveProperty('winProb');
    expect(preview).not.toHaveProperty('mapWon');
    expect(JSON.stringify(session)).toBe(saved);
    const option = preview.choices.find(c => c.label !== preview.recommendation)!;
    const { result: played, session: after } = applyChoice(session, option.id);
    expect(played.roundCall).toMatchObject({
      mapName: preview.mapName, teamScore: preview.teamScore, enemyScore: preview.enemyScore,
      choice: option.label, round: preview.round, followed: false, manual: true,
      finalTeamScore: played.matchStats?.teamScore, finalEnemyScore: played.matchStats?.enemyScore,
    });
    expect(played.choiceLabel).toContain(option.label);
    expect(played.roundCall?.mapWon).toBe(played.success);
    expect(played.narrative).toContain(option.label);
    const report = after.worldClubs?.media?.posts.find(post => post.kind === 'decision' && !post.replyTo);
    expect(report?.text).toContain(option.label);
    expect(report?.text).toContain('队友');
    expect(report?.text).not.toContain('教练');
    expect(report?.clubId).toBe(session.player.amateur!.id);
    expect(report?.text).toContain(`${played.matchStats?.teamScore}:${played.matchStats?.enemyScore}`);
    expect(after.worldClubs?.media?.posts.some(post => post.replyTo === report?.id)).toBe(true);
  });

  it('delegates to the registered caller without rerolling the map or attributing a player call', () => {
    const session = eventSession();
    const preview = getRoundPreview(session)!;
    const suggested = preview.choices.find(c => c.label === preview.recommendation)!;
    const simulate = (id: string) => resolvePendingChoice(session, id, 0).pendingMatchSim!;
    const delegated = simulate(preview.quickId);
    expect(delegated.roundCall).toMatchObject({ manual: false, followed: true, choice: suggested.label });
    expect(delegated).toEqual(simulate('match-play'));
    const automatic = applyChoice(session, preview.quickId).session;
    expect(automatic.worldClubs?.media?.posts.some(p => p.kind === 'decision')).toBeFalsy();
    const manual = simulate(suggested.id);
    expect(manual).toMatchObject({
      teamScore: delegated.teamScore, enemyScore: delegated.enemyScore, kills: delegated.kills,
      roundCall: { manual: true, followed: true, roundWon: delegated.roundCall!.roundWon },
    });
    expect(() => simulate(preview.quickId + '-tampered')).toThrow();
  });

  it.each([[1, 'y1-b-01', 2], [5, 'y1-major-02', 3]] as const)(
    'keeps the call through every map and break in %s / %s', (stage, tournamentId, wins) => {
      let session = eventSession(stage, tournamentId);
      const calls = [];
      const first = getRoundPreview(session)!;
      for (let map = 1; map <= wins * 2 - 1; map++) {
        const preview = getRoundPreview(session)!;
        if (map > 1) {
          expect(() => applyChoice(session, first.choices[0]!.id)).toThrow();
          expect(() => applyChoice(session, first.quickId)).toThrow();
        }
        const outcome = applyChoice(session, map === 1 ? preview.choices[0]!.id : preview.quickId);
        expect(outcome.result.roundCall?.mapName).toBe(preview.mapName);
        expect(outcome.session.worldClubs?.media?.posts.filter(p => p.kind === 'decision' && !p.replyTo)).toHaveLength(1);
        calls.push(outcome.result.roundCall);
        expect(getRoundPreview(outcome.session)).toBeUndefined();
        session = JSON.parse(JSON.stringify(outcome.session));
        if (session.currentEvent!.choices[0]?.id === 'series-confirm') break;
        session = applyChoice(session, 'break-review').session;
      }
      expect(calls.length).toBeGreaterThanOrEqual(wins);
      const final = applyChoice(session, 'series-confirm').result;
      expect(final.seriesMaps?.map(m => m.roundCall)).toEqual(calls);
      expect(final.roundCall).toBeUndefined();
    });

  it('uses the completed veto order, and recovers the correct map number from a legacy event', () => {
    const veto = ['Mirage', 'Ancient', 'Nuke'];
    const t = getTournament('y1-b-01')!;
    const series = createTournamentSeriesSequence(t, 1, [], veto);
    const context = series.context as unknown as TournamentSeriesContext;
    expect(context.mapPool).toEqual(veto);
    expect(series.steps.filter(s => s.dynamicEventKind === 'tournament-map')
      .map(s => s.generatedEvent?.narrative)).toEqual(veto.map(m => expect.stringContaining(m)));
    let session = applyChoice(eventSession(1), 'match-play').session;
    session = applyChoice(session, 'break-recover').session;
    const restored = { ...session, activeEventSequence: undefined };
    expect(getRoundPreview(restored)).toEqual(getRoundPreview(session));
    const played = resolvePendingChoice(restored, getRoundPreview(restored)!.quickId, 0);
    expect(played.tournamentSeriesMapResult?.mapNumber).toBe(2);
  });

  it('uses real round outcomes, including legal overtime, and preserves the same prefix across choices', () => {
    const { player } = eventSession();
    let overtime = 0;
    let changedRound = 0;
    let changedMap = 0;
    let independent = 0;
    for (let index = 0; index < 1000; index++) {
      const { preview, resolve } = prepareKeyRound(player, { mapName: 'Nuke', advantage: 0, key: 'replay-' + index }, 0.5);
      const results = preview.choices.map(c => resolve(c.id));
      const result = results[0]!;
      const high = Math.max(result.finalTeamScore, result.finalEnemyScore);
      const low = Math.min(result.finalTeamScore, result.finalEnemyScore);
      if (high > 13) overtime++;
      expect((high - 13) % 3).toBe(0);
      expect(low).toBeLessThanOrEqual(high - 2);
      if (high > 13) expect(low).toBeGreaterThanOrEqual(high - 4);
      expect(results.every(call => call.teamScore === preview.teamScore && call.enemyScore === preview.enemyScore &&
        call.round === preview.teamScore + preview.enemyScore + 1)).toBe(true);
      if (results.some(call => call.roundWon !== result.roundWon)) changedRound++;
      if (results.some(call => call.mapWon !== result.mapWon)) changedMap++;
      if (result.mapWon !== result.roundWon) independent++;
    }
    expect(overtime).toBeGreaterThan(60);
    expect(changedRound).toBeGreaterThan(50);
    expect(changedMap).toBeGreaterThan(10);
    expect(independent).toBeGreaterThan(200);
  });

  it('publishes current maps and the real staff without exposing private club information', () => {
    const session = eventSession();
    const id = session.player.pendingMatch!.opponent!.clubId;
    const club = buildWorldOverview(session).clubs[id]!;
    expect(club.mapProfile?.coach.name).toBe(playerMatchPlan(session)?.away.coach.name);
    expect(Object.keys(club.mapProfile!.proficiency)).toHaveLength(7);
    expect(club).not.toHaveProperty('business');
  });
});
