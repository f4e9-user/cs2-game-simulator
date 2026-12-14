import type { TournamentInstance, TournamentInstanceMatch, TournamentInstanceStage } from '../types.js';
import { makeRng } from './resolver.js';

type Match = TournamentInstanceMatch;
type Simulate = (draw: TournamentInstance, stage: number, match: Match) => Match;
type Pair = [string, string];
type Fixture = { pair: Pair; groupId?: string; groupRound?: Match['groupRound'] };

function loser(m: Match): string {
  return m.winnerClubId === m.teamAClubId ? m.teamBClubId : m.teamAClubId;
}

// One team per pot. For Majors preserve the ranked opening pairs (1–32,
// 2–31, …), but draw the other pair in each group independently of them.
export function drawGroups(draw: TournamentInstance, rankedIds: string[]): TournamentInstance {
  const order = new Map(rankedIds.map((id, i) => [id, i]));
  const rank = (id: string) => order.get(id) ?? Infinity;
  const teams = [...draw.teams].sort((a, b) => rank(a.clubId) - rank(b.clubId))
    .map((t, i) => ({ ...t, seed: i + 1 }));
  const n = teams.length / 4;
  const rng = makeRng(draw.drawSeed!);
  const shuffle = () => {
    const indices = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.min(i, Math.floor(rng() * (i + 1)));
      [indices[i], indices[j]] = [indices[j]!, indices[i]!];
    }
    return indices;
  };
  const second = shuffle();
  const third = n === 8 ? second.map(i => n - 1 - i) : shuffle();
  const fourth = n === 8 ? Array.from({ length: n }, (_, i) => n - 1 - i) : shuffle();
  for (let i = 0; i < n; i++) {
    for (const index of [i, n + second[i]!, n * 2 + third[i]!, n * 3 + fourth[i]!]) {
      teams[index]!.groupId = String.fromCharCode(65 + i);
    }
  }
  const stages = draw.stages.map((s, i): TournamentInstanceStage => ({
    ...s, matches: [],
    type: i === 0 || (n === 8 && i === 1) ? 'group' : n === 8 && i === 2 ? 'round-of-16' : s.type,
  }));
  return advanceGroups({ ...draw, format: 'gsl', teams, stages });
}

// Build only fixtures with two known participants. Stable fixture IDs let a
// saved draw replay its dependencies without re-rolling any completed match.
// All groups finish a wave together before the next opponent is announced.
export function advanceGroups(draw: TournamentInstance, simulate?: Simulate, finish = false): TournamentInstance {
  const groupCount = draw.teams.length / 4;
  const groups = Array.from({ length: groupCount }, (_, i) => {
    const groupId = String.fromCharCode(65 + i);
    const teams = draw.teams.filter(t => t.groupId === groupId).sort((a, b) => a.seed - b.seed);
    return { groupId, ids: teams.map(t => t.clubId) };
  });
  const player = draw.playerTeamClubId;
  const known = new Map(draw.stages.flatMap(s => s.matches.filter(m => m.completed).map(m => [m.id, m] as const)));
  const withdrawn = new Set([...known.values()].filter(m => m.score === '退赛').map(loser));
  const stages = draw.stages.map((stage): TournamentInstanceStage => ({ ...stage, matches: [] }));
  const path = new Map<number, string>();
  const placements = new Map<string, number>();
  const snapshot = (): TournamentInstance => ({
    ...draw, stages,
    playerPath: Array.from(path, ([stageIndex, opponentClubId]) => ({ stageIndex, opponentClubId })),
    teams: draw.teams.map(t => {
      const finalPlacement = placements.get(t.clubId);
      return finalPlacement ? { ...t, eliminated: finalPlacement > 1, finalPlacement } : t;
    }),
  });
  function play(index: number, fixtures: Fixture[]): Match[] | undefined {
    const stage = stages[index]!;
    const pending = fixtures.map(({ pair: [a, b], groupRound, groupId }, i): Match => {
      const id = groupId ? `${stage.id}:${groupId}-${groupRound}-${i % 2}` : `${stage.id}:match-${i}`;
      const previous = known.get(id);
      if (previous) return previous;
      if (b === player) [a, b] = [b, a];
      return {
        id, roundId: stage.id, teamAClubId: a, teamBClubId: b,
        seriesType: stage.seriesType ?? 'bo1', completed: false,
        playerMatch: Boolean(a === player && !finish && !withdrawn.has(a)),
        ...(groupId ? { groupId, groupRound } : {}),
      };
    });
    // When the human exits in groups the first playoff pairings are known,
    // but knockout results must not exist until the following week.
    const pause = !finish && player && placements.has(player) && stage.type !== 'group';
    const wait = !simulate || pause || pending.some(m => m.playerMatch && !m.completed);
    const matches = pending.map(m => {
      if (m.playerMatch) path.set(index, m.teamBClubId);
      if (m.completed || wait) return m;
      // A withdrawal concedes any remaining lower-bracket berth. It is a
      // walkover, so it must not create another game in the player's record.
      if (withdrawn.has(m.teamAClubId) || withdrawn.has(m.teamBClubId)) {
        return { ...m, completed: true, score: '退赛',
          winnerClubId: withdrawn.has(m.teamAClubId) ? m.teamBClubId : m.teamAClubId };
      }
      return simulate!(draw, index, m);
    });
    stage.matches.push(...matches);
    return wait ? undefined : matches;
  }

  const opening = play(0, groups.flatMap(({ ids, groupId }): Fixture[] => [
    { groupId, groupRound: 'opening', pair: [ids[0]!, ids[3]!] },
    { groupId, groupRound: 'opening', pair: [ids[1]!, ids[2]!] },
  ]));
  if (!opening) return snapshot();
  const groupStage = groupCount === 8 ? 1 : 0;
  const second = play(groupStage, groups.flatMap(({ groupId }, i): Fixture[] => {
    const a = opening[i * 2]!;
    const b = opening[i * 2 + 1]!;
    return [
      { groupId, groupRound: 'winners', pair: [a.winnerClubId!, b.winnerClubId!] },
      { groupId, groupRound: 'losers', pair: [loser(a), loser(b)] },
    ];
  }));
  if (!second) return snapshot();
  const deciders = play(groupStage, groups.map(({ groupId }, i) => {
    const winners = second[i * 2]!;
    const losers = second[i * 2 + 1]!;
    placements.set(loser(losers), 3 * groupCount + 1);
    return { groupId, groupRound: 'decider', pair: [loser(winners), losers.winnerClubId!] };
  }));
  if (!deciders) return snapshot();
  for (const m of deciders) placements.set(loser(m), 2 * groupCount + 1);

  // Cross adjacent groups, placing their two qualifiers in opposite halves.
  // Seeds 1 and 2 can only meet in the final if both win their groups.
  let fixtures: Fixture[] = [];
  for (let half = 0; half < 2; half++) {
    for (let i = 0; i < groupCount; i += 2) {
      const first = i + ((i / 2 + half) % 2);
      fixtures.push({ pair: [second[first * 2]!.winnerClubId!, deciders[first ^ 1]!.winnerClubId!] });
    }
  }
  for (let index = groupStage + 1; index < stages.length; index++) {
    const matches = play(index, fixtures);
    if (!matches) break;
    fixtures = [];
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i]!;
      placements.set(loser(m), matches.length + 1);
      if (matches.length === 1) placements.set(m.winnerClubId!, 1);
      else if (i % 2) fixtures.push({ pair: [matches[i - 1]!.winnerClubId!, m.winnerClubId!] });
    }
  }
  return snapshot();
}
