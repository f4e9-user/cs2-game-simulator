import type { TournamentInstanceStage, TournamentInstanceStatus, TournamentAwards } from './game.js';
import type { MapProfile } from './mapPool.js';

export interface ReportEntry {
  starts?: { year: number; week: number };
  id: string;
  title: string;
  season: number;
  tier: string;
  mine: boolean;
  status: TournamentInstanceStatus;
}
export interface ReportLine {
  matchId: string;
  playerId: string;
  name: string;
  clubId: string;
  rating: number;
  kills?: number;
  assists?: number;
  deaths?: number;
}
export interface TournamentReport extends ReportEntry {
  format?: 'gsl';
  /** Number of scheduled stages before background knockout rounds are expanded. */
  bracketLength?: number;
  playerTeamClubId?: string;
  teams: {
    clubId: string;
    name: string;
    seed: number;
    groupId?: string;
    finalPlacement?: number;
    mapProfile?: MapProfile;
    members: { id: string; name: string }[];
  }[];
  stages: TournamentInstanceStage[];
  lines: ReportLine[];
  awards?: TournamentAwards;
}
export interface TournamentLibrary {
  index: ReportEntry[];
  recent: TournamentReport[];
  pending: string[];
}
export interface TournamentBrowser {
  entries: ReportEntry[];
  active?: TournamentReport;
}
