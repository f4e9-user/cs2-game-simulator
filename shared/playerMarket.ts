import type { TeammateRole, WorldPlayer } from './game.js';

export type Ambition = '争冠' | '薪资' | '首发' | '忠诚';
export type ExitReason = '合同到期' | '主动离队' | '失去首发' | '青训落选' | '俱乐部解散';
export type MarketStoryKind =
  | 'departure'
  | 'release'
  | 'academy-rejection'
  | 'dissolution'
  | 'signing'
  | 'breakthrough'
  | 'injury'
  | 'injury-retirement'
  | 'retirement';

export interface PublicContract {
  ambition: Ambition;
  /** Monthly, in the same thousands of yuan as player salaries. */
  salary: number;
  askingSalary: number;
  /** The last season covered by this deal, inclusive. */
  untilSeason: number;
  injury?: string;
}

export interface PlayerContract extends PublicContract {
  priorClubId?: string;
  priorClubName?: string;
  joinedSeason?: number;
  breakthrough?: boolean;
  injurySeason?: number;
}

export interface MarketStory {
  id: string;
  season: number;
  kind: MarketStoryKind;
  playerId: string;
  playerName: string;
  /** Slot ID at the time of the event. Use orgId for comparisons across seasons. */
  clubId: string;
  orgId: string;
  clubName: string;
  fromClubId?: string;
  text: string;
}

export interface PublicFreeAgent {
  honours?: import('./worldOverview.js').Honours;
  milestones?: string[];
  majorSpotlights?: number;
  id: string;
  name: string;
  age: number;
  role: TeammateRole;
  region: string;
  ambition: Ambition;
  askingSalary: number;
  formerClubId: string;
  formerClub: string;
  sinceSeason: number;
  reason: ExitReason;
  injury?: string;
}

export interface FreeAgent {
  player: WorldPlayer;
  formerOrgId: string;
  formerClub: string;
  sinceSeason: number;
  reason: ExitReason;
}

export interface PlayerMarket {
  season: number;
  freeAgents: FreeAgent[];
  stories: MarketStory[];
}

export interface MarketOverview {
  freeAgents: PublicFreeAgent[];
  stories: MarketStory[];
}
