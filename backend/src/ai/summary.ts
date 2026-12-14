import type { Player, RoundResult } from '../types.js';

// A series records maps and breaks as well as its final result. Only the final
// result represents a completed match; older single-result matches have no kind.
export function isFinishedMatch(result: RoundResult): boolean {
  return result.eventType === 'match' && result.choiceId !== 'forfeit-injury'
    && (!result.seriesStepKind || result.seriesStepKind === 'final');
}

// Bound the entire model call, including response decoding and logging. A
// timeout in either story must never block the other or the career record.
export async function withRetirementTimeout(write: () => Promise<string | null>): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      write(),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), 10_000); }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function careerSummaryFacts(player: Player, history: RoundResult[]) {
  const events = history.filter((result) => result.eventType !== 'match');
  const matches = history.filter(isFinishedMatch);
  const eventSuccesses = events.filter((result) => result.success).length;
  const matchWins = matches.filter((result) => result.success).length;
  return {
    rounds: player.round,
    eventCount: events.length,
    eventSuccesses,
    eventSuccessRate: events.length ? Math.round(eventSuccesses / events.length * 100) : null,
    matchCount: matches.length,
    matchWins,
    matchLosses: matches.length - matchWins,
    matchWinRate: matches.length ? Math.round(matchWins / matches.length * 100) : null,
  };
}
