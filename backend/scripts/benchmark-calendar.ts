// Run from backend with Node 22. In-memory careers only, no model or database.
// ./node_modules/.bin/esbuild scripts/benchmark-calendar.ts --bundle --platform=node --format=esm --outfile=/tmp/calendar.mjs
// node /tmp/calendar.mjs
import { strict as assert } from 'node:assert';
import { PLANS_PER_YEAR, dateAt, planDays, playerDate } from '../../shared/calendar.js';
import { resolveLifeStory } from '../../shared/lifeStory.js';
import { buildYearTournaments } from '../src/data/tournaments.js';
import { advanceWithinPlan } from '../src/engine/dailyCalendar.js';
import { startDevelopment } from '../src/engine/development.js';
import { applyAction, applyChoice, createSession, endActionPhase, initPlayer, respondTeamOffer } from '../src/engine/gameEngine.js';
import { makeRng } from '../src/engine/resolver.js';
import { rollTalent } from '../src/engine/talent.js';
import type { GameSession, Player } from '../src/types.js';

function routine(p: Player, action: number) {
  if (p.stress > 54 || p.volatile.fatigue > 58) return 'meditation';
  if (p.stats.money < 9) return 'net-cafe';
  if (p.stats.intelligence < p.stats.agility * .66 && p.round % 3 === 0) return 'structured-training';
  if (p.stats.mentality < p.stats.agility * .65 && p.round % 3 === 1) return 'mental-training';
  return action <= 2 ? 'ranked-grind' : 'rest-day';
}

// Stay unaffiliated all year, including after receiving an offer. Exercise
// the planner the same way whether a scouting report arrives or not.
function season(seed: number) {
  const story = resolveLifeStory({ mode: 'career', roll: seed }, 0);
  const talent = rollTalent('career', makeRng(seed * 71923));
  const p = initPlayer({
    name: '青砚', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
    stats: { agility: 6, intelligence: 5, mentality: 4, constitution: 2, experience: 0, money: 0 },
  });
  let s: GameSession = { ...createSession(startDevelopment(p, story, talent), seed), talent };
  const invites = [];
  const results: string[] = [];
  let days = 0;
  let last = dateAt(1, 1, 0).getTime();
  for (let i = 0; i < PLANS_PER_YEAR * 6 && s.status === 'active' && s.player.year === 1; i++) {
    const player = s.player;
    if (s.phase !== 'action') {
      const choices = s.currentEvent!.choices;
      const choice = choices.find(c => c.id === 'ranked-grind' && player.stress < 47 && player.volatile.fatigue < 48)
        ?? choices.find(c => /rest|relax|ignore|refuse|train|skip|decline|accept-gracefully/.test(c.id)) ?? choices[0]!;
      s = applyChoice(s, choice.id).session;
      continue;
    }
    if (player.pendingOffer) {
      const { clubName, ladderInvite } = player.pendingOffer;
      assert(ladderInvite);
      invites.push({ date: playerDate(player), clubName, tier: ladderInvite.tier, games: ladderInvite.games, elo: ladderInvite.elo });
      s.player = respondTeamOffer(s, false);
    }
    for (let n = 1; n <= 6 && !s.player.restRounds; n++) {
      const id = routine(s.player, n);
      if (s.player.actionPoints < (id === 'net-cafe' ? 35 : id === 'meditation' ? 15 : 30)) break;
      s.player = applyAction(s, 'action-' + id).player;
    }
    assert(!s.player.pendingMatch && !s.player.team);
    const { year, week, actionPoints } = s.player;
    const end = planDays(year, week);
    const jump = advanceWithinPlan(s, end);
    for (let day = 1; day <= end; day++) {
      s = advanceWithinPlan(s, day);
      const today = dateAt(year, week, s.player.day).getTime();
      assert.equal(today - last, 86400000);
      last = today;
      days++;
      assert.equal(s.player.actionPoints, actionPoints);
      assert.equal(s.player.week, week);
      for (const item of s.weeklyNews ?? []) {
        const source = item.source;
        if (source?.year !== year || source.week !== week || source.day !== day) continue;
        if (!item.eventId.startsWith('world-tournament-result:')) continue;
        assert.equal(day, 7);
        assert(source.tournamentId);
        results.push(source.tournamentId);
      }
    }
    assert.deepEqual(s.player, jump.player);
    assert.deepEqual(s.worldClubs?.media, jump.worldClubs?.media);
    assert.deepEqual(s.worldClubs?.tournamentSnapshots, jump.worldClubs?.tournamentSnapshots);
    assert.deepEqual(s.weeklyNews?.map(n => n.eventId), jump.weeklyNews?.map(n => n.eventId));
    s = endActionPhase(s).session;
  }
  assert.equal(s.player.tournamentParticipations, 0);
  assert.equal(s.player.round, PLANS_PER_YEAR);
  assert.equal(playerDate(s.player), '2027年1月1日');
  const scheduled = buildYearTournaments(1, s.player).filter(t => t.change?.kind !== 'cancelled');
  assert.deepEqual(results.sort(), scheduled.map(t => t.id).sort());
  return { seed, days, results: results.length, changes: s.player.scheduleChanges, elo: s.player.ladder?.elo, invites };
}

const random = Math.random;
try {
  const runs = [8, 9, 10].map(seed => {
    Math.random = makeRng(seed + 7184);
    return season(seed);
  });
  assert(runs.some(run => run.invites.length));
  assert(runs.some(run => !run.invites.length));
  console.log(JSON.stringify(runs, null, 2));
} finally {
  Math.random = random;
}
