import { refreshClubNames, refreshPlayerClubNames } from './clubNames.js';
import { economyOf } from '../../../shared/economy.js';
import { LEGACY_PLANS_PER_YEAR } from '../../../shared/calendar.js';
import { decodeSession, encodeSession, FRAME_PREFIX, type ActionHead } from './sessionCodec.js';
import { normalizeShopBonuses } from '../engine/shop.js';
import { getEventById } from '../data/events/index.js';
import { careerWarning } from '../engine/events.js';
import type { GameSession, SessionSummary } from '../types.js';
import { cleanPoachState } from '../engine/poach.js';
import { ensurePlayerTournamentEntry } from '../engine/tournamentInstance.js';
import { repairWorldPlayerScales } from '../engine/npcDevelopment.js';
import { rivalsFor } from '../engine/chronicle.js';
import { resolveClubDisplayInfo } from '../engine/worldClubs.js';

// Older saves generated rival rosters from the placeholder in the club
// template. Keep the original player IDs, nicknames, stats and roster order.
function restoreRosterNames(session: GameSession) {
  function repair(clubId: string, roster: { name: string; region?: string }[]) {
    if (!roster.some((member) => member.name?.startsWith('???_') || member.region === '???')) return;
    const team = session.player.team;
    const club = team?.clubId === clubId && team.tag !== '???' ? team : resolveClubDisplayInfo(session, clubId);
    if (!club || club.tag === '???') return;
    for (const member of roster) {
      if (member.name?.startsWith('???_')) member.name = club.tag + member.name.slice(3);
      if (member.region === '???') member.region = club.region;
    }
  }
  if (session.player.team && session.player.roster) repair(session.player.team.clubId, session.player.roster);
  for (const club of Object.values(session.worldClubs?.runtimeByClubId ?? {})) repair(club.clubId, club.fullRoster ?? []);
  for (const [clubId, roster] of Object.entries(session.activeTournamentInstance?.teamRosters ?? {})) repair(clubId, roster);
  for (const row of session.leaderboard ?? []) {
    if (row.players && row.tag !== '???') {
      row.players = row.players.map((name) => name.startsWith('???_') ? row.tag + name.slice(3) : name);
    }
  }
}

// Old builds counted any tournament-* decision, including hotel choices
// and individual maps. Only replay a complete suffix back to a known reset.
function restoreMatchStreak(session: GameSession): number {
  const stored = session.player.consecutiveLosses ?? 0;
  const history = session.history;
  if (!history?.length || history.at(-1)?.round !== session.player.round) return stored;
  let round = session.player.round;
  let club = session.player.team?.clubId;
  let losses = 0;
  let affected = false;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const item = history[index];
    if (!item || !Number.isInteger(item.round) || round - item.round > 1 || round < item.round ||
        typeof item.eventId !== 'string' || typeof item.success !== 'boolean') return stored;
    round = item.round;
    // Leaving a team reset the streak, including manual exits between events.
    // An amateur lineup is a match identity, not a contract change.
    const contract = item.teamSnapshot?.tier === 'amateur' ? undefined : item.teamSnapshot?.clubId;
    if ((contract && contract !== club) ||
        (item.eventId === 'chain-contract-renewal' && item.choiceId === 'leave-team') ||
        (item.eventId === 'chain-team-fired' && (!item.success || item.choiceId === 'accept-gracefully'))) {
      return affected ? losses : stored;
    }
    club = contract;
    if (item.eventId.startsWith('tournament-context-') || item.eventId.startsWith('tournament-series-')) {
      affected = true;
      continue;
    }
    const injured = item.eventId.startsWith('tourney-injury-') && item.choiceId !== 'forfeit-injury';
    if (!injured && !/^tournament-.+--\d+$/.test(item.eventId)) continue;
    if (!item.matchStats) return stored;
    if (injured) affected = true;
    if (item.success) return affected ? losses : stored;
    losses += 1;
  }
  return affected && round <= 1 ? losses : stored;
}

// Require both the pre-calendar schema and its exact completed-plan counter.
// The season in progress continues through December on the new calendar.
function restoreSeasonClock(player: GameSession['player']) {
  if (player.legacySeasons === undefined && player.day === undefined && player.year > 1 &&
      player.week >= 1 && player.week <= LEGACY_PLANS_PER_YEAR &&
      player.round === (player.year - 1) * LEGACY_PLANS_PER_YEAR + player.week - 1) {
    player.legacySeasons = player.year - 1;
  }
  const match = player.pendingMatch;
  player.day ??= match && match.resolveYear === player.year && match.resolveWeek === player.week
    ? match.currentDay ?? 1 : 1;
}

// Migrate legacy session data after loading from storage.
// Handles schema changes that would otherwise silently produce undefined/NaN.
function migrateSession(session: GameSession): GameSession {
  const p = session.player as unknown as Record<string, unknown>;

  // weeklySalary → monthlySalary (renamed; multiply by 4 to approximate monthly)
  const team = p['team'] as Record<string, unknown> | null;
  if (team && 'weeklySalary' in team && !('monthlySalary' in team)) {
    team['monthlySalary'] = (team['weeklySalary'] as number) * 4;
    delete team['weeklySalary'];
  }
  const pendingOffer = p['pendingOffer'] as Record<string, unknown> | null;
  if (pendingOffer && 'weeklySalary' in pendingOffer && !('monthlySalary' in pendingOffer)) {
    pendingOffer['monthlySalary'] = (pendingOffer['weeklySalary'] as number) * 4;
    delete pendingOffer['weeklySalary'];
  }

  // star/veteran stage removed — remap to nearest valid stage
  const stage = p['stage'] as string;
  if (stage === 'star' || stage === 'veteran') {
    p['stage'] = 'pro';
  }

  // Ensure new fields have safe defaults when loading old sessions
  if (!('feelCap' in p)) p['feelCap'] = 3;
  if (!('age' in p)) p['age'] = 18 + Math.max(0, ((p['year'] as number | undefined) ?? 1) - 1);
  if (!('peripheralTier' in p)) p['peripheralTier'] = 0;
  if (!('qualificationSlots' in p)) p['qualificationSlots'] = {};
  if (!('teamQualificationSlots' in p)) p['teamQualificationSlots'] = {};
  if (!('ownedItems' in p)) p['ownedItems'] = [];
  if (!('loans' in p)) p['loans'] = [];
  if (!('pawnedItemIds' in p)) p['pawnedItemIds'] = [];
  if (!('consecutiveBrokeRounds' in p)) p['consecutiveBrokeRounds'] = 0;
  if (!('bailoutCooldown' in p)) p['bailoutCooldown'] = 0;
  if (!('teamBailoutCooldown' in p)) p['teamBailoutCooldown'] = 0;
  if (!('forceNextEvent' in p)) p['forceNextEvent'] = null;
  if (!('forceMatchResult' in p)) p['forceMatchResult'] = null;
  if (!('salaryTracker' in p)) p['salaryTracker'] = null;
  if (!('creditScore' in p)) p['creditScore'] = 100;
  if (!('familyBailoutCount' in p)) p['familyBailoutCount'] = 0;

  // Validate pendingFamilyCrisis to prevent a tampered session payload from
  // giving free money (negative amountNeeded) or triggering an instant game-over
  const crisis = p['pendingFamilyCrisis'] as Record<string, unknown> | null | undefined;
  if (crisis != null) {
    const { amountNeeded, deadlineRound } = crisis;
    if (
      typeof amountNeeded !== 'number' || amountNeeded <= 0 ||
      typeof deadlineRound !== 'number' || deadlineRound <= 0 || !Number.isInteger(deadlineRound)
    ) {
      p['pendingFamilyCrisis'] = undefined;
    }
  }

  // Ensure apiToken exists (sessions created before apiToken was added)
  if (!session.apiToken) {
    (session as unknown as Record<string, unknown>)['apiToken'] = `legacy-${session.id}`;
  }

  if (!session.matchStreakVersion) {
    session.player.consecutiveLosses = restoreMatchStreak(session);
    session.matchStreakVersion = 1;
  }

  if ((session.worldClubsVersion ?? 0) < 2) {
    session.worldClubs = undefined;
    session.worldClubsVersion = undefined;
  }

  session.player = normalizeShopBonuses(session.player);
  restoreSeasonClock(session.player);
  if (session.player.legacySeasons) {
    for (const club of Object.values(session.worldClubs?.runtimeByClubId ?? {})) {
      club.legacySeasons = session.player.legacySeasons;
    }
  }
  session.player.economy ??= economyOf(session.player);
  refreshClubNames(session);
  repairWorldPlayerScales(session);
  restoreRosterNames(session);
  // Pre-chronicle saves carried randomly named opponents. Do not turn
  // them into personal history. Keep any current team, offer or live draw
  // intact until the existing commitment ends.
  const pool = session.worldClubs;
  if (session.player.rivals?.some(r => !r.clubId)) {
    session.player.rivals = rivalsFor(pool, session.player);
  }
  // A save can be suspended on a decision created before warnings existed.
  for (const event of [session.currentEvent, ...(session.queuedEvents ?? [])]) {
    if (!event || !event.choices?.length) continue;
    const definition = getEventById(event.id);
    for (const choice of event.choices) {
      const original = definition?.choices.find((item) => item.id === choice.id);
      if (original) choice.careerWarning = careerWarning(original);
    }
  }
  return cleanPoachState(ensurePlayerTournamentEntry(session));
}

export type ActionFrame = { head: ActionHead; original: string };

export class SessionRepo {
  constructor(private db: D1Database) {}

  async list(limit = 100): Promise<SessionSummary[]> {
    const rows = await this.db
      .prepare(
        `SELECT id, name, stage, round, status, ending, created_at, updated_at
         FROM sessions
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .bind(limit)
      .all<SessionSummary & { created_at: string; updated_at: string }>();

    return (rows.results ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      stage: row.stage,
      round: row.round,
      status: row.status,
      ending: row.ending ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  async save(session: GameSession): Promise<void> {
    const data = await encodeSession(session);
    await this.db
      .prepare(
        `INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           stage = excluded.stage,
           round = excluded.round,
           status = excluded.status,
           ending = excluded.ending,
           data = excluded.data,
           updated_at = excluded.updated_at`,
      )
      .bind(
        session.id,
        session.player.name,
        session.player.stage,
        session.player.round,
        session.status,
        session.ending ?? null,
        data,
        session.createdAt,
        session.updatedAt,
      )
      .run();
  }

  async load(id: string): Promise<GameSession | null> {
    const row = await this.db
      .prepare(`SELECT data FROM sessions WHERE id = ?`)
      .bind(id)
      .first<{ data: string }>();
    if (!row) return null;
    try {
      const session = await decodeSession(row.data);
      return migrateSession(session);
    } catch {
      return null;
    }
  }

  // Routine weekly responses are independent of the world and history.
  // Return a complete, migrated session on the same read for pre-V2 rows.
  async loadForAction(id: string): Promise<ActionFrame | GameSession | null> {
    const row = await this.db
      .prepare(`SELECT CASE WHEN substr(data, 1, ${FRAME_PREFIX.length}) = '${FRAME_PREFIX}'
                   THEN CAST(substr(CAST(data AS BLOB), 1, instr(CAST(data AS BLOB), X'0A') - 1) AS TEXT)
                   ELSE data END AS data
                FROM (SELECT data FROM sessions WHERE id = ?)`)
      .bind(id)
      .first<{ data: string }>();
    if (!row) return null;
    try {
      if (row.data.startsWith(FRAME_PREFIX)) {
        const head = JSON.parse(row.data.slice(FRAME_PREFIX.length)) as ActionHead;
        if (head.id !== id || !head.player) return null;
        restoreSeasonClock(head.player);
        refreshPlayerClubNames(head.player);
        head.player = normalizeShopBonuses(head.player);
        head.player.economy ??= economyOf(head.player);
        return { head, original: row.data };
      }
      return migrateSession(await decodeSession(row.data));
    } catch {
      return null;
    }
  }

  // Compare the exact header read during authorization so two simultaneous
  // actions cannot both spend the same AP. The suffix stays inside SQLite.
  async saveAction(frame: ActionFrame, player: GameSession['player'], updatedAt: string): Promise<boolean> {
    const data = FRAME_PREFIX + JSON.stringify({ ...frame.head, player, phase: 'action', currentEvent: null, updatedAt });
    // Work in byte offsets to avoid SQLite rescanning a multilingual row for
    // each substr. Include the line separator in the optimistic-lock check.
    const previous = frame.original + '\n';
    const length = new TextEncoder().encode(previous).byteLength;
    const result = await this.db.prepare(
      `UPDATE sessions
       SET data = ? || substr(CAST(data AS BLOB), ?), updated_at = ?
       WHERE id = ? AND CAST(substr(CAST(data AS BLOB), 1, ?) AS TEXT) = ?`,
    ).bind(data, length, updatedAt, frame.head.id, length, previous).run();
    return result.meta.changes === 1;
  }

  async appendRound(
    sessionId: string,
    round: number,
    eventId: string,
    eventType: string,
    choiceId: string,
    success: boolean,
    data: unknown,
    createdAt: string,
  ): Promise<void> {
    await this.db
      .prepare(
        `INSERT OR REPLACE INTO round_results
         (session_id, round, event_id, event_type, choice_id, success, data, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        sessionId,
        round,
        eventId,
        eventType,
        choiceId,
        success ? 1 : 0,
        JSON.stringify(data),
        createdAt,
      )
      .run();
  }
}
