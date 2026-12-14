import type { ClubRuntimeState, GameSession, Player, Teammate, TeammateRole, WorldPlayer } from '../types.js';
import { CLUBS, getClub } from '../data/clubs.js';
import { clubArchetype } from '../data/clubIdentity.js';
import { applyAgeToStats } from './age.js';
import { roundPoint, seasonStart, type SeasonClock } from '../../../shared/calendar.js';
import { createInitialPendingDeparture } from './departure.js';
import { makeRng } from './resolver.js';
import { ceilingFor, rollTalent, type Talent } from './talent.js';
import { clampNumber, hashString } from './utils.js';
import { academyName } from './worldNames.js';

const SKILLS = ['agility', 'constitution', 'intelligence', 'mentality'] as const;
const VISIBLE = ['agility', 'intelligence', 'mentality', 'experience'] as const;
const ROLES: TeammateRole[] = ['IGL', 'AWPer', 'Entry', 'Support', 'Lurker'];
const ROLE_SKILL = { IGL: 'intelligence', AWPer: 'agility', Entry: 'agility', Support: 'mentality', Lurker: 'intelligence' } as const;
const TRAITS = { IGL: 'igl', AWPer: 'aimer', Entry: 'mechanical', Support: 'selfless', Lurker: 'tactical' } as const;
const round = (n: number) => Math.round(n * 100) / 100;

// No potential, peak age, or private scouting roll is serialized. A transfer
// changes the club, never the identity of the player or their underlying draw.
function profileFor(worldId: string, id: string) {
  return rollTalent('realistic', makeRng(hashString(`${worldId}:npc-talent:${id}`)));
}

// Only the upper tail of the existing draw accelerates development. A late
// developer still looks ordinary at trials and needs senior seasons to catch up.
function developmentEdge(talent: Talent, age: number): number {
  const mean = SKILLS.reduce((sum, key) => sum + talent.ceilings[key], 0) / SKILLS.length;
  return Math.max(0, mean - 16) / 4 * (talent.timing === 'late' && age < 20 ? 0.2 : 1);
}

// Teammate training uses the same natural limits as annual development.
// Legacy teammates without a world profile keep their previous budget.
export function teammatePracticeGain(
  session: GameSession, tm: Teammate, key: keyof Teammate['stats'], amount: number,
): number | undefined {
  const team = session.player.team;
  if (!team || key === 'experience') return undefined;
  const player = session.worldClubs?.runtimeByClubId[team.clubId]?.fullRoster.find((p) => p.id === tm.id);
  if (!player) return undefined;
  const talent = profileFor(session.id, tm.id);
  const ageModifier = rosterSkills(player)[key] - player.stats[key];
  const gap = ceilingFor(talent, key, player.age) + ageModifier - tm.stats[key];
  if (gap <= 0) return 0;
  return Math.floor(Math.min(gap * 0.25, amount * talent.learning) * 100) / 100;
}

// Old transfer replacements were generated on a different (0-100) scale.
// A tier change may already have clipped just some of their attributes to 20.
export function normalizeWorldPlayer(player: WorldPlayer): WorldPlayer {
  if (!Object.values(player.stats).some((value) => value > 20)) return player;
  const stats = { ...player.stats };
  // Pre-fix promotion/relegation clamped a replacement's four visible skills
  // to 20 but left constitution on the 100-point scale. Replay its original
  // draft stream instead of turning those clipped values into perfect skills.
  const oldDraft = /^(.+):transfer-prospect-(\d+)-[a-z]+-(\d+)$/.exec(player.id);
  if (oldDraft && stats.constitution > 20 && VISIBLE.every((key) => stats[key] <= 20)) {
    const rng = makeRng(hashString(`transfer-mint:${oldDraft[1]}:${oldDraft[2]}:${player.role}:${oldDraft[3]}`));
    rng(); // age
    stats.agility = 52 + Math.floor(rng() * 18);
    rng(); // constitution was never clipped
    stats.intelligence = 45 + Math.floor(rng() * 18);
    stats.mentality = 42 + Math.floor(rng() * 18);
    stats.experience = 28 + Math.floor(rng() * 14);
  }
  for (const key of [...SKILLS, 'experience'] as const) {
    if (stats[key] > 20) stats[key] = Math.min(20, round(stats[key] / 5));
  }
  return { ...player, stats };
}

export function rosterSkills(player: WorldPlayer): Teammate['stats'] {
  const { agility, intelligence, mentality, experience } = applyAgeToStats(
    { ...normalizeWorldPlayer(player).stats, money: 0 }, player.age,
  );
  return { agility, intelligence, mentality, experience };
}

export function worldPlayerToTeammate(worldPlayer: WorldPlayer, fallbackChemistry: number): Teammate {
  return {
    id: worldPlayer.id,
    name: worldPlayer.name,
    role: worldPlayer.role,
    personality: worldPlayer.personality,
    traits: [...worldPlayer.traits],
    stats: rosterSkills(worldPlayer),
    growthSpent: worldPlayer.growthSpent ?? 0,
    chemistry: clampNumber(worldPlayer.internalChemistry ?? fallbackChemistry, 0, 100),
  };
}

// A retirement or incoming signing can remove the subject of a queued
// transfer story. Reset the clock instead of assigning that rumour to a rookie.
export function updateTeamRoster(player: Player, roster: Teammate[], worldId: string): Player {
  const pending = player.pendingDeparture;
  if (!pending || roster.some((tm) => tm.id === pending.slotId)) return { ...player, roster };
  const rng = makeRng(hashString(`${worldId}:next-departure:${player.round}:${pending.slotId}`));
  const next = roster[Math.floor(rng() * roster.length)];
  const destinations = CLUBS.filter(club => !club.isRival && club.id !== player.team?.clubId && club.tier === player.team?.tier);
  const rival = destinations[Math.floor(rng() * destinations.length)];
  return {
    ...player, roster,
    forceNextEvent: player.forceNextEvent?.startsWith('chain-teammate-transfer-') ? null : player.forceNextEvent,
    pendingDeparture: next ? createInitialPendingDeparture(player, rng, rival?.name ?? '某支战队', next.id) : undefined,
  };
}

// Called once on deserialized saves. Keep player history, ticket holders, club
// IDs and the original draw. Repair frozen tournament rosters as well.
export function repairWorldPlayerScales(session: GameSession): void {
  const repair = (player: WorldPlayer) => {
    const fixed = normalizeWorldPlayer(player);
    if (fixed !== player && player.clubId === session.player.team?.clubId) {
      const teammate = session.player.roster?.find((tm) => tm.id === player.id);
      if (teammate) {
        const effective = rosterSkills(fixed);
        for (const key of VISIBLE) {
          if (teammate.stats[key] >= 19 && player.stats[key] !== fixed.stats[key]) teammate.stats[key] = effective[key];
        }
      }
    }
    return fixed;
  };
  for (const club of Object.values(session.worldClubs?.runtimeByClubId ?? {})) {
    if (club.fullRoster) club.fullRoster = club.fullRoster.map(repair);
    if (club.academy) club.academy = club.academy.map(normalizeWorldPlayer);
  }
  for (const roster of Object.values(session.activeTournamentInstance?.teamRosters ?? {})) {
    for (let i = 0; i < roster.length; ++i) roster[i] = normalizeWorldPlayer(roster[i]!);
  }
}

// The player's roster has age-adjusted skills. Copy only earned deltas back to
// the base profile, otherwise joining a team twice would stack the age bonus.
export function syncClubTraining(club: ClubRuntimeState, player: Player): ClubRuntimeState {
  if (club.clubId !== player.team?.clubId || !player.roster?.length) return club;
  let changed = false;
  const fullRoster = club.fullRoster.map((member) => {
    const teammate = player.roster!.find((tm) => tm.id === member.id);
    if (!teammate || teammate.growthSpent <= (member.growthSpent ?? 0)) return member;
    const effective = rosterSkills(member);
    const stats = { ...member.stats };
    let available = teammate.growthSpent - (member.growthSpent ?? 0);
    for (const key of VISIBLE) {
      const gain = Math.min(available, Math.max(0, teammate.stats[key] - effective[key]));
      stats[key] = Math.min(20, stats[key] + gain);
      available -= gain;
    }
    changed = true;
    return { ...member, stats, growthSpent: teammate.growthSpent };
  });
  return changed ? { ...club, fullRoster } : club;
}

// Scouts see noisy current performances, not true potential. An additional
// season of observations reduces noise, but late developers can still be missed.
export function scoutScore(player: WorldPlayer, season: number, clock?: SeasonClock): number {
  const rng = makeRng(hashString(`scout:${player.id}:${season}`));
  const seasons = Math.max(0, season - roundPoint((player.scoutedRound ?? player.joinedRound) + 1, clock).year);
  const noise = (rng() - 0.5) * 4 / Math.sqrt(seasons + 1);
  const mean = SKILLS.reduce((n, key) => n + player.stats[key], 0) / 4;
  return mean * 0.55 + player.stats[ROLE_SKILL[player.role]] * 0.45 + noise;
}

function scoutingNote(player: WorldPlayer, season: number, club: ClubRuntimeState, previous?: WorldPlayer): string {
  const score = scoutScore(player, season, club);
  const skill = ROLE_SKILL[player.role];
  const strength = {
    agility: '对抗', intelligence: '读局', mentality: '抗压', constitution: '体能',
  }[skill];
  if (previous && player.stats[skill] - previous.stats[skill] >= 1.5) {
    return score >= 11
      ? `过去一年${strength}进步明显，教练建议尽快安排一队试训。`
      : `过去一年${strength}进步明显，还需要更多高强度训练赛来检验。`;
  }
  if (score >= 10) return `${strength}表现突出，建议跟一队试训，职业赛场的发挥还有待验证。`;
  if (score >= 7.5) return `${strength}给教练留下了印象，建议增加高强度训练赛。`;
  return `目前的${strength}表现还不够稳定，球探会继续跟踪。`;
}

function scoutTrial(club: ClubRuntimeState, worldId: string, season: number, role: TeammateRole): WorldPlayer {
  const region = club.displayRegion ?? getClub(club.clubId)?.region ?? '国际';
  // Derive the intake from the actual vacancies so two rounds of replenishment
  // in a single window cannot re-issue an ID that was just sold.
  const teammates = [...club.fullRoster, ...(club.academy ?? [])];
  const cohort = teammates.map((p) => p.id).join(',');
  const rng = makeRng(hashString(`${worldId}:trials:${club.clubId}:${season}:${role}:${cohort}`));
  const candidates: WorldPlayer[] = [];
  for (let i = 0; i < 3; i++) {
    const id = `${club.clubId}:transfer-prospect-${season}-${Math.floor(rng() * 0x100000000).toString(36)}`;
    const talent = profileFor(worldId, id);
    const age = 16 + Math.floor(rng() * 3);
    const base = 3.5 + (age - 16) * 0.5 + (25 - talent.peakAge) * 0.18
      + developmentEdge(talent, age) * (3 + (age - 16) * 1.5);
    const skill = (key: typeof SKILLS[number]) => round(Math.min(talent.ceilings[key],
      base + rng() * 3 + (key === ROLE_SKILL[role] ? 1.4 : 0)));
    const prospect: WorldPlayer = {
      id, age, role, region, clubId: club.clubId, status: 'prospect', archetype: 'rookie-prospect',
      name: academyName(region, rng, teammates),
      stats: {
        agility: skill('agility'), constitution: skill('constitution'), intelligence: skill('intelligence'),
        mentality: skill('mentality'), experience: round(1 + rng() * 2 + (age - 16) * 0.5),
      },
      form: 0, reputation: 8 + Math.floor(rng() * 15), traits: [TRAITS[role], 'prospect'],
      personality: rng() < 0.5 ? 'grinder' : 'supportive',
      joinedRound: seasonStart(season, club), internalChemistry: 40 + Math.floor(rng() * 15), growthSpent: 0,
    };
    candidates.push(prospect);
  }
  const best = candidates.sort((a, b) => scoutScore(b, season, club) - scoutScore(a, season, club))[0]!;
  return { ...best, scoutingNote: scoutingNote(best, season, club) };
}

// Only two signed academy players are persisted per club. Trialists are discarded.
export function fillAcademy(club: ClubRuntimeState, worldId: string, season: number): ClubRuntimeState {
  const academy = [...(club.academy ?? [])];
  const oldest = [...club.fullRoster].sort((a, b) => b.age - a.age);
  while (academy.length < 2) {
    const role = oldest.find((player) => !academy.some((p) => p.role === player.role))?.role
      ?? ROLES.find((role) => !academy.some((p) => p.role === role))!;
    academy.push(scoutTrial({ ...club, academy }, worldId, season, role));
  }
  return { ...club, academy };
}

export function promoteProspect(club: ClubRuntimeState, worldId: string, season: number, role: TeammateRole) {
  const academy = club.academy ?? [];
  const selected = academy.find((player) => player.role === role) ?? scoutTrial(club, worldId, season, role);
  const prospect: WorldPlayer = {
    ...selected, status: 'starter', joinedRound: seasonStart(season, club),
    scoutedRound: selected.scoutedRound ?? selected.joinedRound,
    promotedRound: selected.promotedRound ?? seasonStart(season, club),
    scoutingNote: selected.scoutingNote ?? scoutingNote(selected, season, club),
  };
  return { prospect, academy: academy.filter((p) => p.id !== selected.id) };
}

export function developWorldPlayer(player: WorldPlayer, worldId: string, academyCoach: boolean): WorldPlayer {
  const current = normalizeWorldPlayer(player);
  const talent = profileFor(worldId, current.id);
  const age = current.age + 1;
  const stats = { ...current.stats };
  const relativeAge = age - talent.peakAge;
  const coaching = academyCoach && age <= 21 ? 1.15 : 1;
  const timing = talent.timing === 'late' ? (age < 20 ? 0.72 : age <= 25 ? 1.26 : 1)
    : talent.timing === 'early' && age < 20 ? 1.22 : 1;
  const pace = timing * (relativeAge < -1 ? 1 : 0.48) * (1 + 0.8 * developmentEdge(talent, age));
  let growthSpent = current.growthSpent ?? 0;
  for (const key of SKILLS) {
    const physical = key === 'agility' || key === 'constitution';
    const yearsPastPeak = relativeAge - (physical ? 1 : 6);
    if (yearsPastPeak > 0) {
      const decline = Math.min(0.85, yearsPastPeak * (physical ? 0.09 : 0.04));
      stats[key] = round(Math.max(1, stats[key] - decline));
      continue;
    }
    const gap = Math.max(0, ceilingFor(talent, key, age) - stats[key]);
    const focus = ROLE_SKILL[current.role] === key ? 1.25 : 0.82;
    const gain = Math.min(gap * 0.27, focus * coaching * pace * talent.learning);
    const next = round(stats[key] + gain);
    growthSpent += Math.max(0, next - stats[key]);
    stats[key] = next;
  }
  stats.experience = round(Math.min(20, stats.experience + (current.status === 'starter' ? 1.05 : 0.55)));
  // Playing without a club costs competitive experience and limits access to training.
  if (current.status === 'free-agent') {
    for (const key of SKILLS) stats[key] = round(Math.min(stats[key], current.stats[key] + 0.2));
    stats.experience = current.stats.experience;
    growthSpent = (current.growthSpent ?? 0) + SKILLS.reduce((n, key) => n + Math.max(0, stats[key] - current.stats[key]), 0);
  }
  const graduated = current.status === 'starter' && current.archetype === 'rookie-prospect' && age > 20;
  const archetype = graduated ? 'role-player' : current.archetype;
  return { ...current, age, stats, growthSpent: round(growthSpent), archetype };
}

export function retiresThisSeason(member: WorldPlayer, worldId: string): boolean {
  if (member.age < 32) return false;
  const peak = profileFor(worldId, member.id).peakAge;
  return member.age >= Math.min(38, peak + 10 + Number(member.role === 'IGL' || member.role === 'Support'));
}

// Review the final academy year before a prospect ages out. Earlier call-ups
// need exceptional current form. Never compare private ceilings when selecting.
function promoteReadyGraduate(club: ClubRuntimeState, worldId: string, season: number): ClubRuntimeState {
  let best: { role: TeammateRole; index: number; advantage: number } | undefined;
  for (const prospect of club.academy ?? []) {
    if (prospect.age < 18 || prospect.status !== 'prospect') continue;
    const skill = ROLE_SKILL[prospect.role];
    const score = scoutScore(prospect, season, club);
    const ready = prospect.age === 20 ? 10.5 : 13;
    if (score < ready || prospect.stats[skill] < ready) continue;
    const index = club.fullRoster.findIndex(p => p.role === prospect.role && p.status === 'starter');
    const starter = club.fullRoster[index];
    if (!starter || starter.id === club.rebuildCorePlayerId || retiresThisSeason(starter, worldId)) continue;
    const advantage = score - scoutScore(starter, season, club);
    if (advantage < 1.5 || rosterSkills(prospect)[skill] <= rosterSkills(starter)[skill]) continue;
    if (!best || advantage > best.advantage) best = { role: prospect.role, index, advantage };
  }
  if (!best) return club;
  const { prospect, academy } = promoteProspect(club, worldId, season, best.role);
  const fullRoster = [...club.fullRoster];
  fullRoster[best.index] = prospect;
  return { ...club, fullRoster, academy, playerIds: fullRoster.map(p => p.id) };
}

export function developClubRoster(club: ClubRuntimeState, worldId: string, season: number, managed = false): ClubRuntimeState {
  const definition = getClub(club.clubId);
  const academyCoach = definition && (club.business?.orgId ?? club.clubId) === club.clubId && clubArchetype(definition) === 'development-factory';
  const develop = (p: WorldPlayer) => developWorldPlayer(p, worldId, !!academyCoach);
  const academy = (club.academy ?? []).filter(p => p.age < 20).map(previous => {
    const player = develop(previous);
    return { ...player, scoutingNote: scoutingNote(player, season, club, previous) };
  });
  // Only public senior results build a market reputation. The player's team
  // already earns its rookie credit match by match via recordWorldTournamentResult.
  const start = seasonStart(season - 1, club);
  const results = club.recentResults.filter(result => result.round > start &&
    result.round <= seasonStart(season, club) && (result.result === 'win' || result.result === 'deep-run'));
  const fullRoster = club.fullRoster.map((p) => {
    const member = develop(p);
    if (managed || member.status !== 'starter' || !member.traits.includes('prospect')) return member;
    const exposure = results.filter(result => result.round > member.joinedRound).length;
    const target = Math.max(0, (scoutScore(member, season, club) - 4) * 6);
    const gain = Math.min(Math.max(0, target - member.reputation), exposure * 2);
    return { ...member, reputation: clampNumber(member.reputation + gain, 0, 100) };
  });
  const trained = { ...club, fullRoster, academy };
  return fillAcademy(managed ? trained : promoteReadyGraduate(trained, worldId, season), worldId, season);
}

// Departures are independent of the few headline transfers processed per
// window. Otherwise every background club would field 40-50 year old starters.
export function retireVeterans(club: ClubRuntimeState, worldId: string, season: number) {
  let academy = club.academy;
  const fullRoster = [...club.fullRoster];
  const replacements = new Map<string, WorldPlayer>();
  for (const [index, member] of fullRoster.entries()) {
    if (!retiresThisSeason(member, worldId)) continue;
    const promoted = promoteProspect({ ...club, fullRoster, academy }, worldId, season, member.role);
    academy = promoted.academy;
    fullRoster[index] = promoted.prospect;
    replacements.set(member.id, promoted.prospect);
  }
  if (!replacements.size) return { club, replacements };
  const next = {
    ...club, fullRoster, academy, playerIds: fullRoster.map((p) => p.id),
    rebuildCorePlayerId: replacements.has(club.rebuildCorePlayerId ?? '') ? undefined : club.rebuildCorePlayerId,
  };
  return { club: fillAcademy(next, worldId, season), replacements };
}
