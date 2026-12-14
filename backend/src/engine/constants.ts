import { PLANS_PER_YEAR, seasonStart } from '../../../shared/calendar.js';
import type { Stage, StatKey, Stats } from '../types.js';

export const STAT_KEYS: StatKey[] = [
  'intelligence',
  'agility',
  'experience',
  'money',
  'mentality',
  'constitution',
];

// 核心成长属性 key（experience 是履历属性，money 单独处理）
export const CORE_STAT_KEYS: StatKey[] = [
  'intelligence',
  'agility',
  'mentality',
  'constitution',
];

export const ALLOCATABLE_STAT_KEYS: StatKey[] = CORE_STAT_KEYS;

export const STAT_LABELS: Record<StatKey, string> = {
  intelligence: '智力',
  agility: '敏捷',
  experience: '经验',
  money: '资金',
  mentality: '心态',
  constitution: '体能',
};

export const STAGE_ORDER: Stage[] = [
  'rookie',
  'youth',
  'second',
  'pro',
  'retired',
];

export const STAGE_LABELS: Record<Stage, string> = {
  rookie: '路人新人',
  youth: '青训',
  second: '半职业',
  pro: '职业',
  retired: '退役',
};

export const BASE_STATS: Stats = {
  intelligence: 0,
  agility: 0,
  experience: 0,
  money: 0,
  mentality: 0,
  constitution: 0, // 基础体能底线：所有人都有基本的身体素质，不花属性点
};

export const POINT_POOL = 10;
export const OPENING_STAT_INVEST_MAX = 8;
export const PER_STAT_MAX = 12;
export const STAT_MIN = 0;
export const STAT_MAX = 20;
// Funds are in K. Leave room for 12 seasons of monthly pro salaries and bonuses.
export { MONEY_MAX } from '../../../shared/currency.js';
export const ACTION_POINT_MAX = 100;

// ── 成长系统 ──────────────────────────────────────────────────
// 生涯总成长上限（money 和 experience 不计入）
export const GROWTH_CAP = 30;
export const EXPERIENCE_SOFT_CAP = 20;
export const CAREER_TIME_EXPERIENCE_RAW = 0.08;

// 队友成长上限（低于玩家的 30，队友成长空间略小）
export const TEAMMATE_GROWTH_CAP = 20;

export const INSIGHT_RISK_THRESHOLDS = {
  highStress: 85,
  mediumStress: 65,
  fatigueWarning: 70,
  fatigueDanger: 90,
  lowMoney: 5,
  lowTeamTrust: 25,
  lossStreak: 2,
  lowActionPoints: 30,
} as const;

export const INJURY_RISK_THRESHOLDS = {
  clearFatigue: 45,
  fatigueWarning: 70,
  fatigueHigh: 82,
  constitutionLow: 4,
  constitutionWarning: 6,
  matchLoadBonus: 10,
  mediumStrain: 84,
  highStrain: 96,
  constitutionBias: [
    { max: 2, bias: 20 },
    { max: 4, bias: 15 },
    { max: 6, bias: 10 },
    { max: 8, bias: 5 },
  ],
} as const;

export const RULES_META = {
  pointPool: POINT_POOL,
  openingStatInvestMax: OPENING_STAT_INVEST_MAX,
  perStatMax: PER_STAT_MAX,
  statMax: STAT_MAX,
  actionPointMax: ACTION_POINT_MAX,
  growthCap: GROWTH_CAP,
  teammateGrowthCap: TEAMMATE_GROWTH_CAP,
  coreGrowthStats: CORE_STAT_KEYS,
  insightRisk: INSIGHT_RISK_THRESHOLDS,
  injuryRisk: {
    forcedRestFatigueThreshold: INJURY_RISK_THRESHOLDS.fatigueHigh,
    lowConstitutionThreshold: INJURY_RISK_THRESHOLDS.constitutionLow,
  },
} as const;

// 成长曲线：属性越高，成长越慢
export function growthFactor(level: number): number {
  if (level < 5) return 1.0;
  if (level < 10) return 0.7;
  if (level < 15) return 0.4;
  return 0.15;
}

// 每日行动基础成长范围（由 resolver 在 [min, max] 内随机）
export const DAILY_GROWTH_MIN = 0.1;
export const DAILY_GROWTH_MAX = 0.3;

// 普通叙事事件对 experience 的微小成长（每 1 点旧版 delta → 0.04 增长）
export const EVENT_EXP_GROWTH_PER_DELTA = 0.04;

// ── 状态系统 ──────────────────────────────────────────────────
export const FEEL_MIN = -3;
export const FEEL_MAX = 3; // 手感下限/默认上限（clampFeel 的兜底值）

// ── 手感上限系统（外设升级）─────────────────────────────────────
export const FEEL_CAP_DEFAULT = 3;   // 初始上限
export const FEEL_CAP_MIN     = 2.5; // 被骗后最低能跌到的上限
export const FEEL_CAP_MAX     = 5;   // 最高等级上限

// 外设四档价格（单位：money 点数，×10 = K）: 30K / 60K / 100K / 150K
export const PERIPHERAL_PRICES = [30, 60, 100, 150] as const;
// 外设升级成功概率
export const PERIPHERAL_SUCCESS_CHANCE = 0.70;
export const TILT_MIN = 0;
export const TILT_MAX = 3;
export const FATIGUE_MIN = 0;
export const FATIGUE_MAX = 100;

// ── 压力系统 ──────────────────────────────────────────────────
export const STRESS_MIN = 0;
export const STRESS_MAX = 100;
export const FAME_MIN = 0;
export const FAME_MAX = 100;

// 压力挂满后多少回合崩溃（3 = 撑满三轮再终结）
export const STRESS_GRACE_ROUNDS = 3;

// 心态对每回合压力的被动影响（基于 0-20 心态值）
export function passiveStressFromMentality(mentality: number): number {
  if (mentality >= 14) return -4;
  if (mentality >= 10) return -3;
  if (mentality >= 6) return -2;
  if (mentality <= 2) return 5;
  if (mentality <= 4) return 2;
  return 0;
}

// 疲劳超过阈值时，压力增益被放大
export const FATIGUE_STRESS_THRESHOLD = 70;
export const FATIGUE_STRESS_MULTIPLIER = 1.4;

// 失败时没有显式压力变化的默认压力增量。
export const IMPLICIT_FAILURE_STRESS = 12;

// 破产时心态减损
export const BROKE_MENTALITY_DRAIN = 1;

// 体能对疲劳增量的梯度乘数（仅作用于正值）
export function fatigueMult(constitution: number): number {
  if (constitution >= 15) return 0.30;
  if (constitution >= 11) return 0.55;
  if (constitution >= 7)  return 0.85;
  if (constitution >= 4)  return 1.35;
  return 1.60;
}
// 正向疲劳增量下限
export const FATIGUE_DELTA_FLOOR_ROUTINE = 5; // 日常行动
export const FATIGUE_DELTA_FLOOR_EVENT   = 2; // 随机事件
export const FATIGUE_DELTA_FLOOR_MATCH   = 8; // 正式比赛

// 系列赛（Bo3/Bo5）逐图疲劳折扣：单图不是一场独立比赛的消耗，
// 配合中场休息的回血，避免一个系列赛直接把疲劳焊死在 100。
export const SERIES_MAP_FATIGUE_SCALE = 0.6;

// 强制休养期间每回合保底疲劳恢复：无论是否触发休养事件，
// 强制休养都必须是净恢复，避免「休养却不掉疲劳」的空转。
export const FORCED_REST_RECOVERY = 18;

// 心态对压力增量的梯度乘数（仅作用于正值）
export function stressMult(mentality: number): number {
  if (mentality >= 16) return 0.30;
  if (mentality >= 13) return 0.55;
  if (mentality >= 9)  return 0.85;
  if (mentality >= 5)  return 1.25;
  return 1.60;
}
// 正向压力增量下限
export const STRESS_DELTA_FLOOR_ROUTINE = 3; // 日常行动
export const STRESS_DELTA_FLOOR_EVENT   = 1; // 随机事件

// 体能崩溃（constitution ≤ 这个值 → 强制休养）
export const CONSTITUTION_COLLAPSE = -2;
export const INJURY_REST_ROUNDS = 2;

// ── 游戏周期 ──────────────────────────────────────────────────
export const MAX_ROUNDS = 576; // Preserve the original action budget for saves without development.
export const careerRounds = (player?: Pick<import('../types.js').Player, 'development' | 'legacySeasons'>) =>
  player?.development ? seasonStart(player.development.lastSeason + 1, player) : MAX_ROUNDS;
export const WEEKS_PER_YEAR = PLANS_PER_YEAR;

// ── 名气阈值 ──────────────────────────────────────────────────
export const LEGEND_FAME_THRESHOLD = 70;

// 旧版使用（保留避免引用断裂）
export const STRESS_BREAKDOWN = STRESS_MAX;
export const STRESS_DECAY_THRESHOLD = 6;

// ── 历史遗留（旧版晋级体系，已替换为赛事记录晋级）─────────────
export const STAGE_PROMOTION_EXPERIENCE: Record<Stage, number> = {
  rookie: 6,
  youth: 10,
  second: 14,
  pro: 18,
  retired: 999,
};
