import type { ClubRuntimeState, GameSession, WorldClubPool, WorldPlayer } from '../types.js';
import type {
  Ambition,
  ExitReason,
  FreeAgent,
  MarketOverview,
  MarketStory,
  MarketStoryKind,
  PlayerContract,
  PlayerMarket,
  PublicContract,
} from '../../../shared/playerMarket.js';
import { getClub } from '../data/clubs.js';
import { businessWage } from './clubBusiness.js';
import { roundPoint, seasonStart } from '../../../shared/calendar.js';
import {
  developWorldPlayer,
  fillAcademy,
  promoteProspect,
  retiresThisSeason,
  rosterSkills,
  scoutScore,
  updateTeamRoster,
  worldPlayerToTeammate,
} from './npcDevelopment.js';
import { makeRng } from './resolver.js';
import { hashString, nowIso } from './utils.js';
import { withVrsScore } from './worldClubs.js';

const ambitionPool: Ambition[] = ['争冠', '薪资', '首发', '忠诚'];
const nameOf = (c: ClubRuntimeState) => c.displayName ?? getClub(c.clubId)?.name ?? c.clubId;
const orgOf = (c: ClubRuntimeState) => c.business?.orgId ?? c.clubId;
const wage = (n: number) => Math.max(1, Math.round(n));
// Consecutive IDs such as starter-1 and starter-2 have nearby raw FNV hashes.
const chance = (key: string) => makeRng(hashString(key))();
export const STORY_LIMIT = 208;
const AMBITIONS: Record<Ambition, number> = { 争冠: 1, 薪资: 1.14, 首发: 0.93, 忠诚: 0.97 };

function ambitionFor(p: WorldPlayer): Ambition {
  return p.market?.ambition ?? ambitionPool[(hashString('ambition:' + p.id) >>> 0) % ambitionPool.length]!;
}

export function roleStrength(player: WorldPlayer): number {
  const { agility, intelligence, mentality } = rosterSkills(player);
  const primary =
    player.role === 'IGL' || player.role === 'Lurker'
      ? intelligence
      : player.role === 'Support'
        ? mentality
        : agility;
  return primary * 0.5 + (agility + intelligence + mentality) / 6;
}

// Salary offers use demonstrated skill, career reputation and the local wage scale.
// Nobody sees the player's talent profile, including the bidding clubs.
function price(p: WorldPlayer, c: ClubRuntimeState) {
  const value = 0.48 + roleStrength(p) / 24 + p.reputation / 200;
  return wage(businessWage[c.tier] * value);
}

export function publicContract(p: WorldPlayer, c: ClubRuntimeState): PublicContract {
  const ambition = ambitionFor(p);
  const season = Math.max(roundPoint(p.joinedRound + 1, c).year, c.business?.foundedSeason ?? 1);
  const salary = p.market?.salary ?? price(p, c);
  const askingSalary = p.market?.askingSalary ?? wage(salary * AMBITIONS[ambition]);
  return {
    ambition,
    salary,
    askingSalary,
    untilSeason: p.market?.untilSeason ?? season + ((hashString('term:' + p.id) >>> 0) % 3),
    injury: p.market?.injury,
  };
}

export function publicPlayerMarket(pool: WorldClubPool): MarketOverview {
  const market = pool.market;
  return {
    stories: market?.stories ?? [],
    freeAgents: (market?.freeAgents ?? [])
      .map(({ player: p, formerClub, reason, sinceSeason }) => ({
        id: p.id,
        name: p.name,
        role: p.role,
        age: p.age,
        region: p.region,
        formerClubId: p.clubId,
        formerClub,
        reason,
        sinceSeason,
        ambition: ambitionFor(p),
        askingSalary: p.market!.askingSalary,
        injury: p.market?.injury,
      }))
      .sort((a, b) => b.askingSalary - a.askingSalary || a.name.localeCompare(b.name)),
  };
}

function wageLimit(p: WorldPlayer, c: ClubRuntimeState) {
  const status = c.business?.status;
  const ceiling =
    status === 'distressed' ? 0.8 : status === 'cutting' ? 1.1 : status === 'expanding' ? 1.85 : 1.52;
  return wage(businessWage[c.tier] * (ceiling + (c.rebuildCorePlayerId === p.id ? 0.16 : 0)));
}

export interface SigningTerms {
  salary: number;
  fee: number;
  signingBonus: number;
}

// A rumour or rejected offer never debits cash. A free agent has no selling club.
export function signingTerms(
  p: WorldPlayer,
  buyer: ClubRuntimeState,
  season: number,
  free = false,
  feeMultiplier = 1,
): SigningTerms | null {
  const ambition = ambitionFor(p);
  const requested = p.market?.askingSalary ?? 0;
  const max = wageLimit(p, buyer);
  if (buyer.business && requested > max) return null;
  const salary = Math.max(
    requested,
    Math.min(max, wage(price(p, buyer) * AMBITIONS[ambition] * (free ? 0.8 : 1))),
  );
  const bonus = wage(salary * 0.5);
  const years = Math.max(0, (p.market?.untilSeason ?? season) - season);
  const fee = free ? 0 : wage(salary * (1.2 + years * 0.55 + p.reputation / 100) * feeMultiplier);
  if (buyer.business && fee + bonus > buyer.business.transferBudget) return null;
  return { salary, fee, signingBonus: bonus };
}

function changeCash(c: ClubRuntimeState, delta: number) {
  const b = c.business;
  return b
    ? {
        ...c,
        business: {
          ...b,
          balance: b.balance + delta,
          transferBudget: Math.max(0, b.transferBudget + Math.min(0, delta)),
        },
      }
    : c;
}

export function completeSigning(
  p: WorldPlayer,
  buyer: ClubRuntimeState,
  formerName: string,
  terms: SigningTerms,
  season: number,
  round: number,
  seller?: ClubRuntimeState,
) {
  const ambition = ambitionFor(p);
  const market: PlayerContract = {
    ambition,
    salary: terms.salary,
    askingSalary: terms.salary,
    untilSeason: season + (ambition === '忠诚' ? 2 : 1),
    priorClubId: p.clubId,
    priorClubName: formerName,
    joinedSeason: season,
    injury: p.market?.injury,
    injurySeason: p.market?.injurySeason,
  };
  const member: WorldPlayer = {
    ...p,
    clubId: buyer.clubId,
    joinedRound: round,
    status: 'starter',
    market,
    promotedRound: p.promotedRound ?? (p.traits.includes('prospect') ? round : undefined),
  };
  return {
    member,
    buyer: changeCash(buyer, -terms.fee - terms.signingBonus),
    seller: seller && changeCash(seller, terms.fee),
  };
}

function story(
  p: WorldPlayer,
  club: ClubRuntimeState,
  season: number,
  kind: MarketStoryKind,
  text: string,
  fromClubId?: string,
): MarketStory {
  return {
    id: `market-${season}-${kind}-${p.id}`,
    season,
    kind,
    text,
    playerId: p.id,
    playerName: p.name,
    clubId: club.clubId,
    clubName: nameOf(club),
    orgId: orgOf(club),
    fromClubId,
  };
}

function freeAgent(p: WorldPlayer, previous: ClubRuntimeState, season: number, reason: ExitReason): FreeAgent {
  const offer = publicContract(p, previous);
  const askingSalary = wage(
    offer.askingSalary * (reason === '青训落选' ? 0.55 : reason === '失去首发' ? 0.85 : 1),
  );
  return {
    player: {
      ...p,
      status: 'free-agent',
      scoutedRound: p.scoutedRound ?? (p.status === 'prospect' ? p.joinedRound : undefined),
      market: { ...p.market, ...offer, salary: 0, askingSalary, untilSeason: season - 1 },
    },
    formerOrgId: orgOf(previous),
    formerClub: nameOf(previous),
    sinceSeason: season,
    reason,
  };
}

// The player can resolve a teammate signing between annual market windows.
export function releaseDisplaced(
  pool: WorldClubPool,
  before: ClubRuntimeState,
  after: ClubRuntimeState,
  season: number,
  reason: ExitReason = '失去首发',
) {
  const displaced = before.fullRoster.find((p) => !after.fullRoster.some((member) => member.id === p.id));
  if (!displaced || displaced.status !== 'starter') return pool;
  const old = pool.market;
  const agent = freeAgent(displaced, before, season, reason);
  const move =
    reason === '主动离队'
      ? story(
          displaced,
          before,
          season,
          'departure',
          `${displaced.name} 离开${nameOf(before)}后未能与新东家谈妥待遇，成为自由选手。`,
        )
      : story(
          displaced,
          before,
          season,
          'release',
          `${nameOf(before)} 调整了 ${displaced.role} 位置，${displaced.name} 离队寻找新的首发机会。`,
        );
  const market: PlayerMarket = {
    season: old?.season ?? pool.season,
    freeAgents: [agent, ...(old?.freeAgents ?? []).filter((a) => a.player.id !== displaced.id)],
    stories: [move, ...(old?.stories ?? []).filter((event) => event.id !== move.id)].slice(0, STORY_LIMIT),
  };
  return { ...pool, market };
}

function assessContract(p: WorldPlayer, c: ClubRuntimeState, spotlight: boolean): PlayerContract {
  const existing = publicContract(p, c);
  const ambition = existing.ambition;
  const askingSalary = wage(
    Math.max(
      price(p, c) * AMBITIONS[ambition] * (spotlight ? 1.12 : 1),
      existing.salary * (ambition === '薪资' ? 1.08 : 0.9),
    ),
  );
  return { ...p.market, ...existing, askingSalary };
}

function exitReason(
  p: WorldPlayer,
  c: ClubRuntimeState,
  previous: ClubRuntimeState,
  worldId: string,
  season: number,
  spotlight: boolean,
): string | undefined {
  const contract = p.market!;
  if (contract.untilSeason >= season || c.rebuildCorePlayerId === p.id) return;
  const losing = previous.currentForm < -12 || previous.seasonGoal?.status === 'failed';
  const ceiling = wageLimit(p, c);
  const pursuit = contract.ambition;
  const roll = chance(`${worldId}:walk:${season}:${p.id}`);
  if (contract.askingSalary > ceiling && roll < (pursuit === '薪资' ? 0.85 : pursuit === '忠诚' ? 0.1 : 0.35)) {
    return '双方未能谈拢续约薪资';
  }
  if (pursuit === '争冠' && !previous.seasonRecord?.titles && (spotlight || losing) && roll < 0.42) {
    return '他想加盟更有机会冲击冠军的阵容';
  }
  if (
    pursuit === '首发' &&
    (c.academy ?? []).some((a) => a.role === p.role && scoutScore(a, season, c) > scoutScore(p, season, c) - 0.5) &&
    roll < 0.45
  ) {
    return '他希望得到更稳定的首发保障';
  }
  if (losing && pursuit !== '忠诚' && roll < 0.08) return '他决定换个环境重新开始';
}

function injuryOutcome(p: WorldPlayer, previous: ClubRuntimeState, worldId: string, season: number) {
  const history = p.market!.injurySeason;
  const recurrence = history && season - history <= 3;
  const load = Math.min(24, previous.seasonRecord?.events ?? 0);
  const risk =
    0.005 +
    load / 1900 +
    Math.max(0, p.age - 28) * 0.001 +
    Math.max(0, 9 - p.stats.constitution) * 0.0008 +
    (recurrence ? 0.04 : 0);
  if (chance(`${worldId}:health:${season}:${p.id}`) >= risk) return;
  const severe = chance(`${worldId}:severity:${season}:${p.id}`) < (recurrence ? 0.45 : p.age > 30 ? 0.15 : 0.045);
  return severe ? 'injury-retirement' : 'injury';
}

function removeStarter(club: ClubRuntimeState, p: WorldPlayer, worldId: string, season: number) {
  const { prospect, academy } = promoteProspect(club, worldId, season, p.role);
  const fullRoster = club.fullRoster.map((member) => (member.id === p.id ? prospect : member));
  return fillAcademy(
    {
      ...club,
      academy,
      fullRoster,
      playerIds: fullRoster.map((member) => member.id),
      rosterStability: Math.max(0, club.rosterStability - 4),
      rebuildCorePlayerId: club.rebuildCorePlayerId === p.id ? undefined : club.rebuildCorePlayerId,
    },
    worldId,
    season,
  );
}

function nextFreeAgent(agent: FreeAgent, worldId: string, season: number): FreeAgent | undefined {
  if (season === agent.sinceSeason) return agent;
  const p = developWorldPlayer(agent.player, worldId, false);
  if (retiresThisSeason(p, worldId) || season - agent.sinceSeason > 2) return;
  const market = { ...p.market!, askingSalary: wage(p.market!.askingSalary * 0.78), injury: undefined };
  return { ...agent, player: { ...p, market } };
}

function chooseFreeAgent(c: ClubRuntimeState, agents: FreeAgent[], season: number, trialId?: string) {
  let selected: { agent: FreeAgent; incumbent: WorldPlayer; terms: SigningTerms; score: number } | undefined;
  for (const agent of agents) {
    const p = agent.player;
    // Only an expiring in-house trial can compete here immediately. Everyone
    // else must spend a window on the market and move to another organisation.
    const trial = trialId === p.id && agent.formerOrgId === orgOf(c);
    if (p.market?.injury || (!trial && (agent.formerOrgId === orgOf(c) || agent.sinceSeason >= season))) continue;
    const incumbent = c.fullRoster.find((member) => member.role === p.role);
    if (
      !incumbent ||
      incumbent.id === c.rebuildCorePlayerId ||
      incumbent.joinedRound >= seasonStart(season, c)
    )
      continue;
    const upgrade = roleStrength(p) - roleStrength(incumbent);
    const saving = (incumbent.market?.salary ?? 0) - p.market!.askingSalary;
    const cutting = c.business?.status === 'cutting';
    if (upgrade < 1.45 && !(cutting && upgrade > 0 && saving >= businessWage[c.tier] * 0.25)) continue;
    if (p.market!.ambition === '争冠' && c.tier === 'youth' && p.age >= 24 && season - agent.sinceSeason < 2)
      continue;
    const terms = signingTerms(p, c, season, true);
    if (!terms) continue;
    const score =
      upgrade +
      ((c.displayRegion ?? getClub(c.clubId)?.region) === p.region ? 0.55 : 0) +
      p.reputation / 100 +
      (p.age <= 23 ? 0.5 : 0) -
      (terms.salary / businessWage[c.tier]) * (cutting ? 1.5 : 0.45);
    if (!selected || selected.score < score) selected = { agent, incumbent, terms, score };
  }
  return selected;
}

function storyWeight(event: MarketStory, home?: string) {
  if (event.clubId === home) return 12;
  switch (event.kind) {
    case 'injury-retirement':
      return 9;
    case 'breakthrough':
      return 8;
    case 'departure':
      return 6;
    case 'signing':
      return 5;
    case 'injury':
      return 4;
    case 'academy-rejection':
      return 3;
    default:
      return 1;
  }
}

/**
 * Reconcile the actual rosters before and after the annual transfer window.
 * Retirement, dissolution and a veteran losing his place have different outcomes.
 * New free agents spend a window looking for work, giving the public a chance to follow them.
 */
export function settlePlayerMarket(
  session: GameSession,
  previous: WorldClubPool,
  season: number,
  released: WorldPlayer[] = [],
): GameSession {
  const pool = session.worldClubs;
  if (!pool || (pool.market?.season ?? 0) >= season) return session;
  const runtimeByClubId = { ...pool.runtimeByClubId };
  const home = session.player.team?.clubId;
  const stories: MarketStory[] = [];
  const active = new Set<string>();
  const unsigned = new Map<string, FreeAgent>();
  const dissolved = new Set(released.map((p) => p.id));
  const reviews = new Map<string, WorldPlayer>();
  for (const club of Object.values(runtimeByClubId)) {
    const trial = club.paidTrial;
    const prior = previous.runtimeByClubId[club.clubId];
    if (!trial || !prior || prior.paidTrial?.id !== trial.id) continue;
    // A successor in the same league slot does not inherit contracts.
    const continuing = orgOf(prior) === orgOf(club);
    const expires = (trial.market?.untilSeason ?? previous.season) < season;
    if (continuing && expires) reviews.set(club.clubId, trial);
    runtimeByClubId[club.clubId] = {
      ...club,
      paidTrial: continuing && !expires ? developWorldPlayer(trial, session.id, false) : undefined,
    };
  }
  const clubs = Object.values(runtimeByClubId)
    .filter((c) => {
      const definition = getClub(c.clubId);
      return definition && !definition.isRival;
    })
    .sort((a, b) => a.clubId.localeCompare(b.clubId));
  for (const club of clubs) {
    for (const p of [...club.fullRoster, ...(club.academy ?? [])]) active.add(p.id);
    if (club.paidTrial) active.add(club.paidTrial.id);
  }
  const stars = new Map<string, string>();
  for (const t of previous.tournamentSnapshots ?? []) {
    if (
      t.resultYear === season - 1 &&
      t.standout &&
      t.championClubId === t.standout.clubId &&
      !t.tournamentId.includes('-open-') &&
      !t.tournamentId.includes('-closed-')
    ) {
      stars.set(t.championClubId + ':' + t.standout.id, t.tournamentName);
    }
  }
  for (const t of previous.majorHistory ?? []) {
    if (t.season === season - 1 && t.winnerMvp?.playerId)
      stars.set(t.championClubId + ':' + t.winnerMvp.playerId, 'Major');
  }
  for (const old of pool.market?.freeAgents ?? []) {
    if (active.has(old.player.id)) continue;
    const next = nextFreeAgent(old, session.id, season);
    if (next) unsigned.set(next.player.id, next);
    else {
      const c = previous.runtimeByClubId[old.player.clubId];
      if (!c) continue;
      const p = old.player;
      const reason = p.age >= 31 ? '宣布退役' : '离开职业自由市场，转入业余联赛';
      stories.push({
        ...story(p, c, season, 'retirement', `${p.name} 未能等来新合同，${reason}。`),
        clubName: old.formerClub,
        orgId: old.formerOrgId,
      });
    }
  }

  for (const c of Object.values(previous.runtimeByClubId)) {
    if (!getClub(c.clubId) || getClub(c.clubId)?.isRival) continue;
    for (const old of [...c.fullRoster, ...(c.academy ?? []), ...(c.paidTrial ? [c.paidTrial] : [])]) {
      if (active.has(old.id)) continue;
      const p = developWorldPlayer(old, session.id, false);
      if (retiresThisSeason(p, session.id)) continue;
      if (dissolved.has(old.id) || (runtimeByClubId[c.clubId] && orgOf(runtimeByClubId[c.clubId]!) !== orgOf(c))) {
        unsigned.set(p.id, freeAgent(p, c, season, '俱乐部解散'));
        stories.push(story(p, c, season, 'dissolution', `${nameOf(c)} 解散后，${p.name} 成为自由选手。`));
      } else if (old.status === 'trial') {
        unsigned.set(p.id, freeAgent(p, c, season, '合同到期'));
      } else if (old.status === 'prospect') {
        const rival = runtimeByClubId[c.clubId]?.fullRoster.find((starter) => starter.role === p.role);
        unsigned.set(p.id, freeAgent(p, c, season, '青训落选'));
        if (
          rival &&
          (scoutScore(p, season, c) >= 10 || session.player.director?.decisions.some((d) => d.personId === p.id))
        ) {
          stories.push(
            story(
              p,
              c,
              season,
              'academy-rejection',
              `${nameOf(c)} 选择 ${rival.name} 首发。青训选手 ${p.name} 在 ${p.role} 位置没有等到机会，将另寻下家。`,
            ),
          );
        }
      } else if (old.status === 'starter') {
        unsigned.set(p.id, freeAgent(p, c, season, '失去首发'));
        stories.push(
          story(p, c, season, 'release', `${nameOf(c)} 调整了 ${p.role} 位置，${p.name} 离队寻找新的首发机会。`),
        );
      }
    }
  }

  // Give contracted starters a say before any free signings. Existing teammates
  // remain consistent with their world IDs, even after a forced replacement.
  let player = session.player;
  for (const club of clubs) {
    const prior = previous.runtimeByClubId[club.clubId];
    const continuing = prior && orgOf(prior) === orgOf(club);
    let next = { ...club, fullRoster: [...club.fullRoster] };
    let exited = false;
    for (const [index, p] of club.fullRoster.entries()) {
      const eventName = stars.get(club.clubId + ':' + p.id);
      const spotlight = Boolean(eventName);
      const market = assessContract(p, club, spotlight);
      let member: WorldPlayer = { ...p, market };
      const eligible = continuing && prior.fullRoster.some((old) => old.id === p.id);
      if (market.injury && (market.injurySeason ?? 0) < season) {
        market.injury = undefined;
        member.form = 0;
      }
      if (
        eligible &&
        spotlight &&
        market.priorClubName &&
        !market.breakthrough &&
        (market.joinedSeason ?? 0) >= season - 3
      ) {
        market.breakthrough = true;
        stories.push(
          story(
            p,
            club,
            season,
            'breakthrough',
            `离开${market.priorClubName}后，${p.name} 在${nameOf(club)}赢得首发，上季成为 ${eventName} 胜方 MVP。`,
            market.priorClubId,
          ),
        );
      }
      const injury = eligible && prior.seasonRecord?.events && injuryOutcome(member, prior, session.id, season);
      if (injury === 'injury-retirement') {
        next = removeStarter(next, p, session.id, season);
        const replacement = next.fullRoster[index]!;
        stories.push(
          story(
            p,
            club,
            season,
            injury,
            `${p.age} 岁的 ${p.name} 因长期伤病提前结束职业生涯。${nameOf(club)} 提拔 ${replacement.name} 接任 ${p.role}。`,
          ),
        );
        exited = true;
        continue;
      }
      if (injury === 'injury') {
        market.injurySeason = season;
        market.injury = '腕伤恢复期';
        member = {
          ...member,
          form: -6,
          stats: {
            ...member.stats,
            agility: Math.max(1, member.stats.agility - 1.25),
            constitution: Math.max(1, member.stats.constitution - 0.75),
          },
        };
        stories.push(
          story(
            p,
            club,
            season,
            injury,
            `${nameOf(club)} 的 ${p.name} 因腕伤缩减训练量，对抗和体能下滑，本季以恢复为主。`,
          ),
        );
      }
      const reason =
        !injury && !exited && eligible && exitReason(member, club, prior, session.id, season, spotlight);
      if (reason) {
        next = removeStarter(next, p, session.id, season);
        unsigned.set(p.id, freeAgent(member, club, season, '主动离队'));
        stories.push(
          story(
            p,
            club,
            season,
            'departure',
            `${p.name} 拒绝与${nameOf(club)}续约，${reason}。${next.fullRoster[index]!.name} 接任 ${p.role}。`,
          ),
        );
        exited = true;
        continue;
      }
      if (market.untilSeason < season) {
        market.salary = Math.min(wageLimit(p, club), market.askingSalary);
        market.untilSeason = season + (market.ambition === '忠诚' ? 2 : 1);
      }
      next.fullRoster[index] = member;
    }
    // A starter who stepped up in the course of this loop starts on an entry contract.
    next.fullRoster = next.fullRoster.map((p) =>
      p.market ? p : { ...p, market: assessContract(p, club, false) },
    );
    runtimeByClubId[club.clubId] = withVrsScore(next);
    if (club.clubId === home && player.roster) {
      const roster = player.roster.map((tm) => {
        const index = club.fullRoster.findIndex((old) => old.id === tm.id);
        const member = next.fullRoster[index];
        if (!member) return tm;
        return member.id !== tm.id
          ? worldPlayerToTeammate(member, next.internalChemistry)
          : member.market?.injurySeason === season
            ? { ...tm, stats: rosterSkills(member) }
            : tm;
      });
      player = updateTeamRoster(player, roster, session.id);
    }
  }

  // One signing per club, prioritising a genuine sporting need or wage saving.
  // The managed team already has its own position-contest events.
  const buyers = clubs
    .filter(
      (c) =>
        c.clubId !== home &&
        !runtimeByClubId[c.clubId]!.fullRoster.some((p) => p.joinedRound >= seasonStart(season, c)),
    )
    .sort((a, b) => a.currentForm - b.currentForm);
  for (const buyer of buyers) {
    const c = runtimeByClubId[buyer.clubId]!;
    const trial = reviews.get(c.clubId);
    const bid = chooseFreeAgent(c, [...unsigned.values()], season, trial?.id);
    if (!bid) continue;
    const { agent, incumbent, terms } = bid;
    const { member, buyer: paid } = completeSigning(
      agent.player,
      c,
      agent.formerClub,
      terms,
      season,
      seasonStart(season, c),
    );
    const fullRoster = c.fullRoster.map((p) => (p.id === incumbent.id ? member : p));
    runtimeByClubId[c.clubId] = withVrsScore({
      ...paid,
      fullRoster,
      playerIds: fullRoster.map((p) => p.id),
      rosterStability: Math.max(0, c.rosterStability - 2),
    });
    unsigned.delete(member.id);
    unsigned.set(incumbent.id, freeAgent(incumbent, c, season, '失去首发'));
    const prior = agent.reason === '青训落选' ? '在青训落选后' : '离队后';
    stories.push(
      story(
        member,
        c,
        season,
        'signing',
        member.id === trial?.id
          ? `${member.name} 通过${nameOf(c)}一队试训，接替 ${incumbent.name} 担任 ${member.role}。`
          : `${member.name} ${prior}以自由身加盟${nameOf(c)}，接替 ${incumbent.name} 担任 ${member.role}。`,
        agent.player.clubId,
      ),
    );
    stories.push(
      story(
        incumbent,
        c,
        season,
        'release',
        `${incumbent.name} 在${nameOf(c)}让出 ${incumbent.role} 首发位置，成为自由选手。`,
      ),
    );
  }
  for (const [clubId, trial] of reviews) {
    if (!unsigned.has(trial.id)) continue;
    const club = runtimeByClubId[clubId]!;
    stories.push(story(trial, club, season, 'release',
      `${trial.name} 在${nameOf(club)}的试训结束，未能拿到首发合同，将继续寻找机会。`));
  }
  stories.sort((a, b) => storyWeight(b, home) - storyWeight(a, home));
  // Keep all current news, then use the remaining space for the enduring
  // parts of each career. Otherwise a cohort of departing juniors can erase
  // a breakout or severe injury before its second anniversary.
  const oldStories = (pool.market?.stories ?? []).filter(
    (event) =>
      event.kind !== 'retirement' &&
      (event.kind !== 'release' || unsigned.has(event.playerId) || event.clubId === home),
  );
  const archiveWeight = (event: MarketStory) => {
    const weight = event.kind === 'academy-rejection' && active.has(event.playerId) ? 7 : storyWeight(event, home);
    return event.season + weight * 0.8;
  };
  const retained = oldStories
    .sort((a, b) => archiveWeight(b) - archiveWeight(a))
    .slice(0, Math.max(0, STORY_LIMIT - stories.length))
    .sort((a, b) => b.season - a.season);
  const market: PlayerMarket = {
    season,
    freeAgents: [...unsigned.values()],
    stories: [...stories, ...retained].slice(0, STORY_LIMIT),
  };
  const news = stories
    .filter((s) => storyWeight(s, home) > 4)
    .slice(0, 2)
    .map((s) => ({
      id: s.id,
      eventId: s.id,
      type: 'broadcast' as const,
      title: `选手动态 · ${s.playerName}`,
      narrative: s.text,
      createdAt: nowIso(),
      source: { kind: 'world-transfer' as const, year: season, clubId: s.clubId, resultId: s.id },
    }));
  return {
    ...session,
    player,
    weeklyNews: [...(session.weeklyNews ?? []), ...news],
    worldClubs: { ...pool, runtimeByClubId, market },
  };
}
