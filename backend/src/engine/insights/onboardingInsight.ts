import type { Player } from '../../types.js';
import type { OnboardingInsight } from './types.js';

export function buildOnboardingInsight(player: Player): OnboardingInsight | undefined {
  const round = player.round ?? 1;
  if (player.stage !== 'rookie' || round > 5) return undefined;

  if (round <= 1) {
    return {
      mode: 'first_round',
      title: '起步时先了解行动点',
      message: '每周 AP 决定你能做多少事。不要把所有 AP 都花在高压行动上，早期目标是稳定成长并保留状态。',
      checklist: ['查看本周 AP', '安排 1 个成长行动', '留意压力和疲劳变化'],
      dismissible: true,
    };
  }

  if (round === 2) {
    return {
      mode: 'early_game',
      title: '给训练和恢复都留点时间',
      message: '训练、天梯能提升能力，但会增加疲劳和压力。状态太差时，下一次失败会更痛。',
      checklist: ['比较训练收益和疲劳代价', '疲劳高时安排恢复', '不要忽略手感变化'],
      dismissible: true,
    };
  }

  if (round === 3) {
    return {
      mode: 'early_game',
      title: '看看近期哪些赛事能报名',
      message: '新人可直接申请青训。参加 C/B 级赛事和夺冠能提高申请评分，也能积累成长经验；留意赛事窗口，选择合适的机会。',
      checklist: ['查看未来赛事', '关注 B 级赛事', '为报名和比赛保留状态'],
      dismissible: true,
    };
  }

  if (round === 4) {
    return {
      mode: 'early_game',
      title: '留意生活费和报名费',
      message: '资金会影响报名、装备和恢复。赚钱行动能救急，但也会消耗 AP 并制造疲劳。',
      checklist: ['检查当前资金', '避免无计划购物', '必要时用赚钱行动补现金流'],
      dismissible: true,
    };
  }

  return {
    mode: 'stage_intro',
    title: '选择走向职业赛场的路线',
    message: '可以直接申请青训，赛事履历和特质会影响申请评分。也可以在训练里打天梯，靠持续的高分表现争取一队试训，无需先打低级别赛事。',
    checklist: ['查看天梯分数和场次', '或保留 25 AP 投递青训简历', '关注俱乐部的回复'],
    dismissible: true,
  };
}
