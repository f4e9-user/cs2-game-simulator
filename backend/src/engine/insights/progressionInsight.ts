import { dateLabel } from '../../../../shared/calendar.js';
import type { Player, Stage } from '../../types.js';
import { getTournament } from '../../data/tournaments.js';
import { advanceWeek } from '../calendar.js';
import { buildCareerGoal, type CareerGoal, isCareerClosing, visibleOpportunities } from '../careerGoal.js';
import { formatQualificationRewards } from '../qualification.js';
import { matchAdvice, recoveryAdvice } from './actionRecommendation.js';
import type { MilestoneInsight, OpportunityInsight, PromotionInsight, StageInsight, StagePressureInsight } from './types.js';

const STAGE_LABELS: Record<Stage, string> = {
  rookie: '路人新人',
  youth: '青训',
  second: '半职业',
  pro: '职业',
  retired: '退役',
};

const STAGE_SUMMARIES: Record<Stage, string> = {
  rookie: '可以组业余队打公开赛，直接向青训战队投递简历，或靠高分天梯争取一队试训。',
  youth: '在 B 级赛事证明自己，争取进入一队。',
  second: '你已经进入半职业阶段，当前重点是通过 A 级赛事证明职业价值。',
  pro: '你已经进入职业阶段，当前重点是冲击 S 级赛事、Major 和传奇评价。',
  retired: '职业生涯已经结束，当前重点是复盘最终成就和结局原因。',
};

const STAGE_OBJECTIVES: Record<Stage, string> = {
  rookie: '打满 5 局天梯可以收到组队邀请。赛事履历能提高青训申请评分，但不是投递门槛。',
  youth: '积累 B 级赛事参赛和冠军记录，争取半职业合同。',
  second: '积累 A 级赛事参赛和冠军记录，推动晋级职业。',
  pro: '冲击 S 级赛事、Major、名气和高评价结局。',
  retired: '查看生涯总结，理解这段职业道路的最终评价。',
};

const NEXT_STAGE: Partial<Record<Stage, Stage>> = {
  rookie: 'youth',
  youth: 'second',
  second: 'pro',
};

export function buildStageInsight(player: Player): StageInsight {
  if (isCareerClosing(player)) {
    return {
      stage: player.stage,
      label: STAGE_LABELS[player.stage],
      summary: buildCareerGoal(player).summary,
      mainObjective: '完成最后的周次，准备生涯结算。',
    };
  }
  const next = NEXT_STAGE[player.stage];
  return {
    stage: player.stage,
    label: STAGE_LABELS[player.stage],
    summary: STAGE_SUMMARIES[player.stage],
    mainObjective: STAGE_OBJECTIVES[player.stage],
    nextStage: next ? STAGE_LABELS[next] : undefined,
  };
}

function milestoneId(goal: CareerGoal): string {
  switch (goal.stage) {
    case 'rookie': return 'rookie-to-youth';
    case 'youth': return 'youth-to-second';
    case 'second': return 'second-to-pro';
    case 'pro': return 'pro-legacy';
    case 'retired': return 'career-ended';
  }
}

function milestoneTitle(goal: CareerGoal): string {
  switch (goal.stage) {
    case 'rookie': return '申请青训战队';
    case 'youth': return '签下半职业合同';
    case 'second': return '晋级职业';
    case 'pro': return '冲击顶级荣誉';
    case 'retired': return '生涯已收束';
  }
}

export function buildProgressionOpportunities(player: Player, playerPoints = 0, goal = buildCareerGoal(player, playerPoints)): OpportunityInsight[] {
  return visibleOpportunities(goal).map((opportunity) => ({
    id: `${opportunity.tournamentId}:${opportunity.week}`,
    tournamentId: opportunity.tournamentId,
    year: opportunity.year,
    day: opportunity.day,
    week: opportunity.week,
    name: opportunity.name,
    tier: opportunity.tier,
    available: opportunity.available,
    status: opportunity.status,
  }));
}

function progressionStep(player: Player, goal: CareerGoal, completed: boolean): string {
  const match = matchAdvice(player);
  if (match) return `${match.title}，${match.reason}${match.expectedBenefit}`;
  if (player.amateur?.vacancy) return '参赛阵容还差一人。去「战队」挑选同位置的队友，补齐后再报名。';
  if (player.amateur?.notice) return '有队友想离队，请先到「战队」查看对方的留言。';
  if (player.amateur && !player.amateur.backer && player.amateur.funds <= 2) {
    return '队费快用完了，去「战队」筹钱。没能续上经费，队伍会在打完已开赛的比赛后解散。';
  }
  if (goal.stage === 'rookie') {
    if (player.amateur) return '到「赛程」报名公开赛。拿到首胜后，可以去「战队」找赞助。';
    return '在「战队」组队打公开赛，或去「转会市场」给青训队发简历（25 AP）。打天梯也能争取一队试训。';
  }
  const recovery = recoveryAdvice(player);
  if (recovery) return recovery.reason + recovery.expectedBenefit;
  if (completed) {
    return goal.stage === 'pro' ? '已达到顶级荣誉目标，可继续争取 Major 冠军。'
      : '晋级条件已满足，推进到事件阶段，留意晋级邀请。';
  }
  const opportunity = visibleOpportunities(goal)[0];
  if (opportunity?.available) {
    const { year, week, offset, name, tier } = opportunity;
    const prep = advanceWeek(year, week);
    const first = advanceWeek(prep.year, prep.week);
    const timing = dateLabel(year, week, opportunity.day);
    const action = offset === 0 && (player.day ?? 1) >= (opportunity.day ?? 1) ? '报名' : '预报名';
    const entry = `在「赛程」${action} ${tier}「${name}」，${timing}开放报名，${dateLabel(first.year, first.week, opportunity.firstDay)}首战。`;
    if (!opportunity.alternative) return entry;
    const reward = getTournament(opportunity.tournamentId)?.qualificationMilestones?.[0];
    return `晋级赛事暂不可报。先${entry}${reward ? `${reward.label}可获${formatQualificationRewards(reward.rewards)}。` : ''}`;
  }
  if (!player.team) return '先到「战队」的「转会市场」寻找合适的战队，再查看团队赛事。';
  return opportunity ? `${opportunity.name} 暂不可报（${opportunity.status}）。在「赛程」查看其他级别的赛事。`
    : '近期没有可报名的晋级赛事，可在「赛程」查看全年赛事列表。';
}

export function buildProgressionMilestones(player: Player, playerPoints = 0, inEvent = false, goal = buildCareerGoal(player, playerPoints)): MilestoneInsight[] {
  if (isCareerClosing(player)) {
    return [{
      id: 'career-closing',
      title: '生涯收官',
      category: 'ending',
      status: 'in_progress',
      progressText: goal.summary,
      missing: [],
      nextStep: inEvent ? '完成本周的事件选择。' : '新赛事的首战在退役后，安排好本周行动后推进到事件阶段。',
    }];
  }
  if (player.stage === 'retired') {
    return [{
      id: milestoneId(goal),
      title: milestoneTitle(goal),
      category: 'ending',
      status: 'completed',
      progressText: '职业生涯已经结束',
      missing: [],
      nextStep: '查看生涯总结和关键转折。',
    }];
  }

  const missing = goal.goals
    .filter((item) => !item.completed)
    .map((item) => `还需要 ${item.label} ${Math.min(item.current, item.target)}/${item.target}`);
  const completed = goal.goals.length > 0 && goal.goals.every((item) => item.completed);

  return [{
    id: milestoneId(goal),
    title: milestoneTitle(goal),
    category: goal.stage === 'pro' ? 'fame' : 'promotion',
    status: completed ? 'ready' : 'in_progress',
    progressText: goal.goals.length > 0
      ? goal.goals.map((item) => `${item.label} ${Math.min(item.current, item.target)}/${item.target}`).join('，')
      : goal.summary,
    missing,
    nextStep: inEvent ? '先完成「事件」中的本周选择，再查看结算。' : progressionStep(player, goal, completed),
  }];
}

export function buildPromotionInsight(player: Player, milestones: MilestoneInsight[], playerPoints = 0, goal = buildCareerGoal(player, playerPoints)): PromotionInsight {
  const milestone = milestones[0];
  return {
    ready: milestone?.status === 'ready',
    currentStage: goal.stage,
    nextStage: goal.nextStageLabel ? NEXT_STAGE[goal.stage] : undefined,
    nextStageLabel: goal.nextStageLabel,
    milestoneId: milestone?.id,
    progressText: milestone?.progressText ?? goal.summary,
    missing: milestone?.missing ?? [],
    nextStep: milestone?.nextStep,
  };
}

export function buildStagePressureInsight(player: Player): StagePressureInsight | undefined {
  const pressure = player.stagePressure;
  if (!pressure || pressure.level === 'none') return undefined;
  const levelText = pressure.level === 'at_risk' ? '高危' : '观察';
  return {
    level: pressure.level,
    score: pressure.score,
    season: pressure.season,
    reasons: pressure.reasons,
    summary: `职业身份压力：${levelText}（${pressure.score} 分）`,
  };
}
