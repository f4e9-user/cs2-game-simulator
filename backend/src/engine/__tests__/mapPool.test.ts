import { describe, expect, it } from 'vitest';
import { MAP_POOL, type MapProfile } from '../../../../shared/mapPool.js';
import type { TournamentInstance, TournamentInstanceMatch } from '../../types.js';
import { buildMapProfile, mapAdvantage, mapProfileFor, planMapVeto, simulateMapSeries } from '../mapPool.js';
import { initPlayer } from '../player.js';
import { createSession } from '../session.js';
import { previewClubRuntime } from '../worldClubs.js';

function profile(preparation = 70, adaptation = 70): MapProfile {
  return {
    coach: { name: '白川', style: '赛前研究', preparation, adaptation },
    proficiency: Object.fromEntries(MAP_POOL.map((map) => [map, 60])),
  };
}

function draw(a = profile(), b = profile()): TournamentInstance {
  return {
    id: 'major:1',
    season: 1,
    tournamentId: 'y1-major-01',
    status: 'drawn',
    drawSeed: 71,
    teams: [
      { clubId: 'a', source: 'invite', seed: 1, mapProfile: a },
      { clubId: 'b', source: 'invite', seed: 2, mapProfile: b },
    ],
    stages: [],
  };
}

function match(seriesType: TournamentInstanceMatch['seriesType']): TournamentInstanceMatch {
  return { id: 'final:1', roundId: 'final', teamAClubId: 'a', teamBClubId: 'b', seriesType, completed: false };
}

describe('coach and map pool snapshots', () => {
  it('keeps a club coach across seasons and changes practice with starters, not the bench', () => {
    const session = createSession(
      initPlayer({
        name: '青锋',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
        backgroundId: '',
      }),
      104,
    );
    const clubId = 'club-cyber-academy';
    const roster = previewClubRuntime(session, clubId).fullRoster;
    const before = buildMapProfile(session, clubId, roster);
    expect(before.coach.name).toBeTruthy();
    expect(Object.keys(before.proficiency).sort()).toEqual([...MAP_POOL].sort());
    const values = Object.values(before.proficiency);
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(15);
    const recruit = { ...roster.find((p) => p.status === 'starter')!, id: 'new-starter' };
    expect(buildMapProfile(session, clubId, [...roster, { ...recruit, status: 'bench' }])).toEqual(before);
    const changed = buildMapProfile(
      session,
      clubId,
      roster.map((p) => (p.status === 'starter' ? { ...p, id: 'new:' + p.id } : p)),
    );
    expect(changed.coach).toEqual(before.coach);
    expect(changed.proficiency).not.toEqual(before.proficiency);
    session.player.year++;
    expect(buildMapProfile(session, clubId, roster).coach).toEqual(before.coach);
    expect(mapProfileFor(draw(before), 'a')).toEqual(before);
    const old = draw();
    delete old.teams[0]!.mapProfile;
    expect(mapProfileFor(old, 'a')).toEqual(mapProfileFor({ ...old, drawSeed: 99 }, 'a'));
    expect(old.teams[0]!.mapProfile).toBeUndefined();
  });

  it('bans enemy specialties and picks favorable maps in either fixture order', () => {
    const a = profile(100),
      b = profile(100);
    Object.assign(a.proficiency, { Nuke: 96, Inferno: 85 });
    Object.assign(b.proficiency, { Mirage: 96, Ancient: 85 });
    const field = draw(a, b);
    const veto = planMapVeto(field, match('bo3'));
    expect(veto.steps).toEqual(
      expect.arrayContaining([
        { clubId: 'a', action: 'ban', mapName: 'Mirage' },
        { clubId: 'b', action: 'ban', mapName: 'Nuke' },
        { clubId: 'a', action: 'pick', mapName: 'Inferno' },
        { clubId: 'b', action: 'pick', mapName: 'Ancient' },
      ]),
    );
    expect(planMapVeto(field, { ...match('bo3'), teamAClubId: 'b', teamBClubId: 'a' })).toEqual(veto);
    expect(mapAdvantage(a, b, 'Nuke', 0)).toBeGreaterThan(0);
    expect(mapAdvantage(a, b, 'Nuke', 0)).toBe(-mapAdvantage(b, a, 'Nuke', 0));
    const veteran = profile(70, 96);
    expect(mapAdvantage(veteran, b, 'Overpass', 3)).toBeGreaterThan(mapAdvantage(veteran, b, 'Overpass', 0));
  });

  it.each([
    ['bo1', 1],
    ['bo3', 2],
    ['bo5', 3],
  ] as const)('%s plays legal maps only until clinched', (format, target) => {
    const field = draw();
    const fixture = match(format);
    const result = simulateMapSeries(field, fixture, 12, 12);
    expect(simulateMapSeries(field, fixture, 12, 12)).toEqual(result);
    expect(result.veto).toEqual(planMapVeto(field, fixture));
    expect(result.veto.steps.map((s) => s.mapName).sort()).toEqual([...MAP_POOL].sort());
    expect(result.veto.maps).toHaveLength(2 * target - 1);
    expect(result.veto.steps.at(-1)).toEqual({ action: 'decider', mapName: result.veto.maps.at(-1) });
    const scores = new Set<string>();
    let extraTime = false;
    for (let i = 0; i < 100; i++) {
      field.drawSeed = i;
      const { score, maps, veto, winnerClubId } = simulateMapSeries(field, fixture, 12, 12);
      scores.add(score);
      expect(maps.map((m) => m.mapName)).toEqual(veto.maps.slice(0, maps.length));
      let a = 0,
        b = 0;
      for (const map of maps) {
        expect(Math.max(a, b)).toBeLessThan(target);
        const high = Math.max(map.scoreA, map.scoreB),
          low = Math.min(map.scoreA, map.scoreB);
        expect(high).toBeGreaterThanOrEqual(13);
        expect((high - 13) % 3).toBe(0);
        expect(low).toBeLessThanOrEqual(high - 2);
        if (high > 13) {
          expect(low).toBeGreaterThanOrEqual(high - 4);
          extraTime = true;
        }
        if (map.scoreA > map.scoreB) a++;
        else b++;
      }
      expect(Math.max(a, b)).toBe(target);
      expect(winnerClubId).toBe(a > b ? 'a' : 'b');
      expect(score).toBe(`${a}-${b}`);
    }
    expect(extraTime).toBe(true);
    expect(scores.size).toBe(2 * target);
  });

  it('favors the better roster in longer series, without predetermining upsets or coaching outcomes', () => {
    const winRate = (field: TournamentInstance, format: TournamentInstanceMatch['seriesType'], gap: number) => {
      const fixture = match(format);
      let wins = 0;
      for (let i = 0; i < 1200; i++) {
        field.drawSeed = i;
        if (simulateMapSeries(field, fixture, 12 + gap, 12).winnerClubId === 'a') wins++;
      }
      return wins / 1200;
    };
    const even = winRate(draw(), 'bo3', 0);
    expect(even).toBeGreaterThan(0.45);
    expect(even).toBeLessThan(0.55);
    const single = winRate(draw(), 'bo1', 4);
    const long = winRate(draw(), 'bo5', 4);
    expect(single).toBeGreaterThan(0.65);
    expect(long).toBeGreaterThan(single + 0.07);
    expect(long).toBeLessThan(0.97);
    expect(winRate(draw(profile(90, 90), profile(45, 45)), 'bo3', 0)).toBeGreaterThan(even + 0.04);
  });
});
