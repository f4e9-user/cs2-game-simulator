import { playerMatchPlan } from './matchReport.js';
import { clashText, currentRivalry } from './chronicle.js';
import { contractRunway } from '../../../shared/economy.js';
import { renewalQuote } from './club.js';
import { formatMoney } from '../../../shared/currency.js';
import { getEventById } from '../data/events/index.js';
import { getTournament, synthesizeMatchEvent } from '../data/tournaments.js';
import type { EventDef, GameEventPublic, GameSession, Player, RoundResult } from '../types.js';
import type { PendingChoice } from './choiceResolution.js';
import {
  buildSequencePromptEvent,
  createAiSequenceFromEvent,
  createNarrativeSequence,
} from './choiceSequences.js';
import { advanceEventSequence } from './eventSequence.js';
import { toPublicEvent } from './events.js';
import { matchBuffsForScope } from './matchBuffs.js';
import { createTournamentSeriesSequence, type TournamentSeriesContext } from './tournamentSeries.js';
import { nowIso } from './utils.js';

const TEAM_ONBOARDING_EVENTS = {
  first: 'chain-team-joined',
  promotion: 'chain-team-promotion-onboarding',
  transfer: 'chain-team-transfer-onboarding',
} as const;
export type TeamOnboardingKind = keyof typeof TEAM_ONBOARDING_EVENTS;

export function isTeamOnboardingEvent(eventId: string): boolean {
  return Object.values(TEAM_ONBOARDING_EVENTS).some(id => id === eventId);
}

export function startTeamOnboardingSequence(session: GameSession, kind: TeamOnboardingKind): GameSession {
  const eventId = TEAM_ONBOARDING_EVENTS[kind];
  const event = getEventById(eventId);
  if (!event) throw new Error(`找不到入队事件 ${eventId}`);
  return {
    ...session,
    phase: 'event',
    currentEvent: toPublicEvent(event, session.player.rivals, session.player.roster ?? []),
    activeEventSequence: {
      id: `team-onboarding-${session.player.round}`,
      type: 'team-onboarding',
      currentIndex: 0,
      startedRound: session.player.round,
      mustCompleteInCurrentRound: true,
      status: 'active',
      context: { onboardingKind: kind },
      steps: [
        {
          id: 'team-joined',
          eventId,
          completeSequenceAfter: true,
        },
      ],
    },
  };
}

export const CLUB_INTERVIEW_IDS = new Set([
  'chain-club-interview',
  'chain-club-interview-open-match',
  'chain-club-interview-talent',
]);

export function pickClubInterviewEvent(player: Player): EventDef | null {
  if (player.stage === 'rookie' && player.pendingApplication?.path === 'youth-score') {
    const event = getEventById('chain-club-youth-score');
    if (event) return event;
  }
  const preferredIds = [
    player.tags.includes('application-path-open-match') ? 'chain-club-interview-open-match' : null,
    player.tags.includes('application-path-talent') ? 'chain-club-interview-talent' : null,
    'chain-club-interview',
  ].filter((id): id is string => Boolean(id));

  for (const eventId of preferredIds) {
    const event = getEventById(eventId);
    if (event && event.stages.includes(player.stage)) return event;
  }
  return null;
}

function createClubInterviewSequence(player: Player, finalInterviewEvent: EventDef, includeInvitePrompt = false): NonNullable<GameSession['activeEventSequence']> {
  const round = player.round ?? 0;
  return createNarrativeSequence(
    `club-interview-${round}`,
    'club-interview',
    round,
    [
      ...(includeInvitePrompt
        ? [
            buildSequencePromptEvent(
              `club-interview-${round}-invite`,
              'tryout',
              '线下面试邀请',
              '回信里写得很明确：他们想约你线下聊一次。你确认时间地点，准备进入正式面试。',
            ),
          ]
        : []),
      buildSequencePromptEvent(
        `club-interview-${round}-question-1`,
        'tryout',
        '面试问题：你的定位',
        '战队没有马上进入合同细节，而是先问你怎么看自己的队内定位。',
      ),
      buildSequencePromptEvent(
        `club-interview-${round}-question-2`,
        'tryout',
        '面试问题：压力和目标',
        '第二个问题更直接：如果成绩不顺，你准备怎么证明自己值得这个名额。',
      ),
      finalInterviewEvent,
    ],
  );
}

export function prepareRoundEventPresentation(
  session: GameSession,
  pickedEvent: EventDef | null,
): {
  activeEventSequence?: NonNullable<GameSession['activeEventSequence']>;
  currentEvent: GameEventPublic | null;
  presentedEvent: EventDef | null;
} {
  let activeEventSequence = session.activeEventSequence;
  let eventToPresent = pickedEvent;
  const nextPlayer = session.player;
  if (eventToPresent?.id === 'chain-contract-renewal' && nextPlayer.team) {
    const quote = renewalQuote(session);
    const current = nextPlayer.salaryTracker?.originalMonthlySalary ?? nextPlayer.team.monthlySalary;
    const ask = quote + Math.max(1, Math.round(quote * 0.1));
    eventToPresent = { ...eventToPresent,
      narrative: `现合同月薪 ${formatMoney(current)}，新合同报价 ${formatMoney(quote)}。职业队按近两季出场、贡献、声望与队内定位重新报价。你也可以离开，等待其他机会。${contractRunway(nextPlayer)}`,
      choices: eventToPresent.choices.map(c => c.id === 'renew-stay' ? { ...c, label: '签约 · ' + formatMoney(quote) + ' / 月' }
        : c.id === 'negotiate-raise' ? { ...c, description: `争取 ${formatMoney(ask)} / 月，谈判失败仍按 ${formatMoney(quote)} 签约。` } : c) };
  }

  const tournamentMatch = eventToPresent ? /^tournament-(.+)--(\d+)$/.exec(eventToPresent.id) : null;
  if (tournamentMatch) {
    const tournament = getTournament(tournamentMatch[1]!);
    const stageIndex = parseInt(tournamentMatch[2]!, 10);
    const stage = tournament?.bracket[stageIndex];
    // An existing draw owns its format even after the catalogue changes.
    const saved = session.activeTournamentInstance;
    const frozen = saved?.tournamentId === tournament?.id ? saved?.stages[stageIndex] : undefined;
    const seriesType = frozen?.matches.find(m => m.playerMatch)?.seriesType ?? frozen?.seriesType ?? stage?.seriesType;
    if (tournament && nextPlayer.pendingMatch?.groupRound) {
      eventToPresent = synthesizeMatchEvent(tournament, stageIndex, nextPlayer.pendingMatch.groupRound);
    }
    if (tournament && stage && (seriesType === 'bo3' || seriesType === 'bo5')) {
      activeEventSequence = {
        ...createTournamentSeriesSequence(tournament, stageIndex, matchBuffsForScope(nextPlayer.buffs ?? [], 'series'), playerMatchPlan(session)?.veto.maps),
        startedRound: nextPlayer.round,
      };
      const first = activeEventSequence.steps[0]?.generatedEvent;
      if (first && eventToPresent && nextPlayer.pendingMatch?.groupRound) {
        eventToPresent = { ...first, title: eventToPresent.title + ' · 首图', narrative: eventToPresent.narrative };
      } else eventToPresent = first ?? eventToPresent;
    }
  }
  if (!activeEventSequence && eventToPresent && CLUB_INTERVIEW_IDS.has(eventToPresent.id)) {
    activeEventSequence = createClubInterviewSequence(nextPlayer, eventToPresent);
    eventToPresent = activeEventSequence.steps[0]?.generatedEvent ?? eventToPresent;
  }
  if (!activeEventSequence && eventToPresent?.id === 'family-crisis-illness') {
    activeEventSequence = createNarrativeSequence(
      `family-crisis-${nextPlayer.round}`,
      'family-crisis',
      nextPlayer.round,
      [
        buildSequencePromptEvent(
          `family-crisis-${nextPlayer.round}-call`,
          'life',
          '家里的未接来电',
          '训练间隙，手机屏幕亮了又灭。家里连续打来几个电话，你意识到这不是普通问候。',
        ),
        buildSequencePromptEvent(
          `family-crisis-${nextPlayer.round}-pressure`,
          'life',
          '需要立刻决定',
          '消息讲清楚后，压力一下压到眼前。你必须决定职业节奏和家里状况哪个先处理。',
        ),
        eventToPresent,
      ],
    );
    eventToPresent = activeEventSequence.steps[0]?.generatedEvent ?? eventToPresent;
  }
  if (!activeEventSequence && eventToPresent?.id === 'chain-team-conflict') {
    activeEventSequence = createNarrativeSequence(
      `team-conflict-${nextPlayer.round}`,
      'team-conflict',
      nextPlayer.round,
      [
        buildSequencePromptEvent(
          `team-conflict-${nextPlayer.round}-review`,
          'team',
          '复盘室里的火药味',
          '复盘刚开始，几个关键回合就被反复拖回进度条。你能感觉到这次不是普通争论。',
        ),
        buildSequencePromptEvent(
          `team-conflict-${nextPlayer.round}-private`,
          'team',
          '私下表态',
          '会议暂停后，有人单独找你聊了几句。你知道接下来的表态会影响更衣室站位。',
        ),
        eventToPresent,
      ],
    );
    eventToPresent = activeEventSequence.steps[0]?.generatedEvent ?? eventToPresent;
  }
  if (!activeEventSequence && eventToPresent?.id.startsWith('ai-')) {
    const aiSequence = createAiSequenceFromEvent(eventToPresent, nextPlayer.round);
    if (aiSequence) {
      activeEventSequence = aiSequence;
      eventToPresent = activeEventSequence.steps[0]?.generatedEvent ?? eventToPresent;
    }
  }

  const clash = tournamentMatch || eventToPresent?.id === 'chain-rival-match-trash' ? currentRivalry(session) : undefined;
  if (eventToPresent && clash) {
    eventToPresent = { ...eventToPresent, narrative: clashText(clash) + '\n' + eventToPresent.narrative };
  }
  const transferTarget = nextPlayer.pendingDeparture
    ? (nextPlayer.roster ?? []).find((tm) => tm.id === nextPlayer.pendingDeparture!.slotId)?.name
    : undefined;

  return {
    activeEventSequence,
    presentedEvent: eventToPresent,
    currentEvent: eventToPresent
      ? toPublicEvent(
          eventToPresent.id.startsWith('chain-teammate-transfer-') && nextPlayer.pendingDeparture
            ? { ...eventToPresent, narrative: eventToPresent.narrative.replace('{rival0}', nextPlayer.pendingDeparture.destTeamName) }
            : eventToPresent,
          nextPlayer.rivals,
          nextPlayer.roster ?? [],
          transferTarget,
        )
      : null,
  };
}

// A follow-up step (including a new interview) is shown before the weekly plan resumes.
export function continueEventSequence(
  session: GameSession,
  nextPlayer: Player,
  result: RoundResult,
  ending: string | undefined,
  choice: PendingChoice,
): { session: GameSession; result: RoundResult } | null {
  const { effectiveActiveSequence, tournamentSeriesMapResult, resolveEventById } = choice;
  const queuedEvents = session.queuedEvents ?? [];
  if (effectiveActiveSequence) {
    let sequenceForAdvance = effectiveActiveSequence;
    if (effectiveActiveSequence.type === 'tournament-series' && tournamentSeriesMapResult) {
      const context = effectiveActiveSequence.context as unknown as TournamentSeriesContext;
      const maps = [...context.maps, tournamentSeriesMapResult];
      const playerMapWins = context.playerMapWins + (tournamentSeriesMapResult.won ? 1 : 0);
      const opponentMapWins = context.opponentMapWins + (tournamentSeriesMapResult.won ? 0 : 1);
      sequenceForAdvance = {
        ...effectiveActiveSequence,
        context: {
          ...context,
          maps,
          playerMapWins,
          opponentMapWins,
        } as unknown as Record<string, unknown>,
      };
    }
    if (sequenceForAdvance.type === 'tournament-series') {
      const context = sequenceForAdvance.context as unknown as TournamentSeriesContext;
      result.seriesScore = {
        player: context.playerMapWins,
        opponent: context.opponentMapWins,
      };
      if (result.seriesStepKind === 'final') {
        result.seriesMaps = context.maps.map((map, index) => ({
          mapNumber: map.mapNumber ?? index + 1,
          mapName: map.mapName,
          teamScore: map.teamScore,
          enemyScore: map.enemyScore,
          roundCall: map.roundCall,
        }));
      }
    }
    const sequenceAdvance = advanceEventSequence(sequenceForAdvance, result, nextPlayer, resolveEventById);
    if (sequenceAdvance.nextStepEvent && sequenceAdvance.sequence) {
      const transferTarget = nextPlayer.pendingDeparture
        ? (nextPlayer.roster ?? []).find((tm) => tm.id === nextPlayer.pendingDeparture!.slotId)?.name
        : undefined;
      const updated: GameSession = {
        ...session,
        player: nextPlayer,
        phase: 'event',
        currentEvent: toPublicEvent(
          sequenceAdvance.nextStepEvent,
          nextPlayer.rivals,
          nextPlayer.roster ?? [],
          transferTarget,
        ),
        queuedEvents,
        activeEventSequence: sequenceAdvance.sequence,
        roundPlan: session.roundPlan,
        history: [...session.history, result],
        status: ending ? 'ended' : 'active',
        ending: ending ?? session.ending,
        updatedAt: nowIso(),
      };
      return { session: updated, result };
    }

    if (sequenceAdvance.cancelled) {
      result.passiveEffects.push(`事件流程取消：${sequenceAdvance.cancelReason ?? 'unknown'}`);
    }
  }

  if (result.eventId === 'chain-club-response' && result.success) {
    const interviewEvent = pickClubInterviewEvent(nextPlayer);
    if (interviewEvent) {
      const interviewSequence = createClubInterviewSequence(nextPlayer, interviewEvent, true);
      const firstInterviewStep = interviewSequence.steps[0]?.generatedEvent ?? interviewEvent;
      const updated: GameSession = {
        ...session,
        player: nextPlayer,
        phase: 'event',
        currentEvent: toPublicEvent(firstInterviewStep, nextPlayer.rivals, nextPlayer.roster ?? []),
        queuedEvents,
        activeEventSequence: interviewSequence,
        roundPlan: session.roundPlan,
        history: [...session.history, result],
        status: ending ? 'ended' : 'active',
        ending: ending ?? session.ending,
        updatedAt: nowIso(),
      };
      return { session: updated, result };
    }
  }

  return null;
}
