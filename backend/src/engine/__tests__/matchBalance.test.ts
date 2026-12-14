import { describe, expect, it } from 'vitest';
import type { Player, Teammate } from '../../types.js';
import { getTournament } from '../../data/tournaments.js';
import { initPlayer } from '../player.js';
import { simulateMatch, type MatchContext } from '../matchSimulator.js';
import { buildTournamentMapResolveResult } from '../match.js';
import { buildTournamentBreakEvent, requiredWins } from '../tournamentSeries.js';
import { applyStateDeltaModifiers } from '../stateModifiers.js';
import { makeRng } from '../resolver.js';
import { clampFatigue, clampFeel, clampTilt, hashString } from '../utils.js';

// From backend: VITE_MATCH_BALANCE=1 npm test -- src/engine/__tests__/matchBalance.test.ts --reporter=verbose --silent=false
// Use the same map streams across scenarios to isolate changes in skills and opponent power.
const report = (import.meta as ImportMeta & { env: Record<string, string> }).env.VITE_MATCH_BALANCE === '1';
const samples = report ? 5000 : 256;

function support(agility: number, intelligence: number, experience: number, mentality: number,
  constitution: number, age: number, rosterPower = 5): Player {
  const stats = { agility: rosterPower, intelligence: rosterPower, experience: rosterPower, mentality: rosterPower };
  const starter = (role: Teammate['role'], id: string, traits: string[]): Teammate => ({
    id, name: id, role, traits, personality: 'grinder', growthSpent: 0, chemistry: 62, stats,
  });
  return {
    ...initPlayer({ name: '辅助', traitIds: ['tactical-mind', 'scapegoat', 'support-soul'], backgroundId: '' }),
    age, activeRole: 'Support', activeRoleRounds: 19, teamTrust: 35,
    stats: { agility, intelligence, experience, mentality, constitution, money: 20 },
    volatile: { feel: 0, tilt: 0, fatigue: 25 },
    team: {
      clubId: 'club-school-team', name: '校队', tag: 'SCH', region: '本地',
      tier: 'youth', monthlySalary: 6, joinedRound: 3,
    },
    roster: [
      starter('Lurker', 'one', ['solo', 'steady']),
      starter('Lurker', 'two', ['solo', 'steady']),
      starter('IGL', 'three', ['selfless', 'support']),
      starter('AWPer', 'four', ['mechanical', 'aimer', 'ego']),
    ],
  };
}

const early = support(5.54, 3.27, 2.52, 4.20, 4, 18);
const mid = support(6.31, 3.59, 5.31, 3.88, 4.33, 18);
const yearEnd = support(8.16, 3.85, 10.63, 3.88, 4.65, 18);
const developed = support(11, 8, 15, 8, 8, 19);
const pro = support(14, 14, 15, 14, 14, 19, 12);
const elite = support(18, 18, 18, 18, 18, 19, 16);

function sampleSeries(base: Player, id: string, stageIndex: number, power: number, form: number) {
  const tournament = getTournament(id)!;
  const stage = tournament.bracket[stageIndex]!;
  const target = !stage.seriesType || stage.seriesType === 'bo1' ? 1 : requiredWins(stage.seriesType);
  const context: MatchContext = {
    tier: tournament.tier, progressionTier: tournament.progressionTier, entryType: tournament.entryType,
    effectiveDifficulty: tournament.baseDifficulty + stage.difficultyBonus, stageIndex,
    opponent: { power, form, vrsScore: 10 },
  };
  // Hold preparation constant. Apply actual map fatigue, feel and tilt, then a successful water break.
  const waterBreak = buildTournamentBreakEvent(tournament, stageIndex, 1).choices
    .find(choice => choice.id === 'break-recover')!.success.stateDelta!.fatigue!;
  let firstMap = 0;
  let series = 0;
  for (let seed = 0; seed < samples; seed++) {
    const player = { ...base, volatile: { ...base.volatile } };
    let wins = 0;
    let losses = 0;
    for (let map = 1; wins < target && losses < target; map++) {
      const rng = makeRng(hashString(`sim-${seed}:12:tournament-series-y1-c-03-1-map-${map}:match-play:map-${map}`));
      const sim = simulateMatch(player, context, rng);
      if (map === 1 && sim.won) firstMap++;
      if (sim.won) wins++;
      else losses++;
      if (wins === target || losses === target) break;
      const result = buildTournamentMapResolveResult(player, sim);
      const { fatigueDelta } = applyStateDeltaModifiers(player,
        { fatigueDelta: result.fatigueDelta, stressDelta: 0 }, { actionTag: 'match', source: 'match' });
      const state = player.volatile;
      state.feel = clampFeel(state.feel + result.feelDelta);
      state.tilt = clampTilt(state.tilt + result.tiltDelta);
      state.fatigue = clampFatigue(state.fatigue + fatigueDelta);
      if (state.tilt >= 2 && state.feel > 1) state.feel = clampFeel(state.feel - 0.5);
      if (state.fatigue >= 85 && state.feel > 0) state.feel = clampFeel(state.feel - 1);
      state.fatigue = clampFatigue(state.fatigue + waterBreak);
    }
    if (wins === target) series++;
  }
  return { firstMap: firstMap / samples, series: series / samples };
}

describe('tournament balance across fixed session seeds', () => {
  const context: MatchContext = {
    tier: 'b', progressionTier: 'b', entryType: 'direct_signup', stageIndex: 1,
    effectiveDifficulty: 3, opponent: { power: 12, form: 0, vrsScore: 10 },
  };

  it('counts form through club power once and still distinguishes stronger opponents', () => {
    const chance = (power: number, form: number) => simulateMatch(yearEnd, {
      ...context, opponent: { power, form, vrsScore: 10 },
    }, makeRng(42)).winProb;
    expect(chance(12, 0)).toBe(chance(12, 90));
    expect(chance(8, 0)).toBeGreaterThan(chance(12, 0));
    expect(chance(12, 0)).toBeGreaterThan(chance(18, 0));
  });

  it.each(['Support', 'IGL'] as const)('allows %s to contribute through decisions at the same aim', activeRole => {
    const base = { ...yearEnd, activeRole };
    const trained = { ...base, stats: { ...base.stats, intelligence: 14, mentality: 13 } };
    const before = simulateMatch(base, context, makeRng(42));
    const after = simulateMatch(trained, context, makeRng(42));
    expect(after.winProb - before.winProb).toBeGreaterThan(0.12);
    expect(after.winProb).toBeGreaterThan(simulateMatch({ ...trained, activeRole: null }, context, makeRng(42)).winProb);
  });

  it('keeps a rookie win with a low rating from cooling down the next map', () => {
    const win = simulateMatch(early, context, () => 0);
    expect(win.won).toBe(true);
    expect(win.rating).toBeLessThan(1);
    expect(win.feelDelta).toBe(0);
    expect(simulateMatch(early, context, () => 0.99).feelDelta).toBeLessThan(0);
  });

  it.each([
    ['C early', early, 'y1-c-03', 1, 12.1, 30, 0.06, 0.21],
    ['C midyear', mid, 'y1-c-03', 1, 12.1, 30, 0.15, 0.31],
    ['C year-end', yearEnd, 'y1-c-03', 1, 12.1, 30, 0.40, 0.61],
    ['C ordinary opponent', yearEnd, 'y1-c-03', 1, 6, 0, 0.54, 0.76],
    ['B play-in early', early, 'y1-b-03', 0, 23.7, 98, 0.20, 0.39],
    ['B play-in year-end', yearEnd, 'y1-b-03', 0, 23.7, 98, 0.44, 0.65],
    ['B year-end', yearEnd, 'y1-b-03', 1, 19.2, 75, 0.17, 0.39],
    ['B developed', developed, 'y1-b-03', 1, 19.2, 75, 0.60, 0.81],
    ['A pro', pro, 'y1-a-01', 3, 20, 35, 0.46, 0.69],
    ['S pro', pro, 'y1-s-main-01', 3, 22, 45, 0.20, 0.41],
    ['S elite', elite, 'y1-s-main-01', 3, 22, 45, 0.59, 0.82],
    ['Major elite', elite, 'y1-major-02', 5, 22, 45, 0.30, 0.54],
  ] as const)('%s', (label, player, id, stage, power, form, min, max) => {
    const { firstMap, series } = sampleSeries(player, id, stage, power, form);
    if (report) console.log(`${label}  n=${samples}  map=${(100 * firstMap).toFixed(1)}%  series=${(100 * series).toFixed(1)}%`);
    expect(series).toBeGreaterThan(min);
    expect(series).toBeLessThan(max);
  }, 30_000);
});
