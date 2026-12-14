// ── 核心属性 key（旧 key 保留用于事件兼容）──────────────────────
export type StatKey =
  | 'intelligence'
  | 'agility'
  | 'experience'
  | 'money'
  | 'mentality'
  | 'constitution';

export type Stats = Record<StatKey, number>;

// ── 状态系统（高频变化、不永久影响核心属性）──────────────────────
export interface VolatileState {
  feel: number;    // -3 ~ +3  (手感冷热 Cold/Hot)
  tilt: number;    // 0 ~ 3    (心态波动 Tilt)
  fatigue: number; // 0 ~ 100  (疲劳)
}

// ── 临时 Buff ──────────────────────────────────────────────────
export interface Buff {
  id: string;
  label: string;
  actionTag: string;    // 'training' | 'ranked' | 'all'
  growthKey?: StatKey;  // 受益的属性 key
  growthMultiplier?: number;   // e.g. 1.3 = +30%
  fatigueGainMultiplier?: number; // 仅作用于正向疲劳增量
  stressGainMultiplier?: number;  // 仅作用于正向压力增量
  matchWinrateDelta?: number;
  matchRatingDelta?: number;
  matchFatigueMultiplier?: number;
  matchStressMultiplier?: number;
  teamChemistryMatchDelta?: number;
  matchScope?: 'series' | 'per-map';
  remainingUses: number;
  consumeOn?: 'growth' | 'fatigue' | 'stress' | 'match' | 'any';
  /** @deprecated Use growthMultiplier instead. */
  multiplier?: number;
}

export interface RoundCombo {
  id: string;
  label: string;
  sourceActionId: string;
  remainingUses: number;
}

export type Stage =
  | 'rookie'
  | 'youth'
  | 'second'
  | 'pro'
  | 'retired';

export type CareerCompetitiveStage = Exclude<Stage, 'retired'>;

export type EventType =
  | 'training'
  | 'ranked'
  | 'team'
  | 'tryout'
  | 'match'
  | 'media'
  | 'life'
  | 'bailout'
  | 'betting'
  | 'cheat'
  | 'rest'
  | 'stress'
  | 'rival'
  | 'broadcast'
  | 'daily'
  | 'chains'
  | 'skins'
  | 'agent'
  | 'tournament-context'
  | 'routine'; // 每日行动（天梯/训练/休息/度假）

export interface Trait {
  id: string;
  name: string;
  description: string;
  modifiers: Partial<Stats>;
  tags: string[];
  openingMoney?: number;
  conflictsWith?: string[];
}

export interface Background {
  id: string;
  name: string;
  description: string;
  startStage: Stage;
  statBias: Partial<Stats>;
  originRegion?: string;
  startMoney?: number; // 初始资金覆盖（0-20 scale）
  tags: string[];
}

export interface PendingMatch {
  amateurTravel?: import('./amateurTravel.js').AmateurTravel;
  amateurFeePaid?: number;
  groupRound?: 'opening' | 'winners' | 'losers' | 'decider' | 'knockout';
  resolveDay?: number;
  currentDay?: number;
  rivalry?: string;
  tournamentId: string;
  tier: string;
  name: string;
  displayName?: string;
  progressionTier?: string;
  entryType?: string;
  qualificationSlotUsed?: string;
  qualificationSlotOwner?: 'player' | 'team';
  qualificationSlotExpiresAt?: QualificationExpiry;
  resolveYear: number;
  resolveWeek: number;
  stageIndex: number;
  stageLosses?: number;
  participationRecorded?: boolean;
  tournamentInstanceId?: string;
  opponent?: PendingMatchOpponent;
}

export interface PendingMatchOpponent {
  clubId: string;
  name: string;
  tag: string;
  region: string;
  tier: ClubTier;
  vrsScore: number;
  power: number;
  form: number;
}

export type TournamentContextPhase =
  | 'signup'
  | 'pre-match'
  | 'match'
  | 'post-match'
  | 'complete';

// The engine keeps resolution rules on generated events. Clients only consume
// the public presentation, so the default model does not expose engine rules.
export interface TournamentContextEventRef<TEvent extends GameEventPublic = GameEventPublic> {
  eventId: string;
  phase: TournamentContextPhase;
  stageIndex: number;
  priority: number;
  expiresAtRound?: number;
  generatedEvent?: TEvent;
}

export interface TournamentContextMatchResult {
  won: boolean;
  isFinalStage: boolean;
  teamScore: number;
  enemyScore: number;
  kills: number;
  deaths: number;
  assists: number;
  rating: number;
  headshotRate: number;
}

export interface TournamentContext<TEvent extends GameEventPublic = GameEventPublic> {
  tournamentId: string;
  stageIndex: number;
  signedUpAtRound: number;
  signedUpAtYear: number;
  signedUpAtWeek: number;
  resolveYear: number;
  resolveWeek: number;
  phase: TournamentContextPhase;
  contextEventQueue: TournamentContextEventRef<TEvent>[];
  consumedContextEventIds: string[];
  lastMatchResult?: TournamentContextMatchResult;
  pressureLevel: number;
  stakesLevel: number;
  expiresAtRound?: number;
}

export interface QualificationExpiry {
  year: number;
  week: number;
}

export interface QualificationSlotBatch {
  slot: string;
  count: number;
  expiresAt: QualificationExpiry;
}

export interface Rival {
  clubId?: string;
  name: string;
  tag: string;
  region: string;
}

export interface LeaderboardTeam {
  clubId?: string;
  name: string;
  tag: string;
  region: string;
  points: number;
  isPlayer: boolean;
  kind?: 'club' | 'rival' | 'free-agent' | 'amateur';
  players?: string[]; // Key player handles for social feed
}

export type ClubTier = 'youth' | 'semi-pro' | 'pro' | 'top';
export type TournamentTier = 'c' | 'b' | 'a' | 's-open' | 's-closed' | 's-class' | 'major';
export type ClubOriginPreference = 'local-core' | 'regional-core' | 'international-open';
export type ClubOriginFit = 'match' | 'regional' | 'mismatch' | 'open';
export type ClubArchetype =
  | 'legacy-giant'
  | 'capital-project'
  | 'development-factory'
  | 'regional-pride'
  | 'fallen-legacy'
  | 'scrappy-underdog';

export interface PlayerSkillProfile {
  agility: number;
  constitution: number;
  intelligence: number;
  mentality: number;
  experience: number;
}

export type PlayerArchetype =
  | 'superstar'
  | 'star-awper'
  | 'entry-fragger'
  | 'system-igl'
  | 'veteran-anchor'
  | 'rookie-prospect'
  | 'clutch-specialist'
  | 'role-player'
  | 'volatile-talent';

export type RosterStyle =
  | 'balanced'
  | 'tactical'
  | 'firepower'
  | 'development'
  | 'chaotic';

// ── 队友阵容系统 ────────────────────────────────────────────────
export type TeammateRole = 'IGL' | 'AWPer' | 'Entry' | 'Support' | 'Lurker';

export type TeamIdentity =
  | 'caller'
  | 'star'
  | 'veteran'
  | 'rookie'
  | 'glue'
  | 'problem';

export type VisiblePlayerTeamIdentity = TeamIdentity | 'star-caller';

export interface TeamIdentityTarget {
  type: 'player' | 'teammate';
  id: string;
  label: string;
  score: number;
  reasons: string[];
  identities: TeamIdentity[];
}

export interface TeamIdentityScoreDebug {
  identity: TeamIdentity;
  score: number;
  reasons: string[];
}

export interface TeamIdentityDebug {
  player: {
    visibleIdentity?: VisiblePlayerTeamIdentity;
    sinceRound?: number;
    scores: TeamIdentityScoreDebug[];
  };
  teammates: Array<{
    id: string;
    name: string;
    visibleIdentity?: TeamIdentity;
    sinceRound?: number;
    scores: TeamIdentityScoreDebug[];
  }>;
  caller: TeamIdentityTarget | null;
  star: TeamIdentityTarget | null;
}

export type ClubStoryline =
  | 'dark-horse-run'
  | 'core-rebuild'
  | 'chemistry-crisis'
  | 'veteran-decline'
  | 'star-breakout'
  | 'system-clicking'
  | 'promoted-after-breakout-season'
  | 'fallen-giant';

export interface WorldPlayer {
  market?: import('./playerMarket.js').PlayerContract;
  growthSpent?: number;
  scoutingNote?: string;
  /** When scouts first observed this academy graduate, before any transfers. */
  scoutedRound?: number;
  /** First senior call-up. A later signing only resets joinedRound. */
  promotedRound?: number;
  id: string;
  name: string;
  region: string;
  age: number;
  clubId: string;
  role: TeammateRole;
  status: 'starter' | 'bench' | 'trial' | 'prospect' | 'free-agent';
  archetype: PlayerArchetype;
  stats: PlayerSkillProfile;
  form: number;
  reputation: number;
  traits: string[];
  personality: PersonalityTag;
  joinedRound: number;
  internalChemistry?: number;
}

export interface ClubQualificationState {
  eligibleTiers: TournamentTier[];
  openQualifierTickets: string[];
  majorPathProgress?: string;
  seasonRank?: number;
}

export interface ClubRecentResult {
  round: number;
  tournamentId?: string;
  tier: TournamentTier;
  result: 'win' | 'loss' | 'deep-run' | 'early-exit';
  note: string;
}

export interface ClubTierChange {
  season: number;
  round: number;
  fromTier: ClubTier;
  toTier: ClubTier;
  direction: 'promotion' | 'relegation';
  summary: string;
}

export type ClubSeasonGoalStatus = 'active' | 'exceeded' | 'completed' | 'partial' | 'failed';

export type ClubSeasonGoalType =
  | 'survive-tier'
  | 'reach-a-main'
  | 'reach-s-event'
  | 'major-qualification'
  | 'major-playoffs'
  | 'major-title'
  | 'develop-rookie'
  | 'rebuild-core';

export interface ClubSeasonGoalBaseline {
  tierParticipations: Record<string, number>;
  tierChampionships: Record<string, number>;
  vrsScore: number;
  startYear: number;
  rookies?: Record<string, Pick<WorldPlayer, 'status' | 'reputation'>>;
}

export interface ClubSeasonGoal {
  id: string;
  type: ClubSeasonGoalType;
  label: string;
  season: number;
  targetTier?: TournamentTier;
  targetStageIndex?: number;
  minVrsScore?: number;
  minPlayerRating?: number;
  status: ClubSeasonGoalStatus;
  progress: number;
  baseline: ClubSeasonGoalBaseline;
}

export type ClubCoreStatus =
  | 'player-core'
  | 'teammate-core'
  | 'contested'
  | 'rotation-risk'
  | 'transfer-listed'
  | 'benched';

export type TransferType =
  | 'star-signing'
  | 'prospect-promotion'
  | 'veteran-pickup'
  | 'role-fix'
  | 'benching'
  | 'poach'
  | 'rebuild-swap';

export interface TransferRumor {
  id: string;
  season: number;
  playerId: string;
  fromClubId: string;
  toClubId: string;
  type: TransferType;
  credibility: 'low' | 'medium' | 'high';
  reason: string;
  resolved?: boolean;
}

export interface TransferRecord {
  groupId?: string;
  id: string;
  season: number;
  playerId: string;
  fromClubId: string;
  toClubId: string;
  type: TransferType;
  summary: string;
}

export interface ClubRuntimeState {
  /** Same clock as the career for independent roster development and transfers. */
  legacySeasons?: number;
  business?: import('./clubBusiness.js').ClubBusiness;
  seasonRecord?: { events: number; wins: number; titles: number; majorTitles: number };
  academy?: WorldPlayer[];
  /** A first-team audition is separate from both the five competitive seats and the academy. */
  paidTrial?: WorldPlayer;
  clubId: string;
  tier: ClubTier;
  displayName?: string;
  displayTag?: string;
  displayRegion?: string;
  baselineVrsScore?: number;
  fullRoster: WorldPlayer[];
  playerIds?: string[];
  clubTrust: number;
  currentForm: number;
  rosterStability: number;
  internalChemistry: number;
  seasonPoints: number;
  vrsScore: number;
  qualificationState: ClubQualificationState;
  activeStorylines: ClubStoryline[];
  recentResults: ClubRecentResult[];
  pendingStoryFlags: string[];
  lastTierChange?: ClubTierChange;
  seasonGoal?: ClubSeasonGoal;
  managementPatience?: number;
  rebuildPressure?: number;
  coreStatus?: ClubCoreStatus;
  rebuildCorePlayerId?: string;
  updatedRound: number;
}

export interface ClubDisplayInfo {
  clubId: string;
  name: string;
  tag: string;
  region: string;
  tier: ClubTier;
}

export interface ClubSeasonSummary {
  /** Frozen before promotions, transfers and the points reset. */
  clubTable?: { clubId: string; orgId?: string; name: string; tier: ClubTier; points: number; vrs: number; power: number; titles: number; majorTitles: number }[];
  playerGoal?: Pick<ClubSeasonGoal, 'label' | 'status' | 'progress'> & { clubId: string };
  season: number;
  round: number;
  darkHorseClubIds: string[];
  fallenClubIds: string[];
  promotedClubIds: string[];
  majorNewFaceClubIds: string[];
}

export interface WorldTournamentParticipant {
  clubId: string;
  seed: number;
  vrsScore: number;
  power: number;
  form: number;
}

export interface WorldTournamentSnapshot {
  standout?: { id: string; name: string; age: number; clubId: string; clubName: string; role: TeammateRole };
  id: string;
  tournamentInstanceId?: string;
  tournamentId: string;
  tournamentName: string;
  tier: TournamentTier;
  year: number;
  signupWeek: number;
  resultYear: number;
  resultWeek: number;
  round: number;
  participants: WorldTournamentParticipant[];
  championClubId: string;
  runnerUpClubId: string;
  darkHorseClubId?: string;
  upsetClubId?: string;
  finalScore: string;
  winnerMvp?: TournamentPlayerAward;
  loserMvp?: TournamentPlayerAward;
  createdAt: string;
  newsPublished?: boolean;
}

export type TournamentInstanceStatus = 'registered' | 'locked' | 'drawn' | 'in-progress' | 'completed';

export interface TournamentPlayerPerformance {
  playerId: string;
  playerName?: string;
  clubId: string;
  tournamentInstanceId: string;
  rating: number;
  kills: number;
  deaths: number;
  assists: number;
  impact: number;
  clutchScore?: number;
}

export interface TournamentTeamEntry {
  mapProfile?: import('./mapPool.js').MapProfile;
  /** Strength at registration. Subsequent transfers cannot change a draw in progress. */
  majorStrength?: number;
  clubId: string;
  displayName?: string;
  seed: number;
  source: 'player' | 'vrs' | 'qualifier' | 'invite' | 'wildcard' | 'local' | 'regional';
  groupId?: string;
  eliminated?: boolean;
  finalPlacement?: number;
}

export interface TournamentInstanceMatch {
  groupId?: string;
  groupRound?: 'opening' | 'winners' | 'losers' | 'decider';
  veto?: import('./mapPool.js').MapVeto;
  maps?: import('./mapPool.js').PlayedMap[];
  roundCalls?: import('./roundCalls.js').RoundCall[];
  id: string;
  roundId: string;
  teamAClubId: string;
  teamBClubId: string;
  winnerClubId?: string;
  score?: string;
  seriesType: 'bo1' | 'bo3' | 'bo5';
  playerMatch?: boolean;
  completed: boolean;
  standoutPlayerIds?: string[];
}

export interface TournamentInstanceStage {
  id: string;
  name: string;
  type: 'group' | 'swiss' | 'play-in' | 'round-of-16' | 'quarterfinal' | 'semifinal' | 'final';
  seriesType?: 'bo1' | 'bo3' | 'bo5';
  matches: TournamentInstanceMatch[];
  // Earlier losses in a double-elimination group do not eliminate a club twice.
  priorPlayerMatches?: TournamentInstanceMatch[];
}

export interface TournamentPlayerAward {
  clubId: string;
  playerId: string;
  playerName: string;
  award: string;
  rating: number;
}

export interface TournamentAwards {
  championClubId: string;
  runnerUpClubId: string;
  winnerMvp: TournamentPlayerAward;
  loserMvp: TournamentPlayerAward;
  bestPlayers: TournamentPlayerAward[];
}

export interface TournamentInstance {
  starts?: { year: number; week: number };
  format?: 'gsl';
  registeredTeammates?: { id: string; name: string }[];
  id: string;
  /** World-specific randomness frozen at registration. Legacy draws use id. */
  drawSeed?: number;
  tournamentId: string;
  season: number;
  status: TournamentInstanceStatus;
  teams: TournamentTeamEntry[];
  stages: TournamentInstanceStage[];
  playerTeamClubId?: string;
  playerPath?: { stageIndex: number; opponentClubId: string }[];
  teamRosters?: Record<string, WorldPlayer[]>;
  performances?: TournamentPlayerPerformance[];
  awards?: TournamentAwards;
}

export interface TournamentInstanceSummary {
  resultYear?: number;
  resultWeek?: number;
  /** Final score in champion-first order. */
  finalScore?: string;
  id: string;
  tournamentId: string;
  tournamentName?: string;
  season: number;
  championClubId?: string;
  runnerUpClubId?: string;
  playerTeamClubId?: string;
  playerTeamName?: string;
  /** The human's four registered teammates, also kept for interrupted amateur runs. */
  registeredTeammates?: { id: string; name: string }[];
  playerFinalPlacement?: number;
  playerPlacementTied?: boolean;
  playerMatches?: TournamentInstanceMatch[];
  awards?: TournamentAwards;
}

export interface WorldClubPool {
  clubNamesVersion?: 1 | 2 | 3 | 4;
  /** Only new careers can bind pre-career honours to the original player identities. */
  historyEdition?: 1 | 2;
  pendingPlayoffs?: { draw: TournamentInstance; dueRound: number };
  reports?: import('./tournamentReport.js').TournamentLibrary;
  annualRanking?: import('./annualRanking.js').AnnualRankingState;
  media?: import('./leagueMedia.js').LeagueMedia;
  league?: import('./clubBusiness.js').LeagueBusiness;
  market?: import('./playerMarket.js').PlayerMarket;
  chronicle?: import('./chronicle.js').Chronicle;
  /** Finished Majors outlive the rotating news and tournament feeds. */
  majorHistory?: {
    tournamentId: string;
    season: number;
    championClubId: string;
    runnerUpClubId: string;
    winnerMvp?: TournamentPlayerAward;
  }[];
  season: number;
  activeClubIds: string[];
  relevantClubIds: string[];
  staticClubIds: string[];
  runtimeByClubId: Record<string, ClubRuntimeState>;
  processedTickKeysByClubId: Record<string, string[]>;
  lastGlobalTickRound?: number;
  seasonSummaries?: ClubSeasonSummary[];
  tournamentSnapshots?: WorldTournamentSnapshot[];
}

export interface TournamentDirectEntryBypass {
  minTeamTier?: ClubTier;
  minVrsScore?: number;
  reason: 'world-ranking' | 'partner-invite' | 'major-standing';
}

export type PersonalityTag =
  | 'strict'      // 严格型：teamTrust 建立慢但上限高
  | 'supportive'  // 支持型：teamTrust 建立快，冲突少
  | 'star'        // 明星型：自我意识强，冲突频率高
  | 'grinder'     // 苦练型：稳定，低方差
  | 'drama';      // 戏精型：事件方差大

export interface TeammateStats {
  agility: number;
  intelligence: number;
  mentality: number;
  experience: number;
}

export interface Teammate {
  id: string;
  name: string;
  role: TeammateRole;
  personality: PersonalityTag;
  traits: string[];
  stats: TeammateStats;
  growthSpent: number;
  chemistry?: number;
  visibleIdentity?: TeamIdentity;
  identitySinceRound?: number;
}

export interface RoleTransition {
  targetRole: TeammateRole;
  startedRound: number;
  resolveRound: number;
  stage?: 'suggested' | 'trial' | 'contested' | 'settling';
  source?: 'coach' | 'team-need' | 'player-choice' | 'performance';
}

export type RoleEventTheme =
  | 'calling'
  | 'space-taking'
  | 'utility'
  | 'late-round'
  | 'opening-duel'
  | 'resource-conflict'
  | 'adaptation';

export interface RoleProfile {
  role: TeammateRole;
  label: string;
  primaryStats: CoreStatKey[];
  secondaryStats: CoreStatKey[];
  preferredTraits: string[];
  riskTraits: string[];
  resultTags: string[];
  eventThemes: RoleEventTheme[];
  matchContributions: {
    primary: string;
    secondary: string;
    risk: string;
  };
  transitionCost: 'medium' | 'medium-high' | 'high';
}

export interface Club {
  id: string;
  name: string;
  tag: string;
  region: string;
  tier: ClubTier;
  requiredStage: Stage;
  requiredFame?: number;
  baseSalary: number;
  salaryRange: [number, number];
  originPreference?: ClubOriginPreference;
  preferredOriginRegions?: string[];
  heritage?: number;
  capital?: number;
  clubArchetype?: ClubArchetype;
  isRival?: boolean;
  rivalIndex?: number;
}

export interface ClubApplicationSummary extends Omit<Club, 'capital'> {
  runtimeSummary?: {
    rosterStyle: RosterStyle;
    currentForm: number;
    rosterStability: number;
    internalChemistry: number;
    clubTrust: number;
    needs: string[];
    storylines: ClubStoryline[];
    hint: string;
  };
}

export interface RoleDebug {
  fitScores: Record<TeammateRole, number>;
  pressure: number;
  crystallizeReady: boolean;
  crystallizeThreshold: number;
  activeRole: TeammateRole | null;
  preferredRole: TeammateRole | null;
  roleTransition: RoleTransition | null;
  activeRoleRounds: number;
}

export interface PlayerTeam {
  /** A successor club can take over the same league slot. */
  orgId?: string;
  clubId: string;
  name: string;
  tag: string;
  region: string;
  tier: ClubTier;
  monthlySalary: number;
  joinedRound: number;
  lastTierChange?: ClubTierChange;
  seasonGoal?: ClubSeasonGoal;
  managementPatience?: number;
  rebuildPressure?: number;
  coreStatus?: ClubCoreStatus;
  teamStatus?: 'starter' | 'trial' | 'rotation';
  teamStatusUntilRound?: number;
  scoutedTrial?: { role?: TeammateRole; matches: number; ratingSum: number };
  joinMode?: PlayerJoinMode;
  joinReason?: string;
  roleOverlap?: RoleOverlap[];
}

export type RoundTeamSnapshot = Pick<PlayerTeam, 'clubId' | 'name' | 'tag' | 'region'> & {
  tier: PlayerTeam['tier'] | 'amateur';
};

export type PlayerJoinMode = 'replace-starter' | 'fill-vacancy' | 'trial-sixth' | 'rotation';

export interface RoleOverlap {
  kind: 'identity' | 'role';
  value: TeamIdentity | TeammateRole;
  teammateId?: string;
  teammateName?: string;
  severity: 'low' | 'medium' | 'high';
}

export interface RosterNeed {
  neededRoles: TeammateRole[];
  neededIdentities: TeamIdentity[];
  reasons: string[];
}

export interface PendingApplication {
  clubId: string;
  clubName: string;
  appliedRound: number;
  responseRound: number;
  path?: 'open-match' | 'talent' | 'youth-score';
  score?: number;
  result?: 'pass' | 'tryout' | 'reject';
  originRegion?: string;
  originPreference?: ClubOriginPreference;
  originFit?: ClubOriginFit;
  originFitBonus?: number;
  exceptionBonus?: number;
  exceptionReasons?: string[];
}

export interface StagePressureState {
  level: 'none' | 'watch' | 'at_risk';
  season: number;
  score: number;
  reasons: string[];
  evaluatedRound: number;
}

export interface TeamOffer {
  ladderInvite?: import('./ladder.js').LadderInvitation;
  amateurInvite?: import('./amateur.js').AmateurInvitation;
  clubId: string;
  clubName: string;
  tag: string;
  tier: ClubTier;
  region: string;
  monthlySalary: number;
  clubArchetype?: ClubArchetype;
  heritage?: number;
  seasonGoalPreview?: string;
  failureRisk?: string;
  teamStatus?: 'starter' | 'trial' | 'rotation';
  teamStatusUntilRound?: number;
  joinMode?: PlayerJoinMode;
}

export interface PendingDeparture {
  slotId: string;           // 即将离队的队友 id（'slot-1' … 'slot-4'）
  departureRound: number;   // 当前预测的离队回合
  rumorShown: boolean;      // 匿名预警事件（-7 回合）已触发
  revealed: boolean;        // 具名预警事件（-4 回合）已触发
  destTeamName: string;     // 目标俱乐部名称（来自 rivals）
  destClubId?: string;
  earlyRecruit: boolean;    // 玩家提前行动，新人质量更好
  baseWindowStartRound?: number;
  pressure?: number;
  pressureThreshold?: number;
  lastPressureRound?: number;
  lockedUntilRound?: number;
  reasonTags?: string[];
  retentionAttempted?: boolean;
  retentionAttemptRound?: number;
}

export type ForcedMatchResult = 'win' | 'loss';

export interface Loan {
  id: string;
  source?: 'bank' | 'friend';
  principal: number;
  interestRate: number;
  durationRounds?: number;
  remainingPrincipal: number;
  issuedRound: number;
  dueRound: number;
  paid: boolean;
  defaulted: boolean;
}

export interface PendingFamilyCrisis {
  amountNeeded: number;
  deadlineRound: number;
}

export interface SalaryTracker {
  lastPayRound: number;
  joinedRound: number;
  payCycle: number;
  originalMonthlySalary?: number;
  salaryRestoreRound?: number;
}

export type HousingTierId =
  | 'shared-housing'
  | 'basic-rental'
  | 'standard-apartment'
  | 'high-end-apartment'
  | 'owned-home';

export type HomeFacilityId = 'training-room' | 'review-room' | 'rest-room';
export type HousingCityId = 'local-city' | 'regional-hub' | 'major-hub' | 'low-cost-city';
export type HomeAssetActionId = 'rent-out' | 'stop-rental' | 'mortgage' | 'sell' | 'renovate';

export interface HomeFacilityState {
  trainingRoom: number;
  reviewRoom: number;
  restRoom: number;
}

export interface HomeAssetState {
  purchasePrice?: number;
  rentalResidence?: Exclude<HousingTierId, 'owned-home'>;
  lastRental?: { round: number; rent: number; living: number; accommodation: number; maintenance: number; repayment: number; net: number; travel: boolean };
  rentalCollected?: number;
  facilities: HomeFacilityState;
  renovationLevel: number;
  rentalActive?: boolean;
  mortgagePrincipal?: number;
}

export interface PlayerHousing {
  lastCost?: { round: number; net: number; rent: number };
  tier: HousingTierId;
  movedAtRound: number;
  cityId?: HousingCityId;
  assets?: HomeAssetState;
}

export interface CareerPeaks {
  highestStage: CareerCompetitiveStage;
  peakFame: number;
  peakStress: number;
  lowestConstitution: number;
}

export interface TeamCareer {
  longestTeamName?: string;
  longestTeamTag?: string;
  longestTeamTier?: ClubTier;
  longestTeamRounds: number;
}

export interface DynamicState<TEvent extends GameEventPublic = GameEventPublic> {
  stress: number;
  fame: number;
  restRounds: number;
  stressMaxRounds: number;
  lastRoundEventCount?: number;
  year: number;
  week: number;
  /** Day in the current weekly plan, 1 for pre-calendar saves. */
  day?: number;
  scheduleChanges?: import('./calendar.js').ScheduleChange[];
  pendingMatch: PendingMatch | null;
  tournamentContext?: TournamentContext<TEvent>;
  actionPoints: number;
  currentWeekRoutineActions?: string[];
  lastWeekRoutineActions?: string[];
  shopCooldowns: Record<string, number>;
  weeklyShopPurchases: Record<string, { year: number; week: number; count: number }>;
  weeklyTeamActions: Record<string, { year: number; week: number; count: number }>;
  team: PlayerTeam | null;
  unattachedSinceRound?: number;
  pendingApplication: PendingApplication | null;
  qualificationSlots: Record<string, number>;
  teamQualificationSlots: Record<string, number>;
  qualificationSlotBatches?: QualificationSlotBatch[];
  teamQualificationSlotBatches?: QualificationSlotBatch[];
  consecutiveLosses: number;         // 连续赛事失利计数
  seasonInjuryRestWeeks?: number;
  everHadTeam: boolean;               // 是否曾拥有过战队（用于结局判定）
  contractRenewals: number;           // 续约次数（用于 loyal-veteran 结局）
  forceNextEvent: string | null;
  forceMatchResult: ForcedMatchResult | null;
  bailoutCooldown: number;
  teamBailoutCooldown: number;
  consecutiveBrokeRounds: number;
  creditScore: number;
  familyBailoutCount: number;
  pendingFamilyCrisis?: PendingFamilyCrisis;
  housing?: PlayerHousing;
  roundCombos: RoundCombo[];
  careerPeaks?: CareerPeaks;
  teamCareer?: TeamCareer;
}

export interface ActionResult {
  actionId: string;
  actionLabel: string;
  success: boolean;
  roll: number;
  dc: number;
  naturalRoll?: number;
  narrative: string;
  feelChange: number;
  tiltChange?: number;
  fatigueChange: number;
  stressChange: number;
  growthKey?: StatKey;
  growthAmount?: number;
  newStats: Stats;
  newVolatile: VolatileState;
  comboTriggeredLabels?: string[];
  comboAddedLabels?: string[];
  statusEffects?: string[];
}

export interface TeamActionResult {
  actionId: string;
  label: string;
  success: boolean;
  roll: number;
  dc: number;
  narrative: string;
  effects: string[];
  teammateId?: string;
  comboTriggeredLabels?: string[];
  comboAddedLabels?: string[];
}

export interface Player<TEvent extends GameEventPublic = GameEventPublic> extends DynamicState<TEvent> {
  /** Full 48-plan seasons completed before upgrading this career. */
  legacySeasons?: number;
  ladder?: import('./ladder.js').LadderRecord;
  amateur?: import('./amateur.js').AmateurSquad;
  amateurNote?: string;
  amateurScout?: import('./amateur.js').AmateurScout;
  amateurScoutNote?: string;
  amateurScoutAfter?: number;
  amateurLeftRound?: number;
  management?: import('./management.js').ManagementState;
  director?: import('./worldDirector.js').WorldDirectorState;
  life?: import('./careerLife.js').CareerLife;
  investment?: import('./investment.js').InvestmentState;
  economy?: import('./economy.js').EconomyState;
  lifeStory?: import('./lifeStory.js').LifeStory;
  development?: import('./development.js').Development;
  name: string;
  age: number;
  stats: Stats;
  // ── 状态系统 ──
  volatile: VolatileState;
  // ── 手感上限（外设升级可提升，默认 3，范围 2.5~5）──
  feelCap: number;
  // ── 外设等级（0~4，决定下次购买价格）──
  peripheralTier: number;
  // ── Buff 系统 ──
  buffs: Buff[];
  // ── 累计训练成长（旧存档上限 30）──
  growthSpent: number;
  // ──
  traits: string[];
  backgroundId: string;
  originRegion: string;
  stage: Stage;
  round: number;
  tags: string[];
  tagExpiry: Record<string, number>; // tag → round number when it expires
  rivals: Rival[];
  tournamentParticipations: number;
  tournamentChampionships: number;
  tierParticipations: Record<string, number>;
  tierChampionships: Record<string, number>;
  championshipSeries?: Record<string, number>;
  stagePressure?: StagePressureState;
  promotionPending: Stage | null;
  promotionCooldown: number;
  pendingOffer: TeamOffer | null;
  ownedItems: string[];
  loans: Loan[];
  salaryTracker: SalaryTracker | null;
  pawnedItemIds: string[];
  roster: Teammate[] | null;
  preferredRole: TeammateRole | null;
  activeRole: TeammateRole | null;
  roleCrystallized: boolean;
  activeRoleRounds: number;
  roleTransition: RoleTransition | null;
  teamTrust: number;
  visibleTeamIdentity?: VisiblePlayerTeamIdentity;
  teamIdentitySinceRound?: number;
  pendingDeparture?: PendingDeparture;
}

export interface ChoicePublic {
  id: string;
  label: string;
  description: string;
  careerWarning?: string;
}

export interface GameEventPublic {
  travel?: { from:number; to:number; key:string };
  roundPreview?: import('./roundCalls.js').RoundPreview;
  id: string;
  type: EventType;
  title: string;
  narrative: string;
  choices: ChoicePublic[];
}

export interface WeeklyNewsItem {
  id: string;
  eventId: string;
  type: EventType;
  title: string;
  narrative: string;
  report?: WeeklyNewsReport;
  source?: WeeklyNewsSource;
  createdAt: string;
}

export interface WeeklyNewsReport {
  kind: 'world-tournament';
  stage?: string;
  scoreline?: string;
  champion?: string;
  runnerUp?: string;
  darkHorse?: string;
  bracketSize?: number;
  participants?: Array<{
    clubId: string;
    clubName: string;
    seed: number;
    vrsScore: number;
    power: number;
    form: number;
  }>;
}

export interface WeeklyNewsSource {
  day?: number;
  kind: 'world-tournament' | 'world-club-season' | 'world-transfer' | 'broadcast';
  year?: number;
  week?: number;
  tournamentId?: string;
  clubId?: string;
  resultId?: string;
}

export type StatDelta = Partial<Omit<Stats, 'money'>>;
export type CoreStatKey = Exclude<StatKey, 'money'>;

export interface MatchStats {
  roundCall?: import('./roundCalls.js').RoundCall;
  kills: number;
  deaths: number;
  assists: number;
  headshotRate: number;
  rating: number;
  teamScore: number;
  enemyScore: number;
}

export interface SeriesMapSummary {
  roundCall?: import('./roundCalls.js').RoundCall;
  mapNumber: number;
  mapName: string;
  teamScore: number;
  enemyScore: number;
}

export type ResultTier = 'critical_success' | 'success' | 'failure' | 'critical_failure';

export type EventSequenceType =
  | 'test-sequence'
  | 'tournament-series'
  | 'club-interview'
  | 'team-onboarding'
  | 'family-crisis'
  | 'team-conflict'
  | 'tournament-context'
  | 'custom';

export type EventSequenceDynamicKind =
  | 'tournament-map'
  | 'tournament-break'
  | 'tournament-series-decider'
  | 'interview-question'
  | 'family-crisis-step'
  | 'team-conflict-step'
  | 'ai-generated-step';

export type EventSequenceCondition =
  | { kind: 'series-score-reached'; wins: number }
  | { kind: 'context-flag'; key: string; value: unknown }
  | { kind: 'player-tag'; tag: string }
  | { kind: 'player-missing-tag'; tag: string };

export type EventSequenceContext = Record<string, unknown>;

export interface EventSequenceStep<TEvent extends GameEventPublic = GameEventPublic> {
  id: string;
  eventId?: string;
  dynamicEventKind?: EventSequenceDynamicKind;
  generatedEvent?: TEvent;
  completeSequenceAfter?: boolean;
  optional?: boolean;
  skipIf?: EventSequenceCondition;
}

export interface EventSequence<TEvent extends GameEventPublic = GameEventPublic> {
  id: string;
  type: EventSequenceType;
  currentIndex: number;
  steps: EventSequenceStep<TEvent>[];
  startedRound: number;
  mustCompleteInCurrentRound: boolean;
  status: 'active' | 'completed' | 'cancelled';
  context: EventSequenceContext;
  cancelReason?: string;
}

export interface RoundResult {
  playedDate?: import('./calendar.js').GameDate;
  matchDay?: number;
  roundCall?: import('./roundCalls.js').RoundCall;
  round: number;
  /** One-based week of this choice. `round` counts completed weeks after settlement. */
  playedRound?: number;
  eventId: string;
  eventType: EventType;
  eventTitle: string;
  teamSnapshot?: RoundTeamSnapshot;
  opponentSnapshot?: Pick<PendingMatchOpponent,'clubId'|'name'>;
  choiceId: string;
  choiceLabel: string;
  success: boolean;
  resultTier?: ResultTier;
  roll: number;
  dc: number;
  naturalRoll?: number;
  narrative: string;
  statChanges: StatDelta;   // 实际核心属性变化（极小，来自成长系统）
  newStats: Stats;
  stageBefore: Stage;
  stageAfter: Stage;
  tagsAdded: string[];
  tagsRemoved: string[];
  passiveEffects: string[];
  qualificationChanges: string[];
  stressChange: number;
  fameChange: number;
  // ── 新增：状态变化（主要展示项）──
  feelChange: number;
  tiltChange: number;
  fatigueChange: number;
  buffsAdded: Buff[];
  matchStats?: MatchStats;
  seriesScore?: {
    player: number;
    opponent: number;
  };
  seriesStepKind?: 'map' | 'break' | 'final';
  seriesMapIndex?: number;
  seriesMapCount?: number;
  seriesMapName?: string;
  seriesMaps?: SeriesMapSummary[];
  sequenceId?: string;
  sequenceType?: EventSequenceType;
  sequenceStepIndex?: number;
  sequenceStepCount?: number;
  sequenceFinal?: boolean;
  createdAt: string;
}

export type SessionStatus = 'active' | 'ended';
export type RoundPhase = 'action' | 'event';

export interface SessionState<TEvent extends GameEventPublic = GameEventPublic> {
  id: string;
  apiToken: string;
  player: Player<TEvent>;
  phase: RoundPhase;
  currentEvent: GameEventPublic | null;
  queuedEvents?: GameEventPublic[];
  weeklyNews?: WeeklyNewsItem[];
  roundPlan?: RoundPlan;
  activeEventSequence?: EventSequence<TEvent>;
  history: RoundResult[];
  status: SessionStatus;
  ending?: string;
  createdAt: string;
  updatedAt: string;
  leaderboard: LeaderboardTeam[];
  worldClubs?: WorldClubPool;
  worldClubsVersion?: number;
  matchStreakVersion?: number;
  activeTournamentInstance?: TournamentInstance | null;
  tournamentHistory?: TournamentInstanceSummary[];
  transferRumors?: TransferRumor[];
  transferHistory?: TransferRecord[];
  debugTeamIdentity?: TeamIdentityDebug;
  debugRole?: RoleDebug;
}

export interface SessionSummary {
  id: string;
  name: string;
  stage: Stage;
  round: number;
  status: SessionStatus;
  ending: string | null;
  createdAt: string;
  updatedAt: string;
}

export type EventTone = 'heavy' | 'tense' | 'light';
export type ThemeGroup = 'team' | 'competition' | 'money-life' | 'media' | 'growth';
export type RoundArchetype = 'major-single' | 'team-drama' | 'money' | 'media' | 'growth' | 'quiet';

export interface RoundTheme {
  type: EventType;
  group: ThemeGroup;
  tags: string[];
}

export interface RoundPlan {
  archetype: RoundArchetype;
  theme?: RoundTheme;
  tone?: EventTone;
  targetCount: number;
  servedCount: number;
  servedEventIds: string[];
  hardDecisionCap: number;
  servedHardDecisions: number;
}

// ── 晋级检查 ──────────────────────────────────────────────────
export interface PromotionCheck {
  canPromote: boolean;
  to?: Stage;
  reasons: string[];
}
