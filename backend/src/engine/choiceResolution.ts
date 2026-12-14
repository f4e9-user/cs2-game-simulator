import { type AiEventCacheEnvelope, resolveAiEventById } from '../ai/eventCache.js';
import { MAP_POOL } from '../../../shared/mapPool.js';
import type { RoundPreview } from '../../../shared/roundCalls.js';
import { getEventById } from '../data/events/index.js';
import { getTournament } from '../data/tournaments.js';
import { getTrait } from '../data/traits.js';
import type { EventDef, GameEventPublic, GameSession, Player, TeamOffer } from '../types.js';
import { restoreTournamentSeriesSequenceFromEvent } from './choiceSequences.js';
import { clubApplicationRollBonus } from './club.js';
import { getCurrentSequenceStep, resolveSequenceEventForStep } from './eventSequence.js';
import { buildInjuryAwareTournamentEvent, buildTournamentPrepEvent } from './events.js';
import {
  aggregateSeriesMatchResult,
  applyForcedMatchResult,
  buildMatchResolveResult,
  buildTournamentForfeitResolveResult,
  buildTournamentMapResolveResult,
  injuryAdjustedPlayer,
  matchSimToTournamentMapResult,
} from './match.js';
import { playerWithSeriesBuffSnapshot } from './matchBuffs.js';
import { type MatchContext, type MatchSimResult, previewMatchRound, simulateMatch } from './matchSimulator.js';
import { mapAdvantage } from './mapPool.js';
import { playerMatchPlan } from './matchReport.js';
import { isPoachEvent, poachTarget } from './poach.js';
import { makeRng, resolveChoice, type ResolveResult } from './resolver.js';
import type { TournamentMapResult, TournamentSeriesContext } from './tournamentSeries.js';
import { hashString } from './utils.js';

function buildLegacyAiFallbackEvent(event: GameEventPublic): EventDef {
  const choices = event.choices.length > 0 ? event.choices : [{
    id: 'continue',
    label: '继续',
    description: '继续处理这条旧 AI 事件',
  }];

  return {
    id: event.id,
    type: event.type,
    title: event.title || '临时事件',
    narrative: event.narrative || '旧存档中的 AI 事件已失效，系统使用兼容事件继续结算。',
    stages: ['rookie', 'youth', 'second', 'pro'],
    difficulty: 0,
    choices: choices.map((choice) => ({
      id: choice.id,
      label: choice.label,
      description: choice.description,
      check: {
        primary: 'mentality',
        dc: 0,
      },
      success: {
        narrative: '你把这件事先处理完了。',
      },
      failure: {
        narrative: '你把这件事先勉强处理过去。',
      },
    })),
  };
}

export type PendingChoice = ReturnType<typeof resolvePendingChoice>;

function scheduledMap(
  session: GameSession,
  eventId: string,
  sequence: GameSession['activeEventSequence'],
) {
  const step = sequence && getCurrentSequenceStep(sequence);
  const series = sequence?.type === 'tournament-series' && step?.dynamicEventKind === 'tournament-map'
    ? sequence.context as unknown as TournamentSeriesContext
    : undefined;
  const single = /^tournament-(.+)--(\d+)$/.exec(eventId);
  if (!series && (!single || sequence?.type === 'tournament-series')) return;
  const tournament = getTournament(series?.tournamentId ?? single![1]!);
  const stageIndex = series?.stageIndex ?? Number(single![2]);
  const stage = tournament?.bracket[stageIndex];
  if (!tournament || !stage) return;

  const pending = session.player.pendingMatch;
  const plan = playerMatchPlan(session);
  // The event id also identifies the map if an old save lost its sequence.
  const number = Number(/-map-(\d+)$/.exec(eventId)?.[1]) || (series?.maps.length ?? 0) + 1;
  const index = number - 1;
  const restored = !session.activeEventSequence && series;
  const mapName = (restored && plan ? plan.veto.maps[index] : series?.mapPool[index])
    ?? plan?.veto.maps[index] ?? stage.mapPool?.[index] ?? MAP_POOL[index] ?? `Map ${number}`;
  const player = series ? playerWithSeriesBuffSnapshot(session.player, series) : session.player;
  const context: MatchContext = {
    tier: tournament.tier,
    progressionTier: tournament.progressionTier,
    entryType: tournament.entryType,
    stageIndex,
    effectiveDifficulty: tournament.baseDifficulty + stage.difficultyBonus,
    opponent: pending?.opponent,
    map: player.forceMatchResult ? undefined : {
      key: [session.id, player.round, pending?.tournamentInstanceId, eventId, player.team?.clubId,
        pending?.opponent?.clubId, pending?.groupRound, pending?.stageLosses, mapName].join(':'),
      mapName,
      advantage: plan ? mapAdvantage(plan.home, plan.away, mapName, index) : 0,
      coach: plan?.home.coach,
    },
  };
  return { player, context, tournament, stageIndex, series, number, mapName };
}

function recoverSeries(session: GameSession) {
  const event = session.currentEvent;
  if (!event || !event.id.startsWith('tournament-')) return;
  // Stage IDs are shared by BO1 and the series receipt. Old BO1 openers
  // still have a match-play button even if the new event is a BO3.
  if (event.id.includes('--') && event.choices.some(c => c.id === 'match-play')) return;
  return restoreTournamentSeriesSequenceFromEvent(event.id, session.player, playerMatchPlan(session)?.veto.maps) ?? undefined;
}

export function getRoundPreview(session: GameSession): RoundPreview | undefined {
  const event = session.currentEvent;
  if (!event?.choices.some(choice => choice.id === 'match-play') || session.player.forceMatchResult) return;
  const sequence = session.activeEventSequence?.status === 'active' ? session.activeEventSequence
    : recoverSeries(session);
  const fixture = scheduledMap(session, event.id, sequence);
  return fixture && previewMatchRound(fixture.player, fixture.context);
}

// The club evaluated the application when it was sent. Opening its reply is not a skill check.
function resolveYouthReply(player: Player) {
  const app = player.pendingApplication;
  if (!app || app.path !== 'youth-score' || !app.result) {
    throw new Error('no scored youth application on this session');
  }
  const score = app.score ?? 0;
  const teamStatus: TeamOffer['teamStatus'] = app.result === 'reject' ? undefined
    : score >= 85 ? 'starter' : score >= 75 ? 'rotation' : 'trial';
  const success = teamStatus !== undefined;
  const narrative = !teamStatus
    ? `你向${app.clubName}提交的青训申请未通过。你可以先打几场 C 级或 B 级赛事，积累比赛经历后再投递。`
    : teamStatus === 'trial'
      ? `${app.clubName}发来了试训邀请。教练想先看看你在队里的表现，再决定长期安排。`
      : `${app.clubName}通过了你的青训申请，邀请你以${teamStatus === 'starter' ? '首发' : '轮换'}选手的身份加入。查看薪资和队内定位后，再决定是否签约。`;
  const outcome = fixedReply(player, success, narrative);
  return { clubId: app.clubId, teamStatus, outcome };
}

function fixedReply(player: Player, success: boolean, narrative: string): ResolveResult {
  return {
    success,
    resultTier: success ? 'success' : 'failure',
    roll: 0,
    naturalRoll: 0,
    dc: 0,
    chosenOutcome: { narrative },
    nextStats: { ...player.stats },
    stageAfter: player.stage,
    tagsAdded: [],
    tagsRemoved: [],
    endRun: false,
    feelDelta: 0,
    tiltDelta: 0,
    fatigueDelta: 0,
    moneyDelta: 0,
    growthApplied: 0,
  };
}

// Resolve the selected event before applying any world or player mutations.
// The caller continues the same random stream for the remaining effects.
export function resolvePendingChoice(
  session: GameSession,
  choiceId: string,
  rollBonus: number,
  aiEvents?: EventDef[],
  aiEventCache?: AiEventCacheEnvelope,
) {
  if (!session.currentEvent) throw new Error('no pending event on this session');
  const resolveEventById = (eventId: string): EventDef | null => getEventById(eventId) ??
    resolveAiEventById(aiEventCache, eventId) ??
    aiEvents?.find((e) => e.id === eventId) ??
    (session.currentEvent?.id === eventId && eventId.startsWith('ai-')
      ? buildLegacyAiFallbackEvent(session.currentEvent)
      : null) ??
    // Dynamically-generated prep events aren't in EVENT_POOL — reconstruct from pendingMatch
    (eventId.startsWith('tourney-prep-') && session.player.pendingMatch
      ? buildTournamentPrepEvent(session.player.pendingMatch)
      : eventId.startsWith('tourney-injury-') && session.player.pendingMatch
        ? buildInjuryAwareTournamentEvent(session.player.pendingMatch)
      : null);

  const activeSequence = session.activeEventSequence?.status === 'active'
    ? session.activeEventSequence
    : undefined;
  const effectiveActiveSequence = activeSequence ?? recoverSeries(session);
  const activeSequenceStep = effectiveActiveSequence ? getCurrentSequenceStep(effectiveActiveSequence) : null;
  if (effectiveActiveSequence && activeSequenceStep) {
    const activeStepEvent = resolveSequenceEventForStep(activeSequenceStep, resolveEventById);
    if (activeStepEvent && activeStepEvent.id !== session.currentEvent.id) {
      throw new Error('current event does not match active event sequence');
    }
  }
  if (effectiveActiveSequence && !activeSequenceStep) {
    throw new Error('active event sequence has no current step');
  }

  const eventDef = effectiveActiveSequence
    ? resolveSequenceEventForStep(activeSequenceStep!, resolveEventById)
    : resolveEventById(session.currentEvent.id);
  if (!eventDef) throw new Error(`unknown event: ${session.currentEvent.id}`);

  const roundCommand = choiceId.startsWith('match-call:');
  const choiceDef = eventDef.choices.find((c) => c.id === (roundCommand ? 'match-play' : choiceId));
  if (!choiceDef) throw new Error(`unknown choice: ${choiceId}`);
  const fixture = choiceDef.id === 'match-play'
    ? scheduledMap(session, eventDef.id, effectiveActiveSequence) : undefined;
  if (roundCommand && !fixture?.context.map) throw new Error('当前比赛没有待处理的回合。');

  const traits = session.player.traits
    .map(getTrait)
    .filter((x): x is NonNullable<typeof x> => Boolean(x));
  const effectiveRollBonus = rollBonus + clubApplicationRollBonus(session.player, eventDef.id);

  const rng = makeRng(hashString([
    session.id,
    session.player.round,
    eventDef.id,
    choiceDef.id,
    activeSequenceStep?.id ?? 'single',
  ].join(':')));

  // ── 比赛模拟拦截（tournament-* 事件走数值模拟而非 d20）──
  let pendingMatchSim: MatchSimResult | undefined;
  let tournamentSeriesMapResult: TournamentMapResult | undefined;
  let injurySeries: TournamentSeriesContext | undefined;
  let injuryMatchResolved = false;
  let injuryForfeit = false;
  const tournamentMatch = /^tournament-(.+)--(\d+)$/.exec(eventDef.id);

  const youthReply = eventDef.id === 'chain-club-youth-score' ? resolveYouthReply(session.player) : undefined;
  const poachBuyer = isPoachEvent(eventDef.id) && (choiceId === 'hear-offer' || choiceId === 'explore-offer')
    ? poachTarget(session.player, session)
    : undefined;
  const outcome = (() => {
    // Old saves may already have an event in progress without a valid buyer.
    if (poachBuyer === null) return fixedReply(session.player, false, '对方已结束本次招募，未能提供合同。');
    if (youthReply) return youthReply.outcome;
    if (fixture) {
      pendingMatchSim = simulateMatch(fixture.player, fixture.context, rng, choiceId);
      if (session.player.forceMatchResult) {
        pendingMatchSim = applyForcedMatchResult(pendingMatchSim, session.player.forceMatchResult);
      }
      if (fixture.series) {
        tournamentSeriesMapResult = matchSimToTournamentMapResult(fixture.number, fixture.mapName, pendingMatchSim);
        return buildTournamentMapResolveResult(session.player, pendingMatchSim);
      }
      return buildMatchResolveResult(session.player, pendingMatchSim, fixture.tournament, fixture.stageIndex);
    }

    if (effectiveActiveSequence?.type === 'tournament-series' && activeSequenceStep?.dynamicEventKind === 'tournament-series-decider') {
      const context = effectiveActiveSequence.context as unknown as TournamentSeriesContext;
      const t = getTournament(context.tournamentId);
      const stageIdx = context.stageIndex;
      if (t) {
        const matchPlayer = playerWithSeriesBuffSnapshot(session.player, context);
        pendingMatchSim = aggregateSeriesMatchResult(matchPlayer, context);
        const result = buildMatchResolveResult(matchPlayer, pendingMatchSim, t, stageIdx);
        return {
          ...result,
          seriesScore: {
            player: context.playerMapWins,
            opponent: context.opponentMapWins,
          },
        };
      }
    }

    if (eventDef.id.startsWith('tourney-injury-') && session.player.pendingMatch) {
      const t = getTournament(session.player.pendingMatch.tournamentId);
      const stageIdx = session.player.pendingMatch.stageIndex;
      const stage = t?.bracket[stageIdx];
      if (choiceDef.id === 'forfeit-injury') {
        injuryForfeit = true;
        return buildTournamentForfeitResolveResult(session.player, choiceDef.success.narrative);
      }
      if (t && stage) {
        const effectiveDiff = t.baseDifficulty + stage.difficultyBonus + (choiceDef.id === 'play-injured' ? 1 : 0);
        const adjusted = injuryAdjustedPlayer(
          session.player,
          choiceDef.id === 'reduce-role' ? 'reduce-role' : 'play-injured',
        );
        // Choosing the reduced role commits to a delegated series. The
        // injury changes strength, never the number of maps needed to win.
        const plan = playerMatchPlan(session);
        const bestOf = stage.seriesType === 'bo5' ? 5 : stage.seriesType === 'bo3' ? 3 : 1;
        const mapPool = plan?.veto.maps ?? MAP_POOL.slice(0,bestOf);
        const play = (mapName: string, i: number) => {
          const sim = simulateMatch(adjusted, {
            tier: t.tier, progressionTier: t.progressionTier, entryType: t.entryType,
            stageIndex: stageIdx, effectiveDifficulty: effectiveDiff, opponent: session.player.pendingMatch?.opponent,
            map: !plan || session.player.forceMatchResult ? undefined : {
              key: [session.id,session.player.round,eventDef.id,plan.opponentId,mapName].join(':'),
              mapName, advantage:mapAdvantage(plan.home,plan.away,mapName,i), coach:plan.home.coach,
            },
          }, rng);
          return session.player.forceMatchResult ? applyForcedMatchResult(sim,session.player.forceMatchResult) : sim;
        };
        if (bestOf===1) pendingMatchSim=play(mapPool[0]!,0);
        else {
          injurySeries={tournamentId:t.id,stageIndex:stageIdx,seriesType:bestOf===5?'bo5':'bo3',
            mapPool,maps:[],playerMapWins:0,opponentMapWins:0};
          for(const [i,map] of mapPool.entries()) {
            const sim=play(map,i);
            injurySeries.maps.push(matchSimToTournamentMapResult(i+1,map,sim));
            if (sim.won) injurySeries.playerMapWins++;
            else injurySeries.opponentMapWins++;
            if (Math.max(injurySeries.playerMapWins,injurySeries.opponentMapWins)>bestOf/2) break;
          }
          pendingMatchSim=aggregateSeriesMatchResult(adjusted,injurySeries);
        }
        injuryMatchResolved = true;
        const resolved = buildMatchResolveResult(session.player, pendingMatchSim, t, stageIdx);
        resolved.chosenOutcome = {
          ...resolved.chosenOutcome,
          narrative: `${choiceDef.id === 'reduce-role' ? '你降低了承担，避开最吃身体的关键位。' : '你带伤上场，手腕和肩颈都在提醒你这不是正常状态。'}${resolved.chosenOutcome.narrative}`,
          progression: {
            ...(resolved.chosenOutcome.progression ?? {}),
            injuryRestRounds: Math.max(1, session.player.restRounds ?? 1),
          },
        };
        return resolved;
      }
    }

    return resolveChoice({
        talent: session.talent,
        player: session.player,
        event: eventDef,
        choice: choiceDef,
        traits,
        rng,
        rollBonus: effectiveRollBonus,
      });
  })();
  const seriesContext = effectiveActiveSequence?.type === 'tournament-series'
    ? (effectiveActiveSequence.context as unknown as TournamentSeriesContext)
    : injurySeries;
  const decision = pendingMatchSim?.roundCall;
  return {
    activeSequence,
    activeSequenceStep,
    choiceDef: decision && !injuryMatchResolved ? {
      ...choiceDef, id: choiceId,
      label: `第 ${decision.round} 回合 · ${decision.manual ? '' : decision.byTeammate ? '听队友建议 · ' : '委托指挥 · '}${decision.choice}`,
    } : choiceDef,
    effectiveActiveSequence,
    eventDef,
    injuryForfeit,
    injuryMatchResolved,
    outcome,
    pendingMatchSim,
    resolveEventById,
    rng,
    seriesContext,
    tournamentMatch,
    tournamentSeriesMapResult,
    poachBuyer,
    youthReply,
  };
}
