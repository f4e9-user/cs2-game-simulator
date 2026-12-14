import { advanceWithinPlan } from './dailyCalendar.js';
import { planDays, roundPoint } from '../../../shared/calendar.js';
import { type AiEventCacheEnvelope, buildAiPickCandidates } from '../ai/eventCache.js';
import type {
  EventDef,
  GameSession,
  LeaderboardTeam,
  Player,
  RoundPlan,
  RoundResult,
  WeeklyNewsItem,
} from '../types.js';
import { pickEvent, pickRoundEvent, toPublicEvent } from './events.js';
import { isPoachEvent } from './poach.js';
import { assertNoActiveEventSequence } from './phase.js';
import { makeRng } from './resolver.js';
import {
  composeRoundPlan,
  deriveRecentThemeGroups,
  isMajorSingleAnchor,
  markRoundPlanServed,
  reconcileRoundPlan,
} from './roundPlan.js';
import { prepareRoundEventPresentation } from './roundPresentation.js';
import { archiveInterruptedEntry } from './tournamentInstance.js';
import { hashString, nowIso } from './utils.js';
import { resolveClubDisplayInfo, tickWorldClubRuntimes } from './worldClubs.js';
import { buildWorldTournamentNews, buildWorldTransferNews, historicalClubName } from './worldNews.js';

type EventImportance = 'critical' | 'important' | 'minor' | 'news' | 'background';

function isNewsOnlyEvent(event: EventDef): boolean {
  return event.type === 'broadcast' ||
    event.id.startsWith('broadcast-') ||
    (event.requireTags ?? []).includes('major-broadcast');
}

function eventImportance(event: EventDef): EventImportance {
  if (event.severity) return event.severity;
  if (isNewsOnlyEvent(event)) return 'news';
  if (
    event.type === 'match' ||
    event.type === 'tournament-context' ||
    event.type === 'bailout' ||
    event.id.startsWith('promotion-') ||
    event.id.startsWith('tourney-') ||
    event.id === 'family-crisis-illness' ||
    event.id === 'chain-team-conflict'
  ) {
    return 'critical';
  }
  if (
    event.type === 'team' ||
    event.type === 'tryout' ||
    event.type === 'chains' ||
    event.type === 'agent' ||
    event.type === 'stress'
  ) {
    return 'important';
  }
  return 'minor';
}

function toWeeklyNewsItem(event: EventDef, session: GameSession): WeeklyNewsItem {
  const publicEvent = toPublicEvent(event, session.player.rivals, session.player.roster ?? []);
  return {
    id: `${session.player.round ?? 0}-${event.id}`,
    eventId: event.id,
    type: event.type,
    title: publicEvent.title,
    narrative: publicEvent.narrative,
    createdAt: nowIso(),
  };
}

function clubName(session: GameSession, clubId: string, season: number): string {
  const historical = historicalClubName(session, clubId, season);
  const info = resolveClubDisplayInfo(session, clubId);
  if (!info || info.name !== historical) return historical;
  return `${info.name} (${info.tag})`;
}

function buildWorldNewsForRound(session: GameSession): WeeklyNewsItem[] {
  const existingIds = new Set((session.weeklyNews ?? []).map((item) => item.eventId));
  const summaries = session.worldClubs?.seasonSummaries ?? [];
  const items: WeeklyNewsItem[] = [];
  for (const summary of summaries) {
    const eventId = `world-club-season-summary:${summary.season}:${summary.round}`;
    if (existingIds.has(eventId)) continue;
    const segments: string[] = [];
    if (summary.darkHorseClubIds.length > 0) {
      segments.push(`${clubName(session, summary.darkHorseClubIds[0]!, summary.season)} 成为本赛季黑马`);
    }
    if (summary.promotedClubIds.length > 0) {
      segments.push(`${clubName(session, summary.promotedClubIds[0]!, summary.season)} 完成升级`);
    }
    if (summary.fallenClubIds.length > 0) {
      segments.push(`${clubName(session, summary.fallenClubIds[0]!, summary.season)} 排名下滑`);
    }
    if (summary.majorNewFaceClubIds.length > 0) {
      segments.push(`${clubName(session, summary.majorNewFaceClubIds[0]!, summary.season)} 拿到大赛机会`);
    }
    if (segments.length === 0) continue;
    items.push({
      id: eventId,
      eventId,
      type: 'broadcast',
      title: '世界战队赛季动态',
      narrative: segments.join('，') + '。',
      source: {
        kind: 'world-club-season',
        year: summary.season,
        week: roundPoint(summary.round, session.player).week,
        resultId: eventId,
      },
      createdAt: nowIso(),
    });
  }
  const tournamentNews = buildWorldTournamentNews(session);
  for (const item of tournamentNews) {
    if (existingIds.has(item.eventId) || items.some((entry) => entry.eventId === item.eventId)) continue;
    items.push(item);
  }
  const transferNews = buildWorldTransferNews(session);
  for (const item of transferNews) {
    if (existingIds.has(item.eventId) || items.some((entry) => entry.eventId === item.eventId)) continue;
    items.push(item);
  }
  return items;
}

function buildWeeklyEventSeed(
  session: GameSession,
  recentThemeGroups: ReturnType<typeof deriveRecentThemeGroups>,
  aiEvents?: EventDef[],
  aiEventCache?: AiEventCacheEnvelope,
): { pickedEvent: EventDef | null; newsItems: WeeklyNewsItem[] } {
  const newsItems: WeeklyNewsItem[] = [...buildWorldNewsForRound(session)];
  const excludedEventIds = new Set<string>();
  const recentEventIds = session.history.slice(-2).map((r) => r.eventId);
  const aiEventCandidates = buildAiPickCandidates(aiEventCache, session.player, session.history);
  let pickedEvent: EventDef | null = null;
  while (true) {
    const candidate = pickEvent({
      player: session.player,
      recentEventIds: [...recentEventIds, ...excludedEventIds],
      rng: makeRng(hashString(`${session.id}:${session.player.round}:${[...excludedEventIds].join(':')}:queue`)),
      leaderboard: session.leaderboard,
      aiEvents,
      aiEventCandidates,
      // Once a decision is locked, only bulletins can still enter the feed.
      // Don't draw and discard the entire remaining decision pool.
      include: pickedEvent ? event => eventImportance(event) === 'news' : undefined,
      excludedEventIds: [...excludedEventIds],
      recentThemeGroups,
      session,
    });
    if (!candidate) break;
    excludedEventIds.add(candidate.id);
    const importance = eventImportance(candidate);
    if (importance === 'news') {
      newsItems.push(toWeeklyNewsItem(candidate, session));
      continue;
    }
    if (importance === 'background') continue;
    if (!pickedEvent) {
      pickedEvent = candidate;
    }
  }
  return { pickedEvent, newsItems };
}

function continueWithQueuedEvents(
  session: GameSession,
  nextPlayer: Player,
  result: RoundResult,
  ending: string | undefined,
  worldSession: GameSession,
  leaderboard: LeaderboardTeam[],
): { session: GameSession; result: RoundResult } {
  const [nextEvent, ...restQueuedEvents] = ending ? [] : session.queuedEvents ?? [];
  const updated: GameSession = {
    ...worldSession,
    player: nextPlayer,
    phase: nextEvent ? 'event' : 'action',
    currentEvent: nextEvent ?? null,
    queuedEvents: restQueuedEvents,
    weeklyNews: worldSession.weeklyNews ?? session.weeklyNews ?? [],
    activeEventSequence: undefined,
    roundPlan: undefined,
    history: [...session.history, result],
    status: ending ? 'ended' : 'active',
    ending: ending ?? session.ending,
    updatedAt: nowIso(),
    leaderboard,
  };
  return { session: ending ? archiveInterruptedEntry(updated) : updated, result };
}

interface FollowupDecision {
  event: EventDef;
  plan: RoundPlan;
}

function isSingleDecision(event: EventDef): boolean {
  return isMajorSingleAnchor(event) || isPoachEvent(event.id) || event.id === 'chain-club-response' || event.id === 'chain-club-youth-score';
}

// Make the decision once, before the calendar, upkeep and AP are settled.
// A shortened plan or an empty candidate pool must finish the week normally.
export function pickFollowupDecision(
  session: GameSession,
  nextPlayer: Player,
  event: EventDef,
  result: { endRun: boolean; resultTier: string; tagsAdded: string[] },
  aiEvents?: EventDef[],
  aiEventCache?: AiEventCacheEnvelope,
): FollowupDecision | null {
  if (!session.roundPlan || isSingleDecision(event)) return null;
  const reconciled = reconcileRoundPlan(session.roundPlan, nextPlayer, result);
  if (!reconciled || reconciled.targetCount <= reconciled.servedCount) return null;

  const recentEventIds = [...session.history.slice(-2).map((r) => r.eventId), ...(reconciled?.servedEventIds ?? [])];
  const recentThemeGroups = deriveRecentThemeGroups(session.history);
  const excludedEventIds = new Set<string>(reconciled.servedEventIds ?? []);
  let pickedEvent: EventDef | null = null;

  for (let attempts = 0; attempts < 12; attempts += 1) {
    const candidate = pickRoundEvent({
      player: nextPlayer,
      session,
      recentEventIds,
      rng: makeRng(hashString(`${session.id}:${nextPlayer.round}:${[...excludedEventIds].join(':')}:round-plan`)),
      leaderboard: session.leaderboard,
      aiEvents,
      aiEventCandidates: buildAiPickCandidates(aiEventCache, nextPlayer, session.history),
      excludedEventIds: [...excludedEventIds],
      recentThemeGroups,
    }, reconciled);
    if (!candidate) break;
    const importance = eventImportance(candidate);
    excludedEventIds.add(candidate.id);
    if (importance === 'news' || importance === 'background') {
      continue;
    }
    pickedEvent = candidate;
    break;
  }

  if (!pickedEvent) return null;

  const plan = markRoundPlanServed(reconciled, pickedEvent);
  if (isSingleDecision(pickedEvent)) plan.targetCount = plan.servedCount;
  return { event: pickedEvent, plan };
}

export function continueRound(
  session: GameSession,
  result: RoundResult,
  ending: string | undefined,
  worldSession: GameSession,
  leaderboard: LeaderboardTeam[],
  followup: FollowupDecision | null,
): { session: GameSession; result: RoundResult } {
  if (followup && !ending) {
    const presentation = prepareRoundEventPresentation(
      { ...worldSession, activeEventSequence: undefined },
      followup.event,
    );
    return {
      session: {
        ...worldSession,
        phase: 'event',
        currentEvent: presentation.currentEvent,
        queuedEvents: [],
        activeEventSequence: presentation.activeEventSequence,
        roundPlan: followup.plan,
        updatedAt: nowIso(),
        leaderboard,
      },
      result,
    };
  }

  // Older saves may contain an explicit queue instead of a weekly plan.
  const nextPlayer = session.roundPlan
    ? { ...worldSession.player, lastRoundEventCount: session.roundPlan.servedCount }
    : worldSession.player;
  return continueWithQueuedEvents(session, nextPlayer, result, ending, worldSession, leaderboard);
}

export interface EndActionPhaseResult {
  session: GameSession;
  pickedEvent: EventDef | null;
}

export function endActionPhase(
  session: GameSession,
  aiEvents?: EventDef[],
  aiEventCache?: AiEventCacheEnvelope,
): EndActionPhaseResult {
  if (session.status !== 'active') throw new Error('session is not active');
  assertNoActiveEventSequence(session);
  const sessionPhase = session.phase ?? (session.currentEvent ? 'event' : 'action');
  if (sessionPhase !== 'action') throw new Error('not in action phase');

  const p = session.player;
  const matchPlan = p.pendingMatch?.resolveYear === p.year && p.pendingMatch.resolveWeek === p.week;
  // Match travel stops at each fixture; other plans can go straight to the decision.
  const dated = matchPlan ? session : advanceWithinPlan(session, planDays(p.year, p.week));
  const workingSession = tickWorldClubRuntimes(dated, p.round ?? 0, 'round');
  const seed = buildWeeklyEventSeed(workingSession, deriveRecentThemeGroups(workingSession.history), aiEvents, aiEventCache);
  const pickedEvent = seed.pickedEvent;
  const roundPlan = pickedEvent ? composeRoundPlan(workingSession, pickedEvent) ?? undefined : undefined;
  if (pickedEvent && roundPlan && isSingleDecision(pickedEvent)) {
    roundPlan.targetCount = 1;
    roundPlan.archetype = 'major-single';
  }
  const presentation = prepareRoundEventPresentation(workingSession, pickedEvent);
  const currentEvent = presentation.currentEvent;
  const updated: GameSession = {
    ...workingSession,
    phase: currentEvent ? 'event' : 'action',
    currentEvent,
    queuedEvents: [],
    weeklyNews: [...(workingSession.weeklyNews ?? []), ...seed.newsItems],
    activeEventSequence: presentation.activeEventSequence,
    roundPlan,
    updatedAt: nowIso(),
  };

  return { session: updated, pickedEvent };
}
