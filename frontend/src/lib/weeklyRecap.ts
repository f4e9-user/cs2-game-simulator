import type { SettlementActionResult, SettlementShopResult } from '@/components/ResultPanel';
import type { TeamActionResult } from './types';

// Only the display receipts are local. The server owns the player and all choices.
interface WeeklyRecap {
  round: number;
  settlementAt?: string;
  teamResults: TeamActionResult[];
  actionResults: SettlementActionResult[];
  shopResults: SettlementShopResult[];
  shopNarratives: Record<string, string>;
}

export function readWeeklyRecap(sessionId: string, round: number): WeeklyRecap | null {
  try {
    const raw = sessionStorage.getItem(`weekly-recap-${sessionId}`);
    if (!raw) return null;
    const recap = JSON.parse(raw) as WeeklyRecap;
    if (recap.round !== round || !Array.isArray(recap.teamResults) ||
        !Array.isArray(recap.actionResults) || !Array.isArray(recap.shopResults)) return null;
    return recap;
  } catch {
    return null;
  }
}

export function writeWeeklyRecap(sessionId: string, recap: WeeklyRecap | null) {
  try {
    const key = `weekly-recap-${sessionId}`;
    if (recap) sessionStorage.setItem(key, JSON.stringify(recap));
    else sessionStorage.removeItem(key);
  } catch {
    // A full or disabled storage area must not block gameplay.
  }
}
