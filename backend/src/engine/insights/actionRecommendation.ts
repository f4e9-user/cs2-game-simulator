import { PLANS_PER_YEAR, dateLabel } from '../../../../shared/calendar.js';
import { getAction } from '../../data/actions.js';
import { isCareerWeek } from '../tournamentEligibility.js';
import type { GameSession, Player } from '../../types.js';
import { INSIGHT_RISK_THRESHOLDS } from '../constants.js';
import type { ActionRecommendation, MilestoneInsight, RiskInsight } from './types.js';

function hasRisk(risks: RiskInsight[], id: string): boolean {
  return risks.some((risk) => risk.id === id);
}

export function recoveryAdvice(player: Player): ActionRecommendation | undefined {
  if (player.restRounds > 0) {
    return {
      title: '休养恢复中',
      priority: 'high',
      reason: `还需休养 ${player.restRounds} 周，暂时不能安排日常行动。`,
      expectedBenefit: '推进到事件阶段，完成本周休养。',
    };
  }
  const injury = player.tags.some((tag) =>
    ['injured', 'forced-rest', 'injury-limited', 'injury-warning', 'minor-injury-risk'].includes(tag));
  const stress = (player.stress ?? 0) >= INSIGHT_RISK_THRESHOLDS.mediumStress;
  const tired = (player.volatile?.fatigue ?? 0) >= INSIGHT_RISK_THRESHOLDS.fatigueWarning;
  if (!injury && !stress && !tired) return undefined;
  const rest = getAction('action-rest-day')!;
  const meditation = getAction('action-meditation')!;
  const action = (injury || tired) && player.actionPoints >= rest.apCost ? rest
    : player.actionPoints >= meditation.apCost ? meditation : undefined;
  return {
    actionId: action?.id,
    title: injury ? '先缓解伤病风险' : tired ? '先恢复体力' : '先降压',
    priority: 'high',
    reason: injury ? '目前有伤病风险，先把训练强度降下来。'
      : tired ? `疲劳已达 ${Math.round(player.volatile.fatigue)}，继续训练容易受伤。`
        : `压力已达 ${Math.round(player.stress)}，先缓一缓。`,
    expectedBenefit: action
      ? `在行动面板选择「${action.label}」（${action.apCost} AP），降低疲劳和压力。`
      : `本周只剩 ${player.actionPoints} AP，下周再安排恢复。`,
  };
}

export function matchAdvice(player: Player): ActionRecommendation | undefined {
  const match = player.pendingMatch;
  if (!match) return undefined;
  if (!isCareerWeek(match.resolveYear, match.resolveWeek, player)) {
    return {
      title: '赛程超出生涯期限',
      priority: 'high',
      reason: `「${match.displayName ?? match.name}」的下一场比赛在退役后，无法出战。`,
      expectedBenefit: '完成剩余周次，准备生涯结算。',
    };
  }
  const weeks = (match.resolveYear - player.year) * PLANS_PER_YEAR + match.resolveWeek - player.week;
  const date = dateLabel(match.resolveYear, match.resolveWeek, match.resolveDay);
  const title = weeks === 0 ? '本周有比赛' : weeks === 1 ? '下周有比赛' : '准备已报名的比赛';
  const reason = `已报名「${match.displayName ?? match.name}」，${date}进行第 ${match.stageIndex + 1} 阶段。`;
  if (weeks === 0) {
    return {
      title, priority: 'high', reason,
      expectedBenefit: player.restRounds > 0
        ? '进入「事件」，决定带伤上场、降低承担或申请退赛。'
        : '本周不能安排日常行动，推进到事件阶段参加比赛。',
    };
  }
  const recovery = recoveryAdvice(player);
  return {
    title, priority: 'high', reason, actionId: recovery?.actionId,
    expectedBenefit: recovery ? recovery.reason + recovery.expectedBenefit
      : weeks === 1 ? '本周是备赛周，到「赛程」查看对手，再推进到赛前事件。'
        : `距比赛还有 ${weeks} 周，可到「赛程」查看对手和比赛安排。`,
  };
}

export function buildActionRecommendations(
  session: GameSession,
  milestones: MilestoneInsight[],
  risks: RiskInsight[],
): ActionRecommendation[] {
  const player = session.player;
  const mainMilestone = milestones[0];
  const application = mainMilestone?.category === 'team' ? {
    title: mainMilestone.title,
    priority: 'high' as const,
    reason: mainMilestone.progressText,
    expectedBenefit: mainMilestone.nextStep ?? '',
  } : undefined;
  if (application && (mainMilestone?.id === 'club-interview' || mainMilestone?.id === 'club-response')) {
    return [application];
  }
  if (session.phase === 'event' || session.currentEvent) {
    return [{
      title: '先处理当前事件',
      priority: 'high',
      reason: '当前处于事件阶段，请先在「事件」中做出选择。',
      expectedBenefit: '本周事件全部完成后即可查看结算。',
    }];
  }

  if (application && mainMilestone?.id === 'club-offer') return [application];
  const match = matchAdvice(player);
  if (match) return [match];
  const recovery = recoveryAdvice(player);
  if (recovery) {
    if (!recovery.actionId && application && !player.restRounds) return [application, recovery];
    return [recovery];
  }
  const recommendations: ActionRecommendation[] = [];
  const canAfford = (id: string) => (getAction(id)?.apCost ?? Infinity) <= player.actionPoints;

  if (hasRisk(risks, 'low-money') && canAfford('action-net-cafe')) {
    recommendations.push({
      actionId: 'action-net-cafe',
      title: '补充现金流',
      priority: recommendations.length === 0 ? 'high' : 'medium',
      reason: '资金紧张会限制报名、恢复和装备选择。',
      expectedBenefit: '提高短期安全垫。',
      tradeoff: '赚钱行动通常会消耗 AP，并带来疲劳或压力。',
    });
  }

  if (application) {
    recommendations.push({ ...application, priority: recommendations.length === 0 ? 'high' : 'medium' });
  } else if (player.stage === 'rookie' && mainMilestone?.status === 'ready') {
    recommendations.push({
      title: '试试申请青训战队',
      priority: recommendations.length === 0 ? 'high' : 'medium',
      reason: mainMilestone.nextStep!,
      expectedBenefit: '没有比赛记录也能投递。战队通常会在 2 到 4 周后回复。',
    });
  } else if (mainMilestone?.nextStep && player.stage !== 'retired') {
    recommendations.push({
      title: mainMilestone.title,
      priority: recommendations.length === 0 ? 'high' : 'medium',
      reason: mainMilestone.nextStep,
      expectedBenefit: mainMilestone.progressText,
    });
  }

  if (recommendations.length === 0 && player.stage !== 'retired') {
    recommendations.push({
      title: '准备进入事件阶段',
      priority: 'medium',
      reason: `本周还剩 ${player.actionPoints} AP，可结束本周行动。`,
      expectedBenefit: '处理本周事件，下周再调整计划。',
    });
  }

  return recommendations.slice(0, 3);
}
