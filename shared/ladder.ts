import { CLUB_TIER_LABELS } from './clubNames.js';
import type { ClubTier, Player } from './game.js';

export type LadderTier = Exclude<ClubTier, 'youth'>;

export const LADDER_START = 1000;
export const LADDER_BATCH = 5;
export const LADDER_FORM = 20;

// Public screening guidelines. Meeting them gets a player in front of an
// analyst, not a contract or a promotion.
export const LADDER_BANDS = [
  { tier: 'semi-pro', label: CLUB_TIER_LABELS['semi-pro'] + '队', elo: 1900, games: 40, sample: 15 },
  { tier: 'pro', label: CLUB_TIER_LABELS.pro + '队', elo: 2400, games: 90, sample: 20 },
  { tier: 'top', label: CLUB_TIER_LABELS.top + '队', elo: 2950, games: 160, sample: 30 },
] as const;

interface Scouting {
  clubId: string;
  orgId: string;
  name: string;
  tier: LadderTier;
  startGames: number;
}

export interface LadderRecord {
  elo: number;
  peak: number;
  games: number;
  wins: number;
  recent: boolean[];
  lastRound: number;
  lastChange: number;
  scouting?: Scouting;
  note?: string;
  reviewAfter?: number;
}

export interface LadderInvitation {
  tier: LadderTier;
  elo: number;
  games: number;
  watched: number;
  orgId: string;
}

export function ladderRestricted(p: Pick<Player, 'tags'>) {
  return p.tags.some(t => ['banned', 'transfer-ban', 'match-fixing', 'cheat'].includes(t));
}

// A first-team announcement brings enough visibility to enter the regular
// circuit. Re-signing never farms fame and never buys points or event tickets.
export function fameAfterLadderSigning(p: Pick<Player, 'fame' | 'everHadTeam'>, tier: LadderTier) {
  const debut = { 'semi-pro': 6, pro: 12, top: 16 };
  return p.everHadTeam ? p.fame : Math.max(p.fame, debut[tier]);
}

export function ladderBand(record: LadderRecord) {
  return LADDER_BANDS.filter(b => record.elo >= b.elo && record.games >= b.games).at(-1);
}

export function ladderStatus(p: Pick<Player, 'ladder' | 'team' | 'pendingApplication' | 'pendingOffer' | 'tags' | 'round'>): string {
  const r = p.ladder;
  if (p.team) return '队内训练照常计分，只有自由选手会收到天梯试训邀请。';
  if (p.pendingOffer) return '已有战队发来邀请，请先答复。';
  if (p.pendingApplication) return '俱乐部正在审核你的申请，期间暂停天梯招募。';
  if (ladderRestricted(p)) return '转会或参赛受限，暂时无法收到试训邀请。';
  if (!r) return '打高分局也有机会直接进一队试训，无需青训或赛事履历。';
  if (r.scouting) {
    const band = LADDER_BANDS.find(b => b.tier === r.scouting!.tier)!;
    const n = Math.max(0, band.sample - (r.games - r.scouting.startGames));
    return `${r.scouting.name} 的分析师正在看你的录像。${n ? '还需 ' + n + ' 场，再由教练组评估。' : '等待教练组评估。'}`;
  }
  if (r.reviewAfter && p.round < r.reviewAfter && r.note) return r.note;
  if (r.elo < LADDER_BANDS[0].elo || r.games < LADDER_BANDS[0].games) {
    return `距三线队观察线还差 ${[
      r.elo < LADDER_BANDS[0].elo ? (LADDER_BANDS[0].elo - r.elo) + ' 分' : '',
      r.games < LADDER_BANDS[0].games ? (LADDER_BANDS[0].games - r.games) + ' 场' : '',
    ].filter(Boolean).join('、')}。`;
  }
  return '已达到分析师观察线。保持活跃，等待有补强需求的战队联系。';
}
