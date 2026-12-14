import { WEEKS_PER_YEAR } from '../constants.js';
import { describe, expect, it } from 'vitest';
import { FIRST_SEASON_YEAR, historicalFinals, openingLineups, childhoodFinals, leagueHistoryFor } from '../../../../shared/leagueHistory.js';
import { clubHeritageById } from '../../../../shared/clubHeritage.js';
import { CLUBS, getClub } from '../../data/clubs.js';
import { getTournament } from '../../data/tournaments.js';
import { recordCompetition } from '../chronicle.js';
import { createSession, initPlayer } from '../gameEngine.js';
import { completeTournamentInstance, createTournamentInstance } from '../tournamentInstance.js';
import { activateClubRuntime, tickWorldClubRuntimes } from '../worldClubs.js';
import { majorMilestone } from '../leagueHistory.js';
import { buildWorldOverview, buildWorldTournamentNews } from '../worldNews.js';

const titan = 'club-titan-corp';
function start(seed = 500) {
  return createSession(
    initPlayer({
      name: '青石',
      traitIds: ['aim-god', 'ice-cold', 'tactical-mind'],
      backgroundId: '',
    }),
    seed,
  );
}

describe('the league before opening day', () => {
  it('assigns championships to competing regions and follows a Brazilian five across its transfer', () => {
    const majors = historicalFinals.filter(f => f.major);
    const byRegion: Record<string, number> = {};
    for (const f of majors) {
      const { region } = getClub(f.clubId)!;
      expect(clubHeritageById[f.clubId]).toBeDefined();
      byRegion[region] = (byRegion[region] ?? 0) + 1;
    }
    expect(byRegion).toEqual({ '欧洲': 15, 'CIS / 东欧': 5, '南美': 2, '北美': 1 });
    const [second, first] = majors.filter(f => f.year === 2016);
    expect(second!.clubId).not.toBe(first!.clubId);
    expect(second!.starters).toEqual(first!.starters);
    const view = buildWorldOverview(start());
    expect(view.clubs[first!.clubId]?.roster[0]?.honours?.majorTitles).toBe(2);
    expect(view.clubs[second!.clubId]?.lifetime?.majorTitles).toBe(1);
    expect(majors.find(f => f.year === 2025 && f.opponentName === '戈壁隼')?.clubName).toBe('Hexwing');
    expect(majors.find(f => f.event === '浦江 Major')?.clubName).toBe('苍鳞');
    expect(leagueHistoryFor(1).historicalFinals.find(f => f.event === '星洲 Major')?.opponentName).toBe('苍鳞');
  });

  it('gives domestic contenders regional honours without S-tier points and uses local youth pathways', () => {
    const s = start();
    const view = buildWorldOverview(s);
    expect(view.historyEdition).toBe(2);
    const dragon = view.clubs['club-dragon-corp']!;
    const river = view.clubs['club-river-dragon']!;
    expect(dragon).toMatchObject({ tier: 'pro', isLegacyGiant: false, lifetime: { titles: 2, majorTitles: 0 } });
    expect(river).toMatchObject({ tier: 'pro', isLegacyGiant: false, lifetime: { titles: 1, majorTitles: 0 } });
    expect(river.roster[0]).toMatchObject({ name: '初九', region: '中国', honours: { titles: 1, majorTitles: 0 } });
    expect(view.legends!.some(p => p.playerId === river.roster[0]!.id)).toBe(false);
    expect(new Set(childhoodFinals.map(f => f.academyId)).size).toBe(childhoodFinals.length);
    for (const f of childhoodFinals) expect(getClub(f.academyId)?.region).toBe(getClub(f.clubId)?.region);
    const b2w = view.clubs['club-zenith-legacy']!;
    expect(clubHeritageById[b2w.orgId!]!.origin).toBe('乌克兰');
    expect(b2w.roster.filter(p => p.status === 'starter').map(p => p.region))
      .toEqual(['CIS / 东欧', 'CIS / 东欧', 'CIS / 东欧', '欧洲', '欧洲']);
  });

  it('maps the 23 Majors by winning banner and ties every medal to an eligible five', () => {
    const majors = historicalFinals.filter((t) => t.major);
    expect(new Set(historicalFinals.map((t) => t.id)).size).toBe(historicalFinals.length);
    expect(majors).toHaveLength(23);
    const years = Array.from({ length: 13 }, (_, i) => majors.filter((t) => t.year === 2013 + i).length);
    expect(years).toEqual([1, 3, 3, 2, 2, 2, 2, 0, 1, 2, 1, 2, 2]);
    const distribution = [...new Set(majors.map((t) => t.clubId))]
      .map((id) => majors.filter((t) => t.clubId === id).length)
      .sort((a, b) => b - a);
    expect(distribution).toEqual([4, 3, 3, 2, ...Array(11).fill(1)]);
    for (const f of historicalFinals) {
      expect(f.year).toBeLessThan(FIRST_SEASON_YEAR);
      expect(f.clubId).not.toBe(f.opponentId);
      expect(getClub(f.clubId)?.name).toBe(f.clubName);
      expect(getClub(f.opponentId)?.name).toBe(f.opponentName);
      expect(f.starters).toHaveLength(5);
      expect(new Set(f.starters.map((p) => p.id)).size).toBe(5);
      expect(f.starters).toContainEqual({ id: f.playerId, name: f.playerName });
      for (const starter of f.starters) {
        const person = [...openingLineups.values()].flat().find((p) => p.id === starter.id);
        if (!person) {
          expect(starter.id).toContain(':alumni-');
          continue;
        }
        expect(person.name).toBe(starter.name);
        expect(person.joined).toBeLessThanOrEqual(f.year);
        expect(person.age - (FIRST_SEASON_YEAR - person.joined)).toBeGreaterThanOrEqual(16);
      }
    }
  });

  it('shows dated dynasties and real living legends before any Y1 match, without awarding seasonal rewards', () => {
    const s = start();
    const saved = JSON.stringify(s);
    const view = buildWorldOverview(s);
    expect(JSON.stringify(s)).toBe(saved);
    expect(s.worldClubs!.majorHistory).toBeUndefined();
    expect(s.worldClubs!.chronicle).toBeUndefined();
    expect(s.worldClubs!.annualRanking).toBeUndefined();
    expect(view.annualRankings).toEqual([]);
    expect(view.clubs[titan]).toMatchObject({
      lifetime: { titles: 7, majorTitles: 4 },
      latestMajorTitle: '2019 · 铁城 Major',
      current: { events: 0, titles: 0, majorTitles: 0 },
      seasons: [],
    });
    const orgs = Object.values(view.clubs);
    expect(orgs.reduce((sum, c) => sum + c.lifetime!.titles, 0)).toBe(historicalFinals.length);
    const starters = orgs.flatMap((c) => c.roster.filter((p) => p.status === 'starter'));
    expect(starters).toHaveLength(CLUBS.filter((c) => !c.isRival).length * 5);
    expect(new Set(starters.map((p) => p.age)).size).toBeGreaterThan(10);
    const worldContenders = Object.entries(view.clubs).filter(([, club]) => club.tier === 'top');
    expect(worldContenders.filter(([, club]) => club.lifetime?.majorTitles === 0).map(([id]) => id).sort())
      .toEqual(['club-burrow', 'club-canopy', 'club-gilded-kite', 'club-mongol-pride']);
    for (const [, club] of worldContenders) {
      expect(club.roster.some(p => p.honours?.titles)).toBe(true);
      if (club.isLegacyGiant) expect(club.lifetime!.majorTitles).toBeGreaterThan(0);
    }
    const star = view.clubs[titan]!.roster[0]!;
    expect(star).toMatchObject({ name: 'KestrelV', age: 27, honours: { titles: 7, majorTitles: 4 } });
    expect(view.clubs[titan]!.roster[4]!.honours).toBeUndefined();
    expect(view.legends!.find((l) => l.playerId === star.id)).toMatchObject({
      label: '传奇',
      status: '现役',
      majors: 4,
    });
    expect(view.dynasties!.find((d) => d.orgId === titan)).toMatchObject({ label: '王朝', majors: 4 });
    const preview = buildWorldOverview(start(71)).clubs[titan]!.roster[0]!;
    expect([preview.id, preview.name, preview.age]).toEqual([star.id, star.name, star.age]);
  });

  it('keeps the same opening people when the league starts and rolls individual and team records into Y2', () => {
    let s = start(911);
    const opening = buildWorldOverview(s);
    const counts = new Map<string, number>();
    for (let i = 1; i <= WEEKS_PER_YEAR; i++) {
      s = tickWorldClubRuntimes(
        { ...s, player: { ...s.player, year: i === WEEKS_PER_YEAR ? 2 : 1, round: i, week: (i % WEEKS_PER_YEAR) + 1, day: 7 } },
        i,
      );
      if (i === 4) {
        const live = buildWorldOverview(s);
        for (const club of openingLineups.keys()) {
          const people = (c: typeof live) => c.clubs[club]!.roster.map((p) => [p.id, p.name, p.age]);
          expect(people(live)).toEqual(people(opening));
        }
      }
      if (i === WEEKS_PER_YEAR - 1) {
        for (const [id, row] of Object.entries(s.worldClubs!.annualRanking!.records)) {
          counts.set(id, row.titles);
        }
      }
    }
    // A December entry is awarded in the first week of Y2. Count both
    // result windows, even if the tournament ID still starts with y1.
    expect(s.worldClubs!.annualRanking?.season).toBe(2);
    const next = s.worldClubs!.annualRanking!.records;
    const after = buildWorldOverview(s);
    const openingMembers = new Map(
      Object.values(opening.clubs).flatMap((c) => c.roster.map((p) => [p.id, p] as const)),
    );
    let continuing = 0;
    for (const [id, club] of Object.entries(after.clubs)) {
      expect(club.seasons[0]!.season).toBe(1);
      expect(club.lifetime!.titles).toBe(
        opening.clubs[id]!.lifetime!.titles + club.seasons[0]!.titles + club.current!.titles,
      );
      for (const p of club.roster) {
        const original = openingMembers.get(p.id);
        if (!original || !counts.has(p.id)) continue;
        continuing++;
        expect(p.age).toBe(original.age + 1);
        expect(p.name).toBe(original.name);
        expect(p.honours?.titles ?? 0).toBe(
          (original.honours?.titles ?? 0) + counts.get(p.id)! + (next[p.id]?.titles ?? 0),
        );
      }
    }
    expect(continuing).toBeGreaterThan(100);
  });

  it('references the previous final and updates media using the trophy count on the day of the match', () => {
    const s = start();
    const major = getTournament('y1-major-01', s.player)!;
    s.player.week = major.signupWeeks === 'always' ? 1 : major.signupWeeks[0]!;
    s.player.day = major.signupDay;
    s.player.round = s.player.week - 1;
    const opening = buildWorldTournamentNews(s).find((n) => n.source?.tournamentId === 'y1-major-01');
    expect(opening?.narrative).toContain('Hexwing 击败 Sovereign');
    const pool = s.worldClubs!;
    const win = { id: 'first', orgId: titan, name: 'Red Orbit', season: 1, major: true, starters: [] };
    pool.chronicle = {
      recentIds: [],
      rivalries: [],
      titles: [
        { ...win, id: 'later', season: 2 },
        win,
        { ...win, orgId: titan + '@2', name: '新东家', id: 'new' },
      ],
    };
    expect(majorMilestone(pool, win.id)).toContain('时隔 7 年，Red Orbit 拿下队史第 5 座');
    expect(majorMilestone(pool, 'later')).toContain('队史第 6 座');
    expect(majorMilestone(pool, 'new')).toContain('新东家 队史首座');
    delete pool.historyEdition;
    expect(majorMilestone(pool, win.id)).toBe('');
  });

  it('credits the registered five once for non-elite trophies, never qualifiers or other players', () => {
    let s = start();
    for (const id of ['y1-a-open-04', 'y1-b-main-01']) {
      const t = getTournament(id)!;
      const draw = completeTournamentInstance(createTournamentInstance(s, t), false);
      const winner = draw.awards!.championClubId;
      s = activateClubRuntime(s, winner, 'fixture');
      const pool = s.worldClubs!;
      const before = buildWorldOverview(s).clubs[winner]!;
      pool.chronicle = recordCompetition(pool, draw, t, s.player);
      expect(recordCompetition(pool, draw, t, s.player)).toBe(pool.chronicle);
      const after = buildWorldOverview(s).clubs[winner]!;
      expect(pool.chronicle.titles).toHaveLength(0);
      after.roster.forEach((member, i) => {
        const earned = id === 'y1-b-main-01' && member.status === 'starter' ? 1 : 0;
        expect(member.honours?.titles ?? 0).toBe((before.roster[i]!.honours?.titles ?? 0) + earned);
      });
    }
  });

  it('does not confer prehistory on old saves or on a new club in an old league slot', () => {
    const old = start();
    delete old.worldClubs!.historyEdition;
    const legacy = buildWorldOverview(old);
    expect(legacy.legends).toEqual([]);
    expect(legacy.clubs[titan]!.lifetime!.titles).toBe(0);
    expect(legacy.clubs[titan]!.roster[0]!.honours).toBeUndefined();
    const s = activateClubRuntime(start(), titan, 'fixture');
    const club = s.worldClubs!.runtimeByClubId[titan]!;
    club.business!.orgId = titan + '@2';
    club.business!.foundedSeason = 2;
    club.displayName = '新东家';
    const successor = buildWorldOverview(s).clubs[titan]!;
    expect(successor.lifetime).toEqual({ titles: 0, majorTitles: 0 });
    expect(successor.latestMajorTitle).toBeUndefined();
    expect(successor.roster[0]!.honours!.majorTitles).toBe(4);
  });
});
