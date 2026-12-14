import type { GameSession, Player, TournamentInstance, WorldClubPool } from '../types.js';
import { getTournament, type Tournament } from '../data/tournaments.js';
import { getClub } from '../data/clubs.js';
import type {
  ReportEntry,
  TournamentBrowser,
  TournamentLibrary,
  TournamentReport,
} from '../../../shared/tournamentReport.js';
import { entrants, tournamentLines } from './annualRanking.js';
import { playerMapReport } from './matchReport.js';
import type { TournamentSeriesContext } from './tournamentSeries.js';
import { planMapVeto } from './mapPool.js';
import type { KvCache } from '../storage/kv.js';

function listing(draw: TournamentInstance, t: Tournament): ReportEntry {
  return {
    id: draw.tournamentId,
    title: t.displayName ?? t.name,
    tier: t.tier,
    season: draw.season,
    starts: draw.starts,
    status: draw.status,
    mine: !!draw.playerTeamClubId,
  };
}

export function eventReport(
  draw: TournamentInstance,
  t: Tournament,
  player: Player,
  series?: TournamentSeriesContext,
): TournamentReport {
  // Whitelist public fields. Never copy a runtime, player skill, seed for RNG or a club's books.
  const teams = draw.teams.map((team) => ({
    clubId: team.clubId,
    name: team.displayName ?? getClub(team.clubId)?.name ?? '临时队',
    seed: team.seed,
    groupId: team.groupId,
    finalPlacement: team.finalPlacement,
    mapProfile: team.mapProfile,
    members: entrants(draw, team.clubId, player).members.map(({ id, name }) => ({ id, name })),
  }));
  const next = draw.stages.flatMap((s) => s.matches).find((m) => m.playerMatch && !m.completed);
  // A series can be opened from the press between two maps. Only show
  // maps already played. Do not count the series in the standings yet.
  const live =
    next &&
    series &&
    series.maps?.length &&
    series.tournamentId === draw.tournamentId &&
    draw.stages[series.stageIndex]?.matches.includes(next)
      ? {
          ...playerMapReport(draw, next, { seriesMaps: series.maps }),
          score:
            next.teamAClubId === draw.playerTeamClubId
              ? series.playerMapWins + '-' + series.opponentMapWins
              : series.opponentMapWins + '-' + series.playerMapWins,
        }
      : undefined;
  const stages = draw.stages.map(({ priorPlayerMatches, matches, ...stage }) => ({
    ...stage,
    matches: [...(priorPlayerMatches ?? []), ...matches]
      .filter((m) => m.completed || draw.format === 'gsl' || m.roundId === next?.roundId)
      .map((m) => (m === next ? { ...m, veto: m.veto ?? planMapVeto(draw, m), ...live } : m)),
  }));
  return {
    ...listing(draw, t),
    format: draw.format,
    bracketLength: t.bracket.length,
    teams,
    stages,
    lines: tournamentLines(draw, player),
    playerTeamClubId: draw.playerTeamClubId,
    awards: draw.awards,
  };
}

export function archiveReport(
  pool: WorldClubPool,
  draw: TournamentInstance,
  t: Tournament,
  player: Player,
): TournamentLibrary | undefined {
  const prev = pool.reports;
  if (draw.status !== 'completed' || prev?.index.some((entry) => entry.id === t.id)) return prev;
  const report = eventReport(draw, t, player);
  // Bound the working set also for CLI career runs that never persist sessions.
  const recent = [report, ...(prev?.recent ?? [])].slice(0, 10);
  return {
    index: [listing(draw, t), ...(prev?.index ?? [])],
    recent,
    pending: [t.id, ...(prev?.pending ?? [])].slice(0, 10),
  };
}

export function browseTournaments(session: GameSession): TournamentBrowser {
  const draw = session.activeTournamentInstance;
  const t = draw && getTournament(draw.tournamentId);
  const sequence = session.activeEventSequence;
  const series =
    sequence?.type === 'tournament-series' ? (sequence.context as unknown as TournamentSeriesContext) : undefined;
  const active = draw && t ? eventReport(draw, t, session.player, series) : undefined;
  const finishing = session.worldClubs?.pendingPlayoffs?.draw;
  const event = finishing && getTournament(finishing.tournamentId);
  const entries = [
    ...(finishing && event ? [listing(finishing, event)] : []),
    ...(session.worldClubs?.reports?.index ?? []),
  ];
  return {
    entries: draw && t ? [listing(draw, t), ...entries.filter((e) => e.id !== draw.tournamentId)] : entries,
    active,
  };
}

const keyFor = (session: GameSession, id: string) => `tournament-report:${session.id}:${id}`;

export async function readReport(cache: KvCache, session: GameSession, id: string) {
  const lib = session.worldClubs?.reports;
  if (id === session.activeTournamentInstance?.tournamentId) return browseTournaments(session).active;
  const pending = session.worldClubs?.pendingPlayoffs?.draw;
  const event = pending && id === pending.tournamentId && getTournament(id);
  if (pending && event) return eventReport(pending, event, session.player);
  if (!lib?.index.some((entry) => entry.id === id)) return;
  return (
    lib.recent.find((entry) => entry.id === id) ?? (await cache.getJSON<TournamentReport>(keyFor(session, id)))
  );
}

// Persist immutable match sheets once. Keep the latest entry locally for
// immediate reads on eventually consistent stores. Failed writes are retried.
export async function flushReports(cache: KvCache, session: GameSession): Promise<GameSession> {
  const library = session.worldClubs?.reports;
  if (!library?.pending.length || !session.worldClubs) return session;
  const pending = (
    await Promise.all(
      library.pending.map(async (id) => {
        const sheet = library.recent.find((r) => r.id === id);
        if (!sheet) return;
        try {
          await cache.putJSON(keyFor(session, id), sheet);
        } catch {
          return id;
        }
      }),
    )
  ).filter((id): id is string => !!id);
  const recent = library.recent.filter((r, i) => i === 0 || pending.includes(r.id));
  return { ...session, worldClubs: { ...session.worldClubs, reports: { ...library, pending, recent } } };
}
