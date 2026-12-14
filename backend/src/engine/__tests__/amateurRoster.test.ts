import { describe, expect, it } from 'vitest';
import {
  amateurLife, amateurRecruits, contributors, hasAmateurLineup, type AmateurReason,
} from '../../../../shared/amateur.js';
import { getTournament } from '../../data/tournaments.js';
import type { GameSession, RoundResult } from '../../types.js';
import { applyAmateurCommand, recordAmateurMatch, settleAmateur } from '../amateur.js';
import { finishDeferredDeparture } from '../amateurRoster.js';
import { scoutingClub } from '../amateurScouting.js';
import { createSession, initPlayer } from '../gameEngine.js';
import { amateurEntryBlock } from '../tournamentEligibility.js';
import { createTournamentInstance } from '../tournamentInstance.js';
import { addAmateurSquad } from './amateurFixture.js';

function fixture(reason: AmateurReason = 'study') {
  const s = createSession(initPlayer({
    name: '晚风', traitIds: ['aim-god', 'ice-cold', 'tactical-mind'], backgroundId: '', originRegion: '中国',
  }), 817);
  s.id = 'scouting-fixture';
  const a = addAmateurSquad(s);
  const m = a.members[0]!;
  a.matches = 4;
  a.wins = 3;
  a.titles = 1;
  s.player.round = 8;
  s.player.week = 9;
  s.player.actionPoints = 100;
  a.notice = { memberId: m.id, id: 'ask', reason, dueRound: 10, chance: 100, message: '最近有困难。' };
  if (reason === 'poach') {
    m.stats = { agility: 8, intelligence: 8, mentality: 8, constitution: 8, experience: 5 };
    m.age = 20;
    a.notice.offer = scoutingClub(s, m);
    expect(a.notice.offer).toBeDefined();
  }
  return { s, a, m };
}

function reply(s: GameSession, action: 'retain' | 'release') {
  return applyAmateurCommand(s, { action, round: s.player.round, squadId: s.player.amateur!.id, noticeId: 'ask' });
}

function step(s: GameSession) {
  const next = { ...s, player: { ...s.player, round: s.player.round + 1, week: s.player.week + 1 } };
  const result = { passiveEffects: [] } as unknown as RoundResult;
  settleAmateur(s, next, result);
  return next;
}

describe('amateur teammates have lives outside the game', () => {
  it.each(['family', 'study', 'work'] as const)('raises %s concerns from individual pressure and keeps the same decision on reload', reason => {
    const { s, a, m } = fixture();
    a.notice = undefined;
    a.wins = a.matches = a.titles = 0;
    m.age = reason === 'work' ? 24 : 18;
    a.lives = Object.fromEntries(a.members.map(n => [n.id, {
      occupation: n.age <= 18 ? 'study' : 'work',
      financial: n === m && reason === 'family' ? 100 : 0,
      schedule: n === m && reason !== 'family' ? 100 : 0,
    }]));
    // Sample alternative start dates, not successive weeks with a shrinking wallet.
    for (let round = 3; round <= 48; round++) {
      const state = { ...s, player: { ...s.player, round, week: round + 1 } };
      const notice = step(state).player.amateur?.notice;
      if (!notice) continue;
      expect(notice).toMatchObject({ reason, memberId: m.id, dueRound: round + 3 });
      expect(step(JSON.parse(JSON.stringify(state))).player.amateur?.notice).toEqual(notice);
      expect(a.notice).toBeUndefined();
      return;
    }
    throw new Error('No teammate raised a concern under sustained maximum pressure');
  });

  it.each(['study', 'work'] as const)('honours the %s accommodation and resumes normal practice after it', reason => {
    const { s, a } = fixture(reason);
    const weeks = reason === 'study' ? 2 : 3;
    expect(amateurEntryBlock(s.player, getTournament('y1-c-01')!)).toBe('队友准备离队');
    let kept = reply(s, 'retain');
    expect(kept.player.actionPoints).toBe(90);
    expect(kept.player.amateur?.notice).toBeUndefined();
    expect(kept.player.amateur?.funds).toBe(a.funds);
    expect(() => reply(kept, 'retain')).toThrow();
    for (let i = 0; i < weeks; i++) kept = step(kept);
    expect(kept.player.amateur?.cohesion).toBe(a.cohesion);
    expect(step(kept).player.amateur?.cohesion).toBe(a.cohesion + 1);
  });

  it('exempts the financially strained teammate, tracks the others and pays relief only when accepted', () => {
    const { s, a, m } = fixture('family');
    const topUp = applyAmateurCommand(s, { round: 8, action: 'contribute', squadId: a.id });
    expect(topUp.player.amateur?.funds).toBe(14);
    expect(amateurLife(m, topUp.player.amateur)).toEqual(amateurLife(m, a));
    const other = a.members[1]!;
    expect(amateurLife(other, topUp.player.amateur).financial).toBeGreaterThan(amateurLife(other, a).financial);
    const retained = reply(topUp, 'retain');
    expect(retained.player.amateur?.funds).toBe(13);
    expect(retained.player.stats.money).toBe(s.player.stats.money - 1);
    const helped = reply(s, 'retain');
    expect(contributors(helped.player.amateur!)).toBe(4);
    const collected = applyAmateurCommand(helped, { round: 8, action: 'contribute', squadId: a.id });
    expect(collected.player.amateur?.funds).toBe(retained.player.amateur?.funds);
    expect(amateurLife(m, collected.player.amateur)).toEqual(amateurLife(m, helped.player.amateur));
    a.notice!.chance = 0;
    const left = reply(s, 'retain');
    expect(left.player.amateur?.funds).toBe(a.funds);
    expect(left.player.amateur?.vacancy?.memberId).toBe(m.id);
    expect(left.player.amateur?.log[0]).toContain('挽留未果');
    expect(left.player.amateur?.log).toHaveLength(a.log.length + 1);
    expect(left.worldClubs?.media?.posts[0]?.text).not.toMatch(/家里|开支|经济|补助/);
    a.funds = 0;
    expect(() => reply(s, 'retain')).toThrow(/队费/);
  });

  it('keeps a locked lineup through the last map, then honours a paid trial exactly once', () => {
    const { s, a, m } = fixture('poach');
    const offer = a.notice!.offer!;
    s.player.pendingMatch = { tournamentId: 'y1-c-02', tier: 'c', name: '公开赛', resolveYear: 1, resolveWeek: 12, stageIndex: 0 };
    const waiting = reply(s, 'release');
    expect(waiting.player.amateur?.notice?.leaving).toBe(true);
    expect(hasAmateurLineup(waiting.player)).toBe(true);
    expect(() => reply(waiting, 'retain')).toThrow();
    const saved = JSON.parse(JSON.stringify(step(waiting))) as GameSession;
    expect(finishDeferredDeparture(saved)).toBeUndefined();
    saved.player.pendingMatch = null;
    expect(finishDeferredDeparture(saved)).toContain(offer.name);
    expect(finishDeferredDeparture(saved)).toBeUndefined();
    expect(saved.worldClubs?.runtimeByClubId[offer.clubId]?.paidTrial).toMatchObject({ id: m.id, status: 'trial' });
    expect(saved.transferHistory?.filter(t => t.playerId === m.id)).toHaveLength(1);
    expect(saved.player.amateur?.members.some(n => n.id === m.id)).toBe(false);
    expect(saved.worldClubs?.media?.posts[0]?.text).toContain(offer.name);
  });

  it('keeps the teammate if the recruiting organisation has gone away', () => {
    const { s, a } = fixture('poach');
    a.notice!.offer!.orgId = 'closed';
    const next = reply(s, 'release');
    expect(hasAmateurLineup(next.player)).toBe(true);
    expect(next.player.amateur?.notice).toBeUndefined();
    expect(next.player.amateur?.log[0]).toContain('名额有变');
  });

  it('leaves on an unanswered deadline, blocks entry and only accepts a matching replacement', () => {
    const { s, a, m } = fixture();
    s.player.qualificationSlots = { 'b-seed': 1 };
    s.player.teamQualificationSlots = { 'a-main': 1 };
    const away = step(step(s));
    expect(away.player.qualificationSlots).toEqual({ 'b-seed': 1 });
    expect(away.player.teamQualificationSlots).toEqual({});
    expect(away.player.amateur?.members).toHaveLength(3);
    expect(contributors(away.player.amateur!)).toBe(4);
    const cup = getTournament('y1-c-02')!;
    expect(amateurEntryBlock(away.player, cup)).toBe('阵容缺人');
    expect(() => createTournamentInstance(away, cup, { playerEntry: true })).toThrow();
    const options = amateurRecruits(away.player);
    expect(options).toHaveLength(2);
    expect(options).toEqual(amateurRecruits(JSON.parse(JSON.stringify(away.player))));
    expect(options.every(n => n.role === m.role && !a.members.some(t => t.id === n.id || t.name === n.name))).toBe(true);
    const recruit = (state: GameSession, memberId: string) =>
      applyAmateurCommand(state, { round: state.player.round, action: 'recruit', squadId: a.id, memberId });
    expect(() => recruit(away, m.id)).toThrow();
    const next = recruit(away, options[0]!.id);
    expect(() => recruit(next, options[1]!.id)).toThrow();
    expect(next.player.amateur?.funds).toBe(away.player.amateur?.funds);
    expect(next.player.amateur?.id).toBe(a.id);
    expect(next.player.amateur?.cohesion).toBeLessThan(a.cohesion);
    expect(hasAmateurLineup(next.player)).toBe(true);
    expect(createTournamentInstance(next, cup, { playerEntry: true }).registeredTeammates?.map(t => t.id)).toContain(options[0]!.id);
  });

  it('pauses a decision during a forced match week or injury', () => {
    const { s } = fixture();
    s.player.restRounds = 1;
    const resting = step(s);
    expect(resting.player.amateur?.notice?.dueRound).toBe(11);
    resting.player.restRounds = 0;
    resting.player.pendingMatch = { tournamentId: 'y1-c-02', tier: 'c', name: '公开赛', resolveYear: 1, resolveWeek: 10, stageIndex: 0 };
    expect(step(resting).player.amateur?.notice?.dueRound).toBe(12);
  });

  it('applies absence only once and winnings relieve financial pressure', () => {
    const { a, m } = fixture();
    const booking = { tournamentId: 'y1-c-02', tier: 'c', name: '公开赛', resolveYear: 1, resolveWeek: 12, stageIndex: 0,
      amateurTravel: { kind: 'international' as const, destination: '杭州', nights: 2, entry: 1, transport: 6, lodging: 2, total: 9 } };
    const first = recordAmateurMatch(a, true, false, undefined, { teamPrize: 5, booking, round: 8 });
    const last = recordAmateurMatch(first, false, true, undefined, { round: 8, booking: { ...booking, participationRecorded: true } });
    expect(amateurLife(m, first).schedule).toBeGreaterThan(amateurLife(m, a).schedule);
    expect(amateurLife(m, first).financial).toBeLessThan(amateurLife(m, a).financial);
    expect(amateurLife(m, last)).toEqual(amateurLife(m, first));
  });
});
