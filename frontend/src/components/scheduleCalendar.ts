import { addPlans, calendarYear, dateLabel, shortDate } from '../../../shared/calendar';
import type { CalendarBlockInsight, TournamentInstanceStatus, TournamentTeamEntry } from '../lib/types';

export const INSTANCE_STATUS: Record<TournamentInstanceStatus, string> = {
  registered: '已报名',
  locked: '名单已锁定',
  drawn: '已抽签',
  'in-progress': '进行中',
  completed: '已结束',
};

export const ENTRY_SOURCE: Record<TournamentTeamEntry['source'], string> = {
  player: '玩家参赛',
  vrs: 'VRS 排名',
  qualifier: '预选赛',
  invite: '直接邀请',
  wildcard: '外卡',
  local: '本地名额',
  regional: '地区名额',
};

const TIER_LABELS: Record<string, string> = {
  c: 'C 级',
  b: 'B 级',
  a: 'A 级',
  's-open': 'S 级公开预选',
  's-closed': 'S 级封闭预选',
  's-qualifier': 'S 级预选',
  's-main': 'S 级正赛',
  's-class': 'S 级',
  major: 'Major',
};

export function scheduleTier(tier: string): string {
  return TIER_LABELS[tier] ?? tier.replace(/ 级赛事$/, ' 级');
}

export function qualificationLabel(slot: string): string {
  if (slot === 'b-seed') return 'B 级种子资格';
  const match = /^(a|s|iem|blast|pgl|major)-(open|closed|main)$/.exec(slot);
  if (!match) return '赛事资格';
  const brand = match[1] === 'major' ? 'Major' : match[1]!.toUpperCase();
  const stage = match[2] === 'main' ? '正赛资格' : match[2] === 'open' ? '公开预选门票' : '封闭预选门票';
  return `${brand}${brand.length === 1 ? ' 级' : ' '}${stage}`;
}

// Historical seasons need a readable fallback when the yearly catalog no longer includes the event.
export function tournamentFallback(id: string, season: number): string {
  const match = /^y(\d+)-(.+)-\d+$/.exec(id);
  const tier = match && TIER_LABELS[match[2]!];
  return `${calendarYear(Number(match?.[1] ?? season))} 年${tier ? ` · ${tier}` : ''}赛事`;
}

export function addWeeks(year: number, week: number, offset: number) {
  return addPlans(year, week, offset);
}

// POST /signup schedules the first match two weeks after the window, even for early entries.
export function signupTiming(year: number, week: number, day = 1, firstDay = 1) {
  const match = addWeeks(year, week, 2);
  const first = match.year !== year ? dateLabel(match.year, match.week, firstDay) : shortDate(match.year, match.week, firstDay);
  return `${shortDate(year, week, day)}至${shortDate(year, week, 7)}报名 · ${first}首战`;
}

interface SignupControl {
  status: string;
  label?: '报名' | '预报名';
}

export function signupControl(
  block: CalendarBlockInsight,
  pendingId: string | undefined,
  canAct: boolean,
): SignupControl {
  if (block.kind !== 'opportunity') return { status: block.status };
  if (pendingId && block.tournamentId === pendingId) return { status: '已报名' };
  const action = block.action === 'signup' || block.action === 'preregister';
  // The engine may still report an eligible future window while another event occupies the slot.
  if (!action && block.tone !== 'available') return { status: block.status };
  if (pendingId) return { status: '已有赛程' };
  if (!canAct) return { status: '仅行动阶段可报' };
  if (!action || !block.tournamentId) return { status: '暂不可报名' };
  const label = block.action === 'preregister' ? '预报名' : '报名';
  return { status: `可${label}`, label };
}
