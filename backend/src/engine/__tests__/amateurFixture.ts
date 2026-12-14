import { amateurBoard } from '../../../../shared/amateur.js';
import type { GameSession } from '../../types.js';
import { applyAmateurCommand } from '../amateur.js';

/** Give an isolated draw fixture a real five-player squad, leaving the
 * specified match date, action points and contract state under test intact. */
export function addAmateurSquad(s: GameSession) {
  const player = { ...s.player, pendingMatch: null, actionPoints: 100, restRounds: 0,
    stats: { ...s.player.stats, money: 20 } };
  const role = player.activeRole ?? 'Entry';
  const { candidates } = amateurBoard(s.id, player);
  const roster = candidates.slice(0, 5).filter(m => m.role !== role);
  const formed = applyAmateurCommand({
    ...s, player, phase: 'action', currentEvent: null, activeEventSequence: undefined,
  }, { action: 'create', round: player.round, name: '周五夜场', role, memberIds: roster.map(m => m.id) });
  s.player.amateur = formed.player.amateur!;
  return s.player.amateur;
}
