import type { Player, RulesMeta, Stage } from './types';
import { offerLockedByEntry } from './clubApplication';

export interface ActionMeta {
  id: string;
  label: string;
  description: string;
  apCost: number;
  category: 'growth' | 'recovery' | 'income';
  comboConsumes?: Array<{
    id: string;
    label: string;
    summary: string;
  }>;
}

export const ACTIONS = [
  {
    id: 'action-ranked-grind',
    label: '打天梯',
    description: '打 5 场积分赛，磨练手感和敏捷',
    apCost: 30,
    category: 'growth',
    comboConsumes: [
      { id: 'structured-mind', label: '结构化思路', summary: '敏捷成长提高，心态波动风险降低' },
      { id: 'flow-ready', label: '心流准备', summary: '压力和心态波动风险降低' },
      { id: 'body-activated', label: '身体激活', summary: '疲劳增长降低' },
      { id: 'body-reset', label: '身体清空', summary: '找回手感，疲劳增长降低' },
    ],
  },
  {
    id: 'action-structured-training',
    label: '系统训练',
    description: '战术训练，智力成长',
    apCost: 30,
    category: 'growth',
    comboConsumes: [
      { id: 'practical-problems', label: '实战问题', summary: '智力成长提高，压力增长降低' },
      { id: 'body-activated', label: '身体激活', summary: '疲劳增长降低' },
    ],
  },
  {
    id: 'action-rest-day',
    label: '休息一天',
    description: '缓解疲劳和心态波动，手感微降',
    apCost: 30,
    category: 'recovery',
    comboConsumes: [
      { id: 'overdrawn', label: '透支感', summary: '额外恢复疲劳和压力' },
    ],
  },
  {
    id: 'action-fitness',
    label: '健身锻炼',
    description: '增强体能，增加疲劳',
    apCost: 30,
    category: 'growth',
  },
  {
    id: 'action-meditation',
    label: '冥想静心',
    description: '快速缓解疲劳与压力',
    apCost: 15,
    category: 'recovery',
    comboConsumes: [
      { id: 'overdrawn', label: '透支感', summary: '额外恢复疲劳和压力' },
    ],
  },
  {
    id: 'action-mental-training',
    label: '心理训练',
    description: '专项心理强化，心态成长，但会积累压力',
    apCost: 30,
    category: 'growth',
    comboConsumes: [
      { id: 'flow-ready', label: '心流准备', summary: '压力和心态波动风险降低' },
    ],
  },
  {
    id: 'action-vacation',
    label: '度假断网',
    description: '大幅恢复，成功时平复心态，手感生疏',
    apCost: 50,
    category: 'recovery',
  },
  {
    id: 'action-boosting',
    label: '代练接单',
    description: '高强度代练，用枪法换现金',
    apCost: 35,
    category: 'income',
  },
  {
    id: 'action-coaching',
    label: '陪玩指导',
    description: '指导新人，稳定收入',
    apCost: 30,
    category: 'income',
  },
  {
    id: 'action-net-cafe',
    label: '网吧打工',
    description: '网吧值班，体力换钱',
    apCost: 35,
    category: 'income',
  },
] satisfies ActionMeta[];

const STAGE_ORDER: Stage[] = ['rookie', 'youth', 'second', 'pro', 'retired'];
export const ACTION_STAGE_REQUIREMENTS: Record<string, Stage> = {
  'action-boosting': 'youth',
  'action-coaching': 'youth',
};

export function stageIndex(stage: Stage): number {
  return STAGE_ORDER.indexOf(stage);
}

export const RECOVERY_ACTION_IDS = new Set(['action-rest-day', 'action-meditation', 'action-vacation']);

export const CATEGORY_LABELS: Record<ActionMeta['category'], string> = {
  growth: '训练',
  recovery: '恢复',
  income: '兼职',
};

export const TEAM_TRAINING_FOCUS_OPTIONS = [
  { id: 'firepower', label: '枪法压迫' },
  { id: 'tactics', label: '战术执行' },
  { id: 'defense', label: '防守纪律' },
  { id: 'mental', label: '心态稳定' },
] as const;

export const trainingPresets = [
  { label: '均衡训练', steps: ['action-ranked-grind', 'action-structured-training', 'action-rest-day'] },
  { label: '天梯冲分', steps: ['action-ranked-grind', 'action-ranked-grind', 'action-rest-day'] },
  { label: '赛前调整', steps: ['action-rest-day', 'action-meditation', 'action-ranked-grind'] },
  { label: '体能恢复', steps: ['action-vacation', 'action-meditation'] },
  { label: '兼职兼训', steps: ['action-net-cafe', 'action-rest-day', 'action-structured-training'] },
];

export function describeStep(id: string) {
  const action = ACTIONS.find(a => a.id === id);
  if (action) return action;
  if (id === 'team-meeting') return { label: '战术会议', apCost: 30 };
  if (id === 'locker-room-talk') return { label: '安抚更衣室', apCost: 25 };
  const focus = TEAM_TRAINING_FOCUS_OPTIONS.find(o => id === 'team-training-focus:' + o.id);
  return focus ? { label: focus.label, apCost: 20 } : undefined;
}

export function availableActions(player: Pick<Player, 'stage'>) {
  return ACTIONS.filter(a => {
    const required = ACTION_STAGE_REQUIREMENTS[a.id];
    return !required || stageIndex(player.stage) >= stageIndex(required);
  });
}

// Evaluate each step against the latest committed player, even after a successful roll.
export function planBlock(player: Player, id: string, limits: RulesMeta['insightRisk']) {
  if (player.restRounds > 0) return '正在休养';
  if (player.pendingMatch?.resolveYear === player.year && player.pendingMatch.resolveWeek === player.week) return '本周有正式比赛';
  if ((player.pendingOffer && !offerLockedByEntry(player)) || player.forceNextEvent) return '有待处理的事件';
  const step = describeStep(id);
  if (!step) return '行动已变更，请重新安排';
  if (step.apCost > player.actionPoints) return '剩余行动点不足';
  if (!id.startsWith('action-') && !player.team) return '已不在队内';
  const required = ACTION_STAGE_REQUIREMENTS[id];
  if (required && stageIndex(player.stage) < stageIndex(required)) return '需要先进入青训';
  if (RECOVERY_ACTION_IDS.has(id)) return '';
  if (player.tags.some(t => ['injured', 'minor-injury-risk', 'injury-warning', 'injury-limited', 'forced-rest'].includes(t))) return '有伤病风险，先恢复再训练';
  if (player.volatile.fatigue >= limits.fatigueWarning || player.stress >= limits.mediumStress) return '疲劳或压力偏高，请先恢复';
  return '';
}
