import { describe, expect, it } from 'vitest';
import { getTournament } from '../../data/tournaments.js';
import { recordRankedTournament } from '../annualRanking.js';
import { recordCompetition } from '../chronicle.js';
import { applyChoice, createSession, endActionPhase, initPlayer } from '../gameEngine.js';
import { recordMatchMedia } from '../leagueMedia.js';
import { simulateMatch } from '../matchSimulator.js';
import { archiveReport, eventReport } from '../tournamentReport.js';
import {
  completeTournamentInstance, createTournamentInstance, ensurePlayerTournamentEntry,
  instanceOpponentFor, recordPlayerMatchInInstance, summarizeTournamentInstance,
} from '../tournamentInstance.js';
import { addAmateurSquad } from './amateurFixture.js';
import { assignPendingMatchOpponent } from '../worldClubs.js';

function fixture(id = 'y1-c-01') {
  const session = createSession(initPlayer({
    name: '山风', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
  }), 51);
  session.id = 'amateur-draw';
  const squad = addAmateurSquad(session);
  const event = getTournament(id)!;
  const draw = createTournamentInstance(session, event, { playerEntry: true });
  session.activeTournamentInstance = draw;
  session.player.pendingMatch = {
    tournamentId: id, tournamentInstanceId: draw.id, tier: event.tier, name: event.name,
    stageIndex: 0, resolveYear: 1, resolveWeek: 3,
  };
  return { session, squad, event, draw };
}

describe('amateur tournament entries', () => {
  it('archives the registered five, including teammate awards, after the squad disbands', () => {
    const { session, squad, event, draw } = fixture();
    const registered = squad.members.map(({ id, name }) => ({ id, name }));
    const lineup = [...registered, { id: 'player', name: session.player.name }];
    const live = eventReport(draw, event, session.player);
    expect(live.teams.find(t => t.clubId === squad.id)?.members).toEqual(lineup);
    // Actual rating is low enough for a teammate to take the award.
    const played = recordPlayerMatchInInstance(draw, 0, true, {
      kills: 6, deaths: 16, assists: 2, headshotRate: 0.35, rating: 0.61, teamScore: 13, enemyScore: 9,
    }, session.player.name);
    const done = completeTournamentInstance(played, true);
    const summary = summarizeTournamentInstance(done);
    const mvp = done.awards!.winnerMvp;
    expect(registered).toContainEqual({ id: mvp.playerId, name: mvp.playerName });
    expect(summary.registeredTeammates).toEqual(registered);
    expect(summary.playerTeamName).toBe(squad.name);
    const pool = session.worldClubs!;
    squad.members[0]!.name = '新昵称';
    squad.members[0]!.stats.experience = 20;
    delete session.player.amateur;
    const report = archiveReport(pool, done, event, session.player)!.recent[0]!;
    expect(report.teams.find(t => t.clubId === squad.id)).toMatchObject({ name: squad.name, members: lineup });
    expect(report.lines.filter(row => row.clubId === squad.id)).toHaveLength(5);
    expect(draw.teamRosters![squad.id]![0]!.stats.experience).not.toBe(20);
    expect(pool.runtimeByClubId[squad.id]).toBeUndefined();
    const ranking = recordRankedTournament(pool, done, event, session.player)!;
    const history = recordCompetition(pool, done, event, session.player);
    for (const { id } of lineup) {
      expect(ranking.records[id]).toMatchObject({ clubs: [squad.name], matches: 1, titles: 1 });
      expect(history.otherWins?.[id]).toBe(1);
    }
    const posts = recordMatchMedia(pool, done, event, session.player).posts;
    const result = posts.find(p => p.kind === 'result')!;
    expect(result.text).toContain(squad.name);
    expect(result.text).toContain(mvp.playerName);
    const interview = posts.find(p => p.kind === 'interview' && p.clubId === squad.id);
    expect(interview).toMatchObject({ role: '业余选手', playerId: mvp.playerId });
    expect(interview!.text).not.toContain('教练');
  });

  it('lets practice and stronger teammates improve the odds without changing professional roles', () => {
    const { session, squad } = fixture();
    const { player } = session;
    Object.assign(player.stats, { agility: 9, experience: 8, intelligence: 8, mentality: 8 });
    const chance = () => simulateMatch(player, 2, () => 0.5).winProb;
    const fresh = chance();
    squad.cohesion = 90;
    const practiced = chance();
    expect(practiced).toBeGreaterThan(fresh);
    for (const m of squad.members) Object.assign(m.stats, { agility: 12, experience: 12, intelligence: 12, mentality: 12 });
    expect(chance()).toBeGreaterThan(practiced);
    expect(player.activeRole).toBeNull();
    expect(player.team).toBeNull();
  });

  it('fills a legacy solo seat in place without replaying the opening match', () => {
    const { session, squad, draw, event } = fixture('y1-b-03');
    const played = recordPlayerMatchInInstance(draw, 0, true);
    session.player.pendingMatch!.stageIndex = 1;
    const oldEntry = played.teams.find(t => t.clubId === squad.id)!;
    oldEntry.displayName = '山风（自由人）';
    delete oldEntry.mapProfile;
    played.teamRosters![squad.id] = [];
    played.registeredTeammates = [];
    session.activeTournamentInstance = played;
    delete session.player.amateur;
    const saved = JSON.stringify(session);
    const restored = ensurePlayerTournamentEntry(session);
    const fixed = restored.activeTournamentInstance!;
    expect(fixed.playerTeamClubId).toBe(squad.id);
    expect(fixed.stages).toEqual(played.stages);
    expect(instanceOpponentFor(fixed, 1)).toEqual(instanceOpponentFor(played, 1));
    const info = eventReport(fixed, event, restored.player).teams.find(t => t.clubId === squad.id)!;
    expect(info.members).toHaveLength(5);
    expect(info.mapProfile?.coach.byTeammate).toBe(true);
    expect(info.name).toBe(restored.player.amateur?.name);
    expect(info.name).not.toContain('自由人');
    expect(ensurePlayerTournamentEntry(restored)).toBe(restored);
    expect(JSON.stringify(session)).toBe(saved);
  });

  it.each(['team missing', 'id missing'])('repairs a partially linked old draw once (%s)', (damage) => {
    const { session, draw, squad, event } = fixture();
    if (damage === 'team missing') {
      session.activeTournamentInstance = { ...createTournamentInstance(session, event), playerTeamClubId: squad.id };
    } else {
      delete draw.playerTeamClubId;
      delete session.player.pendingMatch!.tournamentInstanceId;
      draw.teamRosters![squad.id] = [];
      draw.registeredTeammates = [];
    }
    delete session.player.amateur;
    const restored = ensurePlayerTournamentEntry(session);
    const fixed = restored.activeTournamentInstance!;
    expect(fixed.playerTeamClubId).toBe(squad.id);
    expect(fixed.teams).toHaveLength(draw.teams.length);
    expect(fixed.teams.filter(t => t.source === 'player')).toHaveLength(1);
    expect(restored.player.pendingMatch?.tournamentInstanceId).toBe(fixed.id);
    expect(fixed.registeredTeammates).toHaveLength(4);
    expect(fixed.stages[0]!.matches.filter(m => m.playerMatch)).toHaveLength(1);
    expect(ensurePlayerTournamentEntry(restored)).toBe(restored);
  });

  it('draws a legacy booking with no bracket, then recovers the actual scores and opponent if the bracket is lost', () => {
    const { session, event } = fixture('y1-b-06');
    delete session.player.amateur;
    session.activeTournamentInstance = null;
    const pending = session.player.pendingMatch!;
    pending.tournamentInstanceId = 'previous-booking';
    const old = assignPendingMatchOpponent(session, pending);
    old.session.player.pendingMatch = old.pendingMatch;
    const restored = ensurePlayerTournamentEntry(old.session);
    const opening = restored.activeTournamentInstance!;
    expect(opening.id).toBe('previous-booking');
    expect(opening.registeredTeammates).toHaveLength(4);
    expect(instanceOpponentFor(opening, 0)).toBe(old.pendingMatch.opponent!.clubId);
    expect(ensurePlayerTournamentEntry(restored)).toBe(restored);
    const { week, year } = opening.starts!;
    Object.assign(restored.player, { week, year, round: week - 1, forceMatchResult: 'win' });
    Object.assign(restored.player.pendingMatch!, { resolveWeek: week, resolveYear: year, resolveDay: event.firstDay, currentDay: 1 });
    const played = applyChoice(endActionPhase(restored).session, 'match-play');
    const before = played.session;
    expect(before.player.pendingMatch?.stageIndex).toBe(1);
    delete before.player.amateur;
    before.activeTournamentInstance = null;
    const resumed = ensurePlayerTournamentEntry(before);
    const recovered = resumed.activeTournamentInstance!;
    expect(recovered.performances?.[0]?.rating).toBe(played.result.matchStats?.rating);
    expect(instanceOpponentFor(recovered, 0)).toBe(old.pendingMatch.opponent!.clubId);
    expect(instanceOpponentFor(recovered, 1)).toBe(before.player.pendingMatch!.opponent!.clubId);
    expect(summarizeTournamentInstance(recovered).playerMatches).toMatchObject([{ completed: true, score: '1-0' }]);
    expect(resumed.history).toEqual(before.history);
    expect(ensurePlayerTournamentEntry(resumed)).toBe(resumed);
  });
});
