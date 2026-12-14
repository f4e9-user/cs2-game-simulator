import { create } from 'zustand';
import type {
  CareerInsight,
  GameEvent,
  GameSession,
  EventSequence,
  LeaderboardTeam,
  Player,
  PromotionCheck,
  RoundPlan,
  RoundResult,
  SessionStatus,
  TeamOffer,
  ChoiceResponse,
  TournamentInstance,
  TournamentInstanceSummary,
  WeeklyNewsItem,
  WeeklySessionView,
  WeeklyChoiceResponse,
} from '@/lib/types';

interface GameState {
  sessionId: string | null;
  apiToken: string | null;
  player: Player | null;
  currentEvent: GameEvent | null;
  queuedEvents: GameEvent[];
  weeklyNews: WeeklyNewsItem[];
  weeklyNewsTotal: number;
  roundPlan: RoundPlan | null;
  activeEventSequence: EventSequence | null;
  history: RoundResult[];
  status: SessionStatus;
  ending: string | null;
  lastResult: RoundResult | null;
  promotion: PromotionCheck | null;
  careerInsight: CareerInsight | null;
  leaderboard: LeaderboardTeam[];
  activeTournamentInstance: TournamentInstance | null;
  tournamentHistory: TournamentInstanceSummary[];

  pendingOffer: TeamOffer | null;

  aiActive: boolean;
  loading: boolean;
  transitioning: boolean;
  error: string | null;

  setAiActive: (v: boolean) => void;
  hydrateFromSession: (session: GameSession) => void;
  syncWeeklySession: (session: WeeklySessionView) => void;
  applyChoiceResponse: (args: WeeklyChoiceResponse | ChoiceResponse) => void;
  setPlayer: (player: Player) => void;
  setActiveTournamentInstance: (activeTournamentInstance: TournamentInstance | null) => void;
  clearLastResult: () => void;
  setLoading: (loading: boolean) => void;
  setTransitioning: (v: boolean) => void;
  setError: (error: string | null) => void;
  reset: () => void;
}

// These fields are authoritative on both a full load and a weekly refresh.
// Session identity and the local timeline survive ordinary action updates.
function weeklyState(session: WeeklySessionView) {
  return {
    player: session.player,
    currentEvent: session.currentEvent,
    queuedEvents: session.queuedEvents ?? [],
    weeklyNews: session.weeklyNews ?? [],
    weeklyNewsTotal: session.weeklyNewsTotal ?? session.weeklyNews?.length ?? 0,
    roundPlan: session.roundPlan ?? null,
    activeEventSequence: session.activeEventSequence ?? null,
    status: session.status,
    ending: session.ending ?? null,
    careerInsight: session.careerInsight ?? null,
    leaderboard: session.leaderboard ?? [],
    activeTournamentInstance: session.activeTournamentInstance ?? null,
    tournamentHistory: session.tournamentHistory ?? [],
    pendingOffer: session.player.pendingOffer ?? null,
    error: null,
  };
}

export const useGameStore = create<GameState>((set) => ({
  sessionId: null,
  apiToken: null,
  player: null,
  currentEvent: null,
  queuedEvents: [],
  weeklyNews: [],
  weeklyNewsTotal: 0,
  roundPlan: null,
  activeEventSequence: null,
  history: [],
  status: 'active',
  ending: null,
  lastResult: null,
  promotion: null,
  careerInsight: null,
  leaderboard: [],
  activeTournamentInstance: null,
  tournamentHistory: [],
  pendingOffer: null,
  aiActive: false,
  loading: false,
  transitioning: false,
  error: null,

  hydrateFromSession: (session) =>
    set({
      ...weeklyState(session),
      sessionId: session.id,
      apiToken: session.apiToken,
      history: session.history,
      lastResult: session.history.at(-1) ?? null,
      promotion: session.promotion ?? null,
    }),

  syncWeeklySession: (session) => set(weeklyState(session)),

  applyChoiceResponse: (response) =>
    set((state) => ({
      ...weeklyState(response),
      // A terminal response (or an older server) supplies the full history.
      history: 'history' in response ? response.history : [...state.history, response.result],
      lastResult: response.result,
      promotion: response.promotion ?? state.promotion,
    })),

  setAiActive: (v) => set({ aiActive: v }),
  setPlayer: (player) => set({ player, pendingOffer: player.pendingOffer ?? null }),
  setActiveTournamentInstance: (activeTournamentInstance) => set({ activeTournamentInstance }),
  clearLastResult: () => set({ lastResult: null }),
  setLoading: (loading) => set({ loading }),
  setTransitioning: (v) => set({ transitioning: v }),
  setError: (error) => set({ error, loading: false }),
  reset: () =>
    set({
      sessionId: null,
      apiToken: null,
      pendingOffer: null,
      leaderboard: [],
      player: null,
      currentEvent: null,
      queuedEvents: [],
      weeklyNews: [],
      weeklyNewsTotal: 0,
      roundPlan: null,
      activeEventSequence: null,
      history: [],
      status: 'active',
      ending: null,
      lastResult: null,
      promotion: null,
      careerInsight: null,
      activeTournamentInstance: null,
      tournamentHistory: [],
      loading: false,
      error: null,
    }),
}));
