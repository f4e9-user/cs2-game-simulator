/** A series is counted once, irrespective of its map format. */
export const ANNUAL_MINIMUM = { events: 3, matches: 8, eliteMatches: 2 } as const;

export const ANNUAL_JUDGES = [
  { name: '闻溪', focus: '个人发挥' },
  { name: '陆铭', focus: '强强对话' },
  { name: '沈禾', focus: '大赛成绩' },
] as const;

export interface AnnualEntry {
  id: string;
  name: string;
  clubs: string[];
  rank: number;
  previousRank?: number;
  /** Average of the series Ratings. Score also accounts for strength of schedule. */
  rating: number;
  estimated: boolean;
  events: number;
  matches: number;
  strongMatches: number;
  /** Only S main events and Majors count as elite. */
  eliteMatches: number;
  titles: number;
  eliteTitles: number;
  majorTitles: number;
  /** Winner MVPs and individual series standouts respectively. */
  mvps: number;
  highlights: number;
  score: number;
}

export interface AnnualRanking {
  season: number;
  eligible: number;
  entries: AnnualEntry[];
  discussion?: import('./leagueMedia.js').MediaPost[];
  debate?: {
    higher: AnnualEntry;
    lower: AnnualEntry;
    judge: string;
    reason: string;
    rebuttal: string;
  };
}

/** Server only. Store sums rather than retaining every draw and lineup. */
export interface AnnualRecord extends Omit<AnnualEntry, 'rank' | 'previousRank' | 'rating' | 'score'> {
  ratingSum: number;
  weight: number;
  weightedPerformance: number;
  strongPerformance: number;
  eliteMvps: number;
}

export interface AnnualRankingState {
  season: number;
  played: string[];
  records: Record<string, AnnualRecord>;
  history: AnnualRanking[];
}
