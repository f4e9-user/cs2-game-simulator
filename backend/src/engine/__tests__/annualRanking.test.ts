import { describe, expect, it } from 'vitest';
import type { AnnualRecord } from '../../../../shared/annualRanking.js';
import { getClub } from '../../data/clubs.js';
import { getTournament } from '../../data/tournaments.js';
import type { TournamentInstance, TournamentInstanceMatch, WorldClubPool } from '../../types.js';
import { finalizeAnnualRanking, recordRankedTournament } from '../annualRanking.js';
import { createSession, initPlayer } from '../gameEngine.js';
import { completeTournamentInstance, createTournamentInstance } from '../tournamentInstance.js';

const major = getTournament('y1-major-01')!;

function field() {
  const player = initPlayer({
    name: '小川',
    traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
    backgroundId: '',
  });
  const session = createSession(player, 548);
  const draw = completeTournamentInstance(createTournamentInstance(session, major), false);
  return { pool: session.worldClubs!, player, draw };
}

function record(id: string, rating: number): AnnualRecord {
  return {
    id,
    name: id,
    clubs: ['原队'],
    estimated: false,
    events: 5,
    matches: 16,
    strongMatches: 10,
    eliteMatches: 16,
    titles: 0,
    eliteTitles: 0,
    majorTitles: 0,
    mvps: 0,
    eliteMvps: 0,
    highlights: 3,
    ratingSum: 16 * rating,
    weight: 16,
    weightedPerformance: 16 * (rating - 1),
    strongPerformance: 10 * (rating - 1),
  };
}

function ballot(records: AnnualRecord[]): WorldClubPool {
  return {
    ...field().pool,
    annualRanking: {
      season: 1,
      records: Object.fromEntries(records.map((r) => [r.id, r])),
      played: [],
      history: [],
    },
  };
}

describe('annual individual rankings', () => {
  it('only counts completed series and the starters originally registered for them, once', () => {
    const { pool, player, draw } = field();
    expect(finalizeAnnualRanking(pool, 'legacy')).toBeUndefined();
    expect(recordRankedTournament(pool, { ...draw, status: 'in-progress' }, major, player)).toBeUndefined();
    const state = recordRankedTournament(pool, draw, major, player)!;
    expect(pool.annualRanking).toBeUndefined();
    const all = Object.values(state.records);
    expect(all.reduce((sum, r) => sum + r.matches, 0)).toBe(10 * draw.stages.flatMap(s => s.matches).length);
    expect(all.filter((r) => r.majorTitles)).toHaveLength(5);
    expect(all.filter((r) => r.mvps).map((r) => r.id)).toEqual([draw.awards!.winnerMvp.playerId]);
    expect(all.every((r) => r.estimated && r.eliteMatches === r.matches && r.events === 1)).toBe(true);
    const scored = { ...pool, annualRanking: state };
    expect(recordRankedTournament(scored, draw, major, player)).toBe(state);
    const next = finalizeAnnualRanking(scored, 'old')!;
    expect(next.history).toEqual([]);
    expect(recordRankedTournament({ ...pool, season: 2, annualRanking: next }, draw, major, player)).toBe(next);
  });

  it('records qualifying matches but does not turn a berth into a trophy', () => {
    const { pool, player } = field();
    const qualifier = getTournament('y1-a-open-02')!;
    const draw = completeTournamentInstance(createTournamentInstance(createSession(player, 548), qualifier), false);
    const rows = Object.values(recordRankedTournament(pool, draw, qualifier, player)!.records);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(r => !r.titles && !r.eliteTitles && !r.eliteMatches)).toBe(true);
  });

  it('uses measured series for both player types, counts earlier rounds, ignores forfeits and tracks a transfer by ID', () => {
    const { pool, player, draw } = field();
    const { championClubId: home, runnerUpClubId: away } = draw.awards!;
    const other = draw.teams.find((t) => t.clubId !== home && t.clubId !== away)!.clubId;
    const starters = draw.teamRosters![home]!.filter((p) => p.status === 'starter');
    const first = starters[0]!,
      displaced = starters[4]!;
    const final: TournamentInstanceMatch = { ...draw.stages.at(-1)!.matches[0]!, playerMatch: true };
    const fixture: TournamentInstance = {
      ...draw,
      playerTeamClubId: home,
      registeredTeammates: starters.slice(0, 4).map(({ id, name }) => ({ id, name })),
      stages: [
        {
          ...draw.stages.at(-1)!,
          matches: [final],
          priorPlayerMatches: [
            { ...final, id: 'loss', winnerClubId: away, standoutPlayerIds: [] },
            { ...final, id: 'walkover', score: '退赛' },
            { ...final, id: 'unplayed', completed: false },
            final,
          ],
        },
      ],
      performances: ['player', first.id].flatMap((playerId) =>
        [0.75, 1.65].map((rating) => ({
          tournamentInstanceId: draw.id,
          clubId: home,
          playerId,
          rating,
          kills: 14,
          deaths: 15,
          assists: 5,
          impact: 1,
        })),
      ),
    };
    const annualRanking = recordRankedTournament(pool, fixture, major, player)!;
    expect(annualRanking.records[displaced.id]).toBeUndefined();
    for (const id of ['player', first.id]) {
      expect(annualRanking.records[id]).toMatchObject({
        matches: 2,
        ratingSum: 2.4,
        estimated: false,
        majorTitles: 1,
      });
    }
    const moved = {
      ...fixture,
      tournamentId: 'y1-transfer',
      playerTeamClubId: other,
      teamRosters: { ...draw.teamRosters, [other]: starters.map((p) => ({ ...p, clubId: other })) },
      stages: [
        {
          ...draw.stages.at(-1)!,
          matches: [{ ...final, teamAClubId: other, teamBClubId: away, winnerClubId: away }],
        },
      ],
      performances: fixture.performances!.map((p) => ({ ...p, clubId: other })),
      awards: { ...draw.awards!, championClubId: away, runnerUpClubId: other },
    };
    const next = recordRankedTournament(
      { ...pool, annualRanking },
      moved,
      { ...major, id: moved.tournamentId },
      player,
    )!;
    for (const id of ['player', first.id]) {
      expect(next.records[id]).toMatchObject({
        matches: 3,
        ratingSum: 3.15,
        events: 2,
        majorTitles: 1,
        clubs: [getClub(home)!.name, getClub(other)!.name],
      });
      expect(annualRanking.records[id]!.matches).toBe(2);
    }
  });

  it('requires a multi-event sample against the elite, ranks twenty and preserves published years', () => {
    const records = Array.from({ length: 24 }, (_, i) => record('p' + i, 1.2 - i / 100));
    const pool = ballot([
      ...records,
      { ...record('short', 2), matches: 7 },
      { ...record('few', 2), events: 2 },
      { ...record('lower-tier', 2), eliteMatches: 1 },
    ]);
    const state = finalizeAnnualRanking(pool, 'world')!;
    const list = state.history[0]!;
    expect(list.eligible).toBe(24);
    expect(list.entries.map((p) => p.rank)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(list.entries.every((p) => p.id.startsWith('p'))).toBe(true);
    expect(JSON.stringify(list)).not.toMatch(/weight|votes|boosts|merit|strongPerformance|records/);
    expect(state.records).toEqual({});
    expect(finalizeAnnualRanking({ ...pool, annualRanking: state }, 'world')).toBe(state);
    const prior = { ...list, discussion: [] };
    const next = finalizeAnnualRanking(
      {
        ...pool,
        season: 2,
        annualRanking: { ...state, history: [prior], records: pool.annualRanking!.records },
      },
      'world',
    )!;
    expect(next.history[0]!.entries.every((p) => p.previousRank === p.rank)).toBe(true);
    expect(next.history[1]).toEqual(prior);
  });

  it('allows a long-standing preference to flip a close call, including at the cutoff, without inventing honours', () => {
    const alpha = record('alpha', 1.18);
    const bravo = { ...record('bravo', 1.165), titles: 1, eliteTitles: 1, majorTitles: 1 };
    const pool = ballot([alpha, bravo]);
    const neutral = finalizeAnnualRanking(pool, 'seed-0')!.history[0]!;
    expect(neutral.entries[0]!.id).toBe('bravo');
    expect(neutral.debate).toBeUndefined();
    const result = finalizeAnnualRanking(pool, 'seed-10')!.history[0]!;
    expect(result.debate).toMatchObject({
      higher: { rank: 1, id: 'alpha', titles: 0 },
      lower: { id: 'bravo', rank: 2 },
    });
    expect(result.debate!.rebuttal).toContain('1 座 Major');
    const next = finalizeAnnualRanking(
      {
        ...pool,
        season: 2,
        annualRanking: {
          season: 2,
          records: { alpha: { ...alpha, clubs: ['新队'] }, bravo },
          played: [],
          history: [result],
        },
      },
      'seed-10',
    )!.history[0]!;
    expect(next.debate!.judge).toBe(result.debate!.judge);
    expect(next.debate!.reason).not.toBe(result.debate!.reason);
    expect(next.entries[0]!.previousRank).toBe(1);
    const others = Array.from({ length: 19 }, (_, i) => record('higher-' + i, 1.35));
    const cut = finalizeAnnualRanking(ballot([alpha, bravo, ...others]), 'seed-10')!.history[0]!;
    expect(cut.entries.at(-1)!.id).toBe('alpha');
    expect(cut.debate!.lower).toMatchObject({ rank: 21, id: 'bravo' });
    const clear = finalizeAnnualRanking(ballot([record('alpha', 0.91), bravo]), 'seed-10')!.history[0]!;
    expect(clear.entries[0]!.id).toBe('bravo');
    expect(clear.debate).toBeUndefined();
  });
});
