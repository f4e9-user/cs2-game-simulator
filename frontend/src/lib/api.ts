import type {
  ActionResult,
  Background,
  CareerInsight,
  ChoiceResponse,
  Club,
  ClubApplicationSummary,
  GameEvent,
  GameSession,
  EventSequence,
  HomeAssetActionId,
  HomeFacilityDefinition,
  HomeFacilityId,
  HousingCityProfile,
  HousingTier,
  HousingTierId,
  LeaderboardTeam,
  Loan,
  MatchStats,
  Player,
  RoleProfile,
  RoundPlan,
  RulesMeta,
  SessionSummary,
  RollTraitsResponse,
  ShopItem,
  SocialPost,
  StartGameResponse,
  Stats,
  TeamActionResult,
  Tournament,
  TournamentInstance,
  AllTournamentsResponse,
  TournamentsResponse,
  Trait,
  WeeklyNewsItem,
  WeeklyChoiceResponse,
  WeeklySessionView,
} from './types';

// API base resolution priority (checked in order):
//   1. NEXT_PUBLIC_API_BASE env var (explicit override)
//   2. Client-side: derive from window.location.hostname:
//        - localhost / 127.0.0.1 / LAN → http://127.0.0.1:8787
//        - host starts with "cs."     → https://cs-api.{rest}
//        - otherwise                  → https://{protocol}//api.{host} (generic fallback)
//   3. SSR fallback: http://127.0.0.1:8787
function getApiBase(): string {
  const envBase = process.env.NEXT_PUBLIC_API_BASE;
  if (envBase) return envBase;

  if (typeof window === 'undefined') {
    return 'http://127.0.0.1:8787';
  }

  const host = window.location.hostname;
  const proto = window.location.protocol;

  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.startsWith('192.168.') ||
    host.endsWith('.local')
  ) {
    return 'http://127.0.0.1:8787';
  }

  if (host.startsWith('cs.')) {
    return `${proto}//cs-api.${host.slice(3)}`;
  }

  return `${proto}//api.${host}`;
}

const API_BASE = getApiBase();

export type CareerCommand =
  | { domain: 'management'; command: import('../../../shared/management').ManagementCommand }
  | { domain: 'life'; command: import('../../../shared/careerLife').LifeCommand };

// Never retry a write on a lost response. With the session lock still held,
// read the latest saved state before the next player decision.
const writes = new Set<string>();
const recoveries = new Map<string, () => Promise<boolean>>();

export function onSaveFailure(id: string, recover: () => Promise<boolean>) {
  recoveries.set(id, recover);
  return () => { if (recoveries.get(id) === recover) recoveries.delete(id); };
}

async function request<T>(path: string, init: RequestInit = {}, apiToken?: string): Promise<T> {
  const id = init.method === 'POST' && !path.endsWith('/narrate-shop')
    ? path.match(/^\/api\/game\/([^/]+)\//)?.[1] : undefined;
  if (!id) return fetchJson<T>(path, init, apiToken);
  if (writes.has(id)) throw new Error('正在保存，请稍候。');
  writes.add(id);
  try {
    return await fetchJson<T>(path, init, apiToken);
  } catch (error) {
    const recover = recoveries.get(id);
    if (!recover) throw error;
    const refreshed = await recover();
    const message = error instanceof TypeError ? '连接中断' : error instanceof Error ? error.message : String(error);
    throw new Error(message + (refreshed ? '。已同步存档，请核对结果。' : '。暂时无法核对存档。'));
  } finally {
    writes.delete(id);
  }
}

async function fetchJson<T>(
  path: string,
  init: RequestInit = {},
  apiToken?: string,
): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(apiToken ? { authorization: `Bearer ${apiToken}` } : {}),
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    if (res.ok) throw new Error('服务器返回内容不完整');
    payload = { error: text };
  }
  if (!res.ok) {
    const err =
      (payload as { error?: string } | null)?.error ??
      `HTTP ${res.status}`;
    throw new Error(err);
  }
  if (!payload) throw new Error('没有收到服务器响应');
  return payload as T;
}

export const api = {
  career: (sessionId: string, body: CareerCommand, token?: string) =>
    request<WeeklySessionView>(`/api/game/${sessionId}/career`, {
      method: 'POST', body: JSON.stringify(body),
    }, token),
  economy: (sessionId: string, body: import('../../../shared/economy').EconomyCommand, token?: string) =>
    request<{player:Player}>(`/api/game/${sessionId}/economy`, {method:'POST',body:JSON.stringify(body)},token),
  investment: (sessionId: string, body: import('../../../shared/investment').InvestmentCommand, token?: string) =>
    request<{player:Player}>(`/api/game/${sessionId}/investment`, {method:'POST',body:JSON.stringify(body)},token),
  getHealth: () => request<{ ok: boolean; ai: { provider: string; active: boolean } }>('/api/health'),
  listTraits: () => request<{ traits: Trait[] }>('/api/traits'),
  listBackgrounds: () =>
    request<{ backgrounds: Background[] }>('/api/backgrounds'),
  rollTraits: (lifeStory?: import('../../../shared/lifeStory').LifeStoryInput) =>
    request<RollTraitsResponse>('/api/game/roll-traits', {
      method: 'POST', body: JSON.stringify({ lifeStory }),
    }),
  startGame: (body: {
    lifeStory?: import('../../../shared/lifeStory').LifeStoryInput;
    name: string;
    traitIds: string[];
    backgroundId: string;
    originRegion?: string;
    stats?: Stats;
  }) =>
    request<StartGameResponse>('/api/game/start', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getSession: (sessionId: string, apiToken?: string) =>
    request<GameSession>(`/api/game/${sessionId}`, {}, apiToken),
  getPlaySession: (sessionId: string, token?:string) => request<GameSession>(`/api/game/${sessionId}?view=play`,{},token),
  matchDay: (sessionId:string,key:string,step:'day'|'match',token?:string) =>
    request<WeeklySessionView>(`/api/game/${sessionId}/match-day`,{method:'POST',body:JSON.stringify({key,step})}, token),
  getEvents: (sessionId:string,token?:string, signal?:AbortSignal) =>
    request<import('../../../shared/tournamentReport').TournamentBrowser>(`/api/game/${sessionId}?view=events`,{signal},token),
  getEventSheet: (sessionId:string,id:string,token?:string,signal?:AbortSignal) =>
    request<import('../../../shared/tournamentReport').TournamentReport>(`/api/game/${sessionId}?view=event&tournamentId=${encodeURIComponent(id)}`,{signal},token),
  getWorldOverview: (sessionId: string, token?: string, signal?: AbortSignal) =>
    request<import('../../../shared/worldOverview').WorldOverview>(`/api/game/${sessionId}?view=world`, { signal }, token),
  getWeeklySession: (sessionId: string, apiToken?: string) =>
    request<WeeklySessionView>(`/api/game/${sessionId}?view=weekly`, {}, apiToken),
  getDebugSession: (sessionId: string) =>
    request<GameSession>(`/api/debug/sessions/${sessionId}`),
  getRulesMeta: () =>
    request<RulesMeta>('/api/game/meta/rules'),
  listDebugSessions: (limit = 200) =>
    request<{ sessions: SessionSummary[]; total: number }>(`/api/debug/sessions?limit=${limit}`),
  getDebugAiStatus: () =>
    request<{ provider: string; model: string | null; active: boolean; kvBound: boolean }>('/api/debug/ai-status'),
  getDebugAiEvents: (sessionId: string) =>
    request<{ events: unknown[]; message?: string; validCount?: number; invalidCount?: number }>(`/api/debug/ai-events/${sessionId}`),
  updateDebugSession: (sessionId: string, body: Record<string, unknown>) =>
    request<{ player: Player }>(`/api/debug/${sessionId}`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateDebugWorldClubs: (sessionId: string, body: Record<string, unknown>) =>
    request<{ player: Player; leaderboard?: LeaderboardTeam[] }>(`/api/debug/${sessionId}`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  writeDebugTestLog: () =>
    request<{ ok: boolean; message: string }>('/api/debug/llm-logs/test', { method: 'POST' }),
  submitChoice: (sessionId: string, choiceId: string, customAction?: string, apiToken?: string) =>
    request<WeeklyChoiceResponse | ChoiceResponse>(`/api/game/${sessionId}/choice?view=weekly`, {
      method: 'POST',
      body: JSON.stringify(customAction ? { choiceId, customAction } : { choiceId }),
    }, apiToken),
  listTournaments: (sessionId: string) =>
    request<TournamentsResponse>(`/api/game/${sessionId}/tournaments`),
  listAllTournaments: (sessionId: string) =>
    request<AllTournamentsResponse>(
      `/api/game/${sessionId}/tournaments/all`,
    ),
  signup: (sessionId: string, tournamentId: string, apiToken?: string) =>
    request<{ pendingMatch: NonNullable<Player['pendingMatch']>; player: Player; activeTournamentInstance?: TournamentInstance | null }>(
      `/api/game/${sessionId}/signup`,
      { method: 'POST', body: JSON.stringify({ tournamentId }) },
      apiToken,
    ),
  withdraw: (sessionId: string, apiToken?: string) =>
    request<{ player: Player; penalties: string[] }>(`/api/game/${sessionId}/withdraw`, {
      method: 'POST',
    }, apiToken),
  submitAction: (sessionId: string, actionId: string, apiToken?: string, round?: number) =>
    request<{ actionResult: ActionResult; player: Player; phase: 'action' | 'event'; currentEvent: GameEvent | null; careerInsight?: CareerInsight }>(
      `/api/game/${sessionId}/action?view=weekly`,
      { method: 'POST', body: JSON.stringify({ actionId, round }) },
      apiToken,
    ),
  replayLastWeekActions: (sessionId: string, apiToken?: string, round?: number) =>
    request<{
      replayResults: ActionResult[];
      replayTeamResults?: TeamActionResult[];
      replayStopped?: { index: number; actionId: string; reason: string } | null;
      player: Player;
      phase: 'action' | 'event';
      currentEvent: GameEvent | null;
      careerInsight?: CareerInsight;
    }>(
      `/api/game/${sessionId}/replay-last-week-actions?view=weekly`,
      { method: 'POST', body: JSON.stringify({ round }) },
      apiToken,
    ),
  amateur: (sessionId: string, command: import('../../../shared/amateur').AmateurCommand, token?: string) =>
    request<WeeklySessionView>(
      `/api/game/${sessionId}/amateur`,
      { method: 'POST', body: JSON.stringify(command) },
      token,
    ),
  advanceDay: (sessionId: string, round: number, day: number, apiToken?: string) =>
    request<WeeklySessionView>(
      `/api/game/${sessionId}/day?view=weekly`,
      { method: 'POST', body: JSON.stringify({ round, day }) },
      apiToken,
    ),
  endActionPhase: (sessionId: string, apiToken?: string) =>
    request<WeeklySessionView>(
      `/api/game/${sessionId}/end-action-phase?view=weekly`,
      { method: 'POST' },
      apiToken,
    ),
  endCareer: (sessionId: string, apiToken?: string) =>
    request<{
      status: 'ended';
      ending?: string;
      player: Player;
      phase: 'action';
      currentEvent: GameEvent | null;
      queuedEvents?: GameEvent[];
      weeklyNews?: WeeklyNewsItem[];
      roundPlan?: RoundPlan;
      activeEventSequence?: EventSequence | null;
      careerInsight?: CareerInsight;
    }>(
      `/api/game/${sessionId}/end-career`,
      { method: 'POST' },
      apiToken,
    ),
  buyShopItem: (sessionId: string, itemId: string, apiToken?: string) =>
    request<{
      player: Player;
      itemName: string;
      shopNarrative?: string;
      shopNarrativePositive?: boolean;
      shopBuffLabelsAdded?: string[];
      shopBuffLabelsRemoved?: string[];
      shopTagsAdded?: string[];
      shopTagsRemoved?: string[];
    }>(
      `/api/game/${sessionId}/shop`,
      { method: 'POST', body: JSON.stringify({ itemId }) },
      apiToken,
    ),
  narrateShop: (
    sessionId: string,
    body: { itemName: string; baseNarrative: string; positive?: boolean },
    apiToken?: string,
  ) =>
    request<{ narrative: string }>(
      `/api/game/${sessionId}/narrate-shop`,
      { method: 'POST', body: JSON.stringify(body) },
      apiToken,
    ),
  listShopItems: () =>
    request<{ items: ShopItem[] }>('/api/game/meta/shop'),
  listHousingTiers: () =>
    request<{ tiers: HousingTier[]; homeFacilities: HomeFacilityDefinition[]; cityProfiles: HousingCityProfile[]; weeklyLivingExpense: number }>('/api/game/meta/housing'),
  changeHousing: (sessionId: string, tierId: HousingTierId, apiToken?: string) =>
    request<{ player: Player; message: string }>(
      `/api/game/${sessionId}/housing`,
      { method: 'POST', body: JSON.stringify({ tierId }) },
      apiToken,
    ),
  upgradeHomeFacility: (sessionId: string, facilityId: HomeFacilityId, apiToken?: string) =>
    request<{ player: Player; message: string }>(
      `/api/game/${sessionId}/home-facility`,
      { method: 'POST', body: JSON.stringify({ facilityId }) },
      apiToken,
    ),
  runHomeAssetAction: (sessionId: string, actionId: HomeAssetActionId, apiToken?: string) =>
    request<{ player: Player; message: string }>(
      `/api/game/${sessionId}/home-asset`,
      { method: 'POST', body: JSON.stringify({ actionId }) },
      apiToken,
    ),
  listClubs: () =>
    request<{ clubs: Club[] }>('/api/game/meta/clubs'),
  getRoleProfiles: () =>
    request<{ roleProfiles: RoleProfile[] }>('/api/game/meta/role-profiles'),
  listSessionClubs: (sessionId: string) =>
    request<{ clubs: ClubApplicationSummary[] }>(`/api/game/${sessionId}/clubs`),
  applyClub: (sessionId: string, clubId: string, apiToken?: string) =>
    request<{ player: Player }>(
      `/api/game/${sessionId}/apply-club`,
      { method: 'POST', body: JSON.stringify({ clubId }) },
      apiToken,
    ),
  respondOffer: (sessionId: string, accept: boolean, apiToken?: string) =>
    request<WeeklySessionView>(
      `/api/game/${sessionId}/team-response?view=weekly`,
      { method: 'POST', body: JSON.stringify({ accept }) },
      apiToken,
    ),
  leaveTeam: (sessionId: string, apiToken?: string) =>
    request<{ player: Player }>(`/api/game/${sessionId}/leave-team`, { method: 'POST' }, apiToken),
  teamPractice: (sessionId: string, teammateId: string, apiToken?: string) =>
    request<{ player: Player; result: TeamActionResult }>(
      `/api/game/${sessionId}/team-practice`,
      { method: 'POST', body: JSON.stringify({ teammateId }) },
      apiToken,
    ),
  teamMeeting: (sessionId: string, apiToken?: string) =>
    request<{ player: Player; result: TeamActionResult }>(
      `/api/game/${sessionId}/team-meeting`,
      { method: 'POST' },
      apiToken,
    ),
  lockerRoomTalk: (sessionId: string, apiToken?: string) =>
    request<{ player: Player; result: TeamActionResult }>(
      `/api/game/${sessionId}/locker-room-talk`,
      { method: 'POST' },
      apiToken,
    ),
  retainCoreTeammate: (sessionId: string, apiToken?: string) =>
    request<{ player: Player; result: TeamActionResult }>(
      `/api/game/${sessionId}/retain-core-teammate`,
      { method: 'POST' },
      apiToken,
    ),
  teamTrainingFocus: (sessionId: string, focus: string, apiToken?: string) =>
    request<{ player: Player; result: TeamActionResult }>(
      `/api/game/${sessionId}/team-training-focus`,
      { method: 'POST', body: JSON.stringify({ focus }) },
      apiToken,
    ),
  develop: (sessionId: string, command: import('../../../shared/development').DevelopmentCommand, apiToken?: string) =>
    request<{ player: Player }>(`/api/game/${sessionId}/development`, {
      method: 'POST', body: JSON.stringify(command),
    }, apiToken),
  getIntro: (sessionId: string, apiToken?: string) =>
    request<{ intro: string }>(`/api/game/${sessionId}/intro`, {}, apiToken),
  getSummary: (sessionId: string, apiToken?: string) =>
    request<{ summary: string; ending?: string; epilogue?: {text: string; source: 'ai' | 'local'} }>(`/api/game/${sessionId}/summary`, {}, apiToken),
  getSocialFeed: (sessionId: string, apiToken?: string) =>
    request<{ posts: SocialPost[] }>(`/api/game/${sessionId}/social-feed`, {}, apiToken),
  getLeagueFeed: (sessionId: string, token?: string, signal?: AbortSignal) =>
    request<{ posts: import('../../../shared/leagueMedia').MediaPost[] }>(`/api/game/${sessionId}?view=media`, { signal }, token),
  takeLoan: (sessionId: string, amount: number, durationRounds?: number, apiToken?: string) =>
    request<{ player: Player; loan: Loan }>(
      `/api/game/${sessionId}/loan`,
      { method: 'POST', body: JSON.stringify({ amount, durationRounds }) },
      apiToken,
    ),
  takeFriendLoan: (sessionId: string, amount: number, apiToken?: string) =>
    request<{ player: Player; loan: Loan }>(
      `/api/game/${sessionId}/friend-loan`,
      { method: 'POST', body: JSON.stringify({ amount }) },
      apiToken,
    ),
  pawnItem: (sessionId: string, itemId: string, apiToken?: string) =>
    request<{ player: Player; pawnValue: number }>(
      `/api/game/${sessionId}/pawn`,
      { method: 'POST', body: JSON.stringify({ itemId }) },
      apiToken,
    ),
  narrateStream: async (
    sessionId: string,
    body: {
      baseNarrative: string;
      eventTitle: string;
      choiceLabel: string;
      success: boolean;
      customAction?: string;
      matchStats?: MatchStats;
    },
    apiToken: string,
    onChunk: (text: string) => void,
  ): Promise<void> => {
    const res = await fetch(`${API_BASE}/api/game/${sessionId}/narrate-stream`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiToken}`,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok || !res.body) return;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const data = line.slice(6).trim();
        if (data === '[DONE]') return;
        try {
          const ev = JSON.parse(data) as { text?: string };
          if (typeof ev.text === 'string') onChunk(ev.text);
        } catch {}
      }
    }
  },
};
