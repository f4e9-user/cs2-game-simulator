import { clubTravelExpense } from './travel.js';
import { WEEKS_PER_YEAR } from './constants.js';
import { academyParentId, CLUB_TIER_LABELS as TIER_LABELS } from '../../../shared/clubNames.js';
import { leagueHistoryFor } from '../../../shared/leagueHistory.js';
import { settlePendingPlayoffs } from './eventResults.js';
import { resultWeekOffset } from './calendar.js';
import type { BusinessBulletin } from '../../../shared/clubBusiness.js';
import { finalizeAnnualRanking } from './annualRanking.js';
import { tickLeagueMedia } from './leagueMedia.js';
import { coverTournament, publishAnnualRanking, tickRankingDiscussion } from './rankingPress.js';
import { businessPower, initialBusiness, organizationId, previewClubBusiness, regionEntryBonus, settleClubBusiness } from './clubBusiness.js';
import { releaseFromClub } from './club.js';
import { settlePlayerMarket } from './playerMarket.js';
import { marketRivalries, rivalsFor, currentRivalry, clashText } from './chronicle.js';
import { recordCash } from './economy.js';
import { applyMoneyTransaction } from './money.js';
import { CLUBS, getClub } from '../data/clubs.js';
import { clubArchetype, clubCapital, clubHeritage } from '../data/clubIdentity.js';
import { getClubProfile } from '../data/clubProfiles.js';
import { buildYearTournaments, countsAsTitle, getTournament, type Tournament } from '../data/tournaments.js';
import { completeTournamentInstance, createTournamentInstance } from './tournamentInstance.js';
import type {
  Club,
  ClubDisplayInfo,
  ClubRuntimeState,
  ClubSeasonSummary,
  ClubTier,
  ClubTierChange,
  GameSession,
  PendingMatch,
  Player,
  PlayerArchetype,
  PlayerSkillProfile,
  PersonalityTag,
  RosterNeed,
  RosterStyle,
  Stage,
  TeamIdentity,
  TeammateRole,
  TournamentTier,
  TransferRecord,
  WorldTournamentParticipant,
  WorldTournamentSnapshot,
  WorldClubPool,
  WorldPlayer,
} from '../types.js';
import { applyAgeToStats } from './age.js';
import {
  developClubRoster, fillAcademy, retireVeterans, rosterSkills, scoutScore, syncClubTraining, updateTeamRoster, worldPlayerToTeammate,
} from './npcDevelopment.js';
import { makeRng, stageIndex } from './resolver.js';
import { starterName as randomName } from './worldNames.js';
import { generateSeasonGoal, isRookie, seasonGoalLabel, settleSeasonGoal } from './seasonGoal.js';
import { evaluateStagePressure, minimumStageForTeamTier } from './stageProgression.js';
import { PROMOTION_RETRY_ROUNDS } from './stages.js';
import { divisionChanges, rememberMajor } from './worldSeason.js';
import { runTransferWindow, TRANSFER_HISTORY_LIMIT } from './transferWindow.js';
import { clampFame, nowIso } from './utils.js';

const WORLD_CLUBS_VERSION = 2;
const ROLES: TeammateRole[] = ['IGL', 'AWPer', 'Entry', 'Support', 'Lurker'];
const PERSONALITIES: PersonalityTag[] = ['strict', 'supportive', 'star', 'grinder', 'drama'];
const ROLE_TRAITS: Record<TeammateRole, string[]> = {
  IGL: ['igl', 'tactical', 'steady', 'support', 'selfless'],
  AWPer: ['aimer', 'mechanical', 'clutch', 'solo', 'ego'],
  Entry: ['mechanical', 'clutch', 'grinder', 'solo', 'ego'],
  Support: ['support', 'selfless', 'steady', 'igl'],
  Lurker: ['tactical', 'solo', 'steady', 'clutch'],
};
const TIER_STAT_RANGE: Record<ClubTier, [number, number]> = {
  youth: [3, 6],
  'semi-pro': [5, 9],
  pro: [8, 13],
  top: [11, 16],
};
const BASELINE_VRS_RANGE: Record<ClubTier, [number, number]> = {
  youth: [0, 8],
  'semi-pro': [8, 40],
  pro: [45, 120],
  top: [120, 220],
};

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function weightedPick<T extends string>(
  items: readonly T[],
  weights: Partial<Record<T, number>>,
  rng: () => number,
): T {
  const total = items.reduce((sum, item) => sum + Math.max(0.1, weights[item] ?? 1), 0);
  let roll = rng() * total;
  for (const item of items) {
    roll -= Math.max(0.1, weights[item] ?? 1);
    if (roll <= 0) return item;
  }
  return items[items.length - 1]!;
}

function rollStat(min: number, max: number, rng: () => number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

// Opening form reflects the late-2025 competitive field. It only seeds
// invitations, never map outcomes or future winners. Values are in game units.
const openingForm: Record<string, number> = {
  'club-nova-titan': 211, 'club-canopy': 201, 'club-gilded-kite': 193,
  'club-burrow': 186, 'club-sovereign': 175, 'club-mongol-pride': 176,
  'club-zenith-legacy': 168, 'club-steppe-titan': 166, 'club-titan-corp': 136,
  'club-dragon-corp': 106, 'club-river-dragon': 95, 'club-mars-esports': 74,
};

function baselineVrsScore(session: GameSession, club: Club): number {
  const [min, max] = BASELINE_VRS_RANGE[club.tier];
  const rng = makeRng(hashString(`${session.id}:club-baseline-vrs:${club.id}:${session.player.year ?? 1}`));
  const form = session.worldClubs?.historyEdition === 2 && session.player.year === 1
    ? openingForm[club.id] : undefined;
  if (form !== undefined) return clamp(form + Math.floor(rng() * 19) - 9, min, max);
  return min + Math.floor(rng() * (max - min + 1));
}

function rivalDisplayIdentity(session: GameSession, club: Club): Pick<ClubRuntimeState, 'displayName' | 'displayTag' | 'displayRegion'> {
  if (!club.isRival || typeof club.rivalIndex !== 'number') return {};
  const rival = session.player.rivals[club.rivalIndex];
  if (rival && !rival.clubId) {
    return {
      displayName: rival.name,
      displayTag: rival.tag,
      displayRegion: rival.region,
    };
  }
  const fallbackByTier: Record<ClubTier, { name: string; tag: string; region: string }> = {
    youth: { name: 'Academy Rival', tag: 'ARV', region: 'Global' },
    'semi-pro': { name: 'Regional Rival', tag: 'RRV', region: 'Global' },
    pro: { name: 'Pro Rival', tag: 'PRV', region: 'Global' },
    top: { name: 'Elite Rival', tag: 'ERV', region: 'Global' },
  };
  const fallback = fallbackByTier[club.tier];
  return {
    displayName: fallback.name,
    displayTag: fallback.tag,
    displayRegion: fallback.region,
  };
}

function randomStats(tier: ClubTier, rng: () => number): PlayerSkillProfile {
  const [min, max] = TIER_STAT_RANGE[tier];
  return {
    agility: rollStat(min, max, rng),
    constitution: rollStat(min, max, rng),
    intelligence: rollStat(min, max, rng),
    mentality: rollStat(min, max, rng),
    experience: rollStat(min, max, rng),
  };
}

function randomAge(tier: ClubTier, rng: () => number): number {
  const ranges: Record<ClubTier, [number, number]> = {
    youth: [16, 20],
    'semi-pro': [18, 24],
    pro: [20, 28],
    top: [22, 31],
  };
  const [min, max] = ranges[tier];
  return rollStat(min, max, rng);
}

function playerArchetypeFor(role: TeammateRole, club: Club, rng: () => number): PlayerArchetype {
  if (club.tier === 'youth' && rng() < 0.55) return 'rookie-prospect';
  if (role === 'AWPer') return rng() < 0.45 && (club.tier === 'pro' || club.tier === 'top') ? 'star-awper' : 'clutch-specialist';
  if (role === 'Entry') return rng() < 0.55 ? 'entry-fragger' : 'volatile-talent';
  if (role === 'IGL') return 'system-igl';
  if (role === 'Support') return rng() < 0.5 ? 'role-player' : 'veteran-anchor';
  return rng() < 0.35 ? 'clutch-specialist' : 'role-player';
}

function reputationFor(club: Club, archetype: PlayerArchetype, rng: () => number): number {
  const baseByTier: Record<ClubTier, [number, number]> = {
    youth: [8, 28],
    'semi-pro': [18, 42],
    pro: [38, 68],
    top: [58, 88],
  };
  const [min, max] = baseByTier[club.tier];
  const starBonus = archetype === 'superstar' || archetype === 'star-awper' ? 8 : 0;
  return clamp(rollStat(min, max, rng) + starBonus, 0, 100);
}

function pickTraits(role: TeammateRole, bias: Record<string, number>, rng: () => number): string[] {
  const pool = [...ROLE_TRAITS[role]];
  const out: string[] = [];
  const count = 2 + Math.floor(rng() * 2);
  while (out.length < count && pool.length > 0) {
    const selected = weightedPick(pool, bias, rng);
    out.push(selected);
    pool.splice(pool.indexOf(selected), 1);
  }
  return out;
}

function addNeedRole(roles: TeammateRole[], role: TeammateRole): TeammateRole[] {
  return roles.includes(role) ? roles : [...roles, role];
}

function addNeedIdentity(identities: TeamIdentity[], identity: TeamIdentity): TeamIdentity[] {
  return identities.includes(identity) ? identities : [...identities, identity];
}

export function deriveRosterNeed(runtime: ClubRuntimeState): RosterNeed {
  const profile = getClubProfile(organizationId(runtime), runtime.tier);
  const roles = new Set(runtime.fullRoster.filter((player) => player.status === 'starter').map((player) => player.role));
  const traits = new Set(runtime.fullRoster.flatMap((player) => player.traits));
  let neededRoles: TeammateRole[] = [];
  let neededIdentities: TeamIdentity[] = [];
  const reasons: string[] = [];

  if (!roles.has('IGL') || (!traits.has('igl') && !traits.has('tactical'))) {
    neededRoles = addNeedRole(neededRoles, 'IGL');
    neededIdentities = addNeedIdentity(neededIdentities, 'caller');
    reasons.push('缺少稳定指挥和默认战术组织者');
  }
  if (
    profile.rosterStyle === 'firepower' ||
    profile.rosterStyle === 'chaotic' ||
    runtime.currentForm < -20
  ) {
    if (!roles.has('AWPer')) neededRoles = addNeedRole(neededRoles, 'AWPer');
    if (!roles.has('Entry')) neededRoles = addNeedRole(neededRoles, 'Entry');
    neededIdentities = addNeedIdentity(neededIdentities, 'star');
    reasons.push(runtime.currentForm < -20 ? '近期火力低迷，需要突破点' : '队伍风格偏向火力核心');
  }
  if (runtime.internalChemistry < 45 || runtime.rosterStability < 45) {
    neededRoles = addNeedRole(neededRoles, 'Support');
    neededIdentities = addNeedIdentity(neededIdentities, 'glue');
    reasons.push('队内默契或阵容稳定性偏低，需要稳定器');
  }
  const avgExperience = runtime.fullRoster.length > 0
    ? runtime.fullRoster.reduce((sum, player) => sum + player.stats.experience, 0) / runtime.fullRoster.length
    : 0;
  if (avgExperience < 6 && runtime.tier !== 'youth') {
    neededIdentities = addNeedIdentity(neededIdentities, 'veteran');
    reasons.push('队伍经验不足，需要老将型选手');
  }
  if (profile.rosterStyle === 'tactical' && !traits.has('steady')) {
    neededRoles = addNeedRole(neededRoles, 'Support');
    neededIdentities = addNeedIdentity(neededIdentities, 'glue');
    reasons.push('体系队缺少稳定执行特质');
  }

  return { neededRoles, neededIdentities, reasons };
}

function styleBaseline(style: RosterStyle): Pick<ClubRuntimeState, 'clubTrust' | 'currentForm' | 'rosterStability' | 'internalChemistry'> {
  if (style === 'chaotic') return { clubTrust: 42, currentForm: 5, rosterStability: 42, internalChemistry: 38 };
  if (style === 'development') return { clubTrust: 56, currentForm: -4, rosterStability: 64, internalChemistry: 55 };
  if (style === 'tactical') return { clubTrust: 58, currentForm: 0, rosterStability: 62, internalChemistry: 60 };
  if (style === 'firepower') return { clubTrust: 50, currentForm: 8, rosterStability: 52, internalChemistry: 48 };
  return { clubTrust: 52, currentForm: 0, rosterStability: 55, internalChemistry: 50 };
}

function applyIdentityToBaseline(
  baseline: Pick<ClubRuntimeState, 'clubTrust' | 'currentForm' | 'rosterStability' | 'internalChemistry'>,
  club: Club,
): Pick<ClubRuntimeState, 'clubTrust' | 'currentForm' | 'rosterStability' | 'internalChemistry'> {
  const heritage = clubHeritage(club);
  const capital = clubCapital(club);
  const archetype = clubArchetype(club);
  let clubTrust = baseline.clubTrust;
  let currentForm = baseline.currentForm;
  let rosterStability = baseline.rosterStability;
  let internalChemistry = baseline.internalChemistry;

  if (heritage >= 70) {
    clubTrust += 6;
    rosterStability += 4;
  }
  if (capital >= 75) {
    currentForm += 4;
    rosterStability -= 6;
  }
  if (archetype === 'development-factory') internalChemistry += 6;
  if (archetype === 'fallen-legacy') {
    currentForm -= 6;
    rosterStability -= 4;
  }
  if (archetype === 'scrappy-underdog') clubTrust += 4;

  return {
    clubTrust: clamp(clubTrust, 0, 100),
    currentForm: clamp(currentForm, -100, 100),
    rosterStability: clamp(rosterStability, 0, 100),
    internalChemistry: clamp(internalChemistry, 0, 100),
  };
}

function heritageVrsBonus(club: Club): number {
  const heritage = clubHeritage(club);
  if (heritage >= 70) return 8;
  if (heritage >= 55) return 4;
  return 0;
}

function eligibleTiersForClub(tier: ClubTier): TournamentTier[] {
  if (tier === 'youth') return ['c', 'b'];
  if (tier === 'semi-pro') return ['b', 'a'];
  if (tier === 'pro') return ['a', 's-open', 's-closed'];
  return ['s-class', 'major'];
}

const CLUB_TIER_ORDER: ClubTier[] = ['youth', 'semi-pro', 'pro', 'top'];
const TIER_SALARY_RANGE: Record<ClubTier, [number, number]> = {
  youth: [10, 20],
  'semi-pro': [20, 50],
  pro: [50, 90],
  top: [90, 150],
};

// Only clubs that changed division need to replace their original market terms.
export function clubForSeason(club: Club, session?: GameSession): Club {
  const runtime = session?.worldClubs?.runtimeByClubId[club.id];
  const tier = runtime?.tier;
  if (!tier || !runtime) return club;
  if (runtime.displayName && runtime.displayTag && runtime.displayRegion) {
    club = { ...club, name: runtime.displayName, tag: runtime.displayTag, region: runtime.displayRegion };
  }
  if (runtime.business && organizationId(runtime) !== club.id) {
    club = { ...club, capital: runtime.business.ownerCapital, heritage: 15, clubArchetype: 'regional-pride' };
  } else if (runtime.business?.lastOwnerChangeSeason) {
    club = { ...club, capital: runtime.business.ownerCapital };
  }
  if (tier === club.tier) return club;
  const [min, max] = TIER_SALARY_RANGE[tier];
  return {
    ...club,
    tier,
    requiredStage: minimumStageForTeamTier(tier),
    requiredFame: tier === 'top' ? 30 : tier === 'pro' ? 15 : undefined,
    salaryRange: [min, max],
    baseSalary: Math.round((min + max) / 2),
  };
}


function adjacentTier(tier: ClubTier, delta: 1 | -1): ClubTier {
  const idx = CLUB_TIER_ORDER.indexOf(tier);
  return CLUB_TIER_ORDER[Math.max(0, Math.min(CLUB_TIER_ORDER.length - 1, idx + delta))]!;
}

function tierDirection(fromTier: ClubTier, toTier: ClubTier): ClubTierChange['direction'] {
  return CLUB_TIER_ORDER.indexOf(toTier) > CLUB_TIER_ORDER.indexOf(fromTier) ? 'promotion' : 'relegation';
}

function tierChangeSummary(fromTier: ClubTier, toTier: ClubTier): string {
  const direction = tierDirection(fromTier, toTier);
  if (direction === 'promotion') {
    if (toTier === 'top') return '战队升入世界强队行列';
    return `战队升入${TIER_LABELS[toTier]}层级`;
  }
  if (fromTier === 'top') return '战队跌出世界强队行列';
  if (fromTier === 'pro') return '战队跌出职业层级';
  return `战队降至${TIER_LABELS[toTier]}层级`;
}

function createTierChange(fromTier: ClubTier, toTier: ClubTier, season: number, round: number): ClubTierChange {
  return {
    season,
    round,
    fromTier,
    toTier,
    direction: tierDirection(fromTier, toTier),
    summary: tierChangeSummary(fromTier, toTier),
  };
}

function salaryForTierChange(currentSalary: number, toTier: ClubTier, direction: ClubTierChange['direction']): number {
  const [min, max] = TIER_SALARY_RANGE[toTier];
  const scaled = direction === 'promotion'
    ? Math.round(currentSalary * 1.25)
    : Math.round(currentSalary * 0.8);
  return clamp(scaled, min, max);
}

function adjustClubRosterForTierChange(runtime: ClubRuntimeState, direction: ClubTierChange['direction']): ClubRuntimeState {
  return {
    ...runtime,
    fullRoster: runtime.fullRoster.map((player) => ({
      ...player,
      internalChemistry: player.internalChemistry === undefined
        ? player.internalChemistry
        : clamp(player.internalChemistry + (direction === 'promotion' ? 2 : -2), 0, 100),
    })),
  };
}

function adjustPlayerRosterForTierChange(player: Player, direction: ClubTierChange['direction']): Player {
  if (!player.roster) return player;
  return {
    ...player,
    roster: player.roster.map((teammate) => ({
      ...teammate,
      chemistry: teammate.chemistry === undefined
        ? teammate.chemistry
        : clamp(teammate.chemistry + (direction === 'promotion' ? 2 : -2), 0, 100),
    })),
  };
}

function syncPlayerTeamTierFromRuntime(player: Player, runtimeByClubId: Record<string, ClubRuntimeState>): Player {
  if (!player.team) return player;
  const currentTeam = player.team;
  const runtime = runtimeByClubId[player.team.clubId];
  if (!runtime || runtime.tier === player.team.tier) return player;
  const change = runtime.lastTierChange ?? createTierChange(currentTeam.tier, runtime.tier, player.year ?? 1, player.round ?? 0);
  const direction = change.direction;
  const minStage = minimumStageForTeamTier(runtime.tier);
  const nextStage = stageIndex(minStage) > stageIndex(player.stage) ? minStage : player.stage;
  const adjustedPlayer = adjustPlayerRosterForTierChange(player, direction);
  const pending = adjustedPlayer.pendingMatch;
  const expiredTeamEntry = pending?.qualificationSlotOwner === 'team' &&
    (pending.resolveYear < player.year || (pending.resolveYear === player.year && pending.resolveWeek < player.week));
  return {
    ...adjustedPlayer,
    // A consumed ticket belongs to the draw. Changing division does not change clubs.
    pendingMatch: expiredTeamEntry ? null : pending,
    teamQualificationSlots: {},
    teamQualificationSlotBatches: [],
    stage: nextStage,
    promotionPending: nextStage !== player.stage ? null : player.promotionPending,
    team: {
      ...currentTeam,
      tier: runtime.tier,
      monthlySalary: player.management?.contract && player.management.contract.kind !== 'standard'
        ? currentTeam.monthlySalary
        : salaryForTierChange(currentTeam.monthlySalary, runtime.tier, direction),
      lastTierChange: change,
    },
  };
}

function stageLabel(stage: Stage): string {
  const labels: Record<Stage, string> = {
    rookie: '路人新人',
    youth: '青训',
    second: '半职业',
    pro: '职业',
    retired: '退役',
  };
  return labels[stage];
}

function buildStageNewsItem(
  id: string,
  title: string,
  narrative: string,
  player: Player,
) {
  return {
    id,
    eventId: id,
    type: 'broadcast' as const,
    title,
    narrative,
    source: {
      kind: 'broadcast' as const,
      year: player.year ?? 1,
      week: player.week ?? 1,
      resultId: id,
    },
    createdAt: nowIso(),
  };
}

function publishClubBulletins(session: GameSession, bulletins: BusinessBulletin[]): GameSession {
  if (!bulletins.length) return session;
  const weeklyNews = [...(session.weeklyNews ?? [])];
  for (const bulletin of bulletins) {
    if (weeklyNews.some(item => item.eventId === bulletin.id)) continue;
    const item = buildStageNewsItem(bulletin.id, bulletin.title, bulletin.text, session.player);
    weeklyNews.push({ ...item, source: { ...item.source, clubId: bulletin.clubId } });
  }
  return { ...session, weeklyNews };
}

function generateFullRoster(session: GameSession, club: Club, profileId: string): WorldPlayer[] {
  const profile = getClubProfile(profileId, club.tier);
  const rng = makeRng(hashString(`${session.id}:club-runtime:${club.id}:${session.player.year ?? 1}`));
  const availableRoles = [...ROLES];
  const roster: WorldPlayer[] = [];
  const opening = session.worldClubs?.historyEdition && session.player.year === 1
    ? leagueHistoryFor(session.worldClubs.historyEdition).openingLineups.get(profileId) : undefined;
  for (let i = 0; i < 5; i++) {
    const role = weightedPick(availableRoles, profile.roleBias, rng);
    const archetype = playerArchetypeFor(role, club, rng);
    availableRoles.splice(availableRoles.indexOf(role), 1);
    roster.push({
      id: `${club.id}:starter-${i + 1}`,
      name: randomName(club, i, rng),
      region: club.region,
      age: randomAge(club.tier, rng),
      clubId: club.id,
      role,
      status: 'starter',
      archetype,
      stats: randomStats(club.tier, rng),
      form: 0,
      reputation: reputationFor(club, archetype, rng),
      traits: pickTraits(role, profile.traitBias, rng),
      personality: weightedPick(PERSONALITIES, profile.personalityBias, rng),
      joinedRound: Math.max(0, (session.player.round ?? 0) - Math.floor(rng() * 24)),
      internalChemistry: 40 + Math.floor(rng() * 25),
    });
    // Keep the seeded skill, personality and role draws for every slot.
    // A historic star is well known, but can still have a poor season.
    const veteran = opening?.[i];
    if (veteran) {
      const member = roster[i]!;
      member.name = veteran.name;
      member.region = veteran.region ?? club.region;
      member.age = veteran.age;
      if (i === 0 && club.tier === 'top') {
        member.reputation = Math.max(85, member.reputation);
        member.archetype = 'superstar';
      }
    }
  }
  return roster;
}

export function createClubRuntimeState(session: GameSession, clubId: string, replacement?: Club): ClubRuntimeState {
  const club = replacement ?? getClub(clubId);
  if (!club) throw new Error(`未知俱乐部: ${clubId}`);
  const profileId = replacement ? clubId + '@' + session.player.year : clubId;
  const profile = getClubProfile(profileId, club.tier, clubArchetype(club));
  const baseline = styleBaseline(profile.rosterStyle);
  const identityBaseline = applyIdentityToBaseline(baseline, club);
  const display = rivalDisplayIdentity(session, club);
  return withVrsScore({
    ...(session.player.legacySeasons && { legacySeasons: session.player.legacySeasons }),
    clubId,
    tier: club.tier,
    ...display,
    business: club.isRival ? undefined : initialBusiness(club),
    baselineVrsScore: baselineVrsScore(session, club) + heritageVrsBonus(club),
    fullRoster: generateFullRoster(session, {
      ...club,
      tag: display.displayTag ?? club.tag,
      region: display.displayRegion ?? club.region,
    }, profileId),
    ...identityBaseline,
    seasonPoints: 0,
    seasonRecord: { events: 0, wins: 0, titles: 0, majorTitles: 0 },
    vrsScore: 0,
    qualificationState: {
      eligibleTiers: eligibleTiersForClub(club.tier),
      openQualifierTickets: [],
    },
    activeStorylines: [],
    recentResults: [],
    pendingStoryFlags: [],
    updatedRound: session.player.round ?? 0,
  });
}

function unique(ids: string[]): string[] {
  return [...new Set(ids)];
}

function removeId(ids: string[], clubId: string): string[] {
  return ids.filter((id) => id !== clubId);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function addUnique<T>(items: T[], item: T): T[] {
  return items.includes(item) ? items : [...items, item];
}

function pointValueForTier(tier: TournamentTier): number {
  if (tier === 'major') return 30;
  if (tier === 's-class' || tier === 's-open' || tier === 's-closed') return 20;
  if (tier === 'a') return 12;
  if (tier === 'b') return 8;
  return 4;
}

function worldTournamentResultValue(tier: TournamentTier, result: 'win' | 'deep-run' | 'early-exit' | 'loss'): number {
  const base = pointValueForTier(tier);
  if (result === 'win') return Math.max(base, Math.round(base * 1.4));
  if (result === 'deep-run') return Math.max(1, Math.round(base * 0.7));
  if (result === 'early-exit') return -Math.max(1, Math.round(base * 0.25));
  return -Math.max(1, Math.round(base * 0.4));
}

function addWeeks(year: number, week: number, offset: number): { year: number; week: number } {
  let y = year;
  let w = week + offset;
  while (w > WEEKS_PER_YEAR) {
    y += 1;
    w -= WEEKS_PER_YEAR;
  }
  return { year: y, week: w };
}

function tournamentSignupWeek(tournament: Tournament): number | null {
  if (tournament.signupWeeks === 'always') return null;
  return tournament.signupWeeks[0] ?? null;
}

function tournamentResultDate(tournament: Tournament, year: number): { year: number; week: number } | null {
  const signupWeek = tournamentSignupWeek(tournament);
  if (!signupWeek) return null;
  return addWeeks(year, signupWeek, resultWeekOffset(tournament));
}

function tournamentSnapshotId(tournament: Tournament, resultYear: number, resultWeek: number): string {
  return `${tournament.id}:${resultYear}:${resultWeek}`;
}

export function computeClubVrsScore(
  club: Pick<
    ClubRuntimeState,
    'baselineVrsScore' | 'seasonPoints' | 'currentForm' | 'clubTrust' | 'internalChemistry' | 'rosterStability' | 'qualificationState' | 'activeStorylines' | 'recentResults'
  >,
): number {
  const recentResultBonus = club.recentResults.slice(0, 4).reduce((sum, result) => {
    if (result.result === 'win') return sum + 6;
    if (result.result === 'deep-run') return sum + 4;
    if (result.result === 'early-exit') return sum - 4;
    return sum - 2;
  }, 0);

  const storylineBonus =
    (club.activeStorylines.includes('dark-horse-run') ? 6 : 0) +
    (club.activeStorylines.includes('system-clicking') ? 4 : 0) +
    (club.activeStorylines.includes('star-breakout') ? 3 : 0) -
    (club.activeStorylines.includes('chemistry-crisis') ? 5 : 0) -
    (club.activeStorylines.includes('fallen-giant') ? 5 : 0);

  const pathBonus = club.qualificationState.majorPathProgress
    ? (club.qualificationState.majorPathProgress === 'major-champion' ? 10 : 6)
    : 0;

  const score =
    (club.baselineVrsScore ?? 0) +
    club.seasonPoints * 1.3 +
    club.currentForm / 5 +
    (club.clubTrust - 50) / 6 +
    (club.internalChemistry - 50) / 6 +
    (club.rosterStability - 50) / 8 +
    recentResultBonus +
    storylineBonus +
    pathBonus;

  return Math.max(0, Math.round(score));
}

export function resolveClubDisplayInfo(session: GameSession, clubId: string): ClubDisplayInfo | null {
  const club = getClub(clubId);
  if (!club) return null;
  const runtime = session.worldClubs?.runtimeByClubId[clubId];
  if (runtime?.displayName && runtime.displayTag && runtime.displayRegion) {
    return {
      clubId,
      name: runtime.displayName,
      tag: runtime.displayTag,
      region: runtime.displayRegion,
      tier: runtime.tier,
    };
  }
  if (club.isRival && typeof club.rivalIndex === 'number') {
    const rival = session.player.rivals[club.rivalIndex];
    if (rival && !rival.clubId) {
      return {
        clubId,
        name: rival.name,
        tag: rival.tag,
        region: rival.region,
        tier: runtime?.tier ?? club.tier,
      };
    }
  }
  return {
    clubId,
    name: club.name,
    tag: club.tag,
    region: club.region,
    tier: runtime?.tier ?? club.tier,
  };
}

export function withVrsScore(club: ClubRuntimeState): ClubRuntimeState {
  return {
    ...club,
    vrsScore: computeClubVrsScore(club),
  };
}

export function calculateClubPower(club: ClubRuntimeState): number {
  const starters = club.fullRoster.filter((player) => player.status === 'starter');
  const roster = starters.length > 0 ? starters : club.fullRoster;
  const rosterPower = roster.length > 0
    ? roster.reduce((sum, player) => {
        const stats = applyAgeToStats({ ...player.stats, money: 0 }, player.age);
        return sum + (stats.agility + stats.intelligence + stats.mentality + stats.experience) / 4;
      }, 0) / roster.length
    : 0;
  const formModifier = club.currentForm / 10;
  const chemistryModifier = (club.internalChemistry - 50) / 12;
  const trustModifier = (club.clubTrust - 50) / 16;
  const storylineModifier =
    (club.activeStorylines.includes('dark-horse-run') ? 2 : 0) +
    (club.activeStorylines.includes('system-clicking') ? 1.5 : 0) +
    (club.activeStorylines.includes('star-breakout') ? 1 : 0) -
    (club.activeStorylines.includes('chemistry-crisis') ? 2 : 0) -
    (club.activeStorylines.includes('fallen-giant') ? 2 : 0);
  return Math.round((rosterPower + formModifier + chemistryModifier + trustModifier + storylineModifier + businessPower(club)) * 10) / 10;
}

function updateQualificationFromResult(
  club: ClubRuntimeState,
  tournament: Tournament,
  result: 'win' | 'loss' | 'deep-run' | 'early-exit',
): ClubRuntimeState {
  let qualificationState = {
    ...club.qualificationState,
    eligibleTiers: [...club.qualificationState.eligibleTiers],
    openQualifierTickets: [...club.qualificationState.openQualifierTickets],
  };
  const deep = result === 'deep-run' || result === 'win';
  if (deep && tournament.tier === 'b') {
    qualificationState.openQualifierTickets = addUnique(qualificationState.openQualifierTickets, 'a-open');
    qualificationState.eligibleTiers = addUnique(qualificationState.eligibleTiers, 'a');
  }
  if (deep && tournament.tier === 'a') {
    qualificationState.openQualifierTickets = addUnique(qualificationState.openQualifierTickets, 's-open');
    qualificationState.eligibleTiers = addUnique(qualificationState.eligibleTiers, 's-open');
  }
  if (deep && (tournament.tier === 's-open' || tournament.tier === 's-closed')) {
    qualificationState.eligibleTiers = addUnique(qualificationState.eligibleTiers, 's-class');
  }
  if (deep && tournament.tier === 'major') {
    qualificationState = {
      ...qualificationState,
      majorPathProgress: result === 'win' ? 'major-champion' : 'major-deep-run',
    };
  }
  return withVrsScore({ ...club, qualificationState });
}

export { countsAsTitle };

// Count a tournament once, after its final. Qualifiers can earn a place or
// influence form, but are not trophy wins.
export function recordTournamentStanding(
  club: ClubRuntimeState, tournament: Tournament, result: 'win' | 'deep-run' | 'early-exit',
  mvpId?: string,
): ClubRuntimeState {
  const record = club.seasonRecord;
  const title = result === 'win' && countsAsTitle(tournament);
  const fullRoster = mvpId ? club.fullRoster.map(p => p.id === mvpId && p.status === 'starter'
    ? { ...p, reputation: Math.min(100, p.reputation + (tournament.tier === 'major' ? 5 : title ? 2 : 1)) }
    : p) : club.fullRoster;
  const travel = club.business ? clubTravelExpense(club.displayRegion ?? getClub(club.clubId)?.region, tournament) : 0;
  return updateQualificationFromResult({
    ...club, fullRoster,
    ...(travel && club.business
      ? { business: { ...club.business, pendingTravel: (club.business.pendingTravel ?? 0) + travel } }
      : {}),
    seasonRecord: {
      events: (record?.events ?? 0) + 1,
      wins: (record?.wins ?? 0) + Number(result === 'win'),
      titles: (record?.titles ?? 0) + Number(title),
      majorTitles: (record?.majorTitles ?? 0) + Number(title && tournament.tier === 'major'),
    },
  }, tournament, result);
}

function applyRuntimeResult(
  club: ClubRuntimeState,
  tournament: Tournament,
  result: 'win' | 'loss' | 'deep-run' | 'early-exit',
  round: number,
  note: string,
): ClubRuntimeState {
  const positive = result === 'win' || result === 'deep-run';
  const points = positive ? pointValueForTier(tournament.tier) : -Math.floor(pointValueForTier(tournament.tier) / 3);
  let next: ClubRuntimeState = withVrsScore({
    ...club,
    currentForm: clamp(club.currentForm + (positive ? 9 : -10), -100, 100),
    clubTrust: clamp(club.clubTrust + (positive ? 2 : -3), 0, 100),
    internalChemistry: clamp(club.internalChemistry + (positive ? 2 : -2), 0, 100),
    rosterStability: clamp(club.rosterStability + (positive ? 1 : -3), 0, 100),
    seasonPoints: Math.max(0, club.seasonPoints + points),
    recentResults: [
      {
        round,
        tournamentId: tournament.id,
        tier: tournament.tier,
        result,
        note,
      },
      ...club.recentResults,
    ].slice(0, 6),
    updatedRound: round,
  });
  next = updateQualificationFromResult(next, tournament, result);
  if (next.currentForm >= 45 && next.internalChemistry >= 60) {
    next = { ...next, activeStorylines: addUnique(next.activeStorylines, 'dark-horse-run') };
  }
  if (next.clubTrust <= 25 || next.internalChemistry <= 25) {
    next = { ...next, activeStorylines: addUnique(next.activeStorylines, 'chemistry-crisis') };
  }
  return withVrsScore(next);
}

function tickRuntime(
  session: GameSession,
  club: ClubRuntimeState,
  tickRound: number,
  tickType: string,
): ClubRuntimeState {
  const profile = getClubProfile(organizationId(club), club.tier);
  const rng = makeRng(hashString(`${session.id}:club-tick:${club.clubId}:${tickRound}:${tickType}`));
  const power = calculateClubPower(club);
  let currentForm = Math.round(club.currentForm * 0.88) + Math.floor(rng() * 9) - 4;
  let clubTrust = club.clubTrust;
  let rosterStability = club.rosterStability;
  let internalChemistry = club.internalChemistry;
  if (power >= 13) currentForm += 2;
  else if (power <= 7) currentForm -= 2;

  if (profile.rosterStyle === 'chaotic') {
    rosterStability -= Math.floor(rng() * 4);
    if (currentForm < -25) clubTrust -= 1 + Math.floor(rng() * 3);
  }
  if (profile.rosterStyle === 'development') {
    internalChemistry += Math.floor(rng() * 3);
    rosterStability += Math.floor(rng() * 2);
  }
  if (profile.rosterStyle === 'tactical') {
    internalChemistry += 1;
    if (currentForm < 0) currentForm += 1;
  }
  if (profile.rosterStyle === 'firepower') {
    currentForm += Math.floor(rng() * 5) - 1;
    rosterStability -= currentForm < -30 ? 2 : 0;
  }

  let next: ClubRuntimeState = withVrsScore({
    ...club,
    currentForm: clamp(currentForm, -100, 100),
    clubTrust: clamp(clubTrust, 0, 100),
    rosterStability: clamp(rosterStability, 0, 100),
    internalChemistry: clamp(internalChemistry, 0, 100),
    seasonPoints: Math.max(0, club.seasonPoints + (currentForm > 20 ? 1 : 0) + (power >= 14 ? 1 : 0)),
    updatedRound: tickRound,
  });
  if (next.currentForm >= 45 && next.internalChemistry >= 65) {
    next = { ...next, activeStorylines: addUnique(next.activeStorylines, 'dark-horse-run') };
  }
  if (next.currentForm <= -45 && next.clubTrust <= 35) {
    next = { ...next, activeStorylines: addUnique(next.activeStorylines, 'chemistry-crisis') };
  }
  return withVrsScore(next);
}

export function applyWorldTournamentTick(session: GameSession, tickRound: number, tickType: string): GameSession {
  const pool = session.worldClubs;
  if (!pool || tickType !== 'round' || (session.player.day ?? 7) < 7) return session;
  const week = session.player.week ?? (((Math.max(1, tickRound) - 1) % WEEKS_PER_YEAR) + 1);
  const year = session.player.year ?? pool.season;
  const candidateTournaments = [
    ...(year > 1 ? buildYearTournaments(year - 1, session.player) : []),
    ...buildYearTournaments(year, session.player),
  ];
  const tournaments = candidateTournaments.filter((tournament) => {
    const tournamentYear = Number(/^y(\d+)-/.exec(tournament.id)?.[1] ?? year);
    const resultDate = tournamentResultDate(tournament, tournamentYear);
    return resultDate?.year === year && resultDate.week === week;
  });
  if (tournaments.length === 0) return session;

  let nextSession = session;
  const runtimeByClubId = { ...pool.runtimeByClubId };
  let processedTickKeysByClubId = { ...pool.processedTickKeysByClubId };
  let tournamentSnapshots = [...(pool.tournamentSnapshots ?? [])];
  let majorHistory = pool.majorHistory;
  let chronicle = pool.chronicle;
  let { annualRanking, media, reports } = pool;
  const candidateIds = unique([...pool.activeClubIds, ...pool.relevantClubIds, ...pool.staticClubIds]);
  const playerClubId = session.player.team?.clubId;

  for (const tournament of tournaments) {
    if (session.activeTournamentInstance?.tournamentId === tournament.id ||
        pool.pendingPlayoffs?.draw.tournamentId === tournament.id ||
        session.tournamentHistory?.some(entry => entry.tournamentId === tournament.id && entry.championClubId)) {
      continue;
    }
    const tournamentYear = Number(/^y(\d+)-/.exec(tournament.id)?.[1] ?? year);
    const signupWeek = tournamentSignupWeek(tournament);
    const resultDate = tournamentResultDate(tournament, tournamentYear);
    if (!signupWeek || !resultDate) continue;
    const snapshotId = tournamentSnapshotId(tournament, resultDate.year, resultDate.week);
    // A legacy calendar may already have awarded this edition on another date.
    if (tournamentSnapshots.some((snapshot) => snapshot.tournamentId === tournament.id || snapshot.id === snapshotId)) continue;
    const processedTournamentKey = `world-tournament:${snapshotId}`;
    if ((processedTickKeysByClubId.__global ?? []).includes(processedTournamentKey)) continue;

    const targetParticipantCount = tournament.tier === 'major' ? 32 : tournament.tier === 's-class' ? 16 : 12;
    const tournamentCandidateIds = tournament.tier === 'major' || tournament.tier === 's-class'
      ? unique([...candidateIds, ...CLUBS.filter((club) => !club.isRival).map((club) => club.id)])
      : candidateIds;
    // Separate invitations (VRS) from open events. In the latter, rotate
    // entrants across the calendar so a low seed can earn its way up.
    const candidates = tournamentCandidateIds.filter(id => {
      const club = getClub(id);
      return club && !club.isRival && id !== playerClubId;
    }).map(id => runtimeByClubId[id] ?? createClubRuntimeState(nextSession, id));
    const major = tournament.tier === 'major';
    const sortedCandidateIds = candidates.filter(c => !major || c.tier !== 'youth')
      .sort((a, b) => computeClubVrsScore(b) - computeClubVrsScore(a) || a.clubId.localeCompare(b.clubId))
      .map(c => c.clubId);
    const qualifiedIds = candidates
      .filter(c => c.qualificationState.eligibleTiers.includes(tournament.tier))
      .map(c => {
        const draw = makeRng(hashString(`${session.id}:entries:${tournament.id}:${c.clubId}`))();
        const score = major ? computeClubVrsScore(c) : draw * 3 + regionEntryBonus(c) + Math.min(2, c.vrsScore / 100) -
          (c.seasonRecord?.events ?? 0) * 0.65;
        return { id: c.clubId, score };
      })
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      .map(c => c.id);
    const entered = new Set<string>();
    const eligibleIds = unique([
      ...qualifiedIds,
      ...(major ? sortedCandidateIds : tournament.tier === 's-class' ? sortedCandidateIds.filter(id => candidates.some(c => c.clubId === id && (c.tier === 'top' || c.tier === 'pro'))) : []),
    ]).filter(id => {
      const family = academyParentId(id) ?? id;
      if (entered.has(family)) return false;
      entered.add(family);
      return true;
    }).slice(0, targetParticipantCount);
    if (eligibleIds.length < 2) continue;

    const eligibleIdSet = new Set(eligibleIds);
    const fieldSession: GameSession = {
      ...nextSession,
      player: {
        ...nextSession.player,
        team: null,
      },
      worldClubs: {
        ...pool,
        activeClubIds: pool.activeClubIds.filter((clubId) => eligibleIdSet.has(clubId)),
        relevantClubIds: pool.relevantClubIds.filter((clubId) => eligibleIdSet.has(clubId)),
        staticClubIds: eligibleIds,
        runtimeByClubId,
      },
    };
    const completedInstance = completeTournamentInstance(createTournamentInstance(fieldSession, tournament), false);
    const finalMatch = completedInstance.stages.at(-1)?.matches[0];
    const instanceChampionClubId = completedInstance.awards?.championClubId ?? finalMatch?.winnerClubId;
    const instanceRunnerUpClubId = completedInstance.awards?.runnerUpClubId ??
      (finalMatch ? (finalMatch.winnerClubId === finalMatch.teamAClubId ? finalMatch.teamBClubId : finalMatch.teamAClubId) : undefined);
    if (!instanceChampionClubId || !instanceRunnerUpClubId || !finalMatch?.score) continue;

    const participants = completedInstance.teams.map((team): WorldTournamentParticipant => {
      const runtime = runtimeByClubId[team.clubId] ?? createClubRuntimeState(nextSession, team.clubId);
      const vrsScore = computeClubVrsScore(runtime);
      const power = calculateClubPower(runtime);
      return {
        clubId: team.clubId,
        seed: team.seed,
        vrsScore,
        power,
        form: runtime.currentForm,
      };
    });
    const champion = participants.find((participant) => participant.clubId === instanceChampionClubId);
    const runnerUp = participants.find((participant) => participant.clubId === instanceRunnerUpClubId);
    if (!champion || !runnerUp) continue;
    const darkHorse = champion.seed > Math.ceil(participants.length / 2) ? champion : undefined;
    const upset = champion.seed > runnerUp.seed + 4 ? runnerUp : undefined;

    const mvpId = completedInstance.awards?.winnerMvp?.playerId;
    const mvp = completedInstance.teamRosters?.[champion.clubId]?.find(p => p.id === mvpId && p.status === 'starter');
    const placements = new Map(completedInstance.teams.map(team => [team.clubId, team.finalPlacement]));
    for (const participant of participants) {
      const runtime = runtimeByClubId[participant.clubId] ?? createClubRuntimeState(nextSession, participant.clubId);
      const result: 'win' | 'deep-run' | 'early-exit' =
        participant.clubId === champion.clubId ? 'win' :
        participant.clubId === runnerUp.clubId || (placements.get(participant.clubId) ?? 99) <= 4 ? 'deep-run' :
        'early-exit';
      const points = worldTournamentResultValue(tournament.tier, result);
      const positive = result !== 'early-exit';
      runtimeByClubId[participant.clubId] = recordTournamentStanding({
        ...runtime,
        seasonPoints: Math.max(0, runtime.seasonPoints + points),
        currentForm: clamp(runtime.currentForm + (positive ? 5 : -4), -100, 100),
        internalChemistry: clamp(runtime.internalChemistry + (positive ? 1 : -1), 0, 100),
        recentResults: [
          {
            round: tickRound,
            tournamentId: tournament.id,
            tier: tournament.tier,
            result,
            note: `${tournament.displayName} 世界赛程抽象结果`,
          },
          ...runtime.recentResults,
        ].slice(0, 6),
        updatedRound: tickRound,
      }, tournament, result, participant.clubId === champion.clubId ? mvp?.id : undefined);
    }
    const snapshot: WorldTournamentSnapshot = {
      id: snapshotId,
      tournamentInstanceId: `${tournament.id}:world:${tournamentYear}`,
      tournamentId: tournament.id,
      tournamentName: tournament.displayName,
      tier: tournament.tier,
      year: tournamentYear,
      signupWeek,
      resultYear: resultDate.year,
      resultWeek: resultDate.week,
      round: tickRound,
      participants,
      standout: mvp && {
        id: mvp.id, name: mvp.name, age: mvp.age, role: mvp.role,
        clubId: champion.clubId, clubName: runtimeByClubId[champion.clubId]?.displayName ?? getClub(champion.clubId)!.name,
      },
      championClubId: champion.clubId,
      runnerUpClubId: runnerUp.clubId,
      darkHorseClubId: darkHorse?.clubId,
      upsetClubId: upset?.clubId,
      finalScore: finalMatch.score,
      winnerMvp: completedInstance.awards?.winnerMvp,
      loserMvp: completedInstance.awards?.loserMvp,
      createdAt: new Date(0).toISOString(),
    };
    const results = { ...pool, runtimeByClubId, chronicle, annualRanking, media, reports };
    ({ chronicle, annualRanking, media, reports } = coverTournament(results, completedInstance, tournament, session.player));
    if (major && completedInstance.awards) {
      majorHistory = rememberMajor(majorHistory, tournament.id, resultDate.year, completedInstance.awards);
    }
    tournamentSnapshots = [snapshot, ...tournamentSnapshots].slice(0, 48);
    processedTickKeysByClubId = {
      ...processedTickKeysByClubId,
      __global: [...(processedTickKeysByClubId.__global ?? []), processedTournamentKey].slice(-96),
    };
  }

  return {
    ...nextSession,
    worldClubs: {
      ...pool,
      runtimeByClubId,
      processedTickKeysByClubId,
      tournamentSnapshots,
      majorHistory,
      chronicle,
      annualRanking,
      media,
      reports,
    },
  };
}

function pickOpponentClubId(session: GameSession, tournament: Tournament): string | null {
  const pool = session.worldClubs;
  if (!pool) return null;
  const playerClubId = session.player.team?.clubId;
  const candidates = [...pool.activeClubIds, ...pool.relevantClubIds, ...pool.staticClubIds]
    .filter((id) => id !== playerClubId)
    .filter((id) => {
      const runtime = pool.runtimeByClubId[id];
      if (runtime) return runtime.qualificationState.eligibleTiers.includes(tournament.tier);
      const club = getClub(id);
      return club ? eligibleTiersForClub(club.tier).includes(tournament.tier) : false;
    });
  if (candidates.length === 0) return null;
  const rng = makeRng(hashString(`${session.id}:opponent:${tournament.id}:${session.player.round}`));
  const weightedCandidates = candidates.map((clubId) => {
    const runtime = pool.runtimeByClubId[clubId] ?? createClubRuntimeState(session, clubId);
    const power = calculateClubPower(runtime);
    const weight = Math.max(1, power + (runtime.qualificationState.eligibleTiers.includes(tournament.tier) ? 2 : 0));
    return { clubId, weight };
  });
  const total = weightedCandidates.reduce((sum, item) => sum + item.weight, 0);
  let roll = rng() * total;
  for (const item of weightedCandidates) {
    roll -= item.weight;
    if (roll <= 0) return item.clubId;
  }
  return weightedCandidates[weightedCandidates.length - 1]!.clubId;
}

export function assignPendingMatchOpponent(
  session: GameSession,
  pendingMatch: PendingMatch,
): { session: GameSession; pendingMatch: PendingMatch } {
  const draw = session.activeTournamentInstance;
  const fixture = draw && draw.id === pendingMatch.tournamentInstanceId && draw.format === 'gsl'
    ? draw.stages[pendingMatch.stageIndex]?.matches.find(m => m.playerMatch && !m.completed) : undefined;
  const scheduled = fixture && (fixture.teamAClubId === draw?.playerTeamClubId ? fixture.teamBClubId : fixture.teamAClubId);
  if (fixture) pendingMatch = {
    ...pendingMatch, groupRound: fixture.groupRound ?? 'knockout',
    opponent: pendingMatch.opponent?.clubId === scheduled ? pendingMatch.opponent : undefined,
  };
  if (pendingMatch.opponent) return { session, pendingMatch: withRivalryNotice(session, pendingMatch) };
  const tournament = getTournamentForPending(pendingMatch);
  if (!tournament) return { session, pendingMatch };
  let nextSession = ensureWorldClubPool(session);
  const instanceOpponent = pendingMatch.tournamentInstanceId === session.activeTournamentInstance?.id
    ? session.activeTournamentInstance?.playerPath?.find((path) => path.stageIndex === pendingMatch.stageIndex)?.opponentClubId
    : undefined;
  const opponentClubId = scheduled ?? instanceOpponent ?? pickOpponentClubId(nextSession, tournament);
  if (!opponentClubId) return { session: nextSession, pendingMatch };
  nextSession = activateClubRuntime(nextSession, opponentClubId, 'pending-match-opponent');
  const runtime = nextSession.worldClubs!.runtimeByClubId[opponentClubId]!;
  const display = resolveClubDisplayInfo(nextSession, opponentClubId);
  if (!display) return { session: nextSession, pendingMatch };
  return {
    session: nextSession,
    pendingMatch: withRivalryNotice(nextSession, {
      ...pendingMatch,
      opponent: {
        clubId: opponentClubId,
        name: display.name,
        tag: display.tag,
        region: display.region,
        tier: display.tier,
        vrsScore: computeClubVrsScore(runtime),
        power: calculateClubPower(runtime),
        form: runtime.currentForm,
      },
    }),
  };
}

function withRivalryNotice(session: GameSession, pendingMatch: PendingMatch): PendingMatch {
  const link = currentRivalry({ activeTournamentInstance: session.activeTournamentInstance, worldClubs: session.worldClubs, player: { ...session.player, pendingMatch } });
  const rivalry = link ? clashText(link) : undefined;
  return pendingMatch.rivalry === rivalry ? pendingMatch : { ...pendingMatch, rivalry };
}

function getTournamentForPending(pendingMatch: PendingMatch): Tournament | undefined {
  return pendingMatch.tournamentId ? (getTournament(pendingMatch.tournamentId) ?? undefined) : undefined;
}

export function ensureWorldClubPool(session: GameSession): GameSession {
  if (session.worldClubs && session.worldClubsVersion === WORLD_CLUBS_VERSION) return session;
  const currentClubId = session.player.team?.clubId;
  const clubIds = CLUBS.filter((club) => !club.isRival).map((club) => club.id);
  const activeClubIds = unique([
    ...(currentClubId ? [currentClubId] : []),
  ]);
  const relevantClubIds = clubIds
    .filter((id) => id !== currentClubId)
    .filter((id) => {
      const club = getClub(id);
      if (!club) return false;
      const stageOrder = ['rookie', 'youth', 'second', 'pro', 'retired'];
      return stageOrder.indexOf(session.player.stage) >= stageOrder.indexOf(club.requiredStage);
    });
  const staticClubIds = clubIds.filter((id) => !activeClubIds.includes(id) && !relevantClubIds.includes(id));
  return {
    ...session,
    worldClubsVersion: WORLD_CLUBS_VERSION,
    worldClubs: {
      season: session.player.year ?? 1,
      activeClubIds,
      relevantClubIds,
      staticClubIds,
      runtimeByClubId: {},
      processedTickKeysByClubId: {},
    },
  };
}

export function activateClubRuntime(session: GameSession, clubId: string, _reason: string): GameSession {
  let nextSession = ensureWorldClubPool(session);
  const pool = nextSession.worldClubs!;
  const existing = pool.runtimeByClubId[clubId] ?? createClubRuntimeState(nextSession, clubId);
  // Avoid drawing trial players for every temporary preview in a bracket sort.
  const runtime = syncClubTraining(existing.academy ? existing : fillAcademy(existing, session.id, pool.season), session.player);
  const activeClubIds = unique([clubId, ...removeId(pool.activeClubIds, clubId)]);
  const relevantClubIds = removeId(pool.relevantClubIds, clubId);
  const staticClubIds = removeId(pool.staticClubIds, clubId);
  nextSession = {
    ...nextSession,
    worldClubs: {
      ...pool,
      activeClubIds,
      relevantClubIds,
      staticClubIds,
      runtimeByClubId: {
        ...pool.runtimeByClubId,
        [clubId]: runtime,
      },
      processedTickKeysByClubId: {
        ...pool.processedTickKeysByClubId,
        [clubId]: pool.processedTickKeysByClubId[clubId] ?? [],
      },
    },
  };
  return nextSession;
}

export function previewClubRuntime(session: GameSession, clubId: string): ClubRuntimeState {
  const existing = session.worldClubs?.runtimeByClubId[clubId];
  return existing ?? createClubRuntimeState(session, clubId);
}

function rolloverWorldClubSeason(session: GameSession, tickRound: number): GameSession {
  const pool = session.worldClubs;
  const currentSeason = session.player.year ?? pool?.season ?? 1;
  if (!pool || currentSeason <= pool.season) return session;

  let runtimeByClubId = { ...pool.runtimeByClubId };
  const darkHorseClubIds: string[] = [];
  const fallenClubIds: string[] = [];
  const promotedClubIds: string[] = [];
  const majorNewFaceClubIds: string[] = [];
  let teamReplacements = new Map<string, WorldPlayer>();
  const academyMoves: TransferRecord[] = [];
  const teams = Object.values(pool.runtimeByClubId);
  const changes = divisionChanges(teams, session.player.team?.clubId);
  // A save opened mid-season can predate the counters. Only recover finals
  // still present in its history. Never assign a winner for an interrupted cup.
  const legacy = new Map<string, { titles: number; majorTitles: number }>();
  if (teams.some(c => !c.seasonRecord)) {
    const finals = new Map<string, string>();
    for (const event of pool.tournamentSnapshots ?? []) {
      if (event.resultYear === pool.season) finals.set(event.tournamentId, event.championClubId);
    }
    for (const event of session.tournamentHistory ?? []) {
      if ((event.resultYear ?? event.season) === pool.season && event.championClubId) finals.set(event.tournamentId, event.championClubId);
    }
    for (const [id, winner] of finals) {
      const tournament = getTournament(id);
      if (!tournament || !countsAsTitle(tournament)) continue;
      const record = legacy.get(winner) ?? { titles: 0, majorTitles: 0 };
      record.titles++;
      if (tournament.tier === 'major') record.majorTitles++;
      legacy.set(winner, record);
    }
  }
  const clubTable = teams.filter(c => !getClub(c.clubId)?.isRival).map(c => ({
    clubId: c.clubId, orgId: organizationId(c), name: c.displayName ?? getClub(c.clubId)?.name ?? c.clubId, tier: c.tier,
    points: c.seasonPoints, vrs: computeClubVrsScore(c), power: calculateClubPower(c),
    titles: c.seasonRecord?.titles ?? legacy.get(c.clubId)?.titles ?? 0,
    majorTitles: c.seasonRecord?.majorTitles ?? legacy.get(c.clubId)?.majorTitles ?? 0,
  })).sort((a, b) => b.vrs - a.vrs);

  const accounts = settleClubBusiness(session, tickRound);
  const annualRanking = finalizeAnnualRanking(pool, session.id);
  runtimeByClubId = accounts.runtimeByClubId;
  const closed = new Set(accounts.closedIds);
  if (closed.size) {
    session = { ...session, player: { ...session.player } };
    if (session.player.team && closed.has(session.player.team.clubId)) {
      session.player = releaseFromClub(session, '俱乐部解散，合同终止，恢复自由身');
    }
    if (session.player.pendingDeparture?.destClubId && closed.has(session.player.pendingDeparture.destClubId)) {
      session.player.pendingDeparture = undefined;
    }
    session.transferRumors = session.transferRumors?.filter(r => !closed.has(r.toClubId) && !closed.has(r.fromClubId));
  }
  for (const [clubId, runtime] of Object.entries(accounts.runtimeByClubId)) {
    if (closed.has(clubId)) continue;
    const managed = clubId === session.player.team?.clubId;
    const trained = developClubRoster(syncClubTraining(runtime, session.player), session.id, currentSeason, managed);
    const { club, replacements } = retireVeterans(trained, session.id, currentSeason);
    if (managed) teamReplacements = replacements;
    for (const [index, previous] of runtime.fullRoster.entries()) {
      const member = club.fullRoster[index];
      if (!member || member.id === previous.id || member.status !== 'starter' || getClub(clubId)?.isRival) continue;
      const base = { season: currentSeason, fromClubId: clubId, toClubId: clubId };
      const name = club.displayName ?? getClub(clubId)?.name ?? clubId;
      if (!replacements.has(previous.id)) {
        academyMoves.push({
          ...base, id: `bench:${currentSeason}:${previous.id}`, playerId: previous.id,
          type: 'benching', summary: `${name} 的 ${previous.name} 让出首发席位。`,
        });
      }
      academyMoves.push({
        ...base, id: `academy:${currentSeason}:${member.id}`, playerId: member.id,
        type: 'prospect-promotion',
        summary: `${name} 提拔 ${member.age} 岁的 ${member.name}，接替${replacements.has(previous.id) ? '退役的' : ''}${previous.name} 担任 ${member.role}。`,
      });
    }
    let next: ClubRuntimeState = {
      ...club,
      // A club the player left must not reuse its old baseline on a future signing.
      seasonGoal: clubId === session.player.team?.clubId ? runtime.seasonGoal : undefined,
    };
    // A slump or a breakout describes a season, not the entire career.
    next.activeStorylines = next.activeStorylines.filter(flag =>
      !['fallen-giant', 'dark-horse-run', 'promoted-after-breakout-season'].includes(flag) &&
      !(flag === 'chemistry-crisis' && next.internalChemistry >= 45 && next.clubTrust >= 40));
    const darkHorse = next.seasonPoints >= 24 && next.currentForm >= 20;
    const ranked = changes && !managed;
    const promoted = ranked ? changes.up.has(clubId) :
      next.seasonPoints >= 36 && next.currentForm >= 25 && next.tier !== 'top';
    const fallen = ranked ? changes.down.has(clubId) :
      next.seasonPoints <= 6 && next.currentForm <= -35 && next.tier !== 'youth';

    if (darkHorse) {
      darkHorseClubIds.push(clubId);
      next = { ...next, activeStorylines: addUnique(next.activeStorylines, 'dark-horse-run') };
    }
    if (promoted && (!academyParentId(clubId) || next.tier === 'youth')) {
      const promotedTier = adjacentTier(next.tier, 1);
      const change = createTierChange(next.tier, promotedTier, pool.season, tickRound);
      promotedClubIds.push(clubId);
      next = adjustClubRosterForTierChange({
        ...next,
        tier: promotedTier,
        qualificationState: {
          ...next.qualificationState,
          eligibleTiers: eligibleTiersForClub(promotedTier),
        },
        activeStorylines: addUnique(next.activeStorylines ?? [], 'promoted-after-breakout-season'),
        pendingStoryFlags: addUnique(next.pendingStoryFlags ?? [], 'promoted-after-breakout-season'),
        lastTierChange: change,
      }, change.direction);
    }
    if (fallen && (next.tier !== 'semi-pro' || academyParentId(clubId))) {
      const fallenTier = adjacentTier(next.tier, -1);
      const change = createTierChange(next.tier, fallenTier, pool.season, tickRound);
      fallenClubIds.push(clubId);
      next = adjustClubRosterForTierChange({
        ...next,
        tier: fallenTier,
        qualificationState: {
          ...next.qualificationState,
          eligibleTiers: eligibleTiersForClub(fallenTier),
        },
        activeStorylines: addUnique(next.activeStorylines ?? [], 'fallen-giant'),
        pendingStoryFlags: addUnique(next.pendingStoryFlags ?? [], 'fallen-giant'),
        lastTierChange: change,
      }, change.direction);
    }
    if (next.qualificationState.majorPathProgress &&
        !pool.seasonSummaries?.some(s => s.season >= (next.business?.foundedSeason ?? 1) && s.majorNewFaceClubIds.includes(clubId))) {
      majorNewFaceClubIds.push(clubId);
    }

    // Promoted clubs used to retain their original academy ranking forever.
    // Preserve form and results, adjusting only the baseline to the new division.
    if (next.lastTierChange) {
      const [min, max] = BASELINE_VRS_RANGE[next.tier];
      const club = getClub(clubId);
      const bonus = club && organizationId(next) === clubId ? heritageVrsBonus(club) : 0;
      next.baselineVrsScore = clamp(next.baselineVrsScore ?? min + bonus, min + bonus, max + bonus);
    }

    runtimeByClubId = {
      ...runtimeByClubId,
      [clubId]: withVrsScore({
        ...next,
        currentForm: clamp(next.currentForm * 0.5, -100, 100),
        seasonPoints: 0,
        seasonRecord: { events: 0, wins: 0, titles: 0, majorTitles: 0 },
        qualificationState: { eligibleTiers: eligibleTiersForClub(next.tier), openQualifierTickets: [] },
        recentResults: next.recentResults.slice(0, 3),
        updatedRound: tickRound,
      }),
    };
  }

  const summary: ClubSeasonSummary = {
    season: pool.season,
    round: tickRound,
    clubTable,
    darkHorseClubIds,
    fallenClubIds,
    promotedClubIds,
    majorNewFaceClubIds,
  };

  const stageBeforeSync = session.player.stage;
  let nextPlayer = syncPlayerTeamTierFromRuntime(session.player, runtimeByClubId);
  if (nextPlayer.team) {
    let nextPlayerTeam = nextPlayer.team;
    const teamRuntime = runtimeByClubId[nextPlayerTeam.clubId];
    if (teamRuntime) {
      if (nextPlayer.roster) {
        const roster = nextPlayer.roster.map((tm) => {
          const promoted = teamReplacements.get(tm.id);
          if (promoted) {
            const replacement = teamRuntime.fullRoster.find((p) => p.id === promoted.id) ?? promoted;
            return worldPlayerToTeammate(replacement, teamRuntime.internalChemistry);
          }
          const member = teamRuntime.fullRoster.find((p) => p.id === tm.id);
          return member ? { ...tm, stats: rosterSkills(member), growthSpent: member.growthSpent ?? tm.growthSpent } : tm;
        });
        nextPlayer = updateTeamRoster(nextPlayer, roster, session.id);
      }
      let nextTeamRuntime = { ...teamRuntime };
      const goal = [teamRuntime.seasonGoal, nextPlayerTeam.seasonGoal]
        .find((candidate) => candidate?.season === pool.season);
      if (goal) {
        // Include results from the entire recent feed before rollover trims it to three.
        const recentResults = pool.runtimeByClubId[nextPlayerTeam.clubId]!.recentResults;
        const settlement = settleSeasonGoal(
          { ...session, player: nextPlayer, worldClubs: { ...pool, runtimeByClubId } },
          { ...teamRuntime, recentResults },
          goal,
        );
        summary.playerGoal = {
          clubId: nextPlayerTeam.clubId,
          label: seasonGoalLabel(goal),
          status: settlement.status,
          progress: settlement.progress,
        };
        nextTeamRuntime = {
          ...nextTeamRuntime,
          managementPatience: clamp((teamRuntime.managementPatience ?? 60) + settlement.patienceDelta, 0, 100),
          rebuildPressure: clamp((teamRuntime.rebuildPressure ?? 0) + settlement.rebuildPressureDelta, 0, 100),
          coreStatus: settlement.coreStatus ?? nextTeamRuntime.coreStatus,
        };
        if (settlement.performanceBonus) {
          nextPlayer = { ...nextPlayer };
          const paid = applyMoneyTransaction(nextPlayer, nextPlayer.salaryTracker?.originalMonthlySalary ?? nextPlayerTeam.monthlySalary);
          recordCash(nextPlayer,'bonus',paid);
        }
        if (settlement.fameDelta || settlement.teamTrustDelta || settlement.salaryMultiplier || settlement.coreStatus) {
          const wageCeiling = TIER_SALARY_RANGE[nextPlayerTeam.tier][1];
          const raiseSalary = (salary: number) => settlement.salaryMultiplier &&
            (!nextPlayer.management?.contract || nextPlayer.management.contract.kind === 'standard')
            ? Math.min(Math.max(salary, wageCeiling), Math.max(1, Math.round(salary * settlement.salaryMultiplier)))
            : salary;
          nextPlayerTeam = {
            ...nextPlayerTeam,
            monthlySalary: raiseSalary(nextPlayerTeam.monthlySalary),
            coreStatus: settlement.coreStatus ?? nextPlayerTeam.coreStatus,
          };
          const tracker = nextPlayer.salaryTracker;
          nextPlayer = {
            ...nextPlayer,
            fame: clampFame(nextPlayer.fame + Math.min(Math.max(0,70-nextPlayer.fame),settlement.fameDelta ?? 0)),
            // A temporary bailout pay cut must not erase the raise when normal pay resumes.
            salaryTracker: tracker?.originalMonthlySalary !== undefined
              ? { ...tracker, originalMonthlySalary: raiseSalary(tracker.originalMonthlySalary) }
              : tracker,
            teamTrust: clamp(nextPlayer.teamTrust + (settlement.teamTrustDelta ?? 0), 0, 100),
            team: nextPlayerTeam,
          };
        }
      }
      const nextGoal = generateSeasonGoal(
        { ...session, player: { ...nextPlayer, year: currentSeason }, worldClubs: { ...pool, runtimeByClubId } },
        nextPlayerTeam.clubId,
        currentSeason,
      );
      nextTeamRuntime = {
        ...nextTeamRuntime,
        seasonGoal: nextGoal,
        managementPatience: nextTeamRuntime.managementPatience ?? 60,
        rebuildPressure: nextTeamRuntime.rebuildPressure ?? 0,
      };
      runtimeByClubId = {
        ...runtimeByClubId,
        [nextPlayerTeam.clubId]: withVrsScore(nextTeamRuntime),
      };
      nextPlayerTeam = {
        ...nextPlayerTeam,
        seasonGoal: nextGoal,
        managementPatience: nextTeamRuntime.managementPatience,
        rebuildPressure: nextTeamRuntime.rebuildPressure,
        coreStatus: nextTeamRuntime.coreStatus,
      };
      nextPlayer = {
        ...nextPlayer,
        team: nextPlayerTeam,
      };
    }
  }
  const syncedStage = nextPlayer.stage;
  const newsItems = [...(session.weeklyNews ?? [])];
  for (const [id, replacement] of teamReplacements) {
    const veteran = session.player.roster?.find((tm) => tm.id === id);
    if (!veteran) continue;
    newsItems.push(buildStageNewsItem(
      `teammate-retired:${currentSeason}:${id}`,
      `${veteran.name} 宣布退役`,
      `${veteran.name} 结束了职业生涯。教练组提拔了 ${replacement.age} 岁的 ${replacement.name} 接替 ${replacement.role} 位置。`,
      nextPlayer,
    ));
  }
  const stageSyncNews = syncedStage !== stageBeforeSync && stageIndex(syncedStage) > stageIndex(stageBeforeSync)
    ? buildStageNewsItem(
      `stage-floor-sync:${pool.season}:${tickRound}:${syncedStage}`,
      '个人身份同步抬升',
      `战队升入更高生态位，你的个人身份由 ${stageLabel(stageBeforeSync)} 同步抬升至 ${stageLabel(syncedStage)}。`,
      nextPlayer,
    )
    : null;

  const pressureEvaluation = evaluateStagePressure(
    { ...session, player: nextPlayer },
    nextPlayer,
    { resultSeason: pool.season, stateSeason: currentSeason },
  );
  nextPlayer = {
    ...nextPlayer,
    stagePressure: pressureEvaluation.pressure,
    seasonInjuryRestWeeks: 0,
  };
  if (pressureEvaluation.demoted && pressureEvaluation.demotionTo) {
    const beforeStage = nextPlayer.stage;
    nextPlayer = {
      ...nextPlayer,
      stage: pressureEvaluation.demotionTo,
      promotionPending: null,
      promotionCooldown: Math.max(nextPlayer.promotionCooldown ?? 0, tickRound + PROMOTION_RETRY_ROUNDS),
      stagePressure: {
        level: 'none',
        season: currentSeason,
        score: 0,
        reasons: [],
        evaluatedRound: tickRound,
      },
      seasonInjuryRestWeeks: 0,
    };
    const id = `stage-demotion:${pool.season}:${tickRound}:${beforeStage}:${pressureEvaluation.demotionTo}`;
    newsItems.push(buildStageNewsItem(
      id,
      '职业身份下滑',
      `赛季结算后，市场价值受损，你的个人身份由 ${stageLabel(beforeStage)} 回落至 ${stageLabel(pressureEvaluation.demotionTo)}。原因：${pressureEvaluation.reason ?? '赛季压力过高'}。`,
      nextPlayer,
    ));
  } else if (pressureEvaluation.pressure.level !== 'none') {
    const id = `stage-pressure:${pool.season}:${tickRound}:${pressureEvaluation.pressure.level}`;
    newsItems.push(buildStageNewsItem(
      id,
      pressureEvaluation.pressure.level === 'at_risk' ? '职业身份高危' : '职业身份受压',
      `赛季结算后，你的职业身份压力为 ${pressureEvaluation.pressure.score} 分。原因：${pressureEvaluation.pressure.reasons.join('；')}。`,
      nextPlayer,
    ));
  }
  if (stageSyncNews && stageIndex(nextPlayer.stage) >= stageIndex(syncedStage)) {
    newsItems.push(stageSyncNews);
  }

  const settledSession: GameSession = {
    ...session,
    player: nextPlayer,
    weeklyNews: newsItems,
    worldClubs: {
      ...pool,
      season: currentSeason,
      annualRanking,
      league: accounts.league,
      runtimeByClubId,
      seasonSummaries: [summary, ...(pool.seasonSummaries ?? [])].slice(0, 24),
    },
  };
  let afterWindow = runTransferWindow(settledSession, currentSeason, pool);
  if (academyMoves.length) {
    const transfers = afterWindow.transferHistory ?? [];
    afterWindow.transferHistory = [
      ...transfers.filter(t => t.season === currentSeason), ...academyMoves,
      ...transfers.filter(t => t.season !== currentSeason),
    ].slice(0, TRANSFER_HISTORY_LIMIT);
  }
  afterWindow = settlePlayerMarket(afterWindow, pool, currentSeason, accounts.released);
  afterWindow.worldClubs = marketRivalries(afterWindow.worldClubs!);
  const list = annualRanking?.history[0];
  if (list?.season === pool.season) afterWindow = publishAnnualRanking(afterWindow, list);
  const clubs = Object.values(afterWindow.worldClubs!.runtimeByClubId);
  const candidates = clubs.filter(club => !getClub(club.clubId)?.isRival).flatMap(club => club.academy ?? []);
  const prospect = [...candidates].sort((a, b) => scoutScore(b, currentSeason, nextPlayer) - scoutScore(a, currentSeason, nextPlayer))[0];
  const club = prospect && resolveClubDisplayInfo(afterWindow, prospect.clubId);
  if (!prospect || !club) return publishClubBulletins(afterWindow, accounts.bulletins);
  const report = buildStageNewsItem(
    `academy-scout:${currentSeason}:${prospect.id}`,
    `球探报告 · ${club.name}`,
    `${prospect.name}，${prospect.age} 岁，${prospect.role}。${prospect.scoutingNote}`,
    nextPlayer,
  );
  return publishClubBulletins({ ...afterWindow, weeklyNews: [...(afterWindow.weeklyNews ?? []), report] }, accounts.bulletins);
}

// Finish the saved week's social feed and any binding commitments before
// retiring legacy opponent slots. Never simulate those placeholders again.
function retireLegacySlots(session: GameSession): GameSession {
  const pool = session.worldClubs;
  if (!pool) return session;
  const legacy = (id: string) => id.startsWith('club-rival-');
  const lists = [pool.activeClubIds, pool.relevantClubIds, pool.staticClubIds];
  if (!lists.some(ids => ids.some(legacy))) return session;
  const keep = new Set([session.player.team?.clubId, session.player.pendingOffer?.clubId,
    session.player.pendingApplication?.clubId, session.player.pendingMatch?.opponent?.clubId,
    ...(session.activeTournamentInstance?.teams.map(t => t.clubId) ?? [])]);
  const obsolete = new Set(lists.flat().filter(id => legacy(id) && !keep.has(id)));
  if (!obsolete.size) return session;
  const runtimeByClubId = { ...pool.runtimeByClubId };
  const processedTickKeysByClubId = { ...pool.processedTickKeysByClubId };
  for (const id of obsolete) {
    delete runtimeByClubId[id];
    delete processedTickKeysByClubId[id];
  }
  const registered = (id: string) => !obsolete.has(id);
  const worldClubs = { ...pool, runtimeByClubId, processedTickKeysByClubId,
    activeClubIds: pool.activeClubIds.filter(registered), relevantClubIds: pool.relevantClubIds.filter(registered),
    staticClubIds: pool.staticClubIds.filter(registered) };
  return { ...session, worldClubs, player: { ...session.player, rivals: rivalsFor(worldClubs,session.player) } };
}

export function tickWorldClubRuntimes(session: GameSession, tickRound: number, tickType = 'round'): GameSession {
  const settled = tickType === 'round' ? settlePendingPlayoffs(session,tickRound) : session;
  const advanced = advanceLeague(retireLegacySlots(settled), tickRound, tickType);
  const world = tickType === 'round' ? tickRankingDiscussion(tickLeagueMedia(advanced)) : advanced;
  if (!world.worldClubs?.chronicle) return world;
  return { ...world, player: { ...world.player, rivals: rivalsFor(world.worldClubs,world.player) } };
}

function advanceLeague(
  session: GameSession,
  tickRound: number,
  tickType = 'round',
): GameSession {
  let nextSession = ensureWorldClubPool(session);
  nextSession = rolloverWorldClubSeason(nextSession, tickRound);
  const press = previewClubBusiness(nextSession, tickRound);
  if (press.league !== nextSession.worldClubs!.league) {
    nextSession = { ...nextSession, worldClubs: { ...nextSession.worldClubs!, league: press.league } };
  }
  nextSession = publishClubBulletins(nextSession, press.bulletins);
  if (tickType === 'round' && tickRound % 4 !== 0) {
    return applyWorldTournamentTick(nextSession, tickRound, tickType);
  }
  const pool = nextSession.worldClubs!;
  const tickIds = unique([...pool.activeClubIds, ...pool.relevantClubIds, ...pool.staticClubIds])
    .filter(id => getClub(id)).sort();
  const runtimeByClubId = { ...pool.runtimeByClubId };
  const processedTickKeysByClubId = { ...pool.processedTickKeysByClubId };
  const tickKey = `${tickType}:${tickRound}`;
  for (const clubId of tickIds) {
    const processed = processedTickKeysByClubId[clubId] ?? [];
    if (processed.includes(tickKey)) continue;
    const runtime = runtimeByClubId[clubId] ?? createClubRuntimeState(nextSession, clubId);
    const ready = runtime.academy ? runtime : fillAcademy(runtime, nextSession.id, pool.season);
    runtimeByClubId[clubId] = tickRuntime(nextSession, ready, tickRound, tickType);
    processedTickKeysByClubId[clubId] = [...processed, tickKey].slice(-16);
  }

  const tickedSession = {
    ...nextSession,
    worldClubs: {
      ...pool,
      runtimeByClubId,
      processedTickKeysByClubId,
      lastGlobalTickRound: tickRound,
    },
  };
  return applyWorldTournamentTick(tickedSession, tickRound, tickType);
}

export function recordWorldTournamentResult(
  session: GameSession,
  tournament: Tournament,
  playerWon: boolean,
  isFinalStage: boolean,
  opponentClubId?: string,
): GameSession {
  let nextSession = ensureWorldClubPool(session);
  const round = nextSession.player.round ?? 0;
  const playerClubId = nextSession.player.team?.clubId;

  if (playerClubId) {
    nextSession = activateClubRuntime(nextSession, playerClubId, 'player-tournament-result');
    const pool = nextSession.worldClubs!;
    const runtime = pool.runtimeByClubId[playerClubId]!;
    const result = playerWon ? (isFinalStage ? 'win' : 'deep-run') : 'early-exit';
    const goal = runtime.seasonGoal ?? nextSession.player.team?.seasonGoal;
    const credited = playerWon && goal?.type === 'develop-rookie'
      ? {
          ...runtime,
          fullRoster: runtime.fullRoster.map((player) => player.status === 'starter' && isRookie(player)
            ? { ...player, reputation: clamp((player.reputation ?? 0) + 1, 0, 100) }
            : player),
        }
      : runtime;
    nextSession = {
      ...nextSession,
      worldClubs: {
        ...pool,
        runtimeByClubId: {
          ...pool.runtimeByClubId,
          [playerClubId]: applyRuntimeResult(
            credited,
            tournament,
            result,
            round,
            playerWon ? `${tournament.displayName} 打出胜场` : `${tournament.displayName} 出局`,
          ),
        },
      },
    };
  }

  const resolvedOpponentClubId = opponentClubId ?? pickOpponentClubId(nextSession, tournament);
  if (!resolvedOpponentClubId) return nextSession;
  nextSession = activateClubRuntime(nextSession, resolvedOpponentClubId, 'recent-opponent');
  const pool = nextSession.worldClubs!;
  const opponentRuntime = pool.runtimeByClubId[resolvedOpponentClubId]!;
  const opponentResult = playerWon ? 'early-exit' : 'deep-run';
  return {
    ...nextSession,
    worldClubs: {
      ...pool,
      runtimeByClubId: {
        ...pool.runtimeByClubId,
        [resolvedOpponentClubId]: applyRuntimeResult(
          opponentRuntime,
          tournament,
          opponentResult,
          round,
          playerWon ? `被玩家队伍在 ${tournament.displayName} 击败` : `在 ${tournament.displayName} 淘汰玩家队伍`,
        ),
      },
    },
  };
}
