// Run from backend with Node 22.13+:
//   ./node_modules/.bin/esbuild scripts/benchmark-session.ts --bundle --platform=node --format=esm --outfile=/tmp/career-bench.mjs
//   node /tmp/career-bench.mjs [optional-local-test-fixture.json] [--no-match]
// No network, existing database, API key, or game server is required. All
// writes go to an isolated in-memory SQLite database. Timings include Hono,
// authentication, SQL, serialization, game logic and JSON response parsing.
// They exclude network latency, AI, browser rendering, startup and migration.
// For revision comparisons use the same generated action-phase fixture, Node
// version and host. We restore the original row before each run (outside the
// timed region), warm twice and time ten trials. The full week follows every
// queued decision until the round counter advances, including season changes.
import { strict as assert } from 'node:assert';
import { WEEKS_PER_YEAR } from '../src/engine/constants.js';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import app from '../src/index';
import { resolveLifeStory } from '../../shared/lifeStory';
import { getEventById } from '../src/data/events/index';
import { applyChoice, createSession, initPlayer } from '../src/engine/gameEngine';
import { startDevelopment } from '../src/engine/development';
import { makeRng } from '../src/engine/resolver';
import { rollTalent } from '../src/engine/talent';
import { toPublicEvent } from '../src/engine/events';
import { SessionRepo } from '../src/storage/d1';
import type { Env, GameSession } from '../src/types';

function synthetic(): GameSession {
  const talent = rollTalent('realistic', makeRng(117));
  const player = initPlayer({
    name: '测试选手 🌲', traitIds: ['tactical-mind', 'scapegoat', 'support-soul'], backgroundId: '',
  });
  const session = {
    ...createSession(startDevelopment(player, resolveLifeStory({ mode: 'realistic' }, 475), talent), 17),
    talent,
  };
  const currentEvent = toPublicEvent(getEventById('routine-standard')!);
  const { result } = applyChoice({ ...session, currentEvent, phase: 'event' }, 'structured-training', 20);
  Object.assign(session.player, { year: 16, age: 31, week: 1, round: 15 * WEEKS_PER_YEAR });
  // Repeated narrative deliberately compresses well. Use a full simulated
  // career fixture for a representative distribution of matches and events.
  session.history = Array.from({ length: 1440 }, (_, i) => ({
    ...result, round: Math.ceil(i / 2), playedRound: Math.floor(i / 2) + 1,
    narrative: result.narrative.repeat(4) + ' ' + i,
  }));
  session.weeklyNews = Array.from({ length: 2400 }, (_, i) => ({
    id: 'n-' + i, eventId: 'news-' + i, type: 'broadcast', title: '赛季播报',
    narrative: result.narrative.repeat(8) + ' ' + i, createdAt: result.createdAt,
  }));
  return session;
}

const db = new DatabaseSync(':memory:');
db.exec(readFileSync('schema.sql', 'utf8'));
let reads = 0, writes = 0;
const env = {
  DB: {
    prepare(sql: string) {
      const stmt = db.prepare(sql);
      return { bind: (...args: (string | number | null)[]) => ({
        first: async () => { reads++; return stmt.get(...args); },
        run: async () => { writes++; return { meta: stmt.run(...args) }; },
        all: async () => ({ results: stmt.all(...args) }),
      }) };
    },
  },
  KV: { get: async () => null, put: async () => {} },
  AI_PROVIDER: 'none',
} as unknown as Env;
const fixturePath = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const source: GameSession = fixturePath
  ? JSON.parse(readFileSync(fixturePath, 'utf8'))
  : synthetic();
assert.equal(source.status, 'active');
assert.equal(source.phase, 'action');
if (process.argv.includes('--no-match')) {
  source.player.pendingMatch = null;
  source.activeTournamentInstance = null;
}
assert.ok(source.player.actionPoints >= 45, 'pick a fixture with AP for three meditation actions');
const repo = new SessionRepo(env.DB);
await repo.save(source);
const initial = db.prepare('SELECT data FROM sessions WHERE id = ?').get(source.id)!.data as string;
const restore = db.prepare('UPDATE sessions SET data = ? WHERE id = ?');
console.log({
  fixture: fixturePath ? 'provided' : 'synthetic',
  pendingMatch: Boolean(source.player.pendingMatch),
  week: source.player.round, decisions: source.history.length, news: source.weeklyNews?.length,
  bytes: Buffer.byteLength(JSON.stringify(source)), storedBytes: Buffer.byteLength(initial),
});

async function api(path: string, body?: object) {
  const url = 'https://localhost/api/game/' + source.id + path + '?view=weekly';
  const result = await app.request(url, body ? {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + source.apiToken },
    body: JSON.stringify(body),
  } : {}, env, { waitUntil() {} } as ExecutionContext);
  const data = await result.json();
  assert.ok(result.ok, path + ' HTTP ' + result.status);
  return data;
}

async function measure(operation: string, run: () => Promise<unknown>) {
  const times = [];
  for (let i = -2; i < 10; i++) {
    restore.run(initial, source.id);
    reads = writes = 0;
    const t = performance.now();
    await run();
    if (i >= 0) times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  console.log(operation, {
    medianMs: ((times[4] + times[5]) / 2).toFixed(2), p90Ms: times[8].toFixed(2), reads, writes,
  });
}

const action = () => api('/action', { actionId: 'action-meditation' });
await measure('action', action);
const loaded = await repo.load(source.id);
assert.equal(loaded?.player.actionPoints, source.player.actionPoints - 15);
assert.ok(JSON.stringify(loaded?.history) === JSON.stringify(source.history), 'history changed');
assert.ok(JSON.stringify(loaded?.weeklyNews) === JSON.stringify(source.weeklyNews), 'news changed');
await measure('weekly view', () => api(''));
await measure('full week (3 actions + draw + all decisions)', async () => {
  for (let i = 0; i < 3; ++i) await action();
  let view = await api('/end-action-phase', {});
  for (let i = 0; i < 32 && view.player.round === source.player.round; ++i) {
    assert.ok(view.currentEvent?.choices?.length, 'no available choice this week');
    view = await api('/choice', { choiceId: view.currentEvent.choices[0].id });
  }
  assert.equal(view.player.round, source.player.round + 1, 'week did not finish');
});
db.close();
