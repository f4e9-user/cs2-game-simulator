import { describe, expect, it } from 'vitest';
import { getClub } from '../../data/clubs.js';
import { getTournament } from '../../data/tournaments.js';
import {
  clashText,
  currentRivalry,
  recordCompetition,
  recordRankingDuel,
  rivalsFor,
  rivalryViews,
} from '../chronicle.js';
import { createSession, initPlayer } from '../gameEngine.js';
import { completeTournamentInstance, createTournamentInstance } from '../tournamentInstance.js';
import { activateClubRuntime, assignPendingMatchOpponent } from '../worldClubs.js';
import type { Chronicle } from '../../../../shared/chronicle.js';

const major = getTournament('y1-major-01')!;
const sClass = getTournament('y1-s-main-01')!;
const duels = (history: Chronicle) => history.rivalries.filter((r) => r.kind === 'duel');

function fixture() {
  const player = initPlayer({
    name: '青锋',
    traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
    backgroundId: '',
  });
  let game = createSession(player, 347);
  const draw = completeTournamentInstance(createTournamentInstance(game, major), false);
  const { championClubId: a, runnerUpClubId: b, winnerMvp, loserMvp } = draw.awards!;
  const c = draw.teams.find((t) => t.clubId !== a && t.clubId !== b)!.clubId;
  for (const id of [a, b, c]) game = activateClubRuntime(game, id, 'test');
  const pool = game.worldClubs!;
  const first = draw.teamRosters![a]!.find((p) => p.id === winnerMvp.playerId)!;
  const second = draw.teamRosters![b]!.find((p) => p.id === loserMvp.playerId)!;
  const final = draw.stages.at(-1)!;
  // Isolate the final so rankings published before a replay cannot also pick up group games.
  draw.stages = [final];
  function vs(home: string, away: string) {
    const h = getClub(home)!;
    const o = getClub(away)!;
    return {
      ...game,
      player: {
        ...player,
        team: {
          clubId: h.id,
          name: h.name,
          tag: h.tag,
          tier: h.tier,
          region: h.region,
          monthlySalary: 40,
          joinedRound: 1,
        },
        pendingMatch: {
          tournamentId: major.id,
          tier: major.tier,
          name: major.displayName,
          resolveWeek: 2,
          resolveYear: 1,
          stageIndex: 0,
          opponent: {
            clubId: o.id,
            name: o.name,
            region: o.region,
            tag: o.tag,
            tier: o.tier,
            vrsScore: 120,
            power: 13,
            form: 3,
          },
        },
      },
    };
  }
  return { player, pool, draw, final, first, second, a, b, c, vs };
}

describe('player duels', () => {
  it('separates the two Major standouts from the clubs and counts a duplicated fixture only once', () => {
    const { player, pool, draw, final, first, second } = fixture();
    final.priorPlayerMatches = [{ ...final.matches[0]! }];
    pool.chronicle = recordCompetition(pool, draw, major, player);
    expect(pool.chronicle.rivalries.filter((l) => l.kind === 'club')).toHaveLength(1);
    expect(duels(pool.chronicle)).toMatchObject([
      {
        leftId: first.id,
        rightId: second.id,
        leftWins: 1,
        rightWins: 0,
        origin: expect.stringContaining('MVP'),
      },
    ]);
    expect(recordCompetition(pool, draw, major, player)).toBe(pool.chronicle);
    expect(rivalryViews(pool, player).find((r) => r.kind === 'duel')).toMatchObject({
      meetings: 1,
      involvingPlayer: false,
      intensity: '激烈',
    });
  });

  it('does not invent a duel from an S-level sweep, a forfeit, a missing roster or a benched star', () => {
    const { player, pool, draw, final, second } = fixture();
    expect(duels(recordCompetition(pool, draw, sClass, player))).toEqual([]);
    draw.tournamentId = sClass.id;
    const match = final.matches[0]!;
    match.standoutPlayerIds = [draw.awards!.winnerMvp.playerId];
    draw.awards!.winnerMvp.rating = 1.24;
    draw.awards!.loserMvp.rating = 1.21;
    match.score = '3-0';
    match.seriesType = 'bo5';
    expect(duels(recordCompetition(pool, draw, sClass, player))).toEqual([]);
    match.score = '3-2';
    expect(duels(recordCompetition(pool, draw, sClass, player))).toHaveLength(1);
    draw.awards!.loserMvp.rating = 1.04;
    expect(duels(recordCompetition(pool, draw, sClass, player))).toEqual([]);
    draw.tournamentId = major.id;
    match.score = '退赛';
    expect(duels(recordCompetition(pool, draw, major, player))).toEqual([]);
    match.score = '3-1';
    expect(duels(recordCompetition(pool, { ...draw, teamRosters: undefined }, major, player))).toEqual([]);
    second.status = 'bench';
    expect(duels(recordCompetition(pool, draw, major, player))).toEqual([]);
  });

  it('records a disputed ranking without awarding a win and keeps the original sides after a reversal', () => {
    const { player, pool, draw, first, second } = fixture();
    const published = recordRankingDuel({ ...pool, season: 2 }, 1, second, first, '评选争议');
    expect(duels(published.chronicle!)[0]).toMatchObject({ since: 2, lastSeason: 2, lastRankingSeason: 1 });
    const ranked = recordRankingDuel(pool, 1, second, first, '评选争议');
    expect(duels(ranked.chronicle!)).toMatchObject([
      { leftId: second.id, rightId: first.id, leftWins: 0, rightWins: 0 },
    ]);
    expect(recordRankingDuel(ranked, 1, first, second, '重复')).toBe(ranked);
    expect(recordRankingDuel(ranked, 2, second, second, '同一个人')).toBe(ranked);
    ranked.chronicle = recordCompetition(ranked, draw, major, player);
    expect(recordRankingDuel(ranked, 1, second, first, '重试')).toBe(ranked);
    const next = recordRankingDuel({ ...ranked, season: 2 }, 2, first, second, '评委意见反转');
    expect(duels(next.chronicle!)).toMatchObject([
      {
        leftId: second.id,
        rightId: first.id,
        leftWins: 0,
        rightWins: 1,
        since: 1,
        origin: '评选争议',
        latest: '评委意见反转',
      },
    ]);
    const view = rivalryViews(next, player).find((r) => r.kind === 'duel')!;
    expect(view).not.toHaveProperty('lastRankingSeason');
    expect(view).toMatchObject({ meetings: 1, intensity: '宿敌' });
  });

  it('follows both players across transfers and checks the frozen starters before warning the player', () => {
    const { player, pool, draw, second, a, b, c, vs } = fixture();
    const star = { id: 'player', name: player.name };
    const ranked = recordRankingDuel(pool, 1, second, star, '年度榜单争议');
    const game = { ...vs(a, b), worldClubs: ranked };
    const grudge = currentRivalry(game)!;
    expect(grudge.kind).toBe('duel');
    expect(clashText(grudge)).toContain('你 对阵 ' + second.name);
    expect(assignPendingMatchOpponent(game, game.player.pendingMatch).pendingMatch.rivalry).toContain('首次交手');
    expect(rivalsFor(ranked, game.player)).toEqual([]);
    expect(currentRivalry({ ...vs(c, b), worldClubs: ranked })).toBe(grudge);
    const previous = ranked.runtimeByClubId[b]!;
    previous.fullRoster = previous.fullRoster.filter((p) => p.id !== second.id);
    ranked.runtimeByClubId[c]!.fullRoster[0] = { ...second, clubId: c };
    expect(currentRivalry(game)).toBeUndefined();
    expect(currentRivalry({ ...vs(a, c), worldClubs: ranked })).toBe(grudge);
    draw.playerTeamClubId = a;
    const frozen = { ...game, activeTournamentInstance: draw };
    expect(currentRivalry(frozen)).toBe(grudge);
    second.status = 'bench';
    expect(currentRivalry(frozen)).toBeUndefined();
    expect(duels(recordCompetition(ranked, draw, major, game.player))[0]!.rightWins).toBe(0);
    second.status = 'starter';
    const played = recordCompetition(ranked, draw, major, game.player);
    expect(duels(played).find((l) => l.rightId === 'player')).toMatchObject({ leftWins: 0, rightWins: 1 });
    expect(clashText(duels(played).find((l) => l.rightId === 'player')!)).toContain('1 胜 0 负');
    expect(rivalryViews(ranked, game.player)[0]).toMatchObject({ involvingPlayer: true, intensity: '初生' });
    ranked.runtimeByClubId[c]!.fullRoster.shift();
    expect(rivalryViews(ranked, game.player)[0]?.intensity).toBe('沉寂');
  });

  it('never turns registered teammates into opponents or copies their history to replacements', () => {
    const { player, pool, draw, first, a, b, vs } = fixture();
    const ranked = recordRankingDuel(pool, 1, { id: 'player', name: player.name }, first, '曾同场争奖');
    draw.playerTeamClubId = a;
    draw.registeredTeammates = [first];
    const game = { ...vs(a, b), worldClubs: ranked, activeTournamentInstance: draw };
    expect(currentRivalry(game)).toBeUndefined();
    ranked.chronicle = recordCompetition(ranked, draw, major, game.player);
    expect(duels(ranked.chronicle).find((r) => r.leftId === 'player')).toMatchObject({
      leftWins: 0,
      rightWins: 0,
    });
  });
});
