import { describe, expect, it } from 'vitest';
import type { EliteTitle } from '../../../../shared/chronicle.js';
import { getTournament } from '../../data/tournaments.js';
import { getClub } from '../../data/clubs.js';
import type { Player, WorldClubPool } from '../../types.js';
import { createSession, initPlayer } from '../gameEngine.js';
import { activateClubRuntime } from '../worldClubs.js';
import { completeTournamentInstance, createTournamentInstance } from '../tournamentInstance.js';
import {
  currentRivalry,
  historyViews,
  personalHistory,
  recordCompetition,
  rivalsFor,
  rivalryViews,
} from '../chronicle.js';

const major = getTournament('y1-major-01')!;
function recordedFinal() {
  const player = initPlayer({
    name: '林川',
    traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
    backgroundId: '',
  });
  const session = createSession(player, 347);
  const draw = completeTournamentInstance(createTournamentInstance(session, major), false);
  const { championClubId: a, runnerUpClubId: b } = draw.awards!;
  const c = draw.teams.find((t) => t.clubId !== a && t.clubId !== b)!.clubId;
  const pool = activateClubRuntime(activateClubRuntime(session, a, 'test'), b, 'test').worldClubs!;
  pool.chronicle = recordCompetition(pool, draw, major, player);
  function playing(home: string, other: string): Player {
    const h = getClub(home)!,
      o = getClub(other)!;
    return {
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
    };
  }
  return { pool, a, b, c, draw, playing, player };
}

describe('club and player history', () => {
  it('a Major final binds two clubs, including when both are NPCs, exactly once', () => {
    const { a, b, c, draw, pool, playing, player } = recordedFinal();
    expect(player.rivals).toEqual([]);
    expect(pool.chronicle!.titles[0]).toMatchObject({ orgId: a, major: true });
    expect(pool.chronicle!.titles[0]!.starters).toHaveLength(5);
    expect(recordCompetition(pool, draw, major, player)).toBe(pool.chronicle);
    const duel = currentRivalry({ worldClubs: pool, player: playing(a, b) })!;
    expect(duel.kind).toBe('club');
    expect(duel.leftWins + duel.rightWins).toBe(1);
    expect(currentRivalry({ worldClubs: pool, player: playing(b, a) })).toBe(duel);
    expect(currentRivalry({ worldClubs: pool, player: playing(c, b) })).toBeUndefined();
    expect(rivalsFor(pool, playing(a, b))[0]?.clubId).toBe(b);
    expect(rivalsFor(pool, playing(c, b))).toEqual([]);
    expect(rivalryViews(pool, playing(c, b))[0]!.involvingPlayer).toBe(false);
  });

  it('a personal rejection follows the player, cools off and never attaches to a successor', () => {
    const { a, b, c, pool, playing, player } = recordedFinal();
    const grudge = personalHistory(pool, { id: 'player', name: player.name }, b, '青训落选', 'academy:1');
    expect(personalHistory(grudge, { id: 'player', name: player.name }, b, '青训落选', 'academy:1')).toBe(grudge);
    for (const club of [a, c]) {
      expect(currentRivalry({ worldClubs: grudge, player: playing(club, b) })?.leftId).toBe('player');
    }
    const later = { ...grudge, season: 6 };
    const reunion = playing(c, b);
    expect(rivalsFor(later, reunion)).toEqual([]);
    expect(currentRivalry({ worldClubs: later, player: reunion })?.leftId).toBe('player');
    reunion.pendingMatch!.tier = 'b';
    expect(currentRivalry({ worldClubs: later, player: reunion })).toBeUndefined();
    grudge.runtimeByClubId[b]!.business!.orgId = b + '@2';
    expect(currentRivalry({ worldClubs: grudge, player: playing(a, b) })).toBeUndefined();
    expect(rivalsFor(grudge, playing(a, b))).toEqual([]);
    expect(historyViews(grudge, player).legends).toHaveLength(5);
  });

  it('records an NPC rematch from registered starters and ignores players outside the draw', () => {
    const { a, b, draw, pool, player } = recordedFinal();
    const starter = draw.teamRosters![a]![0]!;
    let before = personalHistory({ ...pool, chronicle: undefined }, starter, b, '未获首发', 'club:1');
    before = personalHistory(before, { id: 'bench', name: '替补' }, b, '未获首发', 'club:2');
    const after = recordCompetition(before, draw, major, player);
    expect(after.rivalries.find((l) => l.leftId === starter.id)).toMatchObject({
      leftWins: 1,
      rightWins: 0,
      origin: '未获首发',
    });
    expect(after.rivalries.find((l) => l.leftId === 'bench')).toMatchObject({ leftWins: 0, rightWins: 0 });
  });

  it('archives an injured retiree’s personal rivalry without deleting the record', () => {
    const { a, b, pool, player } = recordedFinal();
    const member = pool.runtimeByClubId[a]!.fullRoster[0]!;
    const before = personalHistory(pool, member, b, '青训落选', 'academy:1');
    expect(rivalryViews(before, player).find((x) => x.leftId === member.id && x.origin === '青训落选')?.intensity).toBe('初生');
    const team = before.runtimeByClubId[a]!;
    team.fullRoster = team.fullRoster.filter((p) => p.id !== member.id);
    expect(rivalryViews(before, player).find((x) => x.leftId === member.id && x.origin === '青训落选')).toMatchObject({
      intensity: '沉寂',
      origin: '青训落选',
    });
  });

  it('requires a shared core in different seasons and evaluates individual honours independently', () => {
    const { pool, player, a } = recordedFinal();
    const results = (second: string[], majors = 2, mvps = 3) => {
      const titles: EliteTitle[] = Array.from({ length: 6 }, (_, i) => ({
        id: String(i),
        orgId: a,
        name: 'Test',
        season: i < 5 ? 1 : 2,
        major: i < majors,
        mvp: i < mvps ? 'A' : undefined,
        starters: (i < 5 ? ['A', 'B', 'C', 'D', 'E'] : second).map((id) => ({ id, name: id })),
      }));
      const world: WorldClubPool = { ...pool, chronicle: { rivalries: [], titles, recentIds: [] } };
      return historyViews(world, player);
    };
    for (const changed of [
      ['F', 'G', 'H', 'I', 'J'],
      ['A', 'B', 'H', 'I', 'J'],
    ]) {
      expect(results(changed).dynasties[0]?.label).toBe('争冠期');
    }
    const stable = results(['A', 'B', 'C', 'I', 'J']);
    expect(stable.dynasties[0]).toMatchObject({ label: '王朝', core: ['A', 'B', 'C'] });
    expect(stable.legends[0]).toMatchObject({ name: 'A', label: '名将', majors: 2, majorMvps: 2, score: 50 });
    const decorated = ['A', 'B', 'C', 'I', 'J'];
    expect(results(decorated, 4, 2).legends[0]?.label).toBe('名将');
    expect(results(decorated, 3, 3).legends[0]).toMatchObject({ label: '传奇', score: 61, majorMvps: 3 });
    expect(stable.legends.find((p) => p.name === 'B')?.label).toBe('名将');
  });
});
