import { PLANS_PER_YEAR } from '../../../shared/calendar.js';
import type { Player, Stage } from '../types.js';
import { buildYearTournaments, getTournament, type Tournament } from '../data/tournaments.js';
import { getClubProfile } from '../data/clubProfiles.js';
import { qualificationFallbackSlots } from './qualification.js';
import { getGate } from './stages.js';
import { canReturnToBCircuit, canSignUpForTournament, firstMatchFitsCareer, tournamentOpportunityStatus, tournamentQualificationStageWaiverApplies } from './tournamentEligibility.js';

export interface CareerGoalProgress {
  id: string;
  label: string;
  current: number;
  target: number;
  completed: boolean;
}

export interface CareerGoalOpportunity {
  tournamentId: string;
  year: number;
  week: number;
  day?: number;
  firstDay?: number;
  offset: number;
  alternative: boolean;
  name: string;
  tier: string;
  available: boolean;
  status: string;
}

export interface CareerGoal {
  stage: Stage;
  stageLabel: string;
  summary: string;
  teamHint?: string;
  nextStageLabel?: string;
  goals: CareerGoalProgress[];
  opportunities: CareerGoalOpportunity[];
}

const STAGE_LABELS: Record<Stage, string> = {
  rookie: '路人新人',
  youth: '青训',
  second: '半职业',
  pro: '职业',
  retired: '退役',
};

const TIER_LABELS: Record<string, string> = {
  c: 'C 级赛事',
  b: 'B 级赛事',
  a: 'A 级赛事',
  's-qualifier': 'S 级预选',
  's-main': 'S 级正赛',
  's-class': 'S 级赛事',
  major: 'Major',
};
const OPPORTUNITY_LOOKAHEAD_WEEKS = 12;

function sumTiers(record: Record<string, number>, tiers: string[]): number {
  return tiers.reduce((sum, tier) => sum + (record[tier] ?? 0), 0);
}

function tierLabel(tiers: string[]): string {
  return tiers.map((tier) => TIER_LABELS[tier] ?? tier).join('、');
}

function upcomingOpportunities(
  player: Player,
  playerPoints: number,
  predicate: (tournament: Tournament) => boolean,
): CareerGoalOpportunity[] {
  if (player.pendingMatch || player.restRounds > 0) return [];
  const currentYear = player.year ?? 1;
  const currentWeek = player.week ?? 1;
  const years = [currentYear];
  if (currentWeek + OPPORTUNITY_LOOKAHEAD_WEEKS > PLANS_PER_YEAR) years.push(currentYear + 1);
  const alternativeTier = player.stage === 'youth' ? 'c' : player.stage === 'second' ? 'b' : 'a';
  const targets: CareerGoalOpportunity[] = [];
  const alternatives: CareerGoalOpportunity[] = [];
  const targetTickets = new Set<string>();

  for (const year of years) {
    for (const tournament of buildYearTournaments(year, player)) {
      const alternative = !predicate(tournament);
      const lowerCircuit = canReturnToBCircuit(player, tournament);
      if (alternative && !lowerCircuit && (player.stage === 'rookie' || tournament.progressionTier !== alternativeTier)) continue;
      const dates = tournament.signupWeeks === 'always'
        ? (year === currentYear ? [currentWeek] : []) : tournament.signupWeeks;
      const distance = (week: number) => (year - currentYear) * PLANS_PER_YEAR + week - currentWeek;
      const week = dates.find((date) => distance(date) >= 0 && distance(date) <= OPPORTUNITY_LOOKAHEAD_WEEKS);
      if (week === undefined || !firstMatchFitsCareer(year, week, player)) continue;
      if (!tournament.stages.includes(player.stage) &&
          !tournamentQualificationStageWaiverApplies(player, tournament, playerPoints)) continue;
      const available = canSignUpForTournament(player, tournament, playerPoints, week);
      if (alternative && !available) continue;
      if (!alternative) {
        for (const slot of tournament.qualificationTargets ?? []) {
          for (const ticket of qualificationFallbackSlots(slot)) targetTickets.add(ticket);
        }
      }
      (alternative ? alternatives : targets).push({
        tournamentId: tournament.id,
        year, week, day: tournament.signupDay, firstDay: tournament.firstDay, offset: distance(week), alternative,
        name: tournament.displayName,
        tier: TIER_LABELS[tournament.progressionTier] ?? TIER_LABELS[tournament.tier] ?? tournament.tier,
        available,
        status: tournamentOpportunityStatus(player, tournament, playerPoints, week),
      });
    }
  }
  // The calendar shows this week plus eleven more. A target exactly twelve
  // weeks away is valid for the API, but cannot be clicked in this view yet.
  if (!targets.some((item) => item.available && item.offset < OPPORTUNITY_LOOKAHEAD_WEEKS)) {
    const qualifiers = alternatives.filter((item) => item.offset < OPPORTUNITY_LOOKAHEAD_WEEKS &&
      getTournament(item.tournamentId)?.qualificationMilestones?.some((milestone) =>
        milestone.rewards.some((reward) => targetTickets.has(reward.slot))));
    targets.push(...(qualifiers.length ? qualifiers : alternatives));
  }
  return targets.sort((a, b) => a.offset - b.offset || a.name.localeCompare(b.name));
}

export function visibleOpportunities(goal: CareerGoal): CareerGoalOpportunity[] {
  return goal.opportunities
    .filter((item) => item.offset < OPPORTUNITY_LOOKAHEAD_WEEKS)
    .sort((a, b) => Number(b.available) - Number(a.available));
}

function progress(id: string, label: string, current: number, target: number): CareerGoalProgress {
  const normalizedCurrent = Math.max(0, current);
  return {
    id,
    label,
    current: normalizedCurrent,
    target,
    completed: normalizedCurrent >= target,
  };
}

function teamHint(player: Player): string | undefined {
  if (!player.team) return undefined;
  const profile = getClubProfile(player.team.orgId ?? player.team.clubId, player.team.tier);
  const status = player.team.teamStatus === 'trial'
    ? '试训期，先争取稳定出场'
    : player.team.teamStatus === 'rotation'
      ? '轮换位，适合用表现争取首发'
      : '首发定位，适合围绕当前赛事目标推进';
  const styleHint: Record<string, string> = {
    tactical: '这支队伍更适合：战术体系晋级',
    firepower: '这支队伍更适合：公开赛冲成绩',
    development: '这支队伍更适合：稳定积累比赛经验',
    chaotic: '这支队伍更适合：用个人表现打开机会',
    balanced: '这支队伍更适合：均衡推进职业目标',
  };
  return `${styleHint[profile.rosterStyle] ?? styleHint.balanced}。${status}。`;
}

export function isCareerClosing(player: Player): boolean {
  return player.stage !== 'retired' && !player.pendingMatch && !firstMatchFitsCareer(player.year ?? 1, player.week ?? 1, player);
}

export function buildCareerGoal(player: Player, playerPoints = 0): CareerGoal {
  const hint = teamHint(player);
  if (player.stage === 'retired') {
    return {
      stage: player.stage,
      stageLabel: STAGE_LABELS[player.stage],
      summary: '职业生涯已经结束。',
      teamHint: hint,
      goals: [],
      opportunities: [],
    };
  }

  if (isCareerClosing(player)) {
    return {
      stage: player.stage,
      stageLabel: STAGE_LABELS[player.stage],
      summary: '新赛事的首战已在退役后。完成剩余周次，准备生涯结算。',
      goals: [],
      opportunities: [],
    };
  }

  if (player.stage === 'rookie') {
    return {
      stage: player.stage,
      stageLabel: STAGE_LABELS[player.stage],
      summary: '可直接申请青训，赛事履历和特质会影响申请评分。也可通过高分天梯争取一队试训。',
      teamHint: hint,
      nextStageLabel: STAGE_LABELS.youth,
      goals: [
        progress('youth-application', '青训申请资格', 1, 1),
      ],
      opportunities: upcomingOpportunities(
        player,
        playerPoints,
        (tournament) => ['c', 'b'].includes(tournament.progressionTier),
      ),
    };
  }

  const gate = getGate(player.stage);
  if (gate) {
    const participations = sumTiers(player.tierParticipations ?? {}, gate.tiers);
    const championships = sumTiers(player.tierChampionships ?? {}, gate.champTiers);
    const gateGoals = [
      progress(`${gate.tiers.join('-')}-participations`, `${tierLabel(gate.tiers)}参赛`, participations, gate.minParticipations),
      progress(`${gate.champTiers.join('-')}-championships`, `${tierLabel(gate.champTiers)}冠军`, championships, gate.minChampionships),
      ...(typeof gate.minFame === 'number'
        ? [progress('fame', '名气', player.fame ?? 0, gate.minFame)]
        : []),
    ];
    return {
      stage: player.stage,
      stageLabel: STAGE_LABELS[player.stage],
      summary: `${tierLabel(gate.tiers)}参赛和夺冠，晋级${STAGE_LABELS[gate.to]}。`,
      teamHint: hint,
      nextStageLabel: STAGE_LABELS[gate.to],
      goals: gateGoals,
      opportunities: upcomingOpportunities(
        player,
        playerPoints,
        (tournament) => gate.tiers.includes(tournament.progressionTier),
      ),
    };
  }

  const sClassParticipations = sumTiers(player.tierParticipations ?? {}, ['s-qualifier', 's-main', 'major']);
  const sClassChampionships = sumTiers(player.tierChampionships ?? {}, ['s-main', 'major']);
  const opportunities = upcomingOpportunities(
    player,
    playerPoints,
    (tournament) => ['s-qualifier', 's-main', 'major'].includes(tournament.progressionTier),
  );
  const needsLowerCircuit = opportunities.some((opportunity) =>
    opportunity.available && opportunity.offset < OPPORTUNITY_LOOKAHEAD_WEEKS &&
    getTournament(opportunity.tournamentId)?.tier === 'b');
  return {
    stage: player.stage,
    stageLabel: STAGE_LABELS[player.stage],
    summary: needsLowerCircuit
      ? '你仍是职业选手，可跟随当前战队参加 B 级赛事，积累 VRS 和 A 级预选资格。'
      : '冲击 S 级赛事、Major、名气和传奇结局。',
    teamHint: hint,
    goals: [
      progress('s-participations', 'S 级与 Major 参赛', sClassParticipations, 4),
      progress('s-championships', 'S 级或 Major 冠军', sClassChampionships, 1),
      progress('fame', '名气', player.fame ?? 0, 60),
    ],
    opportunities,
  };
}
