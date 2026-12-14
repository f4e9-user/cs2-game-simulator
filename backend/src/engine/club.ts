import { rivalsFor } from './chronicle.js';
import { fameAfterLadderSigning, ladderRestricted, type LadderInvitation } from '../../../shared/ladder.js';
import { academyParentId } from '../../../shared/clubNames.js';
import { appendMedia } from './leagueMedia.js';
import { hasStaff } from '../../../shared/development.js';
import { applyPublicity, restoreContractForm, salaryQuote } from './economy.js';
import { contractOptions, isProfessional, type ManagementState } from '../../../shared/management.js';
import { formatMoney } from '../../../shared/currency.js';
import { syncClubTraining } from './npcDevelopment.js';
import { CLUBS, getClub } from '../data/clubs.js';
import { CONTRACT_DISPUTE_WEEKS, contractDisputeCost } from '../../../shared/teamTransfer.js';
import { capitalSalaryMultiplier, clubArchetype, clubHeritage } from '../data/clubIdentity.js';
import type {
  Club,
  ClubOriginFit,
  ClubOriginPreference,
  ClubTier,
  GameSession,
  PendingApplication,
  Player,
  PlayerTeam,
  TeamOffer,
} from '../types.js';
import { STAGE_ORDER } from './constants.js';
import { finalizePlayerCareerSnapshot } from './careerSnapshot.js';
import { createInitialPendingDeparture } from './departure.js';
import { clearTeamQualifications } from './qualification.js';
import { makeRng, stageIndex } from './resolver.js';
import {
  deriveInitialTeamStatus,
  deriveJoinMode,
  detectRoleOverlap,
  joinReason,
  playerFillsRosterNeed,
  rosterFromClubRuntime,
  settleSalaryOnDeparture,
} from './team.js';
import { refreshVisibleTeamIdentities } from './teamIdentity.js';
import { clampNumber, clampTeamTrust, dedupe, hashString, nowIso } from './utils.js';
import { activateClubRuntime, clubForSeason, deriveRosterNeed, previewClubRuntime } from './worldClubs.js';
import { minimumStageForTeamTier } from './stageProgression.js';
import { generateSeasonGoal, offerGoalPreview } from './seasonGoal.js';
import { applyAutomaticTagCleanup } from './tags.js';
import { ensurePlayerTournamentEntry } from './tournamentInstance.js';
import { recordFanSigning } from './fandom.js';
import { announceOpenSigning, validTrialOffer } from './playerScouting.js';

type YouthApplicationResult = 'pass' | 'tryout' | 'reject';

function scoreYouthApplication(player: Player, club: Club, originFitBonus: number, exceptionBonus: number): {
  score: number;
  result: YouthApplicationResult;
} {
  const tp = player.tierParticipations ?? {};
  const tc = player.tierChampionships ?? {};
  const rookieParticipations = (tp.c ?? 0) + (tp.b ?? 0);
  const bParticipations = tp.b ?? 0;
  const rookieChampionships = (tc.c ?? 0) + (tc.b ?? 0);
  const traitIds = new Set(player.traits);

  let score = 35;
  score += Math.min(20, rookieParticipations * 5);
  score += Math.min(10, bParticipations * 5);
  score += Math.min(24, rookieChampionships * 12);
  if (traitIds.has('aim-god')) score += 18;
  if (traitIds.has('tactical-mind')) score += 12;
  if (traitIds.has('ice-cold')) score += 10;
  if (traitIds.has('grinder')) score += 8;
  if (traitIds.has('support-soul')) score += 8;
  score += Math.min(12, Math.floor((player.fame ?? 0) / 2));
  if (player.backgroundId === 'youth-reserve') score += 10;
  if ((player.originRegion ?? '本地') === club.region) score += 6;
  if (hasStaff(player.development, 'agent')) score += 5;
  if (player.originRegion !== club.region && player.development) score += Math.floor(player.development.english / 20);
  score += originFitBonus;
  score += exceptionBonus;
  if ((player.stress ?? 0) >= 70) score -= 8;
  if ((player.volatile?.fatigue ?? 0) >= 75) score -= 8;
  if (player.tags.some((tag) => ['banned', 'dirty-money', 'match-fixing', 'cheat'].includes(tag))) score -= 30;

  if (score >= 85) return { score, result: 'pass' };
  if (score >= 50) return { score, result: 'tryout' };
  return { score, result: 'reject' };
}

function resolveClubOriginPreference(club: Club): ClubOriginPreference {
  if (club.originPreference) return club.originPreference;
  if (club.region === '本地') return 'local-core';
  if (club.tier === 'top') return 'international-open';
  return 'regional-core';
}

function resolvePreferredOriginRegions(club: Club, preference: ClubOriginPreference): string[] {
  if (club.preferredOriginRegions && club.preferredOriginRegions.length > 0) {
    return [...club.preferredOriginRegions];
  }
  if (preference === 'international-open') return [];
  return club.region === '???' ? ['本地'] : [club.region];
}

export function sameMacroRegion(origin: string, clubRegion: string): boolean {
  if (origin === clubRegion) return true;
  const groups: string[][] = [
    ['亚太', '中国', '东南亚', '蒙古', '大洋洲'],
    ['欧洲', 'CIS / 东欧'],
    ['北美'],
    ['南美'],
    ['中东'],
    ['本地'],
  ];
  return groups.some((group) => group.includes(origin) && group.includes(clubRegion));
}

function resolveClubOriginFit(originRegion: string, club: Club): {
  preference: ClubOriginPreference;
  fit: ClubOriginFit;
  bonus: number;
  preferredRegions: string[];
} {
  const preference = resolveClubOriginPreference(club);
  const preferredRegions = resolvePreferredOriginRegions(club, preference);
  if (preference === 'international-open') {
    return { preference, fit: 'open', bonus: 0, preferredRegions };
  }

  if (preferredRegions.includes(originRegion)) {
    return {
      preference,
      fit: originRegion === club.region ? 'match' : 'regional',
      bonus: preference === 'local-core' ? 2 : 1,
      preferredRegions,
    };
  }

  if (preference === 'regional-core' && sameMacroRegion(originRegion, club.region)) {
    return { preference, fit: 'regional', bonus: 0, preferredRegions };
  }

  return {
    preference,
    fit: 'mismatch',
    bonus: preference === 'local-core' ? -2 : -1,
    preferredRegions,
  };
}

function clubExceptionContext(player: Player, club: Club, runtime: ReturnType<typeof previewClubRuntime> | null): {
  bonus: number;
  reasons: string[];
} {
  const reasons: string[] = [];
  let bonus = 0;

  const currentFame = player.fame ?? 0;
  const currentExperience = player.stats.experience ?? 0;
  const fameThreshold = club.requiredFame ?? 0;

  if (currentFame >= fameThreshold + 20) {
    bonus += 2;
    reasons.push('名气远高于门槛');
  } else if (currentFame >= fameThreshold + 10) {
    bonus += 1;
    reasons.push('名气高于常规线');
  }

  if (currentExperience >= 12) {
    bonus += 1;
    reasons.push('比赛经验充足');
  }

  const championshipCount = (player.tournamentChampionships ?? 0)
    + Object.values(player.tierChampionships ?? {}).reduce((sum, value) => sum + value, 0);
  if (championshipCount >= 1) {
    bonus += 1;
    reasons.push('近期有冠军表现');
  }

  if (runtime) {
    const need = deriveRosterNeed(runtime);
    const needCount = need.neededRoles.length + need.neededIdentities.length;
    if (runtime.rosterStability <= 45 || runtime.currentForm <= -15 || needCount >= 2) {
      bonus += 1;
      reasons.push('阵容或状态存在缺口');
    }
  }

  if (club.tier === 'top' && currentFame >= 35) {
    bonus += 1;
    reasons.push('高段位破格尝试');
  }

  return { bonus, reasons };
}

export function clubApplicationRollBonus(player: Player, eventId: string): number {
  const isApplicationEvent = eventId === 'chain-club-response' ||
    eventId === 'chain-club-interview' ||
    eventId === 'chain-club-interview-open-match' ||
    eventId === 'chain-club-interview-talent';
  if (!isApplicationEvent || !player.pendingApplication) return 0;

  const originBonus = player.pendingApplication.originFitBonus ?? 0;
  const exceptionBonus = player.pendingApplication.exceptionBonus ?? 0;
  const eventBonus = [
    'club-exception-scouted',
    'club-exception-roster-window',
    'club-exception-referenced',
  ].some((tag) => player.tags.includes(tag)) ? 1 : 0;
  return Math.max(-2, Math.min(4, originBonus + exceptionBonus + eventBonus));
}

export function applyClubRequest(
  session: GameSession,
  clubId: string,
): Player {
  if (session.status !== 'active') throw new Error('session is not active');
  const definition = getClub(clubId);
  if (!definition || definition.isRival) throw new Error('未知俱乐部');
  const club = clubForSeason(definition, session);

  const player = session.player;
  if ((player.restRounds ?? 0) > 0) {
    throw new Error('休养期间不能申请战队');
  }
  if (player.tags.includes('transfer-ban')) {
    throw new Error('因贷款违约，你目前被禁止转会（还有' + ((player.tagExpiry?.['transfer-ban'] ?? player.round) - player.round) + '回合）');
  }
  if (player.team && clubId === player.team.clubId) throw new Error('已经在这支战队了');
  if (player.team) throw new Error('你已经有战队了');
  if (player.pendingOffer) throw new Error('请先答复已有的入队邀请');
  if (player.pendingApplication) throw new Error('已经有一个进行中的申请');

  const isRookieApplyingToYouth = player.stage === 'rookie' && club.requiredStage === 'youth';
  if (!isRookieApplyingToYouth && STAGE_ORDER.indexOf(player.stage) < STAGE_ORDER.indexOf(club.requiredStage)) {
    throw new Error('当前阶段不满足该俱乐部的门槛');
  }
  if (club.requiredFame !== undefined && (player.fame ?? 0) < club.requiredFame) {
    throw new Error(`名气不足，需要 ≥ ${club.requiredFame}`);
  }

  const ap = player.actionPoints ?? 0;
  if (ap < 25) throw new Error('行动力不足');

  const runtime = previewClubRuntime(session, club.id);
  const originRegion = player.originRegion || '本地';
  const originFit = resolveClubOriginFit(originRegion, club);
  const exception = clubExceptionContext(player, club, runtime);
  const fan = player.lifeStory?.fandom;
  if (fan?.kind === 'club' && fan.clubId === (runtime.business?.orgId ?? club.id) &&
    fan.progress.some(p => p.moment === 'academyDebut')) {
    exception.bonus++;
    exception.reasons.push(`${fan.academyName} 的实战推荐`);
  }
  const youthApplication = player.stage === 'rookie' && club.requiredStage === 'youth'
    ? scoreYouthApplication(player, club, originFit.bonus, exception.bonus)
    : null;

  const responseDelay = 2 + Math.floor(Math.random() * 3);
  const pending: PendingApplication = {
    clubId,
    clubName: club.name,
    appliedRound: player.round,
    responseRound: player.round + responseDelay,
    path: youthApplication ? 'youth-score' : undefined,
    score: youthApplication?.score,
    result: youthApplication?.result,
    originRegion,
    originPreference: originFit.preference,
    originFit: originFit.fit,
    originFitBonus: originFit.bonus,
    exceptionBonus: exception.bonus,
    exceptionReasons: exception.reasons,
  };

  const nextTags = dedupe([
    ...player.tags.filter((tag) => tag !== 'club-rejected-notify'),
    'applying',
    `club-origin-${originFit.fit}`,
    ...(exception.bonus > 0 ? ['club-exception-ready'] : []),
    ...(exception.reasons.includes('名气远高于门槛') ? ['club-exception-strength'] : []),
    ...(exception.reasons.includes('阵容或状态存在缺口') ? ['club-exception-roster'] : []),
  ]);

  return {
    ...player,
    actionPoints: ap - 25,
    pendingApplication: pending,
    ...(player.amateurScout ? { amateurScout: undefined, amateurScoutNote: '已提交申请，本次公开赛考察结束。',
      amateurScoutAfter: player.round + 3 } : {}),
    tags: nextTags,
  };
}

function announceLadderSigning(session: GameSession, signed: Player, invite: LadderInvitation): Player {
  const team = signed.team!;
  const first = !session.player.everHadTeam;
  const rookie = !signed.tournamentParticipations;
  const scrutiny = rookie && invite.tier === 'top';
  const day = signed.day ?? 1;
  const id = `ladder-signing:${team.clubId}:${signed.round}`;
  session.weeklyNews = [...(session.weeklyNews ?? []), {
    id, eventId: id, type: 'broadcast', createdAt: nowIso(),
    title: `${team.name} 官宣 · ${signed.name} 随一队试训`,
    narrative: `${signed.age} 岁的 ${signed.name} 在天梯打到了 ${invite.elo} 分。俱乐部分析师跟踪了 ${invite.watched} 场对局，随后向教练组推荐了这名选手。双方已签署带薪试训合同。`,
    source: { kind: 'world-transfer', year: signed.year, week: signed.week, day, clubId: team.clubId },
  }];
  if (session.worldClubs) {
    const common = { season: signed.year, week: signed.week, day, kind: 'official' as const, playerId: 'player', clubId: team.clubId };
    session.worldClubs = { ...session.worldClubs, media: appendMedia(session.worldClubs.media, [
      { ...common, id, role: '俱乐部', author: team.name,
        text: `欢迎 ${signed.name} 加入一队试训！分析师最初在 ${invite.elo} 分的天梯局里注意到了这名选手。` },
      { ...common, id: id + ':reply', replyTo: id, role: '粉丝', author: '周末排位党',
        text: scrutiny ? '一场正式比赛都没打过就进一队？我得看看首秀再说。'
          : rookie ? '原来排位打上去真有人看！想看看这位新人什么时候首秀。' : '最近在高分局里见过这个 ID，期待他穿上新队服。' },
    ]) };
  }
  if (!first) return signed;
  session.sentiment = clampNumber((session.sentiment ?? 50) + (scrutiny ? -3 : 2), 0, 100);
  const pressNote = scrutiny ? '有球迷担心你缺乏正式比赛经验，首秀格外受关注。' : '靠高分天梯赢得试训的故事，让一些球迷记住了你。';
  const life = signed.life ?? { memories: [], legacy: [] };
  return applyPublicity({ ...signed, life: { ...life, pressNote } }, invite.tier === 'top' ? 7 : 3);
}

export function respondTeamOffer(
  session: GameSession,
  accept: boolean,
): Player {
  if (session.status !== 'active') throw new Error('session is not active');
  const player = session.player;
  if ((player.restRounds ?? 0) > 0) {
    throw new Error('休养期间不能处理入队邀请');
  }
  const offer = player.pendingOffer;
  if (!offer) throw new Error('没有待处理的入队邀请');

  if (accept && player.amateur && player.pendingMatch) throw Error('业余队阵容已锁定，请先打完比赛或退赛再签约。');
  if (offer.amateurInvite) {
    if (!accept) {
      return { ...player, pendingOffer: null, amateurScoutAfter: player.round + 4,
        amateurScoutNote: '你婉拒了' + offer.clubName + '的试训。接下来仍可以通过比赛争取新机会。' };
    }
    if (player.team || player.pendingMatch || player.pendingApplication || ladderRestricted(player) || player.stage === 'retired') {
      throw Error('请先完成赛事并确认可以自由签约。');
    }
    if (!validTrialOffer(session, offer)) throw Error('试训名额已变更，请婉拒这份失效的邀请。');
    const invite = offer.amateurInvite;
    const joined = joinTeamFromOffer(session, { ...player, fame: fameAfterLadderSigning(player, invite.tier) },
      { ...offer, teamStatus: 'trial', teamStatusUntilRound: player.round + 8 }, { contractDispute: false });
    return announceOpenSigning(session, joined, invite);
  }
  if (offer.ladderInvite) {
    const runtime = session.worldClubs?.runtimeByClubId[offer.clubId];
    if (accept) {
      if (!runtime || academyParentId(offer.clubId) || (runtime.business?.orgId ?? runtime.clubId) !== offer.ladderInvite.orgId || runtime.tier !== offer.ladderInvite.tier) {
        throw new Error('俱乐部已变更，原试训合同失效，请拒绝这份邀请。');
      }
      if (player.team || player.pendingApplication || ladderRestricted(player)) {
        throw new Error('只有可自由签约的选手才能接受天梯试训。');
      }
      if (player.pendingMatch) throw new Error('请先完成已报名的赛事，再接受试训。');
      const invite = offer.ladderInvite;
      const joined = joinTeamFromOffer(session, { ...player, fame: fameAfterLadderSigning(player, invite.tier) },
        { ...offer, teamStatusUntilRound: player.round + 8 }, { contractDispute: false });
      return announceLadderSigning(session, joined, invite);
    }
    return {
      ...player, pendingOffer: null,
      ladder: player.ladder && { ...player.ladder, reviewAfter: player.round + 3,
        note: `你婉拒了 ${offer.clubName} 的试训。继续保持高分，等下一轮招募。` },
    };
  }

  if (accept) {
    return joinTeamFromOffer(session, player, offer, { contractDispute: true });
  } else {
    const cooldownTag = 'poach-cd';
    const nextTagExpiry = { ...(player.tagExpiry ?? {}), [cooldownTag]: player.round + 10 };
    const cleanedTags = player.tags.filter((t) => t !== 'applying' && t !== 'interview-pending' && t !== 'club-rejected-notify');
    const nextTags = cleanedTags.includes(cooldownTag) ? cleanedTags : [...cleanedTags, cooldownTag];
    return {
      ...player,
      pendingOffer: null,
      pendingApplication: null,
      tags: nextTags,
      tagExpiry: nextTagExpiry,
    };
  }
}

function resetTeamStint(player: Player): Player {
  // Use the same cleanup as leaving a club. Keep career achievements and
  // preferred position, while the new lineup gets its own role assignment.
  const cleaned = applyAutomaticTagCleanup({
    ...player, team: null, pendingApplication: null, roleTransition: null,
  });
  const fromPreviousTeam = (tag: string) => [
    'caller-backed', 'role-clarity', 'team-conflict', 'contract-cd', 'just-joined-team',
    'applying', 'interview-pending', 'interview-ready', 'club-rejected-notify',
  ].includes(tag) || tag.startsWith('rebuild-') || tag.startsWith('role-transition-') || (tag.startsWith('team-') && tag.endsWith('-cd'));
  return {
    ...cleaned,
    tags: cleaned.tags.filter((tag) => !fromPreviousTeam(tag)),
    // Some one-off events only store an expiry marker, without a visible tag.
    tagExpiry: Object.fromEntries(Object.entries(cleaned.tagExpiry ?? {}).filter(([tag]) => !fromPreviousTeam(tag))),
    activeRole: null,
    visibleTeamIdentity: undefined,
    teamIdentitySinceRound: undefined,
    activeRoleRounds: 0,
    roleCrystallized: false,
    contractRenewals: 0,
    consecutiveLosses: 0,
    buffs: (cleaned.buffs ?? []).filter((buff) => buff.id !== 'team-tactical-ready'),
    roundCombos: (cleaned.roundCombos ?? []).filter((combo) =>
      !['team-practice-link', 'team-meeting-ready', 'locker-room-open'].includes(combo.id)),
    forceNextEvent: /^chain-(role-transition-|teammate-transfer-|team-|rebuild-|contract-renewal|incoming-signing-)/.test(cleaned.forceNextEvent ?? '')
      ? null : cleaned.forceNextEvent,
  };
}

export function joinTeamFromOffer(
  session: GameSession,
  sourcePlayer: Player,
  quote: TeamOffer,
  options: { contractDispute: boolean },
): Player {
  const hadTeam = Boolean(sourcePlayer.team);
  const departing = hadTeam ? finalizePlayerCareerSnapshot(sourcePlayer) : sourcePlayer;
  if (hadTeam) {
    settleSalaryOnDeparture(departing);
    detachClub(session, departing);
  }
  const player = resetTeamStint(departing);

  if (hadTeam && options.contractDispute) {
    const cost = contractDisputeCost(player);
    player.fame = (player.fame ?? 0) - cost.fameLoss;
    player.stress = (player.stress ?? 0) + cost.stressGain;
    player.tagExpiry['contract-dispute'] = player.round + CONTRACT_DISPUTE_WEEKS;
    player.tags = dedupe([...player.tags, 'contract-dispute']);
  }

  // A contract may have been offered before a promotion or relegation. Honor
  // the salary quote, but join the division the club actually plays in.
  const tier = session.worldClubs?.runtimeByClubId[quote.clubId]?.tier ?? quote.tier;
  const offer = { ...quote, tier };
  const minStage = minimumStageForTeamTier(tier);
  const nextStage = stageIndex(minStage) > stageIndex(player.stage) ? minStage : player.stage;

  const rosterRng = makeRng(hashString(session.id) ^ (player.round * 7919));
  Object.assign(session, activateClubRuntime(session, offer.clubId, 'season-goal-on-join'));
  const runtime = previewClubRuntime(session, offer.clubId);
  const season = player.year ?? 1;
  const goal = runtime.seasonGoal?.season === season ? {
    ...runtime.seasonGoal,
    baseline: {
      ...runtime.seasonGoal.baseline,
      tierParticipations: { ...player.tierParticipations },
      tierChampionships: { ...player.tierChampionships },
    },
  } : generateSeasonGoal({ ...session, player }, offer.clubId, season);
  const managementPatience = runtime.managementPatience ?? 60;
  const rebuildPressure = runtime.rebuildPressure ?? 0;
  if (session.worldClubs?.runtimeByClubId[offer.clubId]) {
    session.worldClubs.runtimeByClubId[offer.clubId] = {
      ...session.worldClubs.runtimeByClubId[offer.clubId]!,
      seasonGoal: goal,
      managementPatience,
      rebuildPressure,
    };
  }
  const need = deriveRosterNeed(runtime);
  const roster = rosterFromClubRuntime(session, offer, rosterRng);
  const initialStatus = offer.teamStatus
    ? {
        teamStatus: offer.teamStatus,
        ...(offer.teamStatusUntilRound ? { teamStatusUntilRound: offer.teamStatusUntilRound } : {}),
      }
    : deriveInitialTeamStatus(player, offer, hadTeam);
  const overlaps = detectRoleOverlap(player, roster);
  const fillsNeed = playerFillsRosterNeed(player, roster, need);
  const mode = deriveJoinMode(initialStatus.teamStatus, fillsNeed, overlaps);
  const team: PlayerTeam = {
    clubId: offer.clubId,
    orgId: runtime.business?.orgId,
    name: offer.clubName,
    tag: offer.tag,
    region: offer.region,
    tier,
    monthlySalary: offer.monthlySalary,
    joinedRound: player.round,
    seasonGoal: goal,
    managementPatience,
    rebuildPressure,
    ...initialStatus,
    ...(offer.amateurInvite || offer.ladderInvite ? {
      scoutedTrial: { role: offer.amateurInvite?.role, matches: 0, ratingSum: 0 },
    } : {}),
    joinMode: mode,
    joinReason: joinReason(need, fillsNeed, overlaps, mode),
    roleOverlap: overlaps,
  };

  const deptSlot = roster[Math.floor(rosterRng() * roster.length)]!.id;
  const candidates = CLUBS.filter(c => !c.isRival && c.id !== team.clubId);
  const peers = candidates.filter(c => clubForSeason(c,session).tier === team.tier);
  const market = peers.length ? peers : candidates;
  const destination = market[Math.floor(rosterRng() * market.length)]!;
  const initialPendingDeparture = createInitialPendingDeparture({ ...player, team }, rosterRng, destination.name, deptSlot);
  initialPendingDeparture.destTeamName = clubForSeason(destination,session).name;

  const joined = refreshVisibleTeamIdentities({
    ...player,
    amateur: undefined,
    amateurNote: undefined,
    amateurScout: undefined,
    amateurScoutNote: undefined,
    amateurScoutAfter: undefined,
    ladder: player.ladder && { ...player.ladder, scouting: undefined, note: undefined, reviewAfter: undefined },
    team,
    unattachedSinceRound: undefined,
    stage: nextStage,
    promotionPending: nextStage !== player.stage ? null : player.promotionPending,
    everHadTeam: true,
    salaryTracker: {
      lastPayRound: player.round,
      joinedRound: player.round,
      payCycle: 4,
    },
    pendingOffer: null,
    pendingApplication: null,
    roster,
    teamTrust: clampTeamTrust((hadTeam ? (options.contractDispute ? 25 : 35) : 40) + (fillsNeed ? 4 : 0) - (overlaps.length > 0 ? 3 : 0)),
    pendingDeparture: initialPendingDeparture,
  }, true);
  // Resolve the booking before clearing the old club's ticket pool. The
  // pending match still records who supplied the spent qualification.
  const moved = ensurePlayerTournamentEntry({ ...session, player: joined }, true);
  session.worldClubs = moved.worldClubs;
  session.activeTournamentInstance = moved.activeTournamentInstance;
  session.tournamentHistory = moved.tournamentHistory;
  const signed = recordFanSigning(startContract(clearTeamQualifications(moved.player), session), session.worldClubs);
  return { ...signed, rivals: rivalsFor(session.worldClubs,signed) };
}

export function pickPromotionClub(tier: ClubTier, session: GameSession, round: number): Club | null {
  const candidates = CLUBS.map((club) => clubForSeason(club, session))
    .filter((club) => club.tier === tier && !club.isRival &&
      (tier === 'youth' ? !!academyParentId(club.id) : !academyParentId(club.id)));
  if (candidates.length === 0) return null;
  const idx = Math.abs(hashString(`${session.id}:${round}:${tier}`)) % candidates.length;
  return candidates[idx]!;
}

function offerFailureRisk(club: Club): string {
  const archetype = clubArchetype(club);
  if (archetype === 'capital-project') return '失败风险：管理层可能快速重建并引入同位置新援';
  if (archetype === 'legacy-giant') return '失败风险：粉丝压力和核心地位质疑会上升';
  if (archetype === 'fallen-legacy') return '失败风险：复兴计划受挫，重建压力升高';
  if (archetype === 'development-factory') return '失败风险：惩罚较轻，但核心成员可能被更大队伍关注';
  if (archetype === 'scrappy-underdog') return '失败风险：资源更紧，阵容可能被挖角';
  return '失败风险：区域目标失手会影响管理层耐心';
}

export function renewalQuote(session: GameSession): number {
  const team = session.player.team!;
  const base = session.player.salaryTracker?.originalMonthlySalary ?? team.monthlySalary;
  if (team.tier !== 'pro' && team.tier !== 'top') return base;
  const definition = getClub(team.clubId);
  if (!definition) return base;
  const club = clubForSeason(definition,session);
  return salaryQuote(restoreContractForm(session.player, session.history), club.salaryRange, capitalSalaryMultiplier(club));
}

export function generateTeamOffer(clubId: string, session?: GameSession, rng = Math.random): TeamOffer {
  const definition = getClub(clubId);
  if (!definition) throw new Error('未知俱乐部');
  const club = clubForSeason(definition, session);

  const [min, max] = club.salaryRange;
  const baseSalary = min + Math.floor(rng() * (max - min + 1));
  const salary = session && (club.tier === 'pro' || club.tier === 'top')
    ? salaryQuote(restoreContractForm(session.player, session.history), club.salaryRange, capitalSalaryMultiplier(club))
    : Math.round(baseSalary * capitalSalaryMultiplier(club));

  return {
    clubId: club.id,
    clubName: club.name,
    tag: club.tag,
    tier: club.tier,
    region: club.region,
    monthlySalary: salary,
    clubArchetype: clubArchetype(club),
    heritage: clubHeritage(club),
    seasonGoalPreview: offerGoalPreview(club.id, session),
    failureRisk: offerFailureRisk(club),
  };
}

// Only career totals and the timeline follow a player to another club.
export function freshManagement(p: Player): ManagementState {
  return {
    clubId: p.team?.clubId, missedGoals: 0, matches: [], bonusWindow: 0, bonusCount: 0, bonusPaid: 0,
    restedWeeks: p.management?.restedWeeks ?? 0, log: p.management?.log ?? [],
  };
}

export function contractBudget(p: Player, s?: GameSession) {
  const club = p.team && getClub(p.team.clubId);
  if (!club || !isProfessional(p)) return undefined;
  const current = clubForSeason(club, s);
  return { range: current.salaryRange, capital: capitalSalaryMultiplier(current) };
}

export function startContract(player: Player, s?: GameSession): Player {
  const p = restoreContractForm(player, s?.history);
  if (!p.team) return p;
  const state = p.management?.clubId === p.team.clubId ? p.management : freshManagement(p);
  const offers = contractOptions(p, p.round);
  const contract = offers[0]!;
  return {
    ...p,
    management: {
      ...state, contract, budget: contractBudget(p, s), offers: offers.length > 1 ? offers : undefined,
      offerRound: undefined, bonusWindow: 0, bonusCount: 0, bonusPaid: 0,
      lastBusiness: p.economy?.lastBusiness,
      log: [`${p.team.name} · ${contract.label}，底薪 ${formatMoney(contract.monthlySalary)}，合同期 48 周。`,
        ...state.log].slice(0, 12),
    },
  };
}

// The player competes alongside four visible teammates. The reserve fifth
// member already belongs to this club, so departing never mints another NPC.
export function detachClub(session: GameSession, p: Player): void {
  const clubId = p.team?.clubId;
  const pool = session.worldClubs;
  if (!clubId || !pool) return;
  const team = pool.runtimeByClubId[clubId];
  if (!team) return;
  const runtime = syncClubTraining(team, p);
  session.worldClubs = { ...pool, runtimeByClubId: { ...pool.runtimeByClubId, [clubId]: {
    ...runtime, coreStatus: undefined,
    fullRoster: runtime.fullRoster.map((wp) => wp.status === 'bench' ? { ...wp, status: 'starter' as const } : wp),
    rebuildCorePlayerId: runtime.rebuildCorePlayerId === 'player' ? undefined : runtime.rebuildCorePlayerId,
    pendingStoryFlags: runtime.pendingStoryFlags.filter((flag) => flag !== 'incoming-signing-pending'),
  } } };
  session.transferRumors = session.transferRumors?.map((rumor) =>
    !rumor.resolved && (rumor.playerId === 'player' || (rumor.toClubId === clubId && rumor.reason.includes('新援')))
      ? { ...rumor, resolved: true } : rumor);
}

export function releaseFromClub(s: GameSession, reason: string): Player {
  const p = s.player;
  if (!p.team) throw Error('当前没有战队');
  if (p.pendingMatch || (s.activeTournamentInstance && s.activeTournamentInstance.status !== 'completed') ||
      (s.activeEventSequence?.status === 'active' && s.activeEventSequence.type === 'tournament-series')) {
    throw Error('已报名的比赛结束后才能办理解约');
  }
  const departing = finalizePlayerCareerSnapshot(p);
  const salary = settleSalaryOnDeparture(departing);
  detachClub(s, departing);
  const next = clearTeamQualifications(resetTeamStint(departing));
  const management = freshManagement(next);
  management.log = [
    `${p.team.name} · ${reason}${salary ? `，结清工资 ${formatMoney(salary)}` : ''}。`,
    ...management.log,
  ].slice(0, 12);
  return {
    ...next, management, rivals: rivalsFor(s.worldClubs, next), team: null, roster: null, pendingDeparture: undefined,
    teamTrust: 0, unattachedSinceRound: p.round, weeklyTeamActions: {},
  };
}
