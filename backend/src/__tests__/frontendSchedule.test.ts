import { addAmateurSquad } from '../engine/__tests__/amateurFixture.js';
import { describe, expect, it } from 'vitest';
import {
  ENTRY_SOURCE, INSTANCE_STATUS, qualificationLabel, scheduleTier,
  signupControl, signupTiming, tournamentFallback,
} from '../../../frontend/src/components/scheduleCalendar';
import { createSession, initPlayer } from '../engine/gameEngine.js';
import { buildCalendarBlocks } from '../engine/insights/calendarBlocks.js';
import { buildSessionPayload } from '../engine/insights/index.js';

function rookieCalendar() {
  const player = initPlayer({
    name: 'Calendar',
    traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
    backgroundId: '',
  });
  return createSession({ ...player, week: 2, year: 1 }, 1234);
}

describe('schedule calendar', () => {
  it('resolves previous seasons by tournament id for legacy results without changing the save', () => {
    const session = rookieCalendar();
    session.player.year = 2;
    session.tournamentHistory = [
      { id: 'academy', tournamentId: 'y1-b-01', season: 1 },
      { id: 'rookie', tournamentId: 'y1-c-02', season: 1 },
      { id: 'existing', tournamentId: 'y1-c-01', season: 1, tournamentName: 'Legacy Rookie Night' },
      { id: 'unavailable', tournamentId: 'y1-c-99', season: 1 },
    ];
    const response = buildSessionPayload(session, { phase: 'action' as const });
    expect(response.tournamentHistory?.map((summary) => summary.tournamentName)).toEqual([
      'Academy League Season 1', 'Community Open Hangzhou 2026', 'Legacy Rookie Night', undefined,
    ]);
    expect(session.tournamentHistory[0]).not.toHaveProperty('tournamentName');
    expect(session.tournamentHistory[1]).not.toHaveProperty('tournamentName');
  });

  it('explains the signup and first match dates for early entries and at year boundaries', () => {
    const session = rookieCalendar();
    const solo = buildCalendarBlocks(session, []).find(block => block.tournamentId === 'y1-c-02')!;
    expect(signupControl(solo, undefined, true)).toEqual({ status: '需组建五人队' });
    addAmateurSquad(session);
    const open = buildCalendarBlocks(session, []).find((block) => block.tournamentId === 'y1-c-02')!;
    expect(signupTiming(open.year, open.week, open.day, open.firstDay)).toBe('1月25日至1月28日报名 · 2月11日首战');
    expect(signupControl(open, undefined, true)).toEqual({ status: '可预报名', label: '预报名' });
    expect(signupControl(open, undefined, false)).toEqual({ status: '仅行动阶段可报' });
    expect(signupTiming(1, 51)).toBe('12月17日至12月23日报名 · 2027年1月1日首战');
    expect(signupTiming(2, 52)).toBe('12月24日至12月30日报名 · 2028年1月8日首战');
  });

  it('leaves the final playable start open and disables later draws in the calendar and list', () => {
    const session = rookieCalendar();
    Object.assign(session.player, {
      stage: 'pro', year: 12, legacySeasons: 11, week: 46, day: 5, round: 573, fame: 100,
      team: { clubId: 'club-neon-dynasty', tier: 'top', teamStatus: 'starter' },
    });
    const blocks = buildCalendarBlocks(session, [], 200);
    expect([...new Set(blocks.map((block) => block.week))]).toEqual([46, 47, 48]);
    const control = (id: string) => signupControl(blocks.find((block) => block.tournamentId === id)!, undefined, true);
    expect(control('y12-s-main-09')).toEqual({ status: '可报名', label: '报名' });
    expect(control('y12-s-main-10')).toEqual({ status: '首战在退役后' });
    expect(control('y12-major-02')).toEqual({ status: '首战在退役后' });
  });

  it('does not advertise another signup or lose the qualification reason when a match is pending', () => {
    const session = rookieCalendar();
    addAmateurSquad(session);
    session.player.pendingMatch = {
      tournamentId: 'y1-c-02', tier: 'c', name: 'Community Open Hangzhou',
      resolveYear: 1, resolveWeek: 6, stageIndex: 0,
    };
    const blocks = buildCalendarBlocks(session, []);
    const eligible = blocks.find((block) => block.tournamentId === 'y1-c-03')!;
    const locked = blocks.find((block) => block.status.includes('缺B'))!;
    const match = blocks.find((block) => block.kind === 'match')!;
    expect(signupControl(eligible, 'y1-c-02', true)).toEqual({ status: '已有赛程' });
    expect(signupControl(locked, 'y1-c-02', true)).toEqual({ status: locked.status });
    expect(signupControl(match, 'y1-c-02', true)).toEqual({ status: '比赛周' });
    expect(match.week).toBe(6);
  });

  it('replaces internal tournament ids, entry sources, tiers and ticket keys with readable labels', () => {
    expect(tournamentFallback('y1-c-02', 1)).toBe('2026 年 · C 级赛事');
    expect(INSTANCE_STATUS.drawn).toBe('已抽签');
    expect(ENTRY_SOURCE.regional).toBe('地区名额');
    expect(scheduleTier('c')).toBe('C 级');
    expect(scheduleTier('S 级预选')).toBe('S 级预选');
    expect(qualificationLabel('b-seed')).toBe('B 级种子资格');
    expect(qualificationLabel('pgl-closed')).toBe('PGL 封闭预选门票');
  });
});
