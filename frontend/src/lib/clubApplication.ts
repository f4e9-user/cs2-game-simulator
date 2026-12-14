import { roundDate } from '../../../shared/calendar';
import { academyClubId, academyParentId, CLUB_TIER_LABELS } from '../../../shared/clubNames';
import type { AmateurInvitation } from '../../../shared/amateur';
import type { ClubApplicationSummary, Player, Stage, TeammateRole } from './types';

/** Resolve both sides from the current world. A new owner can change both names. */
export function academyAffiliation(id: string | undefined, currentName: (clubId: string) => string | undefined) {
  if (!id) return;
  const parent = academyParentId(id);
  const counterpart = parent ?? academyClubId(id);
  const name = counterpart && currentName(counterpart);
  if (name) return (parent ? '所属主队' : '直属青训') + ' · ' + name;
}

const STAGE_ORDER: Stage[] = ['rookie', 'youth', 'second', 'pro', 'retired'];

export function clubCanApply(
  player: Pick<Player, 'stage' | 'fame'>,
  club: Pick<ClubApplicationSummary, 'requiredStage' | 'requiredFame'>,
): { eligible: boolean; reason: string | null } {
  // Rookie youth applications are scored by the server; match history and traits
  // affect the response, not whether the player can send a resume.
  const rookieCanApplyToYouth = player.stage === 'rookie' && club.requiredStage === 'youth';
  if (!rookieCanApplyToYouth && STAGE_ORDER.indexOf(player.stage) < STAGE_ORDER.indexOf(club.requiredStage)) {
    return { eligible: false, reason: '阶段未达标' };
  }
  if (club.requiredFame !== undefined && (player.fame ?? 0) < club.requiredFame) {
    return { eligible: false, reason: `声望需达到 ${club.requiredFame}` };
  }
  return { eligible: true, reason: null };
}

export type MarketStatus = 'hot' | 'stable' | 'cold';
export type MarketSort = 'recommended' | 'salary-desc' | 'salary-asc' | 'tier-desc';

type MarketPlayer = Pick<Player, 'stage' | 'fame' | 'visibleTeamIdentity' | 'activeRole' | 'preferredRole' | 'team' | 'pendingApplication'>;
type ClubTier = ClubApplicationSummary['tier'];
const TIER_ORDER: Record<ClubTier, number> = { youth: 0, 'semi-pro': 1, pro: 2, top: 3 };
export const TIER_LABELS = CLUB_TIER_LABELS;

const NEED_LABELS: Record<string, string> = {
  star: '核心火力',
  caller: '队内指挥',
  glue: '稳定器',
  veteran: '老将',
  rookie: '新人',
  problem: '冲突风险',
  IGL: '指挥位',
  Support: '辅助位',
  AWPer: '狙击手',
  Entry: '突破手',
  Lurker: '自由人',
};

export const TEAM_STATUS_LABELS = {
  starter: '首发',
  trial: '试训',
  rotation: '轮换',
};

const STYLE_LABELS: Record<string, string> = {
  balanced: '均衡阵容',
  tactical: '战术体系',
  firepower: '火力优先',
  development: '新人培养',
  chaotic: '自由打法',
};

export function formatTeamEffect(effect: string): string {
  return effect.replace(/^战队风格修正：([a-z]+)$/, (text, style: string) =>
    STYLE_LABELS[style] ? `战队风格修正：${STYLE_LABELS[style]}` : text);
}

export function getMarketStatus(summary?: Pick<NonNullable<ClubApplicationSummary['runtimeSummary']>, 'currentForm'>): MarketStatus {
  const form = summary?.currentForm ?? 0;
  if (form >= 25) return 'hot';
  if (form <= -25) return 'cold';
  return 'stable';
}

export function marketNeedKey(need: string): string {
  return need.trim().replace(/\s*(?:位|身份)$/, '');
}

export function getMarketNeedLabel(need: string): string {
  const key = marketNeedKey(need);
  return NEED_LABELS[key] ?? need;
}

// Avoid confusing the in-game position with a free agent on the amateur path.
export const amateurRoleLabel = (role: TeammateRole) => role === 'Lurker' ? '游走位' : getMarketNeedLabel(role);

export function amateurSample(review: AmateurInvitation) {
  return `${amateurRoleLabel(review.role)} · ${review.matches} 场 · Rating ${review.rating.toFixed(2)}`;
}

export function offerLockedByEntry(player: Pick<Player, 'amateur' | 'pendingMatch' | 'pendingOffer'>) {
  return !!(player.pendingMatch && (player.amateur || player.pendingOffer?.amateurInvite));
}

export function marketHint(summary: NonNullable<ClubApplicationSummary['runtimeSummary']>): string {
  // The form badge and translated recruitment chips already carry these two parts.
  const details = summary.hint.split(' · ').filter((text) =>
    text && !text.startsWith('正在寻找') && !text.startsWith('近期状态') && text !== '运行稳定',
  );
  return [STYLE_LABELS[summary.rosterStyle], ...details].join(' · ');
}

export function matchesMarketNeed(player: MarketPlayer, need: string): boolean {
  const key = marketNeedKey(need);
  const identity = player.visibleTeamIdentity;
  if ((player.activeRole ?? player.preferredRole) === key || identity === key) return true;
  if (identity === 'star-caller' && key === 'star') return true;
  return (identity === 'caller' || identity === 'star-caller') && (key === 'caller' || key === 'IGL');
}

function recommendationScore(player: MarketPlayer, club: ClubApplicationSummary): number {
  const summary = club.runtimeSummary;
  let score = getMarketStatus(summary) === 'hot' ? 30 : 0;
  if (summary?.needs.some((need) => matchesMarketNeed(player, need))) score += 25;
  if (TIER_ORDER[club.tier] >= TIER_ORDER[player.team?.tier ?? 'youth']) score += 12;
  if ((player.fame ?? 0) >= (club.requiredFame ?? 0)) score += 6;
  if ((summary?.clubTrust ?? 0) >= 70) score += 4;
  if (summary?.storylines.length) score += 2;
  return score;
}

export function marketOptions(clubs: ClubApplicationSummary[], ownClubId?: string) {
  const listed = clubs.filter((club) => !club.isRival && club.id !== ownClubId);
  return {
    listed,
    regions: [...new Set(listed.map((club) => club.region))],
    needs: [...new Set(listed.flatMap((club) => club.runtimeSummary?.needs ?? []).map(marketNeedKey))],
  };
}

interface MarketFilters {
  search?: string;
  tiers?: ClubTier[];
  regions?: string[];
  statuses?: MarketStatus[];
  needs?: string[];
  sort?: MarketSort;
}

export function filterClubMarket(
  clubs: ClubApplicationSummary[],
  player: MarketPlayer,
  { search = '', tiers = [], regions = [], statuses = [], needs = [], sort = 'recommended' }: MarketFilters,
) {
  const query = search.trim().toLowerCase();
  return clubs.filter((club) => {
    const summary = club.runtimeSummary;
    if (tiers.length && !tiers.includes(club.tier)) return false;
    if (regions.length && !regions.includes(club.region)) return false;
    if (statuses.length && !statuses.includes(getMarketStatus(summary))) return false;
    const clubNeeds = summary?.needs ?? [];
    if (needs.length && !clubNeeds.some((need) => needs.includes(marketNeedKey(need)))) return false;
    return !query || [club.name, club.tag, club.region, TIER_LABELS[club.tier], ...clubNeeds, ...clubNeeds.map(getMarketNeedLabel)]
      .some((text) => text.toLowerCase().includes(query));
  }).map((club) => {
    const application = clubCanApply(player, club);
    const score = recommendationScore(player, club);
    const applied = player.pendingApplication?.clubId === club.id;
    return { club, application, score, applied, recommended: application.eligible && score >= 30 };
  }).sort((a, b) => {
    const salaryDiff = b.club.baseSalary - a.club.baseSalary;
    const tierDiff = TIER_ORDER[b.club.tier] - TIER_ORDER[a.club.tier];
    const byName = a.club.name.localeCompare(b.club.name, 'zh-CN');
    if (sort === 'salary-desc') return salaryDiff || byName;
    if (sort === 'salary-asc') return -salaryDiff || byName;
    if (sort === 'tier-desc') return tierDiff || salaryDiff || byName;
    return Number(b.applied) - Number(a.applied)
      || Number(b.application.eligible) - Number(a.application.eligible)
      || b.score - a.score || tierDiff || salaryDiff || byName;
  });
}

export type MarketEntry = ReturnType<typeof filterClubMarket>[number];

export function pendingApplicationText(player: Pick<Player, 'pendingApplication' | 'round' | 'legacySeasons'>): string | null {
  const application = player.pendingApplication;
  if (!application) return null;
  const remaining = application.responseRound - player.round;
  const delay = remaining > 0 ? `预计 ${roundDate(application.responseRound + 1, false, player)} 收到回复` : '请留意接下来的战队事件';
  return `已向${application.clubName}投递简历，${delay}。`;
}

export function applicationBlockReason(
  player: Pick<Player, 'pendingApplication' | 'pendingOffer' | 'team' | 'tags' | 'restRounds' | 'pendingMatch' | 'actionPoints' | 'amateur'>,
  entry: MarketEntry,
  enabled: boolean,
): string | null {
  if (entry.applied) return '已投递，等待回复';
  if (!entry.application.eligible) return entry.application.reason ?? '未达标';
  if (player.pendingApplication) return '已有申请待回复';
  if (player.pendingOffer) return offerLockedByEntry(player) ? '赛后答复邀请' : '请先处理入队邀请';
  if (player.team) return '需先离队';
  if (player.tags.includes('transfer-ban')) return '转会禁令生效中';
  if (player.restRounds > 0) return '休养中';
  if (player.pendingMatch) return '赛事进行中';
  if (!enabled) return '行动阶段可投递';
  if ((player.actionPoints ?? 0) < 25) return 'AP 不足';
  return null;
}
