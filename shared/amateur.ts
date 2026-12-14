import type { Player, TeammateRole, WorldPlayer } from './game.js';
import { formatMoney } from './currency.js';

export const AMATEUR_ROLES = ['IGL', 'AWPer', 'Entry', 'Support', 'Lurker'] as const;
export const AMATEUR_WEEKLY = 1;
export const AMATEUR_DUES = 2;
export const AMATEUR_AP = 15;
export const AMATEUR_TALK_AP = 10;
export const AMATEUR_RECRUIT_AP = 10;
export const AMATEUR_RELIEF = 1;
export const amateurFee = (tier: string) => tier === 'c' ? 1 : tier === 'b' ? 2 : 3;
export const AMATEUR_BACKERS = {
  sponsor: { upfront: 3, weekly: 1, duration: 8 },
  owner: { upfront: 8, weekly: 1, duration: 16 },
} as const;

export type AmateurReason = 'family' | 'study' | 'work' | 'poach';
export interface AmateurInvitation {
  tier: 'semi-pro' | 'pro';
  orgId: string;
  squadId: string;
  teamName: string;
  tournamentName: string;
  matches: number;
  rating: number;
  role: TeammateRole;
}

export interface AmateurScout extends AmateurInvitation {
  clubId: string;
  name: string;
  startRound: number;
  reviewRound: number;
}

export const AMATEUR_REASONS = {
  family: '家庭开支', study: '学业压力', work: '工作冲突', poach: '职业队邀请',
} as const;

export interface AmateurNotice {
  id: string;
  memberId: string;
  reason: AmateurReason;
  message: string;
  dueRound: number;
  chance: number;
  offer?: { clubId: string; name: string; orgId?: string };
  leaving?: boolean;
}

export interface AmateurVacancy {
  memberId: string;
  name: string;
  role: TeammateRole;
  reason: AmateurReason;
  round: number;
  destination?: string;
}

// These are pressures, not an extra wallet charged to the player.
export interface AmateurLife {
  occupation: 'study' | 'work';
  financial: number;
  schedule: number;
  duesWaived?: boolean;
  settledUntil?: number;
}

export interface AmateurSquad {
  id: string;
  name: string;
  source: 'created' | 'invited' | 'legacy';
  formedRound: number;
  role: TeammateRole;
  members: WorldPlayer[];
  cohesion: number;
  funds: number;
  matches: number;
  wins: number;
  titles: number;
  contributed: boolean;
  backer?: { kind: 'sponsor' | 'owner'; name: string; untilRound: number; weekly: number };
  retryRound?: number;
  log: string[];
  lives?: Record<string, AmateurLife>;
  notice?: AmateurNotice;
  vacancy?: AmateurVacancy;
  departedNames?: string[];
  nextConcernRound?: number;
  lastWinRound?: number;
  lightPracticeUntil?: number;
  stories?: { nextRound: number; reviewedMatches?: number; followUp?: 'scrim' | 'venue'; untilRound?: number; venueUsed?: boolean };
  recentSeries?: { round: number; rating: number; won: boolean; tier: string }[];
}

export type AmateurCommand = { round: number } & (
  | { action: 'create'; name: string; role: TeammateRole; memberIds: string[] }
  | { action: 'join'; inviteId: string }
  | { action: 'retain' | 'release'; squadId: string; noticeId: string }
  | { action: 'recruit'; squadId: string; memberId: string }
  | { action: 'leave' | 'contribute' | 'sponsor' | 'owner'; squadId: string }
);

export function hasAmateurLineup(p: Pick<Player, 'amateur'>): boolean {
  const a = p.amateur;
  return !!a?.id && !a.vacancy && !!a.name?.trim() && Array.isArray(a.members) && a.members.length === 4 &&
    a.members.every(m => m?.id && m.clubId === a.id && m.status === 'starter' && m.id !== 'player') &&
    new Set(a.members.map(m => m.id)).size === 4 &&
    AMATEUR_ROLES.every(role => a.role === role || a.members.some(m => m.role === role));
}

export function amateurBlock(p: Player, action: AmateurCommand['action']): string | undefined {
  if (p.team || p.stage === 'retired') return '仅限未签约的现役选手';
  const a = p.amateur;
  if (action === 'leave') {
    if (!a) return '没有业余队';
    if (p.pendingMatch) return '阵容已锁定，打完或退赛后才能离队';
    return;
  }
  if (p.restRounds > 0) return '休养结束后再安排';
  if (p.pendingMatch?.resolveYear === p.year && p.pendingMatch.resolveWeek === p.week) return '比赛期间暂停组队事务';
  if (action === 'create' || action === 'join') {
    if (a) return '已有业余队';
    if (p.pendingMatch) return '已有赛事安排';
    if (p.amateurLeftRound === p.round) return '刚离开队伍，下周再组队';
    if (p.stats.money < AMATEUR_DUES) return '需要个人队费 ' + formatMoney(AMATEUR_DUES);
  } else {
    if (!a) return '请先组队';
    if (action === 'retain' || action === 'release') {
      if (!a.notice || a.notice.leaving || a.notice.dueRound <= p.round) return '这次离队意向已处理';
      if (action === 'release') return;
      if (a.notice.reason === 'family' && a.funds < AMATEUR_RELIEF) return '队费不足以提供补助';
      if (p.actionPoints < AMATEUR_TALK_AP) return '需要 ' + AMATEUR_TALK_AP + ' AP';
      return;
    }
    if (action === 'recruit') {
      if (p.pendingMatch) return '报名名单已锁定';
      if (!a.vacancy || a.members.length !== 3) return '没有空缺的位置';
      if (p.actionPoints < AMATEUR_RECRUIT_AP) return '需要 ' + AMATEUR_RECRUIT_AP + ' AP';
      return;
    }
    if (action === 'contribute') {
      if (a.contributed) return '队友已经追加过一次队费';
      if (p.stats.money < 1) return '还需准备 ' + formatMoney(1);
      return;
    }
    if (a.backer) return '当前已有资助';
    if (a.retryRound && a.retryRound > p.round) return `再等 ${a.retryRound - p.round} 周可重新接洽`;
    if (action === 'sponsor' && (!a.matches || (!a.wins && p.fame < 3))) return '至少打过一场，且拿过首胜或声望达到 3';
    if (action === 'owner' && !a.titles && a.wins < 3) return '拿到一个冠军或累计三场胜利';
  }
  if (p.actionPoints < AMATEUR_AP) return '需要 ' + AMATEUR_AP + ' AP';
}

const handles = [
  'Moss', '栗子', '折耳', 'Revo', '阿南', '小午', '墨水', 'Looper', 'Nzr', 'Chip',
  '澄子', '半夏', '阿哲', 'Tin', 'Echo7', '树梢', 'Kite', '宵夜', 'Arlo', '三喜',
  'Walt', '北河', '小柯', 'Mio', '冬青', 'Breeze', 'Sawyer', '凛', '小郁', 'Roff',
];
const names = ['晚班车', '周末有空', '夜跑团', '巷口五人组', '再来一张', 'After Five', '北桥网咖', '满座', 'Late Bus', '青柠汽水'];
const archetypes = ['system-igl', 'star-awper', 'entry-fragger', 'role-player', 'clutch-specialist'] as const;

// Generate the same public shortlist on both sides of the API. Only the
// selected IDs cross the wire. The server builds/validates the actual roster.
export function amateurBoard(sessionId: string, p: Player) {
  const period = Math.floor(p.round / 4);
  const key = sessionId + ':lobby:' + period + (p.amateurLeftRound == null ? '' : ':return:' + p.amateurLeftRound);
  return shortlist(key, p);
}

function shortlist(key: string, p: Player, exclude: string[] = []) {
  let n = 2166136261;
  for (const ch of key) n = Math.imul(n ^ ch.charCodeAt(0), 16777619);
  const next = (max: number) => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return Math.floor(n / 4294967296 * max);
  };
  const pool = handles.filter(h => h.toLowerCase() !== p.name.trim().toLowerCase() && !exclude.includes(h));
  const candidates: WorldPlayer[] = [];
  for (let i = 0; i < 10; i++) {
    const index = i % AMATEUR_ROLES.length;
    const role = AMATEUR_ROLES[index]!;
    const veteran = i >= 5;
    const name = pool.splice(next(pool.length), 1)[0]!;
    const aim = role === 'AWPer' || role === 'Entry';
    candidates.push({
      id: 'mix:' + key + ':' + i, name, region: p.originRegion, role, clubId: '', status: 'free-agent',
      age: (veteran ? 21 : 16) + next(5), archetype: archetypes[index]!,
      stats: { agility: 4 + next(3) + Number(aim) + Number(!veteran),
        intelligence: 4 + next(3) + Number(!aim) + Number(veteran), mentality: 4 + next(4),
        experience: (veteran ? 5 : 1) + next(3), constitution: 4 + next(4) },
      form: next(7) - 3, reputation: 1 + next(5), traits: [],
      personality: (['supportive','strict','grinder','star'] as const)[next(4)]!, joinedRound: 0,
    });
  }
  const role = p.preferredRole ?? p.activeRole ?? AMATEUR_ROLES[next(5)]!;
  const members = AMATEUR_ROLES.filter(r => r !== role).map(r => candidates.filter(m => m.role === r)[next(2)]!);
  const name = names[next(names.length)]!;
  const invite = !p.team && !p.amateur && ((p.ladder?.games ?? 0) >= 5 || p.tournamentParticipations >= 1)
    ? { id: key + ':invite', name, role, members, untilRound: (Math.floor(p.round / 4) + 1) * 4,
      message: `${members[0]!.name}：我们四个一直在一起练，就缺个 ${role}。想一起打下个公开赛吗？路费和训练费大家平摊。` }
    : undefined;
  return { candidates, invite };
}

export function amateurRecruits(p: Player): WorldPlayer[] {
  const team = p.amateur;
  const vacancy = team?.vacancy;
  if (!team || !vacancy) return [];
  const key = team.id + ':opening:' + vacancy.round + ':' + vacancy.role;
  const exclude = [...team.members.map(m => m.name), vacancy.name, ...(team.departedNames ?? [])];
  return shortlist(key, p, exclude).candidates.filter(m => m.role === vacancy.role);
}

export function contributingMembers(team: AmateurSquad) {
  // The one-off collection must not claw back a teammate's family grant.
  const notice = team.notice;
  return team.members.filter(m => !team.lives?.[m.id]?.duesWaived &&
    !(notice?.memberId === m.id && (notice.reason === 'family' || notice.leaving)));
}

export function contributors(team: AmateurSquad) {
  return 1 + contributingMembers(team).length;
}

export function amateurLife(member: WorldPlayer, team?: AmateurSquad): AmateurLife {
  const saved = team?.lives?.[member.id];
  if (saved) return saved;
  let seed = 0;
  for (const char of member.id) seed = (Math.imul(seed, 31) + char.charCodeAt(0)) >>> 0;
  return {
    occupation: member.age <= 18 || (member.age <= 22 && seed % 3 !== 0) ? 'study' : 'work',
    financial: 12 + seed % 33,
    schedule: 10 + (seed >>> 4) % 24,
  };
}
