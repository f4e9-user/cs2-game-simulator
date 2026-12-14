import { PLANS_PER_YEAR } from '../../../../shared/calendar.js';
import { describe, expect, it } from 'vitest';
import { getEventById } from '../../data/events/index.js';
import { getTournament } from '../../data/tournaments.js';
import { applyChoice, applyClubRequest, createSession, endActionPhase, generateTeamOffer, initPlayer, respondTeamOffer } from '../gameEngine.js';
import { toPublicEvent } from '../events.js';
import { evaluateGoalProgress, generateSeasonGoal, offerGoalPreview, settleSeasonGoal } from '../seasonGoal.js';
import { createTournamentInstance, drawTournamentInstance, lockTournamentInstance } from '../tournamentInstance.js';
import type { ClubRuntimeState, GameSession } from '../../types.js';
import { computeClubVrsScore, previewClubRuntime, recordWorldTournamentResult, tickWorldClubRuntimes } from '../worldClubs.js';
import { buildSessionPayload } from '../insights/index.js';

function session(clubId = 'club-gilded-kite'): GameSession {
  const player = initPlayer({
    name: 'GoalTester',
    traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
    backgroundId: '',
  });
  return createSession({
    ...player,
    stage: 'pro',
    fame: 40,
    tierParticipations: {},
    tierChampionships: {},
    team: {
      clubId,
      name: 'Goal Club',
      tag: 'GL',
      region: '欧洲',
      tier: 'top',
      monthlySalary: 100,
      joinedRound: 1,
    },
  }, 1);
}

describe('season goals', () => {
  it('applies the last final placement before promotion and reports all rewards in the result and history', () => {
    const base = session('club-local-wolves');
    const team = base.player.team!;
    team.tier = 'youth';
    team.monthlySalary = 16;
    base.player.stage = 'youth';
    base.player.round = PLANS_PER_YEAR - 1;
    base.player.week = PLANS_PER_YEAR;
    base.player.forceMatchResult = 'win';
    const runtime = previewClubRuntime(base, team.clubId);
    runtime.seasonGoal = generateSeasonGoal(base, team.clubId, 1);
    // Winning the stage (+4) alone is short of promotion. Winning the cup (+8) takes us over 36.
    runtime.seasonPoints = 29;
    runtime.currentForm = 18;
    const tournament = getTournament('y1-c-08')!;
    base.activeTournamentInstance = drawTournamentInstance(lockTournamentInstance(
      createTournamentInstance(base, tournament, { playerEntry: true }),
    ));
    base.player.tierParticipations = { c: 1 };
    base.player.pendingMatch = {
      tournamentId: tournament.id, name: tournament.name, tier: tournament.tier,
      stageIndex: 1, resolveYear: 1, resolveWeek: PLANS_PER_YEAR, participationRecorded: true,
      tournamentInstanceId: base.activeTournamentInstance.id,
    };

    let cursor = endActionPhase(base).session;
    for (const id of ['match-play', 'break-recover', 'match-play']) cursor = applyChoice(cursor, id).session;
    expect(cursor.worldClubs?.season).toBe(1);
    const { session: next, result } = applyChoice(cursor, 'series-confirm');
    const promoted = previewClubRuntime(next, team.clubId);
    expect(next.player).toMatchObject({ year: 2, week: 1, stage: 'second', fame: 45 });
    expect(next.worldClubs?.seasonSummaries?.[0]?.promotedClubIds).toContain(team.clubId);
    expect(promoted.tier).toBe('semi-pro');
    expect(promoted.seasonPoints).toBe(0);
    expect(promoted.vrsScore).toBe(computeClubVrsScore(promoted));
    expect(promoted.seasonGoal?.baseline.tierChampionships.c).toBe(1);
    expect(buildSessionPayload(next).careerInsight.seasonGoal).toMatchObject({
      type: 'reach-a-main', progress: 0, previous: { season: 1, status: 'exceeded' },
    });
    expect(result).toMatchObject({ stageBefore: 'youth', stageAfter: 'second', fameChange: 5 });
    // Promotion raises 16 to 20 before the additional goal bonus rounds to 22.
    expect(next.player.team?.monthlySalary).toBe(22);
    expect(result.passiveEffects.filter((effect) => effect.includes('赛季结算'))).toEqual([
      expect.stringMatching(/2026 年赛季结算 .*超额完成.*管理层耐心 \+14.*名气 \+4.*月薪 \+6K/),
    ]);
    expect(next.history.at(-1)).toEqual(result);
    const reloaded = tickWorldClubRuntimes(JSON.parse(JSON.stringify(next)), PLANS_PER_YEAR);
    expect(reloaded.worldClubs?.seasonSummaries).toHaveLength(1);
    expect(reloaded.player.fame).toBe(next.player.fame);
    expect(reloaded.player.team?.monthlySalary).toBe(next.player.team?.monthlySalary);
  });

  it.each([
    ['club-cyber-academy', 40, 32, 'semi-pro', 'reach-a-main', '打进 A 级主赛'],
    ['club-zenith-legacy', 0, -45, 'pro', 'reach-s-event', '打进 S 级赛事'],
  ] as const)('uses the current tier of %s for the new season and any subsequent offers', (clubId, points, form, tier, type, label) => {
    const base = session(clubId);
    const runtime = previewClubRuntime(base, clubId);
    base.player.team!.tier = runtime.tier;
    runtime.seasonPoints = points;
    runtime.currentForm = form;
    base.player.year = 2;
    base.player.week = 1;
    base.player.round = PLANS_PER_YEAR;
    const next = tickWorldClubRuntimes(base, PLANS_PER_YEAR);
    expect(next.player.team).toMatchObject({ tier, seasonGoal: { season: 2, type, label } });
    expect(offerGoalPreview(clubId, next)).toContain(label);
    // A club that hasn't given this player an objective yet still needs an accurate preview.
    delete previewClubRuntime(next, clubId).seasonGoal;
    expect(offerGoalPreview(clubId, next)).toContain(label);
    expect(generateTeamOffer(clubId, next)).toMatchObject({ tier, seasonGoalPreview: `赛季目标：${label}` });
  });

  it('uses the season tier for applications and an offer accepted after a promotion', () => {
    const base = session('club-school-team');
    const clubId = base.player.team!.clubId;
    const offer = generateTeamOffer(clubId, base);
    const runtime = previewClubRuntime(base, clubId);
    runtime.tier = 'semi-pro';
    base.player.team = null;
    base.player.stage = 'rookie';
    expect(() => applyClubRequest(base, clubId)).toThrow('门槛');
    base.player.stage = 'second';
    expect(applyClubRequest(base, clubId).pendingApplication?.clubId).toBe(clubId);
    base.player.pendingOffer = offer;
    expect(respondTeamOffer(base, true).team).toMatchObject({
      tier: 'semi-pro', monthlySalary: offer.monthlySalary, seasonGoal: { type: 'reach-a-main' },
    });
  });

  it('credits one official series win, preserves it on legacy saves and ignores maps and breaks', () => {
    const base = session('club-school-team');
    const team = base.player.team!;
    team.tier = 'youth';
    team.joinedRound = 4;
    base.player.stage = 'youth';
    base.player.round = 9;
    base.player.week = 10;
    base.player.forceMatchResult = 'win';
    base.player.pendingMatch = { tournamentId: 'y1-c-03', tier: 'c', name: 'Ladder', stageIndex: 1, resolveYear: 1, resolveWeek: 10 };
    const runtime = previewClubRuntime(base, team.clubId);
    runtime.rosterStability = 90;
    runtime.seasonGoal = generateSeasonGoal(base, team.clubId, 1);
    const insight = (s: GameSession) => buildSessionPayload(s).careerInsight.seasonGoal!;
    expect(insight(base)).toMatchObject({ type: 'develop-rookie', status: 'active', progress: 0 });
    expect(insight(base).progressDetail).toMatch(/3 点.*5 点/);
    const before = runtime.fullRoster[0]!.reputation;
    let cursor = endActionPhase(base).session;
    for (const id of ['match-play', 'break-recover', 'match-play']) {
      cursor = applyChoice(cursor, id).session;
      expect(insight(cursor).progress).toBe(0);
    }
    const final = applyChoice(cursor, 'series-confirm');
    expect(previewClubRuntime(final.session, team.clubId).fullRoster[0]!.reputation).toBe(before + 1);
    expect(insight(final.session).progress).toBeCloseTo(1 / 3);
    const legacy: GameSession = JSON.parse(JSON.stringify(final.session));
    delete previewClubRuntime(legacy, team.clubId).seasonGoal!.baseline.rookies;
    legacy.history.unshift(
      { ...final.result, round: 3, playedRound: 3 },
      { ...final.result, teamSnapshot: { ...final.result.teamSnapshot!, clubId: 'other' } },
      { ...final.result, eventId: 'tourney-injury-y1-c-03-1', choiceId: 'forfeit-injury' },
      { ...final.result, eventId: 'tournament-context-practice' },
      { ...final.result, success: false },
    );
    expect(insight(legacy).progress).toBeCloseTo(1 / 3);
    expect(insight(legacy).progressDetail).toContain('已赢 1 场正式赛');
    legacy.history.push({ ...final.result, eventId: 'tourney-injury-y1-c-04-0', choiceId: 'play-injured' });
    expect(insight(legacy).progress).toBeCloseTo(2 / 3);
  });

  it('completes rookie development on promotion or three reputation points, exceeds at five and resets next year', () => {
    let base = session('club-school-team');
    const team = base.player.team!;
    team.tier = 'youth';
    const runtime = previewClubRuntime(base, team.clubId);
    const rookie = runtime.fullRoster[0]!;
    rookie.status = 'prospect';
    runtime.seasonGoal = generateSeasonGoal(base, team.clubId, 1);
    const insight = () => buildSessionPayload(base).careerInsight.seasonGoal!;
    rookie.status = 'starter';
    expect(insight().status).toBe('completed');
    expect(insight().progressDetail).toContain(rookie.name);
    rookie.status = 'prospect';
    const tournament = getTournament('y1-c-03')!;
    for (let i = 1; i <= 5; i++) {
      base = recordWorldTournamentResult(base, tournament, true, false);
      expect(insight().status).toBe(i < 3 ? 'active' : i < 5 ? 'completed' : 'exceeded');
    }
    expect(previewClubRuntime(base, team.clubId).fullRoster[0]!.reputation).toBe(rookie.reputation);
    base.player.year = 2;
    base.player.round = PLANS_PER_YEAR;
    base = tickWorldClubRuntimes(base, PLANS_PER_YEAR);
    expect(insight()).toMatchObject({ progress: 0, previous: { season: 1, status: 'exceeded' } });
  });

  it('does not count two A qualifier exits as reaching the main event, even after reloading or settlement', () => {
    const base = session('club-rising-force');
    const clubId = base.player.team!.clubId;
    base.player.team!.tier = 'semi-pro';
    Object.assign(base.player, { stage: 'second', year: 3, round: 133, week: 38, forceMatchResult: 'loss' });
    base.worldClubs!.season = 3;
    const goal = generateSeasonGoal(base, clubId, 3);
    previewClubRuntime(base, clubId).seasonGoal = goal;
    base.player.pendingMatch = {
      tournamentId: 'y3-a-open-02', name: 'CCT', tier: 'a', resolveYear: 3, resolveWeek: 38, stageIndex: 0,
    };
    const { session: next, result } = applyChoice(endActionPhase(base).session, 'match-play');
    expect(result.success).toBe(false);
    const current: GameSession = JSON.parse(JSON.stringify(next));
    const runtime = previewClubRuntime(current, clubId);
    current.player.tierParticipations.a = 2;
    current.history.unshift(
      { ...result, eventId: 'tournament-y3-a-open-01--0', success: true, round: 103, playedRound: 103 },
      { ...result, eventId: 'tournament-y3-a-open-01--1', round: 104, playedRound: 104 },
      { ...result, eventId: 'tournament-y3-a-open-01--1', round: 105, playedRound: 105 },
    );
    const read = () => buildSessionPayload(current).careerInsight.seasonGoal!;
    expect(read()).toMatchObject({ type: 'reach-a-main', status: 'active', progress: 0 });
    expect(read().progressDetail).toContain('仅参加预选赛不计入');
    expect(settleSeasonGoal(current, runtime, goal).status).toBe('failed');

    current.history.push({ ...result, eventId: 'tournament-y3-a-open-03--2', success: true });
    expect(read().progress).toBe(1); // The main-event ticket has already been used.
    current.history.push(
      { ...result, eventId: 'tournament-y3-a-01--0', success: true },
      { ...result, eventId: 'tournament-y3-a-01--1' },
      { ...result, eventId: 'tourney-injury-y3-a-01-1', choiceId: 'play-injured' },
      { ...result, eventId: 'tourney-injury-y3-a-02-0', choiceId: 'forfeit-injury' },
    );
    expect(read().progress).toBe(1);
    current.history.push({ ...result, eventId: 'tournament-y3-a-06--0' });
    expect(read()).toMatchObject({ status: 'exceeded', progress: 2 });
  });

  it('recognizes earned main tickets, S finals and legacy summaries without promoting qualifier exits', () => {
    const base = session();
    const runtime = previewClubRuntime(base, base.player.team!.clubId);
    const goal = { ...generateSeasonGoal(base, runtime.clubId, 1), type: 'reach-s-event' as const };
    const read = () => evaluateGoalProgress(base, runtime, goal).progress;
    base.player.tierParticipations = { 's-open': 1, 's-closed': 1 };
    base.tournamentHistory = ['y1-s-open-01', 'y1-s-closed-01'].map((id) => ({
      id, tournamentId: id, season: 1, playerTeamClubId: runtime.clubId, playerFinalPlacement: 9,
    }));
    expect(read()).toBe(0);
    base.player.teamQualificationSlots = { 'blast-main': 1 };
    expect(read()).toBe(1);
    base.player.teamQualificationSlots = {};
    base.tournamentHistory.push({ id: 'main', tournamentId: 'y1-s-main-03', season: 1, playerTeamClubId: runtime.clubId });
    expect(read()).toBe(1);

    const major = { ...goal, type: 'major-qualification' as const };
    base.player.teamQualificationSlots = { 'blast-main': 1 };
    expect(evaluateGoalProgress(base, runtime, major).progress).toBe(0);
    base.player.teamQualificationSlots = { 'pgl-main': 1 };
    base.player.teamQualificationSlotBatches = [{ slot: 'pgl-main', count: 1, expiresAt: { year: 2, week: 47 } }];
    expect(evaluateGoalProgress(base, runtime, major).progress).toBe(1);
    expect(evaluateGoalProgress(base, runtime, { ...major, season: 2 }).progress).toBe(0);
  });

  it('reports live team progress before rollover without granting rewards or changing snapshots', () => {
    const base = session();
    const team = base.player.team!;
    const runtime = previewClubRuntime(base, team.clubId);
    const goal = generateSeasonGoal(base, team.clubId, 1);
    runtime.seasonGoal = { ...goal, type: 'reach-s-event', label: '打进 S 级赛事' };
    runtime.managementPatience = 75;
    team.seasonGoal = { ...goal, type: 'reach-a-main', label: '旧快照' };
    team.managementPatience = 10;
    base.player.week = PLANS_PER_YEAR - 4;
    const insight = () => buildSessionPayload(base).careerInsight.seasonGoal;

    expect(insight()).toMatchObject({
      label: '打进 S 级赛事', progress: 0, status: 'active', weeksLeftInSeason: 4,
      tone: 'warning', managementPatience: 75,
    });
    base.player.tierParticipations = { 's-closed': 1 };
    expect(insight()).toMatchObject({ progress: 1, status: 'completed', tone: 'encouraging' });
    base.player.tierParticipations = { 's-closed': 1, 's-class': 1 };
    expect(insight()).toMatchObject({ progress: 2, status: 'exceeded' });
    expect(team.monthlySalary).toBe(100);
    expect(runtime.seasonGoal.progress).toBe(0);
    expect(team.seasonGoal.progress).toBe(0);
    expect(base.player.fame).toBe(40);
  });

  it('keeps previous progress separate from the next baseline and applies rewards only once', () => {
    const base = session();
    const team = base.player.team!;
    const runtime = previewClubRuntime(base, team.clubId);
    const goal = { ...generateSeasonGoal(base, team.clubId, 1), type: 'major-qualification' as const, label: '获得 Major 席位' };
    runtime.seasonGoal = goal;
    team.seasonGoal = goal;
    base.player.tierParticipations = { major: 2 };
    base.player.teamTrust = 95;
    base.player.year = 2;
    base.player.week = 1;
    base.player.round = PLANS_PER_YEAR + 1;

    const rolled = tickWorldClubRuntimes(base, PLANS_PER_YEAR + 1);
    const reloaded = tickWorldClubRuntimes(JSON.parse(JSON.stringify(rolled)), PLANS_PER_YEAR + 1);
    for (const state of [rolled, reloaded]) {
      expect(state.player.team?.monthlySalary).toBe(100);
      expect(state.player.stats.money).toBe(base.player.stats.money + 100);
      expect(state.player.teamTrust).toBe(100);
      expect(state.player.fame).toBe(44);
      expect(state.player.team?.seasonGoal?.baseline.tierParticipations.major).toBe(2);
      expect(buildSessionPayload(state).careerInsight.seasonGoal).toMatchObject({
        status: 'active', progress: 0,
        previous: { season: 1, label: goal.label, status: 'exceeded', progress: 2 },
      });
    }
    reloaded.player.team!.clubId = 'club-cyber-academy';
    expect(buildSessionPayload(reloaded).careerInsight.seasonGoal?.previous).toBeUndefined();
  });

  it('does not award a full season of tier survival on the first week', () => {
    const base = session();
    const team = base.player.team!;
    const runtime = previewClubRuntime(base, team.clubId);
    runtime.seasonGoal = { ...generateSeasonGoal(base, team.clubId, 1), type: 'survive-tier' };
    base.player.week = 1;
    expect(buildSessionPayload(base).careerInsight.seasonGoal).toMatchObject({ progress: 0, status: 'active' });
    base.player.week = PLANS_PER_YEAR / 2 + 1;
    expect(buildSessionPayload(base).careerInsight.seasonGoal).toMatchObject({ progress: 0.5, status: 'active' });
    expect(settleSeasonGoal(base, runtime, runtime.seasonGoal).status).toBe('completed');
  });

  it('preserves earned standing and pays bonuses separately from a temporary pay cut', () => {
    const base = session();
    const team = base.player.team!;
    const runtime = previewClubRuntime(base, team.clubId);
    runtime.seasonGoal = { ...generateSeasonGoal(base, team.clubId, 1), type: 'major-qualification' };
    base.player.tierParticipations = { major: 2 };
    base.player.fame = 99;
    base.player.year = 2;
    base.player.round = PLANS_PER_YEAR;
    team.monthlySalary = 80;
    base.player.salaryTracker = {
      lastPayRound: PLANS_PER_YEAR - 3, joinedRound: 1, payCycle: 4, salaryRestoreRound: PLANS_PER_YEAR + 1, originalMonthlySalary: 100,
    };
    const rolled = tickWorldClubRuntimes(base, PLANS_PER_YEAR);
    expect(rolled.player.fame).toBe(99);
    expect(rolled.player.stats.money).toBe(base.player.stats.money + 100);
    expect(rolled.player.team?.monthlySalary).toBe(80);
    expect(rolled.player.salaryTracker?.originalMonthlySalary).toBe(100);
    rolled.phase = 'event';
    rolled.currentEvent = toPublicEvent(getEventById('media-abandoned-family')!);
    const { session: restored, result } = applyChoice(rolled, 'stay-silent');
    expect(restored.player.salaryTracker?.originalMonthlySalary).toBeUndefined();
    expect(restored.player.team?.monthlySalary).toBe(100);
    expect(result.passiveEffects).toContain('月薪入账 +100K');
  });

  it('counts Major deep runs once per tournament and only in the target season', () => {
    const base = session();
    const runtime = previewClubRuntime(base, base.player.team!.clubId);
    const goal = { ...generateSeasonGoal(base, runtime.clubId, 2), type: 'major-playoffs' as const };
    runtime.recentResults = [
      { tournamentId: 'y1-major-01', tier: 'major', round: PLANS_PER_YEAR, result: 'deep-run', note: '' },
      { tournamentId: 'y2-major-01', tier: 'major', round: 65, result: 'deep-run', note: '' },
      { tournamentId: 'y2-major-01', tier: 'major', round: 66, result: 'deep-run', note: '' },
    ];
    expect(evaluateGoalProgress(base, runtime, goal).progress).toBe(1);
    runtime.recentResults.push({ tournamentId: 'y1-major-02', tier: 'major', round: PLANS_PER_YEAR + 1, result: 'deep-run', note: '' });
    expect(evaluateGoalProgress(base, runtime, goal).progress).toBe(2);
  });

  it('keeps a cross-year Major semifinal in the season played after it falls out of recent results', () => {
    const base = session('club-zenith-legacy');
    const team = base.player.team!;
    base.player.year = 2;
    base.player.week = 6;
    base.player.round = 53;
    base.worldClubs!.season = 2;
    const runtime = previewClubRuntime(base, team.clubId);
    runtime.seasonGoal = generateSeasonGoal(base, team.clubId, 2);
    expect(runtime.seasonGoal.type).toBe('major-playoffs');
    runtime.seasonGoal.label = '打进 Major 深轮';
    expect(buildSessionPayload(base).careerInsight.seasonGoal).toMatchObject({
      label: '打进 Major 四强', progress: 0, progressDetail: expect.stringContaining('赢下八强赛'),
    });
    base.player.forceMatchResult = 'win';
    base.player.pendingMatch = {
      tournamentId: 'y1-major-02', name: 'PGL Major', tier: 'major',
      stageIndex: 3, resolveYear: 2, resolveWeek: 6,
    };
    let cursor = endActionPhase(base).session;
    for (const choice of ['match-play', 'break-recover', 'match-play', 'series-confirm']) {
      cursor = applyChoice(cursor, choice).session;
    }
    expect(cursor.player.pendingMatch?.stageIndex).toBe(4);
    expect(buildSessionPayload(cursor).careerInsight.seasonGoal?.progress).toBe(1);
    for (let i = 1; i <= 6; i++) {
      cursor = recordWorldTournamentResult(cursor, getTournament(`y2-a-0${i}`)!, false, false);
    }
    expect(cursor.worldClubs!.runtimeByClubId[team.clubId]!.recentResults.every((r) => r.tier !== 'major')).toBe(true);
    expect(buildSessionPayload(cursor).careerInsight.seasonGoal?.progress).toBe(1);
    cursor.player.year = 3;
    cursor.player.week = 1;
    cursor.player.round = 2 * PLANS_PER_YEAR;
    const next = tickWorldClubRuntimes(cursor, 2 * PLANS_PER_YEAR);
    expect(buildSessionPayload(next).careerInsight.seasonGoal).toMatchObject({
      progress: 0, previous: { season: 2, progress: 1, status: 'completed' },
    });
  });

  it('recovers a prior top-four placement from a legacy save for this team only', () => {
    const base = session('club-zenith-legacy');
    const runtime = previewClubRuntime(base, base.player.team!.clubId);
    const goal = generateSeasonGoal(base, runtime.clubId, 1);
    base.tournamentHistory = [
      { id: 'a', season: 1, tournamentId: 'y1-major-01', playerTeamClubId: runtime.clubId, playerFinalPlacement: 3 },
      { id: 'b', season: 1, tournamentId: 'y1-major-02', playerTeamClubId: 'club-sovereign', playerFinalPlacement: 2 },
    ];
    expect(evaluateGoalProgress(base, runtime, goal).progress).toBe(1);
  });

  it('generates archetype-sensitive goals with a season baseline', () => {
    const capitalGoal = generateSeasonGoal(session('club-gilded-kite'), 'club-gilded-kite', 1);
    const factoryGoal = generateSeasonGoal(session('club-cyber-academy'), 'club-cyber-academy', 1);

    expect(['major-qualification', 'reach-s-event']).toContain(capitalGoal.type);
    expect(['develop-rookie', 'reach-a-main']).toContain(factoryGoal.type);
    expect(capitalGoal.baseline.startYear).toBe(1);
    expect(capitalGoal.status).toBe('active');
  });

  it('tracks tournament progress from baseline deltas', () => {
    const base = session('club-cyber-academy');
    const goal = {
      ...generateSeasonGoal(base, 'club-cyber-academy', 1),
      type: 'reach-a-main' as const,
      targetTier: 'a' as const,
      baseline: {
        tierParticipations: { a: 1 },
        tierChampionships: {},
        vrsScore: 0,
        startYear: 1,
      },
    };
    const progressed = {
      ...base,
      player: {
        ...base.player,
        tierParticipations: { a: 2 },
      },
    };

    expect(evaluateGoalProgress(progressed, previewClubRuntime(progressed, 'club-cyber-academy'), goal).progress).toBe(1);
    expect(evaluateGoalProgress(base, previewClubRuntime(base, 'club-cyber-academy'), goal).progress).toBe(0);
  });

  it('raises rebuild pressure more harshly for low-tolerance capital clubs', () => {
    const capital = session('club-gilded-kite');
    const factory = session('club-cyber-academy');
    const capitalRuntime = previewClubRuntime(capital, 'club-gilded-kite') as ClubRuntimeState;
    const factoryRuntime = previewClubRuntime(factory, 'club-cyber-academy') as ClubRuntimeState;
    const capitalGoal = { ...generateSeasonGoal(capital, 'club-gilded-kite', 1), progress: 0 };
    const factoryGoal = { ...generateSeasonGoal(factory, 'club-cyber-academy', 1), progress: 0 };

    expect(settleSeasonGoal(capital, capitalRuntime, capitalGoal).rebuildPressureDelta)
      .toBeGreaterThan(settleSeasonGoal(factory, factoryRuntime, factoryGoal).rebuildPressureDelta);
  });

  it('settles exceeded goals when the team goes beyond the target and grants stronger rewards', () => {
    const base = session('club-cyber-academy');
    const runtime = previewClubRuntime(base, 'club-cyber-academy') as ClubRuntimeState;
    const goal = {
      ...generateSeasonGoal(base, 'club-cyber-academy', 1),
      type: 'reach-a-main' as const,
      targetTier: 'a' as const,
      baseline: {
        tierParticipations: { a: 1 },
        tierChampionships: {},
        vrsScore: 0,
        startYear: 1,
      },
    };
    const exceededSession = {
      ...base,
      player: {
        ...base.player,
        tierParticipations: { a: 3 },
      },
    };

    const settlement = settleSeasonGoal(exceededSession, runtime, goal);

    expect(evaluateGoalProgress(exceededSession, runtime, goal).progress).toBeGreaterThan(1);
    expect(settlement.status).toBe('exceeded');
    expect(settlement.patienceDelta).toBeGreaterThan(8);
    expect(settlement.rebuildPressureDelta).toBeLessThan(-12);
    expect(settlement.fameDelta).toBeGreaterThan(0);
    expect(settlement.teamTrustDelta).toBeGreaterThan(0);
    expect(settlement.salaryMultiplier).toBeGreaterThan(1);
    expect(settlement.coreStatus).toBe('player-core');
  });
});
