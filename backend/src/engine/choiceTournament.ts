import { bookingAfter } from './matchDays.js';
import { formatMoney, MONEY_MAX } from '../../../shared/currency.js';
import { recordAmateurMatch } from './amateur.js';
import { addPlayerPoints, buildLeaderboard } from '../data/leaderboard.js';
import {
  getTournament,
  stageRewardDelta,
  type Tournament,
  stillInStage,
  winAdvancesStage,
} from '../data/tournaments.js';
import type { EventDef, GameSession, Player, RoundResult, TournamentInstance } from '../types.js';
import { advanceWeek } from './calendar.js';
import type { PendingChoice } from './choiceResolution.js';
import {
  addQualificationRewardsByOwnerWithExpiry,
  defaultQualificationExpiry,
  formatQualificationRewards,
} from './qualification.js';
import { applyDelta, outcomeResourceDelta } from './resolver.js';
import { checkTournamentPromotion } from './stages.js';
import { adjustRosterChemistry, calcTrustRateMultiplier } from './team.js';
import {
  advanceTournamentContextStage,
  recordTournamentContextMatchResult,
} from './tournamentContext.js';
import {
  completeTournamentInstance,
  recordPlayerMatchInInstance,
  summarizeTournamentInstance,
} from './tournamentInstance.js';
import { championshipSeriesKeys, championshipTierKeys } from './tournamentProgress.js';
import { clampTeamTrust, dedupe } from './utils.js';
import { assignPendingMatchOpponent } from './worldClubs.js';

export type TournamentProgress = ReturnType<typeof applyTournamentProgress>;

// The pending stage, its rewards, and the next opponent must advance together.
export function applyTournamentProgress(
  session: GameSession,
  nextPlayer: Player,
  result: RoundResult,
  choice: PendingChoice,
  aiEvents?: EventDef[],
) {
  const { eventDef, injuryForfeit, injuryMatchResolved, outcome, rng } = choice;
  const { passiveEffects, qualificationChanges } = result;
  let leaderboard = buildLeaderboard(session);
  let worldTournamentResult: { tournament: Tournament; playerWon: boolean; isFinalStage: boolean; opponentClubId?: string } | null = null;
  let worldStateSession: GameSession = session;
  let completedTournamentInstance: TournamentInstance | null = null;
  let completedTournamentDef: Tournament | undefined;
  const resolvesPendingTournament =
    nextPlayer.pendingMatch &&
    (
      eventDef.id === `tournament-${nextPlayer.pendingMatch.tournamentId}--${nextPlayer.pendingMatch.stageIndex}` ||
      injuryMatchResolved ||
      injuryForfeit
    );
  if (resolvesPendingTournament && nextPlayer.pendingMatch) {
    const t = getTournament(nextPlayer.pendingMatch.tournamentId);
    const idx = nextPlayer.pendingMatch.stageIndex;
    const activeDraw = session.activeTournamentInstance;
    const grouped = activeDraw?.format === 'gsl' && activeDraw.id === nextPlayer.pendingMatch.tournamentInstanceId;
    const groupRound = grouped
      ? activeDraw.stages[idx]?.matches.find(m => m.playerMatch && !m.completed)?.groupRound ?? 'knockout'
      : nextPlayer.pendingMatch.groupRound;
    const advances = outcome.success && winAdvancesStage(groupRound);
    const isFinal = t ? idx >= t.bracket.length - 1 : true;

    if (t) {
      // Match stats here represent the final score. Maps, breaks and travel
      // events never resolve the pending stage. A withdrawal has no score.
      if (result.matchStats) {
        nextPlayer.consecutiveLosses = outcome.success ? 0 : (nextPlayer.consecutiveLosses ?? 0) + 1;
        const trial = nextPlayer.team?.scoutedTrial;
        if (trial && nextPlayer.team?.teamStatus === 'trial' && !injuryForfeit) {
          nextPlayer.team = { ...nextPlayer.team, scoutedTrial: { ...trial,
            matches: trial.matches + 1, ratingSum: trial.ratingSum + result.matchStats.rating } };
        }
        if (!nextPlayer.team && nextPlayer.amateur && !injuryForfeit) {
          let receipt: string | undefined;
          if (outcome.amateurPrize) {
            const limit = outcome.nextStats.money === MONEY_MAX ? '余额已达上限。' : '';
            receipt = `全队奖金 ${formatMoney(outcome.amateurPrize)}，五人平分。你实际到账 ${formatMoney(outcome.moneyDelta)}。${limit}`;
            passiveEffects.push(receipt);
          }
          nextPlayer.amateur = recordAmateurMatch(nextPlayer.amateur, outcome.success, isFinal, receipt,
            { teamPrize: outcome.amateurPrize, booking: nextPlayer.pendingMatch, round: session.player.round,
              rating: result.matchStats.rating });
        }
      }
      worldTournamentResult = {
        tournament: t,
        playerWon: outcome.success,
        isFinalStage: isFinal,
        opponentClubId: nextPlayer.pendingMatch.opponent?.clubId,
      };
      const reward = injuryForfeit
        ? { points: 0, fame: 0 }
        : stageRewardDelta(t, idx, outcome.success, nextPlayer.pendingMatch.stageLosses, groupRound);
      const extraPoints = outcomeResourceDelta(outcome.chosenOutcome).points;
      const totalPoints = reward.points + extraPoints;
      if (!nextPlayer.team && totalPoints !== 0) {
        leaderboard = addPlayerPoints(leaderboard, totalPoints);
      }

      const resultPrefix = `tournament-${t.id}--`;
      const participationRecorded = nextPlayer.pendingMatch.participationRecorded ?? session.history.some((past) =>
        past.eventId.startsWith(resultPrefix) && /^\d+$/.test(past.eventId.slice(resultPrefix.length)));
      if (!injuryForfeit && !participationRecorded) {
        const tierPart = { ...(nextPlayer.tierParticipations ?? {}) };
        for (const tier of dedupe([t.tier, t.progressionTier])) {
          tierPart[tier] = (tierPart[tier] ?? 0) + 1;
        }
        nextPlayer.tierParticipations = tierPart;
        nextPlayer.tournamentParticipations = (nextPlayer.tournamentParticipations ?? 0) + 1;
      }
      if (!injuryForfeit) nextPlayer.pendingMatch = { ...nextPlayer.pendingMatch, participationRecorded: true };
      if (advances && t.qualificationMilestones?.length) {
        const matchedMilestones = t.qualificationMilestones.filter(
          (milestone) => milestone.stageIndex === idx && (milestone.requireWin ?? true),
        );
        const milestoneRewards = matchedMilestones.flatMap((milestone) => milestone.rewards);
        if (milestoneRewards.length > 0) {
          const rewardsByOwner = addQualificationRewardsByOwnerWithExpiry(
            nextPlayer.qualificationSlots ?? {},
            nextPlayer.teamQualificationSlots ?? {},
            nextPlayer.qualificationSlotBatches,
            nextPlayer.teamQualificationSlotBatches,
            milestoneRewards,
            defaultQualificationExpiry(nextPlayer.year ?? 1, nextPlayer.week ?? 1),
          );
          nextPlayer.qualificationSlots = rewardsByOwner.playerSlots;
          nextPlayer.teamQualificationSlots = rewardsByOwner.teamSlots;
          nextPlayer.qualificationSlotBatches = rewardsByOwner.playerBatches;
          nextPlayer.teamQualificationSlotBatches = rewardsByOwner.teamBatches;
          for (const milestone of matchedMilestones) {
            qualificationChanges.push(`获得资格：${milestone.label}，${formatQualificationRewards(milestone.rewards)}`);
          }
        }
      }
      if (isFinal && outcome.success) {
        const tierChamp = { ...(nextPlayer.tierChampionships ?? {}) };
        for (const key of dedupe([t.tier, t.progressionTier, ...championshipTierKeys(t)])) {
          tierChamp[key] = (tierChamp[key] ?? 0) + 1;
        }
        nextPlayer.tierChampionships = tierChamp;
        const championshipSeries = { ...(nextPlayer.championshipSeries ?? {}) };
        for (const key of championshipSeriesKeys(t)) {
          championshipSeries[key] = (championshipSeries[key] ?? 0) + 1;
        }
        nextPlayer.championshipSeries = championshipSeries;
        nextPlayer.tournamentChampionships = (nextPlayer.tournamentChampionships ?? 0) + 1;
        if (t.qualificationRewards?.length) {
          const rewardsByOwner = addQualificationRewardsByOwnerWithExpiry(
            nextPlayer.qualificationSlots ?? {},
            nextPlayer.teamQualificationSlots ?? {},
            nextPlayer.qualificationSlotBatches,
            nextPlayer.teamQualificationSlotBatches,
            t.qualificationRewards,
            defaultQualificationExpiry(nextPlayer.year ?? 1, nextPlayer.week ?? 1),
          );
          nextPlayer.qualificationSlots = rewardsByOwner.playerSlots;
          nextPlayer.teamQualificationSlots = rewardsByOwner.teamSlots;
          nextPlayer.qualificationSlotBatches = rewardsByOwner.playerBatches;
          nextPlayer.teamQualificationSlotBatches = rewardsByOwner.teamBatches;
          qualificationChanges.push(`获得资格：${formatQualificationRewards(t.qualificationRewards)}`);
        }

        // 明星选手判定：Major ≥1 / S级正赛 ≥3
        const tc = nextPlayer.tierChampionships;
        const isStar =
          (tc['major'] ?? 0) >= 1 ||
          (tc['s-main'] ?? 0) >= 3;
        if (isStar && !nextPlayer.tags.includes('star-player')) {
          nextPlayer.tags = dedupe([...nextPlayer.tags, 'star-player']);
          nextPlayer.stats = applyDelta(nextPlayer.stats, { experience: 1 });
          // The competitive award already includes the title. The star tag gives no second reputation bonus.
        }
      }
    }

    const stageLossesBefore = nextPlayer.pendingMatch.stageLosses ?? 0;
    const stageLossesAfter = outcome.success ? 0 : stageLossesBefore + 1;
    const survivesLoss = t && !outcome.success && !injuryForfeit && stillInStage(t, idx, stageLossesBefore, groupRound);
    if (survivesLoss) {
      worldTournamentResult = null;
      result.passiveEffects.push(groupRound === 'opening'
        ? '首战失利，转入败者组。接下来必须连赢两场才能出线。'
        : '仍在小组赛中，下一场决定出线。尚未结算出局奖励。');
    } else if (outcome.success && !advances) {
      worldTournamentResult = null;
      result.passiveEffects.push(groupRound === 'opening'
        ? '首战告捷。再赢一场就能以小组第一出线。'
        : '拿下败者组淘汰战。下一场争夺小组第二。');
    } else if (advances && (groupRound === 'winners' || groupRound === 'decider')) {
      // The opponent in the winners' match still has a decider to play.
      if (groupRound === 'winners') worldTournamentResult = null;
      result.passiveEffects.push(groupRound === 'winners'
        ? '两战全胜，以小组第一晋级淘汰赛。'
        : '赢下决胜战，以小组第二晋级淘汰赛。');
    }
    // 退赛退出整届赛事，即使双败小组赛仍有一次机会也不能再安排补赛。
    const eliminated = injuryForfeit || (!outcome.success && !survivesLoss);
    let activeTournamentInstance = session.activeTournamentInstance;
    if (
      activeTournamentInstance &&
      nextPlayer.pendingMatch.tournamentInstanceId === activeTournamentInstance.id
    ) {
      activeTournamentInstance = recordPlayerMatchInInstance(
        activeTournamentInstance,
        idx,
        outcome.success,
        result.matchStats,
        nextPlayer.name,
        result.seriesScore,
        injuryForfeit,
        result,
      );
      const playoffsNextWeek = grouped ? groupRound !== 'knockout' : t?.bracket.length === 4 && idx < 2;
      if (eliminated && playoffsNextWeek && nextPlayer.pendingMatch.resolveDay && worldStateSession.worldClubs) {
        const draw = activeTournamentInstance;
        // The player can register again without cancelling the rest of this cup.
        worldStateSession = {
          ...worldStateSession,
          activeTournamentInstance: null,
          worldClubs: { ...worldStateSession.worldClubs, pendingPlayoffs: { draw, dueRound: session.player.round + 2 } },
          tournamentHistory: [summarizeTournamentInstance(draw), ...(worldStateSession.tournamentHistory ?? [])].slice(0,20),
        };
        result.passiveEffects.push('你的赛程已结束。下周淘汰赛打完后，赛事中心会更新冠军和完整战报。');
      } else if (!t || eliminated || isFinal) {
        const completed = completeTournamentInstance(activeTournamentInstance, outcome.success && isFinal);
        const final = completed.stages.at(-1)?.matches[0];
        const finalScore = final?.winnerClubId === final?.teamBClubId
          ? final?.score?.split('-').reverse().join('-') : final?.score;
        completedTournamentInstance = completed;
        completedTournamentDef = t;
        activeTournamentInstance = null;
        worldStateSession = {
          ...worldStateSession,
          activeTournamentInstance,
          tournamentHistory: [
            {
              ...summarizeTournamentInstance(completed),
              resultYear: session.player.year, resultWeek: session.player.week, finalScore,
            },
            ...(worldStateSession.tournamentHistory ?? []),
          ].slice(0, 20),
        };
      } else {
        worldStateSession = {
          ...worldStateSession,
          activeTournamentInstance,
        };
      }
    }

    if (!t || eliminated || isFinal) {
      if (t) {
        nextPlayer = recordTournamentContextMatchResult(
          nextPlayer,
          result.matchStats,
          outcome.success,
          isFinal,
          isFinal && outcome.success,
          aiEvents,
        );
      }
      nextPlayer.pendingMatch = null;
    } else {
      const nextStage = grouped
        ? activeTournamentInstance?.stages.findIndex(s => s.matches.some(m => m.playerMatch && !m.completed))
        : undefined;
      const stageIndex = nextStage !== undefined && nextStage >= 0 ? nextStage : outcome.success ? idx + 1 : idx;
      const nextRound: import('../types.js').PendingMatch['groupRound'] = grouped
        ? activeTournamentInstance?.stages[stageIndex]?.matches.find(m => m.playerMatch && !m.completed)?.groupRound ?? 'knockout'
        : undefined;
      const schedule = bookingAfter(nextPlayer.pendingMatch, outcome.success, nextRound, t.bracket.length - stageIndex - 1);
      const adv = schedule ?? advanceWeek(nextPlayer.year, nextPlayer.week);
      const nextPendingMatch = {
        ...nextPlayer.pendingMatch,
        stageIndex,
        groupRound: nextRound,
        stageLosses: grouped
          ? Number(nextRound === 'losers' || nextRound === 'decider')
          : outcome.success ? 0 : stageLossesAfter,
        resolveYear: adv.year,
        resolveWeek: adv.week,
        currentDay: schedule?.currentDay,
        resolveDay: schedule?.resolveDay,
        opponent: undefined,
      };
      const opponentAssigned = assignPendingMatchOpponent(
        { ...worldStateSession, player: nextPlayer },
        nextPendingMatch,
      );
      worldStateSession = opponentAssigned.session;
      nextPlayer = opponentAssigned.session.player;
      nextPlayer.pendingMatch = opponentAssigned.pendingMatch;
      nextPlayer = advanceTournamentContextStage(nextPlayer, nextPlayer.pendingMatch, t);
    }

    if (!injuryForfeit && !nextPlayer.promotionPending) {
      const promoCheck = checkTournamentPromotion(nextPlayer);
      if (promoCheck.canPromote && promoCheck.to) {
        const cooldownOk = (nextPlayer.promotionCooldown ?? 0) <= nextPlayer.round;
        if (cooldownOk) nextPlayer.promotionPending = promoCheck.to;
      }
    }

    // 赛事结果驱动 teamTrust 变动（人格影响速率）
    if (nextPlayer.roster) {
      const trustBase = outcome.success ? 2 : -3;
      const personalityMult = calcTrustRateMultiplier(nextPlayer.roster, rng);
      const statusMult = nextPlayer.team?.teamStatus === 'trial'
        ? 0.5
        : nextPlayer.team?.teamStatus === 'rotation'
          ? 0.75
          : 1;
      const trustDelta = Math.round(trustBase * personalityMult * statusMult);
      nextPlayer.teamTrust = clampTeamTrust(
        (nextPlayer.teamTrust ?? 50) + trustDelta,
      );
      const rawChemistryDelta = outcome.success ? 1 : (nextPlayer.teamTrust ?? 50) < 30 ? -1 : 0;
      const chemistryDelta = nextPlayer.team?.teamStatus === 'trial' ? 0 : rawChemistryDelta;
      nextPlayer.roster = adjustRosterChemistry(nextPlayer.roster, chemistryDelta);
      if (statusMult < 1) {
        passiveEffects.push(nextPlayer.team?.teamStatus === 'trial' ? '试训定位：队伍收益减半' : '轮换定位：队伍收益降低');
      }
      if (chemistryDelta !== 0) {
        const source = injuryForfeit ? '退赛' : outcome.success ? '比赛获胜' : '比赛失利';
        passiveEffects.push(`${source} · 全队队友默契 ${chemistryDelta > 0 ? '+' : ''}${chemistryDelta}`);
      }
    }
  }

  return {
    player: nextPlayer,
    leaderboard,
    worldStateSession,
    worldTournamentResult,
    completedTournamentInstance,
    completedTournamentDef,
  };
}
