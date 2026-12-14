import { PLANS_PER_YEAR } from '../../../../shared/calendar.js';
import { resultWeekOffset } from '../calendar.js';
import { describe, expect, it } from 'vitest';
import { buildLeaderboard } from '../../data/leaderboard.js';
import { getTournament } from '../../data/tournaments.js';
import { createSession, endActionPhase, initPlayer } from '../gameEngine.js';
import { completeTournamentInstance, createTournamentInstance } from '../tournamentInstance.js';
import { activateClubRuntime, tickWorldClubRuntimes } from '../worldClubs.js';
import { buildWorldOverview, buildWorldTournamentNews, buildWorldTransferNews } from '../worldNews.js';
import type { GameSession } from '../../types.js';

function sessionAt(year: number, week: number, round: number, day = 7): GameSession {
  return createSession({
    ...initPlayer({
      name: 'WorldNewsTester',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    }),
    stage: 'pro',
    year,
    week,
    day,
    round,
    actionPoints: 100,
    tags: [],
  }, 77);
}

describe('world news V2 consistency', () => {
  it.each([
    ['y1-c-02', 'C 级赛事'],
    ['y1-b-main-01', 'B 级赛事'],
    ['y1-a-open-04', 'A 级公开预选'],
    ['y1-a-01', 'A 级赛事'],
    ['y1-s-open-01', 'S 级公开预选'],
    ['y1-s-closed-01', 'S 级封闭预选'],
    ['y1-s-main-01', 'S 级正赛'],
    ['y1-major-01', 'Major'],
  ] as const)('uses the actual tier in opening and result coverage for %s', (id, label) => {
    const tournament = getTournament(id)!;
    const signup = tournament.signupWeeks === 'always' ? 1 : tournament.signupWeeks[0]!;
    const expected = `${tournament.displayName}（${label}）`;
    if (tournament.tier !== 'c') {
      const opening = buildWorldTournamentNews(sessionAt(1, signup, signup))
        .find((item) => item.source?.tournamentId === id && item.title.includes('开放报名'));
      expect(opening?.narrative).toContain(expected);
      expect(opening?.source?.day).toBe(tournament.signupDay);
    }
    const week = signup + resultWeekOffset(tournament);
    const ticked = tickWorldClubRuntimes(sessionAt(1, week, week), week, 'round');
    const result = buildWorldTournamentNews(ticked)
      .find((item) => item.source?.tournamentId === id && item.title.includes('落幕'));
    expect(result?.narrative).toContain(expected);
    expect(result?.source?.day).toBe(7);
    if (tournament.entryType === 'open_qualifier' || tournament.entryType === 'closed_qualifier') {
      expect(result?.title).toContain('胜出');
      expect(result?.narrative).not.toMatch(/冠军|夺冠/);
    }
  });

  it('does not produce a Major result at Y1 W1', () => {
    const eventPhase = endActionPhase(sessionAt(1, 1, 1));
    const news = eventPhase.session.weeklyNews ?? [];

    expect(news.some((item) => item.title.includes('Major') || item.narrative.includes('Major'))).toBe(false);
    expect(news.some((item) => item.eventId.includes('major'))).toBe(false);
  });

  it('simulates a Major only on its result week and stores one traceable champion snapshot', () => {
    const major = getTournament('y1-major-01');
    if (!major) throw new Error('missing Major fixture');

    const signupWeek = major.signupWeeks === 'always' ? 1 : major.signupWeeks[0]!;
    const beforeResult = tickWorldClubRuntimes(sessionAt(1, signupWeek, signupWeek), signupWeek, 'round');
    expect(beforeResult.worldClubs?.tournamentSnapshots?.some((snapshot) => snapshot.tournamentId === major.id)).toBe(false);

    const resultRound = signupWeek + resultWeekOffset(major);
    const resultWeek = resultRound;
    const baseSession = sessionAt(1, resultWeek, resultRound);
    const expectedDraw = createTournamentInstance(baseSession, major);
    expect(expectedDraw.teams).toHaveLength(32);
    const expectedInstance = completeTournamentInstance(expectedDraw, false);
    const expectedFinal = expectedInstance.stages.at(-1)?.matches[0];
    if (!expectedFinal?.score) throw new Error('missing expected instance final');
    const expectedRunnerUp = expectedFinal.winnerClubId === expectedFinal.teamAClubId
      ? expectedFinal.teamBClubId
      : expectedFinal.teamAClubId;
    const resultSession = tickWorldClubRuntimes(baseSession, resultRound, 'round');
    const snapshots = resultSession.worldClubs?.tournamentSnapshots?.filter((snapshot) => snapshot.tournamentId === major.id) ?? [];

    expect(snapshots).toHaveLength(1);
    const snapshot = snapshots[0]!;
    expect(snapshot.tournamentInstanceId).toBe(`${major.id}:world:1`);
    expect(snapshot.resultYear).toBe(1);
    expect(snapshot.resultWeek).toBe(resultWeek);
    expect(snapshot.championClubId).toBeTruthy();
    expect(snapshot.runnerUpClubId).toBeTruthy();
    expect(snapshot.championClubId).not.toBe(snapshot.runnerUpClubId);
    expect(snapshot.championClubId).toBe(expectedFinal.winnerClubId);
    expect(snapshot.runnerUpClubId).toBe(expectedRunnerUp);
    expect(snapshot.finalScore).toBe(expectedFinal.score);
    expect(snapshot.participants).toHaveLength(32);
    expect(snapshot.participants.map((participant) => participant.clubId)).toContain(snapshot.championClubId);
    expect(snapshot.winnerMvp).toMatchObject({
      clubId: snapshot.championClubId,
      award: '胜方 MVP',
    });
    expect(snapshot.loserMvp).toMatchObject({
      clubId: snapshot.runnerUpClubId,
      award: '败方 MVP',
    });
  });

  it('does not generate a background result snapshot for the player active tournament instance', () => {
    const major = getTournament('y1-major-01');
    if (!major) throw new Error('missing Major fixture');
    const signupWeek = major.signupWeeks === 'always' ? 1 : major.signupWeeks[0]!;
    const resultRound = signupWeek + resultWeekOffset(major);
    const activeSession = sessionAt(1, resultRound, resultRound);
    activeSession.player = {
      ...activeSession.player,
      team: {
        clubId: 'club-meteor-prime',
        name: 'Skyfold',
        tag: 'SKF',
        region: '北美',
        tier: 'top',
        monthlySalary: 100,
        joinedRound: 1,
      },
    };
    const activeTournamentInstance = createTournamentInstance(activeSession, major);

    const ticked = tickWorldClubRuntimes({
      ...activeSession,
      activeTournamentInstance,
      player: {
        ...activeSession.player,
        pendingMatch: {
          tournamentId: major.id,
          tier: major.tier,
          name: major.displayName,
          resolveYear: 1,
          resolveWeek: resultRound,
          stageIndex: 0,
          tournamentInstanceId: activeTournamentInstance.id,
        },
      },
    }, resultRound, 'round');

    expect(ticked.worldClubs?.tournamentSnapshots?.some((snapshot) => snapshot.tournamentId === major.id)).toBe(false);
  });

  it('does not inject the player club into skipped background tournaments', () => {
    const major = getTournament('y1-major-01');
    if (!major) throw new Error('missing Major fixture');
    const signupWeek = major.signupWeeks === 'always' ? 1 : major.signupWeeks[0]!;
    const resultRound = signupWeek + resultWeekOffset(major);
    const playerClubId = 'club-meteor-prime';
    const baseSession = {
      ...sessionAt(1, resultRound, resultRound),
      player: {
        ...sessionAt(1, resultRound, resultRound).player,
        team: {
          clubId: playerClubId,
          name: 'Skyfold',
          tag: 'SKF',
          region: '北美',
          tier: 'top' as const,
          monthlySalary: 100,
          joinedRound: 1,
        },
      },
    };

    const ticked = tickWorldClubRuntimes(baseSession, resultRound, 'round');
    const snapshot = ticked.worldClubs?.tournamentSnapshots?.find((item) => item.tournamentId === major.id);

    expect(snapshot).toBeDefined();
    expect(snapshot?.participants.map((participant) => participant.clubId)).not.toContain(playerClubId);
  });

  it('uses only VRS-visible world clubs in tournament result news', () => {
    const major = getTournament('y1-major-01');
    if (!major) throw new Error('missing Major fixture');
    const resultRound = (major.signupWeeks as number[])[0]! + resultWeekOffset(major);
    const ticked = tickWorldClubRuntimes(sessionAt(1, resultRound, resultRound), resultRound, 'round');
    const eventPhase = endActionPhase({
      ...ticked,
      phase: 'action',
      weeklyNews: [],
    });
    const snapshot = eventPhase.session.worldClubs?.tournamentSnapshots?.find((item) => item.tournamentId === major.id);
    if (!snapshot) throw new Error('missing tournament snapshot');
    const news = eventPhase.session.weeklyNews?.find((item) => item.source?.tournamentId === major.id);

    expect(news?.source?.clubId).toBe(snapshot.championClubId);
    expect(buildLeaderboard(eventPhase.session).some((row) => row.clubId === snapshot.championClubId)).toBe(true);
    expect(eventPhase.session.leaderboard.some((row) => row.clubId === snapshot.championClubId)).toBe(true);
  });

  it('dates Major announcements by stage without announcing a winner before the final', () => {
    const major = getTournament('y1-major-01');
    if (!major) throw new Error('missing Major fixture');
    const signupWeek = major.signupWeeks === 'always' ? 1 : major.signupWeeks[0]!;

    const opening = endActionPhase(sessionAt(1, signupWeek, signupWeek)).session.weeklyNews ?? [];
    expect(opening.some((item) => item.source?.tournamentId === major.id && item.title.includes('开放报名'))).toBe(true);
    expect(opening.some((item) => item.source?.tournamentId === major.id && item.title.includes('落幕'))).toBe(false);

    const groupWeek = signupWeek + 2;
    const group = endActionPhase(sessionAt(1, groupWeek, groupWeek)).session.weeklyNews ?? [];
    expect(group.some((item) => item.source?.tournamentId === major.id && item.title.includes('小组赛'))).toBe(true);

    const knockoutWeek = signupWeek + 3;
    const knockout = buildWorldTournamentNews(sessionAt(1, knockoutWeek, knockoutWeek, 1));
    expect(knockout.some((item) => item.source?.tournamentId === major.id && item.title.includes('淘汰赛'))).toBe(true);

    expect(knockout.some(item => item.source?.tournamentId === major.id && item.title.includes('落幕'))).toBe(false);
    const resultRound = signupWeek + resultWeekOffset(major);
    const beforeFinal = tickWorldClubRuntimes(sessionAt(1, resultRound, resultRound, 6), resultRound, 'round');
    expect((beforeFinal.worldClubs!.tournamentSnapshots ?? []).some(s => s.tournamentId === major.id)).toBe(false);
    expect(buildWorldTournamentNews(beforeFinal).filter(item => item.source?.tournamentId === major.id)
      .some(item => item.report || item.title.includes('落幕'))).toBe(false);
    const result = endActionPhase(sessionAt(1, resultRound, resultRound)).session.weeklyNews ?? [];
    expect(result.some((item) => item.source?.tournamentId === major.id && item.title.includes('落幕'))).toBe(true);
  });

  it('summarizes existing world transfer history into weekly news when no immediate transfer item exists', () => {
    const session = {
      ...sessionAt(2, 7, 55),
      transferHistory: [{
        id: 'archer-to-meteor',
        season: 2,
        playerId: 'club-starforge:archer',
        fromClubId: 'club-starforge',
        toClubId: 'club-meteor-prime',
        type: 'star-signing' as const,
        summary: '资本项目补强明星狙击手',
      }],
      weeklyNews: [],
    };

    const eventPhase = endActionPhase(session);
    const transferNews = eventPhase.session.weeklyNews?.find((item) => item.source?.kind === 'world-transfer');

    expect(transferNews?.eventId).toBe('world-transfer:archer-to-meteor');
    expect(transferNews?.narrative).toContain('Skyfold');
    expect(transferNews?.narrative).toContain('星锻战队');
  });

  it('summarizes high credibility unresolved transfer rumors into weekly news', () => {
    const session = {
      ...sessionAt(2, 8, 56),
      transferRumors: [{
        id: 'rumor-archer-to-meteor',
        season: 2,
        playerId: 'club-starforge:archer',
        fromClubId: 'club-starforge',
        toClubId: 'club-meteor-prime',
        type: 'star-signing' as const,
        credibility: 'high' as const,
        reason: 'Skyfold正在认真评估星锻战队的明星狙击手',
        resolved: false,
      }],
      weeklyNews: [],
    };

    const eventPhase = endActionPhase(session);
    const rumorNews = eventPhase.session.weeklyNews?.find((item) => item.eventId === 'world-transfer-rumor:rumor-archer-to-meteor');

    expect(rumorNews?.source?.kind).toBe('world-transfer');
    expect(rumorNews?.narrative).toContain('传闻');
    expect(rumorNews?.narrative).toContain('Skyfold');
    expect(rumorNews?.narrative).toContain('星锻战队');
  });
});

describe('observable world history', () => {
  const from = 'club-starforge';
  const to = 'club-meteor-prime';
  const setup = () => activateClubRuntime(activateClubRuntime(sessionAt(1, 1, 1), from, 'fixture'), to, 'fixture');

  it('previews the exact academy that materializes at the first tick without changing the world', () => {
    const s = sessionAt(1, 1, 1);
    const original = structuredClone(s.worldClubs);
    const preview = buildWorldOverview(s);
    expect(s.worldClubs).toEqual(original);
    s.player.round = 4;
    s.player.week = 4;
    const after = buildWorldOverview(tickWorldClubRuntimes(s, 4, 'round'));
    expect(preview.clubs[from]!.roster).toEqual(after.clubs[from]!.roster);
    expect(preview.watchlist).toEqual(after.watchlist);
  });

  it('publishes a winning score and the actual finalist, never an internal MVP placeholder', () => {
    const event = getTournament('y1-major-01')!;
    const week = (event.signupWeeks as number[])[0]! + resultWeekOffset(event);
    const s = tickWorldClubRuntimes(sessionAt(1, week, week), week, 'round');
    const major = s.worldClubs!.tournamentSnapshots!.find(item => item.tournamentId === 'y1-major-01')!;
    major.finalScore = '1-3';
    major.standout = {
      id: 'old-club:starter-1', clubId: major.championClubId, clubName: '赛时俱乐部',
      name: 'Dawn92', role: 'IGL', age: 18,
    };
    const report = () => buildWorldTournamentNews(s).find(item => item.eventId === 'world-tournament-result:' + major.id)!;
    expect(report().report?.scoreline).toBe('3-1');
    expect(report().narrative).toContain('18 岁的 Dawn92');
    expect(report().narrative).not.toMatch(/starter-|MVP/);
    major.standout.clubId = major.runnerUpClubId;
    expect(report().narrative).not.toContain('Dawn92');
    delete major.standout;
    expect(report().narrative).not.toMatch(/starter-|MVP/);
    s.worldClubs!.tournamentSnapshots = [];
    expect(report()).toBeUndefined();
  });

  it('reports a verified transfer name by ID and never generates a slot name or a same-team signing', () => {
    const s = setup();
    const club = s.worldClubs!.runtimeByClubId[to]!;
    const player = club.fullRoster[0]!;
    player.id = from + ':starter-9';
    player.name = 'Alpine';
    const move = { season: 1, id: 'signed', playerId: player.id, fromClubId: from, toClubId: to, type: 'role-fix' as const, summary: '补强' };
    s.transferHistory = [
      move,
      { ...move, id: 'unknown', playerId: from + ':transfer-prospect-2-gone' },
      { ...move, id: 'called-up', type: 'prospect-promotion', fromClubId: to },
    ];
    s.transferRumors = [{ ...move, id: 'rumour', fromClubId: to, toClubId: from, credibility: 'high', reason: '等待回复' }];
    const news = buildWorldTransferNews(s);
    expect(news[0]?.narrative).toContain('Alpine');
    expect(news[1]?.narrative).toContain('一名选手');
    expect(news[2]?.narrative).toContain('提拔至一队');
    expect(news[2]?.narrative).not.toContain('签下');
    expect(news[3]?.narrative).toContain('Alpine');
    expect(news.map(item => item.narrative).join('')).not.toMatch(/starter-|transfer-prospect-/);
    s.weeklyNews = news;
    expect(buildWorldTransferNews(s)).toEqual([]);
  });

  it('keeps a promoted player’s first scouting season and joins transfers by stable ID after a later move', () => {
    const s = setup();
    const pool = s.worldClubs!;
    const academy = pool.runtimeByClubId[from]!.academy!;
    const recruit = academy.shift()!;
    const namesake = academy[0]!;
    namesake.name = recruit.name;
    pool.season = 4;
    pool.runtimeByClubId[to]!.fullRoster[0] = {
      ...recruit, clubId: to, status: 'starter', scoutedRound: 0, promotedRound: PLANS_PER_YEAR, joinedRound: 3 * PLANS_PER_YEAR,
    };
    s.transferHistory = [
      { season: 4, id: 'moved', playerId: recruit.id, fromClubId: from, toClubId: to, type: 'role-fix', summary: '补强' },
    ];
    const before = structuredClone(s);
    const view = buildWorldOverview(s);
    const player = view.clubs[to]!.roster.find(p => p.id === recruit.id)!;
    expect(player.milestones).toEqual([
      '2029 年 · 从星锻战队转会至Skyfold', '2027 年 · 从青训升入一队', '2026 年 · 首次进入青训名单',
    ]);
    expect(view.clubs[from]!.roster.find(p => p.id === namesake.id)!.milestones).toHaveLength(1);
    expect(view.watchlist).not.toContain(recruit.id);
    // Hall of fame scores are public. A scout's private scores are not.
    expect(JSON.stringify(view)).not.toMatch(/"(?:talent|stats|form|reputation|traits|growthSpent|peakAge|ceilings)":/);
    expect(JSON.stringify(view.clubs)).not.toContain('"score":');
    expect(s).toEqual(before);
  });

  it('merges completed player events with the Major archive by edition and ignores interrupted draws', () => {
    const s = setup();
    const pool = s.worldClubs!;
    const star = pool.runtimeByClubId[from]!.fullRoster[0]!;
    const winnerMvp = { clubId: from, playerId: star.id, playerName: star.name, rating: 1.2, award: '胜方 MVP' };
    const edition = { tournamentId: 'y1-major-02', championClubId: from, runnerUpClubId: to };
    pool.majorHistory = [{ ...edition, season: 2, winnerMvp }];
    s.tournamentHistory = [
      { id: 'unfinished', tournamentId: 'y2-major-01', tournamentName: '中途退出', season: 2 },
      {
        ...edition, id: 'played', season: 1, resultYear: 2, resultWeek: 6, tournamentName: '冬季 Major',
        playerTeamClubId: to, playerTeamName: '决赛时队名', finalScore: '3-2',
      },
    ];
    const view = buildWorldOverview(s);
    const club = view.clubs[from]!;
    expect(club.finals).toEqual([`2027年2月11日 · 冬季 Major · 星锻战队 3-2 决赛时队名 · 焦点选手 ${star.name}`]);
    expect(view.clubs[to]!.finals).toEqual(club.finals);
    expect(club.latestMajorTitle).toBe('2027年2月11日 · 冬季 Major');
    expect(view.clubs[to]!.latestMajorTitle).toBe('2018 · 港湾 Major');
    expect(club.roster.find(p => p.id === star.id)).toMatchObject({
      majorSpotlights: 1, milestones: ['2027年2月11日 · 星锻战队 · 冬季 Major 胜方焦点'],
    });
  });

  it('retains an archived Major spotlight after a transfer and rejects old placeholder awards', () => {
    const s = setup();
    const pool = s.worldClubs!;
    const player = pool.runtimeByClubId[to]!.fullRoster[0]!;
    const award = { clubId: from, playerId: player.id, playerName: player.name, rating: 1.2, award: '胜方 MVP' };
    const event = { season: 1, championClubId: from, runnerUpClubId: to };
    pool.majorHistory = [
      { ...event, tournamentId: 'y1-major-02', winnerMvp: { ...award, playerName: 'starter-1' } },
      { ...event, tournamentId: 'y1-major-01', winnerMvp: award },
    ];
    const view = buildWorldOverview(s);
    const tracked = view.clubs[to]!.roster.find(p => p.id === player.id)!;
    expect(tracked.majorSpotlights).toBe(2);
    expect(tracked.milestones).toHaveLength(3);
    expect(tracked.milestones!.at(-1)).toContain('2018 · Skyfold · 港湾 Major');
    expect(tracked.milestones![0]).toContain('星锻战队');
    expect(view.clubs[from]!.finals.join('')).not.toContain('starter-1');
  });

  it('reports only archived season totals and keeps partial legacy seasons blank', () => {
    const s = setup();
    const pool = s.worldClubs!;
    const summary = { season: 1, round: PLANS_PER_YEAR, darkHorseClubIds: [], fallenClubIds: [], promotedClubIds: [], majorNewFaceClubIds: [] };
    pool.season = 3;
    pool.seasonSummaries = [{ ...summary, season: 2, round: PLANS_PER_YEAR * 2, clubTable: [
      { clubId: from, name: '星锻战队', tier: 'top', points: 10, vrs: 213, power: 15, titles: 2, majorTitles: 1 },
    ] }, summary];
    const view = buildWorldOverview(s);
    expect(view.clubs[from]?.seasons).toEqual([
      { season: 2, tier: 'top', vrs: 213, power: 15, titles: 2, majorTitles: 1 },
    ]);
    expect(view.clubs[to]?.seasons).toEqual([]);
    expect(view.clubs[from]?.finals).toEqual([]);
    expect(buildWorldOverview({ ...s, worldClubs: undefined })).toEqual({ season: 1, clubs: {}, watchlist: [] });
  });
});
