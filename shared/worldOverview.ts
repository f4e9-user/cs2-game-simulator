import type { ClubTier, WorldPlayer } from './game.js';
import type { AnnualRanking } from './annualRanking.js';

/** A judge's statement becomes public when it appears in the discussion. */
export type PublishedRanking = Omit<AnnualRanking, 'debate'> & {
  debate?: Pick<NonNullable<AnnualRanking['debate']>, 'higher' | 'lower'>;
};

/** Public observations only. Scouting rolls and player attributes stay in the engine. */
export interface Honours {
  titles: number;
  majorTitles: number;
}

export interface WorldRosterMember extends Pick<WorldPlayer, 'id' | 'name' | 'age' | 'role' | 'status'> {
  region?: WorldPlayer['region'];
  honours?: Honours;
  contract?: import('./playerMarket.js').PublicContract;
  scoutingNote?: string;
  majorSpotlights?: number;
  milestones?: string[];
}

export interface WorldClubProfile {
  isLegacyGiant?: boolean;
  lifetime?: Honours;
  mapProfile?: import('./mapPool.js').MapProfile;
  orgId?: string;
  foundedSeason?: number;
  tier: ClubTier;
  power: number;
  current?: { events: number; titles: number; majorTitles: number };
  roster: WorldRosterMember[];
  seasons: Array<{
    season: number;
    tier: ClubTier;
    vrs: number;
    power: number;
    titles: number;
    majorTitles: number;
  }>;
  finals: string[];
  latestMajorTitle?: string;
}

export interface PublicLeague {
  season: number;
  regions: import('./clubBusiness.js').RegionForm[];
  closures: Omit<import('./clubBusiness.js').ClubClosure, 'balance'>[];
  news: { id: string; season: number; week: number; title: string; text: string }[];
}

/** Joined to the existing leaderboard by stable club ID, only on the world tab. */
export interface WorldOverview {
  historyEdition?: 1 | 2;
  annualRankings?: PublishedRanking[];
  league?: PublicLeague;
  market?: import('./playerMarket.js').MarketOverview;
  rivalries?: RivalryView[];
  dynasties?: DynastyView[];
  legends?: LegendView[];
  season: number;
  clubs: Record<string, WorldClubProfile>;
  watchlist: string[];
}

/** A duel follows both players' identities across roster changes. */
export interface RivalryView {
  kind: 'club' | 'person' | 'duel';
  leftId: string;
  leftName: string;
  rightId: string;
  rightName: string;
  origin: string;
  since: number;
  latest: string;
  lastSeason: number;
  intensity: '初生' | '激烈' | '宿敌' | '沉寂';
  meetings: number;
  leftWins: number;
  rightWins: number;
  involvingPlayer: boolean;
}

export interface DynastyView {
  orgId: string;
  name: string;
  start: number;
  end: number;
  majors: number;
  eliteTitles: number;
  label: '王朝' | '统治期' | '争冠期';
  core: string[];
}

export interface LegendView {
  playerId: string;
  name: string;
  clubs: string[];
  majors: number;
  eliteTitles: number;
  mvps: number;
  majorMvps: number;
  score: number;
  firstSeason: number;
  lastSeason: number;
  status: '现役' | '自由人' | '离开赛场';
  label: '传奇' | '名将' | '冠军成员';
}
