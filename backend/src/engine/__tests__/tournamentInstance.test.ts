import { addAmateurSquad } from './amateurFixture.js';
import { describe, expect, it } from 'vitest';
import { getTournament } from '../../data/tournaments.js';
import { createSession, initPlayer } from '../gameEngine.js';
import { SessionRepo } from '../../storage/d1.js';
import type { TournamentInstance } from '../../types.js';
import { activateClubRuntime, assignPendingMatchOpponent, previewClubRuntime, resolveClubDisplayInfo } from '../worldClubs.js';
import { worldPlayerToTeammate } from '../npcDevelopment.js';
import {
  completeTournamentInstance,
  createTournamentInstance,
  drawTournamentInstance,
  ensurePlayerTournamentEntry,
  instanceOpponentFor,
  lockTournamentInstance,
  recordPlayerMatchInInstance,
  registeredTeammatesFor,
  summarizeTournamentInstance,
} from '../tournamentInstance.js';

function session() {
  const player = initPlayer({
    name: 'InstanceTester',
    traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
    backgroundId: '',
  });
  return createSession({
    ...player,
    stage: 'pro',
    round: 20,
    year: 1,
    week: 20,
    team: {
      clubId: 'club-cyber-academy',
      name: '龙腾电竞青训',
      tag: 'DRGJ',
      region: '亚太',
      tier: 'youth',
      monthlySalary: 10,
      joinedRound: 1,
    },
  }, 1);
}

function expectConsistentBracket(instance: TournamentInstance) {
  const eliminated = new Set<string>();
  const groupLosses = new Map<string, number>();
  const final = instance.stages.at(-1)!;
  expect(final.matches).toHaveLength(1);
  for (const stage of instance.stages) {
    const played = new Set<string>();
    for (const match of stage.matches) {
      expect(match.completed).toBe(true);
      const teams = [match.teamAClubId, match.teamBClubId];
      for (const id of teams) {
        const key = (match.groupRound ?? '') + id;
        expect(played.has(key)).toBe(false);
        expect(eliminated.has(id)).toBe(false);
        played.add(key);
        if (match.groupId) expect(instance.teams.find(t => t.clubId === id)?.groupId).toBe(match.groupId);
      }
      expect(teams).toContain(match.winnerClubId);
      const loser = teams.find((id) => id !== match.winnerClubId)!;
      if (match.groupRound) {
        const losses = (groupLosses.get(loser) ?? 0) + 1;
        groupLosses.set(loser, losses);
        expect(losses).toBe(['losers', 'decider'].includes(match.groupRound) ? 2 : 1);
        if (losses === 1) continue;
      }
      eliminated.add(loser);
    }
  }
  const match = final.matches[0]!;
  expect(instance.awards?.championClubId).toBe(match.winnerClubId);
  expect(instance.awards?.runnerUpClubId).toBe(
    match.winnerClubId === match.teamAClubId ? match.teamBClubId : match.teamAClubId,
  );
  const standings = instance.teams.map((team) => team.finalPlacement!);
  expect(standings.filter((rank) => rank === 1)).toHaveLength(1);
  expect(standings.filter((rank) => rank === 2)).toHaveLength(1);
  for (const rank of new Set(standings)) {
    expect(rank).toBe(standings.filter((other) => other < rank).length + 1);
  }
}

describe('tournament instance', () => {
  it('uses one berth per organisation even when a first team and junior roster qualify together', () => {
    const save = activateClubRuntime(session(), 'club-dragon-corp', 'test');
    save.worldClubs!.runtimeByClubId['club-dragon-corp']!.tier = 'semi-pro';
    const cup = getTournament('y1-b-03')!;
    const draw = createTournamentInstance(save, cup);
    expect(draw.teams.some(t => t.clubId === 'club-cyber-academy')).toBe(true);
    expect(draw.teams.some(t => t.clubId === 'club-dragon-corp')).toBe(false);
    save.player.team = null;
    const field = createTournamentInstance(save, cup);
    expect(field.teams.filter(t => ['club-cyber-academy', 'club-dragon-corp'].includes(t.clubId)).length).toBeLessThanOrEqual(1);
  });

  it('uses current divisions for opponents, their entry routes and displayed tiers after rollover', () => {
    const save = activateClubRuntime(activateClubRuntime(session(), 'club-rising-force', 'test'), 'club-river-dragon', 'test');
    const pool = save.worldClubs!;
    pool.activeClubIds = ['club-cyber-academy', 'club-rising-force', 'club-river-dragon', 'club-local-wolves'];
    pool.relevantClubIds = [];
    pool.staticClubIds = [];
    pool.runtimeByClubId['club-rising-force']!.tier = 'pro';
    pool.runtimeByClubId['club-river-dragon']!.tier = 'semi-pro';
    const bCup = createTournamentInstance(save, getTournament('y4-b-03')!);
    expect(bCup.teams.map((team) => team.clubId)).not.toContain('club-rising-force');
    expect(bCup.teams).toContainEqual(expect.objectContaining({ clubId: 'club-river-dragon', source: 'regional' }));
    const aCup = createTournamentInstance(save, getTournament('y4-a-01')!);
    expect(aCup.teams).toContainEqual(expect.objectContaining({ clubId: 'club-rising-force', source: 'invite' }));
    expect(aCup.teams).toContainEqual(expect.objectContaining({ clubId: 'club-river-dragon', source: 'qualifier' }));
    expect(resolveClubDisplayInfo(save, 'club-rising-force')?.tier).toBe('pro');
    expect(resolveClubDisplayInfo(save, 'club-river-dragon')?.tier).toBe('semi-pro');
  });

  it.each([false, true])('varies opponents between cups without changing seeds or replaying the draw (solo=%s)', (solo) => {
    const save = session();
    if (solo) {
      save.player.team = null;
      addAmateurSquad(save);
    }
    const firstSeeds = new Set<number>();
    const otherFinalistSeeds = new Set<number>();
    for (const id of ['y1-b-03', 'y1-b-04', 'y1-c-03', 'y1-c-04', 'y1-c-05', 'y1-c-06', 'y1-c-07', 'y1-c-08']) {
      const tournament = getTournament(id)!;
      const draw = createTournamentInstance(save, tournament, { playerEntry: true });
      const replay = createTournamentInstance(save, tournament, { playerEntry: true });
      expect(replay.stages).toEqual(draw.stages);
      expect(replay.playerPath).toEqual(draw.playerPath);
      expect(draw.teams.map((team) => team.seed)).toEqual(draw.teams.map((_, index) => index + 1));

      const firstRound = draw.stages[0]!.matches;
      const clubs = firstRound.flatMap((match) => [match.teamAClubId, match.teamBClubId]);
      expect(clubs.sort()).toEqual(draw.teams.map((team) => team.clubId).sort());
      const first = instanceOpponentFor(draw, 0);
      expect(firstRound.find((match) => match.playerMatch)?.teamBClubId).toBe(first);
      firstSeeds.add(draw.teams.find((team) => team.clubId === first)!.seed);

      const advanced = recordPlayerMatchInInstance(draw, 0, true);
      const finalist = instanceOpponentFor(advanced, 1);
      expect(advanced.stages[0]!.matches.some((match) => !match.playerMatch && match.winnerClubId === finalist)).toBe(true);
      otherFinalistSeeds.add(advanced.teams.find((team) => team.clubId === finalist)!.seed);
    }
    expect(firstSeeds.size).toBeGreaterThan(2);
    expect(otherFinalistSeeds.size).toBeGreaterThan(2);
  });

  it.each([
    ['y1-b-03', 12, 7],
    ['y1-c-03', 8, 5],
  ] as const)('ranks first-round exits by the actual qualifying field in %s', (id, size, rank) => {
    const entered = createTournamentInstance(session(), getTournament(id)!);
    expect(entered.teams).toHaveLength(size);
    const completed = completeTournamentInstance(recordPlayerMatchInInstance(entered, 0, false), false);
    expect(summarizeTournamentInstance(completed)).toMatchObject({
      playerFinalPlacement: rank, playerPlacementTied: true,
    });
    expect(completed.teams.filter((team) => team.finalPlacement === rank)).toHaveLength(size / 2);
    expect(completed.teams.filter((team) => team.finalPlacement === 3)).toHaveLength(size / 2 - 2);
    expectConsistentBracket(completed);
  });

  it.each(['y1-b-03', 'y1-c-03'])('draws a single real final from the %s qualifying winners', (id) => {
    const entered = createTournamentInstance(session(), getTournament(id)!);
    expect(entered.stages.map((stage) => stage.type)).toEqual(['play-in', 'final']);
    expect(entered.stages.at(-1)?.matches).toHaveLength(1);
    const qualified = recordPlayerMatchInInstance(entered, 0, true);
    const winners = qualified.stages[0]!.matches.map((match) => match.winnerClubId);
    expect(qualified.stages[1]?.matches).toHaveLength(1);
    expect(winners).toContain(instanceOpponentFor(qualified, 1));
    for (const won of [true, false]) {
      const completed = completeTournamentInstance(recordPlayerMatchInInstance(qualified, 1, won), won);
      expect(summarizeTournamentInstance(completed)).toMatchObject({
        playerFinalPlacement: won ? 1 : 2, playerPlacementTied: false,
      });
      expectConsistentBracket(completed);
    }
  });

  it('separates Major seeds and advances two teams per group to the round of 16', () => {
    const world=session();
    world.player.team=null;
    const draw=createTournamentInstance(world,getTournament('y1-major-01')!);
    const done=completeTournamentInstance(draw,false);
    expect(done.teams).toHaveLength(32);
    expect(done.teams.every(t=>Number.isFinite(t.majorStrength))).toBe(true);
    const seed = (id: string) => done.teams.find(t=>t.clubId===id)!.seed;
    for(const match of done.stages[0]!.matches)
      expect(seed(match.teamAClubId)+seed(match.teamBClubId)).toBe(33);
    const played=done.stages[2]!.matches.flatMap(m=>[m.teamAClubId,m.teamBClubId]);
    expect(played).toHaveLength(16);
    expect(new Set(played).size).toBe(16);
    expectConsistentBracket(done);
  });

  it('keeps the player’s six Major fixtures on a clean sweep, including their group win', () => {
    let entered = createTournamentInstance(session(), getTournament('y1-major-01')!);
    for (let index = 0; index < 6; index++) entered = recordPlayerMatchInInstance(entered, index, true);
    const done = completeTournamentInstance(entered, true);
    expect(done.teams).toHaveLength(32);
    expect(done.stages.map(s => s.matches.length)).toEqual([16, 24, 8, 4, 2, 1]);
    expect(summarizeTournamentInstance(done).playerMatches?.map(m => m.groupRound))
      .toEqual(['opening', 'winners', undefined, undefined, undefined, undefined]);
    expectConsistentBracket(done);
  });

  it.each(['y1-c-01', 'y1-c-03', 'y1-b-03'])('plays every necessary knockout in a background %s cup', id => {
    const world = session();
    world.player.team = null;
    const finalists = new Set<number>();
    for (let seed = 0; seed < 12; seed++) {
      world.id = 'cup-' + seed;
      const draw = createTournamentInstance(world, getTournament(id)!);
      const done = completeTournamentInstance(draw, false);
      expect(done.stages.flatMap(s => s.matches)).toHaveLength(draw.teams.length - 1);
      expect(done.stages.every(s => s.matches.every(m => m.roundId === s.id))).toBe(true);
      expect(completeTournamentInstance(done, false)).toBe(done);
      expectConsistentBracket(done);
      for (const team of done.teams) if (team.finalPlacement! <= 2) finalists.add(team.seed);
    }
    expect(finalists.size).toBeGreaterThan(4);
  });

  it('awards a transferred starter by repeated performances, ignoring the birth club prefix and the bench', () => {
    const world = session();
    world.player.team = null;
    const draw = createTournamentInstance(world, getTournament('y1-a-01')!);
    const played = completeTournamentInstance(draw, false);
    const club = played.awards!.championClubId;
    const roster = played.teamRosters![club]!;
    const transfer = { ...roster[0]!, id: 'former-club:transfer-prospect-1-abc', name: '冷杉', reputation: 8 };
    const bench = { ...roster[1]!, status: 'bench' as const, reputation: 100 };
    played.teamRosters![club] = [transfer, bench, ...roster.slice(2)];
    for (const [index, stage] of played.stages.entries()) {
      const won = stage.matches.find(m => m.winnerClubId === club)!;
      won.standoutPlayerIds = [bench.id, index ? transfer.id : roster[2]!.id];
    }
    const result = completeTournamentInstance({ ...played, status: 'in-progress', awards: undefined }, false);
    expect(result.awards!.winnerMvp).toMatchObject({ playerId: transfer.id, playerName: transfer.name, clubId: club });
    expect(result.awards!.bestPlayers[0]).toMatchObject({ playerId: transfer.id, playerName: transfer.name });
  });

  it('weights wins and standout selections toward skill even against a famous bench', () => {
    const world = session();
    world.player.team = null;
    const draw = createTournamentInstance(world, getTournament('y1-c-01')!);
    draw.teams = draw.teams.slice(0, 2);
    const [first, second] = draw.teams.map(team => team.clubId) as [string, string];
    for (const clubId of [first, second]) {
      draw.teamRosters![clubId] = draw.teamRosters![clubId]!.map((p, i) => {
        const value = i >= 2 ? 20 : clubId === second ? 2 : i ? 7 : 18;
        return { ...p, age: 24, status: i >= 2 ? 'bench' : 'starter', reputation: !i && clubId === first ? 0 : 100,
          stats: { agility: value, constitution: value, intelligence: value, mentality: value, experience: value } };
      });
    }
    let wins = 0, highlights = 0;
    for (let seed = 0; seed < 150; seed++) {
      const result = completeTournamentInstance({ ...draw, drawSeed: seed }, false);
      const award = result.awards!.winnerMvp;
      expect(draw.teamRosters![award.clubId]!.find(p => p.id === award.playerId)?.status).toBe('starter');
      if (award.clubId === first) wins++;
      if (award.playerId === draw.teamRosters![first]![0]!.id) highlights++;
    }
    expect(wins).toBeGreaterThan(110);
    expect(highlights).toBeGreaterThan(wins * 0.7);
    expect(highlights).toBeLessThan(wins);
  });

  it('keeps the public tournament ID stable while draws, match outcomes and standouts vary by world', () => {
    const world = session();
    world.player.team = null;
    const tournament = getTournament('y1-c-03')!;
    const draw = createTournamentInstance(world, tournament);
    const pairs = new Set<string>(), winners = new Set<string>(), standouts = new Set<string>();
    for (let seed = 0; seed < 24; seed++) {
      const other = createTournamentInstance({ ...world, id: 'draw-' + seed }, tournament);
      expect(other.id).toBe(draw.id);
      // Keep every team, seed, player and skill identical across these worlds.
      const sameField = { ...draw, drawSeed: other.drawSeed };
      const cup = completeTournamentInstance(sameField, false);
      pairs.add(cup.stages[0]!.matches.map(m => m.teamAClubId).join(','));
      const final = completeTournamentInstance({ ...sameField, teams: draw.teams.slice(0, 2) }, false);
      winners.add(final.awards!.championClubId);
      standouts.add(final.awards!.winnerMvp.playerId);
    }
    expect(pairs.size).toBeGreaterThan(2);
    expect(winners.size).toBe(2);
    expect(standouts.size).toBeGreaterThan(2);
    for (const current of [draw, { ...draw, drawSeed: undefined }]) {
      expect(completeTournamentInstance(JSON.parse(JSON.stringify(current)), false))
        .toEqual(completeTournamentInstance(current, false));
    }
  });

  it.each([true, false])('limits both match honors and final MVP to the four registered teammates (won=%s)', won => {
    const world = session();
    const club = world.player.team!.clubId;
    const squad = previewClubRuntime(world, club).fullRoster.filter(p => p.status === 'starter');
    const registered = squad.slice(1, 5);
    world.player.roster = registered.map(p => worldPlayerToTeammate(p, 50));
    const draw = createTournamentInstance(world, getTournament('y1-b-03')!);
    expect(draw.registeredTeammates).toEqual(registered.map(({ id, name }) => ({ id, name })));
    world.player.roster.splice(0, 1, worldPlayerToTeammate(squad[0]!, 50));
    const ids = registered.map(p => p.id);
    expect(registeredTeammatesFor(draw, world.player).map(p => p.id)).toEqual(ids);
    for (let seed = 0; seed < 36; seed++) {
      const result = recordPlayerMatchInInstance({ ...draw, drawSeed: seed }, 0, true);
      const match = result.stages[0]!.matches.find(m => m.playerMatch)!;
      expect(ids).toContain(match.standoutPlayerIds?.[0]);
    }
    const semi = recordPlayerMatchInInstance(draw, 0, true);
    const final = recordPlayerMatchInInstance(semi, 1, won);
    // A save from before the fix can contain match honors for the unused fifth starter.
    for (const stage of final.stages) {
      const match = stage.matches.find(m => m.playerMatch)!;
      if (match.winnerClubId === club) match.standoutPlayerIds = [squad[0]!.id];
    }
    const awards = completeTournamentInstance(final, won).awards!;
    expect(ids).toContain((won ? awards.winnerMvp : awards.loserMvp).playerId);
    expect(awards.bestPlayers.map(p => p.playerId)).not.toContain(squad[0]!.id);
  });

  it('refreshes the actual registration on a transfer and repairs legacy draws once', () => {
    const world = session();
    const tournament = getTournament('y1-b-03')!;
    const draw = createTournamentInstance(world, tournament);
    const original = draw.registeredTeammates;
    expect(original).toHaveLength(4);
    const destination = instanceOpponentFor(draw, 0)!;
    const squad = draw.teamRosters![destination]!.filter(p => p.status === 'starter');
    world.player.team = { ...world.player.team!, clubId: destination };
    world.player.roster = squad.slice(1, 5).map(p => worldPlayerToTeammate(p, 50));
    world.player.pendingMatch = { tournamentId: tournament.id, tier: tournament.tier, name: tournament.name,
      stageIndex: 0, resolveYear: 1, resolveWeek: 20, tournamentInstanceId: draw.id };
    world.activeTournamentInstance = draw;
    const moved = ensurePlayerTournamentEntry(world, true);
    const rebound = moved.activeTournamentInstance!;
    const expected = world.player.roster.map(({ id, name }) => ({ id, name }));
    expect(rebound.registeredTeammates).toEqual(expected);
    expect(rebound.registeredTeammates).not.toEqual(original);
    const legacy = { ...rebound, registeredTeammates: undefined };
    expect(registeredTeammatesFor(legacy)).toEqual(squad.slice(0, 4).map(({ id, name }) => ({ id, name })));
    const restored = ensurePlayerTournamentEntry({ ...moved, activeTournamentInstance: legacy });
    expect(restored.activeTournamentInstance!.registeredTeammates).toEqual(expected);
    expect(ensurePlayerTournamentEntry(restored)).toBe(restored);
  });

  it('uses the whole tournament for the player rating and skips a forfeit as a performance', () => {
    let draw = createTournamentInstance(session(), getTournament('y1-b-03')!);
    const stats = { kills: 21, deaths: 12, assists: 4, headshotRate: 0.4, rating: 1.48, teamScore: 13, enemyScore: 8 };
    draw = recordPlayerMatchInInstance(draw, 0, true, stats, '晓风');
    const final = recordPlayerMatchInInstance(draw, 1, true, { ...stats, rating: 1.22 }, '晓风');
    expect(completeTournamentInstance(final, true).awards!.winnerMvp).toMatchObject({
      playerId: 'player', playerName: '晓风', rating: 1.35,
    });
    const forfeited = recordPlayerMatchInInstance(draw, 1, false, stats, '晓风', undefined, true);
    expect(forfeited.performances).toHaveLength(1);
    expect(forfeited.stages.at(-1)!.matches[0]!.standoutPlayerIds).toEqual([]);
  });

  it.each([
    ['y1-c-01', 8], ['y1-c-03', 8], ['y1-b-03', 12], ['y1-a-01', 16], ['y1-major-01', 32],
  ] as const)('keeps the full %s field and never revives a losing team when fast-forwarding', (id, size) => {
    const world = session();
    world.player.team = null;
    const entered = createTournamentInstance(world, getTournament(id)!);
    expect(entered.teams).toHaveLength(size);
    expectConsistentBracket(completeTournamentInstance(entered, false));
  });

  it.each([
    ['y1-a-01', [0, 1, 2, 3]], ['y1-s-main-01', [0, 0, 1, 2, 3]], ['y1-major-01', [0, 1, 2, 3, 4, 5]],
  ] as const)('preserves played opponents throughout %s', (id, stages) => {
    const tournament = getTournament(id)!;
    let instance = createTournamentInstance(session(), tournament);
    const opponents: string[] = [];
    for (const index of stages) {
      const opponent = instanceOpponentFor(instance, index)!;
      if (index !== stages.at(-1)) expect(opponents).not.toContain(opponent);
      opponents.push(opponent);
      instance = recordPlayerMatchInInstance(instance, index, true);
    }
    const completed = completeTournamentInstance(instance, true);
    const summary = summarizeTournamentInstance(completed);
    expect(summary.playerMatches?.map((match) => match.teamBClubId)).toEqual(opponents);
    expect(summary.championClubId).toBe(instance.playerTeamClubId);
    expect(summary.runnerUpClubId).toBe(opponents.at(-1));
    expectConsistentBracket(completed);
  });

  it.each([false, true])('retains the opening loss, lower bracket run and actual final after a reload (final win=%s)', (winFinal) => {
    const save = session();
    save.id = 'test-4';
    const draw = createTournamentInstance(save, getTournament('y12-s-main-05')!);
    const record = (instance: TournamentInstance, stage: number, won: boolean) =>
      recordPlayerMatchInInstance(instance, stage, won, undefined, '远舟', won ? { player: 2, opponent: 0 } : { player: 1, opponent: 2 });
    const lost = record(draw, 0, false);
    const lower = record(JSON.parse(JSON.stringify(lost)), 0, true);
    const qualified = record(lower, 0, true);
    const semifinal = record(record(qualified, 1, true), 2, true);
    const opponent = instanceOpponentFor(semifinal, 3)!;
    const completed = completeTournamentInstance(record(semifinal, 3, winFinal), winFinal);
    const summary = summarizeTournamentInstance(completed);
    expect(summary.playerMatches?.map((match) => match.score)).toEqual(['1-2', '2-0', '2-0', '2-0', '2-0', winFinal ? '2-0' : '1-2']);
    expect(new Set(summary.playerMatches?.map((match) => match.id)).size).toBe(6);
    expect(summary.playerMatches?.at(-1)?.teamBClubId).toBe(opponent);
    expect(summary.championClubId).toBe(winFinal ? draw.playerTeamClubId : opponent);
    expect(summary.runnerUpClubId).toBe(winFinal ? opponent : draw.playerTeamClubId);
    expect(summary.playerFinalPlacement).toBe(winFinal ? 1 : 2);
    expectConsistentBracket(completed);
  });

  it('preserves the actual player final over additional simulated finals from an old draw', () => {
    const entered = createTournamentInstance(session(), getTournament('y1-b-03')!);
    const qualified = recordPlayerMatchInInstance(entered, 0, true);
    const played = recordPlayerMatchInInstance(qualified, 1, false);
    const winners = played.stages[0]!.matches.map((match) => match.winnerClubId!);
    const final = played.stages[1]!.matches[0]!;
    played.stages[1]!.matches.unshift({
      ...final, id: 'extra-final', playerMatch: false,
      teamAClubId: winners[2]!, teamBClubId: winners[3]!, winnerClubId: winners[2]!,
    });
    const completed = completeTournamentInstance(played, false);
    expect(completed.stages[1]?.matches).toEqual([final]);
    expectConsistentBracket(completed);
  });

  it('requires four teammates and gives their squad a stable entry and matching opponent', () => {
    const solo = session();
    solo.player.team = null;
    const tournament = getTournament('y1-c-01')!;
    expect(() => createTournamentInstance(solo, tournament, { playerEntry: true })).toThrow('五人队伍');
    const squad = addAmateurSquad(solo);
    const original = squad.members;
    squad.members = original.slice(1);
    expect(() => createTournamentInstance(solo, tournament, { playerEntry: true })).toThrow('五人队伍');
    squad.members = original;
    const first = createTournamentInstance(solo, tournament, { playerEntry: true });
    const second = createTournamentInstance(solo, tournament, { playerEntry: true });
    const entry = first.teams.find((team) => team.source === 'player');

    expect(entry).toMatchObject({ clubId: first.playerTeamClubId, displayName: squad.name });
    expect(first.playerTeamClubId).toBe(squad.id);
    expect(first.teamRosters?.[squad.id]).toEqual(squad.members);
    expect(first.registeredTeammates).toEqual(squad.members.map(({ name, id }) => ({ name, id })));
    expect(entry?.mapProfile?.coach.byTeammate).toBe(true);
    expect(squad.members.map(m => m.name)).toContain(entry?.mapProfile?.coach.name);
    expect(first.playerTeamClubId).toBe(second.playerTeamClubId);
    expect(first.teams).toHaveLength(8);
    expect(first.stages[0]?.matches.filter((match) => match.playerMatch)).toHaveLength(1);
    expect(first.stages[0]?.matches.find((match) => match.playerMatch)).toMatchObject({
      teamAClubId: first.playerTeamClubId,
      teamBClubId: instanceOpponentFor(first, 0),
    });
    expect(solo.player.team).toBeNull();
  });

  it('does not insert a free agent into an unregistered world-only tournament', () => {
    const solo = session();
    solo.player.team = null;
    const instance = createTournamentInstance(solo, getTournament('y1-c-01')!);
    expect(instance.playerTeamClubId).toBeUndefined();
    expect(instance.teams.every((team) => team.source !== 'player')).toBe(true);
  });

  it.each([true, false])('repairs an old active solo save on load, idempotently (instance link=%s)', async (hasLink) => {
    const legacy = session();
    legacy.player.team = null;
    const tournament = getTournament('y1-c-01')!;
    legacy.activeTournamentInstance = createTournamentInstance(legacy, tournament);
    const oldOpponent = instanceOpponentFor(legacy.activeTournamentInstance, 0);
    legacy.player.pendingMatch = {
      tournamentId: tournament.id, tier: tournament.tier, name: tournament.name,
      stageIndex: 0, resolveYear: 1, resolveWeek: 20,
      ...(hasLink ? { tournamentInstanceId: legacy.activeTournamentInstance.id } : {}),
    };
    const before = structuredClone(legacy);
    const db = { prepare: () => ({ bind: () => ({ first: async () => ({ data: JSON.stringify(legacy) }) }) }) } as unknown as D1Database;
    const restored = (await new SessionRepo(db).load(legacy.id))!;

    expect(restored.player.amateur?.source).toBe('legacy');
    expect(restored.activeTournamentInstance?.playerTeamClubId).toBe(restored.player.amateur?.id);
    expect(restored.activeTournamentInstance?.registeredTeammates).toHaveLength(4);
    expect(restored.activeTournamentInstance?.teams).toHaveLength(8);
    expect(restored.activeTournamentInstance?.stages[0]?.matches.find((match) => match.playerMatch)?.teamBClubId).toBe(oldOpponent);
    expect(restored.player.pendingMatch?.tournamentInstanceId).toBe(restored.activeTournamentInstance?.id);
    expect(ensurePlayerTournamentEntry(restored)).toBe(restored);
    expect(restored.history).toEqual(before.history);
    expect(restored.tournamentHistory).toEqual(before.tournamentHistory);
    expect(legacy).toEqual(before);
  });

  it('does not repair an unregistered or completed instance', () => {
    const unregistered = session();
    unregistered.player.team = null;
    unregistered.activeTournamentInstance = createTournamentInstance(unregistered, getTournament('y1-c-01')!);
    expect(ensurePlayerTournamentEntry(unregistered)).toBe(unregistered);
    unregistered.activeTournamentInstance.status = 'completed';
    unregistered.player.pendingMatch = { tournamentId: 'y1-c-01', tier: 'c', name: 'C', stageIndex: 0, resolveYear: 1, resolveWeek: 20 };
    expect(ensurePlayerTournamentEntry(unregistered)).toBe(unregistered);
  });

  it('includes a legacy opponent selected outside the old field when the instance link is absent', () => {
    const player = initPlayer({ name: 'LegacySolo', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '' });
    const legacy = createSession(player, 1);
    const tournament = getTournament('y1-c-01')!;
    legacy.activeTournamentInstance = createTournamentInstance(legacy, tournament);
    const pending = { tournamentId: tournament.id, tier: tournament.tier, name: tournament.name, stageIndex: 0, resolveYear: 1, resolveWeek: 3 };
    const assigned = assignPendingMatchOpponent(legacy, pending);
    assigned.session.player.pendingMatch = assigned.pendingMatch;
    const opponent = assigned.pendingMatch.opponent!.clubId;
    expect(legacy.activeTournamentInstance.teams.some((team) => team.clubId === opponent)).toBe(false);

    const repaired = ensurePlayerTournamentEntry(assigned.session);
    const instance = repaired.activeTournamentInstance!;
    expect(instance.teams).toHaveLength(8);
    expect(new Set(instance.teams.map((team) => team.clubId)).size).toBe(8);
    expect(instance.teams.some((team) => team.clubId === opponent)).toBe(true);
    expect(instance.teamRosters?.[opponent]?.length).toBeGreaterThan(0);
    expect(instance.stages[0]?.matches.find((match) => match.playerMatch)?.teamBClubId).toBe(opponent);
    expect(ensurePlayerTournamentEntry(repaired)).toBe(repaired);
  });

  it.each([
    ['y1-major-01', 1, 25], ['y1-major-02', 1, 25],
    ['y1-major-01', 4, 3], ['y1-major-02', 4, 3],
  ] as const)('never revives an amateur side eliminated from %s stage %i', (tournamentId, eliminatedStage, placement) => {
    const solo = session();
    solo.id = createSession(solo.player, 551).id;
    solo.player.team = null;
    addAmateurSquad(solo);
    let instance = createTournamentInstance(solo, getTournament(tournamentId)!, { playerEntry: true });
    const playerId = instance.playerTeamClubId!;
    for (let stage = 0; stage < eliminatedStage; stage++) {
      instance = recordPlayerMatchInInstance(instance, stage, eliminatedStage !== 1);
    }
    instance = recordPlayerMatchInInstance(instance, eliminatedStage, false);
    const completed = completeTournamentInstance(instance, false);
    expect(summarizeTournamentInstance(completed).playerFinalPlacement).toBe(placement);
    expect(completed.awards?.championClubId).not.toBe(playerId);
    expect(completed.awards?.runnerUpClubId).not.toBe(playerId);
    expect(completed.stages.slice(eliminatedStage + 1).flatMap((stage) => stage.matches)
      .some((match) => match.teamAClubId === playerId || match.teamBClubId === playerId)).toBe(false);
  });

  it.each([true, false])('persists an amateur squad’s result and placement after a final (won=%s)', (won) => {
    const solo = session();
    solo.player.team = null;
    const squad = addAmateurSquad(solo);
    let instance = createTournamentInstance(solo, getTournament('y1-c-01')!, { playerEntry: true });
    const opponent = instanceOpponentFor(instance, 0)!;
    instance = recordPlayerMatchInInstance(instance, 0, won, {
      kills: 18, deaths: 12, assists: 4, headshotRate: 0.4, rating: 1.2, teamScore: 13, enemyScore: 8,
    }, solo.player.name);
    const completed = completeTournamentInstance(instance, won);
    const summary = summarizeTournamentInstance(completed);
    expect(summary.playerFinalPlacement).toBe(won ? 1 : 2);
    expect(summary.playerTeamName).toBe(squad.name);
    expect(summary.championClubId).toBe(won ? instance.playerTeamClubId : opponent);
    expect(summary.runnerUpClubId).toBe(won ? opponent : instance.playerTeamClubId);
    expect(summary.playerMatches?.[0]).toMatchObject({
      completed: true, winnerClubId: summary.championClubId,
      teamAClubId: instance.playerTeamClubId, teamBClubId: opponent,
    });
    expect(new Set(completed.stages[0]?.matches.flatMap((match) => [match.teamAClubId, match.teamBClubId])).size)
      .toBe((completed.stages[0]?.matches.length ?? 0) * 2);
  });

  it('creates a deterministic field with the player club and a path opponent per stage', () => {
    const tournament = getTournament('y1-a-01');
    if (!tournament) throw new Error('missing tournament');

    const first = drawTournamentInstance(lockTournamentInstance(createTournamentInstance(session(), tournament)));
    const second = drawTournamentInstance(lockTournamentInstance(createTournamentInstance(session(), tournament)));

    expect(first.id).toBe('y1-a-01:1');
    expect(first.status).toBe('drawn');
    expect(first.playerTeamClubId).toBe('club-cyber-academy');
    expect(first.teams.some((team) => team.clubId === 'club-cyber-academy' && team.source === 'player')).toBe(true);
    expect(first.teams).toHaveLength(16);
    expect(first.playerPath).toHaveLength(tournament.bracket.length);
    expect(first.playerPath?.[0]?.stageIndex).toBe(0);
    expect(instanceOpponentFor(first, 0)).toBe(first.playerPath?.[0]?.opponentClubId);
    expect(first.stages[0]?.matches.length).toBeGreaterThan(1);
    expect(first.teams.map((team) => team.clubId)).toEqual(second.teams.map((team) => team.clubId));
  });

  it('advances tournament instances through registered, locked, and drawn states', () => {
    const tournament = getTournament('y1-a-01');
    if (!tournament) throw new Error('missing tournament');

    const registered = createTournamentInstance(session(), tournament);
    const locked = lockTournamentInstance(registered);
    const drawn = drawTournamentInstance(locked);

    expect(registered.status).toBe('registered');
    expect(locked.status).toBe('locked');
    expect(drawn.status).toBe('drawn');
    expect(drawn.teams).toHaveLength(registered.teams.length);
    expect(drawn.playerPath).toHaveLength(tournament.bracket.length);
    expect(drawn.stages[0]?.matches.some((match) => match.playerMatch)).toBe(true);
  });

  it('uses real roster player ids for non-player standout performances', () => {
    const tournament = getTournament('y1-a-01');
    if (!tournament) throw new Error('missing tournament');
    let instance = createTournamentInstance(session(), tournament);

    instance = recordPlayerMatchInInstance(instance, 0, true, {
      kills: 22,
      deaths: 14,
      assists: 5,
      headshotRate: 0.42,
      rating: 1.34,
      teamScore: 16,
      enemyScore: 11,
    });

    const nonPlayerMatches = instance.stages[0]?.matches.filter((match) => !match.playerMatch) ?? [];
    expect(nonPlayerMatches.length).toBeGreaterThan(0);
    for (const match of nonPlayerMatches) {
      const rosters = [
        ...(instance.teamRosters?.[match.teamAClubId] ?? []),
        ...(instance.teamRosters?.[match.teamBClubId] ?? []),
      ];
      const rosterIds = new Set(rosters.map((player) => player.id));
      expect(rosterIds.size).toBeGreaterThan(0);
      expect(match.standoutPlayerIds?.every((playerId) => rosterIds.has(playerId))).toBe(true);
    }
  });

  it('records player matches and completes awards/history summaries', () => {
    const tournament = getTournament('y1-a-01');
    if (!tournament) throw new Error('missing tournament');
    let instance = createTournamentInstance(session(), tournament);
    const firstOpponent = instance.playerPath?.[0]?.opponentClubId;
    if (!firstOpponent) throw new Error('missing opponent');

    instance = recordPlayerMatchInInstance(instance, 0, true, {
      kills: 22,
      deaths: 14,
      assists: 5,
      headshotRate: 0.42,
      rating: 1.34,
      teamScore: 16,
      enemyScore: 11,
    }, 'InstanceTester');
    const match = instance.stages[0]?.matches.find((m) => m.playerMatch);

    expect(match?.completed).toBe(true);
    expect(match?.winnerClubId).toBe('club-cyber-academy');
    expect(match?.score).toBe('1-0');
    const nonPlayerMatches = instance.stages[0]?.matches.filter((m) => !m.playerMatch) ?? [];
    expect(nonPlayerMatches.length).toBeGreaterThan(0);
    expect(nonPlayerMatches.every((m) => m.completed && m.winnerClubId && m.score && (m.standoutPlayerIds?.length ?? 0) > 0)).toBe(true);

    for (let index = 1; index < tournament.bracket.length; index++) {
      instance = recordPlayerMatchInInstance(instance, index, true);
    }
    const finalOpponent = instanceOpponentFor(instance, tournament.bracket.length - 1);
    const completed = completeTournamentInstance(instance, true);
    const summary = summarizeTournamentInstance(completed);

    expect(completed.status).toBe('completed');
    expect(completed.awards?.championClubId).toBe('club-cyber-academy');
    expect(completed.awards?.runnerUpClubId).toBe(finalOpponent);
    expect(completed.awards?.runnerUpClubId).not.toBe(firstOpponent);
    expectConsistentBracket(completed);
    expect(summary.playerFinalPlacement).toBe(1);
    expect(summary.awards?.winnerMvp).toMatchObject({
      clubId: 'club-cyber-academy',
      playerId: 'player',
      playerName: 'InstanceTester',
      rating: 1.34,
    });
    expect(summary.awards?.winnerMvp.playerName).toBeTruthy();
  });

  it('updates the next player opponent from same-round winners instead of the static precomputed path', () => {
    const tournament = getTournament('y1-a-01');
    if (!tournament) throw new Error('missing tournament');
    let instance = createTournamentInstance(session(), tournament);
    const initialSecondOpponent = instance.playerPath?.[1]?.opponentClubId;

    instance = recordPlayerMatchInInstance(instance, 0, true, {
      kills: 22,
      deaths: 14,
      assists: 5,
      headshotRate: 0.42,
      rating: 1.34,
      teamScore: 16,
      enemyScore: 11,
    });

    const nonPlayerWinner = instance.stages[0]?.matches.find((match) => !match.playerMatch)?.winnerClubId;
    if (!nonPlayerWinner) throw new Error('missing non-player winner');

    expect(instanceOpponentFor(instance, 1)).toBe(nonPlayerWinner);
    expect(initialSecondOpponent).toBeTruthy();
    expect(instance.stages[1]?.matches.find((match) => match.playerMatch)).toMatchObject({
      teamAClubId: 'club-cyber-academy',
      teamBClubId: nonPlayerWinner,
      completed: false,
    });
  });

  it('fast-forwards unresolved non-player bracket after player elimination', () => {
    const tournament = getTournament('y1-a-01');
    if (!tournament) throw new Error('missing tournament');
    let instance = createTournamentInstance(session(), tournament);
    const firstOpponent = instance.playerPath?.[0]?.opponentClubId;
    if (!firstOpponent) throw new Error('missing opponent');

    instance = recordPlayerMatchInInstance(instance, 0, false, {
      kills: 9,
      deaths: 18,
      assists: 2,
      headshotRate: 0.31,
      rating: 0.72,
      teamScore: 7,
      enemyScore: 13,
    });
    const completed = completeTournamentInstance(instance, false);
    const finalStage = completed.stages[completed.stages.length - 1];
    const finalMatch = finalStage?.matches[0];

    expect(completed.status).toBe('completed');
    expect(completed.stages.every((stage) => stage.matches.length > 0 && stage.matches.every((match) => match.completed && match.winnerClubId && match.score))).toBe(true);
    expect(finalMatch?.completed).toBe(true);
    expect(completed.awards?.championClubId).toBe(finalMatch?.winnerClubId);
    expect(completed.awards?.runnerUpClubId).toBe(
      finalMatch?.winnerClubId === finalMatch?.teamAClubId ? finalMatch?.teamBClubId : finalMatch?.teamAClubId,
    );
    expect(completed.awards?.championClubId).not.toBe('club-cyber-academy');
    expect(completed.awards?.winnerMvp.playerId.startsWith(`${completed.awards.championClubId}:`)).toBe(true);
    expect(
      completed.stages
        .flatMap((stage) => stage.matches)
        .flatMap((match) => match.standoutPlayerIds ?? [])
    ).toContain(completed.awards?.winnerMvp.playerId);
    expect(
      completed.stages
        .flatMap((stage) => stage.matches)
        .flatMap((match) => match.standoutPlayerIds ?? [])
    ).toContain(completed.awards?.loserMvp.playerId);
  });

  it('assigns final placements from the elimination round instead of grouping every non-finalist at third', () => {
    const tournament = getTournament('y1-a-01');
    if (!tournament) throw new Error('missing tournament');
    let instance = createTournamentInstance(session(), tournament);

    instance = recordPlayerMatchInInstance(instance, 0, false, {
      kills: 9,
      deaths: 18,
      assists: 2,
      headshotRate: 0.31,
      rating: 0.72,
      teamScore: 7,
      enemyScore: 13,
    });

    const completed = completeTournamentInstance(instance, false);
    const placements = completed.teams.map((team) => team.finalPlacement ?? 0);

    expect(placements.filter((placement) => placement === 1)).toHaveLength(1);
    expect(placements.filter((placement) => placement === 2)).toHaveLength(1);
    expect(placements.filter((placement) => placement === 3)).toHaveLength(2);
    expect(placements.some((placement) => placement > 4)).toBe(true);
    expect(new Set(placements).size).toBeGreaterThan(3);
  });
});
