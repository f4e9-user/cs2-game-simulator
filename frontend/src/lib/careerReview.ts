import { PLANS_PER_YEAR, dateLabel } from '../../../shared/calendar';
import type { CareerCompetitiveStage, Player, RoundResult } from './types';

export interface CareerReviewChip {
  label: string;
  tone: 'gold' | 'good' | 'warn' | 'danger' | 'neutral';
}

export interface CareerReview {
  highestStage?: CareerCompetitiveStage;
  title: string;
  summary: string;
  chips: CareerReviewChip[];
}

function careerWeek(playedRound: number, size = PLANS_PER_YEAR) {
  const index = Math.max(0, playedRound - 1);
  return { year: Math.floor(index / size) + 1, week: index % size + 1 };
}

export function eventDate(result: RoundResult) {
  const { year, week } = result.playedDate ?? careerWeek(result.playedRound ?? result.round, 48);
  return dateLabel(year, week, result.playedDate?.day ?? result.matchDay);
}

export function careerHistory(history: readonly RoundResult[]) {
  return history.map((result, index) => {
    // On older saves, intermediate decisions still carry the previous
    // completed round. A new week begins after the preceding result's round.
    const previous = history[index - 1]?.round ?? 0;
    const playedRound = result.playedRound ?? Math.max(previous + 1, result.round);
    const date = result.playedDate ?? careerWeek(playedRound, 48);
    return { result, number: index + 1, ...date };
  }).reverse();
}

export function careerEndDate(player: Player, ending: string | undefined, lastEvent?: RoundResult) {
  // Voluntary retirement happens immediately. Automatic endings are checked
  // after the engine has already advanced the calendar to the following week.
  if (!ending || ending === 'voluntary_retirement') return { year: player.year ?? 1, week: player.week ?? 1 };
  if (lastEvent?.playedDate) return { year: lastEvent.playedDate.year, week: lastEvent.playedDate.week };
  return careerWeek(Math.max(player.round, lastEvent?.playedRound ?? 0), 48);
}

function highestStage(player: Player, history: readonly RoundResult[]) {
  const stages = new Set([player.stage, player.careerPeaks?.highestStage]);
  if (!player.careerPeaks?.highestStage) {
    for (const event of history) {
      stages.add(event.stageBefore);
      stages.add(event.stageAfter);
    }
  }
  return (['pro', 'second', 'youth', 'rookie'] as const).find((stage) => stages.has(stage));
}

function hasLoanIssue(player: Player): boolean {
  return (player.loans ?? []).some((loan) => loan.defaulted || (!loan.paid && player.round >= loan.dueRound));
}

function teamRounds(player: Player): number | null {
  const current = player.team ? player.round - player.team.joinedRound : 0;
  return Math.max(current, player.teamCareer?.longestTeamRounds ?? 0) || null;
}

function peakFame(player: Player) {
  return Math.max(player.careerPeaks?.peakFame ?? 0, player.fame ?? 0);
}

function highestChampionshipTier(player: Player): string | null {
  const tiers = player.tierChampionships ?? {};
  if ((tiers.major ?? 0) > 0 || (player.championshipSeries?.major ?? 0) > 0) return 'major';
  if (['s', 's-qualifier', 's-main', 's-class', 's-open', 's-closed'].some((tier) => (tiers[tier] ?? 0) > 0)) return 's';
  if ((tiers.a ?? 0) > 0) return 'a';
  if ((tiers.b ?? 0) > 0) return 'b';
  return tiers.c ? 'c' : null;
}

function buildTitle(player: Player, stage?: CareerCompetitiveStage, ending?: string): string {
  if (ending === 'legend') return '大满贯传奇';
  if (ending === 'free-agent-legend') return '草根枪男';
  if (ending === 'loyal-veteran') return '体系型老将';
  if (ending === 'banned_for_match_fixing') return '禁赛坠落者';
  if (ending === 'banned_for_cheating') return '作弊毁掉的职业路';
  if (ending === 'family_crisis_career_ended') return '被生活截断的职业路';
  if (ending === 'injury_ended_career') return '因伤告别赛场';
  if (ending === 'stress_breakdown') return '透支型选手';
  if (ending === 'champion' || highestChampionshipTier(player) === 'major') return '冠军老兵';
  if (Math.max(player.careerPeaks?.peakStress ?? 0, player.stress ?? 0) >= 90) return '透支型选手';
  if (peakFame(player) >= 70 && !player.tournamentParticipations && !player.tournamentChampionships && !highestChampionshipTier(player)) {
    return '高人气选手';
  }
  if (ending === 'retired_on_top' && (highestChampionshipTier(player) === 's' || peakFame(player) >= 70)) {
    return '巅峰退役者';
  }
  if (((player.championshipSeries?.pgl ?? 0) + (player.championshipSeries?.blast ?? 0) + (player.championshipSeries?.major ?? 0)) > 0
    || (player.tierChampionships?.s ?? 0) >= 2) {
    return '顶级赛事常客';
  }
  if ((player.tierChampionships?.a ?? 0) + (player.tierChampionships?.b ?? 0) >= 3) return '二线联赛常青树';
  if (peakFame(player) >= 70 && (player.tournamentChampionships ?? 0) <= 1) return '高光很多但冠军太少';
  if (!player.everHadTeam && !player.team && !teamRounds(player)) return '独立选手';
  if (stage === 'youth' && !player.tournamentChampionships) return '从路人到青训';
  if (hasLoanIssue(player) || (player.creditScore ?? 100) <= 30 || (player.consecutiveBrokeRounds ?? 0) >= 4) return '被经济拖累的职业路';
  return '平凡但完整的职业生涯';
}

function buildSummary(player: Player, title: string, stage?: CareerCompetitiveStage): string {
  const rounds = teamRounds(player);
  const tier = highestChampionshipTier(player);

  if (title === '大满贯传奇') return '你完成了最顶级的职业闭环，冠军、声望和履历都达到了顶点。';
  if (title === '因伤告别赛场') return '伤病让你提前结束了职业生涯。';
  if (title === '透支型选手') return '你在高压下持续燃烧，代价是很高的职业透支。';
  if (title === '高光很多但冠军太少') return '你有足够多的闪光时刻，但关键奖杯始终差一口气。';

  const stageText = stage === 'pro' ? '职业' : stage === 'second' ? '半职业' : stage === 'youth' ? '青训' : '路人局';
  const roundsText = rounds != null ? `最长效力 ${rounds} 周` : player.team || player.everHadTeam ? '曾签约战队' : '未签约俱乐部';
  const tierText = tier === 'major' ? 'Major' : tier === 's' ? 'S 级' : tier === 'a' ? 'A 级' : tier === 'b' ? 'B 级' : 'C 级';

  const record = tier ? `最高夺冠级别为 ${tierText}` :
    player.tournamentChampionships ? `共夺冠 ${player.tournamentChampionships} 次` :
    player.tournamentParticipations ? `参加了 ${player.tournamentParticipations} 次赛事，尚未夺冠` : '尚未参加正式赛事';
  return `${stage ? `你最高到达${stageText}阶段，` : ''}${roundsText}，峰值人气 ${peakFame(player)}。${record}。`;
}

function buildChips(player: Player, title: string, stage?: CareerCompetitiveStage): CareerReviewChip[] {
  const chips: CareerReviewChip[] = [];
  const peakStress = Math.max(player.careerPeaks?.peakStress ?? 0, player.stress ?? 0);
  const lowestConstitution = Math.min(player.careerPeaks?.lowestConstitution ?? Infinity, player.stats.constitution ?? Infinity);
  const teamRoundsValue = teamRounds(player);

  if (stage) chips.push({ label: `最高阶段：${stage === 'pro' ? '职业' : stage === 'second' ? '半职业' : stage === 'youth' ? '青训' : '路人'}`, tone: 'neutral' });

  if (peakFame(player) >= 70) chips.push({ label: `峰值人气 ${peakFame(player)}`, tone: 'gold' });
  if ((player.tournamentChampionships ?? 0) > 0) chips.push({ label: `总冠军 ×${player.tournamentChampionships ?? 0}`, tone: 'good' });
  if (highestChampionshipTier(player) === 'major') chips.push({ label: 'Major 冠军', tone: 'gold' });
  if ((player.championshipSeries?.pgl ?? 0) > 0) chips.push({ label: `PGL ×${player.championshipSeries?.pgl ?? 0}`, tone: 'good' });
  if ((player.championshipSeries?.blast ?? 0) > 0) chips.push({ label: `BLAST ×${player.championshipSeries?.blast ?? 0}`, tone: 'good' });
  if (teamRoundsValue != null) chips.push({ label: `最长效力 ${teamRoundsValue} 周`, tone: 'good' });
  if (peakStress >= 90) chips.push({ label: `压力峰值 ${peakStress}`, tone: 'warn' });
  if (lowestConstitution <= 3) chips.push({ label: `体质最低 ${lowestConstitution}`, tone: 'danger' });
  if (hasLoanIssue(player)) chips.push({ label: '贷款状态异常', tone: 'warn' });
  if (title === '独立选手') chips.push({ label: '未签约俱乐部', tone: 'good' });

  return chips.slice(0, 6);
}

export function buildCareerReview(player: Player, ending?: string, history: readonly RoundResult[] = []): CareerReview {
  const stage = highestStage(player, history);
  const title = buildTitle(player, stage, ending);
  return {
    highestStage: stage,
    title,
    summary: buildSummary(player, title, stage),
    chips: buildChips(player, title, stage),
  };
}
