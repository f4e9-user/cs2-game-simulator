/** Seasons use the Gregorian calendar in UTC. A plan begins every seven days
 * from Jan 1; the final 1–2 days are the year-end break, with no extra AP. */
export const FIRST_SEASON_YEAR = 2026;
export const PLANS_PER_YEAR = 52;
export const LEGACY_PLANS_PER_YEAR = 48;
export type SeasonClock = { legacySeasons?: number };
const DAY = 86_400_000;
export type GameDate = {year: number; week: number; day?: number};

export const calendarYear = (year: number) => FIRST_SEASON_YEAR + year - 1;

export function planDays(year: number, week: number) {
  if (week !== PLANS_PER_YEAR) return 7;
  const y = calendarYear(year);
  return (Date.UTC(y + 1, 0, 1) - Date.UTC(y, 0, 1)) / DAY - (week - 1) * 7;
}

export function addPlans(year: number, week: number, offset: number) {
  const index = (year - 1) * PLANS_PER_YEAR + week - 1 + offset;
  return { year: 1 + Math.floor(index / PLANS_PER_YEAR), week: 1 + index % PLANS_PER_YEAR };
}

export function dateAt(year: number, week: number, day = 1) {
  return new Date(Date.UTC(calendarYear(year), 0, (week - 1) * 7 + day));
}

export function shortDate(year: number, week: number, day = 1) {
  const d = dateAt(year, week, day);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}

export function dateLabel(year: number, week: number, day = 1) {
  const d = dateAt(year, week, day);
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}

export function weekday(year: number, week: number, day = 1) {
  return '周' + '日一二三四五六'[dateAt(year, week, day).getUTCDay()];
}

export function playerDate(p: GameDate) {
  return dateLabel(p.year, p.week, p.day);
}

// Completed plans stay continuous across upgrades, including outstanding loans,
// contracts and immutable history pages. Only full pre-upgrade seasons were short.
export function seasonStart(season: number, clock?: SeasonClock) {
  const completed = Math.max(0, season - 1);
  const legacy = Math.min(clock?.legacySeasons ?? 0, completed);
  return legacy * LEGACY_PLANS_PER_YEAR + (completed - legacy) * PLANS_PER_YEAR;
}

export function roundPoint(round: number, clock?: SeasonClock) {
  const legacy = clock?.legacySeasons ?? 0;
  const index = Math.max(0, round - 1);
  if (index < legacy * LEGACY_PLANS_PER_YEAR) {
    return { year: 1 + Math.floor(index / LEGACY_PLANS_PER_YEAR), week: 1 + index % LEGACY_PLANS_PER_YEAR };
  }
  return addPlans(legacy + 1, 1, index - legacy * LEGACY_PLANS_PER_YEAR);
}

export function roundDate(round: number, end = false, clock?: SeasonClock) {
  const {year, week} = roundPoint(round, clock);
  return dateLabel(year, week, end ? planDays(year, week) : 1);
}

export interface ScheduleChange extends GameDate {
  id: string;
  kind: 'cancelled' | 'postponed';
  reason: string;
  originalWeek: number;
  newWeek?: number;
}
