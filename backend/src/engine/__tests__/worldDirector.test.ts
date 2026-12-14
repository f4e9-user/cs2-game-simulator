import { PLANS_PER_YEAR } from '../../../../shared/calendar.js';
import { describe, expect, it } from 'vitest';
import { buildAiPickCandidates, emptyAiEventCache, makeCachedAiEvent } from '../../ai/eventCache.js';
import { localWorldEvent, selectedPlan } from '../../ai/localWorldEvent.js';
import { decodeSession, encodeSession } from '../../storage/sessionCodec.js';
import type { GameSession, RoundResult } from '../../types.js';
import { applyChoice, applyTeamPractice, createSession, initPlayer } from '../gameEngine.js';
import { toPublicEvent } from '../events.js';
import { scoutScore, worldPlayerToTeammate } from '../npcDevelopment.js';
import { runTransferWindow, scoreDepartureIntent, scoreTransferDemand } from '../transferWindow.js';
import { activateClubRuntime, calculateClubPower } from '../worldClubs.js';
import { directorOptions, settleDirector, type DirectorProposal } from '../worldDirector.js';
import { getClub } from '../../data/clubs.js';
import { getTournament } from '../../data/tournaments.js';
import { getEventById } from '../../data/events/index.js';
import { economyOf } from '../../../../shared/economy.js';
import { generateTeamOffer, joinTeamFromOffer, startContract } from '../club.js';
import { applyManagement } from '../management.js';

const academy = 'club-cyber-academy';
const rival = 'club-local-wolves';

function fixture(team = false) {
  const p = initPlayer({ name: '阿岚', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '' });
  let s = createSession({ ...p, stage: 'youth', round: 1, week: 2 }, 103);
  s = activateClubRuntime(activateClubRuntime(s, academy, 'test'), rival, 'test');
  const pool = s.worldClubs!;
  pool.activeClubIds = [academy, rival];
  pool.relevantClubIds = [];
  pool.staticClubIds = [];
  const home = pool.runtimeByClubId[rival]!;
  home.currentForm = -20;
  if (team) {
    s.player.teamTrust = 50;
    s.player.team = { clubId: rival, tier: 'youth', name: '本地狼队', tag: 'LW', region: '本地', joinedRound: 1, monthlySalary: 10 };
    s.player.roster = home.fullRoster.slice(0, 4).map(tm => worldPlayerToTeammate(tm, home.internalChemistry));
  }
  return s;
}

function close(before: GameSession, extra: Partial<RoundResult> = {}, proposal?: DirectorProposal) {
  const world = structuredClone(before);
  const round = ++world.player.round;
  world.player.week++;
  const result = {
    eventType: 'daily', eventId: 'normal', choiceId: 'next', playedRound: round, round,
    eventTitle: '普通一周', passiveEffects: [], success: true, createdAt: '2026-01-01', ...extra,
  } as RoundResult;
  world.history.push(result);
  settleDirector(before, world, result, proposal);
  return world;
}

describe('bounded world decisions', () => {
  it('has eligible options before the first tournament with no materialized clubs', () => {
    const base = fixture();
    const rookie = createSession({ ...base.player, stage: 'rookie' }, 21);
    expect(directorOptions(rookie).length).toBeGreaterThan(0);
    expect(rookie.worldClubs!.runtimeByClubId).toEqual({});
  });

  it('uses the selected real starter, changes transfer intent, and saves exactly once without touching competitive facts', async () => {
    const s = fixture();
    const copy = structuredClone(s);
    const options = directorOptions(s);
    const index = options.findIndex(o => o.kind === 'core' && o.clubId === rival);
    const plan = selectedPlan(JSON.stringify({ plan: index + 1, money: 999, points: 999, champion: 'fake' }), options)!;
    const next = close(s, {}, plan);
    expect(s).toEqual(copy);
    expect(next.player.director!.decisions[0]).toMatchObject({ source: 'qwen', kind: 'core', personId: plan.personId, round: 2 });
    const old = s.worldClubs!.runtimeByClubId[rival]!;
    const after = next.worldClubs!.runtimeByClubId[rival]!;
    expect(after).toEqual({ ...old, rebuildCorePlayerId: plan.personId });
    const other = old.fullRoster.find(p => p.id !== plan.personId)!;
    expect(scoreDepartureIntent(other, after)).toBeGreaterThan(scoreDepartureIntent(other, old));
    expect(calculateClubPower(after)).toBe(calculateClubPower(old));
    expect(next.player.stats).toEqual(s.player.stats);
    expect(next.player.qualificationSlots).toEqual(s.player.qualificationSlots);
    expect(next.player.tournamentChampionships).toBe(s.player.tournamentChampionships);
    expect(next.weeklyNews?.at(-1)?.narrative).toContain(old.fullRoster.find(p => p.id === plan.personId)!.name);
    const loaded = await decodeSession(await encodeSession(next));
    const weekFour = close(close(loaded, {}, plan), {}, plan);
    expect(weekFour.player.director!.decisions).toEqual(next.player.director!.decisions);
    expect(weekFour.weeklyNews?.filter(n => n.eventId === 'director:1')).toHaveLength(1);
  });

  it('rejects vanished players, player-team overrides, fabricated IDs and previous-window selections', () => {
    const s = fixture();
    const plans = directorOptions(s);
    const plan = plans.find(o => o.kind === 'core' && o.clubId === rival)!;
    s.worldClubs!.runtimeByClubId[rival]!.fullRoster = s.worldClubs!.runtimeByClubId[rival]!.fullRoster.filter(p => p.id !== plan.personId);
    expect(close(s, {}, plan).player.director?.decisions).toEqual([]);
    expect(close(fixture(true), {}, plan).player.director?.decisions).toEqual([]);
    expect(close(s, {}, { ...plan, clubId: 'not-a-club' }).player.director?.decisions).toEqual([]);
    expect(close(s, {}, { ...plan, round: -3 }).player.director?.decisions).toEqual([]);
    for (const index of [0, -1, 100, 1.1, '1', { id: 1 }]) {
      expect(selectedPlan(JSON.stringify({ plan: index }), plans)).toBeUndefined();
    }
    const fallback = close(close(close(s)), {}, plan);
    expect(fallback.player.director!.decisions[0]?.source).toBe('local');
    expect(fallback.player.director!.decisions[0]?.personId).not.toBe(plan.personId);
  });

  it('raises only bounded transfer pressure for an eligible struggling team', () => {
    const s = fixture();
    const old = s.worldClubs!.runtimeByClubId[rival]!;
    old.rebuildPressure = 78;
    const plan = directorOptions(s).find(o => o.kind === 'rebuild' && o.clubId === rival)!;
    const next = close(s, {}, plan).worldClubs!.runtimeByClubId[rival]!;
    expect(next).toEqual({ ...old, rebuildPressure: 80 });
    expect(scoreTransferDemand(getClub(rival)!, next).score).toBeGreaterThan(scoreTransferDemand(getClub(rival)!, old).score);
    old.currentForm = 10;
    expect(close(s, {}, plan).player.director!.decisions).toHaveLength(0);
  });

  it('gives the trainee priority in a real transfer window without overriding vacancy requirements', () => {
    const s = fixture();
    const club = s.worldClubs!.runtimeByClubId[academy]!;
    club.rebuildPressure = 99;
    club.rosterStability = club.internalChemistry = 70;
    club.fullRoster.forEach(p => { p.traits = [...p.traits, 'igl']; });
    const [best, other] = [...club.academy!].sort((a, b) => scoutScore(b, 2) - scoutScore(a, 2));
    const plan = directorOptions(s).find(o => o.kind === 'academy' && o.personId === other!.id)!;
    const next = close(s, {}, plan);
    expect(next.player.director!.decisions[0]?.kind).toBe('academy');
    expect(next.worldClubs!.runtimeByClubId[academy]!.fullRoster).toEqual(club.fullRoster);
    const selected = (session: GameSession) => runTransferWindow(session, 2).transferHistory?.find(t =>
      t.type === 'prospect-promotion' && t.toClubId === academy)?.playerId;
    expect(selected(s)).toBe(best!.id);
    expect(selected(next)).toBe(other!.id);
    next.player.round = 3 + PLANS_PER_YEAR;
    expect(selected(next)).toBe(best!.id);
    next.player.round = 3;
    const runtime = next.worldClubs!.runtimeByClubId[academy]!;
    runtime.fullRoster = runtime.fullRoster.filter(p => p.role !== best!.role);
    expect(selected(next)).toBe(best!.id);
  });
});

const story = { plan: 1, partner: 1, title: '复盘里的分歧', scene: '你和队友各有想法，想再看看刚才的配合。',
  think: ['再想一想', '你终于想通了。', '你并没有想明白。'], rest: ['先放下', '你放松下来了。', '你仍然放心不下。'] };

function promise() {
  const s = fixture(true);
  const event = localWorldEvent(JSON.stringify(story), s.player)![0]!;
  s.currentEvent = toPublicEvent(event);
  const plan = directorOptions(s)[0]!;
  return applyChoice(s, event.choices[0]!.id, 0, [event], { ...emptyAiEventCache(), director: plan }).session;
}

describe('career continuity', () => {
  it('records an executed commercial clause and a real teammate recommendation without replaying the payout', () => {
    const current = fixture();
    current.player.stage = 'pro';
    const offer = generateTeamOffer('club-meteor-prime', current);
    current.player = joinTeamFromOffer(current, current.player, offer, { contractDispute: false });
    current.player.economy = { ...economyOf(current.player), heat: 75 };
    current.player = startContract(current.player, current);
    current.player = applyManagement(current, { type: 'contract', kind: 'commercial', round: 1 });
    const tm = current.player.roster![0]!;
    current.player.actionPoints = 100;
    current.player = applyManagement(current, { type: 'recommend', teammateId: tm.id, round: 1 });
    current.player.economy!.lastBusiness = 1;
    current.currentEvent = toPublicEvent(getEventById('life-family-call')!);
    current.activeEventSequence = undefined;
    const { session: next, result } = applyChoice(current, 'honest-talk');
    expect(next.player.director?.memories.find(m => m.id === 'contract:2')?.text).toContain('履行了商业合同');
    expect(next.player.director?.memories.find(m => m.personId === tm.id)?.text).toContain(tm.name);
    const snapshot = structuredClone(next);
    settleDirector(current, next, result);
    expect(next).toEqual(snapshot);
  });

  it('backfills old saves with correct dates and confers a title only on a matching archived final', () => {
    const s = fixture();
    const major = getTournament('y1-major-01')!;
    const m = {
      eventType: 'match', success: true, teamSnapshot: { name: '旧队', clubId: 'prior' },
      eventTitle: '重要的一场', matchStats: { rating: 1.4 }, choiceId: 'play', round: 6,
      eventId: 'tournament-' + major.id + '--0',
    } as RoundResult;
    s.history = [m, { ...m, round: 9, seriesStepKind: 'map' },
      { ...m, round: 9, eventId: 'tournament-' + major.id + '--' + (major.bracket.length - 1), seriesStepKind: 'final' }];
    s.tournamentHistory = [{ id: 'complete', season: 1, tournamentId: major.id, championClubId: 'prior', playerTeamClubId: 'prior' }];
    s.player.round = 12;
    const next = close(s);
    expect(next.player.director!.memories.map(m => [m.round, m.milestone])).toEqual([[9, 'title'], [6, 'debut']]);
    expect(next.player.director!.memories[0]?.text).toContain('并夺冠');
    expect(next.player.director!.memories[1]?.text).not.toContain('夺冠');
    s.tournamentHistory[0]!.championClubId = 'other';
    expect(close(s).player.director!.memories[0]?.text).not.toContain('夺冠');
  });

  it('binds a chosen promise to the exact teammate and the next real practice, including an unsuccessful roll', () => {
    const current = promise();
    const active = current.player.director!.promise!;
    expect(active.personId).toBe(current.player.roster![0]!.id);
    expect(current.player.director?.decisions[0]?.source).toBe('qwen');
    current.player.actionPoints = 100;
    const { player } = applyTeamPractice(current, active.personId);
    const fulfilled = close({ ...current, player });
    expect(fulfilled.player.director?.promise).toBeUndefined();
    expect(fulfilled.player.teamTrust).toBe(Math.min(100, player.teamTrust + 2));
    expect(fulfilled.player.director?.memories[0]).toMatchObject({ milestone: 'kept', personId: active.personId });
    expect(close(fulfilled).player.teamTrust).toBe(fulfilled.player.teamTrust);
  });

  it('rejects stale invitations and cancels a departed teammate without punishing or assigning their replacement', () => {
    const s = fixture(true);
    const invite = localWorldEvent(JSON.stringify(story), s.player)![0]!;
    const cache = { ...emptyAiEventCache(), entries: [makeCachedAiEvent(invite, s.player)] };
    expect(buildAiPickCandidates(cache, s.player)).toHaveLength(1);
    s.player.roster = s.player.roster!.slice(1);
    expect(buildAiPickCandidates(cache, s.player)).toHaveLength(0);
    const current = promise();
    current.player.roster = current.player.roster!.slice(1);
    const cancelled = close(current);
    expect(cancelled.player.director?.memories[0]?.milestone).toBe('cancelled');
    expect(cancelled.player.teamTrust).toBe(current.player.teamTrust);
    expect(cancelled.player.director?.promise).toBeUndefined();
  });

  it('distinguishes a different teammate and a stale week from fulfilling the accepted invitation', () => {
    let current = promise();
    const trust = current.player.teamTrust;
    const [first, second] = current.player.roster!;
    current.player.weeklyTeamActions = {
      ['practice:' + first!.id]: { year: 1, week: current.player.week - 1, count: 1 },
      ['practice:' + second!.id]: { year: 1, week: current.player.week, count: 1 },
    };
    for (let i = 0; i < 4; i++) current = close(current);
    expect(current.player.director?.memories[0]?.milestone).toBe('missed');
    expect(current.player.teamTrust).toBe(trust - 1);
  });

  it('remembers the actual series, club and opponent despite a follow-up, and preserves the debut across a long career', () => {
    const s = fixture();
    const fixtureResult = {
      round: 1, playedRound: 2, eventId: 'tournament-example--1', eventType: 'match',
      eventTitle: '公开赛决赛', choiceId: 'play', teamSnapshot: { clubId: 'old', name: '旧东家' },
      opponentSnapshot: { clubId: 'north', name: '北风' }, seriesScore: { player: 2, opponent: 1 },
      matchStats: { teamScore: 13, enemyScore: 5 }, success: true,
    } as RoundResult;
    s.history.push({ ...fixtureResult, seriesStepKind: 'map' }, { ...fixtureResult, seriesStepKind: 'final' });
    let current = close(s);
    const debut = current.player.director?.memories[0]!;
    expect(debut.text).toContain('旧东家');
    expect(debut.text).toContain('北风');
    expect(debut.text).toContain('2 比 1');
    expect(debut.text).not.toMatch(/13|夺冠/);
    expect(current.player.director?.memories).toHaveLength(1);
    current = close(current, { ...fixtureResult, playedRound: 3, choiceId: 'forfeit-injury' });
    expect(current.player.director?.memories).toHaveLength(1);
    for (let i = 0; i < 24; i++) {
      const playedRound = current.player.round + 1;
      current = close(current, { ...fixtureResult, eventTitle: '交流赛', playedRound, round: playedRound });
    }
    expect(current.player.director!.memories).toHaveLength(16);
    expect(current.player.director!.memories).toContainEqual(debut);
  });
});
