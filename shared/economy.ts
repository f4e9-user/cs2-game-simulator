import { PLANS_PER_YEAR, roundPoint } from './calendar.js';
import type { Player } from './game.js';

export interface WeekAccount {
  round: number;
  opening: number;
  closing: number;
  pay: number;
  bonus: number;
  prize: number;
  rent: number;
  housing: number;
  media: number;
  investment: number;
  services: number;
  property?: number;
  borrowing?: number;
  other: number;
}
export interface EconomyState {
  heat: number;
  periodStart: number;
  exposure: number;
  publicEvents: number;
  publicityTotal?: number;
  lastPeriod?: { previous: number; exposure: number; current: number };
  lastBusiness?: number;
  lastProject?: number;
  commercialCount: number;
  broadcasts: number;
  study: number;
  camp?: number;
  campUntil?: number;
  family: number;
  accounts: WeekAccount[];
  opening: number;
  pending?: Partial<
    Pick<
      WeekAccount,
      'property' | 'borrowing' | 'services' | 'media' | 'investment' | 'prize' | 'pay' | 'bonus'
    >
  >;
  latest?: string;
  recent: Array<{ round: number; rating: number; won: boolean; strong: boolean; title: boolean }>;
}
export type BusinessAction = 'stream' | 'brand' | 'family' | 'study' | 'camp';
export type EconomyCommand = { action: BusinessAction; round: number };
export function economyOf(p: Player): EconomyState {
  if (p.economy) return p.economy;
  const heat = Math.min(60, Math.round(p.fame * 0.6));
  return {
    heat,
    periodStart: heat,
    exposure: 0,
    publicEvents: 0,
    commercialCount: 0,
    broadcasts: 0,
    family: 0,
    study: 0,
    accounts: [],
    recent: [],
    opening: p.stats.money,
  };
}
export const periodAt = (round: number) => Math.floor(round / 4);
export function careerStyle(p: Player) {
  const e = economyOf(p);
  const { year, week } = roundPoint(p.round + 1, p);
  const seasons = Math.max(1, year - 1 + (week - 1) / PLANS_PER_YEAR);
  if (p.round < 24) return '探索中';
  const activity = (e.commercialCount + e.broadcasts + (e.publicityTotal ?? 0)) / seasons;
  return activity >= 7 ? '商业明星型' : activity >= 3 ? '平衡发展型' : '专注竞技型';
}
export function businessOptions(p: Player) {
  const e = economyOf(p);
  const brand = ['涟漪音频', '流光显示', '远行运动', '余白科技'][periodAt(p.round) % 4]!;
  const busy =
    p.restRounds > 0 || (p.pendingMatch?.resolveYear === p.year && p.pendingMatch?.resolveWeek === p.week);
  const done = e.lastBusiness != null && periodAt(e.lastBusiness) === periodAt(p.round);
  const reason = busy ? '比赛或休养周暂停商务' : done ? '本期已安排商务' : '';
  const commitment =
    e.lastProject != null && roundPoint(e.lastProject + 1, p).year === roundPoint(p.round + 1, p).year ? '本季已有安排' : '';
  const fee = Math.round((6 + e.heat * 0.15) * (p.tags.includes('has-agent') ? 1.1 : 1));
  return {
    brand: {
      title: brand + ' · 品牌活动',
      cash: fee,
      ap: 30,
      stress: 8,
      exposure: 6,
      reason: reason || (e.heat < 30 ? '热度达到 30 可接邀约' : ''),
      detail: '占用一次商务机会，不增加竞技声望。',
    },
    stream: {
      title: '直播复盘',
      cash: 2 + Math.floor(e.heat / 10),
      ap: 30,
      stress: 4,
      exposure: 4,
      reason,
      detail: '分享比赛心得，培养自己的观众。',
    },
    camp: {
      title: '跨赛区集训',
      cash: -180,
      ap: 60,
      stress: 8,
      exposure: 0,
      reason:
        commitment ||
        (p.stage !== 'pro' || !p.development
          ? '进入职业阶段后开放'
          : busy
            ? '比赛或休养周不能出发'
            : (p.life?.overseasUntil ?? 0) > p.round
              ? '海外驻训仍在进行中'
              : (e.campUntil ?? 0) > p.round
              ? '集训仍在进行中'
              : ''),
      detail:
        '含本周共 12 周，基础训练收益提高 12%，外语每周 +1。比赛和休养照常占用时间，接近个人极限时提升有限。',
    },
    study: {
      title: '进修课程',
      cash: -60,
      ap: 0,
      stress: 0,
      exposure: 0,
      reason: commitment,
      detail: '外语熟练度提高 8 点，留下退役后的进修经历。',
    },
    family: {
      title: '支持家人',
      cash: -80,
      ap: 0,
      stress: -6,
      exposure: 0,
      reason: commitment,
      detail: '缓解压力，留下与家人一起生活的回忆。',
    },
  };
}

// Planning estimate only. Reserve outstanding debt, never count unsold holdings.
// Use a minimum when an empty wallet could not pay the full weekly rent.
export function livingBudget(p: Player) {
  const debt =
    (p.loans ?? [])
      .filter((l) => !l.paid && !l.defaulted)
      .reduce((n, l) => n + Math.floor(l.remainingPrincipal * (1 + l.interestRate)), 0) +
    (p.housing?.assets?.mortgagePrincipal ?? 0);
  const cash = Math.max(0, p.stats.money - debt);
  const last = p.housing?.lastCost;
  const weekly = Math.max(last?.rent ? 0 : 2, -(last?.net ?? -2));
  return { debt, cash, weekly };
}

export function contractRunway(p: Player) {
  const { weekly, cash } = livingBudget(p);
  if (!weekly) return '按上周收支，房租收入足以抵消日常开支。';
  return `若暂时没有工资，预留债务后，现金约够生活 ${Math.floor(cash / weekly)} 周。未计续聘和投资变现。`;
}
