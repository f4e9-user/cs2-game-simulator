import type { Player, TeammateRole } from './game.js';
import { economyOf } from './economy.js';
import { formatMoney } from './currency.js';

export type ContractKind = 'standard' | 'guarantee' | 'contender' | 'core' | 'veteran' | 'commercial';
export interface ContractTerms {
  kind: ContractKind;
  label: string;
  monthlySalary: number;
  appearance: number;
  majorBonus: number;
  commercialBonus?: number;
  detail: string;
  signedRound: number;
  expiresRound: number;
}

export interface MemberReport {
  id: string;
  name: string;
  rating?: number;
  played: number;
  score: number;
  verdict: string;
}

export interface ManagementState {
  clubId?: string;
  contract?: ContractTerms;
  offers?: ContractTerms[];
  offerRound?: number;
  /** Private inputs in the server save. Project only the resulting quote to the player. */
  budget?: { range: number[]; capital: number };
  renewalEstimate?: number;
  bonusWindow: number;
  bonusCount: number;
  bonusPaid: number;
  lastBusiness?: number;
  lastAction?: number;
  lastSettlement?: number;
  missedGoals: number;
  watchSince?: number;
  reviewPending?: string;
  repeatFailure?: boolean;
  previousBench?: number;
  rotation?: { untilRound: number; scrims: number };
  restedWeeks: number;
  recommendation?: { id: string; round: number };
  matches: { round: number; won: boolean; ratings: Record<string, number> }[];
  log: string[];
}

export const MANAGEMENT_ACTIONS = {
  talk: { label: '单独谈心', ap: 15, detail: '了解队友的想法，提高默契，缓解自己的压力。' },
  duo: { label: '双排磨合', ap: 30, detail: '提高默契与手感，增加疲劳。' },
  recommend: { label: '向教练举荐', ap: 20, detail: '接下来 12 周，评估时为这位队友争取 6 分。每次只能支持一人。' },
  scrim: { label: '参加训练赛', ap: 35, detail: '完成两场即可提前回到首发，不计正式战绩和出场奖。' },
  watch: { label: '观看比赛', ap: 15, detail: '和教练复盘，提升信任，减轻心态波动。' },
  train: { label: '自由训练', ap: 25, detail: '找回手感，增加少量疲劳。' },
  vacation: { label: '短途度假', ap: 25, detail: '缓解压力和疲劳，复评日期不变。' },
  tryout: { label: '争取试训', ap: 35, detail: '向其他队伍展示近况，表现得到认可可获正式报价。' },
} as const;

export type ManagementCommand =
  | { type: 'contract'; round: number; kind: ContractKind }
  | { type: 'talk' | 'duo' | 'recommend'; round: number; teammateId: string }
  | { type: 'scrim' | 'watch' | 'train' | 'vacation' | 'tryout'; round: number };

export function isProfessional(player: Player): boolean {
  return player.team?.tier === 'pro' || player.team?.tier === 'top';
}

// Quotes can span multiple clubs. Only settled, official series feed the
// economy ledger. Give the last season twice the weight of the one before.
export function recentForm(p: Player) {
  const recent = economyOf(p).recent.filter((m) =>
    m.round > p.round - 96 && m.round <= p.round && Number.isFinite(m.rating));
  let sum = 0;
  let weight = 0;
  for (const m of recent) {
    const w = m.round > p.round - 48 ? 2 : 1;
    sum += m.rating * w;
    weight += w;
  }
  return { recent, rating: weight ? sum / weight : undefined };
}

// The quoted monthly amount is the guaranteed base. A 150K headline budget
// supports 110K of fixed pay. Neither the last salary nor heat compounds it.
export function guaranteedQuote(p: Player, range: readonly number[], capital: number): number {
  const { recent, rating = 0.95 } = recentForm(p);
  const wins = recent.filter((m) => m.won).length / Math.max(1, recent.length);
  const teamRole = p.activeRole === 'Support' || p.activeRole === 'IGL';
  const impact = Math.min(1, Math.max(0, (rating - 0.65) / 0.65));
  const form = teamRole ? impact * 0.55 + wins * 0.45 : impact * 0.8 + wins * 0.2;
  const availability = p.team?.teamStatus === 'rotation' ? 0.91 : p.team?.teamStatus === 'trial' ? 0.84 : 1;
  const fit = Math.min(1, form * 0.6 + Math.min(1, p.fame / 85) * 0.18 +
    Math.min(1, recent.length / 20) * 0.12 + (p.teamTrust ?? 50) / 1000);
  const strong = recent.filter((m) => m.strong);
  const premium = strong.length >= 5 && strong.some((m) => m.title) && p.fame >= 80 ? 1.08 : 1;
  const marketFit = fit * (0.55 + 0.45 * Math.min(1, strong.length / 12));
  const poorForm = Math.max(0, (teamRole ? 0.9 : 1) - rating);
  const correction = 1 - Math.min(0.3, poorForm * 0.75) * Math.min(1, recent.length / 6);
  const market = (range[0]! + (range[1]! - range[0]!) * marketFit) * capital;
  return Math.max(1, Math.round(market * 11 / 15 * availability * premium * correction));
}

export function contractOptions(p: Player, signedRound: number, legacy = false): ContractTerms[] {
  if (!p.team) return [];
  const base = p.salaryTracker?.originalMonthlySalary ?? p.team.monthlySalary;
  const scaled = (parts: number) => Math.max(1, Math.round(base * parts / 11));
  const dates = { signedRound, expiresRound: signedRound + 48 };
  if (legacy || !isProfessional(p)) return [{
    kind: 'standard', label: '固定薪资约', monthlySalary: base, appearance: 0, majorBonus: 0,
    detail: '按原约每四周发薪，合同到期再谈续约。', ...dates,
  }];
  const options: ContractTerms[] = [
    { kind: 'guarantee', label: '保障约', monthlySalary: base, appearance: scaled(1), majorBonus: scaled(5),
      detail: '轮换期间保留底薪，正式赛另付出场奖。', ...dates },
    { kind: 'contender', label: '冲冠约', monthlySalary: scaled(8), appearance: scaled(2), majorBonus: scaled(25),
      detail: '降低底薪，换取更高出场奖和 Major 冠军奖。', ...dates },
  ];
  const { recent, rating } = recentForm(p);
  if (recent.length >= 6 && (rating ?? 0) >= 1.15 && recent.filter((m) => m.strong).length >= 3) {
    options.push({ kind: 'core', label: '核心约', monthlySalary: scaled(12), appearance: scaled(1.2),
      majorBonus: scaled(12), detail: '担任核心，管理层评估时个人要求提高 6 分。', ...dates });
  }
  if (p.age >= 27 || p.stats.experience >= 15) {
    options.push({ kind: 'veteran', label: '老将约', monthlySalary: scaled(12), appearance: 0,
      majorBonus: scaled(3), detail: '提高固定底薪，取消出场奖，和队友双排时默契额外提高。', ...dates });
  }
  if (economyOf(p).heat >= 50) {
    const commercialBonus = scaled(3);
    options.push({ kind: 'commercial', label: '商业约', monthlySalary: scaled(10), appearance: scaled(0.5),
      majorBonus: scaled(5), commercialBonus, detail:
      `每期完成品牌活动或直播另奖 ${formatMoney(commercialBonus)}，需额外承担 3 点压力。`, ...dates });
  }
  return options;
}

// One report per active member, using the same recent fixtures for everyone.
// A newly promoted replacement never inherits the outgoing player's rating.
export function memberReports(p: Player): MemberReport[] {
  if (!p.team) return [];
  const m = p.management;
  const matches = (m?.matches ?? []).filter((row) => row.round > p.round - 48).slice(-12);
  const report = (id: string, name: string, role: TeammateRole | null, trust: number): MemberReport => {
    const played = matches.filter((row) => Number.isFinite(row.ratings[id]));
    const rating = played.length ? played.reduce((sum, row) => sum + row.ratings[id]!, 0) / played.length : undefined;
    const teamRole = role === 'Support' || role === 'IGL';
    const wins = played.filter((row) => row.won).length / Math.max(1, played.length);
    const adjustment = teamRole ? 4 + (wins - 0.5) * 12 : 0;
    const backed = m?.recommendation?.id === id && p.round < m.recommendation.round + 12 ? 6 : 0;
    const core = id === 'player' && m?.contract?.kind === 'core' ? 6 : 0;
    const score = Math.max(0, Math.min(100, Math.round(60 + ((rating ?? 1) - 1) * 95 +
      (trust - 50) * 0.15 + adjustment + backed - core)));
    const verdict = played.length < 3 ? '观察中' : score < 46 ? '轮换风险' : score >= 70 ? '表现突出' : '稳定';
    return { id, name, rating, played: played.length, score, verdict: verdict + (backed ? ' · 已举荐' : '') };
  };
  return [
    report('player', p.name, p.activeRole ?? p.preferredRole, p.teamTrust ?? 50),
    ...(p.roster ?? []).map((tm) => report(tm.id, tm.name, tm.role, tm.chemistry ?? 50)),
  ];
}

export function managementView(p: Player) {
  const state = p.management?.clubId === p.team?.clubId ? p.management : undefined;
  const { rating, recent } = recentForm(p);
  const budget = state?.budget;
  const contract = state?.contract ?? contractOptions(p, p.team?.joinedRound ?? p.round, true)[0];
  const used = state?.lastAction === p.round;
  const matchWeek = p.pendingMatch?.resolveYear === p.year && p.pendingMatch.resolveWeek === p.week;
  const reason = !p.team ? '尚未签约' : p.restRounds > 0 ? '伤停期间暂停安排' :
    matchWeek ? '比赛周暂停安排' : used ? '本周已安排' : '';
  return {
    contract, offers: state?.offers ?? [], rating, sample: recent.length,
    forecast: budget && isProfessional(p) ? guaranteedQuote(p, budget.range, budget.capital)
      : state?.renewalEstimate ?? contract?.monthlySalary ?? 0,
    reports: memberReports(p), log: p.management?.log ?? [], missedGoals: state?.missedGoals ?? 0,
    rotation: state?.rotation, used, reason, bonusCount: state?.bonusCount ?? 0, bonusPaid: state?.bonusPaid ?? 0,
  };
}
