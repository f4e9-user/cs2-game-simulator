import { getClub } from '../data/clubs.js';
import { clubArchetype, clubCapital, clubHeritage } from '../data/clubIdentity.js';
import type {
  Club,
  ClubRuntimeState,
  GameSession,
  TeammateRole,
  TransferRecord,
  TransferRumor,
  TransferType,
  WeeklyNewsItem,
  WorldClubPool,
  WorldPlayer,
} from '../types.js';
import { academyClubId, academyParentId } from '../../../shared/clubNames.js';
import { academyBid, academyGraduate, academyPackage, playerAcademyForm } from './academyTransfers.js';
import { cleanPoachState, poachCandidate } from './poach.js';
import { completeSigning, roleStrength, signingTerms } from './playerMarket.js';
import { seasonStart } from '../../../shared/calendar.js';
import { WEEKS_PER_YEAR } from './constants.js';
import { fillAcademy, normalizeWorldPlayer, promoteProspect, scoutScore } from './npcDevelopment.js';
import { clampNumber } from './utils.js';
import { clubForSeason, deriveRosterNeed, ensureWorldClubPool, withVrsScore } from './worldClubs.js';
import { buildWorldTransferNewsItem } from './worldNews.js';

// Keep recent windows even when a retirement cohort generates many more
// academy moves than the three annual discretionary signings.
export const TRANSFER_HISTORY_LIMIT = 72;
const TRANSFER_RUMOR_LIMIT = 24;
const ROLES: TeammateRole[] = ['IGL', 'AWPer', 'Entry', 'Support', 'Lurker'];

const TIER_RANK = { youth: 0, 'semi-pro': 1, pro: 2, top: 3 };

function establishedStar(player: WorldPlayer): boolean {
  return player.reputation >= 75 && roleStrength(player) >= 12;
}

function vacancies(runtime: ClubRuntimeState): TeammateRole[] {
  return ROLES.filter((role) => !runtime.fullRoster.some(p => p.status === 'starter' && p.role === role));
}

function transferTypeForBuyer(club: Club, runtime: ClubRuntimeState, neededRoles: TeammateRole[]): TransferType {
  const archetype = clubArchetype(club);
  if (archetype === 'development-factory') return 'prospect-promotion';
  if (archetype === 'fallen-legacy') return 'veteran-pickup';
  if (runtime.rebuildPressure && runtime.rebuildPressure >= 75) {
    return clubCapital(club) >= 75 ? 'star-signing' : 'rebuild-swap';
  }
  if (neededRoles.length > 0) return 'role-fix';
  if (clubCapital(club) >= 75 || clubHeritage(club) >= 75) return 'star-signing';
  return 'role-fix';
}

export function scoreTransferDemand(club: Club, runtime: ClubRuntimeState): {
  score: number;
  type: TransferType;
  neededRoles: TeammateRole[];
} {
  const missing = vacancies(runtime);
  const neededRoles = [...new Set([...missing, ...deriveRosterNeed(runtime).neededRoles])];
  const averageAge = runtime.fullRoster.length > 0
    ? runtime.fullRoster.reduce((sum, player) => sum + player.age, 0) / runtime.fullRoster.length
    : 24;
  const hasStar = runtime.fullRoster.some(p => p.status === 'starter' && establishedStar(p));
  const pressure = runtime.rebuildPressure ?? 0;
  const capital = clubCapital(club);
  const heritage = clubHeritage(club);
  const developmentBonus = clubArchetype(club) === 'development-factory' ? 8 : 0;
  const score =
    Math.min(2, neededRoles.length) * 16 +
    (missing.length ? 12 : 0) +
    Math.max(0, -runtime.currentForm) * 0.3 +
    (hasStar ? 0 : 18) +
    Math.max(0, averageAge - 28) * 3 +
    pressure * 0.45 +
    capital * 0.2 +
    heritage * 0.08 +
    developmentBonus -
    Math.max(0, runtime.currentForm) * 0.08;

  return {
    score,
    type: transferTypeForBuyer(club, runtime, neededRoles),
    neededRoles,
  };
}

export function scoreDepartureIntent(player: WorldPlayer, runtime: ClubRuntimeState): number {
  const sellerClub = getClub(runtime.business?.orgId ?? runtime.clubId);
  const goalFailed = runtime.seasonGoal?.status === 'failed' ? 24 : 0;
  const strongInWeakTeam = establishedStar(player) && runtime.currentForm < 0 ? 12 : 0;
  const veteranWindow = player.age >= 30 ? 5 : 0;
  const prospectStage = player.age <= 23 && player.reputation >= 50 ? 6 : 0;
  const squeezed = player.status !== 'starter' ? 14 : 0;
  const rebuildAwayFromPlayer =
    runtime.rebuildCorePlayerId && runtime.rebuildCorePlayerId !== player.id ? 12 : 0;
  const scrappyPoachRisk = sellerClub && clubArchetype(sellerClub) === 'scrappy-underdog' && player.reputation >= 70 ? 8 : 0;
  const contract = player.market;
  const ambition = !contract ? 0 : contract.ambition === '忠诚' ? -6 :
    contract.ambition === '争冠' && runtime.currentForm < 0 ? 8 :
    contract.ambition === '薪资' && contract.askingSalary > contract.salary ? 10 :
    contract.ambition === '首发' && squeezed ? 6 : 0;
  return ambition + goalFailed + strongInWeakTeam + veteranWindow + prospectStage + squeezed + rebuildAwayFromPlayer + scrappyPoachRisk + (runtime.rebuildPressure ?? 0) * 0.22;
}

function pickBestSeller(
  buyer: ClubRuntimeState,
  buyerClub: Club,
  session: GameSession,
  season: number,
  sellers: ClubRuntimeState[],
  preferredRoles: TeammateRole[],
  standouts: ReadonlySet<string>,
): { seller: ClubRuntimeState; player: WorldPlayer } | null {
  const missing = vacancies(buyer);
  const identity = clubArchetype(buyerClub);
  let best: { seller: ClubRuntimeState; player: WorldPlayer; score: number } | null = null;
  for (const seller of sellers) {
    if (seller.clubId === buyer.clubId || academyParentId(seller.clubId) === buyer.clubId ||
        academyParentId(buyer.clubId) === seller.clubId) continue;
    const step = TIER_RANK[buyer.tier] - TIER_RANK[seller.tier];
    // A healthy higher-division starter has no reason to sign for a lower division.
    if (step < 0 || step > 2) continue;
    // A higher-ranked club in the same division can also be a step up.
    const betterRanking = buyer.vrsScore - seller.vrsScore >= 20;
    const results = seller.recentResults.filter(result => result.round > seasonStart(season - 1, seller) &&
      result.round <= seasonStart(season, seller) && (result.result === 'win' || result.result === 'deep-run'));
    for (const player of seller.fullRoster) {
      if (player.status !== 'starter' || player.id === seller.rebuildCorePlayerId ||
          player.market?.injury || (player.market?.joinedSeason ?? -1) >= season - 1) continue;
      if (seller.clubId === session.player.team?.clubId &&
        !session.player.roster?.some(tm => tm.id === player.id)) continue;
      if (missing.length && !missing.includes(player.role)) continue;
      const incumbent = buyer.fullRoster.find(p => p.role === player.role && p.status === 'starter');
      if (incumbent && incumbent.id === buyer.rebuildCorePlayerId) continue;
      const strength = roleStrength(player);
      const threshold = incumbent ? roleStrength(incumbent) + 1.5 : 5 + TIER_RANK[buyer.tier] * 2;
      if (strength < threshold || !signingTerms(player, buyer, season)) continue;
      const intent = scoreDepartureIntent(player, seller);
      if (!step && !betterRanking && !missing.length && intent < 8) continue;
      const seenInPlayoffs = results.some(result => result.round > player.joinedRound);
      const standout = standouts.has(player.id);
      if (step > 1 && (!(seenInPlayoffs || standout) || strength < 12)) continue;
      const normalized = normalizeWorldPlayer(player);
      const { experience, mentality } = normalized.stats;
      const regionalFit = identity === 'regional-pride' && player.region === buyerClub.region ? 8 : 0;
      const veteranFit = identity === 'legacy-giant' || identity === 'fallen-legacy'
        ? Math.max(0, experience - 12) * 1.4 + Math.max(0, mentality - 12) * 1.1
        : 0;
      // A less famous starter can earn a move through observed form and a
      // strong season. Interest alone cannot turn a weak player into a star.
      const rising = player.age <= 23 && seenInPlayoffs && (player.growthSpent ?? 0) >= 4;
      const score = strength + scoutScore(normalized, season, seller) * 2 + player.reputation * 0.14 +
        Math.min(15, intent * 0.5) + (preferredRoles.includes(player.role) ? 7 : 0) +
        (step ? 4 : 0) + (seenInPlayoffs ? 5 : 0) + (rising ? 5 : 0) +
        (standout ? 8 : 0) + regionalFit + veteranFit;
      if (!best || score > best.score) best = { seller, player, score };
    }
  }
  if (!best || best.score < 50) return null;
  return { seller: best.seller, player: best.player };
}

export function normalizeTransferRoster(runtime: ClubRuntimeState, season: number, worldId = runtime.clubId): ClubRuntimeState {
  // Callers prepend the incoming starter. Keep the first player in each role,
  // even when a six-person list has the only IGL or Support at the very end.
  const fullRoster: WorldPlayer[] = [];
  const surplus: WorldPlayer[] = [];
  for (const player of runtime.fullRoster) {
    if (fullRoster.some(p => p.id === player.id) || surplus.some(p => p.id === player.id)) continue;
    const target = fullRoster.some(p => p.role === player.role) ? surplus : fullRoster;
    target.push({ ...normalizeWorldPlayer(player), clubId: runtime.clubId, status: 'starter' });
  }
  // Older windows could leave two players at one position and no one at
  // another. Let the extra player cover the best fit without changing skills.
  for (const player of surplus) {
    if (fullRoster.length === 5) break;
    const choices = ROLES.filter(role => !fullRoster.some(p => p.role === role));
    const role = choices.sort((a, b) => roleStrength({ ...player, role: b }) - roleStrength({ ...player, role: a }))[0]!;
    fullRoster.push({ ...player, role });
  }
  let academy = runtime.academy?.filter(p => !fullRoster.some(member => member.id === p.id));
  while (fullRoster.length < 5) {
    const missingRole = ROLES.find((role) => !fullRoster.some((player) => player.role === role))!;
    const promoted = promoteProspect({ ...runtime, fullRoster, academy }, worldId, season, missingRole);
    fullRoster.push(promoted.prospect);
    academy = promoted.academy;
  }
  const playerIds = fullRoster.map((player) => player.id);
  return withVrsScore(fillAcademy({
    ...runtime, fullRoster, academy, playerIds,
    rebuildCorePlayerId: playerIds.includes(runtime.rebuildCorePlayerId ?? '') ? runtime.rebuildCorePlayerId : undefined,
  }, worldId, season));
}

function lineupRecords(
  signing: TransferRecord, previous: ClubRuntimeState, next: ClubRuntimeState, incoming: WorldPlayer,
): TransferRecord[] {
  const benched = previous.fullRoster.find(p => !next.fullRoster.some(member => member.id === p.id));
  if (!benched) return [signing];
  const move = signing.type === 'prospect-promotion' ? '升入一队' : '加盟';
  return [signing, {
    id: `${signing.season}-${benched.id}-benched-by-${next.clubId}`,
    ...(signing.groupId && { groupId: signing.groupId }),
    season: signing.season,
    playerId: benched.id,
    fromClubId: next.clubId,
    toClubId: next.clubId,
    type: 'benching',
    summary: `${benched.name} 因 ${incoming.name} ${move}让出首发位置`,
  }];
}

function addPendingStoryFlag(runtime: ClubRuntimeState, flag: string): ClubRuntimeState {
  return {
    ...runtime,
    pendingStoryFlags: runtime.pendingStoryFlags.includes(flag)
      ? runtime.pendingStoryFlags
      : [...runtime.pendingStoryFlags, flag],
  };
}

function maybeSurfacePlayerAttention(
  session: GameSession,
  season: number,
  buyerCandidates: Array<{ clubId: string; club: Club; runtime: ClubRuntimeState; demand: { score: number; type: TransferType; neededRoles: TeammateRole[] } }>,
  previous?: WorldClubPool,
): { player: GameSession['player']; rumors: TransferRumor[] } {
  const player = session.player;
  if (!player.team || player.pendingOffer || player.forceNextEvent || player.tags.includes('poach-cd')) {
    return { player, rumors: [] };
  }
  const interested = buyerCandidates.filter(entry => entry.demand.score >= 55);
  const home = session.worldClubs?.runtimeByClubId[player.team.clubId];
  const form = previous && home && player.age <= 23 ? playerAcademyForm(previous, home) : undefined;
  const linkedId = form && academyParentId(player.team.clubId);
  const firstTeam = linkedId && buyerCandidates.find(entry => entry.clubId === linkedId);
  const introduction = firstTeam ? poachCandidate(player, session, firstTeam.club, true) : null;
  if (!introduction && (player.fame ?? 0) < 35) return { player, rumors: [] };
  const candidate = introduction ?? interested
    .filter(entry => entry.clubId !== academyParentId(player.team!.clubId))
    .map(entry => poachCandidate(player, session, entry.club, true)).find(Boolean);
  if (!candidate) return { player, rumors: [] };

  return {
    player: {
      ...player,
      forceNextEvent: 'chain-rival-poach',
    },
    rumors: [{
      id: `rumor-player-attention-${season}-${candidate.id}`,
      season,
      playerId: 'player',
      fromClubId: player.team.clubId,
      toClubId: candidate.id,
      type: 'poach',
      credibility: 'medium',
      reason: introduction && form
        ? `${player.team.name} 的教练向一队推荐了你。你上季在 ${form.matches} 场系列赛中打出 ${form.rating.toFixed(2)} 的平均 Rating，${candidate.name} 想和你聊聊升入一队的安排。`
        : `${candidate.name} 正在关注你的表现，可能很快发出挖角邀约。`,
      resolved: false,
    }],
  };
}

export function runTransferWindow(session: GameSession, season: number, previous?: WorldClubPool): GameSession {
  const ensured = cleanPoachState(ensureWorldClubPool(session));
  const pool = ensured.worldClubs;
  if (!pool) return ensured;

  const windowKey = `transfer:${season}`;
  if (pool.processedTickKeysByClubId?.__transfer?.includes(windowKey)) return ensured;
  // The three lists describe what the player can see. The market itself uses
  // every registered roster, ordered independently of the player's opponents.
  const ids = [...new Set([
    ...pool.activeClubIds, ...pool.relevantClubIds, ...pool.staticClubIds,
    ...(ensured.player.team ? [ensured.player.team.clubId] : []),
  ])].sort();
  const standouts = new Set<string>();
  for (const snapshot of pool.tournamentSnapshots ?? []) {
    const star = snapshot.standout;
    if (snapshot.resultYear === season - 1 && star?.clubId === snapshot.championClubId &&
      pool.runtimeByClubId[star.clubId]?.fullRoster.some(p => p.id === star.id)) standouts.add(star.id);
  }
  const runtimeByClubId = { ...pool.runtimeByClubId };
  const committed = new Set<string>();
  for (const record of ensured.transferHistory ?? []) {
    if (record.season < season - 1 || record.type === 'benching') continue;
    committed.add(record.fromClubId);
    committed.add(record.toClubId);
  }
  const clubs = ids.flatMap(clubId => {
    const definition = getClub(clubId);
    const runtime = runtimeByClubId[clubId];
    // The personalised rivalry slots have no place in the official draw.
    // A signing must not remove a real starter from the competition pool.
    if (!definition || definition.isRival || !runtime) return [];
    // Retirement and the final academy assessment already fill their own
    // openings. Give that lineup a season together before looking for a buyer.
    if (season > 1 && runtime.fullRoster.some(p => p.joinedRound >= seasonStart(season, runtime))) {
      committed.add(clubId);
    }
    const club = clubForSeason(definition, ensured);
    return [{ clubId, club, runtime }];
  });
  // Count transactions, not individual reports. A package uses one slot and
  // reserves both clubs before any other buyer can approach those players.
  const maxTransfers = Math.min(3, Math.ceil(clubs.length * 0.3));
  let transfers = 0;
  const records: TransferRecord[] = [];
  const rumors: TransferRumor[] = [];
  const news: WeeklyNewsItem[] = [];
  const prior = previous?.season === season - 1 ? previous : undefined;
  const available = (id: string) => !committed.has(id) && id !== ensured.player.team?.clubId &&
    id !== ensured.player.pendingDeparture?.destClubId && id !== ensured.player.pendingOffer?.clubId &&
    id !== ensured.player.pendingApplication?.clubId;
  const deal = prior && academyPackage(prior, clubs.filter(c => available(c.clubId)).map(c => c.runtime));
  if (deal) {
    const { seller, buyer, members, titles } = deal;
    const from = clubs.find(c => c.clubId === seller.clubId)!.club;
    const to = clubs.find(c => c.clubId === buyer.clubId)!.club;
    const groupId = `academy-package:${season}:${from.id}:${to.id}`;
    const summary = `${to.name} 整队签下${from.name}的五名首发。${members.map(p => p.name).join('、')} 上季共同拿到 ${titles} 冠，${from.name} 将组建新一届青训阵容。`;
    const signing: TransferRecord = {
      id: groupId, season, groupId, playerId: members[0]!.id,
      type: 'rebuild-swap', fromClubId: from.id, toClubId: to.id, summary,
    };
    records.push(signing, ...members.slice(1).map(p => ({
      ...signing, id: `${groupId}:${p.id}`, playerId: p.id, summary: `${p.name} 随青训阵容加盟${to.name}。`,
    })));
    for (const old of buyer.fullRoster) {
      records.push({
        id: `${groupId}:out:${old.id}`, groupId, season, playerId: old.id,
        type: 'benching', fromClubId: to.id, toClubId: to.id,
        summary: `${to.name} 重组阵容，${old.name} 让出 ${old.role} 首发位置。`,
      });
    }
    // The market reconciles all displaced starters against the prior season.
    // The seller promotes its two signed reserves first and trials fill any
    // uncovered roles. A bought lineup retains the chemistry it earned.
    runtimeByClubId[from.id] = normalizeTransferRoster({
      ...seller, fullRoster: [], rosterStability: 35, internalChemistry: 40, currentForm: 0,
    }, season, ensured.id);
    runtimeByClubId[to.id] = normalizeTransferRoster({
      ...buyer, fullRoster: members, rebuildPressure: 0, rosterStability: seller.rosterStability,
      internalChemistry: seller.internalChemistry, currentForm: seller.currentForm,
    }, season, ensured.id);
    news.push(buildWorldTransferNewsItem(signing, members[0], to, from));
    committed.add(from.id);
    committed.add(to.id);
    transfers++;
  }
  const buyerCandidates = clubs
    .filter(({ clubId }) => !committed.has(clubId))
    .map(entry => {
      const demand = scoreTransferDemand(entry.club, entry.runtime);
      const academyId = academyClubId(entry.clubId);
      const partner = academyId && available(academyId) ? clubs.find(c => c.clubId === academyId)?.runtime : undefined;
      const bid = prior && available(entry.clubId)
        ? academyBid(prior, entry.runtime, partner)
        : undefined;
      return { ...entry, demand, bid };
    })
    .filter(entry => entry.bid || entry.demand.score >= 45)
    .sort((a, b) => Number(!!b.bid) - Number(!!a.bid) || b.demand.score - a.demand.score);
  const playerAttention = maybeSurfacePlayerAttention(ensured, season, buyerCandidates, prior);
  let nextPlayer = playerAttention.player;
  rumors.push(...playerAttention.rumors);
  for (const bid of playerAttention.rumors) committed.add(bid.toClubId);

  for (const buyer of buyerCandidates) {
    if (transfers >= maxTransfers) break;
    if (committed.has(buyer.clubId)) continue;
    const { runtime: currentBuyerRuntime, demand: currentDemand, bid } = buyer;
    if (bid?.seller && !available(bid.seller.clubId)) continue;
    const oldest = [...currentBuyerRuntime.fullRoster].sort((a, b) => b.age - a.age)[0];
    const internalCallUp = bid ? !bid.seller : currentDemand.type === 'prospect-promotion';
    if (internalCallUp && ensured.player.team?.clubId !== buyer.clubId) {
      const academy = [...(currentBuyerRuntime.academy ?? [])];
      const targeted = academy.find((p) => currentDemand.neededRoles.includes(p.role));
      // A trial gives a current academy member priority at the next window.
      // Vacancies, veteran replacements and specific needs still take precedence.
      const trial = ensured.player.director?.decisions.find(d => d.kind === 'academy' && d.clubId === buyer.clubId &&
        d.round <= ensured.player.round && ensured.player.round - d.round < WEEKS_PER_YEAR);
      const preferred = trial && academy.find(p => p.id === trial.personId && p.age <= 20 && p.status === 'prospect');
      const best = targeted ?? preferred ?? academy.sort((a, b) => scoutScore(b, season, currentBuyerRuntime) - scoutScore(a, season, currentBuyerRuntime))[0];
      const vacancy = ROLES.find((role) => !currentBuyerRuntime.fullRoster.some((player) => player.role === role));
      const role = bid?.player.role ?? vacancy ?? (oldest && oldest.age >= 34 ? oldest.role : best?.role) ?? currentDemand.neededRoles[0] ?? 'Entry';
      const outgoing = currentBuyerRuntime.fullRoster.find(p => p.role === role);
      if (outgoing && outgoing.id === currentBuyerRuntime.rebuildCorePlayerId) continue;
      const promoted = promoteProspect(currentBuyerRuntime, ensured.id, season, role);
      const prospect = promoted.prospect;
      if (bid && prospect.id !== bid.player.id) continue;
      if (!bid && outgoing && (currentBuyerRuntime.rebuildPressure ?? 0) < 75 &&
        scoutScore(prospect, season, currentBuyerRuntime) < roleStrength(outgoing) + 1) continue;
      const record: TransferRecord = {
        id: `${season}-${prospect.id}-promotion`,
        season,
        playerId: prospect.id,
        fromClubId: buyer.clubId,
        toClubId: buyer.clubId,
        type: 'prospect-promotion',
        ...(bid && { groupId: `${season}-${prospect.id}-promotion` }),
        summary: bid
          ? `${buyer.club.name} 的 ${bid.outgoing.name} 上季 Rating 仅为 ${bid.rating.toFixed(2)}，让出首发席位。教练组提拔了 ${prospect.age} 岁的青训选手 ${prospect.name} 接任 ${prospect.role}。`
          : `青训提拔 ${prospect.age} 岁的 ${prospect.name} 担任 ${prospect.role}`,
      };
      const nextBuyer = normalizeTransferRoster({
        ...currentBuyerRuntime,
        rebuildPressure: Math.floor((currentBuyerRuntime.rebuildPressure ?? 0) / 2),
        fullRoster: [prospect, ...currentBuyerRuntime.fullRoster.filter((p) => p.id !== outgoing?.id)],
        academy: promoted.academy,
        rosterStability: clampNumber((currentBuyerRuntime.rosterStability ?? 50) + 2, 0, 100),
        currentForm: clampNumber((currentBuyerRuntime.currentForm ?? 0) + 2, -100, 100),
      }, season, ensured.id);
      runtimeByClubId[buyer.clubId] = nextBuyer;
      records.push(...lineupRecords(record, currentBuyerRuntime, nextBuyer, prospect));
      rumors.push({
        id: `rumor-${record.id}`,
        season,
        playerId: prospect.id,
        fromClubId: buyer.clubId,
        toClubId: buyer.clubId,
        type: record.type,
        credibility: 'medium',
        reason: `${buyer.club.name} 准备从青训体系提拔 ${prospect.name}`,
        resolved: true,
      });
      const announcement = buildWorldTransferNewsItem(record, prospect, buyer.club, buyer.club);
      const lead = bid ? record.summary : `${currentBuyerRuntime.displayName ?? buyer.club.name} 从${record.summary}。`;
      news.push({ ...announcement, narrative: `${lead}此前的球探报告写道：“${prospect.scoutingNote}”` });
      committed.add(buyer.clubId);
      transfers++;
      continue;
    }
    const sellers = clubs.filter(entry => !committed.has(entry.clubId)).map(entry => entry.runtime);
    const picked = bid?.seller ? { seller: bid.seller, player: bid.player }
      : pickBestSeller(currentBuyerRuntime, buyer.club, ensured, season, sellers, currentDemand.neededRoles, standouts);
    if (!picked) continue;
    // A call-up changes the player's contract but incurs no external transfer fee.
    const terms = signingTerms(picked.player, currentBuyerRuntime, season, !!bid?.seller);
    if (!terms) continue;
    const fromClub = clubs.find(entry => entry.clubId === picked.seller.clubId)!.club;
    committed.add(buyer.clubId);
    committed.add(picked.seller.clubId);
    const toClub = buyer.club;
    // The draft is immutable. Until a player-side rumour is resolved there is no payment.
    const incoming = bid?.seller ? academyGraduate(picked.player, season, picked.seller) : picked.player;
    const transaction = completeSigning(normalizeWorldPlayer(incoming), currentBuyerRuntime,
      fromClub.name, terms, season, ensured.player.round, picked.seller);
    const transferredPlayer = transaction.member;
    let type = currentDemand.type;
    if ((type === 'star-signing' && !establishedStar(transferredPlayer)) ||
      (type === 'veteran-pickup' && transferredPlayer.age < 28) || type === 'prospect-promotion') {
      type = 'role-fix';
    } else if (type === 'role-fix' && standouts.has(transferredPlayer.id) && establishedStar(transferredPlayer)) {
      type = 'star-signing';
    }
    const record: TransferRecord = {
      id: `${season}-${picked.player.id}-to-${buyer.clubId}`,
      season,
      playerId: picked.player.id,
      fromClubId: picked.seller.clubId,
      toClubId: buyer.clubId,
      type,
      summary: type === 'star-signing'
        ? `引进明星 ${transferredPlayer.role}`
        : `补强 ${transferredPlayer.role} 位置`,
    };
    if (bid?.seller) {
      record.groupId = record.id;
      record.type = 'role-fix';
      record.summary = `${fromClub.name} 的 ${transferredPlayer.name}（上季 Rating ${bid.partnerRating.toFixed(2)}）升入一队，接替 ${bid.outgoing.name}（${bid.rating.toFixed(2)}）担任 ${transferredPlayer.role}。`;
    }
    const rumor: TransferRumor = {
      id: `rumor-${record.id}`,
      season,
      playerId: picked.player.id,
      fromClubId: picked.seller.clubId,
      toClubId: buyer.clubId,
      type: record.type,
      credibility: 'high',
      reason: `${toClub.name} 正在考察 ${picked.player.name} 的 ${transferredPlayer.role} 表现`,
      resolved: true,
    };

    const sellerRuntime = runtimeByClubId[picked.seller.clubId]!;
    if (ensured.player.team?.clubId === picked.seller.clubId) {
      runtimeByClubId[picked.seller.clubId] = addPendingStoryFlag(sellerRuntime, 'teammate-poach-pending');
      if (!nextPlayer.pendingDeparture && nextPlayer.roster?.some((tm) => tm.id === picked.player.id)) {
        nextPlayer = {
          ...nextPlayer,
          pendingDeparture: {
            slotId: picked.player.id,
            departureRound: (nextPlayer.round ?? 0) + 7,
            rumorShown: false,
            revealed: false,
            destTeamName: toClub.name,
            destClubId: toClub.id,
            earlyRecruit: false,
            baseWindowStartRound: nextPlayer.round ?? 0,
            pressure: 72,
            pressureThreshold: 100,
            lastPressureRound: nextPlayer.round ?? 0,
            reasonTags: ['强队关注', '转会窗口传闻'],
          },
        };
      }
      rumors.push({
        ...rumor,
        id: `rumor-player-team-${record.id}`,
        resolved: false,
        reason: `${toClub.name} 正在关注你的队友 ${picked.player.name}，管理层还没有做最终决定`,
      });
      continue;
    }

    if (ensured.player.team?.clubId === buyer.clubId) {
      runtimeByClubId[buyer.clubId] = addPendingStoryFlag(currentBuyerRuntime, 'incoming-signing-pending');
      rumors.push({
        ...rumor,
        id: `rumor-player-team-incoming-${record.id}`,
        resolved: false,
        reason: `${toClub.name} 正在评估新援 ${picked.player.name}，这可能带来位置竞争`,
      });
      continue;
    }

    const nextSeller = normalizeTransferRoster({
      ...transaction.seller!,
      fullRoster: sellerRuntime.fullRoster.filter((player) => player.id !== picked.player.id),
      rosterStability: clampNumber((sellerRuntime.rosterStability ?? 50) - 4, 0, 100),
      currentForm: clampNumber((sellerRuntime.currentForm ?? 0) - 2, -100, 100),
    }, season, ensured.id);
    const nextBuyer = normalizeTransferRoster({
      ...transaction.buyer,
      rebuildPressure: Math.floor((currentBuyerRuntime.rebuildPressure ?? 0) / 2),
      fullRoster: [transferredPlayer, ...currentBuyerRuntime.fullRoster],
      rosterStability: clampNumber((currentBuyerRuntime.rosterStability ?? 50) - 3, 0, 100),
      currentForm: clampNumber((currentBuyerRuntime.currentForm ?? 0) + 5, -100, 100),
    }, season, ensured.id);

    runtimeByClubId[picked.seller.clubId] = nextSeller;
    runtimeByClubId[buyer.clubId] = nextBuyer;
    transfers++;
    records.push(...lineupRecords(record, currentBuyerRuntime, nextBuyer, transferredPlayer));
    rumors.push(rumor);
    news.push(buildWorldTransferNewsItem(record, transferredPlayer, toClub, fromClub));
  }

  // A previous save can already have a short or duplicate lineup. Do not wait
  // for a headline transfer, or change the player's managed squad in the background.
  for (const { clubId } of clubs) {
    if (clubId === ensured.player.team?.clubId) continue;
    const runtime = runtimeByClubId[clubId]!;
    if (runtime.fullRoster.length === 5 && !vacancies(runtime).length &&
      new Set(runtime.fullRoster.map(p => p.id)).size === 5) continue;
    runtimeByClubId[clubId] = normalizeTransferRoster(runtime, season, ensured.id);
  }

  return {
    ...ensured,
    player: nextPlayer,
    transferHistory: [...records, ...(ensured.transferHistory ?? [])].slice(0, TRANSFER_HISTORY_LIMIT),
    transferRumors: [...rumors, ...(ensured.transferRumors ?? [])].slice(0, TRANSFER_RUMOR_LIMIT),
    weeklyNews: [...(ensured.weeklyNews ?? []), ...news],
    worldClubs: {
      ...pool,
      processedTickKeysByClubId: { ...pool.processedTickKeysByClubId, __transfer: [windowKey] },
      runtimeByClubId,
    },
  };
}
