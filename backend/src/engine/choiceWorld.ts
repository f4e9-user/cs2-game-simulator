import { calendarYear } from '../../../shared/calendar.js';
import { CLUBS, getClub } from '../data/clubs.js';
import { generateSingleTeammate } from '../data/roster.js';
import { applyTournamentInstanceResultsToWorldClubs } from './eventResults.js';
import type {
  ClubCoreStatus,
  ClubRuntimeState,
  GameSession,
  Player,
  RoundResult,
  TransferRecord,
} from '../types.js';
import type { TournamentProgress } from './choiceTournament.js';
import {
  createInitialPendingDeparture,
  recalcPendingDeparture,
  shouldTriggerPendingDeparture,
} from './departure.js';
import { transitionTargets } from './roleTransition.js';
import { makeRng } from './resolver.js';
import { syncClubTraining, updateTeamRoster, worldPlayerToTeammate } from './npcDevelopment.js';
import { completeSigning, releaseDisplaced, signingTerms } from './playerMarket.js';
import { normalizeTransferRoster, TRANSFER_HISTORY_LIMIT } from './transferWindow.js';
import { clampTeamTrust, hashString } from './utils.js';
import {
  activateClubRuntime,
  createClubRuntimeState,
  recordWorldTournamentResult,
  resolveClubDisplayInfo,
  tickWorldClubRuntimes,
  withVrsScore,
} from './worldClubs.js';
import { buildWorldTransferNewsItem } from './worldNews.js';

function clearPlayerTeamPendingStoryFlag(session: GameSession, player: Player, flag: string): GameSession {
  const clubId = player.team?.clubId;
  const pool = session.worldClubs;
  if (!clubId || !pool?.runtimeByClubId[clubId]?.pendingStoryFlags?.includes(flag)) return session;
  const runtime = pool.runtimeByClubId[clubId]!;
  return {
    ...session,
    worldClubs: {
      ...pool,
      runtimeByClubId: {
        ...pool.runtimeByClubId,
        [clubId]: {
          ...runtime,
          pendingStoryFlags: runtime.pendingStoryFlags.filter((item) => item !== flag),
        },
      },
    },
  };
}

function finalizePendingIncomingSigning(session: GameSession, player: Player): GameSession {
  const clubId = player.team?.clubId;
  const pool = session.worldClubs;
  if (!clubId || !pool) return session;
  const rumor = (session.transferRumors ?? []).find((item) =>
    item.toClubId === clubId &&
    !item.resolved &&
    item.reason.includes('新援')
  );
  if (!rumor) return session;

  const fromRuntime = pool.runtimeByClubId[rumor.fromClubId];
  const toRuntime = pool.runtimeByClubId[clubId];
  const incomingPlayer = fromRuntime?.fullRoster.find((candidate) => candidate.id === rumor.playerId);
  if (!fromRuntime || !toRuntime || !incomingPlayer) return session;

  const season = player.year ?? pool.season;
  const terms = signingTerms(incomingPlayer, toRuntime, season);
  if (!terms || getClub(fromRuntime.clubId)?.isRival || getClub(clubId)?.isRival) {
    return {
      ...session,
      transferRumors: session.transferRumors?.map(item => item.id === rumor.id ? { ...item, resolved: true } : item),
    };
  }
  const deal = completeSigning(incomingPlayer, toRuntime,
    fromRuntime.displayName ?? getClub(fromRuntime.clubId)?.name ?? fromRuntime.clubId,
    terms, season, player.round, fromRuntime);
  const transferredPlayer = deal.member;
  const record: TransferRecord = {
    id: `${season}-${incomingPlayer.id}-incoming-to-player-team`,
    season,
    playerId: incomingPlayer.id,
    fromClubId: rumor.fromClubId,
    toClubId: clubId,
    type: rumor.type,
    summary: `${transferredPlayer.name} 在竞争传闻后加盟 ${player.team?.name ?? clubId}`,
  };
  const nextRuntimeByClubId = {
    ...pool.runtimeByClubId,
    [rumor.fromClubId]: normalizeTransferRoster({
      ...deal.seller!,
      fullRoster: fromRuntime.fullRoster.filter((candidate) => candidate.id !== incomingPlayer.id),
    }, season, session.id),
    [clubId]: normalizeTransferRoster({
      ...deal.buyer,
      fullRoster: [transferredPlayer, ...toRuntime.fullRoster.filter((candidate) => candidate.id !== incomingPlayer.id)],
    }, season, session.id),
  };
  // Keep the four visible teammates in step with the world roster. Preserve
  // chemistry and practice for returning members rather than reminting them.
  const visible = nextRuntimeByClubId[clubId]!.fullRoster.slice(0, 4);
  const roster = visible.map((member) => player.roster?.find((tm) => tm.id === member.id)
    ?? worldPlayerToTeammate(member, toRuntime.internalChemistry));
  const fromClub = getClub(rumor.fromClubId);
  const toClub = getClub(clubId);
  const newsItems = fromClub && toClub
    ? [buildWorldTransferNewsItem(record, transferredPlayer, toClub, fromClub)]
    : [];

  return {
    ...session,
    player: updateTeamRoster(player, roster, session.id),
    transferHistory: [record, ...(session.transferHistory ?? [])].slice(0, TRANSFER_HISTORY_LIMIT),
    transferRumors: (session.transferRumors ?? []).map((item) => item.id === rumor.id ? { ...item, resolved: true } : item),
    weeklyNews: [...(session.weeklyNews ?? []), ...newsItems],
    worldClubs: {
      ...releaseDisplaced(pool, toRuntime, nextRuntimeByClubId[clubId]!, season),
      runtimeByClubId: nextRuntimeByClubId,
    },
  };
}

function applyRebuildDecisionOutcome(
  session: GameSession,
  player: Player,
  eventId: string,
  choiceId: string,
  success: boolean,
): { player: Player; session: GameSession } {
  if (eventId !== 'chain-rebuild-decision' || !player.team) {
    return { player, session };
  }

  let coreStatus: ClubCoreStatus = 'contested';
  let rebuildPressure = Math.max(40, player.team.rebuildPressure ?? 0);
  let teamTrust = player.teamTrust ?? 50;

  if (choiceId === 'prove-core' && success) {
    coreStatus = 'player-core';
    rebuildPressure = 0;
    teamTrust = clampTeamTrust(teamTrust + 12);
  } else if (choiceId === 'prove-core') {
    coreStatus = 'rotation-risk';
    rebuildPressure = Math.min(100, Math.max(rebuildPressure, 70));
    teamTrust = clampTeamTrust(teamTrust - 8);
  }

  if (player.management?.rotation) coreStatus = 'benched';
  const baseTeam = {
    ...player.team,
    coreStatus,
    rebuildPressure,
  };
  // In a managed contract the board reviews all five players after this
  // meeting. Keep the old immediate consequence only for legacy contracts.
  const team = coreStatus === 'rotation-risk' && !player.management?.contract && !player.pendingMatch
    ? {
        ...baseTeam,
        monthlySalary: Math.max(1, Math.floor(baseTeam.monthlySalary * 0.8)),
        teamStatus: 'rotation' as const,
        teamStatusUntilRound: player.round + 12,
      }
    : baseTeam;
  const managed = player.management;
  const review = managed?.contract && (team.tier === 'top' || team.tier === 'pro') &&
    coreStatus === 'rotation-risk' && !managed.reviewPending;
  const nextPlayer = {
    ...player,
    team,
    teamTrust,
    // The meeting can be followed by another event in the same week.
    // Carry the board request until the closing event and a free roster.
    management: review ? { ...managed, reviewPending: '重建会议没有确定核心，管理层启动全队复评' } : managed,
    activeRoleRounds: coreStatus === 'rotation-risk' && player.activeRole
      ? Math.min(player.activeRoleRounds ?? 0, 18)
      : player.activeRoleRounds,
  };

  const clubId = team.clubId;
  const runtime = session.worldClubs?.runtimeByClubId?.[clubId];
  if (!runtime || !session.worldClubs) {
    return { player: nextPlayer, session };
  }

  return {
    player: nextPlayer,
    session: {
      ...session,
      worldClubs: {
        ...session.worldClubs,
        runtimeByClubId: {
          ...session.worldClubs.runtimeByClubId,
          [clubId]: {
            ...runtime,
            coreStatus,
            rebuildPressure,
            rebuildCorePlayerId: coreStatus === 'player-core' ? 'player' : runtime.rebuildCorePlayerId,
          },
        },
      },
    },
  };
}

function syncCompletedTeammateDeparture(
  session: GameSession,
  clubId: string,
  destClubId: string | undefined,
  destTeamName: string,
  departingId: string,
  season: number,
): GameSession {
  const pool = session.worldClubs;
  const source = pool?.runtimeByClubId[clubId];
  const fromRuntime = source && syncClubTraining(source, session.player);
  const departingPlayer = fromRuntime?.fullRoster.find((player) => player.id === departingId);
  if (!pool || !fromRuntime || !departingPlayer) return session;

  // Some old schedules have only the public team name. A valid destination
  // may still be a static club with no runtime until this very transfer.
  const destination = (destClubId && getClub(destClubId)) ||
    CLUBS.find((club) => resolveClubDisplayInfo(session, club.id)?.name === destTeamName);
  const resolvedDestClubId = destination && !destination.isRival && destination.id !== clubId
    ? destination.id : undefined;
  const toRuntime = resolvedDestClubId
    ? pool.runtimeByClubId[resolvedDestClubId] ?? createClubRuntimeState(session, resolvedDestClubId) : undefined;
  const terms = toRuntime && signingTerms(departingPlayer, toRuntime, season);
  const deal = terms && toRuntime && completeSigning(departingPlayer, toRuntime,
    fromRuntime.displayName ?? getClub(clubId)?.name ?? clubId, terms, season, session.player.round, fromRuntime);
  const replenished = normalizeTransferRoster({
    ...(deal?.seller ?? fromRuntime),
    fullRoster: fromRuntime.fullRoster.filter((player) => player.id !== departingId),
  }, season, session.id);
  // normalizeTransferRoster appends prospects. Put the new member back in
  // the vacated slot so a later signing cannot displace a different teammate
  // just because the player view still has the old ordering.
  const replacement = replenished.fullRoster.find((member) =>
    !fromRuntime.fullRoster.some((old) => old.id === member.id));
  const fullRoster = replacement && fromRuntime.fullRoster.length === 5
    ? fromRuntime.fullRoster.map((wp) => wp.id === departingId ? replacement : wp)
    : replenished.fullRoster;
  let runtimeByClubId: Record<string, ClubRuntimeState> = {
    ...pool.runtimeByClubId,
    [clubId]: { ...replenished, fullRoster, playerIds: fullRoster.map((wp) => wp.id) },
  };

  // The teammate's exit is already final. If the bidding club lost its
  // budget in the meantime, keep the player on the market, not a false sale.
  if (!deal || !toRuntime || !resolvedDestClubId) {
    return {
      ...session,
      worldClubs: {
        ...releaseDisplaced(pool, fromRuntime, runtimeByClubId[clubId]!, season, '主动离队'),
        runtimeByClubId,
      },
    };
  }
  const transferredPlayer = deal.member;
  const record: TransferRecord = {
    id: `${season}-${departingId}-from-player-team`,
    season,
    playerId: departingId,
    fromClubId: clubId,
    toClubId: resolvedDestClubId,
    type: 'poach',
    summary: `${departingPlayer.name} 转会至 ${toRuntime.displayName ?? destTeamName}`,
  };
  runtimeByClubId[resolvedDestClubId] = normalizeTransferRoster({
    ...deal.buyer,
    fullRoster: [transferredPlayer, ...toRuntime.fullRoster.filter((member) => member.id !== departingId)],
  }, season, session.id);
  const fromClub = getClub(clubId);
  const toClub = getClub(resolvedDestClubId);
  const newsItems = fromClub && toClub ? [buildWorldTransferNewsItem(record, transferredPlayer,
    { ...toClub, name: toRuntime.displayName ?? toClub.name },
    { ...fromClub, name: fromRuntime.displayName ?? fromClub.name })] : [];
  return {
    ...session,
    transferHistory: [record, ...(session.transferHistory ?? [])].slice(0, TRANSFER_HISTORY_LIMIT),
    weeklyNews: [...(session.weeklyNews ?? []), ...newsItems],
    worldClubs: {
      ...releaseDisplaced(pool, toRuntime, runtimeByClubId[resolvedDestClubId]!, season),
      runtimeByClubId,
    },
  };
}

export function processTeammateDeparture(
  session: GameSession,
  worldStateSession: GameSession,
  nextPlayer: Player,
  shouldAdvanceRound: boolean,
  passiveEffects: string[],
  rng: () => number,
): { player: Player; session: GameSession } {
  // ── 队友转会到期：执行替换 + 重新调度 ────────────────────────────
  if (shouldAdvanceRound && nextPlayer.pendingDeparture && nextPlayer.roster && nextPlayer.team) {
    nextPlayer.pendingDeparture = recalcPendingDeparture(
      { ...session, player: nextPlayer },
      nextPlayer,
      nextPlayer.pendingDeparture,
    );
    const shouldDepart =
      !nextPlayer.pendingMatch &&
      shouldTriggerPendingDeparture(nextPlayer, nextPlayer.pendingDeparture);

    // Match weeks can consume every chance to see the transfer story.
    // Give the player the named decision before replacing a teammate.
    if (shouldDepart && !nextPlayer.pendingDeparture.revealed) {
      if (!nextPlayer.forceNextEvent && !nextPlayer.restRounds) {
        nextPlayer.forceNextEvent = 'chain-teammate-transfer-reveal';
        nextPlayer.pendingDeparture.rumorShown = true;
        passiveEffects.push('转会传闻有了新进展，下一次队内谈话将确认具体人选。');
      }
    } else if (shouldDepart) {
      const { slotId, earlyRecruit, destClubId } = nextPlayer.pendingDeparture;
      const destTeamName = (destClubId && resolveClubDisplayInfo(worldStateSession, destClubId)?.name)
        || nextPlayer.pendingDeparture.destTeamName;
      const clubId = nextPlayer.team.clubId;
      const before = worldStateSession.worldClubs?.runtimeByClubId[clubId]?.fullRoster ?? [];
      worldStateSession = syncCompletedTeammateDeparture(
        { ...worldStateSession, player: nextPlayer },
        nextPlayer.team.clubId,
        destClubId,
        destTeamName,
        slotId,
        nextPlayer.year ?? 1,
      );
      const departingIdx = nextPlayer.roster.findIndex((tm) => tm.id === slotId);
      if (departingIdx !== -1) {
        const departingTm = nextPlayer.roster[departingIdx]!;
        const replacement = worldStateSession.worldClubs?.runtimeByClubId[clubId]?.fullRoster
          .find((member) => !before.some((old) => old.id === member.id));
        const newTm = replacement
          ? { ...worldPlayerToTeammate(replacement, 40), chemistry: earlyRecruit ? 45 : 35 }
          : generateSingleTeammate(
              nextPlayer.team.tier,
              makeRng(hashString(session.id) ^ (nextPlayer.round * 31337)),
              earlyRecruit ? 'good' : 'poor',
              `${clubId}:replacement-${nextPlayer.round}`,
            );
        const newRoster = [...nextPlayer.roster];
        newRoster[departingIdx] = newTm;
        nextPlayer.roster = newRoster;
        const trustDrop = earlyRecruit ? -10 : -20;
        const trustBefore = nextPlayer.teamTrust ?? 50;
        nextPlayer.teamTrust = clampTeamTrust(trustBefore + trustDrop);
        const applied = nextPlayer.teamTrust - trustBefore;
        passiveEffects.push(
          (worldStateSession.worldClubs?.market?.freeAgents.some(a => a.player.id === departingTm.id)
            ? `${departingTm.name} 离队成为自由选手，`
            : `${departingTm.name} 正式转会至 ${destTeamName}，`) +
          `${earlyRecruit ? '提前招募的新秀' : '临时从青训提拔的'} ${newTm.name} 补位` +
          (applied ? `（队伍信任 ${applied}）` : ''),
        );
        if ((nextPlayer.activeRole || nextPlayer.preferredRole) && !nextPlayer.roleTransition && !nextPlayer.forceNextEvent) {
          if (!nextPlayer.tags.includes('role-transition-eligible')) {
            nextPlayer = {
              ...nextPlayer,
              tags: [...nextPlayer.tags, 'role-transition-eligible'],
            };
          }
          if (transitionTargets(nextPlayer).length && !nextPlayer.tags.includes('role-transition-cd')) {
            nextPlayer.forceNextEvent = 'chain-role-transition-start';
            passiveEffects.push('队友转会后，教练组准备重新讨论你的角色定位');
          }
        }
      }
      const nextRoster = nextPlayer.roster ?? [];
      if (nextRoster.length > 0) {
        const nextSlot = nextRoster[Math.floor(rng() * nextRoster.length)]!.id;
        const market = CLUBS.filter(c => !c.isRival && c.id !== nextPlayer.team?.clubId);
        const nextDest = market[Math.floor(rng() * market.length)]!.name;
        nextPlayer.pendingDeparture = createInitialPendingDeparture(
          nextPlayer,
          rng,
          nextDest,
          nextSlot,
        );
        const target = nextPlayer.pendingDeparture.destClubId;
        if (target) nextPlayer.pendingDeparture.destTeamName = resolveClubDisplayInfo(worldStateSession, target)?.name ?? nextDest;
      } else {
        nextPlayer.pendingDeparture = undefined;
      }
    }
  }

  // 离队后清除 pendingDeparture（玩家自己离队）
  if (!nextPlayer.team) {
    nextPlayer.pendingDeparture = undefined;
    nextPlayer.unattachedSinceRound = nextPlayer.unattachedSinceRound ?? nextPlayer.round;
  } else {
    nextPlayer.unattachedSinceRound = undefined;
  }

  return { player: nextPlayer, session: worldStateSession };
}

export function syncChoiceWorld(
  session: GameSession,
  worldStateSession: GameSession,
  nextPlayer: Player,
  result: RoundResult,
  tournament: TournamentProgress,
): GameSession {
  const { worldTournamentResult, completedTournamentInstance, completedTournamentDef } = tournament;
  const storyFlagSession = result.eventId === 'chain-incoming-signing-contest'
    ? finalizePendingIncomingSigning(
        clearPlayerTeamPendingStoryFlag(worldStateSession, nextPlayer, 'incoming-signing-pending'),
        nextPlayer,
      )
    : worldStateSession;

  if (storyFlagSession.player !== worldStateSession.player && result.eventId === 'chain-incoming-signing-contest') {
    nextPlayer = storyFlagSession.player;
  }
  const rebuildDecision = applyRebuildDecisionOutcome(
    storyFlagSession,
    nextPlayer,
    result.eventId,
    result.choiceId,
    result.success,
  );
  nextPlayer = rebuildDecision.player;

  let worldSession = { ...rebuildDecision.session, player: nextPlayer };
  if (nextPlayer.team) {
    worldSession = activateClubRuntime(worldSession, nextPlayer.team.clubId, 'player-team-active');
  }
  worldSession = {
    ...worldSession,
    history: [...session.history, result],
  };
  if (worldTournamentResult) {
    worldSession = recordWorldTournamentResult(
      worldSession,
      worldTournamentResult.tournament,
      worldTournamentResult.playerWon,
      worldTournamentResult.isFinalStage,
      worldTournamentResult.opponentClubId,
    );
    nextPlayer = worldSession.player;
  }
  // At year end the placement must count before promotions and the reset.
  const rollsOver = (nextPlayer.year ?? 1) > (worldSession.worldClubs?.season ?? 1);
  if (!rollsOver) worldSession = tickWorldClubRuntimes(worldSession, nextPlayer.round, 'round');
  if (completedTournamentInstance && completedTournamentDef) {
    worldSession = applyTournamentInstanceResultsToWorldClubs(worldSession, completedTournamentInstance, completedTournamentDef);
  }
  if (rollsOver) {
    const before = worldSession;
    worldSession = tickWorldClubRuntimes(before, nextPlayer.round, 'round');
    const list = worldSession.worldClubs?.annualRanking?.history[0];
    if (list && list.season === before.worldClubs?.season) {
      const myRank = list.entries.find(e => e.id === 'player')?.rank;
      const debated = list.debate && [list.debate.higher.id, list.debate.lower.id].includes('player');
      if (myRank || debated) {
        const pressure = worldSession.player.stress - before.player.stress;
        const award = myRank ? `年度 Top 20 第 ${myRank} 名` : '与年度 Top 20 擦肩而过';
        result.passiveEffects.push(award + (debated ? '，排名引发争议' : '') +
          (debated && pressure > 0 ? `，压力 +${pressure}` : '') + '。');
      }
    }
    const summary = worldSession.worldClubs?.seasonSummaries?.find((item) =>
      item.season === before.worldClubs?.season && item.round === nextPlayer.round);
    const goal = summary?.playerGoal;
    if (summary && goal) {
      const status = { active: '进行中', exceeded: '超额完成', completed: '已完成', partial: '部分完成', failed: '未达成' };
      const oldClub = before.worldClubs?.runtimeByClubId[goal.clubId];
      const newClub = worldSession.worldClubs?.runtimeByClubId[goal.clubId];
      const effects = [`${calendarYear(summary.season)} 年赛季结算 · 「${goal.label}」${status[goal.status]}`];
      const change = (name: string, from: number, to: number, unit = '') => {
        if (from !== to) effects.push(`${name} ${to > from ? '+' : ''}${to - from}${unit}`);
      };
      if (oldClub && newClub) {
        change('管理层耐心', oldClub.managementPatience ?? 60, newClub.managementPatience ?? 60);
        change('重建压力', oldClub.rebuildPressure ?? 0, newClub.rebuildPressure ?? 0);
      }
      const bonus = worldSession.player.economy?.pending?.bonus;
      if (bonus) effects.push(`超额完成奖金 +${bonus}K`);
      change('名气', before.player.fame ?? 0, worldSession.player.fame ?? 0);
      change('队伍信任', before.player.teamTrust, worldSession.player.teamTrust);
      if (before.player.team && worldSession.player.team) {
        change('月薪', before.player.team.monthlySalary, worldSession.player.team.monthlySalary, 'K');
      }
      result.passiveEffects.push(effects.join('，'));
    }
  }
  // The same result object is returned to the client and saved in history.
  result.fameChange = (worldSession.player.fame ?? 0) - (session.player.fame ?? 0);
  result.stageAfter = worldSession.player.stage;
  return worldSession;
}
