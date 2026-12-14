import { seasonStart } from '../../../shared/calendar.js';
import { getClub } from '../data/clubs.js';
import { clubArchetype } from '../data/clubIdentity.js';
import { buildYearTournaments, getTournament, type Tournament } from '../data/tournaments.js';
import { defaultQualificationExpiry, qualificationFallbackSlots } from './qualification.js';
import type {
  ClubCoreStatus,
  ClubRuntimeState,
  ClubSeasonGoal,
  ClubSeasonGoalStatus,
  ClubSeasonGoalType,
  GameSession,
  TournamentTier,
  WorldPlayer,
} from '../types.js';
import { computeClubVrsScore } from './worldClubs.js';

const LABELS: Record<ClubSeasonGoalType, string> = {
  'survive-tier': '保住当前级别',
  'reach-a-main': '打进 A 级主赛',
  'reach-s-event': '打进 S 级赛事',
  'major-qualification': '获得 Major 席位',
  'major-playoffs': '打进 Major 四强',
  'major-title': '夺得 Major 冠军',
  'develop-rookie': '培养新人',
  'rebuild-core': '完成重建',
};

const TOLERANCE_MULTIPLIER: Record<string, number> = {
  'capital-project': 1.45,
  'legacy-giant': 1.25,
  'fallen-legacy': 1.15,
  'regional-pride': 1,
  'development-factory': 0.7,
  'scrappy-underdog': 0.65,
};

function goalTypeFor(session: GameSession | undefined, clubId: string, season = session?.player.year ?? 1): ClubSeasonGoalType {
  const club = getClub(clubId);
  const archetype = club ? clubArchetype(club) : undefined;
  const runtime = session?.worldClubs?.runtimeByClubId[clubId];
  const tier = runtime?.tier ?? club?.tier;
  // A club raises expectations only after its own top-four finish. A new
  // signing cannot transfer a previous team's achievement into this goal.
  if (session && season > 1 && tier === 'top' && session.player.team?.clubId === clubId &&
      (archetype === 'legacy-giant' || archetype === 'capital-project') &&
      countMajorPlayoffs(session, runtime, season - 1) > 0) return 'major-title';
  if (archetype === 'capital-project') return (tier === 'top' || (session?.player.fame ?? 0) >= 35) ? 'major-qualification' : 'reach-s-event';
  if (archetype === 'legacy-giant') return tier === 'top' ? 'major-playoffs' : 'reach-s-event';
  if (archetype === 'development-factory' && tier === 'youth') return 'develop-rookie';
  if (archetype === 'development-factory' && tier === 'semi-pro') return 'reach-a-main';
  if (archetype === 'fallen-legacy') return 'reach-s-event';
  if (archetype === 'scrappy-underdog') return tier === 'youth' ? 'survive-tier' : 'reach-a-main';
  if (tier === 'top') return 'major-qualification';
  if (tier === 'pro') return 'reach-s-event';
  return 'reach-a-main';
}

export function seasonGoalLabel(goal: ClubSeasonGoal): string {
  return goal.type === 'major-playoffs' ? LABELS[goal.type] : goal.label;
}

export function offerGoalPreview(clubId: string, session?: GameSession): string {
  const current = session?.worldClubs?.runtimeByClubId[clubId]?.seasonGoal;
  const label = current && current.season === (session?.player.year ?? 1)
    ? seasonGoalLabel(current) : LABELS[goalTypeFor(session, clubId)];
  return `赛季目标：${label}`;
}

function targetTierFor(type: ClubSeasonGoalType): TournamentTier | undefined {
  if (type === 'reach-a-main') return 'a';
  if (type === 'reach-s-event') return 's-class';
  if (type === 'major-qualification' || type === 'major-playoffs' || type === 'major-title') return 'major';
  return undefined;
}

export function isRookie(player: WorldPlayer): boolean {
  return player.status === 'prospect' || player.archetype === 'rookie-prospect' || player.age <= 20;
}

export function generateSeasonGoal(session: GameSession, clubId: string, season: number): ClubSeasonGoal {
  const runtime = session.worldClubs?.runtimeByClubId[clubId];
  const type = goalTypeFor(session, clubId, season);
  return {
    id: `${clubId}:${season}:${type}`,
    type,
    label: LABELS[type],
    season,
    targetTier: targetTierFor(type),
    minVrsScore: type === 'reach-s-event' ? 100 : type.startsWith('major') ? 160 : undefined,
    status: 'active',
    progress: 0,
    baseline: {
      tierParticipations: { ...(session.player.tierParticipations ?? {}) },
      tierChampionships: { ...(session.player.tierChampionships ?? {}) },
      vrsScore: runtime ? computeClubVrsScore(runtime) : 0,
      startYear: season,
      ...(type === 'develop-rookie' && runtime && {
        rookies: Object.fromEntries(runtime.fullRoster.filter(isRookie).map(({ id, reputation, status }) =>
          [id, { reputation, status }])),
      }),
    },
  };
}

// Old objectives did not record individual reputation. Replay only the official
// scorelines from the player's current stint, never maps, breaks or withdrawals.
function legacyRookieWins(session: GameSession, clubId: string, season: number): number {
  const start = Math.max(seasonStart(season, session.player), session.player.team?.joinedRound ?? 0);
  return session.history.filter((item) => {
    const round = item.playedRound ?? item.round;
    return round > start && round <= seasonStart(season + 1, session.player) &&
      item.teamSnapshot?.clubId === clubId && item.success && item.matchStats &&
      item.choiceId !== 'forfeit-injury' &&
      (/^tournament-.+--\d+$/.test(item.eventId) || /^tourney-injury-.+-\d+$/.test(item.eventId));
  }).length;
}

function rookieDevelopment(session: GameSession, runtime: ClubRuntimeState | undefined, goal: ClubSeasonGoal) {
  let promoted: WorldPlayer | undefined;
  let bestGain: number | undefined;
  for (const player of runtime?.fullRoster ?? []) {
    const before = goal.baseline.rookies?.[player.id];
    if (!before) continue;
    if (player.status === 'starter' && ['prospect', 'bench', 'trial'].includes(before.status)) promoted = player;
    if (Number.isFinite(player.reputation) && Number.isFinite(before.reputation)) {
      bestGain = Math.max(bestGain ?? 0, player.reputation - before.reputation);
    }
  }
  const gain = bestGain ?? legacyRookieWins(session, runtime?.clubId ?? session.player.team?.clubId ?? '', goal.season);
  const progress = gain >= 5 ? 1.2 : promoted || gain >= 3 ? 1 : gain / 3;
  const progressDetail = [
    promoted ? `${promoted.name} 已升为首发。` : '',
    bestGain !== undefined ? `本季新人声望最高提升 ${gain} 点。` : `本季入队后已赢 ${gain} 场正式赛。`,
    '每赢一场正式赛，首发新人声望 +1，系列赛只算一场。任一新人声望涨 3 点或升为首发即可完成，涨 5 点超额。',
  ].join('');
  return { progress, progressDetail };
}

function participationDelta(session: GameSession, goal: ClubSeasonGoal, tiers: string[]): number {
  return tiers.reduce((sum, tier) => {
    const current = session.player.tierParticipations?.[tier] ?? 0;
    const baseline = goal.baseline.tierParticipations[tier] ?? 0;
    return sum + Math.max(0, current - baseline);
  }, 0);
}

function mainEventProgress(session: GameSession, goal: ClubSeasonGoal) {
  const player = session.player;
  const target = targetTierFor(goal.type)!;
  const label = target === 'a' ? 'A 级主赛' : target === 'major' ? 'Major' : 'S 级正赛';
  const tiers: TournamentTier[] = target === 's-class' ? ['s-open', 's-closed', 's-class'] : [target];
  const isMain = (t: Tournament) => t.tier === target &&
    t.entryType !== 'open_qualifier' && t.entryType !== 'closed_qualifier';
  const slots = new Set(buildYearTournaments(goal.season).filter(isMain)
    .flatMap((t) => t.qualificationTargets ?? []).flatMap(qualificationFallbackSlots));
  const qualifies = (slot: string) => slots.has(slot) || (target === 'major' && slot.includes('major'));
  const start = Math.max(seasonStart(goal.season, player), player.team?.joinedRound ?? 0);
  const entries = new Set<string>();
  const recorded = new Set<string>();
  let hasDetails = false;
  let qualified = false;

  // The A tier counter combines open qualifiers and main events. Use the first
  // official match per draw so retries and later rounds never add another entry.
  for (const item of session.history) {
    const match = /^tournament-(.+)--(\d+)$/.exec(item.eventId) ?? /^tourney-injury-(.+)-(\d+)$/.exec(item.eventId);
    if (!match) continue;
    const id = match[1]!;
    const firstAppearance = !recorded.has(id);
    recorded.add(id);
    const round = item.playedRound ?? item.round;
    if (round <= start || round > seasonStart(goal.season + 1, player)) continue;
    const tournament = getTournament(id);
    if (!tournament) continue;
    if (tiers.includes(tournament.tier)) hasDetails = true;
    if (item.teamSnapshot && item.teamSnapshot.clubId !== player.team?.clubId) continue;
    if (item.choiceId === 'forfeit-injury') continue;
    if (firstAppearance && isMain(tournament)) entries.add(id);
    // A ticket can already be spent on the next draw when the goal is checked.
    if (item.success && tournament.qualificationMilestones?.some((milestone) =>
      milestone.stageIndex === Number(match[2]) && milestone.rewards.some((reward) => qualifies(reward.slot)))) {
      qualified = true;
    }
  }
  for (const entry of session.tournamentHistory ?? []) {
    if (entry.season !== goal.season || recorded.has(entry.tournamentId)) continue;
    const tournament = getTournament(entry.tournamentId);
    if (!tournament || !tiers.includes(tournament.tier)) continue;
    hasDetails = true;
    if (entry.playerTeamClubId !== player.team?.clubId || !isMain(tournament)) continue;
    if (entry.playerMatches?.length && entry.playerMatches.every((match) => match.score === '退赛')) continue;
    entries.add(entry.tournamentId);
  }
  // A ticket carried across New Year should not complete two seasonal goals.
  const expiryYear = defaultQualificationExpiry(goal.season, 1).year;
  const holdingTicket = [
    [player.qualificationSlots, player.qualificationSlotBatches],
    [player.teamQualificationSlots, player.teamQualificationSlotBatches],
  ] as const;
  const held = holdingTicket.some(([pool, batches]) => Object.entries(pool ?? {}).some(([slot, count]) => {
    if (!qualifies(slot) || count <= 0) return false;
    const known = batches?.filter((batch) => batch.slot === slot);
    return !known?.length || known.some((batch) => batch.count > 0 && batch.expiresAt.year === expiryYear);
  }));
  const pending = player.pendingMatch;
  const booked = pending && pending.resolveYear === goal.season && pending.qualificationSlotUsed &&
    qualifies(pending.qualificationSlotUsed);
  const count = hasDetails ? entries.size : participationDelta(session, goal, tiers);
  const progress = Math.max(count, qualified || held || booked ? 1 : 0);
  const detail = !hasDetails && count > 0 ? '旧存档缺少比赛明细，沿用本季参赛计数。'
    : count > 0 ? `本季已参加 ${count} 届${label}。`
      : progress > 0 ? `已获得${label}资格。` : `本季尚未获得${label}资格。`;
  return { progress, progressDetail: `${detail}取得资格或参加正赛即可完成，参加两届正赛可超额完成。仅参加预选赛不计入。` };
}

function countMajorPlayoffs(session: GameSession, runtime: ClubRuntimeState | undefined, season: number): number {
  const team = session.player.team;
  const clubId = runtime?.clubId ?? team?.clubId;
  const reached = new Set<string>();
  const recorded = new Set<string>();
  const inSeason = (round: number) => round > Math.max(seasonStart(season, session.player), team?.joinedRound ?? 0)
    && round <= seasonStart(season + 1, session.player);

  // A December registration can be played next season. Use the actual week of the
  // quarterfinal win, not the year in the tournament ID or the six-result form feed.
  for (const item of session.history) {
    if (item.teamSnapshot?.clubId !== clubId) continue;
    const match = /^(?:tournament-|tourney-injury-)(y\d+-major-\d+)--?(\d+)$/.exec(item.eventId);
    if (!match) continue;
    const tournamentId = match[1]!;
    recorded.add(tournamentId);
    if (!inSeason(item.playedRound ?? item.round) || item.choiceId === 'forfeit-injury') continue;
    const tournament = getTournament(tournamentId);
    if (!tournament) continue;
    const stage = Number(match[2]);
    const quarterfinal = tournament.bracket.length - 3;
    if (stage > quarterfinal || (stage === quarterfinal && item.success)) reached.add(tournamentId);
  }

  // Older saves may only have a final placement or a club result for a tournament.
  for (const entry of session.tournamentHistory ?? []) {
    if (entry.playerTeamClubId !== clubId || recorded.has(entry.tournamentId)) continue;
    if (getTournament(entry.tournamentId)?.tier !== 'major') continue;
    recorded.add(entry.tournamentId);
    const result = runtime?.recentResults.find((item) => item.tournamentId === entry.tournamentId);
    if (result ? !inSeason(result.round) : entry.season !== season) continue;
    if ((entry.playerFinalPlacement ?? Infinity) <= 4) reached.add(entry.tournamentId);
  }
  for (const item of runtime?.recentResults ?? []) {
    if (item.tier !== 'major' || item.result !== 'deep-run' || !inSeason(item.round)) continue;
    const id = item.tournamentId ?? `round-${item.round}`;
    if (!recorded.has(id)) reached.add(id);
  }
  return reached.size;
}

export function evaluateGoalProgress(
  session: GameSession,
  runtime: ClubRuntimeState | undefined,
  goal: ClubSeasonGoal,
): { progress: number; met: boolean; partial: boolean; progressDetail?: string } {
  let progress = goal.progress ?? 0;
  let progressDetail: string | undefined;
  if (goal.type === 'survive-tier' && runtime) {
    progress = runtime.lastTierChange?.season === goal.season && runtime.lastTierChange.direction === 'relegation'
      ? 0
      : runtime.lastTierChange?.season === goal.season && runtime.lastTierChange.direction === 'promotion'
        ? 1.25
        : 1;
  } else if (goal.type === 'reach-a-main' || goal.type === 'reach-s-event' || goal.type === 'major-qualification') {
    ({ progress, progressDetail } = mainEventProgress(session, goal));
  } else if (goal.type === 'major-title') {
    const titles = Math.max(0, (session.player.tierChampionships?.major ?? 0) - (goal.baseline.tierChampionships.major ?? 0));
    const semifinals = countMajorPlayoffs(session, runtime, goal.season);
    progress = titles || (semifinals ? 0.5 : 0);
    progressDetail = `本季已获 ${titles} 次 Major 冠军。打进四强可部分达标，夺冠即可完成，两冠超额完成。`;
  } else if (goal.type === 'major-playoffs') {
    const majorRuns = (session.player.tierChampionships?.major ?? 0) - (goal.baseline.tierChampionships.major ?? 0);
    const semifinals = countMajorPlayoffs(session, runtime, goal.season);
    progress = Math.max(majorRuns > 0 ? 1.5 : 0, semifinals);
    progressDetail = `本季已打进 ${Math.max(semifinals, majorRuns)} 次 Major 四强。赢下八强赛即可完成，夺冠或两次打进四强可超额完成。`;
  } else if (goal.type === 'develop-rookie') {
    ({ progress, progressDetail } = rookieDevelopment(session, runtime, goal));
  } else if (goal.type === 'rebuild-core' && runtime) {
    progress = runtime.coreStatus === 'player-core' ? 1.25 : runtime.rebuildCorePlayerId ? 1 : 0.4;
  }
  progress = Math.max(0, progress);
  return { progress, met: progress >= 1, partial: progress >= 0.5, progressDetail };
}

export function seasonGoalStatus(progress: number, settled: boolean): ClubSeasonGoalStatus {
  if (progress > 1) return 'exceeded';
  if (progress >= 1) return 'completed';
  if (!settled) return 'active';
  return progress >= 0.5 ? 'partial' : 'failed';
}

export interface SeasonGoalSettlement {
  status: ClubSeasonGoalStatus;
  progress: number;
  patienceDelta: number;
  rebuildPressureDelta: number;
  fameDelta?: number;
  teamTrustDelta?: number;
  performanceBonus?: boolean;
  salaryMultiplier?: number;
  coreStatus?: ClubCoreStatus;
}

export function settleSeasonGoal(
  session: GameSession,
  runtime: ClubRuntimeState,
  goal: ClubSeasonGoal,
): SeasonGoalSettlement {
  const progress = evaluateGoalProgress(session, runtime, goal).progress;
  const status = seasonGoalStatus(progress, true);
  const club = getClub(runtime.clubId);
  const tolerance = club ? (TOLERANCE_MULTIPLIER[clubArchetype(club)] ?? 1) : 1;
  if (status === 'exceeded') {
    return {
      status,
      progress,
      patienceDelta: 14,
      rebuildPressureDelta: -24,
      fameDelta: 4,
      teamTrustDelta: 10,
      ...(runtime.tier === 'pro' || runtime.tier === 'top' ? { performanceBonus: true } : { salaryMultiplier: 1.12 }),
      coreStatus: 'player-core',
    };
  }
  if (status === 'completed') return { status, progress, patienceDelta: 8, rebuildPressureDelta: -12 };
  if (status === 'partial') return { status, progress, patienceDelta: -6, rebuildPressureDelta: Math.round(10 * tolerance) };
  return { status, progress, patienceDelta: -Math.round(18 * tolerance), rebuildPressureDelta: Math.round(28 * tolerance) };
}
