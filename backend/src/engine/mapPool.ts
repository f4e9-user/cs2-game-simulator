import { MAP_POOL, type MapProfile, type MapVeto, type PlayedMap } from '../../../shared/mapPool.js';
import { getClub } from '../data/clubs.js';
import { getTournament } from '../data/tournaments.js';
import type {
  ClubTier,
  GameSession,
  TeammateStats,
  TournamentInstance,
  TournamentInstanceMatch,
  WorldPlayer,
} from '../types.js';
import { rosterSkills } from './npcDevelopment.js';
import { makeRng } from './resolver.js';
import { clampNumber, hashString } from './utils.js';
import { academyName } from './worldNames.js';

type Lineup = { id: string; stats: TeammateStats }[];
type Pairing = Pick<TournamentInstanceMatch, 'teamAClubId' | 'teamBClubId' | 'seriesType'>;

const STAFF_LEVEL: Record<ClubTier, number> = { youth: 48, 'semi-pro': 56, pro: 65, top: 72 };
const SPECIALIZATION = [-17, -10, -5, 0, 5, 10, 16];
// Positive values favor a composed, experienced lineup; negative values
// favor quick reactions. The underlying five-player strength is scored separately.
const MAP_STYLE: Record<(typeof MAP_POOL)[number], number> = {
  Mirage: -0.8,
  Inferno: 0.3,
  Nuke: 1,
  Ancient: -0.3,
  Anubis: -0.6,
  Overpass: 0.7,
  Vertigo: -0.3,
};

function startingLineup(players: WorldPlayer[]): Lineup {
  return players.filter((p) => p.status === 'starter').map((p) => ({ id: p.id, stats: rosterSkills(p) }));
}

/** A player-led squad has no coaching staff. When the human calls, another
 * starter offers a second opinion, never a quote attributed to the human. */
export function amateurCaller(members: WorldPlayer[], cohesion: number): MapProfile['coach'] {
  const caller = members.find(p => p.role === 'IGL') ??
    members.reduce<WorldPlayer | undefined>((best, p) =>
      !best || p.stats.intelligence > best.stats.intelligence ? p : best, undefined);
  const stats = caller && rosterSkills(caller);
  return {
    name: caller?.name ?? '队内讨论',
    byTeammate: true,
    style: caller?.role === 'IGL' ? '场上指挥' : '队内沟通',
    preparation: clampNumber(25 + (stats?.experience ?? 5) * 2 + cohesion * 0.14, 25, 75),
    adaptation: clampNumber(25 + (stats?.intelligence ?? 5) * 2 + cohesion * 0.2, 25, 80),
  };
}

function makeProfile(
  identity: string,
  clubId: string,
  season: number,
  lineup: Lineup,
  tier?: ClubTier,
  chemistry = 50,
  caller?: MapProfile['coach'],
): MapProfile {
  const club = getClub(clubId);
  const rng = makeRng(hashString(`${identity}:staff`));
  const level = STAFF_LEVEL[tier ?? club?.tier ?? 'semi-pro'] + 20 * (rng() - 0.5);
  const specialty = Math.round((rng() - 0.5) * 28);
  const coach = caller ?? {
    name: academyName(club?.region ?? '欧洲', rng, []),
    style: specialty > 4 ? '赛前研究' : specialty < -4 ? '临场调整' : '攻守均衡',
    preparation: clampNumber(level + specialty, 25, 97),
    adaptation: clampNumber(level - specialty, 25, 97),
  };

  // Keep the club's favorite maps across seasons. A recruit's affinities
  // follow their identity, and a new season only nudges practice emphasis.
  const practice = makeRng(hashString(`${identity}:practice:${season}`));
  const priorities = MAP_POOL.map((map) => ({ map, order: rng() })).sort((a, b) => a.order - b.order);
  const proficiency: Record<string, number> = {};
  for (const [i, { map }] of priorities.entries()) {
    const preference = SPECIALIZATION[i]!;
    const fit =
      lineup.reduce((sum, player) => {
        const { intelligence, agility, mentality, experience } = player.stats;
        const affinity = (hashString(`${player.id}:maps:${map}`) / 0x100000000 - 0.5) * 26;
        const style = (intelligence + mentality + experience) / 3 - agility;
        return sum + affinity + style * MAP_STYLE[map] * 0.6;
      }, 0) / Math.max(1, lineup.length);
    const base = 61 + (chemistry - 50) * 0.1 + (coach.preparation - 60) * 0.1;
    proficiency[map] = clampNumber(base + preference + fit + (practice() - 0.5) * 6, 15, 98);
  }
  return { coach, proficiency };
}

/** Only coaching and map skills leave the engine, never club finances. */
export function buildMapProfile(session: GameSession, clubId: string, roster?: WorldPlayer[]): MapProfile {
  const runtime = session.worldClubs?.runtimeByClubId[clubId];
  const { player } = session;
  const home = player.team?.clubId === clubId;
  const squad = player.amateur?.id === clubId ? player.amateur : undefined;
  const members = roster ?? squad?.members ?? runtime?.fullRoster ?? [];
  const orgId = runtime?.business?.orgId ?? (home ? player.team?.orgId : undefined) ?? clubId;
  const starters = startingLineup(members);
  const lineup =
    home || squad
      ? [
          ...(home && player.roster?.length ? player.roster : starters).slice(0, 4),
          { id: `player:${session.id}`, stats: player.stats },
        ]
      : starters;
  return makeProfile(
    `${session.id}:${orgId}`,
    clubId,
    player.year,
    lineup,
    runtime?.tier,
    squad?.cohesion ?? runtime?.internalChemistry,
    clubId.startsWith('player-entry:') ? amateurCaller(members, squad?.cohesion ?? 50) : undefined,
  );
}

/** Older saves may have a roster but no cached coach. Reconstruct from the
 * registration alone, so replaying a match never reads next season's squad. */
export function mapProfileFor(instance: TournamentInstance, clubId: string): MapProfile {
  const saved = instance.teams.find((team) => team.clubId === clubId)?.mapProfile;
  if (saved) return saved;
  const members = instance.teamRosters?.[clubId] ?? [];
  const starters = startingLineup(members);
  const registered = instance.playerTeamClubId === clubId ? instance.registeredTeammates : undefined;
  const lineup = registered ? starters.filter((p) => registered.some((t) => t.id === p.id)) : starters;
  return makeProfile(clubId, clubId, instance.season, lineup, undefined, 50,
    clubId.startsWith('player-entry:') ? amateurCaller(members, 50) : undefined);
}

const VETO_ORDER = {
  bo1: ['ban', 'ban', 'ban', 'ban', 'ban', 'ban'],
  bo3: ['ban', 'ban', 'pick', 'pick', 'ban', 'ban'],
  bo5: ['ban', 'ban', 'pick', 'pick', 'pick', 'pick'],
} as const;

function vetoFor(instance: TournamentInstance, match: Pairing, a: MapProfile, b: MapProfile): MapVeto {
  const ids = [match.teamAClubId, match.teamBClubId].sort();
  const rng = makeRng(hashString(`${instance.drawSeed ?? instance.id}:veto:${ids.join(':')}:${match.seriesType}`));
  const firstA = ids[rng() < 0.5 ? 0 : 1] === match.teamAClubId;
  const pool = [...MAP_POOL];
  const maps: string[] = [];
  const steps: MapVeto['steps'] = [];
  for (const [i, action] of VETO_ORDER[match.seriesType].entries()) {
    const turnA = i % 2 === 0 ? firstA : !firstA;
    const [own, other] = turnA ? [a, b] : [b, a];
    const preparation = own.coach.preparation / 100;
    let best = -Infinity;
    let index = 0;
    for (const [j, map] of pool.entries()) {
      // Good scouting reads the opponent's weaknesses more reliably, while
      // an unprepared team leans on familiar picks and obvious enemy threats.
      const ownSkill = own.proficiency[map] ?? 60;
      const threat = other.proficiency[map] ?? 60;
      const weight = 0.4 + 0.6 * preparation;
      const utility = action === 'pick' ? ownSkill - threat * weight : threat - ownSkill * weight;
      const estimate = utility + (rng() - 0.5) * (1 - preparation) * 30;
      if (estimate > best) {
        best = estimate;
        index = j;
      }
    }
    const mapName = pool.splice(index, 1)[0]!;
    const clubId = turnA ? match.teamAClubId : match.teamBClubId;
    steps.push({ action, clubId, mapName });
    if (action === 'pick') maps.push(mapName);
  }
  const decider = pool[0]!;
  steps.push({ action: 'decider', mapName: decider });
  maps.push(decider);
  return { maps, steps };
}

export function planMapVeto(instance: TournamentInstance, match: Pairing): MapVeto {
  return vetoFor(
    instance,
    match,
    mapProfileFor(instance, match.teamAClubId),
    mapProfileFor(instance, match.teamBClubId),
  );
}

/** A minus B, in the same units as a 1–20 roster rating. Adapting becomes
 * more important as coaches see each other's game plan during the series. */
export function mapAdvantage(a: MapProfile, b: MapProfile, mapName: string, index: number): number {
  const proficiency = (a.proficiency[mapName] ?? 60) - (b.proficiency[mapName] ?? 60);
  const scouting = a.coach.preparation - b.coach.preparation;
  const adjustment = a.coach.adaptation - b.coach.adaptation;
  const delta = proficiency * 0.06 + scouting * 0.01 + adjustment * (0.009 + Math.min(index, 3) * 0.006);
  return Math.max(-3, Math.min(3, delta));
}

function playMap(mapName: string, gap: number, scale: number, rng: () => number): PlayedMap {
  const chanceA = 1 / (1 + Math.exp(-gap / scale));
  let scoreA = 0;
  let scoreB = 0;
  let goal = 13;
  let lastWonA = false;
  while (scoreA < goal && scoreB < goal) {
    // A round win carries a small economy advantage, strongest after the
    // opening round. Halftime resets it; overtime has a fresh budget.
    const played = scoreA + scoreB;
    const carry = played >= 24 || played % 12 === 0 ? 0 : played % 12 === 1 ? 0.36 : 0.15;
    lastWonA = rng() < chanceA * (1 - carry) + (lastWonA ? carry : 0);
    if (lastWonA) scoreA++;
    else scoreB++;
    // 12–12, 15–15, ... each add a pair of three-round halves.
    if (scoreA === goal - 1 && scoreB === goal - 1) goal += 3;
  }
  return { mapName, scoreA, scoreB };
}

export function simulateMapSeries(
  instance: TournamentInstance,
  match: TournamentInstanceMatch,
  powerA: number,
  powerB: number,
): { winnerClubId: string; score: string; maps: PlayedMap[]; veto: MapVeto } {
  const a = mapProfileFor(instance, match.teamAClubId);
  const b = mapProfileFor(instance, match.teamBClubId);
  const veto = vetoFor(instance, match, a, b);
  const rng = makeRng(
    hashString(
      `${instance.drawSeed ?? instance.id}:${match.roundId}:${match.id}:${match.teamAClubId}:${match.teamBClubId}:rounds`,
    ),
  );
  // First-to-13 amplifies round odds by about 4x around 50%. Keep the
  // existing tighter Major spread; longer series naturally reward depth.
  const major =
    getTournament(instance.tournamentId)?.tier === 'major' ||
    instance.teams.some((team) => team.majorStrength !== undefined);
  const scale = major ? 14.2 : 17;
  const target = Math.floor(veto.maps.length / 2) + 1;
  const maps: PlayedMap[] = [];
  let winsA = 0;
  let winsB = 0;
  for (const [i, mapName] of veto.maps.entries()) {
    const gap = powerA - powerB + mapAdvantage(a, b, mapName, i);
    const map = playMap(mapName, gap, scale, rng);
    maps.push(map);
    if (map.scoreA > map.scoreB) winsA++;
    else winsB++;
    if (winsA === target || winsB === target) break;
  }
  return {
    winnerClubId: winsA === target ? match.teamAClubId : match.teamBClubId,
    score: `${winsA}-${winsB}`,
    maps,
    veto,
  };
}
