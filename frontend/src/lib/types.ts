import type {
  Buff, ClubTier, HomeFacilityId, HousingCityId, HousingTierId, PendingMatch,
  PersonalityTag, Stage, StatKey, TeammateRole, TeammateStats, TournamentDirectEntryBypass,
} from '../../../shared/types';

export type * from '../../../shared/types';

// Catalog and presentation types used by the browser.
export interface RulesMeta {
  pointPool: number;
  openingStatInvestMax: number;
  perStatMax: number;
  statMax: number;
  actionPointMax: number;
  growthCap: number;
  teammateGrowthCap: number;
  coreGrowthStats: Array<Exclude<StatKey, 'experience' | 'money'>>;
  insightRisk: {
    highStress: number;
    mediumStress: number;
    fatigueWarning: number;
    fatigueDanger: number;
    lowMoney: number;
    lowTeamTrust: number;
    lossStreak: number;
    lowActionPoints: number;
  };
  injuryRisk: {
    forcedRestFatigueThreshold: number;
    lowConstitutionThreshold: number;
  };
}

export type TournamentEntryType =
  | 'invite'
  | 'open_qualifier'
  | 'closed_qualifier'
  | 'direct_signup';

export type TournamentProgressionTier =
  | 'c'
  | 'b'
  | 'a'
  | 's-qualifier'
  | 's-main'
  | 'major';

export interface QualificationReward {
  slot: string;
  count: number;
}

export interface QualificationMilestone {
  stageIndex: number;
  requireWin?: boolean;
  label: string;
  rewards: QualificationReward[];
}

export interface ClubPlayer {
  id: string;
  name: string;
  role: TeammateRole;
  stats: TeammateStats;
  traits: string[];
  personality: PersonalityTag;
  joinedRound: number;
  status: 'starter' | 'bench' | 'trial';
  internalChemistry?: number;
}

export interface HousingTier {
  id: HousingTierId;
  name: string;
  description: string;
  weeklyCost: number;
  fatigueRecovery: number;
  stressRecovery: number;
  moveCost: number;
}

export interface HomeFacilityDefinition {
  id: HomeFacilityId;
  name: string;
  description: string;
  upgradeCost: number;
  weeklyUpkeep: number;
  fatigueRecovery: number;
  stressRecovery: number;
  maxLevel: number;
}

export interface HousingCityProfile {
  id: HousingCityId;
  name: string;
  description: string;
  costMultiplier: number;
  propertyValueMultiplier: number;
  rentalIncome: number;
  eventWeightMultiplier: number;
}

export type ShopCategory = 'consumable' | 'service' | 'equipment' | 'social';

export interface ShopEffect {
  fatigueDelta?: number;
  stressDelta?: number;
  feelReset?: boolean;
  moneyDelta?: number;
  constitutionDelta?: number;
  mentalityDelta?: number;
  fameDelta?: number;
  buffAdd?: Buff;
  buffRemoveId?: string;
  tagRemove?: string;
  tagRemoveAny?: string[];
  tagAdd?: string;
}

export interface ShopNegativeEvent {
  chance: number;
  effect: ShopEffect;
  narrative: string;
}

export interface ShopItem {
  id: string;
  name: string;
  description: string;
  category: ShopCategory;
  priceMoney: number;
  cooldownRounds: number;
  requireFame?: number;
  requireStage?: Stage[];
  effect?: ShopEffect;
  negativeEvents?: ShopNegativeEvent[];
}

export interface Tournament {
  id: string;
  tier: string;
  name: string;
  displayName: string;
  description: string;
  stages: Stage[];
  progressionTier: TournamentProgressionTier;
  entryType: TournamentEntryType;
  brand: string;
  subtype: string;
  year: number;
  seasonIndex?: number;
  city?: string;
  region?: string;
  teamRequirement?: ClubTier | null;
  directEntryBypass?: TournamentDirectEntryBypass;
  qualificationTargets?: string[];
  qualificationRewards?: QualificationReward[];
  qualificationMilestones?: QualificationMilestone[];
  fameRequired?: number;
  signupWeeks: number[] | 'always';
  signupDay?: number;
  firstDay?: number;
  change?: import('../../../shared/calendar').ScheduleChange;
  reward: { money: number; experience: number; fame: number; stressDelta?: number };
  difficulty: number;
}

export interface TournamentWithResult extends Tournament {
  isEnded: boolean;
  resultYear: number | null;
  resultWeek: number | null;
  championName: string | null;
  runnerUpName: string | null;
}

export interface TournamentsResponse {
  open: Tournament[];
  pendingMatch: PendingMatch | null;
}

export interface AllTournamentsResponse {
  year: number;
  week: number;
  playerStage: Stage;
  pendingMatch: PendingMatch | null;
  tournaments: TournamentWithResult[];
}

export type SocialPostAuthorType = 'teammate' | 'club' | 'rival' | 'media' | 'star' | 'industry' | 'fan';

export interface SocialPost {
  author: string;
  authorType: SocialPostAuthorType;
  handle: string;
  content: string;
}

export interface DerivedStats {
  aim: number;       // 枪法 0-100  = agility*0.7 + experience*0.3 → /20*100
  gameSense: number; // 决策 0-100  = intelligence*0.7 + experience*0.3 → /20*100
  stability: number; // 稳定性 0-100 = mentality/20*100
  stamina: number;   // 续航 0-100   = constitution/20*100
}
