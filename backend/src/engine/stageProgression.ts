import { seasonStart } from '../../../shared/calendar.js';
import type { ClubTier, GameSession, Player, Stage, StagePressureState, TournamentTier } from '../types.js';
import { getTournament } from '../data/tournaments.js';
import { STAGE_ORDER } from './constants.js';

export interface StagePressureEvaluation {
  pressure: StagePressureState;
  demoted: boolean;
  demotionFrom?: Stage;
  demotionTo?: Stage;
  reason?: string;
}

export interface StagePressureOptions {
  resultSeason?: number;
  stateSeason?: number;
}

const STAGE_MARKET_FAME: Partial<Record<Stage, number>> = {
  second: 10,
  pro: 25,
};

function stageRank(stage: Stage): number {
  return STAGE_ORDER.indexOf(stage);
}

function tournamentStageFromEventId(eventId: string, matchDay?: number) {
  const match = /^tournament-(.+)--(\d+)$/.exec(eventId) ?? /^tourney-injury-(.+)-(\d+)$/.exec(eventId);
  if (!match) return;
  const tournament = getTournament(match[1]!);
  if (!tournament) return;
  const stageIndex = Number(match[2]);
  // A Major group spans two calendar stages. The old weekly S-class format
  // used index 1 for its group, where new draws have a quarterfinal.
  const group = (tournament.bracket[stageIndex]?.eliminationLosses ?? 1) > 1;
  const legacyGroup = !matchDay && tournament.tier === 's-class' && stageIndex === 1;
  return { tournament, earlyStage: stageIndex === 0 || group || legacyGroup };
}

function seasonRoundRange(season: number, player: Player): { startExclusive: number; endInclusive: number } {
  return {
    startExclusive: seasonStart(season, player),
    endInclusive: seasonStart(season + 1, player),
  };
}

function hasSeasonDeepResult(session: GameSession, season: number, tiers: TournamentTier[]): boolean {
  const range = seasonRoundRange(season, session.player);
  const groupWins = new Set<string>();
  return session.history.some((result) => {
    const round = result.playedRound ?? result.round ?? 0;
    if (round <= range.startExclusive || round > range.endInclusive || result.choiceId === 'forfeit-injury') return false;
    const stage = tournamentStageFromEventId(result.eventId, result.matchDay);
    if (!stage || !tiers.includes(stage.tournament.tier)) return false;
    if (!stage.earlyStage) return true;
    if (!result.success) return false;
    if (!result.matchDay || (stage.tournament.tier !== 'major' && stage.tournament.tier !== 's-class')) return true;
    // A single GSL win still allows a group exit at 1–2.
    if (groupWins.has(stage.tournament.id)) return true;
    groupWins.add(stage.tournament.id);
    return false;
  });
}

function recentHighTierEarlyExitCount(session: GameSession, tiers: TournamentTier[]): number {
  // Only the last result of each finished tournament determines its exit.
  const seen = new Set<string>();
  let completed = 0;
  let earlyExits = 0;
  for (const result of [...session.history].reverse()) {
    const stage = tournamentStageFromEventId(result.eventId, result.matchDay);
    if (!stage || !tiers.includes(stage.tournament.tier)) continue;
    const id = stage.tournament.id;
    if (seen.has(id) || id === session.player.pendingMatch?.tournamentId) continue;
    seen.add(id);
    if (result.choiceId === 'forfeit-injury') continue;
    if (!result.success && stage.earlyStage) earlyExits += 1;
    if (++completed >= 4) break;
  }
  return earlyExits;
}

export function minimumStageForTeamTier(teamTier: ClubTier): Stage {
  if (teamTier === 'semi-pro') return 'second';
  if (teamTier === 'pro' || teamTier === 'top') return 'pro';
  return 'youth';
}

export function evaluateStagePressure(session: GameSession, player: Player, options: StagePressureOptions = {}): StagePressureEvaluation {
  const resultSeason = options.resultSeason ?? player.year ?? 1;
  const currentSeason = options.stateSeason ?? player.year ?? 1;
  const previousLevel = player.stagePressure?.level ?? 'none';
  const reasons: string[] = [];
  let score = 0;

  if (player.stage === 'pro') {
    const highTierSuccess = hasSeasonDeepResult(session, resultSeason, ['s-open', 's-closed', 's-class', 'major']);
    if (!highTierSuccess) {
      score += 2;
      reasons.push('本赛季没有 S 级或 Major 深度成绩');
    }
  }

  if (player.stage === 'second') {
    const hasADeep = hasSeasonDeepResult(session, resultSeason, ['a']);
    if (!hasADeep) {
      score += 2;
      reasons.push('本赛季没有 A 级深度成绩');
    }
  }

  const fameLine = STAGE_MARKET_FAME[player.stage];
  if (typeof fameLine === 'number' && (player.fame ?? 0) < fameLine) {
    score += 2;
    reasons.push(`名气低于市场线 ${fameLine}`);
  }

  if (!player.team && typeof player.unattachedSinceRound === 'number' && (player.round ?? 0) - player.unattachedSinceRound >= 12) {
    score += 2;
    reasons.push('无队时间已超过 12 周');
  }

  if (player.team) {
    const minStage = minimumStageForTeamTier(player.team.tier);
    const mismatchSinceRound = player.team.lastTierChange?.round ?? player.team.joinedRound ?? 0;
    if (stageRank(player.stage) > stageRank(minStage) && (player.round ?? 0) - mismatchSinceRound >= 16) {
      score += 1;
      reasons.push('战队层级低于个人身份下限且持续过久');
    }
  }

  if (recentHighTierEarlyExitCount(session, ['a', 's-open', 's-closed', 's-class', 'major']) >= 3) {
    score += 1;
    reasons.push('近 4 场高等级赛事早早出局过多');
  }

  if ((player.stress ?? 0) >= 85 || player.tags.includes('pressure-break')) {
    score += 1;
    reasons.push('压力接近崩溃线');
  }

  if ((player.seasonInjuryRestWeeks ?? 0) >= 8) {
    score += 1;
    reasons.push('伤病休养累计达到 8 周');
  }

  if (player.tags.some((tag) => ['banned', 'dirty-money', 'match-fixing', 'cheat'].includes(tag))) {
    score += 3;
    reasons.push('存在禁赛或违规标签');
  }

  const next: StagePressureState = {
    level: 'none',
    season: currentSeason,
    score,
    reasons,
    evaluatedRound: player.round ?? 0,
  };
  if (score >= 6) {
    next.level = previousLevel === 'at_risk' ? 'none' : 'at_risk';
  } else if (score >= 4) {
    next.level = 'at_risk';
  } else if (score >= 3) {
    next.level = 'watch';
  }

  if (score >= 6 && previousLevel === 'at_risk') {
    const demotionOrder: Stage[] = ['pro', 'second', 'youth'];
    const index = demotionOrder.indexOf(player.stage);
    if (index >= 0 && index < demotionOrder.length - 1) {
      const demotedTo = demotionOrder[index + 1]!;
      return {
        pressure: next,
        demoted: true,
        demotionFrom: player.stage,
        demotionTo: demotedTo,
        reason: reasons.join('；'),
      };
    }
  }

  return { pressure: next, demoted: false };
}
