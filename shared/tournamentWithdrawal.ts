import type { Player, RoundResult, TournamentInstance } from './game.js';

export function canWithdrawTournament(
  player: Player,
  instance?: TournamentInstance | null,
  history: readonly Pick<RoundResult, 'eventId'>[] = [],
): boolean {
  const pending = player.pendingMatch;
  if (!pending || pending.participationRecorded || (pending.stageLosses ?? 0) > 0) return false;
  const year = player.year ?? 1;
  if (pending.resolveYear < year || (pending.resolveYear === year && pending.resolveWeek <= (player.week ?? 1))) return false;
  if (instance?.tournamentId === pending.tournamentId &&
      instance.stages.some((stage) => stage.matches.some((match) => match.playerMatch && match.completed))) return false;

  // Older saves have no participation flag. A future match may be the next
  // stage, while a seeded team can also enter directly at a nonzero stage.
  if (pending.stageIndex > 0 && pending.participationRecorded === undefined && !instance) return false;
  const id = pending.tournamentId;
  return !history.some(({ eventId }) => eventId.startsWith(`tournament-${id}--`) ||
    eventId.startsWith(`tourney-injury-${id}-`) || eventId.startsWith(`tournament-series-${id}-`));
}

export function withdrawalPenalties(player: Player) {
  const stress = Math.min(25, 100 - (player.stress ?? 0));
  const fame = Math.min(10, player.fame ?? 0);
  const fine = player.stage === 'second' || player.stage === 'pro' ? Math.min(3, player.stats.money) : 0;
  const labels: string[] = [];
  if (stress > 0) labels.push(`压力 +${stress}`);
  if (fame > 0) labels.push(`名气 -${fame}`);
  if (fine > 0) labels.push(`资金 -${fine}K`);
  return { stress, fame, fine, labels };
}
