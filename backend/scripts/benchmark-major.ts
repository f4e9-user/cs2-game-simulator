// In backend:
// ./node_modules/.bin/esbuild scripts/benchmark-major.ts --bundle --platform=node --format=esm --outfile=/tmp/benchmark-major.mjs
// node /tmp/benchmark-major.mjs
import { strict as assert } from 'node:assert';
import { getClub } from '../src/data/clubs.js';
import { getTournament } from '../src/data/tournaments.js';
import { initPlayer } from '../src/engine/player.js';
import { createSession } from '../src/engine/session.js';
import { completeTournamentInstance, createTournamentInstance } from '../src/engine/tournamentInstance.js';
import type { ClubTier } from '../src/types.js';

// Vary the initial world seed and tournament year, with no player entry or
// pre-existing transfers. This isolates the draw and series probabilities.
const player = initPlayer({
  name: '比赛验证',
  traitIds: ['tactical-mind', 'aim-god', 'ice-cold'],
  backgroundId: '',
});
const appearances: Record<ClubTier, number> = { youth: 0, 'semi-pro': 0, pro: 0, top: 0 };
const titles = { ...appearances };
const samples = 1000;
for (let i = 0; i < samples; i++) {
  const world = createSession(player, 516 + i);
  const year = (i % 12) + 1;
  world.player = { ...world.player, year };
  const major = getTournament(`y${year}-major-01`)!;
  const draw = createTournamentInstance(world, major);
  const result = completeTournamentInstance(draw, false);
  assert.equal(draw.teams.length, 32);
  const eliminated = new Set<string>();
  for (const stage of result.stages) {
    for (const match of stage.matches) {
      assert(match.winnerClubId);
      assert(!eliminated.has(match.teamAClubId) && !eliminated.has(match.teamBClubId));
      eliminated.add(match.winnerClubId === match.teamAClubId ? match.teamBClubId : match.teamAClubId);
    }
  }
  assert.equal(eliminated.size, 31);
  const champion = result.awards!.championClubId;
  assert(!eliminated.has(champion));
  for (const team of draw.teams) appearances[getClub(team.clubId)!.tier]++;
  titles[getClub(champion)!.tier]++;
}
console.log({ samples, appearances, titles });
