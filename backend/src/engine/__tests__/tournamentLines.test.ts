import { describe, expect, it } from 'vitest';
import { getTournament } from '../../data/tournaments.js';
import type { TournamentInstance, TournamentInstanceMatch } from '../../types.js';
import { recordRankedTournament, tournamentLines } from '../annualRanking.js';
import { initPlayer } from '../player.js';
import { createSession } from '../session.js';
import { previewClubRuntime } from '../worldClubs.js';

const home = 'club-local-wolves';
const away = 'club-cyber-academy';
const event = getTournament('y1-c-01')!;

function fixture() {
  const player = initPlayer({
    name: '小川',
    traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
    backgroundId: '',
  });
  const session = createSession(player, 548);
  const starters = (id: string) =>
    previewClubRuntime(session, id).fullRoster.filter((p) => p.status === 'starter');
  const host = starters(home),
    visitor = starters(away);
  const match: TournamentInstanceMatch = {
    id: 'decider',
    roundId: 'A',
    teamAClubId: home,
    teamBClubId: away,
    playerMatch: true,
    winnerClubId: home,
    score: '2-1',
    seriesType: 'bo3',
    completed: true,
  };
  const draw: TournamentInstance = {
    id: 'live',
    tournamentId: event.id,
    season: 1,
    status: 'in-progress',
    playerTeamClubId: home,
    teams: [
      { clubId: home, seed: 1, source: 'player' },
      { clubId: away, seed: 2, source: 'invite' },
    ],
    teamRosters: { [home]: host, [away]: visitor },
    registeredTeammates: host.slice(0, 4).map(({ id, name }) => ({ id, name })),
    stages: [
      {
        id: 'A',
        name: '小组赛',
        type: 'group',
        priorPlayerMatches: [
          { ...match, id: 'opening', winnerClubId: away },
          { ...match, id: 'walkover', score: '退赛' },
          { ...match, id: 'future', completed: false },
          match,
        ],
        matches: [match],
      },
    ],
    performances: [0.8, 1.38].map((rating, i) => ({
      tournamentInstanceId: 'live',
      clubId: home,
      playerId: 'player',
      rating,
      kills: 20 + i,
      deaths: 15,
      assists: 3,
      impact: 1,
    })),
  };
  return { draw, player, host, visitor, pool: session.worldClubs! };
}

describe('individual event scoreboards', () => {
  it('includes only distinct finished series in a live lower-tier tournament, without inventing KDA', () => {
    const { draw, player, host } = fixture();
    const lines = tournamentLines(draw, player);
    expect(lines).toHaveLength(20);
    expect(lines.some((line) => line.playerId === host[4]!.id)).toBe(false);
    expect(lines.filter((line) => line.playerId === 'player')).toEqual([
      {
        matchId: 'opening',
        playerId: 'player',
        name: player.name,
        clubId: home,
        rating: 0.8,
        kills: 20,
        deaths: 15,
        assists: 3,
      },
      {
        matchId: 'decider',
        playerId: 'player',
        name: player.name,
        clubId: home,
        rating: 1.38,
        kills: 21,
        deaths: 15,
        assists: 3,
      },
    ]);
    expect(
      lines
        .filter((line) => line.playerId !== 'player')
        .every((line) => line.rating > 0 && !('kills' in line || 'deaths' in line || 'assists' in line)),
    ).toBe(true);
    expect(tournamentLines({ ...draw, performances: [] }, player).some((line) => line.playerId === 'player')).toBe(
      false,
    );
  });

  it('accounts for the round margin on both sides without altering measured ratings', () => {
    const { draw, player, host, visitor } = fixture();
    const match = draw.stages[0]!.matches[0]!;
    const report = (scoreB: number) => {
      match.maps = ['Nuke', 'Mirage'].map((mapName) => ({ mapName, scoreA: 13, scoreB }));
      return Object.fromEntries(
        tournamentLines(draw, player)
          .filter((line) => line.matchId === match.id)
          .map((line) => [line.playerId, line.rating]),
      );
    };
    const close = report(11);
    const runaway = report(2);
    expect(report(11)).toEqual(close);
    expect(runaway[host[0]!.id]).toBeGreaterThan(close[host[0]!.id]!);
    expect(runaway[visitor[0]!.id]).toBeLessThan(close[visitor[0]!.id]!);
    expect(runaway.player).toEqual(close.player);
  });

  it('uses exactly the annual ballot ratings, including measured scores and estimated award winners', () => {
    const { draw, player, host, visitor, pool } = fixture();
    draw.status = 'completed';
    draw.awards = {
      championClubId: home,
      runnerUpClubId: away,
      winnerMvp: { clubId: home, playerId: host[0]!.id, playerName: host[0]!.name, rating: 1.42, award: 'MVP' },
      loserMvp: {
        clubId: away,
        playerId: visitor[0]!.id,
        playerName: visitor[0]!.name,
        rating: 1.23,
        award: 'EVP',
      },
      bestPlayers: [],
    };
    const lines = tournamentLines(draw, player);
    const annual = recordRankedTournament(pool, draw, event, player)!;
    expect(Object.keys(annual.records)).toHaveLength(10);
    for (const record of Object.values(annual.records)) {
      const rows = lines.filter((line) => line.playerId === record.id);
      expect(rows).toHaveLength(record.matches);
      expect(rows.reduce((sum, line) => sum + line.rating, 0)).toBe(record.ratingSum);
    }
    const mvp = lines.filter((line) => line.playerId === host[0]!.id).map((line) => line.rating);
    expect(mvp[0]).not.toBe(mvp[1]);
    expect((mvp[0]! + mvp[1]!) / 2).toBeCloseTo(1.42, 8);
  });
});
