import { academyClubId, academyIdentity, academyParentId, CLUB_NAMES_VERSION, openingClub } from '../../../shared/clubNames.js';
import { getClub } from '../data/clubs.js';
import type { Club, GameSession, Player, WorldClubPool } from '../types.js';

// Names in live records can outlast the directory they came from. Never
// search and replace arbitrary prose, player handles or permanent slot IDs.
const renamed = new Map([
  ['天顶传承', openingClub('zenith-legacy')],
  ['Titan Corp', openingClub('titan-corp')],
  ['新星泰坦', openingClub('nova-titan')],
  ['草原泰坦', openingClub('steppe-titan')],
  ['流星主队', openingClub('meteor-prime')],
  ['草原兄弟', openingClub('steppe-brothers')],
  ['草原荣耀', openingClub('mongol-pride')],
  ['海洋核心', openingClub('oceanic-core')],
  ['铁狼', openingClub('iron-wolves')],
  ['江龙战队', openingClub('river-dragon')],
  ['本地狼队', openingClub('local-wolves')],
  ['校队', openingClub('school-team')],
  ['赛博学院', openingClub('cyber-academy')],
  ['区域青训', openingClub('regional-youth')],
  ['极光学院', openingClub('aurora-academy')],
  ['裂隙学院', openingClub('rift-academy')],
  ['草原青训', openingClub('mongol-academy')],
  ['海峡青训', openingClub('sea-academy')],
  ['晨狐竞技', openingClub('morning-fox')],
  ['金穗青训', openingClub('golden-grain')],
  ['霜河学院', openingClub('frost-academy')],
  ['港桥青训', openingClub('quays-academy')],
  ['海湾学院', openingClub('rio-academy')],
]);

const expansion = [
  'golden-grain', 'frost-academy', 'quays-academy', 'rio-academy', 'canopy', 'burrow', 'gilded-kite',
  'silver-wolves', 'first-light',
] as const;

function club(id: string | undefined, name: string) {
  const next = renamed.get(name);
  return next?.id === id ? next : undefined;
}

// A slot can be reused by a different organisation. Old action headers do
// not carry the world, so verify both the slot and the official name too.
function originalClub(id: string | undefined, name: string, pool?: WorldClubPool, orgId?: string) {
  // Earlier versions allowed either side to be replaced independently.
  // Adopt the active senior name without touching the IDs of signed players.
  const parentId = id && academyParentId(id);
  if (parentId && pool) {
    const parent = pool.runtimeByClubId?.[parentId];
    const senior = getClub(parentId)!;
    const name = parent?.displayName && !club(parentId, parent.displayName) ? parent.displayName : senior.name;
    const tag = name === senior.name ? senior.tag : parent!.displayTag ?? senior.tag;
    return { ...academyIdentity(name, tag), region: name === senior.name ? senior.region : parent!.displayRegion ?? senior.region };
  }
  if (!id || (orgId && orgId !== id)) return;
  const owner = pool?.runtimeByClubId?.[id]?.business?.orgId;
  if (owner && owner !== id) return;
  const current = getClub(id);
  if (current && !current.isRival && (current.name === name || club(id, name))) return current;
}

function update(
  row: { clubId?: string; orgId?: string; name: string; tag: string; region: string } | null | undefined,
  pool?: WorldClubPool,
) {
  if (!row) return;
  const current = originalClub(row.clubId, row.name, pool, row.orgId);
  if (!current) return;
  if (current.name !== row.name) row.tag = current.tag;
  row.name = current.name;
  row.region = current.region;
}

// The fast action route reads only the header. Keep both reads consistent.
export function refreshPlayerClubNames(p: Player, pool?: WorldClubPool) {
  update(p.team, pool);
  update(p.pendingMatch?.opponent, pool);
  for (const rival of p.rivals ?? []) update(rival, pool);
  for (const proposal of [p.pendingOffer, p.pendingApplication]) {
    if (!proposal) continue;
    const current = originalClub(proposal.clubId, proposal.clubName, pool);
    if (!current) continue;
    if ('tag' in proposal) {
      if (current.name !== proposal.clubName) proposal.tag = current.tag;
      proposal.region = current.region;
    }
    proposal.clubName = current.name;
  }
  const move = p.pendingDeparture;
  if (move) move.destTeamName = club(move.destClubId, move.destTeamName)?.name ?? move.destTeamName;

  const career = p.teamCareer;
  const record = career?.longestTeamName && renamed.get(career.longestTeamName);
  if (career && record) {
    career.longestTeamName = record.name;
    career.longestTeamTag = record.tag;
  }
  const fan = p.lifeStory?.fandom;
  if (fan) {
    fan.clubName = club(fan.clubId, fan.clubName)?.name ?? fan.clubName;
    const childId = academyClubId(fan.clubId);
    if (childId) {
      fan.academyId = childId;
      fan.academyName = getClub(childId)!.name;
    }
    fan.opponentName = renamed.get(fan.opponentName)?.name ?? fan.opponentName;
    const now = fan.idolClub;
    if (now) now.clubName = club(now.clubId, now.clubName)?.name ?? now.clubName;
  }
}

export function refreshClubNames(s: GameSession) {
  const pool = s.worldClubs;
  if (pool?.clubNamesVersion === CLUB_NAMES_VERSION) return;
  refreshPlayerClubNames(s.player, pool);
  for (const row of s.leaderboard ?? []) update(row, pool);
  for (const draw of [s.activeTournamentInstance, pool?.pendingPlayoffs?.draw]) {
    for (const team of draw?.teams ?? []) {
      if (team.displayName) team.displayName = originalClub(team.clubId, team.displayName, pool)?.name ?? team.displayName;
    }
  }
  if (!pool) return;
  // Register only the new slots. The next world tick will generate their
  // squads without reseeding an in-progress draw or resetting the season.
  pool.staticClubIds ??= [];
  const registered = new Set([...(pool.activeClubIds ?? []), ...(pool.relevantClubIds ?? []), ...pool.staticClubIds]);
  for (const key of expansion) {
    const { id } = openingClub(key);
    if (!registered.has(id)) pool.staticClubIds.push(id);
  }
  for (const team of Object.values(pool.runtimeByClubId ?? {})) {
    const junior = academyParentId(team.clubId);
    // Old relegation could turn an unrelated senior team into a "youth"
    // squad, or leave an academy in the top division after several seasons.
    if ((!junior && team.tier === 'youth') || (junior && (team.tier === 'pro' || team.tier === 'top'))) {
      team.tier = 'semi-pro';
      team.qualificationState.eligibleTiers = ['b', 'a'];
      if (s.player.team?.clubId === team.clubId) s.player.team.tier = team.tier;
    }
    if (!team.displayName && !team.displayRegion && !junior) continue;
    const name = team.displayName ?? getClub(team.clubId)?.name;
    const current = name && originalClub(team.clubId, name, pool, team.business?.orgId);
    if (!current) continue;
    if (junior || team.displayName) {
      if (current.name !== team.displayName) team.displayTag = current.tag;
      team.displayName = current.name;
    }
    team.displayRegion = current.region;
  }
  for (const title of pool.chronicle?.titles ?? []) {
    title.name = club(title.orgId, title.name)?.name ?? title.name;
  }
  for (const link of pool.chronicle?.rivalries ?? []) {
    if (link.kind === 'club') link.leftName = club(link.leftId, link.leftName)?.name ?? link.leftName;
    if (link.kind !== 'duel') link.rightName = club(link.rightId, link.rightName)?.name ?? link.rightName;
  }
  // The annual scorer keys stints by the name shown at registration. A
  // renamed club must not count as two employers in an academy review.
  for (const row of Object.values(pool.annualRanking?.records ?? {})) {
    row.clubs = row.clubs.map((name) => renamed.get(name)?.name ?? name);
  }
  pool.clubNamesVersion = CLUB_NAMES_VERSION;
}
