import type { GameSession, RoundResult } from '../types.js';
import { getTournament } from '../data/tournaments.js';

// A map and a post-match interview both share playedRound with the official
// result. The last choice of a week is not necessarily the match itself.
export function weeklyMatch(s: GameSession, result?: RoundResult) {
  const played = s.player.round + 1;
  const official = (r: RoundResult) =>
    r.eventType === 'match' &&
    !!r.matchStats &&
    r.choiceId !== 'forfeit-injury' &&
    (!r.seriesStepKind || r.seriesStepKind === 'final');
  const match =
    result && official(result)
      ? result
      : s.history.slice(-32).find((r) => (r.playedRound ?? r.round) === played && official(r));
  if (!match) return;
  const id = /^tournament-(.+)--(\d+)$/.exec(match.eventId) ?? /^tourney-injury-(.+)-(\d+)$/.exec(match.eventId);
  const t = id ? getTournament(id[1]!) : undefined;
  const pending = s.player.pendingMatch;
  return {
    result: match,
    tier: t?.progressionTier ?? pending?.progressionTier ?? pending?.tier,
    final: !!t && Number(id![2]) === t.bracket.length - 1,
  };
}
