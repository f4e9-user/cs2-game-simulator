import type { CareerInsight } from './careerInsight.js';
import type { PromotionCheck, RoundResult, SessionState, Stats, Trait } from './game.js';

export type * from './game.js';
export type * from './careerInsight.js';
export type { ChoicePublic as Choice, GameEventPublic as GameEvent } from './game.js';

// The public response augments a session without persisting derived advice.
export interface GameSession extends SessionState {
  promotion?: PromotionCheck;
  careerInsight?: CareerInsight;
}

export interface StartGameRequest {
  lifeStory?: import('./lifeStory.js').LifeStoryInput;
  name: string;
  traitIds: string[];
  backgroundId?: string;
  originRegion?: string;
  stats?: Stats;
}

export interface StartGameResponse extends GameSession {
  sessionId: string;
}

export interface RollTraitsResponse {
  traits: Trait[];
}

export type ChoiceRequest =
  | { choiceId: string; customAction?: string }
  | { choiceId?: string; customAction: string };

export interface ChoiceResponse extends GameSession {
  result: RoundResult;
}

// Live play refreshes only the current state. Full reads remain the source of
// session identity, complete decision history, and the saved world simulation.
export type WeeklySessionView = Pick<GameSession,
  'player' | 'phase' | 'currentEvent' | 'queuedEvents' | 'roundPlan' | 'status' | 'ending' |
  'careerInsight' | 'leaderboard' | 'activeTournamentInstance' | 'tournamentHistory' | 'weeklyNews'
> & {
  activeEventSequence?: GameSession['activeEventSequence'] | null;
  weeklyNewsTotal?: number;
};

export type WeeklyChoiceResponse = WeeklySessionView & Pick<ChoiceResponse, 'result' | 'promotion'>;
