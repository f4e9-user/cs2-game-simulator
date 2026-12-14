import type { Player } from '../types.js';
import {
  LEGEND_FAME_THRESHOLD,
  careerRounds,
  STRESS_GRACE_ROUNDS,
} from './constants.js';

export function checkEnding(player: Player, endRun: boolean, endReason?: string): string | undefined {
  if (endRun) return endReason ?? 'career_ended';
  if (
    player.pendingFamilyCrisis &&
    player.round >= player.pendingFamilyCrisis.deadlineRound &&
    player.stats.money < player.pendingFamilyCrisis.amountNeeded
  ) {
    return 'family_crisis_career_ended';
  }
  if ((player.stressMaxRounds ?? 0) >= STRESS_GRACE_ROUNDS) return 'stress_breakdown';
  if (player.tags.includes('injury-prone') && player.stats.constitution <= 0) {
    return 'injury_ended_career';
  }
  if (player.round >= careerRounds(player)) {
    const isProPlus = player.stage === 'pro';
    const isSemiProPlus = ['second', 'pro'].includes(player.stage);
    // Winner tags expire after 72 weeks. Trophies earned earlier in the career
    // still count, while tag-only saves from older versions remain valid.
    const series = player.championshipSeries ?? {};
    const wonMajor = (player.tierChampionships?.major ?? 0) > 0 || (series.major ?? 0) > 0 ||
      player.tags.includes('major-champion');
    const wonTournament = (player.tournamentChampionships ?? 0) > 0 ||
      player.tags.includes('tournament-winner');
    const hasGrandSlam = wonMajor && (series.pgl ?? 0) > 0 && (series.blast ?? 0) > 0;
    if (!player.everHadTeam && (player.fame ?? 0) >= 70 &&
        wonTournament &&
        isSemiProPlus) {
      return 'free-agent-legend';
    }
    if (player.team && player.team.joinedRound > 0 &&
        player.round - player.team.joinedRound >= 200 &&
        (player.contractRenewals ?? 0) >= 3) {
      return 'loyal-veteran';
    }
    if (isProPlus && (player.fame ?? 0) >= LEGEND_FAME_THRESHOLD && hasGrandSlam) return 'legend';
    if (isSemiProPlus && wonMajor) return 'champion';
    return 'retired_on_top';
  }
  if (player.stage === 'retired') return 'quiet_exit';
  return undefined;
}
