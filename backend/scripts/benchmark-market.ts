// From backend, run offline with the installed dependencies:
//   ./node_modules/.bin/esbuild scripts/benchmark-market.ts --bundle --platform=node --format=esm --outfile=/tmp/market-bench.mjs
//   node /tmp/market-bench.mjs
// Fix the game-world calendar and vary only the market and sponsorship seeds.
// Returns are measured before cash-out rounding. No trades or rebalancing.
import { strict as assert } from 'node:assert';
import { emptyInvestment } from '../../shared/investment';
import { WEEKS_PER_YEAR } from '../src/engine/constants';
import { createSession, initPlayer } from '../src/engine/gameEngine';
import { settleInvestment } from '../src/engine/investment';
import { tickWorldClubRuntimes } from '../src/engine/worldClubs';
import type { GameSession } from '../src/types';

const samples = 2_000;
const principal = 100_000; // yuan per asset
const worldSeed = 77;
let world = createSession(initPlayer({
  name: '行情检查', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
}), worldSeed);
const calendar: GameSession['worldClubs'][] = [];
for (let week = 1; week <= WEEKS_PER_YEAR; week++) {
  world.player = { ...world.player, week, round: week, day: 7 };
  world = tickWorldClubRuntimes(world, week, 'round');
  calendar.push(world.worldClubs);
}

const stock: number[] = [], fund: number[] = [], balanced: number[] = [];
for (let i = 0; i < samples; i++) {
  const investment = {
    ...emptyInvestment(0), stockYuan: principal, fundYuan: principal, costYuan: 2 * principal,
  };
  const session: GameSession = {
    ...world, id: 'sample-' + i, player: { ...world.player, round: 0, investment },
  };
  for (const [index, clubs] of calendar.entries()) {
    session.worldClubs = clubs;
    session.player.round = session.player.week = index + 1;
    session.player = settleInvestment(session);
  }
  const close = session.player.investment!;
  assert.equal(close.round, WEEKS_PER_YEAR);
  stock.push((close.stockYuan - principal) * 100 / principal);
  fund.push((close.fundYuan - principal) * 100 / principal);
  balanced.push((close.stockYuan + close.fundYuan - 2 * principal) * 100 / (2 * principal));
}

function summarize(returns: number[]) {
  assert(returns.every(Number.isFinite));
  returns.sort((a, b) => a - b);
  const quantile = (p: number) => returns[Math.floor(samples * p)]!.toFixed(2);
  return {
    p5: quantile(.05), p50: quantile(.5), p95: quantile(.95),
    mean: (returns.reduce((sum, v) => sum + v, 0) / samples).toFixed(2),
    lossRate: (returns.filter(v => v < 0).length * 100 / samples).toFixed(2),
  };
}

console.log({ worldSeed, samples, weeks: calendar.length, units: '%' });
console.table({ stock: summarize(stock), fund: summarize(fund), '50/50': summarize(balanced) });
