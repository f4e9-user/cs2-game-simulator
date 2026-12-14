import { advanceWithinPlan } from './dailyCalendar.js';
import { cupDay, fixtureDay } from '../../../shared/matchDays.js';
import type { GameSession, PendingMatch } from '../types.js';
import { getTournament, stillInStage } from '../data/tournaments.js';
import { advanceWeek } from './calendar.js';
import { nowIso } from './utils.js';

export { cupDay };

// Planning and settlement must agree *before* any weekly effects run.
// A lost opening or winners' match still leaves another game this week.
export function anotherMatchThisWeek(p: PendingMatch | null | undefined, won: boolean) {
  if (!p?.resolveDay) return false;
  const t = getTournament(p.tournamentId);
  if (!t || (!won && !stillInStage(t, p.stageIndex, p.stageLosses, p.groupRound))) return false;
  if (!p.groupRound) {
    if (!won) return true;
    return t.bracket.length <= 2 ? p.stageIndex < t.bracket.length - 1 : p.stageIndex === 0 || p.stageIndex === 2;
  }
  switch (p.groupRound) {
    case 'opening':
    case 'losers':
      return true;
    case 'winners':
      return !won;
    case 'decider':
      return false;
    case 'knockout':
      return p.stageIndex < t.bracket.length - 1;
  }
}

export function bookingAfter(p: PendingMatch, won: boolean, round: PendingMatch['groupRound'], remaining: number) {
  if (!p.resolveDay) return;
  const count = getTournament(p.tournamentId)?.bracket.length;
  if (!count) return;
  const sameWeek = anotherMatchThisWeek(p, won);
  const date = sameWeek ? { year: p.resolveYear, week: p.resolveWeek } : advanceWeek(p.resolveYear, p.resolveWeek);
  return {
    ...date,
    currentDay: sameWeek ? p.resolveDay : 1,
    resolveDay: round ? fixtureDay(round, remaining) : cupDay(count, count - remaining - 1, !won),
  };
}

export function travelWindow(session: GameSession) {
  const p = session.player.pendingMatch;
  if (
    !p?.resolveDay ||
    session.status !== 'active' ||
    !session.currentEvent ||
    p.resolveYear !== session.player.year ||
    p.resolveWeek !== session.player.week ||
    (p.currentDay ?? 1) >= p.resolveDay
  )
    return;
  const id = session.currentEvent.id;
  if (
    id !== `tourney-injury-${p.tournamentId}-${p.stageIndex}` &&
    id !== `tournament-${p.tournamentId}--${p.stageIndex}` &&
    id !== `tournament-series-${p.tournamentId}-${p.stageIndex}-map-1`
  )
    return;
  return {
    from: p.currentDay ?? 1,
    to: p.resolveDay,
    key: [p.tournamentInstanceId, p.stageIndex, p.groupRound, p.resolveWeek, p.currentDay ?? 1].join(':'),
  };
}

// Empty days have no weekly effects. Both commands stop at the first game,
// never accept a date from the client, and invalidate stale requests.
export function moveToMatch(session: GameSession, key: string, step: 'day' | 'match'): GameSession {
  const window = travelWindow(session);
  const p = session.player.pendingMatch;
  if (!window || !p || window.key !== key || !['day', 'match'].includes(step))
    throw new Error('赛程已变化，请刷新后重试');
  const currentDay = step === 'day' ? window.from + 1 : window.to;
  // One recovery tick for each night. A direct jump has exactly the
  // same result as stepping through every day, including after a reload.
  const state = session.player.volatile;
  const fatigue = Math.max(0, state.fatigue - 3 * (currentDay - window.from));
  const dated = advanceWithinPlan(session, currentDay);
  return {
    ...dated,
    player: { ...dated.player, volatile: { ...state, fatigue }, pendingMatch: { ...p, currentDay } },
    updatedAt: nowIso(),
  };
}
