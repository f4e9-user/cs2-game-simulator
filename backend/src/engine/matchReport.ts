import type { GameSession, RoundResult, TournamentInstance, TournamentInstanceMatch } from '../types.js';
import { mapProfileFor, planMapVeto } from './mapPool.js';

export function playerMatchPlan(session: GameSession) {
  const draw = session.activeTournamentInstance;
  const pending = session.player.pendingMatch;
  const clubId = draw?.playerTeamClubId;
  if (
    !draw ||
    !pending ||
    !clubId ||
    pending.tournamentId !== draw.tournamentId ||
    (pending.tournamentInstanceId && pending.tournamentInstanceId !== draw.id)
  )
    return;
  const match = draw.stages[pending.stageIndex]?.matches.find((m) => m.playerMatch && !m.completed);
  if (!match) return;
  const opponentId = match.teamAClubId === clubId ? match.teamBClubId : match.teamAClubId;
  return {
    clubId,
    opponentId,
    veto: match.veto ?? planMapVeto(draw, match),
    home: mapProfileFor(draw, clubId),
    away: mapProfileFor(draw, opponentId),
  };
}

export function playerMapReport(
  instance: TournamentInstance,
  match: TournamentInstanceMatch,
  game?: Pick<RoundResult, 'seriesMaps' | 'seriesScore' | 'matchStats' | 'roundCall'>,
): Partial<TournamentInstanceMatch> {
  if (!game || (!game.seriesMaps && (!game.matchStats || match.seriesType !== 'bo1'))) return {};
  const veto = match.veto ?? planMapVeto(instance, match);
  const home = match.teamAClubId === instance.playerTeamClubId;
  const played = game.seriesMaps ?? [
    {
      ...game.matchStats!,
      mapName: game.roundCall?.mapName ?? veto.maps[0]!,
      roundCall: game.roundCall,
    },
  ];
  const maps = played.map((m) => ({
    mapName: m.mapName,
    scoreA: home ? m.teamScore : m.enemyScore,
    scoreB: home ? m.enemyScore : m.teamScore,
  }));
  // A pre-veto save may have started on the old rotation. Never invent a veto for it.
  const recordedVeto = maps.every((m, i) => veto.maps[i] === m.mapName) ? veto : undefined;
  return { maps, veto: recordedVeto, roundCalls: played.flatMap((m) => (m.roundCall ? [m.roundCall] : [])) };
}
