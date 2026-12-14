import type { PendingMatch, TournamentInstanceMatch } from './game.js';
import type { TournamentReport } from './tournamentReport.js';
import { addPlans, dateLabel, weekday } from './calendar.js';

export const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
export const groupRoundNames = {
  opening: '首轮',
  winners: '胜者组',
  losers: '败者组',
  decider: '决胜战',
  knockout: '淘汰赛',
};
export function fixtureDay(round: PendingMatch['groupRound'], remainingStages: number) {
  if (round === 'opening') return 2;
  if (round === 'winners' || round === 'losers') return 3;
  if (round === 'decider') return 5;
  return 7 - 2 * remainingStages;
}

// Short cups share one plan. Four-stage qualifiers play the last two
// stages in the next plan, leaving time for a group-stage second chance.
export function cupDay(count: number, index: number, retry = false, bracketLength = count) {
  if (bracketLength <= 2) return 7 - (count - index - 1);
  return [2, retry ? 6 : 4, 5, 7][index];
}

export function matchDateLabel(
  match: TournamentInstanceMatch,
  sheet: Pick<TournamentReport, 'starts' | 'format' | 'stages' | 'bracketLength'>,
  index: number,
) {
  if (!sheet.starts) return '';
  const { starts, format, stages, bracketLength = sheet.stages.length } = sheet;
  // All GSL group waves share one plan, even when the draw has two group stages.
  // A short cup's extra NPC rounds stay in the same plan as its final.
  const nextPlan = format === 'gsl' ? !match.groupRound : bracketLength > 2 && index >= 2;
  const { year, week } = addPlans(starts.year, starts.week, nextPlan ? 1 : 0);
  const retry = match.playerMatch && stages[index]?.matches.some(m => m.id.startsWith(match.id + ':attempt-'));
  const day = format === 'gsl'
    ? fixtureDay(match.groupRound, stages.length - index - 1)
    : cupDay(stages.length, index, retry, bracketLength);
  if (!day) return '';
  return dateLabel(year, week, day) + ' ' + weekday(year, week, day);
}
