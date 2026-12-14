import { FIRST_SEASON_YEAR, leagueHistoryFor } from '../../../shared/leagueHistory.js';
import type { EliteTitle } from '../../../shared/chronicle.js';
import type { CareerInsight } from '../../../shared/careerInsight.js';
import type { GameSession, WorldClubPool } from '../types.js';
import type { Honours, WorldClubProfile } from '../../../shared/worldOverview.js';

// Use one continuous timeline when evaluating multi-year runs across opening
// day. These relative dates never enter saves, event IDs or season payouts.
type Edition = NonNullable<WorldClubPool['historyEdition']>;
const titleCache = new Map<Edition, EliteTitle[]>();

export function archivedTitles(pool?: WorldClubPool): EliteTitle[] {
  const edition = pool?.historyEdition;
  if (!edition) return [];
  const cached = titleCache.get(edition);
  if (cached) return cached;
  const titles = leagueHistoryFor(edition).historicalFinals.map((f) => ({
    id: f.id,
    season: f.year - FIRST_SEASON_YEAR + 1,
    major: f.major,
    regional: f.regional,
    orgId: f.clubId,
    name: f.clubName,
    starters: f.starters,
    mvp: f.playerId,
  }));
  titleCache.set(edition, titles);
  return titles;
}

function countChampions(titles: EliteTitle[], record: (id: string) => Honours | undefined) {
  for (const t of titles) {
    for (const { id } of t.starters) {
      const row = record(id);
      if (!row) continue;
      row.titles++;
      if (t.major) row.majorTitles++;
    }
  }
}

export function playerHonours(pool: WorldClubPool | undefined, titles: EliteTitle[]) {
  const players = new Map<string, Honours>();
  for (const [id, wins] of Object.entries(pool?.chronicle?.otherWins ?? {})) {
    players.set(id, { titles: wins, majorTitles: 0 });
  }
  countChampions(titles, (id) => {
    if (!players.has(id)) players.set(id, { titles: 0, majorTitles: 0 });
    return players.get(id);
  });
  return players;
}

const openingPlayers = new Map<Edition, Map<string, Honours>>();
function foundingPlayers(pool: WorldClubPool) {
  const edition = pool.historyEdition;
  if (!edition) return;
  if (!openingPlayers.has(edition)) openingPlayers.set(edition, playerHonours(undefined, archivedTitles(pool)));
  return openingPlayers.get(edition);
}

// A weekly response needs only the current teammates. Never attach honours
// to the persisted roster, where transfers and replacements can make them stale.
export function teammateHistory({ player, worldClubs: pool }: GameSession): CareerInsight['teammateHistory'] {
  const { team, roster } = player;
  if (!team || !roster?.length || !pool) return;
  const club = pool.runtimeByClubId[team.clubId];
  if (!club || (team.orgId && team.orgId !== (club.business?.orgId ?? club.clubId))) return;
  const players = foundingPlayers(pool);
  const rows: NonNullable<CareerInsight['teammateHistory']> = Object.create(null);
  for (const tm of roster) {
    const member = club.fullRoster.find((p) => p.id === tm.id && p.name === tm.name);
    if (!member) continue;
    const opening = players?.get(tm.id);
    rows[tm.id] = {
      age: member.age,
      titles: (opening?.titles ?? 0) + (pool.chronicle?.otherWins?.[tm.id] ?? 0),
      majorTitles: opening?.majorTitles ?? 0,
    };
  }
  countChampions(pool.chronicle?.titles ?? [], (id) => rows[id]);
  return rows;
}

// A club that takes over a vacated league slot has a different organisation ID.
export function completeHonours(clubs: Record<string, WorldClubProfile>, opening: EliteTitle[], edition?: Edition) {
  for (const profile of Object.values(clubs)) {
    const total = { titles: profile.current?.titles ?? 0, majorTitles: profile.current?.majorTitles ?? 0 };
    for (const season of profile.seasons) {
      total.titles += season.titles;
      total.majorTitles += season.majorTitles;
    }
    profile.lifetime = total;
  }
  for (const t of opening) {
    const club = clubs[t.orgId];
    if (!club?.lifetime || club.orgId !== t.orgId) continue;
    club.lifetime.titles++;
    if (t.major) {
      club.lifetime.majorTitles++;
      const final = leagueHistoryFor(edition).historicalFinals.find((f) => f.id === t.id)!;
      club.latestMajorTitle ??= final.year + ' · ' + final.event;
    }
  }
}

// Quote only completed events as of this final. A later title or a successor
// taking the league slot must never rewrite an earlier report.
export function majorMilestone(pool: WorldClubPool | undefined, eventId: string): string {
  if (!pool?.historyEdition) return '';
  const records = pool.chronicle?.titles ?? [];
  const index = records.findIndex((t) => t.id === eventId && t.major);
  if (index === -1) return '';
  const champion = records[index]!;
  const run = [...records.slice(index), ...archivedTitles(pool)].filter((t) => t.major && t.orgId === champion.orgId);
  if (run.length === 1) return `这是 ${champion.name} 队史首座 Major 奖杯。`;
  const last = run[1]!;
  const drought = champion.season - last.season;
  return (
    (drought >= 3 ? `时隔 ${drought} 年，` : '') + `${champion.name} 拿下队史第 ${run.length} 座 Major 奖杯。`
  );
}
