import { planDays } from '../../../shared/calendar.js';
import { advanceWithinPlan } from './dailyCalendar.js';
import { anotherMatchThisWeek, moveToMatch, travelWindow } from './matchDays.js';
import { reportRoundCall } from './leagueMedia.js';
import { currentRivalry, personalHistory, rivalsFor } from './chronicle.js';
import { recordCash, reputationGain, settleEconomy } from './economy.js';
import { economyOf } from '../../../shared/economy.js';
import { hasStaff } from '../../../shared/development.js';
import { careerWorldNews } from './careerWorldNews.js';
import { settleInvestment } from './investment.js';
import { renewalQuote, startContract } from './club.js';
import { settleManagement } from './management.js';
import { settleAmateur } from './amateur.js';
import { applyAmateurEvent } from './amateurEvents.js';
import { settlePlayerScouting } from './playerScouting.js';
import { playLadder, settleLadder } from './ladder.js';
import { settleDirector } from './worldDirector.js';
import { settleLife, settlePressure } from './careerLife.js';
import type { AiEventCacheEnvelope } from '../ai/eventCache.js';
import { buildLeaderboard } from '../data/leaderboard.js';
import { getRoleProfile, roleFitScore } from '../data/roleProfiles.js';
import type {
  Buff,
  EventDef,
  GameSession,
  MatchStats,
  Player,
  RoundResult,
  Stats,
  TeammateRole,
} from '../types.js';
import { applyInjuryRiskTick } from './action.js';
import { advanceWeek } from './calendar.js';
import { finalizePlayerCareerSnapshot } from './careerSnapshot.js';
import { resolvePendingChoice } from './choiceResolution.js';
import { applyTournamentProgress } from './choiceTournament.js';
import { cleanPoachState } from './poach.js';
import { processTeammateDeparture, syncChoiceWorld } from './choiceWorld.js';
import { YOUTH_SALARY_PERCENT } from '../../../shared/clubSalary.js';
import { generateTeamOffer, joinTeamFromOffer, pickPromotionClub } from './club.js';
import {
  BROKE_MENTALITY_DRAIN,
  CAREER_TIME_EXPERIENCE_RAW,
  CONSTITUTION_COLLAPSE,
  FEEL_CAP_DEFAULT,
  GROWTH_CAP,
  IMPLICIT_FAILURE_STRESS,
  INJURY_REST_ROUNDS,
  passiveStressFromMentality,
  STAT_KEYS,
  STRESS_GRACE_ROUNDS,
  STRESS_MAX,
} from './constants.js';
import { recordPractice } from './talent.js';
import { settleDevelopment } from './development.js';
import { settleFandom } from './fandom.js';
import { checkEnding } from './ending.js';
import { isSequenceFinalStep, sequenceResultFields } from './eventSequence.js';
import { substituteRivals, substituteTeammates, substituteTransferTarget } from './events.js';
import { describeMatchTrust } from './match.js';
import { consumeMatchBuffsForScope } from './matchBuffs.js';
import { applyMoneyTransaction } from './money.js';
import {
  clearTeamQualifications,
  defaultQualificationExpiry,
  expireQualificationBatches,
  normalizeQualificationBatches,
} from './qualification.js';
import { processRecoverySystems } from './recovery.js';
import {
  applyCareerExperienceGrowth,
  makeRng,
  applyDelta,
  outcomeEffects,
  outcomeProgression,
  outcomeResourceDelta,
  outcomeStateDelta,
  outcomeTags,
} from './resolver.js';
import { deriveRolePressure, transitionTargets } from './roleTransition.js';
import { continueRound, endActionPhase, pickFollowupDecision } from './roundEvents.js';
import {
  CLUB_INTERVIEW_IDS,
  continueEventSequence,
  isTeamOnboardingEvent,
  pickClubInterviewEvent,
  startTeamOnboardingSequence,
} from './roundPresentation.js';
import { rolloverRoutineActions } from './routineActions.js';
import { PROMOTION_RETRY_ROUNDS } from './stages.js';
import { applyStateDeltaModifiers, consumeTriggeredBuffs } from './stateModifiers.js';
import { applyAutomaticTagCleanup, refreshTagExpiry } from './tags.js';
import {
  adjustRosterChemistry,
  applyTargetTeammateChemistryDelta,
  resolveTeamEventTargets,
  settleSalaryOnDeparture,
} from './team.js';
import { refreshVisibleTeamIdentities } from './teamIdentity.js';
import { cleanupTournamentContext, markTournamentContextEventConsumed } from './tournamentContext.js';
import { ensurePlayerTournamentEntry } from './tournamentInstance.js';
import {
  clampFame,
  clampFatigue,
  clampFeel,
  clampStress,
  clampTeamTrust,
  clampTilt,
  dedupe,
  hashString,
  nowIso,
} from './utils.js';

export { endActionPhase, type EndActionPhaseResult } from './roundEvents.js';

export interface ApplyChoiceResult {
  session: GameSession;
  result: RoundResult;
}

export function applyChoice(
  session: GameSession,
  choiceId: string,
  rollBonus = 0,
  aiEvents?: EventDef[],
  aiEventCache?: AiEventCacheEnvelope,
): ApplyChoiceResult {
  if (session.status !== 'active') throw new Error('session is not active');
  session = ensurePlayerTournamentEntry(session);
  if (!session.player.economy) session = { ...session, player: { ...session.player, economy: economyOf(session.player) } };
  const sessionPhase = session.currentEvent ? 'event' : (session.phase ?? 'action');
  if (sessionPhase !== 'event') throw new Error('not in event phase');
  const travel = travelWindow(session);
  if (travel) session = moveToMatch(session, travel.key, 'match');
  const choice = resolvePendingChoice(session, choiceId, rollBonus, aiEvents, aiEventCache);
  const {
    activeSequence, activeSequenceStep, choiceDef, effectiveActiveSequence,
    eventDef, outcome, pendingMatchSim, rng, seriesContext, tournamentMatch,
  } = choice;
  const willStartClubInterviewSequence = !effectiveActiveSequence &&
    eventDef.id === 'chain-club-response' &&
    outcome.success &&
    Boolean(pickClubInterviewEvent(session.player));
  const chosenStateDelta = outcomeStateDelta(outcome.chosenOutcome);
  const chosenResourceDelta = outcomeResourceDelta(outcome.chosenOutcome);
  const chosenProgression = outcomeProgression(outcome.chosenOutcome);
  const chosenTags = outcomeTags(outcome.chosenOutcome);
  const chosenEffects = outcomeEffects(outcome.chosenOutcome);

  const playedRound = session.player.round + 1;
  const playedDate = { year: session.player.year, week: session.player.week, day: session.player.day ?? 1 };
  const firstDecisionOfWeek = session.history.at(-1)?.playedRound !== playedRound;
  const stageBefore = session.player.stage;
  const wasBroke = session.player.stats.money <= 0;

  // ── 核心属性（resolver 已应用成长）──
  let statsAfterGrowth = outcome.nextStats;
  const passiveEffects: string[] = [];
  const qualificationChanges: string[] = [];
  const tagsAdded = [...outcome.tagsAdded];
  const tagsRemoved = [...outcome.tagsRemoved];

  // ── 成长上限更新 ──
  let growthSpent = (session.player.growthSpent ?? 0) + outcome.growthApplied;
  if (!session.talent && growthSpent > GROWTH_CAP) growthSpent = GROWTH_CAP;

  const existingBuffs = session.player.buffs ?? [];

  // ── 破产处理（money 仍在 stats 中）──
  let brokeStressBump = 0;
  if (statsAfterGrowth.money <= 0) {
    // 资金可能在后续事件中才见底。本周首次见底时立即生效，避免每个分图都受罚。
    const alreadyPenalized = !firstDecisionOfWeek && session.history.some(
      (step) => step.playedRound === playedRound && step.passiveEffects?.includes('broke-mentality-drain'),
    );
    if (!alreadyPenalized) {
      statsAfterGrowth = applyDelta(statsAfterGrowth, { mentality: -BROKE_MENTALITY_DRAIN });
      passiveEffects.push('broke-mentality-drain');
      brokeStressBump = 8;
    }
    if (!wasBroke && !tagsAdded.includes('broke')) tagsAdded.push('broke');
  }

  // ── 压力计算 ──
  let stress = session.player.stress ?? 0;
  let fame = session.player.fame ?? 0;
  const stressBefore = stress;
  const fameBefore = fame;

  const volatile = session.player.volatile ?? { feel: 0, tilt: 0, fatigue: 0 };

  const dramaAmplify = (session.player.roster ?? []).some((tm) => tm.personality === 'drama');
  const feelDeltaRaw = dramaAmplify ? outcome.feelDelta * 1.2 : outcome.feelDelta;
  const tiltDeltaRaw = dramaAmplify ? outcome.tiltDelta * 1.2 : outcome.tiltDelta;
  const stressDeltaRaw = dramaAmplify && chosenStateDelta.stress !== 0
    ? chosenStateDelta.stress * 1.2
    : chosenStateDelta.stress;
  const fameDeltaRaw = dramaAmplify && chosenResourceDelta.fame !== 0
    ? chosenResourceDelta.fame * 1.2
    : chosenResourceDelta.fame;

  const stateContext = {
    actionTag: eventDef.type,
    source: eventDef.type === 'routine'
      ? 'routine' as const
      : eventDef.type === 'match'
        ? 'match' as const
        : 'event' as const,
  };
  const fatigueDeltaBase = dramaAmplify ? outcome.fatigueDelta * 1.2 : outcome.fatigueDelta;
  let stressDeltaBase = 0;
  let stressFromFailure = false;
  if (typeof stressDeltaRaw === 'number' && stressDeltaRaw !== 0) {
    stressDeltaBase = stressDeltaRaw;
  } else if (!outcome.success && !choice.youthReply && choice.poachBuyer !== null) {
    stressDeltaBase = IMPLICIT_FAILURE_STRESS;
    stressFromFailure = true;
  }

  const modifierPlayer = { ...session.player, stats: statsAfterGrowth, buffs: existingBuffs };
  const modifiedState = applyStateDeltaModifiers(
    modifierPlayer,
    { fatigueDelta: fatigueDeltaBase, stressDelta: stressDeltaBase },
    stateContext,
  );
  passiveEffects.push(...modifiedState.passiveEffects);
  const fatigueDeltaRaw = modifiedState.fatigueDelta;
  if (stressDeltaBase !== 0) {
    stress = clampStress(stress + modifiedState.stressDelta);
  }
  if (stressFromFailure) {
    passiveEffects.push('stress-from-failure');
  }
  if (fameDeltaRaw) {
    const gain = pendingMatchSim ? chosenResourceDelta.fame
      : (eventDef.type === 'media' || eventDef.type === 'broadcast') && fameDeltaRaw > 0 && fame >= 25
        ? 0 : reputationGain(fame, fameDeltaRaw);
    fame = clampFame(fame + gain);
  }

  // 同一周内的后续事件、面试或分图不重复计算心态的每周被动效果。
  const mentalityStress = firstDecisionOfWeek ? passiveStressFromMentality(statsAfterGrowth.mentality) : 0;
  if (mentalityStress !== 0) {
    stress = clampStress(stress + mentalityStress);
    passiveEffects.push(mentalityStress > 0 ? 'stress-from-anxiety' : 'stress-decay-mentality');
  }
  if (brokeStressBump > 0) {
    const brokeState = applyStateDeltaModifiers(
      modifierPlayer,
      { fatigueDelta: 0, stressDelta: brokeStressBump },
      { actionTag: 'life', source: 'event' },
    );
    stress = clampStress(stress + brokeState.stressDelta);
    passiveEffects.push(...brokeState.passiveEffects);
    modifiedState.stressReduced = modifiedState.stressReduced || brokeState.stressReduced;
    passiveEffects.push('stress-from-broke');
  }

  let buffs: Buff[] = consumeTriggeredBuffs(existingBuffs, stateContext, {
    growthApplied: outcome.growthApplied > 0 || (
      outcome.growthKey === 'experience' &&
      Math.abs((statsAfterGrowth.experience ?? 0) - (session.player.stats.experience ?? 0)) > 0.001
    ),
    growthKey: outcome.growthKey,
    fatigueApplied: modifiedState.fatigueApplied,
    stressApplied: modifiedState.stressApplied,
    fatigueReduced: modifiedState.fatigueReduced,
    stressReduced: modifiedState.stressReduced,
  });

  if (chosenEffects.buffAdd) {
    const existing = buffs.find((buff) => buff.id === chosenEffects.buffAdd!.id);
    buffs = [
      ...buffs.filter((buff) => buff.id !== chosenEffects.buffAdd!.id),
      existing
        ? {
            ...chosenEffects.buffAdd,
            remainingUses: existing.remainingUses + chosenEffects.buffAdd.remainingUses,
          }
        : chosenEffects.buffAdd,
    ];
  }

  if (eventDef.type === 'match') {
    if (effectiveActiveSequence?.type === 'tournament-series') {
      if (activeSequenceStep?.dynamicEventKind === 'tournament-map') {
        buffs = consumeMatchBuffsForScope(buffs, 'per-map');
      } else if (activeSequenceStep?.dynamicEventKind === 'tournament-series-decider') {
        buffs = consumeMatchBuffsForScope(buffs, 'series');
      }
    } else if (tournamentMatch) {
      buffs = consumeMatchBuffsForScope(buffs, 'series');
    }
  }

  // ── 状态系统更新（feel / tilt / fatigue）──
  const feelCap = session.player.feelCap ?? FEEL_CAP_DEFAULT;
  let feel = clampFeel(volatile.feel + feelDeltaRaw, feelCap);
  let tilt = clampTilt(volatile.tilt + tiltDeltaRaw);
  let fatigue = clampFatigue(volatile.fatigue + fatigueDeltaRaw);

  // Tilt 影响手感：tilt >= 2 → 手感上限降低
  if (tilt >= 2 && feel > 1) feel = clampFeel(feel - 0.5, feelCap);
  // 手感很热但疲劳极高 → 自然衰减
  if (fatigue >= 85 && feel > 0) feel = clampFeel(feel - 1, feelCap);

  // ── 大成功 / 大失败 附加效果 ──
  if (outcome.resultTier === 'critical_success') {
    feel = clampFeel(feel + 1, feelCap);
    stress = clampStress(stress - 5);
    passiveEffects.push('critical-success-bonus');
  } else if (outcome.resultTier === 'critical_failure') {
    feel = clampFeel(feel - 1, feelCap);
    stress = clampStress(stress + 10);
    passiveEffects.push('critical-failure-penalty');
  }

  const feelChange = feel - volatile.feel;
  const tiltChange = tilt - volatile.tilt;


  // ── 受伤/强制休养 ──
  let restRounds = session.player.restRounds ?? 0;
  if (chosenProgression.injuryRestRounds && chosenProgression.injuryRestRounds > 0) {
    restRounds = Math.max(restRounds, chosenProgression.injuryRestRounds);
    if (!tagsAdded.includes('injured')) tagsAdded.push('injured');
    if (restRounds > (session.player.restRounds ?? 0)) {
      passiveEffects.push(`本次休养已记录，之后还需休养 ${restRounds - 1} 周`);
    }
  }
  if (statsAfterGrowth.constitution <= CONSTITUTION_COLLAPSE && restRounds <= 0) {
    restRounds = INJURY_REST_ROUNDS;
    if (!tagsAdded.includes('injured')) tagsAdded.push('injured');
    passiveEffects.push(`强制休养：体质 ${statsAfterGrowth.constitution} 已降至崩溃线 ${CONSTITUTION_COLLAPSE}，休养 ${INJURY_REST_ROUNDS} 回合`);
  }
  // A signed promotion includes a role decision before this week settles.
  // Keep the contract draw keyed to the week in which the offer was played.
  const promotedClub = eventDef.id.startsWith('promotion-') && outcome.success && outcome.teamTierSet
    ? pickPromotionClub(outcome.teamTierSet, session, playedRound)
    : null;
  const sequenceContinues = promotedClub !== null || willStartClubInterviewSequence ||
    (effectiveActiveSequence && !isSequenceFinalStep(effectiveActiveSequence));
  const followup = sequenceContinues || !session.roundPlan || session.roundPlan.servedCount >= session.roundPlan.targetCount
    ? null
    : pickFollowupDecision(session, {
        ...session.player,
        stage: outcome.stageAfter,
        stats: statsAfterGrowth,
        volatile: { feel, tilt, fatigue },
        buffs,
        stress,
        fame,
        restRounds,
        tags: dedupe([
          ...session.player.tags.filter((tag) => !tagsRemoved.includes(tag)),
          ...tagsAdded,
          ...Object.keys(chosenTags.cooldowns),
        ]),
      }, eventDef, { endRun: outcome.endRun, resultTier: outcome.resultTier, tagsAdded }, aiEvents, aiEventCache);
  // A team offer can arrive on match day. Finish onboarding first, then let
  // the player enter this week's draw before advancing the calendar.
  const booking = session.player.pendingMatch;
  const matchAfterOnboarding = effectiveActiveSequence?.type === 'team-onboarding' && booking &&
    booking.resolveYear === session.player.year && booking.resolveWeek === session.player.week;
  const sameWeekFixture = !!(tournamentMatch || choice.injuryMatchResolved) && !choice.injuryForfeit &&
    anotherMatchThisWeek(booking, outcome.success);
  const shouldAdvanceRound = !sameWeekFixture && !sequenceContinues && !followup && !session.queuedEvents?.length && !matchAfterOnboarding;
  if (shouldAdvanceRound) {
    session = advanceWithinPlan(session, planDays(session.player.year, session.player.week));
  }
  const nextRound = session.player.round + (shouldAdvanceRound ? 1 : 0);
  const development = session.player.development;
  let careerExperienceGrowth = 0;
  if (shouldAdvanceRound) {
    const careerGrowth = applyCareerExperienceGrowth(statsAfterGrowth, session.talent ? 0.032 : CAREER_TIME_EXPERIENCE_RAW, session.player.age);
    statsAfterGrowth = careerGrowth.stats;
    careerExperienceGrowth = careerGrowth.grown;
    if (careerExperienceGrowth > 0) passiveEffects.push('career-time-experience');
  }

  // ── 属性变化 delta（用于 RoundResult）──
  const statChanges: Partial<Stats> = {};
  for (const k of STAT_KEYS) {
    const diff = statsAfterGrowth[k] - session.player.stats[k];
    if (Math.abs(diff) > 0.001) statChanges[k] = diff;
  }

  // ── 冷却 tag 处理 ──────────────────────────────────────────────
  // 1. 先剪掉已过期的冷却 tag
  let nextTagExpiry: Record<string, number> = { ...(session.player.tagExpiry ?? {}) };
  const expiredCdTags = Object.entries(nextTagExpiry)
    .filter(([, exp]) => exp <= nextRound)
    .map(([t]) => t);
  for (const t of expiredCdTags) delete nextTagExpiry[t];

  // 2. 组装 nextTags（先去掉 tagsRemoved 和过期冷却 tag，再加 tagsAdded）
  const nextTags = dedupe([
    ...session.player.tags.filter((t) => !tagsRemoved.includes(t) && !expiredCdTags.includes(t)),
    ...tagsAdded,
  ]);

  // 3. 写入本次事件新增的冷却 tag
  const newCooldowns = chosenTags.cooldowns;
  for (const [tag, duration] of Object.entries(newCooldowns)) {
    if (!nextTags.includes(tag)) nextTags.push(tag);
    nextTagExpiry[tag] = nextRound + duration;
  }
  nextTagExpiry = refreshTagExpiry(nextTags, nextTagExpiry, nextRound, tagsAdded);

  const { year: nextYear, week: nextWeek } = shouldAdvanceRound
    ? advanceWeek(session.player.year ?? 1, session.player.week ?? 1)
    : { year: session.player.year ?? 1, week: session.player.week ?? 1 };

  const settlesRestWeek = shouldAdvanceRound && restRounds > 0;

  const fallbackQualificationExpiry = defaultQualificationExpiry(nextYear, nextWeek);
  const normalizedPlayerQualifications = normalizeQualificationBatches(
    session.player.qualificationSlots ?? {},
    session.player.qualificationSlotBatches,
    fallbackQualificationExpiry,
  );
  const normalizedTeamQualifications = normalizeQualificationBatches(
    session.player.teamQualificationSlots ?? {},
    session.player.teamQualificationSlotBatches,
    fallbackQualificationExpiry,
  );
  const activePlayerQualifications = expireQualificationBatches(
    normalizedPlayerQualifications.batches,
    { year: nextYear, week: nextWeek },
  );
  const activeTeamQualifications = expireQualificationBatches(
    normalizedTeamQualifications.batches,
    { year: nextYear, week: nextWeek },
  );
  let nextQualificationSlots = activePlayerQualifications.slots;
  let nextTeamQualificationSlots = activeTeamQualifications.slots;
  let nextQualificationSlotBatches = activePlayerQualifications.batches;
  let nextTeamQualificationSlotBatches = activeTeamQualifications.batches;
  const expiredQualificationCount =
    activePlayerQualifications.expiredCount + activeTeamQualifications.expiredCount;
  if (expiredQualificationCount > 0) {
    qualificationChanges.push(`资格过期：失去 ${expiredQualificationCount} 张资格门票`);
  }

  // ── 行动力重置（赛事比赛周冻结为 0，面试期间减半）────────────────
  const pm = session.player.pendingMatch;
  const isMatchWeek =
    pm !== null &&
    pm !== undefined &&
    pm.resolveYear === nextYear &&
    pm.resolveWeek === nextWeek;
  const isInterviewPhase = nextTags.includes('interview-pending');
  const nextActionPoints = shouldAdvanceRound
    ? isMatchWeek ? 0 : isInterviewPhase ? 50 : 100
    : session.player.actionPoints;

  // ── 商店冷却修剪（过期 round 已过）──────────────────────────────
  const nextShopCooldowns: Record<string, number> = {};
  for (const [itemId, until] of Object.entries(session.player.shopCooldowns ?? {})) {
    if (until > nextRound) nextShopCooldowns[itemId] = until;
  }

  let nextPlayer: Player = {
    ...session.player,
    stats: statsAfterGrowth,
    volatile: { feel, tilt, fatigue },
    buffs,
    growthSpent,
    stage: outcome.stageAfter,
    team: session.player.team,
    round: nextRound,
    tags: nextTags,
    tagExpiry: nextTagExpiry,
    stress,
    fame,
    restRounds,
    year: nextYear,
    week: nextWeek,
    day: shouldAdvanceRound ? 1 : session.player.day,
    age: nextYear > (session.player.year ?? nextYear) ? session.player.age + 1 : session.player.age,
    actionPoints: nextActionPoints,
    roundCombos: shouldAdvanceRound ? [] : session.player.roundCombos,
    shopCooldowns: nextShopCooldowns,
    qualificationSlots: nextQualificationSlots,
    teamQualificationSlots: nextTeamQualificationSlots,
    qualificationSlotBatches: nextQualificationSlotBatches,
    teamQualificationSlotBatches: nextTeamQualificationSlotBatches,
    seasonInjuryRestWeeks: settlesRestWeek
      ? (session.player.seasonInjuryRestWeeks ?? 0) + 1
      : (session.player.seasonInjuryRestWeeks ?? 0),
  };
  if (shouldAdvanceRound) {
    nextPlayer = rolloverRoutineActions(nextPlayer);
  }

  if (eventDef.id.startsWith('amateur-')) {
    applyAmateurEvent(session.player, nextPlayer, eventDef.id, choiceDef.id, passiveEffects);
  }
  let roleTrustDelta = 0;
  if (nextPlayer.team) {
    if (typeof chosenEffects.teamTrustDelta === 'number' && chosenEffects.teamTrustDelta !== 0) {
      const before = nextPlayer.teamTrust ?? 50;
      nextPlayer.teamTrust = clampTeamTrust(before + chosenEffects.teamTrustDelta);
      const applied = nextPlayer.teamTrust - before;
      if (pendingMatchSim) roleTrustDelta = applied;
      else if (applied) passiveEffects.push(`队伍信任 ${applied > 0 ? '+' : ''}${applied}`);
    }
    if (
      nextPlayer.roster &&
      typeof chosenEffects.teamChemistryDelta === 'number' &&
      chosenEffects.teamChemistryDelta !== 0
    ) {
      nextPlayer.roster = adjustRosterChemistry(nextPlayer.roster, chosenEffects.teamChemistryDelta);
      const source = pendingMatchSim ? '位置贡献 · ' : '';
      passiveEffects.push(`${source}全队队友默契 ${chosenEffects.teamChemistryDelta > 0 ? '+' : ''}${chosenEffects.teamChemistryDelta}`);
    }
    const targets = chosenEffects.targetIdentity || chosenEffects.opposingTargetIdentity
      ? resolveTeamEventTargets(nextPlayer, eventDef)
      : undefined;
    if (
      nextPlayer.roster &&
      chosenEffects.targetIdentity &&
      typeof chosenEffects.targetTeammateChemistryDelta === 'number' &&
      chosenEffects.targetTeammateChemistryDelta !== 0
    ) {
      const applied = applyTargetTeammateChemistryDelta(
        nextPlayer,
        chosenEffects.targetIdentity,
        chosenEffects.targetTeammateChemistryDelta,
        targets?.[chosenEffects.targetIdentity],
      );
      nextPlayer = applied.player;
      if (applied.passiveEffect) passiveEffects.push(applied.passiveEffect);
    }
    // 旧存档可能已抽中只剩一名合适队友的站队事件，仅结算可用的主目标。
    if (
      targets !== null &&
      nextPlayer.roster &&
      chosenEffects.opposingTargetIdentity &&
      typeof chosenEffects.opposingTargetTeammateChemistryDelta === 'number' &&
      chosenEffects.opposingTargetTeammateChemistryDelta !== 0
    ) {
      const applied = applyTargetTeammateChemistryDelta(
        nextPlayer,
        chosenEffects.opposingTargetIdentity,
        chosenEffects.opposingTargetTeammateChemistryDelta,
        targets?.[chosenEffects.opposingTargetIdentity],
      );
      nextPlayer = applied.player;
      if (applied.passiveEffect) passiveEffects.push(applied.passiveEffect);
    }
  }

  if (promotedClub) {
    const offer = generateTeamOffer(promotedClub.id, session);
    nextPlayer = joinTeamFromOffer(
      session,
      { ...nextPlayer, pendingOffer: offer },
      offer,
      { contractDispute: false },
    );
    passiveEffects.push(`签约 ${offer.clubName}`);
  }

  // ── 明星/老将 tag 检查与首次获得奖励 ─────────────────────────────
  // veteran tag：顶级赛事（s-main/major）累计参加 4 场即可获得
  const topParticipations =
    (nextPlayer.tierParticipations?.['s-main'] ?? 0) +
    (nextPlayer.tierParticipations?.['major'] ?? 0);
  if (topParticipations >= 4 && !nextTags.includes('veteran')) {
    nextTags.push('veteran');
    tagsAdded.push('veteran');
  }
  // 首次获得 veteran tag：+2 心态 -15 压力
  if (tagsAdded.includes('veteran') && !session.player.tags.includes('veteran')) {
    const bonus = session.talent ? Math.max(0, Math.min(2, Math.floor(session.talent.ceilings.mentality - nextPlayer.stats.mentality))) : 2;
    nextPlayer.stats = applyDelta(nextPlayer.stats, { mentality: bonus });
    nextPlayer.stress = Math.max(0, (nextPlayer.stress ?? 0) - 15);
  }

  if (tournamentMatch && session.player.forceMatchResult) {
    nextPlayer.forceMatchResult = null;
  }

  if (CLUB_INTERVIEW_IDS.has(eventDef.id)) {
    nextPlayer.pendingApplication = null;
  }

  // 家人危机事件触发：无论哪种选择都设永久 CD 防止重复触发
  if (eventDef.id === 'family-crisis-illness' && !nextPlayer.pendingFamilyCrisis) {
    nextPlayer.tagExpiry = { ...(nextPlayer.tagExpiry ?? {}), 'family-crisis-cd': Number.MAX_SAFE_INTEGER };
    if (choiceDef.id !== 'abandon-family') {
      nextPlayer.pendingFamilyCrisis = { amountNeeded: 80, deadlineRound: nextPlayer.round + 4 };
      passiveEffects.push('危机倒计时：4 回合内筹集 80K 手术费，否则职业生涯结束');
    }
  }

  if (
    eventDef.id.startsWith('bailout-team-') &&
    !choiceDef.isRefusal &&
    nextPlayer.team &&
    nextPlayer.salaryTracker &&
    !nextPlayer.salaryTracker.salaryRestoreRound
  ) {
    const originalMonthlySalary = nextPlayer.team.monthlySalary;
    nextPlayer.team = {
      ...nextPlayer.team,
      monthlySalary: Math.floor(originalMonthlySalary * 0.8),
    };
    nextPlayer.salaryTracker = {
      ...nextPlayer.salaryTracker,
      originalMonthlySalary,
      salaryRestoreRound: nextPlayer.round + 12,
    };
    passiveEffects.push('战队垫款：未来 12 周薪资临时下调 20%');
  }

  // 月薪入账：每 4 回合结算一次，入队后从 salaryTracker.lastPayRound 起算
  // 必须在 processRecoverySystems 之前结算，确保到期的家人危机检查能看到当回合薪资
  if (shouldAdvanceRound && nextPlayer.team && nextPlayer.salaryTracker) {
    if (
      nextPlayer.salaryTracker.salaryRestoreRound &&
      nextPlayer.round >= nextPlayer.salaryTracker.salaryRestoreRound
    ) {
      nextPlayer.team = {
        ...nextPlayer.team,
        monthlySalary: nextPlayer.salaryTracker.originalMonthlySalary ?? nextPlayer.team.monthlySalary,
      };
      const restoredTracker = { ...nextPlayer.salaryTracker };
      delete restoredTracker.originalMonthlySalary;
      delete restoredTracker.salaryRestoreRound;
      nextPlayer.salaryTracker = restoredTracker;
      passiveEffects.push('临时薪资下调结束，月薪恢复');
    }

    const roundsSinceLastPay = nextPlayer.round - nextPlayer.salaryTracker.lastPayRound;
    if (roundsSinceLastPay >= nextPlayer.salaryTracker.payCycle) {
      const paid = applyMoneyTransaction(nextPlayer, nextPlayer.team.monthlySalary);
      recordCash(nextPlayer, 'pay', paid);
      nextPlayer.salaryTracker = {
        ...nextPlayer.salaryTracker,
        lastPayRound: nextPlayer.round,
      };
      passiveEffects.push(paid === nextPlayer.team.monthlySalary
        ? `月薪入账 +${paid}K`
        : `资金达到上限，本月工资实际到账 ${paid}K`);
    }
  }

  if (
    nextPlayer.team?.teamStatus &&
    !(nextPlayer.team.scoutedTrial && nextPlayer.team.teamStatus === 'trial') &&
    !nextPlayer.management?.rotation &&
    nextPlayer.team.teamStatus !== 'starter' &&
    nextPlayer.team.teamStatusUntilRound &&
    nextPlayer.round >= nextPlayer.team.teamStatusUntilRound
  ) {
    nextPlayer.team = {
      ...nextPlayer.team,
      teamStatus: 'starter',
    };
    delete nextPlayer.team.teamStatusUntilRound;
    passiveEffects.push('队伍定位更新：你已进入首发名单');
  }

  const recoveryEffects: string[] = [];
  if (shouldAdvanceRound || eventDef.id.startsWith('bailout-')) {
    processRecoverySystems(nextPlayer, eventDef.id, recoveryEffects, choiceDef, {
      processLivingEconomy: shouldAdvanceRound,
      rng: makeRng(hashString(`${session.id}:housing:${nextRound}`)),
    });
    passiveEffects.push(...recoveryEffects);
  }

  // End-of-week checks use the actual closing state, including payday,
  // housing incidents, repayments and staff. A map or a break is not a week.
  if (shouldAdvanceRound) {
    if (development) {
      const competition = pendingMatchSim && development.plan === 'compete' ? 2 : 0;
      const relief = (development.plan === 'balance' ? 2 : 0) + (hasStaff(development, 'mental') ? 3 : 0);
      nextPlayer.stress = clampStress(nextPlayer.stress + competition - relief);
      if (hasStaff(development, 'recovery')) nextPlayer.volatile.fatigue = clampFatigue(nextPlayer.volatile.fatigue - 4);
    }
    const clash = pendingMatchSim && currentRivalry(session);
    if (clash) {
      const before = nextPlayer.stress;
      const personal = clash.leftId === 'player' || (clash.kind === 'duel' && clash.rightId === 'player');
      nextPlayer.stress = clampStress(before + (outcome.success ? -3 : personal ? 4 : 2));
      const delta = nextPlayer.stress - before;
      const meeting = clash.leftWins + clash.rightWins ? '再次交手' : '自结怨以来首次交手';
      const result = outcome.success ? '你所在的队伍获胜' : '你所在的队伍失利';
      const pressure = delta ? '，压力 ' + (delta > 0 ? '+' : '') + delta : '';
      passiveEffects.push(`${clash.leftName} 与 ${clash.rightName} ${meeting}，${result}${pressure}。`);
    }
    settlePressure(session, nextPlayer, pendingMatchSim ? outcome.success : undefined, passiveEffects);
    const streak = session.player.stressMaxRounds ?? 0;
    nextPlayer.stressMaxRounds = nextPlayer.stress >= STRESS_MAX ? streak + 1 : 0;
    if (nextPlayer.stressMaxRounds) passiveEffects.push(`stress-pegged-${Math.min(nextPlayer.stressMaxRounds, STRESS_GRACE_ROUNDS)}`);
    else if (streak) passiveEffects.push('stress-eased');
    const acceptedHelp = eventDef.id.startsWith('bailout-') && !choiceDef.isRefusal;
    nextPlayer.consecutiveBrokeRounds = nextPlayer.stats.money > 0 || acceptedHelp
      ? 0 : (session.player.consecutiveBrokeRounds ?? 0) + 1;
  }
  if (nextPlayer.stress >= STRESS_MAX && !nextPlayer.tags.includes('breaking-down')) {
    nextPlayer.tags = [...nextPlayer.tags, 'breaking-down'];
    tagsAdded.push('breaking-down');
  } else if (nextPlayer.stress < STRESS_MAX && nextPlayer.tags.includes('breaking-down')) {
    nextPlayer.tags = nextPlayer.tags.filter(tag => tag !== 'breaking-down');
    tagsRemoved.push('breaking-down');
  }

  if (!nextPlayer.team && nextPlayer.roster) {
    nextPlayer.roster = null;
  }

  if (!nextPlayer.team) {
    nextPlayer.activeRole = null;
    nextPlayer.teamTrust = 0;
  }

  if (isTeamOnboardingEvent(eventDef.id)) {
    // Even a hesitant acceptance starts a trial in the assigned role.
    if (choiceDef.id === 'accept-role' && nextPlayer.roster) {
      const filledRoles = new Set(nextPlayer.roster.map((tm) => tm.role));
      const allRoles: TeammateRole[] = ['IGL', 'AWPer', 'Entry', 'Support', 'Lurker'];
      const openRoles = allRoles.filter((r) => !filledRoles.has(r));
      const assigned = nextPlayer.team?.scoutedTrial?.role ?? (openRoles.length > 0
        ? openRoles[Math.floor(rng() * openRoles.length)]!
        : (nextPlayer.preferredRole ?? 'Entry'));
      nextPlayer.activeRole = assigned;
      passiveEffects.push(`${outcome.success ? '教练安排' : '教练安排试打'} · ${getRoleProfile(assigned).label}`);
      nextPlayer.activeRoleRounds = 0;
    } else if (choiceDef.id === 'stay-flexible') {
      nextPlayer.activeRole = null;
      nextPlayer.activeRoleRounds = 0;
    }
  }

  if (nextPlayer.activeRole && nextPlayer.preferredRole && nextPlayer.activeRole !== nextPlayer.preferredRole) {
    nextPlayer.roleCrystallized = false;
  }

  if (shouldAdvanceRound && nextPlayer.activeRole) {
    nextPlayer.activeRoleRounds = (nextPlayer.activeRoleRounds ?? 0) + 1;
    if (
      nextPlayer.activeRoleRounds >= 24 &&
      !nextPlayer.roleCrystallized &&
      !nextPlayer.tags.includes('role-crystallize-cd')
    ) {
      const fit = roleFitScore(nextPlayer, nextPlayer.activeRole);
      const pressure = deriveRolePressure(nextPlayer, session.history);
      if (fit >= 70 && pressure <= 30) {
        nextPlayer.preferredRole = nextPlayer.activeRole;
        nextPlayer.roleCrystallized = true;
        nextPlayer.tags = nextPlayer.tags.filter((tag) => tag !== 'role-confusion');
        delete nextPlayer.tagExpiry['role-confusion'];
        if (!nextPlayer.tags.includes('role-crystallize-cd')) nextPlayer.tags.push('role-crystallize-cd');
        nextPlayer.tagExpiry['role-crystallize-cd'] = nextPlayer.round + 24;
        passiveEffects.push('位置已确定：你已成为公认的' + getRoleProfile(nextPlayer.activeRole).label);
      } else {
        nextPlayer.activeRoleRounds = 18;
        if (!nextPlayer.tags.includes('role-crystallize-cd')) nextPlayer.tags.push('role-crystallize-cd');
        nextPlayer.tagExpiry['role-crystallize-cd'] = nextPlayer.round + 8;
        const requirements = [
          fit < 70 ? `位置适配度 ${fit}，需达到 70` : '',
          pressure > 30 ? `位置压力 ${pressure}，需降至 30 或以下` : '',
        ].filter(Boolean);
        passiveEffects.push(`${getRoleProfile(nextPlayer.activeRole).label}位置尚未确定：${requirements.join('，')}。8 周后重新评估。`);
      }
    }
  }

  if (eventDef.id === 'chain-role-transition-start') {
    const eligible = transitionTargets(session.player);
    nextPlayer.tags = nextPlayer.tags.filter((tag) => tag !== 'role-transition-eligible');
    if (choiceDef.id === 'commit-transition' && outcome.success) {
      if (eligible.length > 0) {
        const target = eligible[Math.floor(rng() * eligible.length)]!;
        const startedRound = session.player.round;
        const resolveRound = startedRound + 3 + Math.floor(rng() * 3);
        nextPlayer.roleTransition = { targetRole: target, startedRound, resolveRound };
        nextPlayer.roleCrystallized = false;
        passiveEffects.push(`转型训练：目标为${getRoleProfile(target).label}，预计 ${resolveRound - startedRound} 周后试训，遇比赛顺延。`);
      } else {
        // Legacy saves can already be paused on an offer without a valid target.
        passiveEffects.push('目前没有符合条件的新位置，暂不转型。');
        nextPlayer.tags = nextPlayer.tags.filter((tag) => tag !== 'role-transition-cd');
        delete nextPlayer.tagExpiry['role-transition-cd'];
      }
    } else {
      nextPlayer.roleTransition = null;
    }
  }

  if (eventDef.id === 'chain-role-transition-resolve') {
    if (choiceDef.id === 'prove-transition' && outcome.success && nextPlayer.roleTransition) {
      const targetRole = nextPlayer.roleTransition.targetRole;
      nextPlayer.preferredRole = targetRole;
      nextPlayer.activeRole = targetRole;
      nextPlayer.activeRoleRounds = 0;
      nextPlayer.roleCrystallized = false;
      passiveEffects.push('转型成功：你开始担任' + getRoleProfile(targetRole).label);
    }
    nextPlayer.roleTransition = null;
  }

  // ── 队友转会预警：更新 pendingDeparture 状态 ─────────────────────
  if (eventDef.id === 'chain-teammate-transfer-rumor' && nextPlayer.pendingDeparture) {
    nextPlayer.pendingDeparture = { ...nextPlayer.pendingDeparture, rumorShown: true };
  }

  if (eventDef.id === 'chain-teammate-transfer-reveal' && nextPlayer.pendingDeparture) {
    // Even if the pressure has reached its limit, leave one action phase for retention.
    nextPlayer.pendingDeparture = {
      ...nextPlayer.pendingDeparture,
      rumorShown: true,
      revealed: true,
      lockedUntilRound: Math.max(nextPlayer.pendingDeparture.lockedUntilRound ?? 0, session.player.round + 2),
    };
    const isEarlyAction =
      (choiceDef.id === 'contact-coach' && outcome.success) ||
      (choiceDef.id === 'confront-teammate' && outcome.success);
    if (isEarlyAction) {
      nextPlayer.pendingDeparture = { ...nextPlayer.pendingDeparture, earlyRecruit: true };
    }
    // 质询成功：队友承认，信任小幅下滑
    if (choiceDef.id === 'confront-teammate' && outcome.success && nextPlayer.roster) {
      nextPlayer.teamTrust = clampTeamTrust((nextPlayer.teamTrust ?? 50) - 5);
    }
  }

  if (eventDef.id === 'chain-contract-renewal' && nextPlayer.team &&
      (choiceDef.id === 'renew-stay' || choiceDef.id === 'negotiate-raise')) {
    // Both outcomes sign a contract. The check determines whether the
    // negotiation goes well. The pay cycle already settled above is unchanged.
    nextPlayer.contractRenewals = (nextPlayer.contractRenewals ?? 0) + 1;
    const quote = renewalQuote(session);
    if ((choiceDef.id === 'negotiate-raise' && outcome.success) || quote !== (nextPlayer.salaryTracker?.originalMonthlySalary ?? nextPlayer.team.monthlySalary)) {
      const tracker = nextPlayer.salaryTracker;
      const previous = tracker?.originalMonthlySalary ?? nextPlayer.team.monthlySalary;
      const salary = choiceDef.id === 'negotiate-raise' && outcome.success
        ? quote + Math.max(1, Math.round(quote * 0.1)) : quote;
      if (tracker?.originalMonthlySalary !== undefined) {
        nextPlayer.salaryTracker = { ...tracker, originalMonthlySalary: salary };
        nextPlayer.team = { ...nextPlayer.team, monthlySalary: Math.floor(salary * 0.8) };
      } else {
        nextPlayer.team = { ...nextPlayer.team, monthlySalary: salary };
      }
      passiveEffects.push(`续约后合同月薪 ${previous}K → ${salary}K`);
    } else {
      passiveEffects.push('续约完成，合同月薪不变');
    }
    nextPlayer = startContract(nextPlayer, session);
  }

  const isConflictDeparture =
    eventDef.id === 'chain-team-fired' ||
    (eventDef.id === 'chain-team-conflict' && chosenTags.add.includes('bad-blood'));
  const isTeamDeparture =
    (eventDef.id === 'chain-team-fired' && (choiceDef.id === 'accept-gracefully' || !outcome.success)) ||
    (eventDef.id === 'chain-contract-renewal' && choiceDef.id === 'leave-team') ||
    (eventDef.id === 'chain-team-conflict' && chosenTags.add.includes('bad-blood'));

  if (isTeamDeparture) {
    const settlement = settleSalaryOnDeparture(nextPlayer);
    if (settlement > 0) passiveEffects.push(`离队薪资结清 +${settlement}K`);

    // bad-blood 仅在冲突性离队时添加，合约到期正常分手不加
    if (isConflictDeparture && !tagsAdded.includes('bad-blood')) tagsAdded.push('bad-blood');

    if (nextPlayer.roster && nextPlayer.roster.length > 0 && rng() < 0.5) {
      if (!tagsAdded.includes('old-teammate-contact')) {
        tagsAdded.push('old-teammate-contact');
        passiveEffects.push('留下了一位前队友的联系方式');
      }
    }

    // Departure choices add these after the ordinary outcome was resolved.
    nextPlayer.tags = dedupe([...nextPlayer.tags, ...tagsAdded.filter(tag =>
      tag === 'old-teammate-contact' || tag === 'bad-blood')]);
    nextPlayer.tagExpiry = refreshTagExpiry(nextPlayer.tags, nextPlayer.tagExpiry, nextPlayer.round, tagsAdded);
    nextPlayer.roster = null;
    Object.assign(nextPlayer, clearTeamQualifications(nextPlayer, qualificationChanges));
    if (eventDef.id === 'chain-contract-renewal') {
      nextPlayer = {
        ...finalizePlayerCareerSnapshot(nextPlayer),
        team: null,
        activeRole: null,
        roleTransition: null,
        roleCrystallized: false,
        activeRoleRounds: 0,
        teamTrust: 0,
        consecutiveLosses: 0,
      };
    }
  }

  // Roster progression is settled with the corresponding world players each season.
  if (shouldAdvanceRound && nextPlayer.roster) nextPlayer = refreshVisibleTeamIdentities(nextPlayer);

  if (eventDef.type === 'tournament-context') {
    nextPlayer = markTournamentContextEventConsumed(nextPlayer, eventDef.id);
  }

  // 强制休养每周只恢复一次，最后一周也必须先恢复再扣除剩余周数。
  const inSeries = effectiveActiveSequence?.type === 'tournament-series' &&
    activeSequenceStep?.dynamicEventKind !== 'tournament-series-decider';
  if (!inSeries && (restRounds === 0 || settlesRestWeek)) {
    nextPlayer = applyInjuryRiskTick(
      nextPlayer,
      eventDef.type === 'match'
        ? 'match'
        : eventDef.type === 'rest'
          ? 'rest'
          : 'routine',
      passiveEffects,
    );
  }
  if (settlesRestWeek) {
    nextPlayer.restRounds -= 1;
    if (nextPlayer.restRounds === 0) passiveEffects.push('rest-completed');
  }

  const teamSnapshot = session.player.team
    ? {
        clubId: session.player.team.clubId,
        name: session.player.team.name,
        tag: session.player.team.tag,
        region: session.player.team.region,
        tier: session.player.team.tier,
      }
    : pendingMatchSim && session.player.amateur ? {
        clubId: session.player.amateur.id, name: session.player.amateur.name,
        tag: session.player.amateur.name, region: session.player.originRegion, tier: 'amateur' as const,
      } : undefined;

  nextPlayer = applyAutomaticTagCleanup(nextPlayer, tagsRemoved);

  const result: RoundResult = {
    round: nextPlayer.round,
    playedRound,
    eventId: eventDef.id,
    eventType: eventDef.type,
    eventTitle: eventDef.title,
    teamSnapshot,
    opponentSnapshot: pendingMatchSim && session.player.pendingMatch?.opponent ? {
      clubId:session.player.pendingMatch.opponent.clubId, name:session.player.pendingMatch.opponent.name
    } : undefined,
    choiceId: choiceDef.id,
    choiceLabel: choiceDef.label,
    success: outcome.success,
    resultTier: outcome.resultTier,
    roll: outcome.roll,
    dc: outcome.dc,
    naturalRoll: outcome.naturalRoll,
    narrative: outcome.chosenOutcome.narrative,
    statChanges,
    newStats: nextPlayer.stats,
    stageBefore,
    stageAfter: outcome.stageAfter,
    tagsAdded,
    tagsRemoved,
    passiveEffects,
    qualificationChanges,
    stressChange: nextPlayer.stress - stressBefore,
    fameChange: nextPlayer.fame - fameBefore,
    feelChange,
    tiltChange,
    fatigueChange: nextPlayer.volatile.fatigue - volatile.fatigue,
    buffsAdded: chosenEffects.buffAdd ? [chosenEffects.buffAdd] : [],
    playedDate,
    matchDay: pendingMatchSim || choice.injuryForfeit ? booking?.resolveDay : undefined,
    roundCall: pendingMatchSim?.roundCall,
    matchStats: pendingMatchSim
      ? {
          roundCall: pendingMatchSim.roundCall,
          kills: pendingMatchSim.kills,
          deaths: pendingMatchSim.deaths,
          assists: pendingMatchSim.assists,
          headshotRate: pendingMatchSim.headshotRate,
          rating: pendingMatchSim.rating,
          teamScore: pendingMatchSim.teamScore,
          enemyScore: pendingMatchSim.enemyScore,
        } satisfies MatchStats
      : undefined,
    ...(activeSequence ? sequenceResultFields(activeSequence) : {}),
    createdAt: nowIso(),
  };

  if (seriesContext && activeSequenceStep?.dynamicEventKind === 'tournament-map') {
    const mapIndex = seriesContext.maps.length;
    const mapNumber = choice.tournamentSeriesMapResult?.mapNumber ?? mapIndex + 1;
    const mapName = choice.tournamentSeriesMapResult?.mapName ?? seriesContext.mapPool[mapIndex] ?? `Map ${mapNumber}`;
    result.seriesStepKind = 'map';
    result.seriesMapIndex = mapNumber;
    result.seriesMapCount = seriesContext.mapPool.length;
    result.seriesMapName = mapName;
  } else if (seriesContext && activeSequenceStep?.dynamicEventKind === 'tournament-break') {
    const lastMap = seriesContext.maps[seriesContext.maps.length - 1];
    result.seriesStepKind = 'break';
    result.seriesMapIndex = lastMap?.mapNumber ?? seriesContext.maps.length;
    result.seriesMapCount = seriesContext.mapPool.length;
    result.seriesMapName = lastMap?.mapName;
  } else if (seriesContext && (choice.injuryMatchResolved || activeSequenceStep?.dynamicEventKind === 'tournament-series-decider')) {
    result.seriesStepKind = 'final';
    result.seriesScore = { player: seriesContext.playerMapWins, opponent: seriesContext.opponentMapWins };
    result.seriesMapCount = seriesContext.mapPool.length;
    result.seriesMaps = seriesContext.maps.map((map) => ({
      mapNumber: map.mapNumber,
      mapName: map.mapName,
      teamScore: map.teamScore,
      enemyScore: map.enemyScore,
      roundCall: map.roundCall,
    }));
  }

  if (eventDef.type === 'routine' && choiceId === 'ranked-grind') {
    const { ladder, report } = playLadder(session, outcome.success);
    nextPlayer.ladder = ladder;
    result.narrative = report + result.narrative;
  }
  const trustBeforeResult = nextPlayer.teamTrust ?? 50;
  const tournament = applyTournamentProgress(session, nextPlayer, result, choice, aiEvents);
  recordPractice(tournament.player, outcome.growthKey, outcome.growthApplied);
  const developed = settleDevelopment(session, tournament.player, result, outcome.endRun);
  nextPlayer = developed.player;
  if (developed.talent) tournament.worldStateSession = { ...tournament.worldStateSession, talent: developed.talent };
  // Include trophies and series milestones earned in the final week.
  const ending = checkEnding(nextPlayer, outcome.endRun, outcome.endReason);
  if (pendingMatchSim || choice.injuryForfeit) {
    const resultDelta = (nextPlayer.teamTrust ?? 50) - trustBeforeResult;
    const trustEffect = describeMatchTrust(roleTrustDelta, resultDelta, outcome.success, choice.injuryForfeit);
    if (trustEffect) passiveEffects.push(trustEffect);
  }

  if (eventDef.id.startsWith('promotion-')) {
    if (nextPlayer.stage !== stageBefore) {
      nextPlayer.promotionPending = null;
    } else {
      nextPlayer.promotionPending = null;
      nextPlayer.promotionCooldown = nextPlayer.round + PROMOTION_RETRY_ROUNDS;
    }
  }

  const departure = processTeammateDeparture(
    session, tournament.worldStateSession, nextPlayer, shouldAdvanceRound, passiveEffects, rng,
  );
  nextPlayer = departure.player;

  if (nextPlayer.forceNextEvent && nextPlayer.forceNextEvent === eventDef.id) {
    nextPlayer.forceNextEvent = null;
  }

  if (shouldAdvanceRound) {
    nextPlayer = cleanupTournamentContext(nextPlayer);
  }

  nextPlayer = applyAutomaticTagCleanup(nextPlayer, tagsRemoved);

  // Show only effective changes. Cleanup can immediately revoke an ineligible
  // tag, and some event prerequisites are derived rather than stored.
  result.tagsAdded = dedupe(tagsAdded).filter((tag) =>
    !session.player.tags.includes(tag) && nextPlayer.tags.includes(tag));
  result.tagsRemoved = dedupe(tagsRemoved).filter((tag) =>
    session.player.tags.includes(tag) && !nextPlayer.tags.includes(tag));

  const target = session.player.roster?.find((tm) => tm.id === session.player.pendingDeparture?.slotId);
  result.narrative = substituteTransferTarget(result.narrative, target?.name ?? '队友');
  result.choiceLabel = substituteTransferTarget(result.choiceLabel, target?.name ?? '队友');
  result.narrative = substituteRivals(result.narrative, nextPlayer.rivals);
  result.narrative = substituteTeammates(result.narrative, nextPlayer.roster ?? []);
  result.eventTitle = substituteRivals(result.eventTitle, nextPlayer.rivals);
  result.eventTitle = substituteTeammates(result.eventTitle, nextPlayer.roster ?? []);

  const continuation = continueEventSequence(session, nextPlayer, result, ending, choice);
  if (continuation) {
    reportRoundCall(session, continuation.session, result);
    return continuation;
  }

  if (choice.poachBuyer && outcome.success) {
    const buyer = choice.poachBuyer;
    const offer = generateTeamOffer(buyer.id, session);
    nextPlayer.pendingOffer = { ...offer, clubName: buyer.name, tag: buyer.tag, region: buyer.region };
    result.narrative = buyer.name + '已发来正式邀请。你可以先看合同，再决定是否转会。';
  }

  if (choice.youthReply) {
    const { clubId, teamStatus } = choice.youthReply;
    const applicationTags = new Set([
      'applying',
      'application-youth-score-ready',
      'application-response-ready',
      'application-path-open-match',
      'application-path-talent',
      'interview-pending',
      'interview-ready',
      'club-origin-match',
      'club-origin-regional',
      'club-origin-mismatch',
      'club-origin-open',
      'club-exception-ready',
      'club-exception-strength',
      'club-exception-roster',
      'club-exception-scouted',
      'club-exception-roster-window',
      'club-exception-referenced',
    ]);
    nextPlayer.pendingApplication = null;
    nextPlayer.tags = nextPlayer.tags.filter((tag) => !applicationTags.has(tag));
    if (nextPlayer.tagExpiry) {
      nextPlayer.tagExpiry = { ...nextPlayer.tagExpiry };
      for (const tag of applicationTags) delete nextPlayer.tagExpiry[tag];
    }
    if (!teamStatus) {
      nextPlayer.tags = dedupe([...nextPlayer.tags, 'club-rejected-notify']);
    } else {
      const offer = generateTeamOffer(clubId, { ...session, player: nextPlayer });
      const teamStatusUntilRound = teamStatus === 'starter'
        ? undefined
        : teamStatus === 'rotation'
          ? nextPlayer.round + 12
          : nextPlayer.round + 8;
      const monthlySalary = Math.max(1, Math.floor(offer.monthlySalary * YOUTH_SALARY_PERCENT[teamStatus] / 100));
      nextPlayer.pendingOffer = {
        ...offer,
        monthlySalary,
        teamStatus,
        ...(teamStatusUntilRound ? { teamStatusUntilRound } : {}),
        joinMode: teamStatus === 'starter'
          ? 'fill-vacancy'
          : teamStatus === 'rotation'
            ? 'rotation'
            : 'trial-sixth',
      };
    }
  }

  const worldSession = cleanPoachState(syncChoiceWorld(session, departure.session, nextPlayer, result, tournament));
  reportRoundCall(session, worldSession, result);
  const rejected = choice.youthReply && !choice.youthReply.teamStatus ? choice.youthReply.clubId
    : !outcome.success && (CLUB_INTERVIEW_IDS.has(eventDef.id) || eventDef.id==='chain-club-response')
      ? session.player.pendingApplication?.clubId : undefined;
  if (rejected && worldSession.worldClubs) {
    const clubName = session.player.pendingApplication?.clubName ?? '俱乐部';
    const text = `${nextPlayer.name} 的${choice.youthReply?'青训申请':'入队面试'}未获 ${clubName} 通过。`;
    worldSession.worldClubs = personalHistory(worldSession.worldClubs,{ id:'player',name:nextPlayer.name },
      rejected,text,`application:${rejected}:${nextPlayer.round}`);
    result.passiveEffects.push('你记住了这次落选，以后在赛场上还有机会证明自己。');
  }
  if (isTeamDeparture && isConflictDeparture && session.player.team && worldSession.worldClubs) {
    const former = session.player.team;
    worldSession.worldClubs = personalHistory(worldSession.worldClubs, { id:'player',name:nextPlayer.name },
      former.clubId, `${nextPlayer.name} 与 ${former.name} 在阵容分歧中分道扬镳。`,`conflict:${former.clubId}:${nextPlayer.round}`);
  }
  const closed = tournament.completedTournamentDef;
  const final = !!closed && session.player.pendingMatch?.stageIndex === closed.bracket.length - 1;
  if (shouldAdvanceRound) {
    if (!ending) settlePlayerScouting(session, worldSession, result);
    settleAmateur(session, worldSession, result);
    settleManagement(session, worldSession, result);
    if (!ending) settleLadder(session, worldSession, result);
    worldSession.player = settleInvestment(worldSession);
  }
  worldSession.player = { ...worldSession.player, rivals: rivalsFor(worldSession.worldClubs,worldSession.player) };
  const leaderboard = buildLeaderboard(worldSession, tournament.leaderboard);
  if (shouldAdvanceRound) {
    worldSession.leaderboard = leaderboard;
    settleLife(session, worldSession, result);
  }
  worldSession.player = settleEconomy(session.player, worldSession.player, result,
    result.eventType === 'match' && result.matchStats ? outcome.moneyDelta : 0, final, shouldAdvanceRound);
  worldSession.player = settleFandom(session, worldSession, result, rejected);
  if (shouldAdvanceRound) {
    settleDirector(session, worldSession, result, aiEventCache?.director);
    const stories = careerWorldNews(worldSession, result);
    if (stories.length) worldSession.weeklyNews = [...(worldSession.weeklyNews ?? []), ...stories];
  }
  result.newStats = worldSession.player.stats;
  if (promotedClub && !ending) {
    // Preserve both the weekly plan and any queued events from older saves.
    return {
      session: startTeamOnboardingSequence({ ...worldSession, leaderboard, updatedAt: nowIso() }, 'promotion'),
      result,
    };
  }
  const next = continueRound(session, result, ending, worldSession, leaderboard, followup);
  if (!ending && sameWeekFixture && next.session.phase === 'action' && next.session.player.pendingMatch) {
    next.session = endActionPhase(next.session, aiEvents, aiEventCache).session;
  }
  return next;
}
