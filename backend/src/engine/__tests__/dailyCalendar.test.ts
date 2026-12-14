import { addAmateurSquad } from './amateurFixture.js';
import { chargeAmateurEntry } from '../amateur.js';
import { describe, expect, it } from 'vitest';
import { addPlans, dateAt, dateLabel, planDays, weekday } from '../../../../shared/calendar.js';
import { buildYearTournaments, getTournament } from '../../data/tournaments.js';
import { advanceWithinPlan, organiserPlans } from '../dailyCalendar.js';
import { endActionPhase, initPlayer, createSession, applyChoice } from '../gameEngine.js';
import { buildCalendarBlocks } from '../insights/calendarBlocks.js';
import { tickWorldClubRuntimes } from '../worldClubs.js';
import { createTournamentContext } from '../tournamentContext.js';
import { createTournamentInstance } from '../tournamentInstance.js';
import { resultWeekOffset } from '../calendar.js';
import { tournamentOpportunityStatus, tournamentSignupDate } from '../tournamentEligibility.js';

function game() {
  const s = createSession(initPlayer({
    name: '日历测试', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
  }), 714);
  addAmateurSquad(s);
  return s;
}

describe('calendar dates and weekly planning', () => {
  it('covers every Gregorian date once, including leap days and the year-end break', () => {
    let last = dateAt(1, 1, 0).getTime();
    for (let year = 1; year <= 8; year++) {
      for (let week = 1; week <= 52; week++) {
        for (let day = 1; day <= planDays(year, week); day++) {
          const today = dateAt(year, week, day).getTime();
          expect(today - last).toBe(86400000);
          last = today;
        }
      }
    }
    expect(dateLabel(3, 9, 4)).toBe('2028年2月29日');
    expect(weekday(1, 1)).toBe('周四');
    expect(addPlans(1, 52, 1)).toEqual({year: 2, week: 1});
  });

  it('publishes the opening on its date, keeps AP, and settles once for either navigation path', () => {
    const s = game();
    s.player.week = 3;
    s.player.round = 2;
    s.player.actionPoints = 45;
    s.player.qualificationSlots = { 'b-seed': 1 };
    const cup = getTournament('y1-b-02')!;
    const action = (session: typeof s) => buildCalendarBlocks(session, []).find(b => b.tournamentId === cup.id)?.action;
    expect(action(s)).toBe('preregister');
    expect(tournamentOpportunityStatus(s.player, cup, 0)).toBe('可预报名');
    const eve = advanceWithinPlan(s, cup.signupDay! - 1);
    expect(eve.weeklyNews?.some(n => n.eventId.startsWith('world-tournament-open:' + cup.id))).toBe(false);
    const open = advanceWithinPlan(eve, cup.signupDay!);
    expect(action(open)).toBe('signup');
    expect(tournamentOpportunityStatus(open.player, cup, 0)).toBe('可报名');
    expect(open.weeklyNews?.some(n => n.eventId.startsWith('world-tournament-open:' + cup.id))).toBe(true);
    expect(open.player).toMatchObject({ actionPoints: 45, round: 2, week: 3 });
    let stepped = open;
    for (let d = cup.signupDay! + 1; d <= 7; d++) stepped = advanceWithinPlan(JSON.parse(JSON.stringify(stepped)), d);
    const jump = endActionPhase(s).session;
    const walked = endActionPhase(stepped).session;
    expect(jump.weeklyNews?.map(n => n.eventId)).toEqual(walked.weeklyNews?.map(n => n.eventId));
    expect(jump.worldClubs?.tournamentSnapshots).toEqual(walked.worldClubs?.tournamentSnapshots);
    expect(jump.worldClubs?.media).toEqual(walked.worldClubs?.media);
    expect(jump.currentEvent?.id).toEqual(walked.currentEvent?.id);
    expect(jump.player).toEqual(walked.player);
    expect(jump.player.day).toBe(7);
    let cursor = jump;
    for (let i = 0; i < 10 && cursor.player.round === 2 && cursor.currentEvent; i++) {
      cursor = applyChoice(cursor, cursor.currentEvent.choices[0]!.id).session;
    }
    expect(cursor.player).toMatchObject({ day: 1, week: 4, round: 3 });
    expect(() => advanceWithinPlan(s, 8)).toThrow();
  });

  it.each(['cancelled', 'postponed'] as const)('publishes and enforces a %s event only after confirmation', kind => {
    const s = game();
    const target = (id: string) => organiserPlans(id, 1).find(change =>
      change.kind === kind && getTournament(change.id)?.qualificationTargets?.includes('b-seed'));
    const id = Array.from({length: 1024}, (_, i) => 'fixture:' + i).find(target)!;
    const plan = target(id)!;
    const t = getTournament(plan.id)!;
    const p = s.player;
    s.id = id;
    p.week = plan.week;
    p.round = p.week - 1;
    p.pendingMatch = {
      tournamentId: t.id, tier: t.tier, name: t.name, resolveWeek: plan.originalWeek + 2,
      resolveYear: 1, stageIndex: 0, currentDay: 1, resolveDay: t.firstDay,
      qualificationSlotUsed: 'b-seed', qualificationSlotOwner: 'player',
      qualificationSlotExpiresAt: { year: 2, week: 1 },
    };
    chargeAmateurEntry(p);
    const queued = p.amateur!.members[0]!;
    p.amateur!.notice = { memberId: queued.id, id: 'pending-departure', reason: 'study',
      message: '打完回学校', chance: 0, dueRound: p.round, leaving: true };
    s.activeTournamentInstance = createTournamentInstance(s, t, {playerEntry: true});
    p.tournamentContext = createTournamentContext(p, p.pendingMatch, t);
    const rumour = advanceWithinPlan(s, 2);
    expect(rumour.worldClubs!.media?.posts[0]?.kind).toBe('rumour');
    expect(getTournament(t.id, rumour.player)?.change).toBeUndefined();
    expect(rumour.player.pendingMatch).toEqual(p.pendingMatch);
    const confirmed = advanceWithinPlan(JSON.parse(JSON.stringify(rumour)), 4);
    const updated = advanceWithinPlan(confirmed, 7);
    const c = updated.player;
    const visible = getTournament(plan.id, c)!;
    expect(c.scheduleChanges).toEqual([plan]);
    expect(visible.change?.kind).toBe(kind);
    expect(getTournament(t.id)!.signupWeeks).toEqual([plan.originalWeek]);
    expect(buildYearTournaments(1, game().player).find(e => e.id === t.id)?.change).toBeUndefined();
    const reports = updated.weeklyNews!.filter(n => n.eventId.startsWith('calendar:' + plan.id));
    expect(reports.map(n => n.source?.day)).toEqual([2, 4, 5]);
    const posts = updated.worldClubs!.media!.posts.filter(post => post.id.startsWith('calendar:' + plan.id));
    expect(posts).toHaveLength(4);
    expect(posts[0]?.replyTo).toBe(posts[2]?.id);
    expect(posts[2]?.replyTo).toBe(posts[3]?.id);
    const fast = advanceWithinPlan(s, 7);
    expect(fast.player).toEqual(c);
    expect(fast.worldClubs?.media).toEqual(updated.worldClubs?.media);
    expect(c.stats.money).toBe(p.stats.money);
    expect(c.fame).toBe(p.fame);
    expect(c.stress).toBe(p.stress);
    expect(c.amateur?.funds).toBe(kind === 'cancelled' ? 10 : p.amateur!.funds);
    expect(p.amateur!.members).toHaveLength(4);
    if (kind === 'cancelled') {
      expect(c.amateur?.members).toHaveLength(3);
      expect(c.amateur?.vacancy?.memberId).toBe(queued.id);
      expect(updated.leaderboard?.find(row => row.isPlayer)?.players).not.toContain(queued.name);
      expect(c.pendingMatch).toBeNull();
      expect(c.tournamentContext).toBeUndefined();
      expect(updated.activeTournamentInstance).toBeNull();
      expect(c.qualificationSlots?.['b-seed']).toBe(1);
      expect(tournamentSignupDate(c, visible)).toBeNull();
    } else {
      expect(c.amateur?.members).toHaveLength(4);
      expect(c.amateur?.notice?.leaving).toBe(true);
      expect(c.pendingMatch?.amateurTravel).toEqual(p.pendingMatch?.amateurTravel);
      expect(c.pendingMatch?.resolveWeek).toBe(plan.newWeek! + 2);
      expect(c.tournamentContext?.resolveWeek).toBe(plan.newWeek! + 2);
      expect(updated.activeTournamentInstance?.starts?.week).toBe(plan.newWeek! + 2);
      expect(c.qualificationSlots?.['b-seed'] ?? 0).toBe(0);
    }
    // A background edition must neither crown a cancelled winner nor play twice.
    const calendar = { ...updated, player: { ...c, pendingMatch: null }, activeTournamentInstance: null };
    const finals = (week: number) => {
      const resultWeek = week + resultWeekOffset(t);
      const at = { ...calendar, player: { ...calendar.player, week: resultWeek, round: resultWeek - 1 } };
      return tickWorldClubRuntimes(at, resultWeek - 1).worldClubs!.tournamentSnapshots?.filter(x => x.tournamentId === t.id) ?? [];
    };
    expect(finals(plan.originalWeek)).toHaveLength(0);
    if (plan.newWeek) expect(finals(plan.newWeek)).toHaveLength(1);
  });
});
