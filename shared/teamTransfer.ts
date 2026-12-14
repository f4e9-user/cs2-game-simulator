import type { PendingMatch, Player, TournamentInstance } from './game.js';

export const CONTRACT_DISPUTE_WEEKS = 12;

export function contractDisputeCost(player: Pick<Player, 'fame' | 'stress'>) {
  return {
    fameLoss: Math.min(15, player.fame ?? 0),
    stressGain: Math.min(25, 100 - (player.stress ?? 0)),
  };
}

// The offer preview and the server must agree before the player accepts.
// Remain conservative with older saves that don't have a participation flag.
export function transferEntryStatus(
  pending: PendingMatch | null,
  instance?: TournamentInstance | null,
): 'none' | 'started' | 'team' | 'carry' {
  if (!pending) return 'none';
  const matching = instance && instance.tournamentId === pending.tournamentId &&
    (!pending.tournamentInstanceId || pending.tournamentInstanceId === instance.id);
  if (pending.participationRecorded || (pending.stageLosses ?? 0) > 0 ||
      (matching && (instance.status === 'in-progress' || instance.stages.some((stage) =>
        stage.matches.some((match) => match.playerMatch && match.completed))))) return 'started';
  const teamTicket = pending.qualificationSlotOwner === 'team' ||
    (!pending.qualificationSlotOwner && pending.qualificationSlotUsed?.endsWith('-main'));
  const invitation = pending.entryType === 'invite' ||
    (!pending.entryType && ['s-class', 'major'].includes(pending.tier));
  if (teamTicket || invitation) return 'team';
  if (pending.stageIndex > 0) return 'started';
  return 'carry';
}
