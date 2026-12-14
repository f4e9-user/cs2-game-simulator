import { PLANS_PER_YEAR, dateAt } from '../../../shared/calendar.js';
export function advanceWeek(year: number, week: number): { year: number; week: number } {
  const WEEKS = PLANS_PER_YEAR;
  if (week >= WEEKS) return { year: year + 1, week: 1 };
  return { year, week: week + 1 };
}

export function weekToMonth(week: number, year = 1): number {
  return dateAt(year, Math.max(1, Math.min(week, PLANS_PER_YEAR))).getUTCMonth() + 1;
}

// Signup, preparation, and either one finals weekend or groups plus playoffs.
export function resultWeekOffset(t: Pick<import('../data/tournaments.js').Tournament, 'tier' | 'bracket'>) {
  return t.bracket.length > 2 ? 3 : 2;
}
