import type * as Game from '../../shared/game.js';
import type {
  Buff, ClubTier, CoreStatKey, PersonalityTag, RosterStyle, Stage,
  StatKey, TeamIdentity, TeammateRole,
} from '../../shared/game.js';

export type * from '../../shared/game.js';

// The engine resolves generated events using the full definition. Client
// contracts use the same model with the public event view by default.
export type TournamentContextEventRef = Game.TournamentContextEventRef<EventDef>;
export type TournamentContext = Game.TournamentContext<EventDef>;
export type DynamicState = Game.DynamicState<EventDef>;
export type Player = Game.Player<EventDef>;
export type EventSequenceStep = Game.EventSequenceStep<EventDef>;
export type EventSequence = Game.EventSequence<EventDef>;
// Private progression state is stored separately from the public player.
export type GameSession = Game.SessionState<EventDef> & { talent?: import('./engine/talent.js').Talent; sentiment?: number };

export type AgeBand = 'rising-talent' | 'ascending' | 'prime' | 'veteran' | 'twilight';

export interface AgeStatModifier {
  agilityDelta: number;
  constitutionDelta: number;
  intelligenceDelta: number;
  mentalityDelta: number;
  experienceDelta: number;
  agilityGrowthMultiplier: number;
  constitutionGrowthMultiplier: number;
  intelligenceGrowthMultiplier: number;
  mentalityGrowthMultiplier: number;
  experienceGrowthMultiplier: number;
}

export interface ClubManagementModifiers {
  teamPracticeDc?: number;
  teamPracticeGrowthMultiplier?: number;
  teamMeetingDc?: number;
  lockerRoomTalkDc?: number;
  stressMultiplier?: number;
  fatigueMultiplier?: number;
}

export interface ClubPoliticsBias {
  callerWeight: number;
  starWeight: number;
  coachControl: number;
  conflictRisk: number;
}

export interface ClubProfile {
  clubId: string;
  rosterStyle: RosterStyle;
  roleBias: Partial<Record<TeammateRole, number>>;
  traitBias: Record<string, number>;
  personalityBias: Partial<Record<PersonalityTag, number>>;
  identityBias: Partial<Record<TeamIdentity, number>>;
  fitWeights: Partial<Record<StatKey, number>>;
  preferredTraitTags: string[];
  managementModifiers: ClubManagementModifiers;
  politicsBias: ClubPoliticsBias;
}

export type CoreStatDelta = Partial<Record<CoreStatKey, number>>;

export interface StateDelta {
  feel?: number;
  tilt?: number;
  fatigue?: number;
  stress?: number;
}

export interface ResourceDelta {
  money?: number;
  fame?: number;
  points?: number;
  actionPoints?: number;
}

export interface ProgressionDelta {
  stageSet?: Stage;
  stageDelta?: number;
  teamTierSet?: ClubTier;
  injuryRestRounds?: number;
  endRun?: boolean;
  endReason?: string;
}

export interface TagDelta {
  add?: string[];
  remove?: string[];
  cooldowns?: Record<string, number>;
}

export interface EffectDelta {
  buffAdd?: Buff;
  buffRemoveId?: string;
  teamTrustDelta?: number;
  teamChemistryDelta?: number;
  targetTeammateChemistryDelta?: number;
  targetIdentity?: TeamIdentity;
  opposingTargetTeammateChemistryDelta?: number;
  opposingTargetIdentity?: TeamIdentity;
}

// --- Internal-only engine types ---

export interface Outcome {
  narrative: string;
  coreGrowth?: CoreStatDelta;
  stateDelta?: StateDelta;
  resourceDelta?: ResourceDelta;
  progression?: ProgressionDelta;
  tags?: TagDelta;
  effects?: EffectDelta;
  dailyGrowth?: CoreStatKey;
}

export interface DetectionCheck {
  chanceByStage: Partial<Record<Stage, number>>;
}

export interface ChoiceDef extends Game.ChoicePublic {
  isRefusal?: boolean;
  check: {
    /** A voluntary decision with no skill check or critical result. */
    automatic?: boolean;
    primary: StatKey;
    secondary?: StatKey;
    dc: number;
    traitBonuses?: Record<string, number>;
    traitPenalties?: Record<string, number>;
    detection?: DetectionCheck;
  };
  success: Outcome;
  failure: Outcome;
}

/**
 * 事件级叙事覆写元数据。
 * 用于覆盖事件类型默认的叙事语义，供 LLM Prompt 构建时注入精准的情感/冲突上下文。
 * 所有字段均为可选，未指定时 fallback 到事件类型默认元数据。
 */
export interface EventNarrativeOverride {
  eventId: string;
  emotionTone?: string;
  playerStance?: string;
  conflictType?: string;
  traitReactions?: Record<string, { emphasis: string[]; avoid: string[] }>;
  narrativeConstraints?: string[];
}

export type EventSeverity = 'critical' | 'important' | 'minor' | 'news' | 'background';

export interface EventDef extends Game.GameEventPublic {
  stages: Stage[];
  difficulty: number;
  weight?: number;
  requireTags?: string[];
  forbidTags?: string[];
  choices: ChoiceDef[];
  severity?: EventSeverity;
  narrativeMeta?: EventNarrativeOverride;
}

export interface Env {
  DB: D1Database;
  KV: KVNamespace;
  LOCAL_QWEN_KEY?: string;
  AI_PROVIDER?: string;
  AI_MODEL?: string;
  AI_BASE_URL?: string;
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  AI?: unknown;
}
