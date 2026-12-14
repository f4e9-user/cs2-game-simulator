import { PLANS_PER_YEAR } from '../../../../shared/calendar.js';
import { travelWindow } from '../matchDays.js';
import { getRoundPreview } from '../choiceResolution.js';
import { playerTerms, playerWorld, publicNews } from '../clubPublic.js';
import { buildCareerGoal } from '../careerGoal.js';
import { teammateHistory } from '../leagueHistory.js';
import { getTournament } from '../../data/tournaments.js';
import type { GameSession } from '../../types.js';
import { evaluateGoalProgress, seasonGoalLabel, seasonGoalStatus } from '../seasonGoal.js';
import { buildActionRecommendations } from './actionRecommendation.js';
import { buildApplicationMilestone } from './applicationInsight.js';
import { buildCalendarBlocks } from './calendarBlocks.js';
import { buildBlockerInsights, buildEventExplanations } from './eventReason.js';
import { buildOnboardingInsight } from './onboardingInsight.js';
import { buildProgressionMilestones, buildProgressionOpportunities, buildPromotionInsight, buildStageInsight, buildStagePressureInsight } from './progressionInsight.js';
import { buildRiskInsights } from './riskInsight.js';
import type { CareerInsight, PriorityInsight, SeasonGoalInsight } from './types.js';

type DebugOnlyResponseFields = 'debugTeamIdentity' | 'debugRole';
type PayloadControlFields = 'includeDebugFields';

export type SessionInsightPayload<T extends Record<string, unknown> = Record<string, never>> = Omit<GameSession, DebugOnlyResponseFields | 'talent'> & Omit<T, DebugOnlyResponseFields | PayloadControlFields> & {
  careerInsight: CareerInsight;
};

export type DebugSessionInsightPayload<T extends Record<string, unknown> = Record<string, never>> = Omit<GameSession, DebugOnlyResponseFields | 'talent'> & Omit<T, PayloadControlFields> & Pick<GameSession, DebugOnlyResponseFields> & {
  careerInsight: CareerInsight;
};

type SessionPayloadControls = {
  includeDebugFields?: boolean;
};

type SessionPayloadOverrides<T extends Record<string, unknown>> = T & SessionPayloadControls;

function buildPriorities(insight: Pick<CareerInsight, 'milestones' | 'risks'>): PriorityInsight[] {
  const priorities: PriorityInsight[] = [];
  const topRisk = insight.risks[0];
  if (topRisk && topRisk.severity !== 'info') {
    priorities.push({
      id: `risk:${topRisk.id}`,
      title: topRisk.title,
      detail: topRisk.reason,
      priority: topRisk.severity === 'danger' ? 'high' : 'medium',
    });
  }

  const milestone = insight.milestones[0];
  if (milestone) {
    priorities.push({
      id: `milestone:${milestone.id}`,
      title: milestone.title,
      detail: milestone.nextStep ?? milestone.progressText,
      priority: milestone.status === 'ready' ? 'high' : 'medium',
    });
  }

  return priorities.slice(0, 3);
}

function buildSeasonGoalInsight(session: GameSession): SeasonGoalInsight | undefined {
  const team = session.player.team;
  if (!team) return undefined;
  const runtime = session.worldClubs?.runtimeByClubId[team.clubId];
  const season = session.player.year ?? 1;
  const goal = [runtime?.seasonGoal, team.seasonGoal].find((candidate) => candidate?.season === season);
  if (!goal) return undefined;
  const label = seasonGoalLabel(goal);
  const managementPatience = runtime?.managementPatience ?? team.managementPatience ?? 60;
  const rebuildPressure = runtime?.rebuildPressure ?? team.rebuildPressure ?? 0;
  const weeksLeftInSeason = Math.max(0, PLANS_PER_YEAR - (session.player.week ?? 1));
  // Staying in a tier is decided at rollover. Until then only completed weeks count.
  const { progress, progressDetail } = goal.type === 'survive-tier' && runtime?.lastTierChange?.season !== season
    ? { progress: Math.max(0, (session.player.week ?? 1) - 1) / PLANS_PER_YEAR, progressDetail: undefined }
    : evaluateGoalProgress(session, runtime, goal);
  const previous = session.worldClubs?.seasonSummaries?.find((summary) =>
    summary.season === season - 1 && summary.playerGoal?.clubId === team.clubId);
  const tone: SeasonGoalInsight['tone'] =
    managementPatience < 30 || rebuildPressure >= 70
      ? 'critical'
      : weeksLeftInSeason <= 4 && progress < 1 && goal.type !== 'survive-tier'
        ? 'warning'
        : progress >= 1
          ? 'encouraging'
          : 'neutral';
  return {
    clubId: team.clubId,
    type: goal.type,
    label,
    status: seasonGoalStatus(progress, false),
    progress,
    progressDetail,
    previous: previous?.playerGoal && {
      season: previous.season,
      label: previous.playerGoal.label,
      status: previous.playerGoal.status,
      progress: previous.playerGoal.progress,
    },
    weeksLeftInSeason,
    managementPatience,
    rebuildPressure,
    headline: tone === 'critical'
      ? `管理层压力升高：${label}`
      : label,
    tone,
  };
}

export function buildCareerInsight(session: GameSession, playerPoints = 0): CareerInsight {
  const goal = buildCareerGoal(session.player, playerPoints);
  const stage = buildStageInsight(session.player);
  const progression = buildProgressionMilestones(session.player, playerPoints, session.phase === 'event' || !!session.currentEvent, goal);
  const promotion = buildPromotionInsight(session.player, progression, playerPoints, goal);
  const application = buildApplicationMilestone(session);
  const milestones = application
    ? [application, ...(stage.stage === 'rookie' ? [] : progression)]
    : progression;
  if (application && stage.stage === 'rookie') {
    stage.summary = application.progressText;
    stage.mainObjective = application.title;
    promotion.progressText = application.progressText;
    promotion.nextStep = application.nextStep;
  }
  const stagePressure = buildStagePressureInsight(session.player);
  const seasonGoal = buildSeasonGoalInsight(session);
  const opportunities = buildProgressionOpportunities(session.player, playerPoints, goal);
  const calendarBlocks = buildCalendarBlocks(session, opportunities, playerPoints);
  const risks = buildRiskInsights(session.player);
  const recommendations = buildActionRecommendations(session, milestones, risks);
  const blockers = buildBlockerInsights(session);
  const explanations = buildEventExplanations(session);
  const partial = { milestones, risks };

  return {
    generatedAtRound: session.player.round ?? 0,
    stage,
    promotion,
    stagePressure,
    seasonGoal,
    teammateHistory: teammateHistory(session),
    headline: `${stage.label}｜${stage.mainObjective}`,
    onboarding: application ? undefined : buildOnboardingInsight(session.player),
    priorities: buildPriorities(partial),
    risks,
    recommendations,
    milestones,
    opportunities,
    calendarBlocks,
    blockers,
    explanations,
    compatibility: {
      legacyCareerGoalExposed: false,
      persistenceSafe: true,
    },
  };
}

export function buildSessionPayload<T extends Record<string, unknown> = Record<string, never>>(
  session: GameSession,
  overrides?: T & { includeDebugFields?: false },
): SessionInsightPayload<T>;
export function buildSessionPayload<T extends Record<string, unknown> = Record<string, never>>(
  session: GameSession,
  overrides: T & { includeDebugFields: true },
): DebugSessionInsightPayload<T>;
export function buildSessionPayload<T extends Record<string, unknown> = Record<string, never>>(
  session: GameSession,
  overrides?: SessionPayloadOverrides<T>,
): SessionInsightPayload<T> | DebugSessionInsightPayload<T> {
  const { talent: _talent, sentiment: _sentiment, debugTeamIdentity: _debugTeamIdentity, debugRole: _debugRole, ...persistedSession } = session;
  const { includeDebugFields, ...overrideFields } = (overrides ?? {}) as SessionPayloadOverrides<T>;
  const playerPoints = session.leaderboard?.find((team) => team.isPlayer)?.points ?? 0;
  const basePayload = {
    ...persistedSession,
    // The browser only downloads the current season's catalog. Resolve older
    // results by their original year-qualified IDs without rewriting the save.
    tournamentHistory: session.tournamentHistory?.map((summary) => {
      if (summary.tournamentName) return summary;
      const tournamentName = getTournament(summary.tournamentId)?.displayName
        ?? session.worldClubs?.tournamentSnapshots?.find((entry) => entry.tournamentId === summary.tournamentId)?.tournamentName;
      return tournamentName ? { ...summary, tournamentName } : summary;
    }),
    careerInsight: buildCareerInsight(session, playerPoints),
  };

  // The debug role inspector also shares this response. Keep the books
  // private there, and project after overrides so no route can undo it.
  const response = { ...basePayload, ...overrideFields } as GameSession;
  if (response.currentEvent) {
    const travel = travelWindow(session);
    if (travel) response.currentEvent = { ...response.currentEvent, travel };
    const preview = !travel && getRoundPreview(session);
    if (preview) response.currentEvent = { ...response.currentEvent, roundPreview: preview };
  }
  if (response.worldClubs) response.worldClubs = playerWorld(response.worldClubs);
  if (response.weeklyNews) response.weeklyNews = publicNews(response.weeklyNews);
  response.player = playerTerms(response.player);
  if (includeDebugFields) return response as DebugSessionInsightPayload<T>;
  delete response.debugTeamIdentity;
  delete response.debugRole;
  return response as SessionInsightPayload<T>;
}

export * from './types.js';
