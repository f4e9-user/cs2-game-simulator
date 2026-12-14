const CAPPED_DESCRIPTIONS: Record<string, string> = {
  'action-ranked-grind': '成功可提高手感，赛后开启「实战问题」',
  'action-structured-training': '成功后，本周下次打天梯更不容易上头',
  'action-fitness': '成功后，本周下次天梯或系统训练少增疲劳',
  'action-mental-training': '不再提升心态，仍会增加压力和疲劳',
  'structured-mind': '降低上头风险',
  'practical-problems': '减少新增压力',
};

export function trainingGrowth(spent: number | undefined, cap: number) {
  const remaining = Math.max(0, cap - (spent ?? 0));
  const available = remaining < 0.01 ? '不足 0.01' : Number(remaining.toFixed(2));
  return {
    label: remaining === 0 ? `生涯成长已满（${cap} 点）` : `生涯成长剩余 ${available} / ${cap} 点`,
    describe(id: string, fallback: string) {
      return remaining === 0 ? CAPPED_DESCRIPTIONS[id] ?? fallback : fallback;
    },
  };
}
