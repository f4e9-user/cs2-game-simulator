import { hasAmateurLineup } from '../../../shared/amateur.js';
import { addPlans } from '../../../shared/calendar.js';
import { buildMapProfile, simulateMapSeries } from './mapPool.js';
import { academyParentId } from '../../../shared/clubNames.js';
import { playerMapReport } from './matchReport.js';
import { CLUBS } from '../data/clubs.js';
import { getTournament, type Tournament } from '../data/tournaments.js';
import { transferEntryStatus } from '../../../shared/teamTransfer.js';
import type {
  Club,
  GameSession,
  MatchStats,
  TournamentInstance,
  TournamentInstanceStage,
  TournamentInstanceSummary,
  TournamentPlayerAward,
  TournamentPlayerPerformance,
  TournamentTeamEntry,
  WorldPlayer,
} from '../types.js';
import { applyAgeToStats } from './age.js';
import { restoreAmateurRegistration } from './amateur.js';
import { advanceGroups, drawGroups } from './groupStage.js';
import { normalizeWorldPlayer } from './npcDevelopment.js';
import { makeRng } from './resolver.js';
import { assignPendingMatchOpponent, calculateClubPower, clubForSeason, computeClubVrsScore, ensureWorldClubPool, previewClubRuntime } from './worldClubs.js';

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function drawKey(instance: TournamentInstance): string {
  return instance.drawSeed === undefined ? instance.id : `${instance.id}:${instance.drawSeed}`;
}

function shuffleTeams(teams: string[], seed: number): void {
  const rng = makeRng(seed);
  for (let i = teams.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rng() * (i + 1)));
    [teams[i], teams[j]] = [teams[j]!, teams[i]!];
  }
}

function fieldSizeFor(tournament: Tournament): number {
  if (tournament.tier === 'major') return 32;
  if (tournament.tier === 's-class' || tournament.tier === 's-open' || tournament.tier === 's-closed') return 16;
  if (tournament.tier === 'a') return 16;
  if (tournament.tier === 'b') return 12;
  return 8;
}

function sourceForClub(club: Club, tournament: Tournament): TournamentTeamEntry['source'] {
  if (tournament.tier === 'c') return club.tier === 'youth' ? 'local' : 'regional';
  if (tournament.tier === 'b') return club.tier === 'youth' ? 'qualifier' : 'regional';
  if (tournament.tier === 'a') return club.tier === 'pro' ? 'invite' : 'qualifier';
  if (tournament.tier === 'major' && club.tier !== 'top') return 'qualifier';
  return 'vrs';
}

function candidateClubs(session: GameSession, tournament: Tournament): Club[] {
  const pool = ensureWorldClubPool(session).worldClubs;
  const ids = new Set([
    ...(pool?.activeClubIds ?? []),
    ...(pool?.relevantClubIds ?? []),
    ...(pool?.staticClubIds ?? []),
  ]);
  const poolClubs = CLUBS
    .filter((club) => !club.isRival && ids.has(club.id))
    .map((club) => clubForSeason(club, session));
  const eligible = poolClubs.filter((club) => {
    // Current division, not the founding name. A promoted academy can qualify.
    if (tournament.tier === 'major') return club.tier !== 'youth';
    if (tournament.tier === 'c') return club.tier === 'youth' || club.tier === 'semi-pro';
    if (tournament.tier === 'b') return club.tier === 'youth' || club.tier === 'semi-pro';
    // A play-in berth earned on the circuit survives the second draw filter.
    const earned = pool?.runtimeByClubId[club.id]?.qualificationState;
    if (tournament.tier === 'a') return club.tier === 'semi-pro' || club.tier === 'pro' ||
      earned?.openQualifierTickets.includes('a-open');
    if (tournament.tier === 's-open' && earned?.openQualifierTickets.includes('s-open')) return true;
    if (tournament.tier === 's-class' && earned?.eligibleTiers.includes('s-class')) return true;
    return club.tier === 'pro' || club.tier === 'top';
  });
  // A depleted circuit may have selected a lower-division reserve to fill
  // its final berth. Keep that berth when the registration snapshot is made.
  if (tournament.tier === 's-class' && eligible.length < fieldSizeFor(tournament)) {
    const reserves = poolClubs.filter(c => c.tier === 'semi-pro' && !eligible.includes(c))
      .map(club => ({ club, score: computeClubVrsScore(previewClubRuntime(session, club.id)) }))
      .sort((a, b) => b.score - a.score);
    for (const { club } of reserves.slice(0, fieldSizeFor(tournament) - eligible.length)) eligible.push(club);
  }
  return eligible;
}

function seededClubs(session: GameSession, tournament: Tournament): Club[] {
  const rng = makeRng(hashString(`${session.id}:instance-field:${tournament.id}:${session.player.year ?? 1}`));
  return candidateClubs(session, tournament)
    .map((club) => {
      const runtime = previewClubRuntime(session, club.id);
      const vrs = computeClubVrsScore(runtime);
      const power = calculateClubPower(runtime);
      const jitter = rng() * 0.01;
      const rankScore = tournament.tier === 's-class' || tournament.tier === 's-open' || tournament.tier === 's-closed' || tournament.tier === 'major'
        ? vrs + power + jitter
        : power + jitter;
      return { club, rankScore };
    })
    .sort((a, b) => b.rankScore - a.rankScore)
    .map((entry) => entry.club);
}

function stageTypeFor(index: number, total: number): TournamentInstanceStage['type'] {
  if (index === total - 1) return 'final';
  if (index === 0) return 'play-in';
  if (index === total - 2) return 'semifinal';
  if (index === total - 3) return 'quarterfinal';
  return 'group';
}

// The playable calendar is not a full binary bracket. Short cups jump straight
// to a final, while a 32-team Major splits the round of 16 across two stages.
function stageMatchCounts(fieldSize: number, stageCount: number): number[] {
  let alive = fieldSize;
  return Array.from({ length: stageCount }, (_, index) => {
    const remainingStages = stageCount - index;
    const pairs = Math.floor(alive / 2);
    // Background draws sometimes have fewer eligible clubs than an open
    // registration. Leave enough teams for the remaining knockout rounds.
    let count = Math.min(pairs, Math.max(0, alive - remainingStages));
    if (remainingStages === 1) {
      count = Math.min(1, pairs);
    } else if (stageCount === 6 && index > 0 && remainingStages > 3) {
      count = Math.min(pairs, Math.max(0, Math.ceil((alive - 8) / (remainingStages - 3))));
    }
    alive -= count;
    return count;
  });
}

function pairTeams(
  teams: string[],
  playerTeamClubId: string | undefined,
  playerOpponentClubId: string | undefined,
): Array<{ teamAClubId: string; teamBClubId: string; playerMatch: boolean }> {
  const pairs: Array<{ teamAClubId: string; teamBClubId: string; playerMatch: boolean }> = [];
  const used = new Set<string>();
  if (playerTeamClubId && playerOpponentClubId) {
    pairs.push({ teamAClubId: playerTeamClubId, teamBClubId: playerOpponentClubId, playerMatch: true });
    used.add(playerTeamClubId);
    used.add(playerOpponentClubId);
  }

  const remaining = teams.filter((clubId) => !used.has(clubId));
  for (let i = 0; i + 1 < remaining.length; i += 2) {
    pairs.push({ teamAClubId: remaining[i]!, teamBClubId: remaining[i + 1]!, playerMatch: false });
  }
  return pairs;
}

function rostersForTeams(session: GameSession, teams: TournamentTeamEntry[]): Record<string, WorldPlayer[]> {
  const squad = session.player.amateur;
  return Object.fromEntries(teams.map(({ clubId }) => {
    const members = squad?.id === clubId ? squad.members : CLUBS.some(club => club.id === clubId)
      ? previewClubRuntime(session, clubId).fullRoster : [];
    return [clubId, members.map(p => ({ ...p, stats: { ...p.stats }, traits: [...p.traits] }))];
  }));
}

// Club snapshots retain all five NPC starters, including the seat taken by
// the player. Freeze the actual four teammates before a transfer can change
// them. Older draws without a registration use the original starter order.
export function registeredTeammatesFor(
  draw: Pick<TournamentInstance, 'playerTeamClubId' | 'registeredTeammates' | 'teamRosters'>,
  player?: GameSession['player'],
): { id: string; name: string }[] {
  const clubId = draw.playerTeamClubId;
  if (!clubId) return [];
  const current = player?.team?.clubId === clubId ? player.roster : undefined;
  const lineup = draw.registeredTeammates ?? (current?.length ? current : undefined)
    ?? (draw.teamRosters?.[clubId] ?? []).filter(p => p.clubId === clubId && p.status === 'starter');
  return lineup.slice(0, 4).map(({ id, name }) => ({ id, name }));
}

function amateurEntry(session: GameSession): TournamentTeamEntry {
  const squad = session.player.amateur;
  if (!squad?.id || !squad.name.trim() || !hasAmateurLineup(session.player)) {
    throw new Error('请先组建或加入一支五人队伍再报名。');
  }
  return { clubId: squad.id, displayName: squad.name, seed: 1, source: 'player' };
}

export function createTournamentInstance(
  session: GameSession,
  tournament: Tournament,
  options: { playerEntry?: boolean } = {},
): TournamentInstance {
  // Registration can happen in December for the next year's edition.
  const season = tournament.year;
  const drawSeed = hashString(`${session.id}:instance-draw:${tournament.id}:${season}`);
  const squadEntry = options.playerEntry && !session.player.team ? amateurEntry(session) : undefined;
  const playerTeamClubId = session.player.team?.clubId ?? squadEntry?.clubId;
  const selected: Club[] = [];
  const seen = new Set<string>();

  if (playerTeamClubId) {
    const playerClub = CLUBS.find((club) => club.id === playerTeamClubId);
    if (playerClub) {
      selected.push(playerClub);
      seen.add(academyParentId(playerClub.id) ?? playerClub.id);
    }
  }

  const ranked = seededClubs(session, tournament);
  for (const club of ranked) {
    if (selected.length >= fieldSizeFor(tournament) - (squadEntry ? 1 : 0)) break;
    const family = academyParentId(club.id) ?? club.id;
    if (seen.has(family)) continue;
    selected.push(club);
    seen.add(family);
  }

  const teams: TournamentTeamEntry[] = [...(squadEntry ? [squadEntry] : []), ...selected.map((club, index) => ({
    clubId: club.id,
    seed: index + 1 + (squadEntry ? 1 : 0),
    source: club.id === playerTeamClubId ? 'player' : sourceForClub(club, tournament),
    ...(tournament.tier === 'major' ? { majorStrength: majorStrength(session, club.id) } : {}),
  } as TournamentTeamEntry))];

  const grouped = (tournament.tier === 'major' && teams.length === 32 && tournament.bracket.length === 6)
    || (tournament.tier === 's-class' && teams.length === 16 && tournament.bracket.length === 4);
  const opponents = grouped ? [] : teams
    .filter((team) => team.clubId !== playerTeamClubId)
    .map((team) => team.clubId);
  // Keep the ranked field intact. Draw every opponent slot together so the
  // other side of the player's bracket isn't always the same two seeds.
  if (playerTeamClubId) shuffleTeams(opponents, drawSeed);
  const playerPath = grouped ? [] : tournament.bracket.map((_, stageIndex) => ({
    stageIndex,
    opponentClubId: opponents[stageIndex % Math.max(1, opponents.length)] ?? '',
  }));

  const matchCounts = stageMatchCounts(teams.length, tournament.bracket.length);
  const stages: TournamentInstanceStage[] = tournament.bracket.map((stage, stageIndex) => {
    const roundId = `${tournament.id}:round-${stageIndex}`;
    const opponentClubId = playerPath[stageIndex]?.opponentClubId;
    const pairings = pairTeams(opponents, playerTeamClubId, opponentClubId).slice(0, matchCounts[stageIndex]);
    return {
      id: roundId,
      name: stage.name,
      type: stageTypeFor(stageIndex, tournament.bracket.length),
      seriesType: stage.seriesType ?? 'bo1',
      matches: pairings.map((pairing, matchIndex) => ({
        id: pairing.playerMatch ? `${roundId}:player` : `${roundId}:match-${matchIndex}`,
        roundId,
        teamAClubId: pairing.teamAClubId,
        teamBClubId: pairing.teamBClubId,
        seriesType: stage.seriesType ?? 'bo1',
        playerMatch: pairing.playerMatch,
        completed: false,
      })),
    };
  });

  const teamRosters = rostersForTeams(session, teams);
  for (const team of teams) team.mapProfile = buildMapProfile(session, team.clubId, teamRosters[team.clubId]);
  const draw: TournamentInstance = {
    starts: addPlans(tournament.year, tournament.signupWeeks === 'always' ? session.player.week : tournament.signupWeeks[0] ?? 1, 2),
    id: `${tournament.id}:${season}`,
    drawSeed,
    tournamentId: tournament.id,
    season,
    status: 'registered',
    teams,
    stages,
    playerTeamClubId,
    playerPath,
    teamRosters,
    registeredTeammates: playerTeamClubId ? registeredTeammatesFor({ playerTeamClubId, teamRosters }, session.player) : undefined,
  };
  return grouped ? drawGroups(draw, ranked.map(c => c.id)) : draw;
}

// A transfer or career ending can interrupt a tournament. Keep played matches
// under their actual club without inventing a final placement or future games.
export function archiveInterruptedEntry(session: GameSession): GameSession {
  const instance = session.activeTournamentInstance;
  const history = session.tournamentHistory ?? [];
  const summary = instance && summarizeTournamentInstance(instance);
  const archive = summary?.playerMatches?.length && !history.some((entry) => entry.id === summary.id);
  return {
    ...session,
    player: { ...session.player, pendingMatch: null, tournamentContext: undefined },
    activeTournamentInstance: null,
    tournamentHistory: archive ? [summary, ...history].slice(0, 20) : session.tournamentHistory,
  };
}

function syncEntryOpponent(session: GameSession, instance: TournamentInstance): GameSession {
  const pending = session.player.pendingMatch!;
  const opponentId = instanceOpponentFor(instance, pending.stageIndex);
  const assigned = assignPendingMatchOpponent({ ...session, activeTournamentInstance: instance }, {
    ...pending,
    tournamentInstanceId: instance.id,
    opponent: pending.opponent?.clubId === opponentId ? pending.opponent : undefined,
  });
  return { ...assigned.session, player: { ...session.player, pendingMatch: assigned.pendingMatch } };
}

// A personal entry follows the player. Keep the draw, including its seeding,
// and exchange seats if the destination already has a berth in the field.
function rebindPersonalEntry(session: GameSession, joining: boolean): GameSession {
  const instance = session.activeTournamentInstance;
  const pending = session.player.pendingMatch;
  const oldId = instance?.playerTeamClubId;
  const clubId = session.player.team?.clubId;
  if (!pending || !clubId || oldId === clubId || (!joining && !oldId) ||
      instance?.status === 'completed' || (instance && (pending.tournamentId !== instance.tournamentId ||
      (pending.tournamentInstanceId && pending.tournamentInstanceId !== instance.id)))) return session;
  const status = transferEntryStatus(pending, instance);
  if (status !== 'carry') {
    // A legacy save may already be waiting for the player to finish a map.
    if (!joining && session.activeEventSequence?.type === 'tournament-series') return session;
    return archiveInterruptedEntry(session);
  }
  const tournament = getTournament(pending.tournamentId, session.player);
  const redraw = () => tournament
    ? syncEntryOpponent(session, drawTournamentInstance(createTournamentInstance(session, tournament)))
    : session;
  if (!instance || !oldId || !instance.teams.some((entry) => entry.clubId === oldId)) return redraw();

  const alreadyEntered = instance.teams.some((entry) => entry.clubId === clubId);
  const sameClub = (id: string, other: string) => (academyParentId(id) ?? id) === (academyParentId(other) ?? other);
  if (instance.teams.some(entry => entry.clubId !== oldId && entry.clubId !== clubId && sameClub(entry.clubId, clubId))) return redraw();
  // The four remaining amateurs cannot keep the vacated berth on their own.
  const alternate = alreadyEntered && oldId.startsWith('player-entry:') && tournament
    ? seededClubs(session, tournament).find((club) => !instance.teams.some((entry) => sameClub(entry.clubId, club.id)))
    : undefined;
  if (alreadyEntered && oldId.startsWith('player-entry:') && !alternate) return redraw();
  const otherId = alternate?.id ?? oldId;
  const mapId = (id: string) => id === oldId ? clubId : id === clubId ? otherId : id;
  const teams = instance.teams.map((entry): TournamentTeamEntry => {
    if (entry.clubId === oldId) return { clubId, seed: entry.seed, groupId: entry.groupId, source: 'player' };
    if (entry.clubId !== clubId) return entry;
    const club = alternate ?? CLUBS.find((candidate) => candidate.id === oldId);
    const source = club && tournament ? sourceForClub(clubForSeason(club, session), tournament) : entry.source;
    return { clubId: otherId, seed: entry.seed, groupId: entry.groupId, source };
  });
  const teamRosters = { ...instance.teamRosters, ...rostersForTeams(session,
    teams.filter((entry) => entry.clubId === clubId || entry.clubId === otherId)) };
  if (!alreadyEntered || alternate) delete teamRosters[oldId];
  for (const team of teams) {
    if (team.clubId !== clubId && team.clubId !== otherId) continue;
    team.mapProfile = buildMapProfile(session, team.clubId, teamRosters[team.clubId]);
    if (tournament?.tier === 'major') team.majorStrength = majorStrength(session, team.clubId);
  }
  const stages = instance.stages.map((stage) => ({
    ...stage,
    matches: stage.matches.map((match) => ({
      ...match,
      teamAClubId: mapId(match.teamAClubId),
      teamBClubId: mapId(match.teamBClubId),
    })),
  }));
  const playerPath = instance.playerPath?.map((path) => ({ ...path, opponentClubId: mapId(path.opponentClubId) }));
  if (!playerPath?.some((path) => path.stageIndex === pending.stageIndex)) return redraw();
  const registeredTeammates = registeredTeammatesFor({ playerTeamClubId: clubId, teamRosters }, session.player);
  return syncEntryOpponent(session, { ...instance, playerTeamClubId: clubId, teams, stages, teamRosters, playerPath, registeredTeammates });
}

export function ensurePlayerTournamentEntry(session: GameSession, joining = false): GameSession {
  const { activeTournamentInstance: instance, player: { pendingMatch: pending } } = session;
  if (!pending || instance && (instance.status === 'completed' || instance.tournamentId !== pending.tournamentId ||
      pending.tournamentInstanceId && pending.tournamentInstanceId !== instance.id)) return session;
  if (!session.player.team && (!instance?.playerTeamClubId || instance.playerTeamClubId.startsWith('player-entry:'))) {
    const seat = instance?.teams.find(t => t.source === 'player' && t.clubId.startsWith('player-entry:'));
    if (instance && !instance.playerTeamClubId && seat) {
      session = { ...session, activeTournamentInstance: { ...instance, playerTeamClubId: seat.clubId } };
    }
    session = restoreAmateurRegistration(session);
    if (!session.player.amateur) return session;
    if (instance?.playerTeamClubId && !seat &&
        !instance.stages.some(s => s.matches.some(m => m.playerMatch))) {
      // Some saves retained just the entry ID beside an NPC-only field.
      session = { ...session, activeTournamentInstance: { ...instance, playerTeamClubId: undefined } };
    }
    if (!instance && session.player.amateur?.source === 'legacy') {
      const tournament = getTournament(pending.tournamentId, session.player);
      if (!tournament || !tournament.bracket[pending.stageIndex]) return session;
      // A pre-draw booking has no seat to patch. Retain its original ID and
      // opponent, and recover played rounds from the journal below.
      const fresh = createTournamentInstance(session, tournament, { playerEntry: !pending.opponent && !pending.stageIndex });
      const draw = drawTournamentInstance({ ...fresh, id: pending.tournamentInstanceId ?? fresh.id });
      if (draw.playerTeamClubId) return syncEntryOpponent(session, draw);
      session = { ...session, activeTournamentInstance: draw };
    }
  }
  let updated = rebindPersonalEntry(restoreMissingEntry(session), joining);
  const draw = updated.activeTournamentInstance;
  if (!draw?.playerTeamClubId) return updated;
  if (!updated.player.pendingMatch?.tournamentInstanceId || (updated.player.amateur && !pending.opponent)) {
    updated = syncEntryOpponent(updated, draw);
  }
  const id = draw.playerTeamClubId;
  const squad = updated.player.amateur;
  // Early saves had a seat and even completed rounds, but only a solo
  // display name. Fill in that seat in place, without rerolling the bracket.
  if (squad?.id === id && !updated.player.team) {
    const team = draw.teams.find(t => t.clubId === id);
    const frozen = draw.teamRosters?.[id];
    const hasRoster = frozen?.length === 4 && frozen.every(p => p.clubId === id && p.status === 'starter');
    const hasLineup = draw.registeredTeammates?.length === 4 &&
      draw.registeredTeammates.every(t => frozen?.some(p => p.id === t.id));
    if (hasRoster && hasLineup && team?.displayName === squad.name && team.mapProfile?.coach.byTeammate) return updated;
    const entry = amateurEntry(updated);
    const teamRosters = hasRoster ? draw.teamRosters! : { ...draw.teamRosters, ...rostersForTeams(updated, [entry]) };
    const registration = registeredTeammatesFor({ playerTeamClubId: id, teamRosters });
    const replacement = { ...entry, ...team, displayName: squad.name,
      mapProfile: buildMapProfile(updated, id, teamRosters[id]) };
    const teams = team ? draw.teams.map(t => t === team ? replacement : t) : [replacement, ...draw.teams];
    return { ...updated, activeTournamentInstance: { ...draw, teams, teamRosters, registeredTeammates: registration } };
  }
  if (draw.registeredTeammates) return updated;
  return { ...updated, activeTournamentInstance: { ...draw, registeredTeammates: registeredTeammatesFor(draw, updated.player) } };
}

// Old registered free-agent saves have a route but no participant in the field.
// Only repair an active player registration, never a world-only tournament or history.
function restoreMissingEntry(session: GameSession): GameSession {
  const instance = session.activeTournamentInstance;
  const pending = session.player.pendingMatch;
  if (!instance || !pending || instance.status === 'completed' || instance.playerTeamClubId ||
    instance.tournamentId !== pending.tournamentId ||
    (pending.tournamentInstanceId && pending.tournamentInstanceId !== instance.id)) return session;

  // Legacy contracted players are immediately rebound to their real club
  // after restoring this missing slot, even if the club already has a berth.
  const entry: TournamentTeamEntry = session.player.team
    ? { clubId: `player-entry:${session.id}`, seed: 1, source: 'player' }
    : amateurEntry(session);
  if (instance.teams.some(team => team.clubId === entry.clubId)) {
    return { ...session, activeTournamentInstance: { ...instance, playerTeamClubId: entry.clubId } };
  }
  const journal = instance.stages.map((_, i) => i < pending.stageIndex
    ? session.history.filter(r => r.eventId === `tournament-${instance.tournamentId}--${i}`).at(-1)
    : undefined);
  const playerPath = instance.stages.map((_, stageIndex) => ({
    stageIndex,
    opponentClubId: (stageIndex === pending.stageIndex ? pending.opponent?.clubId : journal[stageIndex]?.opponentSnapshot?.clubId)
      ?? instanceOpponentFor(instance, stageIndex) ?? instance.teams[stageIndex]?.clubId ?? '',
  }));
  // Never assign a previous loser to a later round if its journal entry
  // predates opponent snapshots.
  for (let i = 0; i < pending.stageIndex; i++) {
    const path = playerPath[i];
    if (!path || journal[i]?.opponentSnapshot || !playerPath.some((p, n) => n !== i && p.opponentClubId === path.opponentClubId)) continue;
    path.opponentClubId = instance.teams.find(t => !playerPath.some(p => p.opponentClubId === t.clubId))?.clubId ?? path.opponentClubId;
  }
  const pathIds = new Set(playerPath.map((path) => path.opponentClubId));
  const missingOpponents: TournamentTeamEntry[] = [...pathIds]
    .filter((clubId) => !instance.teams.some((team) => team.clubId === clubId))
    .map((clubId) => ({ clubId, seed: 0, source: 'qualifier' }));
  const repairedField = [...instance.teams, ...missingOpponents];
  while (repairedField.length >= instance.teams.length) {
    const replaceable = [...repairedField].reverse().find((team) => !pathIds.has(team.clubId));
    if (!replaceable) break;
    repairedField.splice(repairedField.indexOf(replaceable), 1);
  }
  const teams = [entry, ...repairedField]
    .map((team, index) => ({ ...team, seed: index + 1 }));
  const teamRosters = { ...instance.teamRosters, ...rostersForTeams(session, [entry, ...missingOpponents]) };
  for (const team of teams) team.mapProfile ??= buildMapProfile(session, team.clubId, teamRosters[team.clubId]);
  const matchCounts = stageMatchCounts(teams.length, instance.stages.length);
  const stages = instance.stages.map((stage, stageIndex) => {
    const opponent = playerPath.find((path) => path.stageIndex === stageIndex)?.opponentClubId;
    const priorResult = journal[stageIndex];
    const pairings = pairTeams(teams.map((team) => team.clubId), entry.clubId, opponent).slice(0, matchCounts[stageIndex]);
    return {
      ...stage,
      matches: pairings.map((pairing, index) => {
        const existing = !pairing.playerMatch ? stage.matches.find((match) =>
          match.teamAClubId === pairing.teamAClubId && match.teamBClubId === pairing.teamBClubId) : undefined;
        if (existing) return existing;
        return {
          ...pairing,
          id: pairing.playerMatch ? `${stage.id}:player` : `${stage.id}:match-${index}`,
          roundId: stage.id,
          seriesType: stage.seriesType ?? 'bo1' as const,
          completed: pairing.playerMatch && Boolean(priorResult),
          ...(pairing.playerMatch && priorResult ? {
            winnerClubId: priorResult.success ? entry.clubId : opponent,
            score: priorResult.seriesScore
              ? `${priorResult.seriesScore.player}-${priorResult.seriesScore.opponent}`
              : scoreForSeries(stage.seriesType ?? 'bo1', priorResult.success),
          } : {}),
        };
      }),
    };
  });
  const restored: TournamentInstance = {
    // Solo registrations without a berth predate grouped draws. Keep their
    // original stage numbers instead of restarting a later round in groups.
    ...instance, format: undefined, teams, stages, playerTeamClubId: entry.clubId, playerPath,
    registeredTeammates: registeredTeammatesFor({ playerTeamClubId: entry.clubId, teamRosters }),
    teamRosters,
  };
  for (const [i, prior] of journal.entries()) {
    const match = stages[i]?.matches.find(m => m.playerMatch);
    if (!prior?.matchStats || !match) continue;
    Object.assign(match, playerMapReport(restored, match, prior));
    if (instance.performances?.some(p => p.playerId === 'player' && p.clubId === entry.clubId)) continue;
    restored.performances = [...(restored.performances ?? []),
      playerPerformance(instance.id, entry.clubId, session.player.name, prior.matchStats)];
  }
  return {
    ...session,
    player: { ...session.player, pendingMatch: { ...pending, tournamentInstanceId: instance.id } },
    activeTournamentInstance: restored,
  };
}

export function lockTournamentInstance(instance: TournamentInstance): TournamentInstance {
  if (instance.status !== 'registered') return instance;
  return { ...instance, status: 'locked' };
}

export function drawTournamentInstance(instance: TournamentInstance): TournamentInstance {
  if (instance.status === 'completed' || instance.status === 'in-progress' || instance.status === 'drawn') return instance;
  return { ...instance, status: 'drawn' };
}

export function instanceOpponentFor(instance: TournamentInstance | null | undefined, stageIndex: number): string | undefined {
  return instance?.playerPath?.find((path) => path.stageIndex === stageIndex)?.opponentClubId;
}

function scoreForSeries(seriesType: 'bo1' | 'bo3' | 'bo5', won: boolean): string {
  // Old saves can contain the winner without a map record. Only a BO1
  // has a uniquely determined score in that case.
  if (seriesType !== 'bo1') return '未记分';
  return won ? '1-0' : '0-1';
}

function majorStrength(session: GameSession, id: string) {
  const club = previewClubRuntime(session, id);
  const skill = rosterPower(club.fullRoster);
  // The current division reflects the strength of regular practice and
  // opponents. A promoted team inherits that schedule, regardless of its name.
  const circuit = club.tier === 'top' ? 1.5 : club.tier === 'pro' ? 0 : -2;
  const form = Math.max(-1.5, Math.min(1.5, (calculateClubPower(club) - skill) / 4));
  return skill + circuit + form + Math.min(1.5, Math.max(0, computeClubVrsScore(club)) / 120);
}

function playerPower(player: WorldPlayer): number {
  const stats = applyAgeToStats({ ...normalizeWorldPlayer(player).stats, money: 0 }, player.age);
  const form = Math.max(-1.5, Math.min(1.5, player.form * 0.1));
  return stats.agility * 0.26 + stats.constitution * 0.12 + stats.intelligence * 0.24 +
    stats.mentality * 0.22 + stats.experience * 0.16 + form;
}

function rosterPower(roster: WorldPlayer[]): number {
  const starters = roster.filter(p => p.status === 'starter');
  return starters.reduce((sum, player) => sum + playerPower(player), 0) / Math.max(1, starters.length);
}

function startersFor(instance: TournamentInstance, clubId: string): WorldPlayer[] {
  const starters = (instance.teamRosters?.[clubId] ?? []).filter(p => p.clubId === clubId && p.status === 'starter');
  if (clubId !== instance.playerTeamClubId) return starters;
  const registered = registeredTeammatesFor(instance);
  return starters.filter(p => registered.some(teammate => teammate.id === p.id));
}

function standoutPlayerIds(instance: TournamentInstance, clubId: string, matchId: string): string[] {
  const candidates = startersFor(instance, clubId).map(p => ({ id: p.id, weight: Math.exp(playerPower(p) / 4) }));
  const rng = makeRng(hashString(`${drawKey(instance)}:standout:${clubId}:${matchId}`));
  let draw = rng() * candidates.reduce((sum, p) => sum + p.weight, 0);
  for (const candidate of candidates) {
    draw -= candidate.weight;
    if (draw <= 0) return [candidate.id];
  }
  return [];
}

function simulateNonPlayerMatch(instance: TournamentInstance, _stageIndex: number, match: TournamentInstanceStage['matches'][number]): TournamentInstanceStage['matches'][number] {
  const power = (id: string) => instance.teams.find(t => t.clubId === id)?.majorStrength
    ?? rosterPower(instance.teamRosters?.[id] ?? []);
  const series = simulateMapSeries(instance, match, power(match.teamAClubId), power(match.teamBClubId));
  return {
    ...match,
    ...series,
    completed: true,
    standoutPlayerIds: standoutPlayerIds(instance, series.winnerClubId, match.id),
  };
}

function simulateMatchForTeams(
  instance: TournamentInstance,
  stageIndex: number,
  roundId: string,
  matchIndex: number,
  teamAClubId: string,
  teamBClubId: string,
  seriesType: 'bo1' | 'bo3' | 'bo5',
): TournamentInstanceStage['matches'][number] {
  return simulateNonPlayerMatch(instance, stageIndex, {
    id: `${roundId}:ff-${matchIndex}`,
    roundId,
    teamAClubId,
    teamBClubId,
    seriesType,
    playerMatch: false,
    completed: false,
  });
}

type InstanceMatch = TournamentInstanceStage['matches'][number];

function advancingClubs(field: string[], matches: InstanceMatch[]): string[] {
  const played = new Set(matches.flatMap((match) => [match.teamAClubId, match.teamBClubId]));
  const winners = matches.map((match) => match.winnerClubId).filter((id): id is string => Boolean(id));
  return [...winners, ...field.filter((id) => !played.has(id))];
}

// The Major splits its round of 16 over two calendar slots. Prioritize the
// other half for slot two, while honoring a playable fixture in each slot.
function nextField(field: string[], matches: InstanceMatch[], splitRound: boolean): string[] {
  const survivors = advancingClubs(field, matches);
  if (!splitRound) return survivors;
  const winners = new Set(matches.map(m => m.winnerClubId));
  return [...survivors.filter(id => !winners.has(id)), ...survivors.filter(id => winners.has(id))];
}

function rebuildNextStageFromWinners(
  instance: TournamentInstance,
  stages: TournamentInstanceStage[],
  completedStageIndex: number,
): { stages: TournamentInstanceStage[]; playerPath: TournamentInstance['playerPath'] } {
  const playerClubId = instance.playerTeamClubId;
  if (!playerClubId || !stages[completedStageIndex + 1]) {
    return { stages, playerPath: instance.playerPath };
  }

  const matchCounts = stageMatchCounts(instance.teams.length, stages.length);
  let field = instance.teams.map((team) => team.clubId);
  const playerPath = (instance.playerPath ?? []).filter((path) => path.stageIndex <= completedStageIndex);
  const updated = stages.map((stage, index) => {
    const splitRound = stages.length === 6 && index === 1;
    if (index <= completedStageIndex) {
      field = nextField(field, stage.matches.filter((match) => match.completed), splitRound);
      return stage;
    }
    const opponentClubId = field.find((id) => id !== playerClubId);
    if (!opponentClubId) return stage;
    playerPath.push({ stageIndex: index, opponentClubId });
    const pairs = pairTeams(field, playerClubId, opponentClubId).slice(0, matchCounts[index]);
    const matches = pairs.map((pair, matchIndex) => ({
      ...pair,
      id: pair.playerMatch ? `${stage.id}:player` : `${stage.id}:match-${matchIndex}`,
      roundId: stage.id,
      seriesType: stage.seriesType ?? 'bo1' as const,
      completed: false,
    }));
    // Future opponents are provisional. Project only eligible teams into later
    // rounds, and rebuild the projection as soon as real results arrive.
    field = nextField(field, matches.map((match) => ({ ...match, winnerClubId: match.teamAClubId })), splitRound);
    return { ...stage, matches };
  });
  return { stages: updated, playerPath };
}

// Reflect seeds into opposite halves (1–32, 16–17, …). Adjacent seeding
// otherwise guarantees a finalist from the bottom half regardless of form.
function majorDraw(field: string[]) {
  if (field.length !== 32) return field;
  let seeds = [0, 1];
  while (seeds.length < field.length) {
    const last = seeds.length * 2 - 1;
    seeds = seeds.flatMap(seed => [seed, last - seed]);
  }
  return seeds.map(seed => field[seed]!);
}

// Short playable calendars compress several knockout rounds. A background
// cup can play out those rounds in full instead of picking the first two seeds
// (or the first two play-in winners) for the only televised final.
function backgroundCupStages(instance: TournamentInstance): TournamentInstanceStage[] {
  const stages = instance.stages;
  const depth = Math.ceil(Math.log2(instance.teams.length));
  if (instance.playerTeamClubId || !stages.length || stages.length > 2 || depth <= stages.length ||
      stages.some(stage => stage.matches.some(m => m.completed))) return stages;
  const first = stages[0]!;
  return Array.from({ length: depth }, (_, index) => {
    if (index === depth - 1) return stages.at(-1)!;
    if (!index && stages.length === 2) return first;
    const remaining = depth - index;
    return {
      id: `${instance.id}:knockout-${remaining}`,
      type: remaining === 2 ? 'semifinal' : remaining === 3 ? 'quarterfinal' : 'play-in',
      name: remaining === 2 ? '半决赛' : remaining === 3 ? '八强赛' : '入围赛',
      seriesType: 'bo1',
      matches: [],
    };
  });
}

function fastForwardInstance(instance: TournamentInstance): TournamentInstance {
  if (instance.format === 'gsl') return advanceGroups(instance, simulateNonPlayerMatch, true);
  const calendar = backgroundCupStages(instance);
  const expanded = calendar !== instance.stages;
  const matchCounts = expanded
    ? calendar.map((_, i) => i === 0 ? instance.teams.length - 2 ** (calendar.length - 1) : 2 ** (calendar.length - i - 1))
    : stageMatchCounts(instance.teams.length, calendar.length);
  // Backfilling a skipped qualifier can invalidate some of the provisional
  // fixtures. Never eliminate a club before its last real appearance.
  const lastPlayed = new Map<string, number>();
  instance.stages.forEach((stage, index) => {
    for (const match of stage.matches) {
      if (!match.playerMatch || !match.completed) continue;
      lastPlayed.set(match.teamAClubId, index);
      lastPlayed.set(match.teamBClubId, index);
    }
  });
  let field = instance.teams.map((team) => team.clubId);
  const backgroundMajor = !instance.playerTeamClubId && field.length === 32 &&
    instance.teams.every(team => team.majorStrength !== undefined);
  if (backgroundMajor) field = majorDraw(field);
  if (expanded) shuffleTeams(field, hashString(`${drawKey(instance)}:knockout:${field.join(',')}`));
  const stages = calendar.map((stage, index) => {
    const canExit = (id: string) => (lastPlayed.get(id) ?? -1) <= index;
    const limit = matchCounts[index]!;
    const remaining = new Set(field);
    const matches: InstanceMatch[] = [];
    // Saved draws can contain extra finals. Keep the played match ahead of
    // simulations and discard fixtures involving already eliminated clubs.
    const recorded = stage.matches.filter((match) => match.completed && match.winnerClubId)
      .sort((a, b) => Number(Boolean(b.playerMatch)) - Number(Boolean(a.playerMatch)));
    for (const match of recorded) {
      if (matches.length >= limit) break;
      if (!remaining.has(match.teamAClubId) || !remaining.has(match.teamBClubId)) continue;
      if (!canExit(match.winnerClubId === match.teamAClubId ? match.teamBClubId : match.teamAClubId)) continue;
      matches.push(match);
      remaining.delete(match.teamAClubId);
      remaining.delete(match.teamBClubId);
    }
    const rest = [...remaining].filter(canExit);
    for (let i = 0; matches.length < limit && i + 1 < rest.length; i += 2) {
      matches.push(simulateMatchForTeams(
        instance, index, stage.id, matches.length, rest[i]!, rest[i + 1]!, stage.seriesType ?? 'bo1',
      ));
    }
    field = nextField(field, matches, calendar.length === 6 && index === 1);
    return { ...stage, matches };
  });

  return { ...instance, stages };
}

function playerPerformance(tournamentInstanceId: string, clubId: string, playerName: string, stats: MatchStats): TournamentPlayerPerformance {
  const { rating, kills, deaths, assists } = stats;
  return { tournamentInstanceId, clubId, playerId: 'player', playerName, rating, kills, deaths, assists, impact: rating };
}

export function recordPlayerMatchInInstance(
  instance: TournamentInstance,
  stageIndex: number,
  won: boolean,
  matchStats?: MatchStats,
  playerName = '玩家',
  seriesScore?: { player: number; opponent: number },
  forfeited = false,
  game?: Pick<import('../types.js').RoundResult, 'seriesMaps' | 'seriesScore' | 'matchStats' | 'roundCall'>,
): TournamentInstance {
  const playerClubId = instance.playerTeamClubId;
  if (!playerClubId || instance.status === 'completed') return instance;
  const grouped = instance.format === 'gsl';
  if (grouped && !instance.stages[stageIndex]?.matches.some(m => m.playerMatch && !m.completed)) return instance;
  const stages = instance.stages.map((stage, index) => {
    if (index !== stageIndex) return stage;
    const previous = !grouped && stage.matches.find((match) => match.playerMatch && match.completed);
    const prior = stage.priorPlayerMatches ?? [];
    return {
      ...stage,
      // Only the deciding fixture should advance teams in the bracket.
      ...(previous ? { priorPlayerMatches: [...prior, { ...previous, id: `${previous.id}:attempt-${prior.length + 1}` }] } : {}),
      matches: stage.matches.map((match) => {
        if (grouped && (match.completed || !match.playerMatch)) return match;
        if (!match.playerMatch) return match.completed ? match : simulateNonPlayerMatch(instance, stageIndex, match);
        const opponentClubId = match.teamAClubId === playerClubId ? match.teamBClubId : match.teamAClubId;
        return {
          ...match,
          ...(!forfeited ? playerMapReport(instance, match, game) : {}),
          completed: true,
          winnerClubId: won ? playerClubId : opponentClubId,
          score: forfeited ? '退赛' : seriesScore
            ? `${seriesScore.player}-${seriesScore.opponent}`
            : scoreForSeries(match.seriesType, won),
          standoutPlayerIds: forfeited ? [] : won && matchStats && matchStats.rating >= 1.15
            ? ['player'] : standoutPlayerIds(instance, won ? playerClubId : opponentClubId, match.id),
        };
      }),
    };
  });
  const rebuilt = !grouped && won
    ? rebuildNextStageFromWinners(instance, stages, stageIndex)
    : { stages, playerPath: instance.playerPath };
  const updated: TournamentInstance = {
    ...instance,
    status: 'in-progress',
    stages: rebuilt.stages,
    playerPath: rebuilt.playerPath,
    performances: matchStats && !forfeited ? [
      ...(instance.performances ?? []),
      playerPerformance(instance.id, playerClubId, playerName, matchStats),
    ] : instance.performances,
  };
  return grouped ? advanceGroups(updated, simulateNonPlayerMatch) : updated;
}

function awardFor(clubId: string, instance: TournamentInstance, award: string): TournamentPlayerAward {
  const standout = new Map<string, number>();
  for (const stage of instance.stages) {
    for (const match of [...(stage.priorPlayerMatches ?? []), ...stage.matches]) {
      if (!match.completed || match.winnerClubId !== clubId) continue;
      for (const id of new Set(match.standoutPlayerIds)) standout.set(id, (standout.get(id) ?? 0) + 1);
    }
  }
  const performances = (instance.performances ?? []).filter(p =>
    p.tournamentInstanceId === instance.id && p.clubId === clubId && Number.isFinite(p.rating));
  const average = (records: TournamentPlayerPerformance[]) =>
    records.reduce((sum, p) => sum + p.rating, 0) / records.length;
  // Player IDs survive transfers. Resolve them against the registered lineup,
  // and use actual ratings when available. NPCs otherwise have match honors
  // plus an estimate from their playing strength, never their market reputation.
  const candidates = startersFor(instance, clubId).map(p => {
    const records = performances.filter(entry => entry.playerId === p.id);
    const count = standout.get(p.id) ?? 0;
    const rating = records.length ? average(records) : 0.87 + playerPower(p) * 0.015 + count * 0.055;
    return { playerId: p.id, playerName: p.name, count, rating };
  });
  candidates.sort((a, b) => b.count - a.count || b.rating - a.rating || a.playerId.localeCompare(b.playerId));
  const best = candidates[0];
  const player = performances.filter(p => p.playerId === 'player' && clubId === instance.playerTeamClubId);
  if (player.length && (!best || average(player) >= best.rating)) {
    return { clubId, award, playerId: 'player', playerName: player[0]!.playerName ?? '玩家',
      rating: Math.round(average(player) * 100) / 100 };
  }
  if (best) return { clubId, award, playerId: best.playerId, playerName: best.playerName,
    rating: Math.round(best.rating * 100) / 100 };
  // An older save may have no roster snapshot. Never invent an ID or a rating.
  return { clubId, award, playerId: '', playerName: '暂无记录', rating: 0 };
}

function finalPlacementsFor(instance: TournamentInstance, championClubId: string, runnerUpClubId: string): Record<string, number> {
  if (instance.format === 'gsl') return Object.fromEntries(instance.teams.map(team => [team.clubId, team.finalPlacement!]));
  const placements = new Map<string, number>([[championClubId, 1], [runnerUpClubId, 2]]);
  const placeTogether = (clubs: string[]) => {
    const rank = placements.size + 1;
    for (const id of clubs) {
      if (!placements.has(id)) placements.set(id, rank);
    }
  };
  for (const stage of [...instance.stages].reverse()) {
    const winners: string[] = [];
    const losers: string[] = [];
    for (const match of stage.matches) {
      if (!match.completed || !match.winnerClubId) continue;
      winners.push(match.winnerClubId);
      losers.push(match.winnerClubId === match.teamAClubId ? match.teamBClubId : match.teamAClubId);
    }
    // Short cups take only two of the qualifying winners into the final.
    // The remaining winners still rank ahead of everyone they defeated.
    placeTogether(winners);
    placeTogether(losers);
  }
  placeTogether(instance.teams.map((team) => team.clubId));
  return Object.fromEntries(placements);
}

export function completeTournamentInstance(instance: TournamentInstance, playerWonFinal: boolean): TournamentInstance {
  if (instance.status === 'completed' && instance.awards) return instance;
  const resolvedInstance = fastForwardInstance(drawTournamentInstance(lockTournamentInstance(instance)));
  const playerClubId = instance.playerTeamClubId;
  const finalMatch = resolvedInstance.stages[resolvedInstance.stages.length - 1]?.matches[0];
  const championClubId = finalMatch?.winnerClubId
    ?? (playerWonFinal ? playerClubId : undefined)
    ?? resolvedInstance.teams[0]?.clubId ?? '';
  const runnerUpClubId = finalMatch
    ? championClubId === finalMatch.teamAClubId ? finalMatch.teamBClubId : finalMatch.teamAClubId
    : resolvedInstance.teams.find((team) => team.clubId !== championClubId)?.clubId ?? championClubId;
  const finalPlacements = finalPlacementsFor(resolvedInstance, championClubId, runnerUpClubId);
  const teams = resolvedInstance.teams.map((team) => ({
    ...team,
    eliminated: team.clubId !== championClubId,
    finalPlacement: finalPlacements[team.clubId],
  }));
  const winnerMvp = awardFor(championClubId, resolvedInstance, '胜方 MVP');
  const loserMvp = awardFor(runnerUpClubId, resolvedInstance, '败方 MVP');
  return {
    ...resolvedInstance,
    status: 'completed',
    teams,
    awards: {
      championClubId,
      runnerUpClubId,
      winnerMvp,
      loserMvp,
      bestPlayers: [
        { ...winnerMvp, award: '赛事最佳选手' },
        { ...loserMvp, award: '赛事最佳表现' },
      ],
    },
  };
}

export function summarizeTournamentInstance(instance: TournamentInstance): TournamentInstanceSummary {
  const playerTeam = instance.playerTeamClubId
    ? instance.teams.find((team) => team.clubId === instance.playerTeamClubId)
    : undefined;
  return {
    id: instance.id,
    tournamentId: instance.tournamentId,
    season: instance.season,
    championClubId: instance.awards?.championClubId,
    runnerUpClubId: instance.awards?.runnerUpClubId,
    playerTeamClubId: instance.playerTeamClubId,
    playerTeamName: playerTeam?.displayName,
    ...(playerTeam?.clubId.startsWith('player-entry:') ? { registeredTeammates: registeredTeammatesFor(instance) } : {}),
    playerFinalPlacement: playerTeam?.finalPlacement,
    playerPlacementTied: playerTeam?.finalPlacement === undefined
      ? undefined
      : instance.teams.some((team) => team.clubId !== playerTeam.clubId && team.finalPlacement === playerTeam.finalPlacement),
    playerMatches: instance.stages.flatMap((stage) => [
      ...(stage.priorPlayerMatches ?? []),
      ...stage.matches.filter((match) => match.playerMatch && match.completed),
    ]),
    awards: instance.awards,
  };
}
