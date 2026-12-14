import { advanceWithinPlan } from '../engine/dailyCalendar.js';
import { calendarYear, planDays } from '../../../shared/calendar.js';
import { browseTournaments, flushReports, readReport } from '../engine/tournamentReport.js';
import { cupDay, moveToMatch } from '../engine/matchDays.js';
import { playerTerms, publicClub, weeklyHeadlines } from '../engine/clubPublic.js';
import { applyManagement } from '../engine/management.js';
import { applyLife } from '../engine/careerLife.js';
import { applyEconomyCommand, recordCash } from '../engine/economy.js';
import { applyInvestmentCommand } from '../engine/investment.js';
import { economyOf, type EconomyCommand } from '../../../shared/economy.js';
import type { InvestmentCommand } from '../../../shared/investment.js';
import { Hono } from 'hono';
import { resolveLifeStory } from '../../../shared/lifeStory.js';
import type { DevelopmentCommand } from '../../../shared/development.js';
import { rollTalent } from '../engine/talent.js';
import { startDevelopment, applyDevelopmentCommand } from '../engine/development.js';
import { generateEpilogue } from '../ai/epilogue.js';
import type { WeeklySessionView } from '../../../shared/types.js';
import { canWithdrawTournament, withdrawalPenalties } from '../../../shared/tournamentWithdrawal.js';
import { BACKGROUNDS, getBackground } from '../data/backgrounds.js';
import { TRAITS, getTrait } from '../data/traits.js';
import {
  ACTIONS,
  HOME_FACILITY_DEFINITIONS,
  HOUSING_CITY_PROFILES,
  HOUSING_TIERS,
  SHOP_ITEMS,
  WEEKLY_LIVING_EXPENSE,
  applyAction,
  applyChoice,
  applyClubRequest,
  applyForLoan,
  applyFriendLoan,
  applyHomeAssetAction,
  applyHomeFacilityUpgrade,
  applyHousingChange,
  applyShopPurchase,
  applyTeamMeeting,
  applyTeamPractice,
  applyLockerRoomTalk,
  applyRetainCoreTeammate,
  applyTeamTrainingFocus,
  assertNoActiveEventSequence,
  computeTraitMods,
  createSession,
  endActionPhase,
  initPlayer,
  generateTeamOffer,
  pawnItem,
  replayLastWeekRoutineActions,
  respondTeamOffer,
  rollRandomTraits,
  validateAllocation,
} from '../engine/gameEngine.js';
import { checkTournamentPromotion } from '../engine/stages.js';
import { checkEnding } from '../engine/ending.js';
import { offerGoalPreview } from '../engine/seasonGoal.js';
import { buildSessionPayload } from '../engine/insights/index.js';
import { applyMoneyTransaction } from '../engine/money.js';
import { finishDeferredDeparture } from '../engine/amateurRoster.js';
import { applyAmateurCommand, chargeAmateurEntry, refundAmateurEntry } from '../engine/amateur.js';
import { advanceWeek } from '../engine/calendar.js';
import { nowIso } from '../engine/utils.js';
import {
  amateurEntryBlock, canUseTeamTicket,
  canSignUpForTournament,
  firstMatchFitsCareer,
  playerTeamMeetsRequirement,
  tournamentDirectEntryBypassApplies,
  tournamentQualificationStageWaiverApplies,
  tournamentRequiresQualificationSlot,
  tournamentOpportunityStatus,
  tournamentSignupDate,
} from '../engine/tournamentEligibility.js';
import { activateClubRuntime, assignPendingMatchOpponent, clubForSeason, deriveRosterNeed, previewClubRuntime, resolveClubDisplayInfo } from '../engine/worldClubs.js';
import { buildWorldOverview, historicalClubName } from '../engine/worldNews.js';
import { createTournamentContext } from '../engine/tournamentContext.js';
import { archiveInterruptedEntry, createTournamentInstance, drawTournamentInstance, lockTournamentInstance } from '../engine/tournamentInstance.js';
import { buildRoleDebug, buildTeamIdentityDebug } from '../engine/debugPayload.js';
import { finalizeGameSessionCareerSnapshot, finalizePlayerCareerSnapshot } from '../engine/careerSnapshot.js';
import { CLUBS, clubsForStage, getClub } from '../data/clubs.js';
import { buildLeaderboard } from '../data/leaderboard.js';
import { getClubProfile } from '../data/clubProfiles.js';
import { ROLE_PROFILES } from '../data/roleProfiles.js';
import { getEventById } from '../data/events/index.js';
import {
  buildYearTournaments,
  getTournament,
  tournamentInitialStageIndex,
} from '../data/tournaments.js';
import {
  clearTeamQualifications,
  consumeQualificationSlot,
  defaultQualificationExpiry,
  expireQualificationBatches,
  qualificationFallbackSlots,
  qualificationSlotLabel,
  qualificationSlotOwner,
  refundQualificationSlot,
  normalizeQualificationBatches,
} from '../engine/qualification.js';
import { RULES_META } from '../engine/constants.js';
import { makeStorage } from '../storage/index.js';
import type { ActionFrame } from '../storage/d1.js';
import { toPublicEvent } from '../engine/events.js';
import { startTeamOnboardingSequence, type TeamOnboardingKind } from '../engine/roundPresentation.js';
import { makeAiService } from '../ai/service.js';
import { directorOptions, directorWindow } from '../engine/worldDirector.js';
import type { SocialFeedPost } from '../ai/prompts.js';
import {
  aiEventCacheKey,
  aiEventsFromCache,
  directorKey,
  legacyAiEventCacheKey,
  loadProposal,
  markAiEventActive,
  mergeGeneratedAiEvents,
  parseAiEventCache,
  recordAiEventUsed,
  releaseActiveAiEvent,
  type AiEventCacheEnvelope,
} from '../ai/eventCache.js';
import type { ClubApplicationSummary, ClubRuntimeState, ClubStoryline, ClubTier, Env, EventDef, GameSession, HomeAssetActionId, HomeFacilityId, HousingTierId, MatchStats, Player, PlayerTeam, Stats } from '../types.js';

import { CLUB_TIER_LABELS as tierLabels } from '../../../shared/clubNames.js';

const AI_EVENT_CACHE_TTL_SECONDS = 43200;
// Coalesce rapid choices (including individual maps) within this Worker.
const generatingEvents = new Set<string>();
const CLUB_TIER_ORDER: Record<ClubTier, number> = {
  youth: 0,
  'semi-pro': 1,
  pro: 2,
  top: 3,
};
const TEAM_LIFECYCLE_TAGS = [
  'team-trust',
  'locker-tension',
  'suppressed-anger',
  'role-confusion',
  'caller-discipline',
  'caller-star-aligned',
  'star-freedom',
  'team-carries-through-you',
  'shared-calling',
  'star-system-ready',
  'late-round-clarity',
  'coach-neutral',
  'coach-backs-star',
  'coach-lost-control',
  'main-awper',
  'team-focus-firepower',
  'team-focus-tactics',
  'team-focus-defense',
  'team-focus-mental',
  'team-tactical-ready',
  'team-meeting-ready',
] as const;

async function saveFinalizedSession(storage: ReturnType<typeof makeStorage>, session: GameSession): Promise<GameSession> {
  const saved = await flushReports(storage.cache, finalizeGameSessionCareerSnapshot(session));
  await storage.sessions.save(saved);
  return saved;
}

// Project only the HTTP response. The engine still needs every news id for
// deduplication and the full history for progression and career summaries.
function playResponse<T extends Record<string, unknown>>(
  session: GameSession,
  view: string | undefined,
  fields: T,
  scope: 'week' | 'action' = 'week',
) {
  if (view !== 'weekly' || session.status === 'ended') return buildSessionPayload(session, fields);
  // Routine actions are followed by a separate current-week refresh.
  if (scope === 'action') return fields;
  // A weekly refresh only needs the short feed. Avoid copying the full news
  // archive and roster of every club before discarding both.
  const payload = buildSessionPayload(session, { worldClubs: undefined, weeklyNews: undefined });
  const snapshot: WeeklySessionView = {
    player: payload.player,
    phase: getSessionPhase(session),
    currentEvent: payload.currentEvent,
    queuedEvents: payload.queuedEvents,
    roundPlan: payload.roundPlan,
    activeEventSequence: payload.activeEventSequence ?? null,
    status: payload.status,
    ending: payload.ending,
    careerInsight: payload.careerInsight,
    leaderboard: payload.leaderboard,
    activeTournamentInstance: payload.activeTournamentInstance ?? null,
    tournamentHistory: payload.tournamentHistory,
    weeklyNews: weeklyHeadlines(session),
    weeklyNewsTotal: session.weeklyNews?.length ?? 0,
  };
  return { ...snapshot, ...fields, player: payload.player };
}

async function endCareerSession(storage: ReturnType<typeof makeStorage>, session: GameSession): Promise<GameSession> {
  if (session.status === 'ended') return session;

  const finalized = archiveInterruptedEntry(finalizeGameSessionCareerSnapshot(session));
  const endedSession: GameSession = {
    ...finalized,
    player: {
      ...finalized.player,
      stage: 'retired',
      pendingApplication: null,
      pendingOffer: null,
      currentWeekRoutineActions: [],
      forceNextEvent: null,
      forceMatchResult: null,
    },
    phase: 'action',
    currentEvent: null,
    queuedEvents: [],
    activeEventSequence: undefined,
    status: 'ended',
    ending: checkEnding(finalized.player, true, 'voluntary_retirement'),
    updatedAt: nowIso(),
  };

  await saveFinalizedSession(storage, endedSession);
  return endedSession;
}

function deriveTeamOnboardingKind(previousPlayer: Player, nextPlayer: Player): TeamOnboardingKind {
  if (!previousPlayer.everHadTeam && !previousPlayer.team) return 'first';
  const previousTier = previousPlayer.team?.tier;
  const nextTier = nextPlayer.team?.tier;
  if (
    previousTier &&
    nextTier &&
    CLUB_TIER_ORDER[nextTier] > CLUB_TIER_ORDER[previousTier]
  ) {
    return 'promotion';
  }
  return 'transfer';
}

async function loadAiEventCache(
  kv: KVNamespace,
  sessionId: string,
  session: GameSession,
): Promise<AiEventCacheEnvelope> {
  const key = aiEventCacheKey(sessionId);
  const cached = await kv.get(key);
  if (cached) {
    const parsed = parseAiEventCache(cached, session.player, session.history);
    if (parsed.migrated) {
      await kv.put(key, JSON.stringify(parsed.cache), { expirationTtl: AI_EVENT_CACHE_TTL_SECONDS });
    }
    return parsed.cache;
  }

  const legacy = await kv.get(legacyAiEventCacheKey(sessionId));
  const parsed = parseAiEventCache(legacy, session.player, session.history);
  if (legacy && parsed.migrated) {
    await kv.put(key, JSON.stringify(parsed.cache), { expirationTtl: AI_EVENT_CACHE_TTL_SECONDS });
  }
  return parsed.cache;
}

async function saveAiEventCache(
  kv: KVNamespace,
  sessionId: string,
  cache: AiEventCacheEnvelope,
): Promise<void> {
  await kv.put(aiEventCacheKey(sessionId), JSON.stringify(cache), { expirationTtl: AI_EVENT_CACHE_TTL_SECONDS });
}

function refreshQualificationExpiry(player: Player): Player {
  const fallbackExpiry = defaultQualificationExpiry(player.year ?? 1, player.week ?? 1);
  const normalizedPlayer = normalizeQualificationBatches(
    player.qualificationSlots ?? {},
    player.qualificationSlotBatches,
    fallbackExpiry,
  );
  const normalizedTeam = normalizeQualificationBatches(
    player.teamQualificationSlots ?? {},
    player.teamQualificationSlotBatches,
    fallbackExpiry,
  );
  const activePlayer = expireQualificationBatches(
    normalizedPlayer.batches,
    { year: player.year ?? 1, week: player.week ?? 1 },
  );
  const activeTeam = expireQualificationBatches(
    normalizedTeam.batches,
    { year: player.year ?? 1, week: player.week ?? 1 },
  );
  return {
    ...player,
    qualificationSlots: activePlayer.slots,
    teamQualificationSlots: activeTeam.slots,
    qualificationSlotBatches: activePlayer.batches,
    teamQualificationSlotBatches: activeTeam.batches,
  };
}

function runtimeHint(runtime: ClubRuntimeState, needs: string[]): string {
  const hints: string[] = [];
  if (runtime.currentForm >= 25) hints.push('近期状态火热');
  if (runtime.currentForm <= -25) hints.push('近期状态低迷');
  if (runtime.rosterStability <= 40) hints.push('阵容不稳');
  if (runtime.internalChemistry <= 40) hints.push('磨合吃紧');
  if (needs.length > 0) hints.push(`正在寻找${needs.slice(0, 2).join(' / ')}`);
  return hints.join(' · ') || '运行稳定';
}

function buildClubApplicationSummaries(session: GameSession): ClubApplicationSummary[] {
  return CLUBS.filter(c => !c.isRival).map((definition) => {
    const club = clubForSeason(definition, session);
    const runtime = previewClubRuntime(session, club.id);
    const need = deriveRosterNeed(runtime);
    const profile = getClubProfile(runtime.business?.orgId ?? club.id, club.tier);
    const needs = [
      ...need.neededRoles.map((role) => `${role} 位`),
      ...need.neededIdentities.map((identity) => `${identity} 身份`),
    ];
    return {
      ...publicClub(club),
      runtimeSummary: {
        rosterStyle: profile.rosterStyle,
        currentForm: runtime.currentForm,
        rosterStability: runtime.rosterStability,
        internalChemistry: runtime.internalChemistry,
        clubTrust: runtime.clubTrust,
        needs,
        storylines: runtime.activeStorylines,
        hint: runtimeHint(runtime, needs),
      },
    };
  });
}


const app = new Hono<{
  Bindings: Env;
  Variables: { authorizedSession?: GameSession; actionFrame?: ActionFrame };
}>();

// 校验请求头携带的 apiToken 是否与 session 匹配
function validateApiToken(authHeader: string | undefined, sessionToken: string): boolean {
  if (!authHeader) return false;
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;
  return token === sessionToken;
}

function getExecutionCtx(c: unknown): ExecutionContext | undefined {
  try {
    return (c as { executionCtx: ExecutionContext }).executionCtx;
  } catch {
    return undefined;
  }
}

function getSessionPhase(session: Pick<GameSession, 'phase' | 'currentEvent'>): 'action' | 'event' {
  return session.phase ?? (session.currentEvent ? 'event' : 'action');
}

function requireSessionPhase(session: GameSession, expected: 'action' | 'event'): void {
  const phase = getSessionPhase(session);
  if (phase !== expected) {
    throw new Error(expected === 'action' ? '当前不在行动阶段' : '当前不在事件阶段');
  }
}

// 所有 session 状态变更路由统一鉴权中间件
// 排除 /start（session 刚创建，还没有 token）和 GET 请求（只读）
app.use('/game/:sessionId/*', async (c, next) => {
  if (c.req.method === 'GET') return next();
  const path = new URL(c.req.url).pathname;
  if (
    path.endsWith('/game/roll-traits') ||
    path.endsWith('/game/start') ||
    path.endsWith('/intro')
  ) {
    return next();
  }

  const id = c.req.param('sessionId');
  const storage = makeStorage(c.env);
  // Reuse precisely the snapshot authenticated for this request. Never retain
  // a mutable player or token in a process-wide session cache.
  const routine = path.endsWith('/action') || path.endsWith('/replay-last-week-actions');
  const read = routine && c.req.query('view') === 'weekly'
    ? await storage.sessions.loadForAction(id)
    : await storage.sessions.load(id);
  if (!read) return c.json({ error: 'session not found' }, 404);
  const session = 'head' in read ? read.head : read;
  if (!validateApiToken(c.req.header('authorization'), session.apiToken)) {
    return c.json({ error: '无效的 API Token' }, 401);
  }
  if ('head' in read) c.set('actionFrame', read);
  else c.set('authorizedSession', read);
  return next();
});

app.get('/health', (c) => {
  const ai = makeAiService(c.env);
  return c.json({
    ok: true,
    ts: new Date().toISOString(),
    ai: { provider: c.env.AI_PROVIDER ?? 'none', active: ai.active },
  });
});

app.get('/traits', (c) => c.json({ traits: TRAITS }));
app.get('/backgrounds', (c) => c.json({ backgrounds: BACKGROUNDS }));

app.post('/game/roll-traits', async (c) => {
  try {
    const text = await c.req.text();
    const body = text ? JSON.parse(text) : {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('特质请求格式无效');
    // An empty request is the original, pre-childhood roll. Match the
    // preview's public seed fallback even when a client omits the roll.
    const story = body.lifeStory === undefined ? undefined : resolveLifeStory(body.lifeStory, 0);
    return c.json({ traits: rollRandomTraits(3, story) });
  } catch (err) {
    const error = err instanceof Error && !(err instanceof SyntaxError) ? err.message : '特质请求格式无效';
    return c.json({ error }, 400);
  }
});

app.post('/game/start', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const { name, traitIds, backgroundId, originRegion, stats } = body ?? {};
  let normalizedStats: Stats | undefined;

  if (!Array.isArray(traitIds) || traitIds.length !== 3) {
    return c.json({ error: '必须选择 3 个特质' }, 400);
  }
  // backgroundId is optional now; engine falls back to DEFAULT_BACKGROUND_ID.
  if (stats !== undefined) {
    if (typeof stats !== 'object' || stats === null) {
      return c.json({ error: 'stats 必须是对象' }, 400);
    }
    const traits = (traitIds as string[])
      .map(getTrait)
      .filter((t): t is NonNullable<typeof t> => Boolean(t));
    if (traits.length !== 3) {
      return c.json({ error: '特质无效或重复' }, 400);
    }
    const { floor } = computeTraitMods(traits);
    normalizedStats = {
      ...(stats as Stats),
      experience: floor.experience,
    };
    const err = validateAllocation(normalizedStats, floor);
    if (err) return c.json({ error: err }, 400);
  }

  try {
    const story = body.lifeStory === undefined ? undefined : resolveLifeStory(body.lifeStory, 0);
    const player = initPlayer({
      name: typeof name === 'string' ? name : '',
      traitIds,
      story,
      backgroundId,
      originRegion: typeof originRegion === 'string' ? originRegion : undefined,
      stats: normalizedStats,
    });
    const seed = Math.floor(Math.random() * 0x7fffffff);
    // Legacy clients omit lifeStory. New openings roll hidden ability separately
    // from both the public story seed and the publicly visible session id.
    const talent = story && rollTalent(story.mode, Math.random);
    const session = createSession(story && talent ? startDevelopment(player, story, talent) : player, seed);
    if (talent) session.talent = talent;
    session.player.economy = economyOf(session.player);

    const storage = makeStorage(c.env);
    await saveFinalizedSession(storage, session);

    return c.json(buildSessionPayload(session, {
      sessionId: session.id,
    }));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

app.get('/game/:sessionId', async (c) => {
  const id = c.req.param('sessionId');
  const storage = makeStorage(c.env);
  const session = await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  const view = c.req.query('view');
  if (view === 'world' || view === 'media' || view === 'events' || view === 'event') {
    if (!validateApiToken(c.req.header('authorization'), session.apiToken)) {
      return c.json({ error: '无效的 API Token' }, 401);
    }
    // This feed can be read immediately, even while the model writes its
    // separate personalised replies. Never send scheduled stories or prompts.
    if (view === 'events') return c.json(browseTournaments(session));
    if (view === 'event') {
      const sheet = await readReport(storage.cache, session, c.req.query('tournamentId') ?? '');
      return sheet ? c.json(sheet) : c.json({ error: '这届比赛暂无详细战报' },404);
    }
    if (view === 'media') return c.json({ posts: session.worldClubs?.media?.posts ?? [] });
    return c.json(buildWorldOverview(session));
  }
  const pendingOffer = session.player.pendingOffer;
  if (pendingOffer) {
    pendingOffer.tier = session.worldClubs?.runtimeByClubId[pendingOffer.clubId]?.tier ?? pendingOffer.tier;
    pendingOffer.seasonGoalPreview = offerGoalPreview(pendingOffer.clubId, session);
  }
  // A save paused at a skin event may predate the opt-out choice.
  if (session.currentEvent?.id.startsWith('skin-')) {
    const event = getEventById(session.currentEvent.id);
    if (event?.choices.some((choice) => choice.check.automatic)) {
      session.currentEvent.choices = toPublicEvent(event).choices;
    }
  }
  if (c.req.query('view') === 'play' && session.status !== 'ended') {
    return c.json(playResponse(session, 'weekly', {
      id: session.id,
      apiToken: session.apiToken,
      history: session.history.slice(-1),
      promotion: checkTournamentPromotion(session.player),
    }));
  }
  if (c.req.query('view') === 'weekly') return c.json(playResponse(session, 'weekly', {}));
  return c.json(buildSessionPayload(session, {
    phase: getSessionPhase(session),
    debugTeamIdentity: buildTeamIdentityDebug(session.player),
    debugRole: buildRoleDebug(session.player, session.history),
  }));
});

const CUSTOM_QUALITY_BONUS: Record<string, number> = {
  poor: -8,
  ok: 0,
  good: 6,
  excellent: 12,
};

app.post('/game/:sessionId/choice', async (c) => {
  const id = c.req.param('sessionId');
  const body = await c.req.json().catch(() => ({}));
  const { choiceId: rawChoiceId, customAction } = body ?? {};

  const customActionTrimmed = typeof customAction === 'string' ? customAction.trim() : '';
  const hasCustomAction = customActionTrimmed.length > 0;

  if (hasCustomAction && customActionTrimmed.length > 50) {
    return c.json({ error: '自定义行动不能超过 50 个字' }, 400);
  }

  // customAction 路径：choiceId 可省略（自动取第一个选项）
  if (!hasCustomAction && (typeof rawChoiceId !== 'string' || !rawChoiceId)) {
    return c.json({ error: 'choiceId 必填' }, 400);
  }

  const storage = makeStorage(c.env);
  let session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (!validateApiToken(c.req.header('authorization'), session.apiToken)) {
    return c.json({ error: '无效的 API Token' }, 401);
  }
  if (getSessionPhase(session) !== 'event') {
    return c.json({ error: '当前不在事件阶段' }, 400);
  }

  const ai = makeAiService(c.env, getExecutionCtx(c));

  // 自定义行动：用 LLM 评判，映射为 rollBonus，使用第一个选项作为底牌
  let choiceId = rawChoiceId as string;
  let customRollBonus = 0;
  let customNarrativePrefix: string | null = null;

  if (hasCustomAction) {
    if (!session.currentEvent || session.currentEvent.choices.length === 0) {
      return c.json({ error: 'no current event' }, 400);
    }
    if (!ai.active) {
      return c.json({ error: 'LLM 未启用，无法使用自由行动' }, 400);
    }
    // 默认用第一个选项作底牌
    choiceId = rawChoiceId && typeof rawChoiceId === 'string'
      ? rawChoiceId
      : session.currentEvent.choices[0]!.id;

    const judgment = await ai.judgeCustomAction(customActionTrimmed, session.currentEvent, session.player);
    if (judgment) {
      // 二次验证：检查判定质量与叙事方向是否合理
      const validation = await ai.validateJudgment(customActionTrimmed, session.currentEvent, judgment);
      if (validation.valid) {
        customRollBonus = CUSTOM_QUALITY_BONUS[judgment.quality as keyof typeof CUSTOM_QUALITY_BONUS] ?? 0;
        customNarrativePrefix = judgment.narrative;
      }
      // 验证不通过时：静默降级为 ok / 无叙事前缀，正常走第一个选项结算
    }
  }

  try {
    let aiEventCache: AiEventCacheEnvelope | undefined;
    let aiEvents: EventDef[] | undefined;
    try {
      aiEventCache = await loadAiEventCache(c.env.KV, id, session);
      if (session.currentEvent?.id.startsWith('ai-')) {
        aiEventCache = recordAiEventUsed(aiEventCache, session.currentEvent.id, session.player.round);
      }
      aiEventCache = releaseActiveAiEvent(aiEventCache, session.player);
      aiEvents = aiEventsFromCache(aiEventCache);
      const window = directorWindow(session.player.round + 1);
      if (ai.generateWorldTurn && session.player.round >= window &&
          (session.player.director?.decisions[0]?.round ?? 0) < window) {
        aiEventCache.director = await loadProposal(c.env.KV, id, window);
      }
    } catch (err) {
      console.warn('[AI events] cache load failed in /choice:', err);
    }

    // 面试 post-handler 需要 clubId，但 applyChoice 内部会清空 pendingApplication
    // 提前保存，供下方生成入队邀请时使用
    const preChoicePendingApplication = session.player.pendingApplication;
    const { session: updated, result } = applyChoice(session, choiceId, customRollBonus, aiEvents, aiEventCache);

    // 自由行动时：用自定义行动作为叙事重写依据，不拼接默认叙事
    if (customNarrativePrefix) {
      result.choiceLabel = customActionTrimmed.slice(0, 30);
    }

    // 战后处理：面试成功 → 生成入队邀请
    const INTERVIEW_EVENT_IDS = new Set([
      'chain-club-interview',
      'chain-club-interview-open-match',
      'chain-club-interview-talent',
    ]);
    if (INTERVIEW_EVENT_IDS.has(result.eventId) && result.success) {
      const app = preChoicePendingApplication;
      if (app) {
        updated.player.pendingOffer = generateTeamOffer(app.clubId, updated);
        updated.player.pendingApplication = null;
      }
    }
    // 响应失败 → 清理申请并触发被拒叙事
    if (result.eventId === 'chain-club-response' && !result.success) {
      if (!updated.player.tags.includes('club-rejected-notify')) {
        updated.player.tags = [...updated.player.tags, 'club-rejected-notify'];
      }
      updated.player.pendingApplication = null;
    }
    // 被踢出战队 → 清空 team
    if (result.eventId === 'chain-team-fired') {
      const fired = result.choiceId === 'accept-gracefully' || !result.success;
      if (fired) {
        updated.player = clearTeamQualifications(updated.player, result.qualificationChanges);
        updated.player.team = null;
        updated.player.consecutiveLosses = 0;
      }
    }
    const lastIdxAfter = updated.history.length - 1;
    if (lastIdxAfter >= 0) {
      updated.history[lastIdxAfter] = {
        ...updated.history[lastIdxAfter]!,
        qualificationChanges: result.qualificationChanges,
      };
    }

    // D1 indexes one result per played week. An intermediate choice still has
    // the previous completed round number. All decisions live in session.history.
    await storage.sessions.appendRound(
      updated.id,
      result.playedRound ?? result.round,
      result.eventId,
      result.eventType,
      result.choiceId,
      result.success,
      result,
      result.createdAt,
    );

    const saved = await saveFinalizedSession(storage, updated);

    if (aiEventCache) {
      const nextAiEventCache = releaseActiveAiEvent(aiEventCache, updated.player);
      try {
        await saveAiEventCache(c.env.KV, id, nextAiEventCache);
      } catch (err) {
        console.warn('[AI events] cache update failed:', err);
      }
    }

    // A model is slower than a player clicking through a series. Refresh on
    // completed weeks only. Never restore an old KV snapshot after a timeout.
    const ctx = getExecutionCtx(c);
    const round = updated.player.round;
    if (ai.active && ctx && updated.status === 'active' && round > session.player.round
        && round % 4 === 1 && !generatingEvents.has(id)) {
      generatingEvents.add(id);
      const refresh = async () => {
        try {
          const news = weeklyHeadlines(updated).slice(-2).map(story => story.title);
          const stories = [...news, ...buildWorldStorylineContext(updated)];
          const history = updated.history.slice(-24);
          const turn = ai.generateWorldTurn
            ? await ai.generateWorldTurn(playerTerms(updated.player), history, stories, directorOptions(updated))
            : { events: await ai.generateEvents(playerTerms(updated.player), history, stories) };
          // Each window has a distinct key. A slow model never rewrites the
          // session, an earlier choice, or a newer window's suggestion.
          if (turn.proposal) {
            await c.env.KV.put(directorKey(id, round), JSON.stringify(turn.proposal), { expirationTtl: AI_EVENT_CACHE_TTL_SECONDS });
          }
          const generated = turn.events;
          if (!generated?.length) return;
          const now = await storage.sessions.load(id);
          if (!now || now.status !== 'active' || now.player.round - round >= 4 ||
              now.player.team?.clubId !== updated.player.team?.clubId || now.player.stage !== updated.player.stage) return;
          const cache = await loadAiEventCache(c.env.KV, id, now);
          await saveAiEventCache(c.env.KV, id, mergeGeneratedAiEvents(cache, generated, now.player, now.history));
        } catch (err) {
          console.warn('[AI events] refresh failed:', err);
        } finally {
          generatingEvents.delete(id);
        }
      };
      ctx.waitUntil(refresh());
    }

    return c.json(playResponse(saved, c.req.query('view'), {
      result,
      phase: updated.phase,
      activeEventSequence: updated.activeEventSequence,
      promotion: checkTournamentPromotion(updated.player),
    }));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

app.get('/game/meta/rules', (c) => c.json(RULES_META));

app.post('/game/:sessionId/amateur', async (c) => {
  const session = c.get('authorizedSession');
  if (!session) return c.json({ error: 'session not found' }, 404);
  const body = await c.req.json().catch(() => null);
  let next: GameSession;
  try {
    next = applyAmateurCommand(session, body);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : '无法处理组队请求' }, 400);
  }
  next.leaderboard = buildLeaderboard(next, session.leaderboard);
  const saved = await saveFinalizedSession(makeStorage(c.env), next);
  return c.json(playResponse(saved, 'weekly', {}));
});

// Tournaments whose signup window is open today for the player's stage.
app.get('/game/:sessionId/tournaments', async (c) => {
  const id = c.req.param('sessionId');
  const storage = makeStorage(c.env);
  let session = await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  try {
    assertNoActiveEventSequence(session);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : '当前事件流程未结束，不能报名赛事' }, 400);
  }
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }
  session.player = refreshQualificationExpiry(session.player);
  const playerPoints =
    session.leaderboard?.find((t) => t.isPlayer)?.points ?? 0;
  const open = buildYearTournaments(session.player.year ?? 1, session.player)
    .filter(t => (session.player.day ?? 1) >= (t.signupDay ?? 1))
    .filter((tournament) => canSignUpForTournament(
      session.player,
      tournament,
      playerPoints,
      session.player.week ?? 1,
    ));
  return c.json({
    open,
    pendingMatch: session.player.pendingMatch ?? null,
  });
});

app.get('/game/:sessionId/tournaments/all', async (c) => {
  const id = c.req.param('sessionId');
  const storage = makeStorage(c.env);
  const session = await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  const currentYear = session.player.year ?? 1;
  const currentWeek = session.player.week ?? 1;
  const snapshots = session.worldClubs?.tournamentSnapshots ?? [];

  const tournaments = buildYearTournaments(currentYear, session.player).map((tournament) => {
    const played = session.tournamentHistory?.find(item => item.tournamentId === tournament.id && item.championClubId);
    const snapshot = played ?? snapshots.find((item) =>
      item.tournamentId === tournament.id &&
      item.resultYear === currentYear &&
      (item.resultWeek < currentWeek || (item.resultWeek === currentWeek && (session.player.day ?? 1) >= 7)),
    );
    return {
      ...tournament,
      isEnded: Boolean(snapshot),
      resultYear: snapshot?.resultYear ?? null,
      resultWeek: snapshot?.resultWeek ?? null,
      championName: snapshot?.championClubId ? (snapshot.championClubId === played?.playerTeamClubId ?
        played?.playerTeamName ?? session.player.name : displayClubName(session, snapshot.championClubId)) : null,
      runnerUpName: snapshot?.runnerUpClubId ? (snapshot.runnerUpClubId === played?.playerTeamClubId ?
        played?.playerTeamName ?? session.player.name : displayClubName(session, snapshot.runnerUpClubId)) : null,
    };
  });

  return c.json({
    year: currentYear,
    week: currentWeek,
    playerStage: session.player.stage,
    pendingMatch: session.player.pendingMatch ?? null,
    tournaments,
  });
});

// Sign up for a tournament — schedules its first stage 2 weeks out (prep event in week+1, match in week+2).
app.post('/game/:sessionId/signup', async (c) => {
  const id = c.req.param('sessionId');
  const body = await c.req.json().catch(() => ({}));
  const { tournamentId } = body ?? {};
  if (typeof tournamentId !== 'string' || !tournamentId) {
    return c.json({ error: 'tournamentId 必填' }, 400);
  }
  const storage = makeStorage(c.env);
  let session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  const activeSession = session;
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }
  activeSession.player = refreshQualificationExpiry(activeSession.player);
  const player = activeSession.player;

  if (player.restRounds > 0) return c.json({ error: '请等休养结束再报名。' }, 400);
  const t = getTournament(tournamentId, player);
  if (t?.change?.kind === 'cancelled') return c.json({ error: '主办方已取消本届赛事，无法报名' }, 400);
  if (!t) return c.json({ error: '未知赛事' }, 400);
  const signup = tournamentSignupDate(player, t);
  if (signup && !firstMatchFitsCareer(signup.year, signup.week, player)) {
    return c.json({ error: '这项赛事的首战在退役后，无法报名。' }, 400);
  }
  const playerPoints = activeSession.leaderboard?.find((t) => t.isPlayer)?.points ?? 0;
  const stageWaived = tournamentQualificationStageWaiverApplies(player, t, playerPoints);
  if (!t.stages.includes(player.stage) && !stageWaived) {
    return c.json({ error: '当前阶段不符合参赛资格' }, 400);
  }
  if (
    t.fameRequired !== undefined &&
    (player.fame ?? 0) < t.fameRequired
  ) {
    return c.json(
      { error: `名气不足，需要 ≥ ${t.fameRequired}（当前 ${player.fame}）` },
      400,
    );
  }
  if (t.pointsRequired !== undefined && playerPoints < t.pointsRequired) {
    return c.json(
      { error: `战队 VRS 不足，需要 ≥ ${t.pointsRequired}（当前 ${playerPoints}）` },
      400,
    );
  }
  // 战队门槛校验：持有该赛事所需资格门票时可破格参加（只要有战队即可）
  const block = amateurEntryBlock(player, t);
  if (block) return c.json({ error: block }, 400);
  const teamReq = t.teamRequirement ?? null;
  const requiresQualificationSlot = tournamentRequiresQualificationSlot(player, t, playerPoints);
  if (player.team && teamReq !== null && !playerTeamMeetsRequirement(player.team, teamReq)) {
    if (!tournamentDirectEntryBypassApplies(player.team, t, playerPoints)) {
      const hasQualTicket = !!t.qualificationTargets?.length &&
        t.qualificationTargets
          .flatMap((slot) => qualificationFallbackSlots(slot))
          .some((slot) => {
            const owner = qualificationSlotOwner(slot);
            const pool = owner === 'team'
              ? (player.teamQualificationSlots ?? {})
              : (player.qualificationSlots ?? {});
            return (pool[slot] ?? 0) > 0;
          });
      if (!hasQualTicket) {
      return c.json(
        { error: `该赛事需要 ${tierLabels[teamReq]} 及以上战队（当前 ${tierLabels[player.team.tier]}），或持有资格门票破格参加` },
        400,
      );
      }
    }
  }
  if (player.pendingMatch) {
    return c.json({ error: '已经报名了一项赛事，先打完再说' }, 400);
  }
  if (!signup) {
    return c.json({ error: '该赛事不在未来 12 周预报名窗口内' }, 400);
  }
  if (!canSignUpForTournament(player, t, playerPoints, signup.week)) {
    const status = tournamentOpportunityStatus(player, t, playerPoints, signup.week);
    return c.json({ error: player.management?.rotation ? status : '当前资格不足，不能报名该赛事' }, 400);
  }
  let { year: resolveYear, week: resolveWeek } = signup;
  ({ year: resolveYear, week: resolveWeek } = advanceWeek(resolveYear, resolveWeek));
  ({ year: resolveYear, week: resolveWeek } = advanceWeek(resolveYear, resolveWeek));
  let usedQualificationSlot: string | undefined;
  let usedQualificationSlotOwner: 'player' | 'team' | undefined;
  let usedQualificationSlotExpiresAt: { year: number; week: number } | undefined;
  const qualificationTargets = t.qualificationTargets ?? [];
  if (requiresQualificationSlot) {
    const hasBlockedTeamTicket = qualificationTargets
      .flatMap((slot) => qualificationFallbackSlots(slot))
      .some((slot) => {
        if (qualificationSlotOwner(slot) !== 'team') return false;
        return ((player.teamQualificationSlots ?? {})[slot] ?? 0) > 0;
      }) && !canUseTeamTicket(player);
    if (hasBlockedTeamTicket) {
      return c.json({ error: '当前队内定位不是首发，不能使用战队资格门票报名' }, 400);
    }
    const usedSlot = qualificationTargets
      .flatMap((slot) => qualificationFallbackSlots(slot))
      .find((slot) => {
        const owner = qualificationSlotOwner(slot);
        const pool = owner === 'team'
          ? (player.teamQualificationSlots ?? {})
          : (player.qualificationSlots ?? {});
        return (pool[slot] ?? 0) > 0;
      });
    if (!usedSlot) {
      return c.json({ error: '缺少对应资格门票' }, 400);
    }
    usedQualificationSlot = usedSlot;
    usedQualificationSlotOwner = qualificationSlotOwner(usedSlot);
    const fallbackExpiry = defaultQualificationExpiry(session.player.year ?? 1, session.player.week ?? 1);
    if (usedQualificationSlotOwner === 'team') {
      const consumed = consumeQualificationSlot(
        session.player.teamQualificationSlots ?? {},
        session.player.teamQualificationSlotBatches,
        usedSlot,
        fallbackExpiry,
      );
      session.player.teamQualificationSlots = consumed.slots;
      session.player.teamQualificationSlotBatches = consumed.batches;
      usedQualificationSlotExpiresAt = consumed.consumedExpiry;
    } else {
      const consumed = consumeQualificationSlot(
        session.player.qualificationSlots ?? {},
        session.player.qualificationSlotBatches,
        usedSlot,
        fallbackExpiry,
      );
      session.player.qualificationSlots = consumed.slots;
      session.player.qualificationSlotBatches = consumed.batches;
      usedQualificationSlotExpiresAt = consumed.consumedExpiry;
    }
  }

  const activeTournamentInstance = drawTournamentInstance(lockTournamentInstance(createTournamentInstance(session, t, { playerEntry: true })));
  const initialStageIndex = activeTournamentInstance.format === 'gsl' ? 0 : tournamentInitialStageIndex(t, session.player.team?.tier ?? null);
  session.activeTournamentInstance = activeTournamentInstance;
  const pendingMatch = {
    tournamentId: t.id,
    tier: t.tier,
    name: t.name,
    displayName: t.displayName,
    progressionTier: t.progressionTier,
    entryType: t.entryType,
    qualificationSlotUsed: usedQualificationSlot,
    qualificationSlotOwner: usedQualificationSlotOwner,
    qualificationSlotExpiresAt: usedQualificationSlotExpiresAt,
    resolveYear,
    resolveWeek,
    resolveDay: activeTournamentInstance.format === 'gsl' ? 2 : cupDay(t.bracket.length, initialStageIndex),
    currentDay: 1,
    stageIndex: initialStageIndex,
    stageLosses: 0,
    participationRecorded: false,
    tournamentInstanceId: activeTournamentInstance.id,
  };
  const opponentAssigned = assignPendingMatchOpponent(session, pendingMatch);
  session = opponentAssigned.session;
  session.player.pendingMatch = opponentAssigned.pendingMatch;
  chargeAmateurEntry(session.player);
  session.player.tournamentContext = createTournamentContext(session.player, session.player.pendingMatch, t);
  session.updatedAt = new Date().toISOString();
  await saveFinalizedSession(storage, session);

  return c.json({
    pendingMatch: session.player.pendingMatch,
    activeTournamentInstance: session.activeTournamentInstance,
    player: playerTerms(session.player),
  });
});

app.post('/game/:sessionId/withdraw', async (c) => {
  const id = c.req.param('sessionId');
  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  try {
    assertNoActiveEventSequence(session);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : '当前事件流程未结束，不能退赛' }, 400);
  }
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }
  session.player = refreshQualificationExpiry(session.player);
  if (!session.player.pendingMatch) return c.json({ error: '当前没有报名中的赛事' }, 400);
  if (session.status !== 'active' || !canWithdrawTournament(session.player, session.activeTournamentInstance, session.history)) {
    return c.json({ error: '只能在首场比赛周之前退赛' }, 400);
  }

  const penalties: string[] = [];

  if (session.player.pendingMatch.qualificationSlotUsed) {
    const slot = session.player.pendingMatch.qualificationSlotUsed;
    const tm = getTournament(session.player.pendingMatch.tournamentId);
    // Only refund if the tournament's qualificationTargets still covers this slot,
    // guarding against stale pendingMatch data from a tournament definition change.
    const slotIsValid = tm?.qualificationTargets?.some((target) =>
      qualificationFallbackSlots(target).includes(slot),
    ) ?? false;
    if (slotIsValid) {
      const expiresAt = session.player.pendingMatch.qualificationSlotExpiresAt ??
        defaultQualificationExpiry(session.player.year ?? 1, session.player.week ?? 1);
      if (session.player.pendingMatch.qualificationSlotOwner === 'team') {
        const refunded = refundQualificationSlot(
          session.player.teamQualificationSlots ?? {},
          session.player.teamQualificationSlotBatches,
          slot,
          expiresAt,
        );
        session.player.teamQualificationSlots = refunded.slots;
        session.player.teamQualificationSlotBatches = refunded.batches;
      } else {
        const refunded = refundQualificationSlot(
          session.player.qualificationSlots ?? {},
          session.player.qualificationSlotBatches,
          slot,
          expiresAt,
        );
        session.player.qualificationSlots = refunded.slots;
        session.player.qualificationSlotBatches = refunded.batches;
      }
      penalties.push(`退还资格：${qualificationSlotLabel(slot)}`);
    }
  }

  const refund = refundAmateurEntry(session.player);
  if (refund) penalties.push(refund);
  // 弃赛惩罚
  const cost = withdrawalPenalties(session.player);
  session.player.stress = (session.player.stress ?? 0) + cost.stress;
  session.player.fame = (session.player.fame ?? 0) - cost.fame;
  if (cost.fine) applyMoneyTransaction(session.player, -cost.fine);
  penalties.push(...cost.labels);

  if (!session.player.tags.includes('forfeit-recent')) {
    session.player.tags = [...session.player.tags, 'forfeit-recent'];
  }

  session.player.pendingMatch = null;
  session.player.tournamentContext = undefined;
  session.activeTournamentInstance = null;
  const departure = finishDeferredDeparture(session);
  if (departure) {
    penalties.push(departure);
    session.leaderboard = buildLeaderboard(session, session.leaderboard);
  }
  session.updatedAt = new Date().toISOString();
  await saveFinalizedSession(storage, session);
  return c.json({ player: playerTerms(session.player), activeTournamentInstance: session.activeTournamentInstance, penalties });
});

// The authorization middleware covers all of these write endpoints.
for (const kind of ['economy', 'investment'] as const) {
  app.post('/game/:sessionId/' + kind, async (c) => {
    const storage = makeStorage(c.env);
    const session = c.get('authorizedSession') ?? await storage.sessions.load(c.req.param('sessionId')!);
    if (!session) return c.json({ error: 'session not found' }, 404);
    let next: Player;
    try {
      const player = session.player;
      const command = await c.req.json();
      player.economy ??= economyOf(player);
      next = kind === 'investment' ? applyInvestmentCommand(session, command as InvestmentCommand)
        : applyEconomyCommand(session, command as EconomyCommand);
      if (kind === 'investment') recordCash(next, 'investment', next.stats.money - player.stats.money);
    } catch (e) {
      return c.json({ error: e instanceof Error ? e.message : '本次操作未完成' }, 400);
    }
    const saved = await saveFinalizedSession(storage, { ...session, player: next, updatedAt: nowIso() });
    return c.json({ player: playerTerms(saved.player) });
  });
}

app.post('/game/:sessionId/career', async (c) => {
  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(c.req.param('sessionId'));
  if (!session) return c.json({ error: 'session not found' }, 404);
  const body = await c.req.json().catch(() => null);
  if (!body?.command || !['life', 'management'].includes(body.domain)) return c.json({ error: '未知的生涯安排' }, 400);
  if (body.command.round !== session.player.round) return c.json({ error: '存档已变化，请刷新后再试' }, 409);
  if (session.status !== 'active' || getSessionPhase(session) !== 'action' || session.currentEvent || session.activeEventSequence)
    return c.json({ error: '请在行动阶段安排' }, 400);
  try {
    const previous = session.player.team?.clubId;
    session.player = body.domain === 'management' ? applyManagement(session, body.command) : applyLife(session, body.command);
    if (previous !== session.player.team?.clubId) session.leaderboard = buildLeaderboard(session, session.leaderboard);
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : '本次操作未完成' }, 400);
  }
  session.updatedAt = nowIso();
  const saved = await saveFinalizedSession(storage, session);
  return c.json(playResponse(saved, 'weekly', {}));
});

app.post('/game/:sessionId/development', async (c) => {
  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(c.req.param('sessionId'));
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (!validateApiToken(c.req.header('authorization'), session.apiToken)) {
    return c.json({ error: '无效的 API Token' }, 401);
  }
  try {
    const command = await c.req.json<DevelopmentCommand>();
    session.player.economy ??= economyOf(session.player);
    const balance = session.player.stats.money;
    session.player = applyDevelopmentCommand(session, command);
    if (session.player.stats.money !== balance) recordCash(session.player,'services',session.player.stats.money-balance);
    session.updatedAt = new Date().toISOString();
    const saved = await saveFinalizedSession(storage, session);
    return c.json({ player: playerTerms(saved.player) });
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : '无法调整培养计划' }, 400);
  }
});

// Routines never pick or consume an AI event. End-action-phase releases
// any old entry and reads the latest cache, avoiding redundant KV writes here.
for (const kind of ['action', 'replay-last-week-actions'] as const) {
  app.post('/game/:sessionId/' + kind, async (c) => {
    let actionId: string | undefined;
    const body = await c.req.json().catch(() => null);
    if (kind === 'action') {
      if (typeof body?.actionId !== 'string' || !body.actionId) return c.json({ error: 'actionId 必填' }, 400);
      actionId = body.actionId;
    }
    const expectedRound = body?.round;
    const storage = makeStorage(c.env);
    const frame = c.get('actionFrame');
    const full = c.get('authorizedSession');
    const session = frame?.head ?? full;
    if (!session) return c.json({ error: 'session not found' }, 404);
    if (expectedRound !== undefined && session.player.round !== expectedRound)
      return c.json({ error: '存档已变化，请刷新后再试' }, 409);
    try {
      assertNoActiveEventSequence(session);
      if (getSessionPhase(session) !== 'action') return c.json({ error: '当前不在行动阶段' }, 400);
      const result = actionId === undefined ? replayLastWeekRoutineActions(session) : applyAction(session, actionId);
      const player = result.player;
      const receipt = 'actionResult' in result ? { actionResult: result.actionResult } : {
        replayResults: result.actionResults,
        replayTeamResults: result.teamActionResults,
        replayStopped: result.stopped ?? null,
      };
      const fields = { ...receipt, player: playerTerms(player), phase: 'action' as const, currentEvent: null };
      const updatedAt = nowIso();
      if (frame) {
        if (!await storage.sessions.saveAction(frame, finalizePlayerCareerSnapshot(player), updatedAt)) {
          return c.json({ error: '存档已变化，请刷新后再试' }, 409);
        }
        return c.json(fields);
      }
      const updated = { ...full!, player, phase: fields.phase, currentEvent: null, updatedAt };
      await saveFinalizedSession(storage, updated);
      return c.json(playResponse(updated, c.req.query('view'), fields, 'action'));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: msg }, 400);
    }
  });
}

// A client can advance one day, never supply a destination or reset a plan.
app.post('/game/:sessionId/day', async (c) => {
  const session = c.get('authorizedSession');
  if (!session) return c.json({ error: 'session not found' }, 404);
  const { player: p } = session;
  const body = await c.req.json().catch(() => ({}));
  const day = p.day ?? 1;
  if (session.status !== 'active' || getSessionPhase(session) !== 'action' || session.currentEvent ||
      session.activeEventSequence?.status === 'active' || body?.round !== p.round || body?.day !== day ||
      day >= planDays(p.year, p.week) || (p.pendingMatch?.resolveYear === p.year && p.pendingMatch.resolveWeek === p.week)) {
    return c.json({ error: '请先处理今天的事件或比赛，或刷新日程。' }, 409);
  }
  const updated = advanceWithinPlan(session, day + 1);
  await saveFinalizedSession(makeStorage(c.env), updated);
  return c.json(playResponse(updated, 'weekly', {}));
});

app.post('/game/:sessionId/match-day', async (c) => {
  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession');
  if (!session) return c.json({ error: 'session not found' }, 404);
  const body = await c.req.json().catch(() => ({}));
  let updated: GameSession;
  try { updated = moveToMatch(session, body.key, body.step); }
  catch { return c.json({ error: '赛程已变化，请刷新后重试' }, 409); }
  await saveFinalizedSession(storage, updated);
  return c.json(playResponse(updated, 'weekly', {}));
});

app.post('/game/:sessionId/end-action-phase', async (c) => {
  const id = c.req.param('sessionId');
  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  try {
    assertNoActiveEventSequence(session);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : '当前事件流程未结束，不能离队' }, 400);
  }
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }

  try {
    let aiEventCache: AiEventCacheEnvelope | undefined;
    let aiEvents: EventDef[] | undefined;
    try {
      aiEventCache = await loadAiEventCache(c.env.KV, id, session);
      aiEventCache = releaseActiveAiEvent(aiEventCache, session.player);
      aiEvents = aiEventsFromCache(aiEventCache);
    } catch (err) {
      console.warn('[AI events] cache load failed in /end-action-phase:', err);
    }

    const { session: updated, pickedEvent } = endActionPhase(session, aiEvents, aiEventCache);
    await saveFinalizedSession(storage, updated);

    if (aiEventCache) {
      try {
        await saveAiEventCache(c.env.KV, id, markAiEventActive(aiEventCache, pickedEvent));
      } catch (err) {
        console.warn('[AI events] end-action cache update failed:', err);
      }
    }

    return c.json(playResponse(updated, c.req.query('view'), {
      phase: updated.phase,
      activeEventSequence: updated.activeEventSequence ?? null,
    }));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

// 购物端点
app.post('/game/:sessionId/shop', async (c) => {
  const id = c.req.param('sessionId');
  const body = await c.req.json().catch(() => ({}));
  const { itemId } = body ?? {};
  if (typeof itemId !== 'string' || !itemId) {
    return c.json({ error: 'itemId 必填' }, 400);
  }

  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }

  try {
    const {
      player,
      itemName,
      shopNarrative,
      shopNarrativePositive,
      shopBuffLabelsAdded,
      shopBuffLabelsRemoved,
      shopTagsAdded,
      shopTagsRemoved,
    } = applyShopPurchase(session, itemId);
    player.economy ??= economyOf(session.player);
    recordCash(player,'services',player.stats.money-session.player.stats.money);
    session.player = player;
    session.updatedAt = new Date().toISOString();
    await saveFinalizedSession(storage, session);
    return c.json({
      player: playerTerms(player),
      itemName,
      shopNarrative,
      shopNarrativePositive,
      shopBuffLabelsAdded,
      shopBuffLabelsRemoved,
      shopTagsAdded,
      shopTagsRemoved,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

// 装备典当端点
app.post('/game/:sessionId/pawn', async (c) => {
  const id = c.req.param('sessionId');
  const body = await c.req.json().catch(() => ({}));
  const { itemId } = body ?? {};
  if (typeof itemId !== 'string' || !itemId) {
    return c.json({ error: 'itemId 必填' }, 400);
  }

  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }

  try {
    session.player.economy ??= economyOf(session.player);
    const before = session.player.stats.money;
    const result = pawnItem(session.player, itemId);
    if (!result.success || !result.player) {
      return c.json({ error: result.message ?? '典当失败' }, 400);
    }
    session.player = result.player;
    recordCash(session.player, 'services', session.player.stats.money - before);
    session.updatedAt = new Date().toISOString();
    await saveFinalizedSession(storage, session);
    return c.json({ player: playerTerms(session.player), pawnValue: result.pawnValue });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

app.post('/game/:sessionId/housing', async (c) => {
  const id = c.req.param('sessionId');
  const body = await c.req.json().catch(() => ({}));
  const { tierId } = body ?? {};
  if (typeof tierId !== 'string' || !tierId) {
    return c.json({ error: 'tierId 必填' }, 400);
  }

  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }

  try {
    session.player.economy ??= economyOf(session.player);
    const before = session.player.stats.money;
    const result = applyHousingChange(session.player, tierId as HousingTierId);
    if (!result.success || !result.player) {
      return c.json({ error: result.message }, 400);
    }
    session.player = result.player;
    recordCash(session.player, 'property', session.player.stats.money - before);
    session.updatedAt = new Date().toISOString();
    await saveFinalizedSession(storage, session);
    return c.json({ player: playerTerms(session.player), message: result.message });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

app.post('/game/:sessionId/home-facility', async (c) => {
  const id = c.req.param('sessionId');
  const body = await c.req.json().catch(() => ({}));
  const { facilityId } = body ?? {};
  if (typeof facilityId !== 'string' || !facilityId) {
    return c.json({ error: 'facilityId 必填' }, 400);
  }

  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }

  try {
    session.player.economy ??= economyOf(session.player);
    const before = session.player.stats.money;
    const result = applyHomeFacilityUpgrade(session.player, facilityId as HomeFacilityId);
    if (!result.success || !result.player) {
      return c.json({ error: result.message }, 400);
    }
    session.player = result.player;
    recordCash(session.player, 'property', session.player.stats.money - before);
    session.updatedAt = new Date().toISOString();
    await saveFinalizedSession(storage, session);
    return c.json({ player: playerTerms(session.player), message: result.message });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

app.post('/game/:sessionId/home-asset', async (c) => {
  const id = c.req.param('sessionId');
  const body = await c.req.json().catch(() => ({}));
  const { actionId } = body ?? {};
  if (typeof actionId !== 'string' || !actionId) {
    return c.json({ error: 'actionId 必填' }, 400);
  }

  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }

  try {
    session.player.economy ??= economyOf(session.player);
    const before = session.player.stats.money;
    const result = applyHomeAssetAction(session.player, actionId as HomeAssetActionId);
    if (!result.success || !result.player) {
      return c.json({ error: result.message }, 400);
    }
    session.player = result.player;
    recordCash(session.player, 'property', session.player.stats.money - before);
    session.updatedAt = new Date().toISOString();
    await saveFinalizedSession(storage, session);
    return c.json({ player: playerTerms(session.player), message: result.message });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

// 贷款端点
app.post('/game/:sessionId/loan', async (c) => {
  const id = c.req.param('sessionId');
  const body = await c.req.json().catch(() => ({}));
  const { amount, durationRounds } = body ?? {};
  if (!Number.isInteger(amount) || amount < 20 || amount > 100) {
    return c.json({ error: 'amount 必须是 20-100 之间的整数' }, 400);
  }

  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }

  try {
    session.player.economy ??= economyOf(session.player);
    const before = session.player.stats.money;
    const result = applyForLoan(session.player, amount, durationRounds);
    if (!result.success || !result.loan) {
      return c.json({ error: result.message ?? '贷款申请失败' }, 400);
    }
    recordCash(session.player, 'borrowing', session.player.stats.money - before);
    session.updatedAt = new Date().toISOString();
    await saveFinalizedSession(storage, session);
    return c.json({ player: playerTerms(session.player), loan: result.loan });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

// 朋友借款端点（无息，8 回合还款，需信用值 ≥ 50）
app.post('/game/:sessionId/friend-loan', async (c) => {
  const id = c.req.param('sessionId');
  const body = await c.req.json().catch(() => ({}));
  const { amount } = body ?? {};
  if (!Number.isInteger(amount) || amount < 10 || amount > 30 || (amount - 10) % 5 !== 0) {
    return c.json({ error: 'amount 必须是 10-30 之间的 5 的倍数' }, 400);
  }

  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }

  try {
    session.player.economy ??= economyOf(session.player);
    const before = session.player.stats.money;
    const result = applyFriendLoan(session.player, amount);
    if (!result.success || !result.loan) {
      return c.json({ error: result.message ?? '朋友借款申请失败' }, 400);
    }
    recordCash(session.player, 'borrowing', session.player.stats.money - before);
    session.updatedAt = new Date().toISOString();
    await saveFinalizedSession(storage, session);
    return c.json({ player: playerTerms(session.player), loan: result.loan });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

// 获取行动和商品列表（前端初始化用）
app.get('/game/meta/actions', (c) => c.json({ actions: ACTIONS }));
app.get('/game/meta/shop', (c) => c.json({ items: SHOP_ITEMS }));
app.get('/game/meta/housing', (c) => c.json({
  tiers: HOUSING_TIERS,
  homeFacilities: HOME_FACILITY_DEFINITIONS,
  cityProfiles: HOUSING_CITY_PROFILES,
  weeklyLivingExpense: WEEKLY_LIVING_EXPENSE,
}));
app.get('/game/meta/clubs', (c) => c.json({ clubs: CLUBS.map(publicClub) }));
app.get('/game/meta/role-profiles', (c) => c.json({ roleProfiles: ROLE_PROFILES }));

app.get('/game/:sessionId/clubs', async (c) => {
  const id = c.req.param('sessionId');
  const storage = makeStorage(c.env);
  const session = await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  return c.json({ clubs: buildClubApplicationSummaries(session) });
});

// 申请战队
app.post('/game/:sessionId/apply-club', async (c) => {
  const id = c.req.param('sessionId');
  const body = await c.req.json().catch(() => ({}));
  const { clubId } = body ?? {};
  if (typeof clubId !== 'string' || !clubId) {
    return c.json({ error: 'clubId 必填' }, 400);
  }

  const storage = makeStorage(c.env);
  let session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }

  try {
    const player = applyClubRequest(session, clubId);
    session.player = player;
    session = activateClubRuntime(session, clubId, 'club-application');
    session.updatedAt = new Date().toISOString();
    await saveFinalizedSession(storage, session);
    return c.json({ player: playerTerms(session.player) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

// 接受/拒绝入队邀请
app.post('/game/:sessionId/team-response', async (c) => {
  const id = c.req.param('sessionId');
  const body = await c.req.json().catch(() => ({}));
  const { accept } = body ?? {};
  if (typeof accept !== 'boolean') {
    return c.json({ error: 'accept 必填（布尔值）' }, 400);
  }

  const storage = makeStorage(c.env);
  let session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }

  try {
    const previousPlayer = session.player;
    const player = respondTeamOffer(session, accept);
    if (accept && player.team) {
      player.salaryTracker = {
        lastPayRound: player.round,
        joinedRound: player.round,
        payCycle: 4,
      };
    }
    session.player = player;
    if (accept && player.team) {
      session = activateClubRuntime(session, player.team.clubId, 'team-response');
      session = startTeamOnboardingSequence(
        session,
        deriveTeamOnboardingKind(previousPlayer, player),
      );
    }
    session.leaderboard = buildLeaderboard(session);
    session.updatedAt = new Date().toISOString();
    await saveFinalizedSession(storage, session);
    return c.json(playResponse(session, c.req.query('view'), {
      phase: getSessionPhase(session),
      player,
    }));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

app.post('/game/:sessionId/team-practice', async (c) => {
  const id = c.req.param('sessionId');
  const body = await c.req.json().catch(() => ({}));
  const { teammateId } = body ?? {};
  if (typeof teammateId !== 'string' || !teammateId) {
    return c.json({ error: 'teammateId 必填' }, 400);
  }

  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }

  try {
    const { player, result } = applyTeamPractice(session, teammateId);
    session.player = player;
    session.updatedAt = new Date().toISOString();
    await saveFinalizedSession(storage, session);
    return c.json({ player: playerTerms(player), result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

app.post('/game/:sessionId/team-meeting', async (c) => {
  const id = c.req.param('sessionId');
  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }

  try {
    const { player, result } = applyTeamMeeting(session);
    session.player = player;
    session.updatedAt = new Date().toISOString();
    await saveFinalizedSession(storage, session);
    return c.json({ player: playerTerms(player), result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

app.post('/game/:sessionId/locker-room-talk', async (c) => {
  const id = c.req.param('sessionId');
  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }

  try {
    const { player, result } = applyLockerRoomTalk(session);
    session.player = player;
    session.updatedAt = new Date().toISOString();
    await saveFinalizedSession(storage, session);
    return c.json({ player: playerTerms(player), result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

app.post('/game/:sessionId/retain-core-teammate', async (c) => {
  const id = c.req.param('sessionId');
  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }

  try {
    const { player, result } = applyRetainCoreTeammate(session);
    session.player = player;
    session.updatedAt = new Date().toISOString();
    await saveFinalizedSession(storage, session);
    return c.json({ player: playerTerms(player), result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

app.post('/game/:sessionId/team-training-focus', async (c) => {
  const id = c.req.param('sessionId');
  const body = await c.req.json().catch(() => ({}));
  const { focus } = body ?? {};
  if (typeof focus !== 'string' || !focus) {
    return c.json({ error: 'focus 必填' }, 400);
  }
  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }

  try {
    const { player, result } = applyTeamTrainingFocus(session, focus);
    session.player = player;
    session.updatedAt = new Date().toISOString();
    await saveFinalizedSession(storage, session);
    return c.json({ player: playerTerms(player), result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

// 主动离队
app.post('/game/:sessionId/leave-team', async (c) => {
  const id = c.req.param('sessionId');
  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  try {
    assertNoActiveEventSequence(session);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : '当前事件流程未结束，不能离队' }, 400);
  }
  if (getSessionPhase(session) !== 'action') {
    return c.json({ error: '当前不在行动阶段' }, 400);
  }

  if (!session.player.team) return c.json({ error: '当前没有战队' }, 400);
  if (session.player.pendingMatch) return c.json({ error: '赛事进行中，不能离队' }, 400);

  Object.assign(session.player, clearTeamQualifications(session.player));
  session.player.team = null;
  session.player.consecutiveLosses = 0;
  session.player.fame = Math.max(0, (session.player.fame ?? 0) - 5);
  session.player.tags = session.player.tags.filter((tag) => !TEAM_LIFECYCLE_TAGS.includes(tag as typeof TEAM_LIFECYCLE_TAGS[number]));
  for (const tag of TEAM_LIFECYCLE_TAGS) {
    delete session.player.tagExpiry[tag];
  }
  session.updatedAt = new Date().toISOString();
  await saveFinalizedSession(storage, session);
  return c.json({ player: playerTerms(session.player) });
});

// 开场故事生成（仅 history 为空的新局调用）
app.get('/game/:sessionId/intro', async (c) => {
  const id = c.req.param('sessionId');
  const storage = makeStorage(c.env);
  const session = await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (!validateApiToken(c.req.header('authorization'), session.apiToken)) {
    return c.json({ error: '无效的 API Token' }, 401);
  }

  // KV 缓存：intro 只需生成一次，命中直接返回
  const cacheKey = `intro:${id}`;
  try {
    const cached = await c.env.KV.get(cacheKey);
    if (cached) return c.json({ intro: cached });
  } catch { /* KV 不可用时跳过缓存 */ }

  const traitObjects = session.player.traits
    .map((tid) => getTrait(tid))
    .filter((t): t is NonNullable<typeof t> => Boolean(t));

  const background = getBackground(session.player.backgroundId);
  if (!background) return c.json({ error: 'background not found' }, 400);

  const ai = makeAiService(c.env, getExecutionCtx(c));
  const intro = await ai.intro(session.player, traitObjects, background);

  // 写入 KV，永久缓存（intro 内容不会变）
  if (intro) {
    try { await c.env.KV.put(cacheKey, intro); } catch { /* 忽略写失败 */ }
  }

  return c.json({ intro });
});

const STORYLINE_SOCIAL_COPY: Record<ClubStoryline, string> = {
  'dark-horse-run': '最近状态像开了闸，黑马味越来越重',
  'core-rebuild': '阵容换核还在磨，短期波动很正常',
  'chemistry-crisis': '更衣室气氛有点紧，下一场很关键',
  'veteran-decline': '老将状态下滑，队伍需要找到新解法',
  'star-breakout': '队里有人打出了突破赛季的感觉',
  'system-clicking': '战术体系终于开始咬合了',
  'promoted-after-breakout-season': '靠一个爆发赛季打进了更高舞台',
  'fallen-giant': '这个赛季跌得有点狠，重建压力已经摆上台面',
};

function formLabel(form: number): string {
  if (form >= 35) return '状态很热';
  if (form >= 10) return '势头不错';
  if (form <= -35) return '状态低迷';
  if (form <= -10) return '有些起伏';
  return '走势平稳';
}

function displayClubName(session: GameSession, clubId: string): string {
  return resolveClubDisplayInfo(session, clubId)?.name ?? clubId;
}

function displayClubTag(session: GameSession, clubId: string): string {
  return resolveClubDisplayInfo(session, clubId)?.tag ?? clubId;
}

function buildWorldClubSocialPosts(session: GameSession): SocialFeedPost[] {
  const pool = session.worldClubs;
  if (!pool) return [];
  const latestSummary = pool.seasonSummaries?.[0];
  const summaryPosts: SocialFeedPost[] = [];
  if (latestSummary && session.player.week <= 2) {
    const darkHorse = latestSummary.darkHorseClubIds.map((id) => historicalClubName(session, id, latestSummary.season)).slice(0, 2);
    const promoted = latestSummary.promotedClubIds.map((id) => historicalClubName(session, id, latestSummary.season)).slice(0, 2);
    const fallen = latestSummary.fallenClubIds.map((id) => historicalClubName(session, id, latestSummary.season)).slice(0, 2);
    const pieces = [
      darkHorse.length > 0 ? `黑马：${darkHorse.join('、')}` : '',
      promoted.length > 0 ? `升级：${promoted.join('、')}` : '',
      fallen.length > 0 ? `低迷：${fallen.join('、')}` : '',
    ].filter(Boolean);
    if (pieces.length > 0) {
      summaryPosts.push({
        author: 'HLTV Brief',
        authorType: 'media',
        handle: '@hltv_brief',
        content: `赛季总结来了，${pieces.join('；')}。新赛季看点不少。`,
      });
    }
  }
  const playerTierChange = session.player.team?.lastTierChange;
  if (
    playerTierChange &&
    latestSummary && session.player.week <= 2 &&
    playerTierChange.season === latestSummary.season &&
    playerTierChange.round === latestSummary.round
  ) {
    summaryPosts.unshift({
      author: 'Team Desk',
      authorType: 'media',
      handle: '@team_desk',
      content: `${session.player.team?.tag ?? '你的战队'} 赛季结算：${playerTierChange.summary}。新赛季合同与参赛路径已同步调整。`,
    });
  }
  const runtimes = [...pool.activeClubIds, ...pool.relevantClubIds]
    .map((clubId) => pool.runtimeByClubId[clubId])
    .filter((runtime): runtime is ClubRuntimeState => Boolean(runtime))
    .sort((a, b) => {
      const aHeat = a.activeStorylines.length * 20 + a.recentResults.length * 4 + Math.abs(a.currentForm);
      const bHeat = b.activeStorylines.length * 20 + b.recentResults.length * 4 + Math.abs(b.currentForm);
      return bHeat - aHeat;
    });

  const posts: SocialFeedPost[] = [...summaryPosts];
  for (const runtime of runtimes) {
    const club = getClub(runtime.clubId);
    if (!club) continue;
    const clubName = displayClubName(session, runtime.clubId);
    const clubTag = displayClubTag(session, runtime.clubId);
    const storyline = runtime.activeStorylines[0];
    if (storyline) {
      posts.push({
        author: `${clubTag} Watch`,
        authorType: 'media',
        handle: `@${clubTag.toLowerCase()}_watch`,
        content: `${clubName} ${STORYLINE_SOCIAL_COPY[storyline]}，最近整体${formLabel(runtime.currentForm)}。`,
      });
    } else if (runtime.recentResults[0]) {
      const result = runtime.recentResults[0];
      const resultText = result.result === 'win'
        ? '取得胜利'
        : result.result === 'deep-run'
          ? '打进深轮'
          : result.result === 'early-exit'
            ? '早早出局'
            : '吞下一败';
      posts.push({
        author: clubName,
        authorType: 'club',
        handle: `@${clubTag.toLowerCase()}_gg`,
        content: `${clubName} 最近在 ${result.tier.toUpperCase()} 级赛事${resultText}，训练室今晚继续复盘。`,
      });
    }
    if (posts.length >= 2) break;
  }
  return posts;
}

function dedupeSocialPosts(posts: SocialFeedPost[]): SocialFeedPost[] {
  const seen = new Set<string>();
  return posts.filter((post) => {
    const key = `${post.authorType}|${post.author}|${post.handle}|${post.content}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function buildWorldStorylineContext(session: GameSession): string[] {
  const pool = session.worldClubs;
  if (!pool) return [];
  const recent = pool.chronicle?.rivalries.find(link => link.lastSeason === pool.season &&
    link.leftWins + link.rightWins >= 2 && !pool.league?.closures.some(old =>
      old.orgId === link.rightId || (link.kind === 'club' && old.orgId === link.leftId)));
  const story = pool.market?.stories.find(item => item.season === pool.season &&
    ['breakthrough', 'injury-retirement', 'signing'].includes(item.kind));
  const lastPost = pool.media?.posts.find(p => p.season === session.player.year &&
    p.week >= session.player.week - 3 && ['interview','ranking','official','decision'].includes(p.kind));
  const context = [
    ...(lastPost ? [`已发表的${lastPost.role}观点（${lastPost.author}）“${lastPost.text}”`] : []),
    ...(recent ? [`从 ${calendarYear(recent.since)} 年起，${recent.leftName} 对 ${recent.rightName} 共 ${recent.leftWins} 胜 ${recent.rightWins} 负。起因是${recent.origin}最近一次交锋为${recent.latest}`] : []),
    ...(story ? [story.text] : []),
  ];
  const form = Object.values(pool.runtimeByClubId)
    .filter(runtime => !getClub(runtime.clubId)?.isRival)
    .filter((runtime) => runtime.activeStorylines.length > 0 || runtime.recentResults.length > 0)
    .sort((a, b) => b.activeStorylines.length - a.activeStorylines.length || b.updatedRound - a.updatedRound)
    .slice(0, 6)
    .map((runtime) => {
      const name = displayClubName(session, runtime.clubId);
      const story = runtime.activeStorylines.length > 0
        ? `storylines=${runtime.activeStorylines.join(',')}`
        : 'storylines=none';
      const recent = runtime.recentResults[0]
        ? `recent=${runtime.recentResults[0].result}/${runtime.recentResults[0].tier}`
        : 'recent=none';
      return `${name}: ${story}; ${recent}`;
    });
  return [...context, ...form].slice(0, 6);
}

// 社区动态：LLM 模拟队友 / 俱乐部 / 对手的 X 风格帖子（每回合缓存一次）
app.get('/game/:sessionId/social-feed', async (c) => {
  const id = c.req.param('sessionId');
  const storage = makeStorage(c.env);
  const session = await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (!validateApiToken(c.req.header('authorization'), session.apiToken)) {
    return c.json({ error: '无效的 API Token' }, 401);
  }

  const allKey = `social:public:${id}:all`;
  const roundKey = `social:public:${id}:r${session.player.round}`;
  const MAX_FEED_LENGTH = 20;

  let allPosts: SocialFeedPost[] = [];
  try {
    const allCached = await c.env.KV.get(allKey);
    if (allCached) allPosts = JSON.parse(allCached) as SocialFeedPost[];
  } catch { }

  let roundGenerated = false;
  try {
    const roundCached = await c.env.KV.get(roundKey);
    if (roundCached) roundGenerated = true;
  } catch { }

  if (roundGenerated) {
    return c.json({ posts: allPosts });
  }

  const ai = makeAiService(c.env, getExecutionCtx(c));
  const newPosts = await ai.simulateSocialFeed(
    playerTerms(session.player),
    session.history.slice(-5),
    session.leaderboard,
    weeklyHeadlines(session),
  );
  const worldPosts = buildWorldClubSocialPosts(session);

  const merged = dedupeSocialPosts([...worldPosts, ...newPosts, ...allPosts]).slice(0, MAX_FEED_LENGTH);

  try {
    await c.env.KV.put(allKey, JSON.stringify(merged), { expirationTtl: 43200 });
    await c.env.KV.put(roundKey, '1', { expirationTtl: 43200 });
  } catch { }

  return c.json({ posts: merged });
});

// 流式叙事：choice 端点不再等待 LLM，前端拿到结果后调这里做流式渲染
app.post('/game/:sessionId/narrate-stream', async (c) => {
  const id = c.req.param('sessionId');
  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (!validateApiToken(c.req.header('authorization'), session.apiToken)) {
    return c.json({ error: '无效的 API Token' }, 401);
  }
  // The choice has already committed before the browser requests prose.
  if (!session.history.length) return c.json({error:'暂无已结算事件'},400);

  const body = await c.req.json().catch(() => ({})) as {
    baseNarrative?: string;
    eventTitle?: string;
    choiceLabel?: string;
    success?: boolean;
    customAction?: string;
    matchStats?: MatchStats;
  };

  const ai = makeAiService(c.env, getExecutionCtx(c));
  if (!ai.active) return c.json({ error: 'AI not active' }, 400);

  const resolved = session.history.at(-1)!;
  if (body.eventTitle !== undefined && body.eventTitle !== resolved.eventTitle) {
    return c.json({ error: '该事件已结算，请查看当前结果' }, 409);
  }
  const input = {
    player: playerTerms(session.player),
    baseNarrative: resolved.narrative,
    eventTitle: resolved.eventTitle,
    choiceLabel: resolved.choiceLabel,
    success: resolved.success,
    customAction: body.customAction ? resolved.choiceLabel : undefined,
    matchStats: resolved.matchStats,
    matchTeam: resolved.teamSnapshot ?? null,
  };

  const encoder = new TextEncoder();
  const stream = ai.narrateStream(input);

  return new Response(
    new ReadableStream({
      async start(controller) {
        try {
          for await (const chunk of stream) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text: chunk })}\n\n`));
          }
        } catch {}
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    }),
    {
      headers: {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff',
      },
    },
  );
});

// 商店购买叙事：购买结算后统一交给 LLM 润色，未启用 AI 时返回原始描述
app.post('/game/:sessionId/narrate-shop', async (c) => {
  const id = c.req.param('sessionId');
  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (!validateApiToken(c.req.header('authorization'), session.apiToken)) {
    return c.json({ error: '无效的 API Token' }, 401);
  }

  const body = await c.req.json().catch(() => ({})) as {
    itemName?: string;
    baseNarrative?: string;
    positive?: boolean;
  };

  const baseNarrative = body.baseNarrative ?? '';
  const ai = makeAiService(c.env, getExecutionCtx(c));
  if (!ai.active) return c.json({ narrative: baseNarrative });

  const narrative = await ai.narrateShopPurchase({
    player: playerTerms(session.player),
    itemName: body.itemName ?? '',
    baseNarrative,
    positive: body.positive,
  });

  return c.json({ narrative });
});

// 游戏结束生涯总结（仅 status=ended 时有意义）
app.get('/game/:sessionId/summary', async (c) => {
  const id = c.req.param('sessionId');
  const storage = makeStorage(c.env);
  const session = await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (!validateApiToken(c.req.header('authorization'), session.apiToken)) {
    return c.json({ error: '无效的 API Token' }, 401);
  }
  if (session.status !== 'ended') {
    return c.json({ error: '游戏尚未结束' }, 400);
  }

  const ai = makeAiService(c.env, getExecutionCtx(c));
  const [summary, epilogue] = await Promise.all([
    ai.summarize(session.player, session.history, session.ending),
    generateEpilogue(ai, session, c.env.KV),
  ]);
  return c.json({ summary, ending: session.ending, epilogue });
});

app.post('/game/:sessionId/end-career', async (c) => {
  const id = c.req.param('sessionId');
  const storage = makeStorage(c.env);
  const session = c.get('authorizedSession') ?? await storage.sessions.load(id);
  if (!session) return c.json({ error: 'session not found' }, 404);
  if (!validateApiToken(c.req.header('authorization'), session.apiToken)) {
    return c.json({ error: '无效的 API Token' }, 401);
  }

  const endedSession = await endCareerSession(storage, session);
  return c.json(buildSessionPayload(endedSession, {
    phase: endedSession.phase,
    currentEvent: endedSession.currentEvent,
    queuedEvents: endedSession.queuedEvents,
    weeklyNews: endedSession.weeklyNews,
    activeEventSequence: endedSession.activeEventSequence,
  }));
});

export default app;
