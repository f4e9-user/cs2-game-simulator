import { addAmateurSquad } from './amateurFixture.js';
import { describe, expect, it } from 'vitest';
import { dateLabel, weekday } from '../../../../shared/calendar.js';
import { matchDateLabel } from '../../../../shared/matchDays.js';
import { getTournament } from '../../data/tournaments.js';
import { KvCache } from '../../storage/kv.js';
import { initPlayer, createSession } from '../gameEngine.js';
import { playerWorld } from '../clubPublic.js';
import { resultWeekOffset } from '../calendar.js';
import { tickWorldClubRuntimes } from '../worldClubs.js';
import { archiveReport, eventReport, flushReports, readReport } from '../tournamentReport.js';
import { createTournamentInstance, completeTournamentInstance, summarizeTournamentInstance } from '../tournamentInstance.js';
import { tournamentSignupDate } from '../tournamentEligibility.js';

function world() {
  return createSession(
    initPlayer({ name: '观察员', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '' }),
    837,
  );
}
describe('event reports', () => {
  it('files a December preregistration with the next year’s tournament', () => {
    const save = world();
    save.player = { ...save.player, week: 52, day: 5, round: 51 };
    const t = getTournament('y2-c-01')!;
    expect(tournamentSignupDate(save.player, t)).toEqual({ year: 2, week: 1 });
    addAmateurSquad(save);
    const draw = createTournamentInstance(save, t, { playerEntry: true });
    const sheet = eventReport(draw, t, save.player);
    expect(draw.season).toBe(2);
    expect(summarizeTournamentInstance(draw).season).toBe(2);
    expect(sheet).toMatchObject({ season: 2, starts: { year: 2, week: 3 } });
    expect(matchDateLabel(sheet.stages[0]!.matches[0]!, sheet, 0)).toBe('2027年1月21日 周四');
  });

  it.each(['y1-c-01', 'y1-c-03', 'y1-b-main-01'])('dates extra NPC rounds of %s no later than its result', (id) => {
    const save = world();
    const t = getTournament(id)!;
    const signup = t.signupWeeks === 'always' ? 1 : t.signupWeeks[0]!;
    const week = signup + resultWeekOffset(t);
    save.player = { ...save.player, week, day: 7, round: week - 1 };
    const settled = tickWorldClubRuntimes(save, week - 1, 'round');
    const sheet = settled.worldClubs!.reports!.recent.find(report => report.id === id)!;
    expect(sheet.stages.length).toBeGreaterThan(t.bracket.length);
    sheet.stages.forEach((stage, i) => {
      const day = 7 - (sheet.stages.length - i - 1);
      expect(matchDateLabel(stage.matches[0]!, sheet, i)).toBe(dateLabel(1, week, day) + ' ' + weekday(1, week, day));
    });
  });

  it('dates all group waves and the next plan’s playoffs across New Year', () => {
    const save = world();
    const t = getTournament('y1-major-01')!;
    const draw = completeTournamentInstance(createTournamentInstance(save, t), false);
    draw.starts = { year: 1, week: 52 };
    const sheet = eventReport(draw, t, save.player);
    const date = (index: number) => matchDateLabel(sheet.stages[index]!.matches[0]!, sheet, index);
    expect(date(0)).toBe('2026年12月25日 周五');
    expect(date(2)).toBe('2027年1月1日 周五');
    expect(date(5)).toBe('2027年1月7日 周四');
    delete sheet.starts;
    expect(date(0)).toBe('');
  });

  it('keeps a four-stage cup rematch on its own date', () => {
    const save = world();
    const t = getTournament('y1-a-01')!;
    const draw = completeTournamentInstance(createTournamentInstance(save, t), false);
    draw.starts = { year: 1, week: 1 };
    const sheet = eventReport(draw, t, save.player);
    const matches = sheet.stages[1]!.matches;
    const retry = { ...matches[0]!, playerMatch: true };
    const first = { ...retry, id: retry.id + ':attempt-1' };
    matches.unshift(first);
    expect(matchDateLabel(first, sheet, 1)).toBe('2026年1月4日 周日');
    expect(matchDateLabel(retry, sheet, 1)).toBe('2026年1月6日 周二');
    expect(matchDateLabel(sheet.stages[2]!.matches[0]!, sheet, 2)).toBe('2026年1月12日 周一');
    expect(matchDateLabel(sheet.stages[3]!.matches[0]!, sheet, 3)).toBe('2026年1月14日 周三');
  });

  it('stores completed public sheets once and scopes reads to the save that earned them', async () => {
    const save = world();
    const pool = save.worldClubs!;
    const store = new Map<string, string>();
    const kv = new KvCache({
      put: async (k: string, s: string) => {
        store.set(k, s);
      },
      get: async (k: string) => JSON.parse(store.get(k) ?? 'null'),
    } as unknown as KVNamespace);
    for (const id of ['y1-major-01', 'y1-s-main-02']) {
      const t = getTournament(id)!;
      const draw = completeTournamentInstance(createTournamentInstance(save, t), false);
      pool.reports = archiveReport(pool, draw, t, save.player);
      expect(archiveReport(pool, draw, t, save.player)).toBe(pool.reports);
    }
    const saved = await flushReports(kv, save);
    expect(store.size).toBe(2);
    expect(saved.worldClubs?.reports?.recent).toHaveLength(1);
    expect(await flushReports(kv, saved)).toBe(saved);
    expect(playerWorld(saved.worldClubs!)).not.toHaveProperty('reports');
    const sheet = await readReport(kv, saved, 'y1-major-01');
    expect(sheet?.stages.flatMap((s) => s.matches)).toHaveLength(55);
    expect(sheet?.lines).toHaveLength(550);
    expect(JSON.stringify(sheet)).not.toMatch(
      /"(drawSeed|majorStrength|business|salary|potential|skill|teamRosters)"/,
    );
    expect(await readReport(kv, { ...saved, id: 'other' }, 'y1-major-01')).toBeNull();
    expect(await readReport(kv, saved, 'not-a-cup')).toBeUndefined();
  });
  it('shows just the played portion of a series without awarding a winner or counting it twice', () => {
    const save = world(),
      t = getTournament('y1-s-main-01')!;
    addAmateurSquad(save);
    const draw = createTournamentInstance(save, t, { playerEntry: true });
    const preview = eventReport(draw, t, save.player);
    const game = preview.stages[0]!.matches.find((m) => m.playerMatch)!;
    const live = eventReport(draw, t, save.player, {
      tournamentId: t.id,
      stageIndex: 0,
      seriesType: 'bo3',
      playerMapWins: 1,
      opponentMapWins: 0,
      mapPool: game.veto!.maps,
      maps: [
        {
          mapNumber: 1,
          mapName: game.veto!.maps[0]!,
          won: true,
          teamScore: 13,
          enemyScore: 10,
          kills: 15,
          assists: 5,
          deaths: 9,
          headshotRate: 0.5,
          rating: 1.15,
        },
      ],
    });
    expect(live.stages[0]?.matches.find((m) => m.id === game.id)).toMatchObject({
      score: '1-0',
      completed: false,
      maps: [{ scoreA: 13, scoreB: 10 }],
    });
    expect(live.lines).toEqual([]);
    expect(game.maps).toBeUndefined();
  });
});
