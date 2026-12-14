import type { GameSession } from '../types.js';

// Daily routines do not inspect the world, the leaderboard or historical
// archives. Keep the storage projection honest if a new routine needs more.
export type RoutineSession = Pick<GameSession, 'id' | 'status' | 'phase' | 'currentEvent' | 'activeEventSequence' | 'player' | 'talent'>;

export function assertNoActiveEventSequence(session: Pick<GameSession, 'activeEventSequence'>): void {
  if (session.activeEventSequence?.status === 'active') {
    throw new Error('当前事件流程未结束，不能进行其他操作');
  }
}
