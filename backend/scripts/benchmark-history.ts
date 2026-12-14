// From backend, using the real calendar with a non-playing observer:
// ./node_modules/.bin/esbuild scripts/benchmark-history.ts --bundle --platform=node --format=esm --outfile=/tmp/history.mjs
// node /tmp/history.mjs 8 20
import { strict as assert } from 'node:assert';
import { WEEKS_PER_YEAR } from '../src/engine/constants.js';
import { academyParentId, academyIdentity } from '../../shared/clubNames.js';
import { createSession } from '../src/engine/session.js';
import { initPlayer } from '../src/engine/player.js';
import { tickWorldClubRuntimes } from '../src/engine/worldClubs.js';
import { buildWorldOverview } from '../src/engine/worldNews.js';
import { CLUBS, getClub } from '../src/data/clubs.js';
import type { MarketStoryKind } from '../../shared/playerMarket.js';

const worlds = Number(process.argv[2] ?? 8);
const seasons = Number(process.argv[3] ?? 20);
const counts = {
  worlds,
  seasons,
  clubSeasons: 0,
  academy: { packages: 0, internalReplacements: 0, firstTeamCallUps: 0, rebuilt: 0 },
  investments: 0,
  cuts: 0,
  insolvent: 0,
  closures: 0,
  press: { rumours: 0, confirmed: 0, denied: 0, closureAfterReport: 0, direct: 0, investment: 0 },
  risingRegions: 0,
  legacyClubs: 0,
  legends: 0,
  personalRematches: 0,
  clubRematches: 0,
  academyReunions: 0,
  majorCount: 0,
  majorMaps: 0,
  overtimes: 0,
  scores: {} as Record<string, number>,
  champions: { 'semi-pro': 0, pro: 0, top: 0, youth: 0 },
  events: {} as Partial<Record<MarketStoryKind, number>>,
  examples: [] as unknown[],
};
for (let i = 0; i < worlds; i++) {
  const seed = 104 + i;
  let s = createSession(
    initPlayer({ name: '观察者', traitIds: ['tactical-mind', 'aim-god', 'ice-cold'], backgroundId: '' }),
    seed,
  );
  const firstView = buildWorldOverview(s);
  const opening = Object.values(firstView.clubs);
  assert.equal(opening.reduce((sum, t) => sum + t.lifetime!.majorTitles, 0), 23);
  assert(opening.every(c => c.current!.events === 0 && c.current!.titles === 0));
  assert(firstView.legends!.some(p => p.label === '传奇' && p.status === '现役'));
  let unsigned = new Set<string>();
  const oldNames = new Map<string, string>();
  for (let r = 1; r <= WEEKS_PER_YEAR * seasons; r++) {
    const year = 1 + Math.floor(r / WEEKS_PER_YEAR);
    s = tickWorldClubRuntimes({ ...s, player: { ...s.player, year, round: r, week: 1 + (r % WEEKS_PER_YEAR), day: 7 } }, r);
    const pool = s.worldClubs!;
    for (const event of pool.tournamentSnapshots ?? []) {
      if (event.round !== r) break;
      const owners = event.participants.map(p => academyParentId(p.clubId) ?? p.clubId);
      assert.equal(new Set(owners).size, owners.length, 'one berth per organisation');
      if (event.tier !== 'major') continue;
      assert.equal(event.participants.length, 32);
      counts.majorCount++;
      const report = pool.reports?.recent.find(sheet => sheet.id === event.tournamentId);
      assert(report && report.format === 'gsl');
      const fixtures = report.stages.flatMap(stage => stage.matches);
      assert.equal(fixtures.length, 55);
      for (const fixture of fixtures) {
        const target = fixture.seriesType === 'bo5' ? 3 : fixture.seriesType === 'bo3' ? 2 : 1;
        let a = 0, b = 0;
        assert(fixture.maps?.length);
        for (const [i, map] of fixture.maps.entries()) {
          assert(a < target && b < target);
          assert.equal(map.mapName, fixture.veto?.maps[i]);
          assert(Math.abs(map.scoreA - map.scoreB) >= 2);
          if (Math.max(map.scoreA, map.scoreB) > 13) counts.overtimes++;
          counts.majorMaps++;
          if (map.scoreA > map.scoreB) a++;
          else b++;
        }
        assert.equal(fixture.score, a + '-' + b);
        assert.equal(Math.max(a, b), target);
        assert.equal(fixture.winnerClubId, a > b ? fixture.teamAClubId : fixture.teamBClubId);
        const margin = target + '-' + Math.min(a, b);
        counts.scores[margin] = (counts.scores[margin] ?? 0) + 1;
      }
      counts.champions[pool.runtimeByClubId[event.championClubId]!.tier]++;
    }
    if (r % WEEKS_PER_YEAR) continue;
    const ids = new Set<string>();
    const teams = Object.values(pool.runtimeByClubId).filter((c) => !getClub(c.clubId)?.isRival);
    assert.equal(teams.length, CLUBS.filter(c => !c.isRival).length);
    counts.clubSeasons += teams.length;
    const moves = s.transferHistory?.filter(t => t.season === year && t.groupId && t.type !== 'benching') ?? [];
    for (const deal of new Set(moves.map(t => t.groupId))) {
      const signed = moves.filter(t => t.groupId === deal);
      const move = signed[0]!;
      if (move.type === 'rebuild-swap') {
        assert.equal(signed.length, 5);
        assert.equal(new Set(signed.map(t => t.playerId)).size, 5);
        assert(signed.every(t => t.fromClubId === move.fromClubId && t.toClubId === move.toClubId));
        counts.academy.packages++;
      } else if (move.type === 'prospect-promotion') counts.academy.internalReplacements++;
      else if (move.type === 'role-fix') {
        assert.equal(academyParentId(move.fromClubId), move.toClubId);
        counts.academy.firstTeamCallUps++;
      }
    }
    const season = year - 1;
    for (const c of teams) {
      const business = c.business!;
      const parentId = academyParentId(c.clubId);
      if (parentId) {
        const parent = pool.runtimeByClubId[parentId]!;
        const senior = getClub(parentId)!;
        assert(parent && parent.tier !== 'youth');
        assert(c.tier === 'youth' || c.tier === 'semi-pro');
        assert.equal(c.displayName ?? getClub(c.clubId)!.name,
          academyIdentity(parent.displayName ?? senior.name, parent.displayTag ?? senior.tag).name);
        assert.equal(c.displayRegion ?? getClub(c.clubId)!.region, parent.displayRegion ?? senior.region);
        assert.equal(c.business?.foundedSeason, parent.business?.foundedSeason);
      } else assert.notEqual(c.tier, 'youth');
      assert(business.transferBudget >= 0);
      assert.equal(c.fullRoster.filter((p) => p.status === 'starter').length, 5);
      assert.equal(c.academy?.length, 2);
      for (const p of [...c.fullRoster, ...c.academy!]) {
        assert(!ids.has(p.id));
        ids.add(p.id);
        assert.equal(p.clubId, c.clubId);
      }
      const name = c.displayName ?? getClub(c.clubId)!.name;
      assert.equal(oldNames.get(business.orgId) ?? name, name);
      oldNames.set(business.orgId, name);
      if (business.investment > 0) counts.investments++;
      if (business.status === 'cutting') counts.cuts++;
      if (business.status === 'distressed') counts.insolvent++;
    }
    for (const entry of pool.league!.closures.filter((c) => c.season === season)) {
      assert.notEqual(entry.orgId, entry.successorId);
      assert.equal(pool.runtimeByClubId[entry.clubId]?.business?.orgId, entry.successorId);
      if (academyParentId(entry.clubId)) counts.academy.rebuilt++;
      else counts.closures++;
    }
    counts.risingRegions += pool.league!.regions.filter((reg) => reg.rising).length;
    for (const story of pool.market!.stories.filter((e) => e.season === year)) {
      counts.events[story.kind] = (counts.events[story.kind] ?? 0) + 1;
      if (story.kind === 'signing') assert(unsigned.has(story.playerId));
    }
    unsigned = new Set();
    for (const { player } of pool.market!.freeAgents) {
      assert(!ids.has(player.id) && !unsigned.has(player.id));
      unsigned.add(player.id);
    }
  }
  // Only previously reported stories require a public follow-up. A quiet
  // review can end without a story, or the club may announce a change first.
  const reports = new Set<string>();
  const published = new Set<string>();
  for (const item of s.weeklyNews ?? []) {
    if (!item.eventId.startsWith('club-news:')) continue;
    assert(!published.has(item.eventId), 'duplicate club bulletin');
    published.add(item.eventId);
    assert(!/预算|资金缺口|账面|余额|赤字|资不抵债|[¥￥]/.test(item.title + item.narrative));
    const key = item.eventId.slice(0, item.eventId.lastIndexOf(':'));
    const kind = item.eventId.slice(key.length + 1);
    if (kind === 'rumour') {
      assert(item.title.startsWith('媒体爆料'));
      reports.add(key);
      counts.press.rumours++;
    } else if (kind === 'investment') {
      counts.press.investment++;
    } else if (kind === 'confirmed' || kind === 'denied' || kind === 'closure') {
      assert(item.title.startsWith('官方公告'));
      if (reports.delete(key)) {
        counts.press[kind === 'closure' ? 'closureAfterReport' : kind]++;
      } else {
        assert.notEqual(kind, 'denied', 'a club cannot deny a story that was never reported');
        if (kind === 'confirmed') counts.press.direct++;
      }
    }
  }
  assert.equal(reports.size, 0, 'a reported funding decision was never resolved');
  const view = buildWorldOverview(s);
  assert(!/"(?:business|ownerReview|ownerCapital|balance|transferBudget|payroll)":/.test(JSON.stringify(view)));
  // Do not attribute a dynasty or a legend entirely from the archive to
  // this run. A person may still add to their record in the simulated world.
  const dynasties = view.dynasties!.filter((d) => d.label === '王朝' && d.end > 0);
  const legends = view.legends!.filter((l) => l.label === '传奇' && l.lastSeason > 0);
  const clubs = view.rivalries!.filter((l) => l.kind === 'club' && l.meetings > 1);
  const reunions = view.rivalries!.filter((l) => l.kind === 'person' && l.meetings > 0);
  const formerAcademy = reunions.filter((l) => l.origin.includes('青训'));
  counts.legacyClubs += dynasties.length;
  counts.legends += legends.length;
  counts.clubRematches += clubs.length;
  counts.personalRematches += reunions.length;
  counts.academyReunions += formerAcademy.length;
  for (const d of dynasties)
    assert(d.core.length >= 3 && d.majors >= 2 && d.start < d.end && d.end - d.start <= 2);
  for (const team of Object.values(view.clubs)) {
    assert(team.seasons.every((row) => row.season >= (team.foundedSeason ?? 1)));
  }
  counts.examples.push({
    seed,
    dynasty: dynasties[0],
    legend: legends[0],
    club: clubs.sort((a, b) => b.meetings - a.meetings)[0],
    player: formerAcademy[0] ?? reunions[0],
    closure: view.league?.closures[0],
  });
}
console.log(JSON.stringify(counts, null, 2));
