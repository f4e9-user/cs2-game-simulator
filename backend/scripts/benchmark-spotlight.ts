// From backend, using the same observer, calendar and seed sequence as benchmark-history.ts:
// ./node_modules/.bin/esbuild scripts/benchmark-spotlight.ts --bundle --platform=node --format=esm --outfile=/tmp/spotlight.mjs
// node /tmp/spotlight.mjs 8 20
import { strict as assert } from 'node:assert';
import { createSession } from '../src/engine/session.js';
import { initPlayer } from '../src/engine/player.js';
import { tickWorldClubRuntimes } from '../src/engine/worldClubs.js';
import { getClub } from '../src/data/clubs.js';
import { WEEKS_PER_YEAR } from '../src/engine/constants.js';
import { ANNUAL_MINIMUM } from '../../shared/annualRanking.js';
import type { MediaPost } from '../../shared/leagueMedia.js';

const worlds = Number(process.argv[2] ?? 8);
const seasons = Number(process.argv[3] ?? 20);
const elapsed: number[] = [];
const results = {
  worlds,
  seasons,
  firstSeed: 104,
  followupWeeks: 2,
  media: { decision: 0, result: 0, interview: 0, official: 0, player: 0, rumour: 0, ranking: 0 },
  gossipReplies: 0,
  officialCallbacks: 0,
  rematchReactions: 0,
  duplicatePosts: 0,
  top20: {
    lists: 0,
    full: 0,
    debates: 0,
    disputedCutoffs: 0,
    threeWeekThreads: 0,
    proComments: 0,
    callouts: 0,
    noTitleFirst: 0,
    noTitleTop3: 0,
    noTitleTop5: 0,
  },
  duels: { distinct: 0, metAgain: 0, moved: 0, playedAfterMove: 0, rankingPairsMet: 0 },
  examples: {} as Record<string, unknown>,
};
const { top20, duels, examples } = results;
const toPair = (id: string, other: string) => JSON.stringify([id, other].sort());
for (let seed = 104; seed < 104 + worlds; seed++) {
  let s = createSession(
    initPlayer({ name: '观察者', traitIds: ['tactical-mind', 'aim-god', 'ice-cold'], backgroundId: '' }),
    seed,
  );
  const published = new Map<string, MediaPost>();
  let visible = new Set<string>();
  const origins = new Map<
    string,
    { teams: string[]; names: string[]; season: number; wins: number; origin: string }
  >();
  const moved = new Set<string>(),
    playedAfterMove = new Set<string>(),
    rematches = new Set<string>();
  const challenged = new Map<string, { season: number; games: number }>();
  const met = new Set<string>();
  // The list is released on week 1 of the following year. Observe the last
  // two replies as well so that the final year is judged on equal terms.
  for (let round = 1; round <= seasons * WEEKS_PER_YEAR + results.followupWeeks; round++) {
    const year = 1 + Math.floor(round / WEEKS_PER_YEAR),
      week = 1 + (round % WEEKS_PER_YEAR);
    const before = performance.now();
    s = tickWorldClubRuntimes({ ...s, player: { ...s.player, year, week, round, day: 7 } }, round);
    elapsed.push(performance.now() - before);
    const pool = s.worldClubs!;
    const feed = pool.media?.posts ?? [];
    const nextVisible = new Set<string>();
    assert(feed.length <= 96);
    for (const post of [...feed].reverse()) {
      assert(!nextVisible.has(post.id), 'same post twice on screen: ' + post.id);
      nextVisible.add(post.id);
      if (visible.has(post.id)) continue;
      if (published.has(post.id)) results.duplicatePosts++;
      assert(!published.has(post.id), 'republished a dropped post: ' + post.id);
      if (post.replyTo) assert(published.has(post.replyTo), 'reply before original: ' + post.id);
      assert(post.season === year && post.week === week && post.text.length && post.author.length);
      assert(!post.text.includes('undefined') && !post.text.includes('NaN') && post.playerId !== 'player');
      published.set(post.id, post);
      results.media[post.kind]++;
      if (post.kind === 'rumour') {
        const person = pool.runtimeByClubId[post.clubId!]!.fullRoster.find((p) => p.id === post.playerId);
        assert(person && person.age >= 18 && person.status === 'starter');
      }
      const parent = post.replyTo && published.get(post.replyTo);
      if (parent && parent.kind === 'rumour') {
        assert(post.playerId === parent.playerId && post.kind === 'player');
        results.gossipReplies++;
        examples.rumour ??= { seed, report: parent.text, reply: post.text };
      }
      if (post.kind === 'interview') examples.interview ??= { seed, author: post.author, text: post.text };
      if (post.kind === 'official' && parent && parent.kind === 'official')
        examples.banter ??= { seed, exchange: [parent.text, post.text] };
      if (post.kind === 'official' && post.id.endsWith(':after')) {
        const original = published.get(post.id.slice(0, -6));
        assert(parent && original && post.tournamentId === original.tournamentId);
        results.officialCallbacks++;
        examples.officialCallback ??= {
          seed,
          tournamentId: post.tournamentId,
          exchange: [original, parent, post].map(({ season, week, author, text }) => ({
            season,
            week,
            author,
            text,
          })),
        };
      }
      if (post.kind === 'ranking' && post.tournamentId) {
        results.rematchReactions++;
        examples.followup ??= { seed, year, week, text: post.text };
      }
    }
    visible = nextVisible;
    const list = pool.annualRanking?.history[0];
    if (year > 1 && week === 1) {
      assert(list?.season === year - 1);
      top20.lists++;
      const ranks = list.entries;
      assert.equal(ranks.length, Math.min(20, list.eligible));
      if (ranks.length === 20) top20.full++;
      assert.equal(new Set(ranks.map((e) => e.id)).size, ranks.length);
      for (const [i, e] of ranks.entries()) {
        assert.equal(e.rank, i + 1);
        assert(
          e.matches >= ANNUAL_MINIMUM.matches &&
            e.events >= ANNUAL_MINIMUM.events &&
            e.eliteMatches >= ANNUAL_MINIMUM.eliteMatches,
        );
        assert(e.id !== 'player' && Number.isFinite(e.rating));
        if (e.titles === 0 && e.rank <= 5) {
          top20.noTitleTop5++;
          if (e.rank <= 3) top20.noTitleTop3++;
          if (e.rank === 1) top20.noTitleFirst++;
          examples.withoutTrophy ??= {
            seed,
            season: list.season,
            player: e.name,
            rank: e.rank,
            rating: e.rating,
            matches: e.matches,
          };
        }
      }
      if (list.debate) top20.debates++;
      if (list.debate?.lower.rank === 21) top20.disputedCutoffs++;
    }
    if (list?.debate && week === 3 && list.season === year - 1) {
      const thread = list.discussion!;
      assert.deepEqual([...new Set(thread.map((post) => post.week))], [1, 2, 3]);
      assert(thread.every((post) => published.has(post.id) && post.season === year));
      assert(
        thread.some((post) => post.role === '普通玩家') &&
          thread.some((post) => post.role === '观众') &&
          thread.some((post) => post.role === '评委'),
      );
      top20.threeWeekThreads++;
      if (thread.some((p) => p.role === '职业选手' && p.week === 2)) top20.proComments++;
      if (thread.some((p) => p.role === '职业选手' && p.week === 3)) {
        top20.callouts++;
        const key = toPair(list.debate.higher.id, list.debate.lower.id);
        const duo = pool.chronicle!.rivalries.find(
          (l) => l.kind === 'duel' && toPair(l.leftId, l.rightId) === key,
        );
        assert(duo && duo.lastRankingSeason === list.season);
        challenged.set(key, { season: list.season, games: duo.leftWins + duo.rightWins });
        examples.thread ??= {
          seed,
          season: list.season,
          replies: thread.map(({ week, author, role, text }) => ({ week, author, role, text })),
        };
      }
    }
    const clubs = new Map<string, { id: string; name: string }>();
    for (const club of Object.values(pool.runtimeByClubId)) {
      const team = {
        id: club.business?.orgId ?? club.clubId,
        name: club.displayName ?? getClub(club.clubId)!.name,
      };
      for (const p of club.fullRoster) clubs.set(p.id, team);
    }
    const seen = new Set<string>();
    for (const link of pool.chronicle?.rivalries ?? []) {
      if (link.kind !== 'duel') continue;
      const key = toPair(link.leftId, link.rightId);
      assert(link.leftId !== link.rightId && !seen.has(key));
      seen.add(key);
      const games = link.leftWins + link.rightWins;
      if (games > 1) rematches.add(key);
      const a = clubs.get(link.leftId),
        b = clubs.get(link.rightId);
      if (!a || !b) continue;
      const start = origins.get(key);
      if (!start || start.origin !== link.origin) {
        origins.set(key, {
          teams: [a.id, b.id],
          names: [a.name, b.name],
          season: year,
          wins: games,
          origin: link.origin,
        });
      } else {
        assert(games >= start.wins);
        if (start.teams[0] !== a.id || start.teams[1] !== b.id) {
          moved.add(key);
          // Require a fresh result with both current club names. A transfer
          // alone or a renewed challenge on a ballot does not count.
          if (
            games > start.wins &&
            a.id !== b.id &&
            link.latest.includes(a.name) &&
            link.latest.includes(b.name)
          ) {
            playedAfterMove.add(key);
            examples.transfer ??= {
              seed,
              originSeason: start.season,
              origin: start.origin,
              players: [link.leftName, link.rightName],
              from: start.names,
              to: [a.name, b.name],
              year,
              week,
              result: link.latest,
            };
          }
        }
        start.wins = games;
      }
      const previous = challenged.get(key);
      if (previous && games > previous.games) {
        met.add(key);
        if (!examples.challengeResult) {
          const ballot = pool.annualRanking!.history.find((l) => l.season === previous.season);
          examples.challengeResult = {
            seed,
            season: previous.season,
            year,
            week,
            challenge: ballot?.discussion?.find((p) => p.week === 3)?.text,
            result: link.latest,
          };
        }
      }
    }
  }
  duels.distinct += origins.size;
  duels.metAgain += rematches.size;
  duels.moved += moved.size;
  duels.playedAfterMove += playedAfterMove.size;
  duels.rankingPairsMet += met.size;
  console.error('Completed world', seed);
}
assert.equal(top20.lists, worlds * seasons);
assert.equal(top20.threeWeekThreads, top20.debates);
elapsed.sort((a, b) => a - b);
const percentile = (p: number) => Number(elapsed[Math.floor(elapsed.length * p)]!.toFixed(2));
const performanceMs = {
  ticks: elapsed.length,
  median: percentile(0.5),
  p95: percentile(0.95),
  p99: percentile(0.99),
  total: Math.round(elapsed.reduce((a, b) => a + b, 0)),
};
console.log(JSON.stringify({ ...results, performanceMs }, null, 2));
