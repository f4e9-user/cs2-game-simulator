// The public thresholds are shared by the simulation and the in-game guide.
export const LEGEND = { score: 60, mvps: 3, withoutMajorMvp: 5 } as const;

/** Club sides use permanent organisation IDs, player sides follow the person across clubs. */
export interface Grudge {
  kind: 'club' | 'person' | 'duel';
  leftId: string;
  leftName: string;
  rightId: string;
  rightName: string;
  origin: string;
  since: number;
  latest: string;
  lastSeason: number;
  heat: number;
  leftWins: number;
  rightWins: number;
  lastEvent: string;
  /** An annual vote can add heat once without counting as a played series. */
  lastRankingSeason?: number;
}

export interface EliteTitle {
  id: string;
  season: number;
  major: boolean;
  /** Archived regional cups count for medals, but never for elite honours. */
  regional?: boolean;
  orgId: string;
  name: string;
  starters: { id: string; name: string }[];
  mvp?: string;
}

export interface Chronicle {
  /** Registered winners of lower-tier main draws. No effect on legend scoring. */
  otherWins?: Record<string, number>;
  rivalries: Grudge[];
  titles: EliteTitle[];
  recentIds: string[];
}
