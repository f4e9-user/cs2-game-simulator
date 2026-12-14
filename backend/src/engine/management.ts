import { calendarYear, roundDate } from '../../../shared/calendar.js';
import { personalHistory } from './chronicle.js';
import {
  contractOptions, isProfessional, managementView, memberReports, recentForm, MANAGEMENT_ACTIONS,
  type ManagementCommand, type ManagementState, type MemberReport,
} from '../../../shared/management.js';
import { formatMoney } from '../../../shared/currency.js';
import { CLUBS } from '../data/clubs.js';
import { weeklyMatch } from './weeklyMatch.js';
import type { ClubRuntimeState, GameSession, Player, RoundResult, Teammate } from '../types.js';
import { contractBudget, detachClub, freshManagement, generateTeamOffer, releaseFromClub } from './club.js';
import { recordCash, restoreContractForm } from './economy.js';
import { applyMoneyTransaction } from './money.js';
import { syncClubTraining, updateTeamRoster, worldPlayerToTeammate } from './npcDevelopment.js';
import { makeRng } from './resolver.js';
import { clearBrokeTagIfFunded } from './tags.js';
import { detectRoleOverlap } from './team.js';
import { refreshVisibleTeamIdentities } from './teamIdentity.js';
import { TRANSFER_HISTORY_LIMIT } from './transferWindow.js';
import { clampFatigue, clampFeel, clampStress, clampTeamTrust, clampTilt, hashString } from './utils.js';
import { clubForSeason, withVrsScore } from './worldClubs.js';

export { startContract, releaseFromClub } from './club.js';

function stateFor(s: GameSession): ManagementState {
  const p = s.player;
  if (p.management?.clubId && p.management.clubId === p.team?.clubId) return { ...p.management };
  const state = freshManagement(p);
  // Existing saves retain their actual salary. Do not retroactively grant
  // signing options or appearance fees for work performed under old terms.
  if (p.team) {
    const signed = (p.tagExpiry?.['contract-cd'] ?? p.team.joinedRound + 48) - 48;
    state.contract = contractOptions(p, signed, true)[0];
    state.budget = contractBudget(p, s);
  }
  return state;
}

function note(m: ManagementState, message: string, result?: RoundResult) {
  m.log = [message, ...m.log].slice(0, 12);
  result?.passiveEffects.push(message);
}

function updateClub(s: GameSession, id: string, update: (club: ClubRuntimeState) => ClubRuntimeState) {
  const pool = s.worldClubs;
  const club = pool?.runtimeByClubId[id];
  if (!pool || !club) return;
  s.worldClubs = { ...pool, runtimeByClubId: { ...pool.runtimeByClubId, [id]: update(club) } };
}

function returnToLineup(s: GameSession, p: Player, m: ManagementState, text: string, result?: RoundResult) {
  if (!p.team) return;
  m.rotation = undefined;
  p.team = { ...p.team, teamStatus: 'starter', teamStatusUntilRound: undefined, coreStatus: 'contested' };
  updateClub(s, p.team.clubId, (club) => ({ ...club, coreStatus: 'contested' }));
  note(m, text, result);
}

function outsideTrial(s: GameSession, p: Player, m: ManagementState) {
  if (p.pendingOffer || p.pendingApplication) throw Error('请先处理已有邀请或申请');
  if (p.tags.includes('transfer-ban')) throw Error('转会限制期内不能参加试训');
  const candidates = CLUBS.filter((c) => !c.isRival && c.id !== p.team?.clubId)
    .map((c) => clubForSeason(c, s))
    .filter((c) => (c.tier === 'pro' || c.tier === 'semi-pro') && p.fame >= (c.requiredFame ?? 0));
  if (!candidates.length) throw Error('暂时没有开放试训的俱乐部');
  const rng = makeRng(hashString(`${s.id}:trial:${p.round}`));
  const club = candidates[Math.floor(rng() * candidates.length)]!;
  const { rating = 0.9 } = recentForm(p);
  const chance = Math.min(0.88, Math.max(0.25, 0.5 + (rating - 1) * 0.6 + p.fame / 500));
  if (rng() < chance) {
    p.pendingOffer = generateTeamOffer(club.id, { ...s, player: p });
    note(m, `${club.name} 看过试训录像，发来了月薪 ${formatMoney(p.pendingOffer.monthlySalary)} 的邀请。`);
  } else {
    note(m, `${club.name} 暂时没有给出合同，教练希望再看几场你的正式比赛。`);
  }
}

export function applyManagement(s: GameSession, command: ManagementCommand): Player {
  const current = s.player;
  if (s.status !== 'active' || s.phase !== 'action' || s.currentEvent || s.activeEventSequence)
    throw Error('请在行动阶段安排');
  if (!current.team) throw Error('当前没有战队');
  if (command?.round !== current.round || typeof command.type !== 'string')
    throw Error('安排无效，请刷新');
  const m = stateFor(s);
  const p: Player = { ...current, volatile: { ...current.volatile }, management: m };
  if (command.type === 'contract') {
    const option = m.offers?.find((o) => o.kind === command.kind);
    if (!option || (m.offerRound !== undefined && m.offerRound !== p.round)) throw Error('本次合同条款已确定');
    const salary = option.monthlySalary;
    const cut = p.salaryTracker?.originalMonthlySalary !== undefined;
    if (cut && p.salaryTracker) p.salaryTracker = { ...p.salaryTracker, originalMonthlySalary: salary };
    p.team = { ...current.team, monthlySalary: cut ? Math.floor(salary * 0.8) : salary };
    m.contract = option;
    m.offers = undefined;
    m.offerRound = undefined;
    if (option.kind === 'core') {
      p.team.coreStatus = 'player-core';
      updateClub(s, p.team.clubId, (club) => ({ ...club, coreStatus: 'player-core', rebuildCorePlayerId: 'player' }));
    }
    note(m, `${option.label}已签署 · 底薪 ${formatMoney(salary)}，按约执行至${roundDate(option.expiresRound, true, p)}。`);
    return p;
  }
  if (!Object.hasOwn(MANAGEMENT_ACTIONS, command.type)) throw Error('未知的管理安排');
  const { reason } = managementView(current);
  if (reason) throw Error(reason);
  const action = MANAGEMENT_ACTIONS[command.type];
  if (p.actionPoints < action.ap) throw Error('行动力不足');
  if (command.type === 'talk' || command.type === 'duo' || command.type === 'recommend') {
    const target = current.roster?.find((tm) => tm.id === command.teammateId);
    if (!target) throw Error('这名队友已不在阵容中');
    let gain = 0;
    if (command.type === 'recommend') {
      m.recommendation = { id: target.id, round: p.round };
      note(m, `你向教练举荐了 ${target.name}，接下来 12 周队内评估加 6 分。`);
    } else if (command.type === 'talk') {
      gain = target.personality === 'strict' ? 2 : 4;
      p.stress = clampStress(p.stress - 4);
      const response = {
        supportive: '主动陪你把上周的失误又过了一遍', strict: '请你下次早点把分歧说出来',
        star: '想争取更清晰的队内分工', grinder: '约你下次一起加练', drama: '终于说出了对队里气氛的担心',
      }[target.personality];
      note(m, `${target.name} ${response}。默契 +${gain}，压力 -4。`);
    } else {
      gain = (target.personality === 'grinder' ? 6 : 4) + (m.contract?.kind === 'veteran' ? 3 : 0);
      p.volatile.feel = clampFeel(p.volatile.feel + 0.5, p.feelCap);
      p.volatile.fatigue = clampFatigue(p.volatile.fatigue + 8);
      note(m, `和 ${target.name} 双排练习了 ${target.role} 的配合。默契 +${gain}，手感 +0.5，疲劳 +8。`);
    }
    if (gain) {
      const chemistry = clampTeamTrust((target.chemistry ?? 50) + gain);
      p.roster = current.roster!.map((tm) => tm.id === target.id ? { ...tm, chemistry } : tm);
      updateClub(s, current.team.clubId, (club) => ({
        ...club, fullRoster: club.fullRoster.map((wp) =>
          wp.id === target.id ? { ...wp, internalChemistry: chemistry } : wp),
      }));
    }
  } else {
    if (!m.rotation || current.pendingMatch) throw Error('仅在下放轮休且未报名时开放');
    switch (command.type) {
      case 'scrim':
        m.rotation = { ...m.rotation, scrims: m.rotation.scrims + 1 };
        p.volatile.fatigue = clampFatigue(p.volatile.fatigue + 10);
        p.teamTrust = clampTeamTrust(p.teamTrust + 4);
        if (m.rotation.scrims >= 2) returnToLineup(s, p, m, '完成两场训练赛，教练提前恢复了你的首发位置。');
        else note(m, '完成第一场训练赛。教练还想看一场，再决定是否提前恢复首发。');
        break;
      case 'watch':
        p.teamTrust = clampTeamTrust(p.teamTrust + 3);
        p.volatile.tilt = clampTilt(p.volatile.tilt - 1);
        note(m, '你和教练看完比赛录像，复盘了落后时的沟通。信任 +3，心态波动 -1。');
        break;
      case 'train':
        p.volatile.feel = clampFeel(p.volatile.feel + 1, p.feelCap);
        p.volatile.fatigue = clampFatigue(p.volatile.fatigue + 6);
        note(m, '你按自己的节奏完成了一组自由训练。手感 +1，疲劳 +6。');
        break;
      case 'vacation':
        p.stress = clampStress(p.stress - 10);
        p.volatile.fatigue = clampFatigue(p.volatile.fatigue - 15);
        note(m, '你离开基地短暂度假。压力 -10，疲劳 -15，复评日期不变。');
        break;
      case 'tryout':
        outsideTrial(s, p, m);
        break;
    }
  }
  p.actionPoints -= action.ap;
  m.lastAction = current.round;
  return p;
}

// The match engine supplies a personal scorecard and a team scoreline. NPC
// ratings use that scoreline, role skills and chemistry at kickoff; seed by
// fixture and player so saving/reloading or changing roster order has no effect.
function teammateRating(s: GameSession, tm: Teammate, match: RoundResult) {
  const rng = makeRng(hashString(`${s.id}:${match.eventId}:${match.playedRound ?? match.round}:${tm.id}`));
  const stats = tm.stats;
  const primary = tm.role === 'IGL' || tm.role === 'Lurker' ? stats.intelligence :
    tm.role === 'Support' ? stats.mentality : stats.agility;
  const skill = primary * 0.5 + (stats.agility + stats.intelligence + stats.experience + stats.mentality) / 8;
  const baseline = { youth: 4.5, 'semi-pro': 7, pro: 10.5, top: 13.5 }[s.player.team!.tier];
  const { teamScore, enemyScore } = match.matchStats!;
  const margin = (teamScore - enemyScore) / Math.max(1, teamScore + enemyScore);
  const variance = tm.personality === 'grinder' ? 0.27 : tm.personality === 'drama' ? 0.55 : 0.42;
  const rating = 1 + (skill - baseline) * 0.035 + (tm.chemistry ?? 50) * 0.0015 - 0.075 +
    (match.success ? 0.09 : -0.09) + margin * 0.22 + (rng() - 0.5) * variance;
  return Math.max(50, Math.min(220, Math.round(rating * 100))) / 100;
}

function bonus(p: Player, m: ManagementState, result: RoundResult, label: string, amount: number) {
  if (amount <= 0) return;
  const paid = applyMoneyTransaction(p, amount);
  recordCash(p, 'bonus', paid);
  m.bonusPaid += paid;
  clearBrokeTagIfFunded(p);
  result.passiveEffects.push(`${label} +${formatMoney(paid)}${paid < amount ? '（钱包已满）' : ''}`);
}

function settleTerms(before: GameSession, world: GameSession, result: RoundResult, m: ManagementState) {
  const p = world.player;
  const contract = m.contract!;
  // Old salary-only saves and academy deals continue following their existing
  // division and development rules until a professional deal is actually signed.
  if (contract.kind === 'standard') {
    m.contract = { ...contract, monthlySalary: p.salaryTracker?.originalMonthlySalary ?? p.team!.monthlySalary };
  }
  m.budget = contractBudget(p, world);
  if (m.offers) {
    if (m.offerRound !== undefined && p.round > m.offerRound) {
      m.offers = undefined;
      m.offerRound = undefined;
    } else if (!p.restRounds && !(p.pendingMatch?.resolveYear === p.year && p.pendingMatch.resolveWeek === p.week)) {
      m.offerRound = p.round;
    }
  }
  const window = Math.max(0, Math.floor((before.player.round - contract.signedRound) / 12));
  if (window !== m.bonusWindow) {
    m.bonusWindow = window;
    m.bonusCount = 0;
  }
  const business = p.economy?.lastBusiness;
  if (contract.commercialBonus && business === before.player.round && business !== m.lastBusiness) {
    m.lastBusiness = business;
    bonus(p, m, result, '商业合同履约奖', contract.commercialBonus);
  }
  // An optional debrief can be the last decision of a match week.
  const fixture = weeklyMatch(before, result);
  const match = fixture?.result;
  if (match && before.player.team?.clubId === p.team?.clubId &&
      (!match.teamSnapshot || match.teamSnapshot.clubId === p.team?.clubId)) {
    const ratings: Record<string, number> = { player: match.matchStats!.rating };
    for (const tm of before.player.roster ?? []) ratings[tm.id] = teammateRating(before, tm, match);
    m.matches = [...m.matches.filter((r) => r.round > p.round - 48), { round: p.round, won: match.success, ratings }].slice(-12);
    if (contract.appearance && m.bonusCount < 5) {
      m.bonusCount++;
      bonus(p, m, result, `正式赛出场奖（${m.bonusCount}/5）`, contract.appearance);
    }
    if (fixture?.tier === 'major' && fixture.final && match.success) {
      bonus(p, m, result, 'Major 夺冠合同奖', contract.majorBonus);
    }
  }
  // The next action phase should display the new quarter's allowance.
  if (p.round > contract.signedRound && (p.round - contract.signedRound) % 12 === 0) {
    m.bonusWindow++;
    m.bonusCount = 0;
  }
}

function benchTeammate(s: GameSession, m: ManagementState, weakest: MemberReport, reason: string, result: RoundResult) {
  const p = s.player;
  const team = p.team!;
  const runtime = s.worldClubs?.runtimeByClubId[team.clubId];
  if (!runtime || !p.roster) return;
  const club = syncClubTraining(runtime, p);
  const reserve = club.fullRoster.find((wp) => !p.roster!.some((tm) => tm.id === wp.id));
  const outgoing = club.fullRoster.find((wp) => wp.id === weakest.id);
  if (!reserve || !outgoing || p.roster.length !== 4) return;
  const replacement = { ...reserve, status: 'starter' as const };
  const roster = p.roster.map((tm) => tm.id === outgoing.id ? worldPlayerToTeammate(replacement, 40) : tm);
  const fullRoster = club.fullRoster.map((wp) =>
    wp.id === outgoing.id ? replacement : wp.id === reserve.id ? { ...outgoing, status: 'bench' as const } : wp);
  const next = updateTeamRoster(p, roster, s.id);
  const coreStatus = team.coreStatus === 'rotation-risk' ? 'contested' : team.coreStatus;
  next.team = { ...team, coreStatus, roleOverlap: detectRoleOverlap(next, roster) };
  s.player = refreshVisibleTeamIdentities(next, true);
  updateClub(s, team.clubId, () => withVrsScore({
    ...club, coreStatus, fullRoster, playerIds: fullRoster.map((wp) => wp.id),
    rebuildCorePlayerId: club.rebuildCorePlayerId === outgoing.id ? undefined : club.rebuildCorePlayerId,
    rosterStability: Math.max(0, club.rosterStability - 8),
  }));
  if (m.recommendation?.id === outgoing.id) m.recommendation = undefined;
  const summary = `${reason}。教练组将 ${outgoing.name}（${weakest.score} 分）下放，${reserve.name} 进入首发。`;
  s.transferHistory = [{
    id: `bench:${team.clubId}:${p.round}:${outgoing.id}`, season: p.year,
    playerId: outgoing.id, fromClubId: team.clubId, toClubId: team.clubId, type: 'benching' as const, summary,
  }, ...(s.transferHistory ?? [])].slice(0, TRANSFER_HISTORY_LIMIT);
  note(m, summary, result);
}

function reviewSquad(s: GameSession, m: ManagementState, result: RoundResult) {
  const p = s.player;
  const team = p.team!;
  const season = s.worldClubs?.seasonSummaries?.find((row) => row.round === p.round && row.playerGoal?.clubId === team.clubId);
  const goal = season?.playerGoal;
  if (goal) {
    if (goal.status === 'completed' || goal.status === 'exceeded') {
      m.missedGoals = 0;
      m.reviewPending = undefined;
      m.repeatFailure = undefined;
      m.watchSince = undefined;
      m.previousBench = undefined;
      note(m, `本季达成「${goal.label}」，管理层解除考察。`);
    } else if (p.round - team.joinedRound >= 12 && isProfessional(p) &&
        (goal.status === 'failed' || goal.status === 'partial')) {
      m.missedGoals++;
      m.repeatFailure = m.missedGoals >= 2;
      m.watchSince = p.round;
      m.reviewPending = `${calendarYear(season!.season)} 年未完成「${goal.label}」，连续 ${m.missedGoals} 季未达标`;
      note(m, `${m.reviewPending}。管理层会核查五人的正式赛表现和配合。`, result);
    }
  }
  if (!isProfessional(p) || p.round - team.joinedRound < 12 || m.rotation) return;
  // A full run of poor form after the warning can force a mid-season
  // review, but never punish a second time for the same three fixtures.
  if (!m.reviewPending && m.watchSince !== undefined && p.round - m.watchSince >= 12 &&
      m.matches.filter((match) => match.round > m.watchSince!).length >= 3) {
    m.reviewPending = '上季目标落空后的阵容复评';
  }
  if (!m.reviewPending || p.pendingMatch || p.restRounds ||
      (s.activeTournamentInstance && s.activeTournamentInstance.status !== 'completed') ||
      (s.activeEventSequence?.status === 'active' && s.activeEventSequence.type === 'tournament-series')) return;
  const reports = memberReports(p);
  const weakest = reports.filter((row) => row.played >= 3).sort((a, b) => a.score - b.score)[0];
  if (!weakest || reports.length !== 5) return;
  const reason = m.reviewPending;
  m.reviewPending = undefined;
  m.watchSince = m.missedGoals ? p.round : undefined;
  const persistent = m.repeatFailure;
  m.repeatFailure = undefined;
  if (weakest.score >= 46 && !persistent) {
    note(m, `五人评估暂时通过，${weakest.name} 得分最低（${weakest.score} 分）。保留阵容，继续观察。`, result);
    return;
  }
  if (weakest.id !== 'player') {
    benchTeammate(s, m, weakest, reason, result);
    return;
  }
  const afterReturn = m.previousBench !== undefined && m.matches.filter((row) => row.round > m.previousBench!).length >= 3;
  if (m.missedGoals >= 2 && afterReturn && weakest.score < 46) {
    const summary = `${reason}，复出后队内评估仍为末位（${weakest.score} 分），俱乐部解除合同`;
    if (s.worldClubs) s.worldClubs = personalHistory(s.worldClubs, { id: 'player', name:p.name }, team.clubId,
      `${team.name} 在阵容评估后和 ${p.name} 解除了合同。`, `release:${team.clubId}:${p.round}`);
    s.player = releaseFromClub(s, summary);
    result.passiveEffects.push(s.player.management!.log[0]!);
    return;
  }
  m.rotation = { untilRound: p.round + 4, scrims: 0 };
  m.previousBench = p.round;
  p.team = { ...team, teamStatus: 'rotation', teamStatusUntilRound: m.rotation.untilRound, coreStatus: 'benched' };
  updateClub(s, team.clubId, (club) => ({
    ...club, coreStatus: 'benched', rebuildCorePlayerId: club.rebuildCorePlayerId === 'player' ? undefined : club.rebuildCorePlayerId,
  }));
  note(m, `${reason}。你在全队评估中排名末位（${weakest.score} 分），下放 4 周，底薪照付。参加两场训练赛可提前复出。`, result);
}

// Scouted first-team places are earned. A quiet calendar or an injury alone
// is never evidence of poor play. The existing rotation path offers scrims.
function reviewScoutedTrial(s: GameSession, m: ManagementState, result: RoundResult): boolean {
  const p = s.player;
  const t = p.team!;
  if (!t.scoutedTrial || t.teamStatus !== 'trial' || !t.teamStatusUntilRound) return false;
  if (p.round < t.teamStatusUntilRound) {
    if (p.round === t.teamStatusUntilRound - 4) {
      note(m, '试训过半。教练还会看正式赛 Rating 和队内信任，没赶上赛事也能靠日常磨合争取首发。', result);
    }
    return true;
  }
  if (p.restRounds || p.pendingMatch || p.pendingOffer ||
      (s.activeTournamentInstance && s.activeTournamentInstance.status !== 'completed') ||
      (s.activeEventSequence?.status === 'active' && s.activeEventSequence.type === 'tournament-series')) return true;
  const { matches, ratingSum } = t.scoutedTrial;
  const average = ratingSum / Math.max(1, matches);
  const trust = p.teamTrust ?? 0;
  const role = p.activeRole ?? t.scoutedTrial.role ?? p.preferredRole;
  const adjusted = average + (role === 'IGL' || role === 'Support' ? .05 : 0);
  const report = matches ? '试训期间 ' + matches + ' 场正式赛平均 Rating ' + average.toFixed(2) : '试训期间没有正式赛战绩';
  if (matches >= 3 && adjusted < .85 && trust < 45) {
    s.player = releaseFromClub(s, report + '，配合也未达预期，教练组决定不再留用');
    result.passiveEffects.push(s.player.management!.log[0]!);
    return true;
  }
  p.team = { ...t, scoutedTrial: undefined };
  if (matches ? adjusted >= 1 || (adjusted >= .90 && trust >= 48) : trust >= 45) {
    returnToLineup(s, p, m, report + '。教练认可你的表现，你已通过试训进入首发。', result);
  } else {
    m.rotation = { untilRound: p.round + 4, scrims: 0 };
    p.team = { ...p.team, teamStatus: 'rotation', teamStatusUntilRound: m.rotation.untilRound, coreStatus: 'benched' };
    updateClub(s, t.clubId, club => ({ ...club, coreStatus: 'benched' }));
    note(m, report + '。教练让你先轮换四周，底薪照付，完成两场训练赛可以提前进入首发。', result);
  }
  return true;
}

// The caller has already applied the fixture and the annual club objective,
// but has not closed the cash ledger. Operate on the new world only.
export function settleManagement(before: GameSession, world: GameSession, result: RoundResult): void {
  if (world.player.round <= before.player.round) return;
  if (!world.player.team) {
    if (before.player.team) detachClub(world, before.player);
    if (world.player.management?.clubId) world.player = { ...world.player, management: freshManagement(world.player) };
    return;
  }
  if (!world.player.management) world.player = restoreContractForm(world.player, before.history);
  const m = stateFor(world);
  if (m.lastSettlement === world.player.round) return;
  m.lastSettlement = world.player.round;
  const p = { ...world.player, management: m };
  world.player = p;
  if (m.recommendation && p.round >= m.recommendation.round + 12) m.recommendation = undefined;
  if (m.rotation) {
    m.restedWeeks++;
    if (p.round >= m.rotation.untilRound || p.pendingMatch) {
      returnToLineup(world, p, m, p.pendingMatch
        ? '因已有赛事安排，教练提前召回你进入首发。' : '四周轮休结束，教练组复评后恢复了你的首发位置。', result);
    }
  }
  settleTerms(before, world, result, m);
  if (reviewScoutedTrial(world, m, result)) return;
  reviewSquad(world, m, result);
}
