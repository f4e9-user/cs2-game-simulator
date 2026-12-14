// All values here describe observed results or player choices. Talent stays on the server.
export type TrainingSkill = 'agility' | 'intelligence' | 'mentality' | 'constitution';
export type CareerPlan = 'compete' | 'balance' | 'reinvent';
export const PLANS = {
  compete: { name: '争取首发', detail: '正式比赛积累更多经验，每场额外承受 2 点压力。' },
  balance: { name: '兼顾学业与生活', detail: '每周降低 2 点压力，日常基础训练收益减少 10%。' },
  reinvent: { name: '尝试转型', detail: '决策与心态训练收益提高 15%，敏捷训练收益减少 10%。' },
} as const;
export const SPECIALTIES = {
  duel: { name: '个人对抗', detail: '高强度对抗训练，提升比赛中的个人发挥。' },
  calling: { name: '临场指挥', detail: '复盘比赛决策，指挥和辅助位的团队贡献更高。' },
  composure: { name: '大赛心态', detail: '模拟关键局，减轻压力与大赛对表现的影响。' },
  synergy: { name: '团队协作', detail: '练习协同，提升有固定阵容时的团队表现。' },
} as const;
export type Specialty = keyof typeof SPECIALTIES;
export const STAFF = {
  coach: { name: '私人教练', cost: 28, detail: '基础训练和专项练习收益提高 15%。' },
  analyst: { name: '数据分析师', cost: 18, detail: '临场指挥与团队协作的专项进度翻倍。' },
  recovery: { name: '体能康复师', cost: 20, detail: '每周结算额外恢复 4 点疲劳，有助于维持竞技状态。' },
  mental: { name: '心理教练', cost: 16, detail: '每周结算额外缓解 3 点压力。' },
  agent: { name: '经纪人', cost: 24, detail: '新人申请青训队时额外获得 5 点评估分。' },
  language: { name: '语言老师', cost: 12, detail: '每周提高 2 点外语熟练度，跨地区申请青训队更顺利。' },
} as const;
export type StaffRole = keyof typeof STAFF;
export interface DevelopmentReview {
  season: number;
  week: number;
  kind: 'first' | 'match' | 'check' | 'annual';
  title: string;
  observation: string;
  advice: string;
  passion: number;
  record?: { matches: number; wins: number; rating: number };
  decision?: CareerPlan;
}
export interface Development {
  passion: number;
  english: number;
  reviews: DevelopmentReview[];
  memories: string[];
  practice: Record<TrainingSkill, number>;
  progress: Record<TrainingSkill, number>;
  form: Record<Specialty, number>;
  lastDrill?: number;
  assistant?: { role: StaffRole; untilRound: number };
  staff?: { role: StaffRole; untilRound: number };
  plan?: CareerPlan;
  rotationWeeks?: number;
  seasonMatches: number;
  seasonWins: number;
  seasonRating: number;
  careerMatches: number;
  majorMatches: number;
  hardMatches: number;
  careerStart: number;
  lastSeason: number;
}
export type DevelopmentCommand =
  | { type: 'plan'; season: number; plan: CareerPlan }
  | { type: 'drill'; skill: Specialty }
  | { type: 'hire'; role: StaffRole; weeks?: 4 | 12 | 48 };

export function hasStaff(d: Development | undefined, role: StaffRole) {
  return d?.staff?.role === role || d?.assistant?.role === role;
}
