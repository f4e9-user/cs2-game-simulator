import { getAction } from '../../data/actions.js';
import { ladderStatus } from '../../../../shared/ladder.js';
import type { GameSession } from '../../types.js';
import type { MilestoneInsight } from './types.js';
import { matchAdvice, recoveryAdvice } from './actionRecommendation.js';

const APPLICATION_COST = 25;

function waitingAdvice(ap: number): string {
  const training = getAction('action-structured-training')!;
  const meditation = getAction('action-meditation')!;
  if (ap >= training.apCost) return `还剩 ${ap} AP，可以做一次${training.label}（${training.apCost} AP），再推进到事件阶段。`;
  if (ap >= meditation.apCost) return `还剩 ${ap} AP，可以${meditation.label}（${meditation.apCost} AP），也可以直接推进到事件阶段。`;
  return `还剩 ${ap} AP，直接推进到事件阶段即可。`;
}

// Application and invitation state drives display only. Promotion eligibility is separate.
export function buildApplicationMilestone(session: GameSession): MilestoneInsight | undefined {
  const { player, phase, currentEvent, activeEventSequence } = session;
  if (player.stage === 'retired') return undefined;
  const { pendingApplication: application, pendingOffer: offer, actionPoints: ap } = player;
  const match = matchAdvice(player);
  const step = (id: string, title: string, progressText: string, nextStep: string): MilestoneInsight => ({
    id, title, progressText, nextStep, category: 'team', status: 'in_progress', missing: [],
  });
  if (offer) {
    return step('club-offer', '答复入队邀请', `${offer.clubName} 已发来邀请。`,
      player.restRounds > 0
        ? '休养结束后再答复邀请。'
        : phase === 'event'
          ? '先完成本周事件，再查看邀请。'
          : player.amateur && player.pendingMatch
            ? '已报名的阵容锁定中，打完本届赛事或退赛后再决定是否签约。'
            : '查看薪资和队内定位，决定接受或拒绝。');
  }
  if (activeEventSequence?.type === 'club-interview' || player.tags.includes('interview-pending')) {
    return step('club-interview', '完成战队面试', `${application?.clubName ?? '战队'} 邀请你参加面试。`,
      phase === 'event' ? '在「事件」中按顺序回答面试问题。' : '推进到事件阶段，参加面试。');
  }
  if (application) {
    const weeks = application.responseRound - player.round;
    const response = currentEvent?.id === 'chain-club-youth-score' || currentEvent?.id === 'chain-club-response';
    if (response) {
      return step('club-response', '查看战队回信', `${application.clubName} 已经回复。`, '在「事件」中打开回信，查看申请结果。');
    }
    const nextStep = phase === 'event' ? '先完成本周事件，再等战队回信。'
      : match ? match.reason + match.expectedBenefit
      : player.restRounds > 0 ? '先完成休养，复出后再留意战队回信。'
      : weeks <= 0 ? '推进到事件阶段，留意战队回信。'
      : recoveryAdvice(player)?.expectedBenefit ?? waitingAdvice(ap);
    return step('club-waiting', '等待战队回信',
      `简历已发给${application.clubName}，${weeks > 0 ? `预计 ${weeks} 周后收到回复` : '已到预计回信时间'}。`, nextStep);
  }
  if (player.amateurScout && !player.team) {
    const scout = player.amateurScout;
    return step('amateur-scouting', scout.name + ' 正在复看比赛录像',
      scout.tournamentName + ' 引起了关注，近 ' + scout.matches + ' 场 Rating ' + scout.rating.toFixed(2) + '。',
      '照常安排训练和比赛即可。另投简历会结束这次考察。');
  }
  if (player.stage !== 'rookie' || player.team) return undefined;
  if (match) return step('club-after-match', match.title, match.reason,
    phase === 'event' ? '先完成「事件」中的本周选择。' : match.expectedBenefit);
  if (player.restRounds > 0) {
    return step('club-recovery', '先完成休养', `还需休养 ${player.restRounds} 周。`, '休养结束后再申请青训战队。');
  }
  if (player.tags.includes('transfer-ban')) {
    return step('club-transfer-ban', '等待转会限制解除', '目前无法投递简历。', '限制解除后再查看青训战队的招募要求。');
  }
  if (player.ladder && player.round - player.ladder.lastRound <= 4) {
    const ranked = getAction('action-ranked-grind')!;
    return step('ladder-scouting', player.ladder.scouting ? '分析师正在考察' : '天梯试训路线',
      `${player.ladder.elo} Elo · ${player.ladder.games} 场。${ladderStatus(player)}`,
      phase === 'event' ? '先完成当前事件，训练结束后查看考察进展。'
        : ap < ranked.apCost ? '结束本次安排，等待分析师反馈。'
          : '打开「行动」里的「训练」，可以继续打天梯，也可以搭配系统训练和休息。');
  }
  if (ap < APPLICATION_COST) {
    return step('club-low-ap', '下周再发简历', `本周还剩 ${ap} AP，发简历需要 ${APPLICATION_COST} AP。`,
      '下周行动开始时，打开「战队」里的「转会市场」。');
  }
  return undefined;
}
