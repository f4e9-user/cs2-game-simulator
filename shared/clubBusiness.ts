import type { ClubTier } from './game.js';

export type BusinessStatus = 'stable' | 'expanding' | 'cutting' | 'distressed';

/** The only public copy produced from a private funding decision. */
export interface BusinessBulletin {
  id: string;
  kind: 'rumour' | 'confirmed' | 'denied' | 'investment' | 'closure' | 'region';
  clubId?: string;
  orgId?: string;
  title: string;
  text: string;
}

/** Server-only. A review can proceed without a leak. Its outcome is not
 * decided until the season ends, when the final results are known. */
export interface OwnerReview {
  season: number;
  clubId: string;
  orgId: string;
  rumourRound?: number;
}

/** Annual accounts in the same thousands of yuan used by the player. */
export interface ClubBusiness {
  /** Permanent entity key. The league slot (clubId) can outlive its owner. */
  orgId: string;
  foundedSeason: number;
  /** Last completed season. A newly registered club has no accounts yet. */
  season: number;
  ownerCapital: number;
  lastOwnerChangeSeason?: number;
  balance: number;
  revenue: number;
  /** Part of expenses, not an additional debit. */
  payroll: number;
  /** Private travel bill accrued on completed editions, settled at season close. */
  pendingTravel?: number;
  expenses: number;
  investment: number;
  transferBudget: number;
  deficitYears: number;
  status: BusinessStatus;
  regionStrength: number;
  /** Main explanation for the last budget decision. */
  reason: string;
}

export interface RegionSeason {
  season: number;
  strength: number;
  titles: number;
  majorTitles: number;
}

export interface RegionForm extends RegionSeason {
  region: string;
  clubs: number;
  delta: number;
  rising: boolean;
  /** Oldest season first, including the latest result. */
  history: RegionSeason[];
}

export interface ClubClosure {
  season: number;
  clubId: string;
  orgId: string;
  name: string;
  region: string;
  tier: ClubTier;
  balance: number;
  successorId: string;
  successorName: string;
  successorRegion: string;
  successorTier: ClubTier;
}

export interface LeagueBusiness {
  /** Private, cleared at the next annual settlement. */
  ownerReview?: OwnerReview;
  /** Accounting closes at most once per completed season. */
  season: number;
  regions: RegionForm[];
  /** Newest first. */
  closures: ClubClosure[];
}
