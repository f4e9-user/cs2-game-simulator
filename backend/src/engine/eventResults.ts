import { getClub } from '../data/clubs.js';
import { getTournament, type Tournament } from '../data/tournaments.js';
import type { GameSession, TournamentInstance } from '../types.js';
import { createClubRuntimeState, recordTournamentStanding } from './worldClubs.js';
import { coverTournament } from './rankingPress.js';
import { rememberMajor } from './worldSeason.js';
import { completeTournamentInstance, summarizeTournamentInstance } from './tournamentInstance.js';

function pointsForInstanceResult(tier: Tournament['tier'], result: 'win' | 'deep-run' | 'early-exit'): number {
  const base =
    tier === 'major'
      ? 30
      : tier === 's-class' || tier === 's-open' || tier === 's-closed'
        ? 24
        : tier === 'a'
          ? 18
          : tier === 'b'
            ? 12
            : 8;
  if (result === 'win') return base;
  if (result === 'deep-run') return Math.round(base * 0.55);
  return 0;
}

export function applyTournamentInstanceResultsToWorldClubs(
  session: GameSession,
  instance: TournamentInstance,
  tournament: Tournament | undefined,
): GameSession {
  if (!tournament || !session.worldClubs || !instance.awards) return session;
  const round = session.player.round ?? 0;
  // A choice may have already entered the next planning window. Publish the
  // final, chronicle, and player ratings on the date the draw actually ended.
  const result = session.tournamentHistory?.find(item => item.id === instance.id);
  const asOf = result?.resultYear && result.resultWeek
    ? { ...session.player, year: result.resultYear, week: result.resultWeek, day: 7 }
    : session.player;
  const runtimeByClubId = { ...session.worldClubs.runtimeByClubId };
  for (const team of instance.teams) {
    // A free-agent entry is a player registration, not a persistent world club.
    if (!getClub(team.clubId)) continue;
    const result: 'win' | 'deep-run' | 'early-exit' =
      team.clubId === instance.awards.championClubId
        ? 'win'
        : team.clubId === instance.awards.runnerUpClubId || (team.finalPlacement ?? 99) <= 4
          ? 'deep-run'
          : 'early-exit';
    const existing = runtimeByClubId[team.clubId] ?? createClubRuntimeState(session, team.clubId);
    const positive = result !== 'early-exit';
    runtimeByClubId[team.clubId] = recordTournamentStanding(
      {
        ...existing,
        seasonPoints: Math.max(0, existing.seasonPoints + pointsForInstanceResult(tournament.tier, result)),
        currentForm: Math.max(-100, Math.min(100, existing.currentForm + (positive ? 5 : -4))),
        recentResults: [
          {
            round,
            tournamentId: tournament.id,
            tier: tournament.tier,
            result,
            note: `${tournament.displayName} 赛事实例结果`,
          },
          ...existing.recentResults.filter((entry) => entry.tournamentId !== tournament.id),
        ].slice(0, 6),
        updatedRound: round,
      },
      tournament,
      result,
      instance.awards.winnerMvp?.playerId,
    );
  }
  return {
    ...session,
    worldClubs: {
      ...session.worldClubs,
      ...coverTournament(session.worldClubs, instance, tournament, asOf),
      majorHistory:
        tournament.tier === 'major'
          ? rememberMajor(
              session.worldClubs.majorHistory,
              tournament.id,
              session.worldClubs.season,
              instance.awards,
            )
          : session.worldClubs.majorHistory,
      runtimeByClubId,
    },
  };
}

export function settlePendingPlayoffs(session: GameSession, round: number): GameSession {
  const pool = session.worldClubs;
  const pending = pool?.pendingPlayoffs;
  if (!pending || round < pending.dueRound) return session;
  const event = getTournament(pending.draw.tournamentId);
  const completed = completeTournamentInstance(pending.draw, false);
  const final = completed.stages.at(-1)?.matches[0];
  const finalScore =
    final?.winnerClubId === final?.teamBClubId ? final?.score?.split('-').reverse().join('-') : final?.score;
  const summary = {
    ...summarizeTournamentInstance(completed),
    resultYear: session.player.year,
    resultWeek: session.player.week,
    finalScore,
  };
  return applyTournamentInstanceResultsToWorldClubs(
    {
      ...session,
      worldClubs: { ...pool!, pendingPlayoffs: undefined },
      tournamentHistory: session.tournamentHistory?.map((item) => (item.id === summary.id ? summary : item)),
    },
    completed,
    event,
  );
}
