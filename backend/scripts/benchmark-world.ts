// From backend, bundle and run with no player entries, network, or AI:
// ./node_modules/.bin/esbuild scripts/benchmark-world.ts --bundle --platform=node --format=esm --outfile=/tmp/world.mjs
// node /tmp/world.mjs 12 16
import { strict as assert } from 'node:assert';
import { WEEKS_PER_YEAR } from '../src/engine/constants.js';
import { CLUBS, getClub } from '../src/data/clubs.js';
import { initPlayer } from '../src/engine/player.js';
import { createSession } from '../src/engine/session.js';
import { tickWorldClubRuntimes } from '../src/engine/worldClubs.js';
import type { ClubTier } from '../src/types.js';

const worlds = Number(process.argv[2] ?? 12);
const seasons = Number(process.argv[3] ?? 16);
const league = CLUBS.filter((c) => !c.isRival);
const tiers: ClubTier[] = ['youth', 'semi-pro', 'pro', 'top'];
const winners: Record<ClubTier, number> = { youth: 0, 'semi-pro': 0, pro: 0, top: 0 };
const result = {
  worlds,
  seasons,
  clubs: league.length,
  events: 0,
  majors: 0,
  majorWinsByTier: winners,
  differentMajorWinners: [] as number[],
  tierMin: [99, 99, 99, 99],
  tierMax: [0, 0, 0, 0],
  idleClubSeasons: 0,
  newTopTeams: 0,
  initialYouthReachingTop: 0,
  movements: 0,
  transfers: 0,
  outsideTransfers: 0,
  distinctGraduates: 0,
  graduatesBy19: 0,
  academyIntake: 0,
  earlyStandouts: 0,
  earlyStandoutsStarting: 0,
  earlyStandoutsWithMvp: 0,
  examples: [] as Array<{
    seed: number;
    season: number;
    name: string;
    role: string;
    age: number;
    club: string;
    firstMvp?: string;
  }>,
  youngTransfers: 0,
  graduateTransfers: 0,
  graduatesWinningMajors: 0,
  graduatesNamedMajorMvp: 0,
};
for (let run = 0; run < worlds; run++) {
  let session = createSession(
    initPlayer({
      name: '观察者',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    }),
    104 + run,
  );
  const outside = new Set(session.worldClubs!.staticClubIds);
  const majorWinners = new Set<string>();
  const graduates = new Set<string>();
  const champions = new Set<string>();
  const stars = new Set<string>();
  const climbed = new Set<string>();
  const events = new Set<string>();
  const played = new Set<string>();
  const academy = new Set<string>();
  const prodigies = new Map<string, (typeof result.examples)[number]>();
  const prodigyMvps = new Set<string>();
  for (let round = 1; round <= WEEKS_PER_YEAR * seasons; round++) {
    const year = Math.floor(round / WEEKS_PER_YEAR) + 1;
    session = tickWorldClubRuntimes(
      {
        ...session,
        player: { ...session.player, year, round, week: 1 + (round % WEEKS_PER_YEAR), day: 7 },
      },
      round,
    );
    const pool = session.worldClubs!;
    for (const event of pool.tournamentSnapshots ?? []) {
      if (event.round !== round) break;
      assert(!events.has(event.tournamentId));
      events.add(event.tournamentId);
      result.events++;
      const ids = new Set(event.participants.map((p) => p.clubId));
      assert.equal(ids.size, event.participants.length);
      for (const id of ids) played.add(id);
      assert(ids.has(event.championClubId));
      assert(ids.has(event.runnerUpClubId));
      assert.notEqual(event.championClubId, event.runnerUpClubId);
      const club = pool.runtimeByClubId[event.championClubId]!;
      const mvp = club.fullRoster.find((p) => p.id === event.standout?.id);
      assert(mvp && mvp.name === event.standout?.name && mvp.status === 'starter');
      const prospect = prodigies.get(mvp.id);
      if (prospect) {
        prodigyMvps.add(mvp.id);
        prospect.firstMvp ??= event.tournamentId;
      }
      if (event.tier !== 'major') continue;
      assert.equal(ids.size, 32);
      result.majors++;
      winners[club.tier]++;
      majorWinners.add(club.clubId);
      for (const p of club.fullRoster) {
        if (graduates.has(p.id)) champions.add(p.id);
      }
      if (graduates.has(mvp.id)) stars.add(mvp.id);
    }
    if (round % WEEKS_PER_YEAR === 4) {
      for (const c of league) {
        for (const p of pool.runtimeByClubId[c.id]!.academy ?? []) academy.add(p.id);
      }
    }
    if (round % WEEKS_PER_YEAR) continue;
    const clubs = league.map((c) => pool.runtimeByClubId[c.id]!);
    result.idleClubSeasons += clubs.filter((c) => !played.has(c.clubId)).length;
    played.clear();
    const summary = pool.seasonSummaries![0]!;
    assert.equal(summary.clubTable?.length, league.length);
    result.movements += summary.promotedClubIds.length + summary.fallenClubIds.length;
    const people = new Set<string>();
    for (const club of clubs) {
      if (club.tier === 'top' && getClub(club.clubId)?.tier !== 'top') climbed.add(club.clubId);
      assert.equal(club.fullRoster.filter((p) => p.status === 'starter').length, 5);
      assert.equal(new Set(club.fullRoster.map((p) => p.role)).size, 5);
      assert.equal(club.academy?.length, 2);
      for (const p of [...club.fullRoster, ...club.academy!]) {
        assert(!people.has(p.id));
        people.add(p.id);
        assert.equal(p.clubId, club.clubId);
        const skill =
          p.role === 'Entry' || p.role === 'AWPer'
            ? p.stats.agility
            : p.role === 'Support'
              ? p.stats.mentality
              : p.stats.intelligence;
        // Count observed skills only, never hidden talent. Require a previously
        // observed academy player and a 14/20 role skill by their 19th year.
        if (academy.has(p.id) && p.age <= 19 && skill >= 14 && !prodigies.has(p.id)) {
          prodigies.set(p.id, {
            seed: 104 + run,
            season: year,
            name: p.name,
            role: p.role,
            age: p.age,
            club: getClub(p.clubId)!.name,
          });
        }
        if (p.status === 'starter' && academy.has(p.id) && !graduates.has(p.id)) {
          graduates.add(p.id);
          if (p.age <= 19) result.graduatesBy19++;
        }
      }
    }
    for (const [i, tier] of tiers.entries()) {
      const count = clubs.filter((c) => c.tier === tier).length;
      result.tierMin[i] = Math.min(result.tierMin[i]!, count);
      result.tierMax[i] = Math.max(result.tierMax[i]!, count);
    }
    for (const move of session.transferHistory ?? []) {
      if (move.season !== year || move.fromClubId === move.toClubId || move.type === 'benching') continue;
      assert(!getClub(move.fromClubId)?.isRival && !getClub(move.toClubId)?.isRival);
      const signing = pool.runtimeByClubId[move.toClubId]!.fullRoster.find((p) => p.id === move.playerId)!;
      assert(signing);
      if (signing.age <= 23) result.youngTransfers++;
      if (graduates.has(signing.id)) result.graduateTransfers++;
      result.transfers++;
      if (outside.has(move.fromClubId) && outside.has(move.toClubId)) result.outsideTransfers++;
    }
  }
  result.differentMajorWinners.push(majorWinners.size);
  result.newTopTeams += climbed.size;
  result.initialYouthReachingTop += [...climbed].filter((id) => getClub(id)?.tier === 'youth').length;
  result.academyIntake += academy.size;
  result.earlyStandouts += prodigies.size;
  result.examples.push(...prodigies.values());
  result.earlyStandoutsStarting += [...prodigies.keys()].filter((id) => graduates.has(id)).length;
  result.earlyStandoutsWithMvp += prodigyMvps.size;
  result.distinctGraduates += graduates.size;
  result.graduatesWinningMajors += champions.size;
  result.graduatesNamedMajorMvp += stars.size;
}
console.log(JSON.stringify(result, null, 2));
