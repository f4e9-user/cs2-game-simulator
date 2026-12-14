import { calendarYear, dateLabel, roundPoint, shortDate } from '../../../shared/calendar.js';
import { fixtureDay } from '../../../shared/matchDays.js';
import { leagueHistoryFor, FIRST_SEASON_YEAR } from '../../../shared/leagueHistory.js';
import { archivedTitles, completeHonours, majorMilestone, playerHonours } from './leagueHistory.js';
import { resultWeekOffset } from './calendar.js';
import { historyViews, rivalryViews } from './chronicle.js';
import { buildMapProfile } from './mapPool.js';
import { publicLeague } from './clubPublic.js';
import { organizationId } from './clubBusiness.js';
import { publicContract, publicPlayerMarket } from './playerMarket.js';
import { buildYearTournaments, countsAsTitle, getTournament, type Tournament } from '../data/tournaments.js';
import type { Club, GameSession, TournamentPlayerAward, TransferRecord, WeeklyNewsItem, WorldPlayer, WorldTournamentSnapshot } from '../types.js';
import type { WorldOverview, WorldRosterMember } from '../../../shared/worldOverview.js';
import { WEEKS_PER_YEAR } from './constants.js';
import { fillAcademy, scoutScore } from './npcDevelopment.js';
import { poachTarget } from './poach.js';
import { nowIso } from './utils.js';
import { getClub } from '../data/clubs.js';
import { calculateClubPower, previewClubRuntime, resolveClubDisplayInfo } from './worldClubs.js';

type DatePoint = { year: number; week: number };

const TIER_ORDER: Record<Tournament['tier'], number> = {
  c: 0,
  b: 1,
  a: 2,
  's-open': 3,
  's-closed': 3,
  's-class': 4,
  major: 5,
};

const TIER_LABELS: Record<Tournament['tier'], string> = {
  c: 'C 级赛事',
  b: 'B 级赛事',
  a: 'A 级赛事',
  's-open': 'S 级公开预选',
  's-closed': 'S 级封闭预选',
  's-class': 'S 级正赛',
  major: 'Major',
};

function tournamentLabel(tournament: Tournament): string {
  const tier = tournament.tier === 'a' && tournament.entryType === 'open_qualifier'
    ? 'A 级公开预选'
    : TIER_LABELS[tournament.tier];
  return `${tournament.displayName}（${tier}）`;
}

function addWeeks(year: number, week: number, offset: number): DatePoint {
  let y = year;
  let w = week + offset;
  while (w > WEEKS_PER_YEAR) {
    w -= WEEKS_PER_YEAR;
    y += 1;
  }
  while (w < 1) {
    w += WEEKS_PER_YEAR;
    y -= 1;
  }
  return { year: y, week: w };
}

function dateKey(point: DatePoint): string {
  return `${point.year}:${point.week}`;
}

function sameDate(a: DatePoint, b: DatePoint): boolean {
  return a.year === b.year && a.week === b.week;
}

function currentDate(session: GameSession): DatePoint {
  return {
    year: session.player.year ?? 1,
    week: session.player.week ?? 1,
  };
}

function currentTournamentWindow(tournament: Tournament, year: number): { signup: DatePoint | null; result: DatePoint | null } {
  if (tournament.signupWeeks === 'always') return { signup: null, result: null };
  const signupWeek = tournament.signupWeeks[0];
  if (!signupWeek) return { signup: null, result: null };
  const signup = { year, week: signupWeek };
  const result = addWeeks(year, signupWeek, resultWeekOffset(tournament));
  return { signup, result };
}

function displayClubName(session: GameSession, clubId: string): string {
  return resolveClubDisplayInfo(session, clubId)?.name ?? '未公开队名';
}

function stageLabel(tournament: Tournament, stageIndex: number): string {
  return tournament.bracket[stageIndex]?.name ?? tournament.bracket[tournament.bracket.length - 1]?.name ?? '赛事阶段';
}

function openingCoverage(tournament: Tournament): boolean {
  return TIER_ORDER[tournament.tier] >= 1;
}

function stageCoverage(tournament: Tournament): boolean {
  return TIER_ORDER[tournament.tier] >= 3;
}

function buildTournamentOpeningNews(
  session: GameSession,
  tournament: Tournament,
  point: DatePoint,
): WeeklyNewsItem[] {
  if (!openingCoverage(tournament)) return [];
  // The actual draw is only known at settlement. Use an archived result
  // instead of guessing which clubs entered this year's field.
  const previousId = tournament.id.replace(/^y\d+-/, `y${point.year - 1}-`);
  const previous = session.worldClubs?.tournamentSnapshots?.find(snapshot =>
    snapshot.tournamentId === previousId && snapshot.year < point.year);
  const lastMajor = session.worldClubs?.historyEdition && point.year === 1 && tournament.tier === 'major' &&
    !session.worldClubs.chronicle?.titles.some(t => t.major) && leagueHistoryFor(session.worldClubs.historyEdition).historicalFinals.find(f => f.major);
  const preview = previous
    ? `上届决赛中，${displayClubName(session, previous.championClubId)} 战胜了 ${displayClubName(session, previous.runnerUpClubId)}。`
    : lastMajor ? `上一次 Major 决赛，${lastMajor.clubName} 击败 ${lastMajor.opponentName}，${lastMajor.playerName} 拿下胜方焦点。`
      : `首个阶段为${stageLabel(tournament, 0)}。`;
  return [{
    id: `world-tournament-open:${tournament.id}:${dateKey(point)}`,
    eventId: `world-tournament-open:${tournament.id}:${dateKey(point)}`,
    type: 'broadcast',
    title: `${dateLabel(point.year, point.week, tournament.signupDay)} ${tournament.displayName} 开放报名`,
    narrative: `${tournamentLabel(tournament)}开放报名。${preview}`,
    source: {
      kind: 'world-tournament',
      year: point.year,
      week: point.week,
      tournamentId: tournament.id,
      resultId: `${tournament.id}:open:${point.year}:${point.week}`,
    },
    createdAt: nowIso(),
  }];
}

function buildTournamentStageNews(
  tournament: Tournament,
  point: DatePoint,
  stageIndex: number,
  today: number,
): WeeklyNewsItem[] {
  if (!stageCoverage(tournament)) return [];
  const grouped = tournament.tier === 'major' || tournament.tier === 's-class';
  const day = grouped && stageIndex === 2 ? fixtureDay('knockout', tournament.tier === 'major' ? 3 : 2) : 2;
  if (today < day) return [];
  const on = (day: number) => shortDate(point.year, point.week, day);
  const stageName = grouped ? ['赛前备战','双败小组赛','淘汰赛'][stageIndex] : stageLabel(tournament, stageIndex);
  const next = grouped ? ['双败小组赛','淘汰赛'][stageIndex] : tournament.bracket[stageIndex + 1]?.name;
  const report = grouped ? [
    '参赛阵容已经锁定，各队正在研究对手的图池。',
    `${on(fixtureDay('opening', 0))}首轮，${on(fixtureDay('winners', 0))}进行胜者组与败者组比赛，${on(fixtureDay('decider', 0))}决胜战。每组前两名晋级。`,
    (tournament.tier === 'major' ? `${on(fixtureDay('knockout', 3))}十六强，` : '') +
      `${on(fixtureDay('knockout', 2))}八强，${on(fixtureDay('knockout', 1))}半决赛，${on(fixtureDay('knockout', 0))}决赛。`,
  ][stageIndex] : undefined;

  return [{
    id: `world-tournament-stage:${tournament.id}:${stageIndex}:${dateKey(point)}`,
    eventId: `world-tournament-stage:${tournament.id}:${stageIndex}:${dateKey(point)}`,
    type: 'broadcast',
    title: `${dateLabel(point.year, point.week, day)} ${tournament.displayName} · ${stageName}`,
    narrative: `${tournament.displayName} 本周进行${stageName}。${report ?? ''}${next ? `接下来是${next}。` : ''}`,
    source: {
      kind: 'world-tournament',
      year: point.year,
      week: point.week,
      day,
      tournamentId: tournament.id,
      resultId: `${tournament.id}:stage:${stageIndex}:${point.year}:${point.week}`,
    },
    createdAt: nowIso(),
  }];
}

// Match scores are saved in draw order. Published results put the winner first.
function winningScore(snapshot: WorldTournamentSnapshot): string | undefined {
  const score = /^(\d+)[-:](\d+)$/.exec(snapshot.finalScore);
  if (!score || score[1] === score[2]) return undefined;
  const a = Number(score[1]), b = Number(score[2]);
  return `${Math.max(a, b)}-${Math.min(a, b)}`;
}

function winnerStandout(snapshot: WorldTournamentSnapshot) {
  return snapshot.standout?.clubId === snapshot.championClubId ? snapshot.standout : undefined;
}

function buildTournamentResultNews(
  session: GameSession,
  tournament: Tournament,
  point: DatePoint,
): WeeklyNewsItem[] {
  const snapshots = session.worldClubs?.tournamentSnapshots ?? [];
  const snapshot = snapshots.find((item) => item.tournamentId === tournament.id && item.resultYear === point.year && item.resultWeek === point.week);
  if (!snapshot) return [];

  const teamName = (id: string) => historicalClubName(session, id, point.year);
  const qualifier = !countsAsTitle(tournament);
  const milestone = tournament.tier === 'major' ? majorMilestone(session.worldClubs, tournament.id) : '';
  const champion = teamName(snapshot.championClubId);
  const runnerUp = teamName(snapshot.runnerUpClubId);
  const score = winningScore(snapshot);
  const standout = winnerStandout(snapshot);
  const detail = standout ? `${standout.age} 岁的 ${standout.name}（${standout.role}）是胜方焦点选手。` : '';
  const rivalry = session.worldClubs?.chronicle?.rivalries.find(link => link.kind === 'club' &&
    link.lastEvent.startsWith(tournament.id + '/') && link.leftWins + link.rightWins > 1 &&
    ((link.leftName === champion && link.rightName === runnerUp) ||
     (link.leftName === runnerUp && link.rightName === champion)));
  const series = rivalry ? `自 ${calendarYear(rivalry.since)} 年结下梁子以来，${rivalry.leftName} 对 ${rivalry.rightName} 已取得 ${rivalry.leftWins} 胜 ${rivalry.rightWins} 负。` : '';
  const finalStage = tournament.bracket[tournament.bracket.length - 1]?.name ?? '决赛';
  const items: WeeklyNewsItem[] = [{
    id: `world-tournament-result:${snapshot.id}`,
    eventId: `world-tournament-result:${snapshot.id}`,
    type: 'broadcast',
    title: `${dateLabel(point.year, point.week, 7)} ${tournament.displayName} 落幕 · ${champion} ${qualifier ? '胜出' : '夺冠'}`,
    narrative: `${champion} 在 ${tournamentLabel(tournament)}决赛中${score ? `以 ${score} ` : ''}击败 ${runnerUp}${qualifier ? '' : '，夺得冠军'}。${detail}${milestone}${series}`,
    report: {
      kind: 'world-tournament',
      stage: finalStage,
      scoreline: score,
      champion,
      runnerUp,
      darkHorse: snapshot.darkHorseClubId ? teamName(snapshot.darkHorseClubId) : undefined,
      bracketSize: tournament.bracket.length,
      participants: snapshot.participants.map((participant) => ({
        clubId: participant.clubId,
        clubName: teamName(participant.clubId),
        seed: participant.seed,
        vrsScore: participant.vrsScore,
        power: participant.power,
        form: participant.form,
      })),
    },
    source: {
      kind: 'world-tournament',
      year: point.year,
      week: point.week,
      tournamentId: tournament.id,
      clubId: snapshot.championClubId,
      resultId: snapshot.id,
    },
    createdAt: nowIso(),
  }];

  if (snapshot.darkHorseClubId) {
    const darkHorse = teamName(snapshot.darkHorseClubId);
    const seed = snapshot.participants.find(item => item.clubId === snapshot.darkHorseClubId)?.seed;
    const darkHorseEventId = `world-tournament-dark-horse:${snapshot.id}:${snapshot.darkHorseClubId}`;
    items.push({
      id: darkHorseEventId,
      eventId: darkHorseEventId,
      type: 'broadcast',
      title: `${darkHorse} 打成黑马`,
      narrative: `${darkHorse} ${seed ? `以 ${seed} 号种子身份` : ''}打入 ${tournament.displayName} 决赛。`,
      source: {
        kind: 'world-tournament',
        year: point.year,
        week: point.week,
        tournamentId: tournament.id,
        clubId: snapshot.darkHorseClubId,
        resultId: snapshot.id,
      },
      createdAt: nowIso(),
    });
  }

  return items;
}

export function buildWorldTournamentNews(session: GameSession): WeeklyNewsItem[] {
  const items: WeeklyNewsItem[] = [];
  const seen = new Set((session.weeklyNews ?? []).map((item) => item.eventId));
  const current = currentDate(session);
  const years = current.year > 1 ? [current.year - 1, current.year] : [current.year];

  for (const year of years) {
    for (const tournament of buildYearTournaments(year, session.player)) {
      const { signup, result } = currentTournamentWindow(tournament, year);
      if (!signup || !result) continue;

      if (sameDate(current, signup) && (session.player.day ?? 7) >= (tournament.signupDay ?? 1)) {
        const openingItems = buildTournamentOpeningNews(session, tournament, current);
        for (const item of openingItems) {
          if (seen.has(item.eventId) || items.some((x) => x.eventId === item.eventId)) continue;
          items.push(item);
        }
      }

      const totalSpan = resultWeekOffset(tournament);
      const currentOffset = (current.year - signup.year) * WEEKS_PER_YEAR + (current.week - signup.week);
      const today = session.player.day ?? 7;
      if (currentOffset >= 1 && (currentOffset < totalSpan || (currentOffset === totalSpan && today < 7)) && TIER_ORDER[tournament.tier] >= 4) {
        const stageIndex = Math.min(tournament.bracket.length - 1, currentOffset - 1);
        const stageItems = buildTournamentStageNews(tournament, current, stageIndex, today);
        for (const item of stageItems) {
          if (seen.has(item.eventId) || items.some((x) => x.eventId === item.eventId)) continue;
          items.push(item);
        }
      }

      if (sameDate(current, result) && today >= 7) {
        const resultItems = buildTournamentResultNews(session, tournament, current);
        for (const item of resultItems) {
          if (seen.has(item.eventId) || items.some((x) => x.eventId === item.eventId)) continue;
          items.push(item);
        }
      }
    }
  }

  // Newest stories appear first in the feed. Keep verified results ahead of
  // stage previews on a busy week, including the year's two Majors.
  const priority = (item: WeeklyNewsItem) => !item.source?.clubId ? 0
    : item.source.tournamentId?.includes('-major-') ? 2 : 1;
  for (const item of items) {
    if (!item.source) continue;
    const t = item.source.tournamentId && getTournament(item.source.tournamentId);
    item.source.day ??= item.eventId.startsWith('world-tournament-open:') && t ? t.signupDay
      : item.source.clubId ? 7 : 2;
  }
  return items.sort((a, b) => priority(a) - priority(b));
}

export function buildWorldTransferNewsItem(
  record: TransferRecord,
  player: Pick<WorldPlayer, 'name'> | undefined,
  toClub: Club,
  fromClub: Club,
): WeeklyNewsItem {
  const promotion = record.type === 'prospect-promotion';
  const internal = record.fromClubId === record.toClubId || record.type === 'benching';
  const packageDeal = record.groupId && record.type === 'rebuild-swap';
  // Annual records include the actual outgoing veteran and the rookie's age
  // at the time. Keep these even if neither player is still on the roster.
  const summary = record.summary.startsWith(toClub.name) ? record.summary : `${toClub.name} · ${record.summary}`;
  const callUp = record.summary.includes('提拔') ? summary
    : `${toClub.name} 将${player ? ` ${player.name} ` : '一名青训选手'}提拔至一队。`;
  return {
    id: `world-transfer:${record.season}:${record.id}`,
    eventId: `world-transfer:${record.id}`,
    type: 'broadcast',
    title: packageDeal ? '青训冠军班底整队转会' : promotion ? '青训新秀升入一队' : internal ? '队内轮换' : '世界转会动态',
    narrative: promotion ? callUp : internal || record.groupId ? summary
      : `${toClub.name} 从 ${fromClub.name} 签下${player ? ` ${player.name}` : '一名选手'}。`,
    source: {
      kind: 'world-transfer',
      year: record.season,
      resultId: record.id,
      clubId: toClub.id,
    },
    createdAt: nowIso(),
  };
}

function knownPlayer(session: GameSession, id: string): Pick<WorldPlayer, 'name'> | undefined {
  if (id === 'player') return session.player;
  for (const club of Object.values(session.worldClubs?.runtimeByClubId ?? {})) {
    const member = club.fullRoster.find(p => p.id === id) ?? club.academy?.find(p => p.id === id);
    if (member) return member;
  }
  return session.player.roster?.find(p => p.id === id);
}

export function buildWorldTransferNews(session: GameSession): WeeklyNewsItem[] {
  const existingIds = new Set((session.weeklyNews ?? []).map((item) => item.eventId));
  const items: WeeklyNewsItem[] = [];
  for (const record of session.transferHistory ?? []) {
    if (items.length >= 4) break;
    // A linked transaction has a single lead announcement, including after a
    // reload. Keep its remaining records only for the players' career logs.
    if (record.groupId && record.id !== record.groupId) continue;
    if (record.season !== session.player.year || existingIds.has(`world-transfer:${record.id}`)) continue;
    const fromClub = getClub(record.fromClubId);
    const toClub = getClub(record.toClubId);
    if (!fromClub || !toClub) continue;
    const item = buildWorldTransferNewsItem(record, knownPlayer(session, record.playerId),
      { ...toClub, name: displayClubName(session, toClub.id) },
      { ...fromClub, name: displayClubName(session, fromClub.id) });
    items.push(item);
    existingIds.add(item.eventId);
  }
  for (const rumor of (session.transferRumors ?? []).slice(0, 6)) {
    if (rumor.resolved || rumor.credibility === 'low') continue;
    const eventId = `world-transfer-rumor:${rumor.id}`;
    if (existingIds.has(eventId)) continue;
    const fromClub = getClub(rumor.fromClubId);
    const toClub = getClub(rumor.toClubId);
    if (!fromClub || !toClub) continue;
    const buyer = rumor.playerId === 'player' ? poachTarget(session.player, session) : null;
    if (rumor.playerId === 'player' && (buyer?.id !== rumor.toClubId ||
      rumor.season !== session.player.year || rumor.fromClubId !== session.player.team?.clubId)) continue;
    items.push({
      id: `${eventId}:${rumor.season}`,
      eventId,
      type: 'broadcast',
      title: '世界转会传闻',
      narrative: buyer
        ? rumor.reason || `${buyer.name}正在关注你在${session.player.team?.name}的表现，计划与你接洽转会。`
        : `传闻：${displayClubName(session, toClub.id)} 正在关注 ${displayClubName(session, fromClub.id)} 的 ${knownPlayer(session, rumor.playerId)?.name ?? '一名选手'}。${rumor.reason}`,
      source: {
        kind: 'world-transfer',
        year: rumor.season,
        resultId: rumor.id,
        clubId: toClub.id,
      },
      createdAt: nowIso(),
    });
    existingIds.add(eventId);
  }
  return items;
}

export function buildWorldNewsSocialPosts(session: GameSession): Array<{ author: string; authorType: 'media'; handle: string; content: string }> {
  const recent = (session.weeklyNews ?? []).slice(-6).reverse();
  const posts: Array<{ author: string; authorType: 'media'; handle: string; content: string }> = [];
  for (const item of recent) {
    if (item.source?.kind !== 'world-tournament' && item.source?.kind !== 'world-club-season' && item.source?.kind !== 'world-transfer') continue;
    const prefix = item.type === 'broadcast' ? '赛事观察' : 'HLTV Brief';
    posts.push({
      author: prefix,
      authorType: 'media',
      handle: prefix === '赛事观察' ? '@tournament_watch' : '@hltv_brief',
      content: `${item.title}｜${item.narrative}`,
    });
    if (posts.length >= 2) break;
  }
  return posts;
}

export function historicalClubName(session: GameSession, id: string, season: number) {
  const old = session.worldClubs?.league?.closures.filter(c => c.clubId === id && season <= c.season).at(-1);
  return old?.name ?? displayClubName(session,id);
}

interface ObservedFinal {
  season: number;
  week?: number;
  name: string;
  championId: string;
  runnerUpId: string;
  score?: string;
  major: boolean;
  star?: { id: string; name: string };
  playerTeamId?: string;
  playerTeamName?: string;
}

function namedWinner(award: TournamentPlayerAward | undefined, championId: string) {
  // Early saves used roster slots like "starter-1" as a display name even
  // when there was no recorded performance. They cannot establish an honor.
  if (!award?.playerId || award.clubId !== championId || !award.playerName ||
      /^(?:starter-\d+$|transfer-prospect-|club-|MVP$|暂无记录$)/.test(award.playerName)) return;
  return { id: award.playerId, name: award.playerName };
}

// A Major is also recorded in its own long-term archive. Prefer the complete
// event and keep a single copy even if an older save contains both draws.
function observedFinals(session: GameSession) {
  const finals = new Map<string, ObservedFinal>();
  for (const t of session.worldClubs?.tournamentSnapshots ?? []) {
    if (!t.championClubId || !t.runnerUpClubId || t.championClubId === t.runnerUpClubId) continue;
    finals.set(t.tournamentId, {
      season: t.resultYear, week: t.resultWeek, name: t.tournamentName,
      championId: t.championClubId, runnerUpId: t.runnerUpClubId,
      major: t.tier === 'major', score: winningScore(t), star: winnerStandout(t),
    });
  }
  for (const t of session.tournamentHistory ?? []) {
    if (!t.championClubId || !t.runnerUpClubId || t.championClubId === t.runnerUpClubId) continue;
    const definition = getTournament(t.tournamentId);
    finals.set(t.tournamentId, {
      season: t.resultYear ?? t.season, week: t.resultWeek,
      name: t.tournamentName ?? definition?.displayName ?? '赛事决赛',
      championId: t.championClubId, runnerUpId: t.runnerUpClubId,
      playerTeamId: t.playerTeamClubId, playerTeamName: t.playerTeamName,
      major: definition?.tier === 'major', score: t.finalScore,
      star: namedWinner(t.awards?.winnerMvp, t.championClubId),
    });
  }
  for (const t of session.worldClubs?.majorHistory ?? []) {
    if (!t.championClubId || !t.runnerUpClubId || t.championClubId === t.runnerUpClubId) continue;
    const prior = finals.get(t.tournamentId);
    const star = namedWinner(t.winnerMvp, t.championClubId);
    if (prior) {
      if (prior.championId === t.championClubId) prior.star ??= star;
      continue;
    }
    finals.set(t.tournamentId, {
      season: t.season, name: getTournament(t.tournamentId)?.displayName ?? 'Major',
      championId: t.championClubId, runnerUpId: t.runnerUpClubId, major: true, star,
    });
  }
  return [...finals.values()].sort((a, b) => b.season - a.season || (b.week ?? 0) - (a.week ?? 0));
}

/** Project the public record on demand. Before the first monthly tick the
 * initial intake can be previewed using the identical deterministic draft. */
export function buildWorldOverview(session: GameSession): WorldOverview {
  const pool = session.worldClubs;
  const season = pool?.season ?? session.player.year;
  const clubs: WorldOverview['clubs'] = {};
  const prospects: WorldPlayer[] = [];
  const milestones = new Map<string, Array<{ season: number; text: string }>>();
  function mention(id: string, season: number, text: string, date = `${calendarYear(season)} 年`) {
    const entries = milestones.get(id) ?? [];
    entries.push({ season, text: date + text });
    milestones.set(id, entries);
  }

  const finals = observedFinals(session);
  const majorSpotlights = new Map<string, number>();
  const opening = archivedTitles(pool);
  const titles = [...(pool?.chronicle?.titles ?? []), ...opening];
  const honours = playerHonours(pool, titles);
  if (opening.length) {
    for (const f of leagueHistoryFor(pool?.historyEdition).historicalFinals) {
      if (f.major) majorSpotlights.set(f.playerId, (majorSpotlights.get(f.playerId) ?? 0) + 1);
      for (const member of f.starters) {
        const entries = milestones.get(member.id) ?? [];
        const spotlight = f.playerId === member.id ? ' · 胜方焦点' : '';
        entries.push({ season: f.year - FIRST_SEASON_YEAR + 1, text: `${f.year} · ${f.clubName} · ${f.event} 冠军${spotlight}` });
        milestones.set(member.id, entries);
      }
    }
  }
  const when = (final: ObservedFinal) => final.week ? dateLabel(final.season, final.week, 7) : `${calendarYear(final.season)} 年`;
  for (const final of finals) {
    const { star } = final;
    if (!star) continue;
    if (final.major) majorSpotlights.set(star.id, (majorSpotlights.get(star.id) ?? 0) + 1);
    mention(star.id, final.season,
      ` · ${historicalClubName(session, final.championId, final.season)} · ${final.name} 胜方焦点`, when(final));
  }
  const namedPromotions = new Set<string>();
  for (const record of session.transferHistory ?? []) {
    const team = historicalClubName(session, record.toClubId, record.season);
    if (record.type === 'prospect-promotion' || (record.groupId && record.type !== 'benching')) {
      namedPromotions.add(`${record.season}:${record.playerId}`);
    }
    if (record.fromClubId.startsWith('player-entry:')) {
      // The amateur side has no permanent club page and may already have split.
      mention(record.playerId, record.season, ' · ' + record.summary);
    } else if (record.type === 'prospect-promotion') {
      mention(record.playerId, record.season, ` · 从${team}青训升入一队`);
    } else if (record.type === 'benching') {
      mention(record.playerId, record.season, ` · 在${team}让出首发位置`);
    } else if (record.groupId && record.type === 'rebuild-swap') {
      mention(record.playerId, record.season, ` · 随${historicalClubName(session, record.fromClubId, record.season)}青训五人组转会至${team}`);
    } else if (record.groupId && record.type === 'role-fix') {
      mention(record.playerId, record.season, ` · 从${historicalClubName(session, record.fromClubId, record.season)}升入一队`);
    } else if (record.toClubId !== record.fromClubId) {
      mention(record.playerId, record.season, ` · 从${historicalClubName(session, record.fromClubId, record.season)}转会至${team}`);
    }
  }
  for (const story of pool?.market?.stories ?? []) {
    if (['breakthrough', 'injury', 'departure', 'academy-rejection'].includes(story.kind)) {
      mention(story.playerId, story.season, ' · ' + story.text);
    }
  }
  for (const decision of session.player.director?.decisions ?? []) {
    if (decision.kind !== 'academy' || !decision.personId) continue;
    mention(decision.personId, roundPoint(decision.round, session.player).year,
      ` · 获${decision.clubName}一队试训邀请`);
  }

  function career(id: string) {
    const trail = (milestones.get(id) ?? []).sort((a, b) => b.season - a.season).map(entry => entry.text);
    return {
      honours: honours.get(id), majorSpotlights: majorSpotlights.get(id),
      milestones: trail.length ? trail : undefined,
    };
  }

  function publicMember(member: WorldPlayer): WorldRosterMember {
    const { id, name, age, role, status, scoutingNote } = member;
    const firstSeen = member.scoutedRound ?? (status === 'prospect' ? member.joinedRound : undefined);
    if (member.promotedRound != null) {
      const promoted = roundPoint(member.promotedRound + 1, session.player).year;
      if (!namedPromotions.has(`${promoted}:${id}`)) mention(id, promoted, ' · 从青训升入一队');
    }
    if (firstSeen != null) mention(id, roundPoint(firstSeen + 1, session.player).year, ' · 首次进入青训名单');
    return { id, name, age, role, status, region: member.region, scoutingNote, ...career(id) };
  }

  const runtimes = { ...pool?.runtimeByClubId };
  if (pool && season === 1 && session.player.round < 4 && pool.lastGlobalTickRound == null) {
    for (const id of [...pool.activeClubIds, ...pool.relevantClubIds, ...pool.staticClubIds]) {
      if (!getClub(id) || runtimes[id]?.academy) continue;
      runtimes[id] = fillAcademy(previewClubRuntime(session, id), session.id, season);
    }
  }
  for (const club of Object.values(runtimes)) {
    const academy = club.academy ?? [];
    const definition = getClub(club.clubId);
    if (!definition?.isRival) prospects.push(...academy);
    const orgId = organizationId(club);
    const record = club.seasonRecord;
    clubs[club.clubId] = {
      mapProfile: buildMapProfile(session, club.clubId, club.fullRoster),
      orgId, foundedSeason: club.business?.foundedSeason,
      isLegacyGiant: orgId === club.clubId && !definition?.isRival && definition?.clubArchetype === 'legacy-giant',
      tier: club.tier,
      power: calculateClubPower(club),
      current: record && { events: record.events, titles: record.titles, majorTitles: record.majorTitles },
      roster: [...club.fullRoster, ...(club.paidTrial ? [club.paidTrial] : []), ...academy].map(member => ({
        ...publicMember(member), contract: member.status === 'starter' || member === club.paidTrial
          ? publicContract(member, club) : undefined,
      })),
      seasons: [],
      finals: [],
    };
  }
  for (const summary of pool?.seasonSummaries ?? []) {
    for (const { clubId, orgId, tier, vrs, power, titles, majorTitles } of summary.clubTable ?? []) {
      if ((orgId ?? clubId) !== clubs[clubId]?.orgId) continue;
      clubs[clubId]?.seasons.push({ season: summary.season, tier, vrs, power, titles, majorTitles });
    }
  }
  for (const final of finals) {
    const teamName = (id: string) => id === final.playerTeamId && final.playerTeamName
      ? final.playerTeamName : historicalClubName(session,id,final.season);
    const label = `${when(final)} · ${final.name}`;
    const result = final.score === '退赛'
      ? `${teamName(final.championId)} 获胜（${teamName(final.runnerUpId)} 退赛）`
      : `${teamName(final.championId)} ${final.score ?? '战胜'} ${teamName(final.runnerUpId)}`;
    const line = `${label} · ${result}` + (final.star ? ` · 焦点选手 ${final.star.name}` : '');
    const winner = clubs[final.championId];
    if (final.major && winner && final.season >= (winner.foundedSeason ?? 1)) winner.latestMajorTitle ??= label;
    for (const id of [final.championId, final.runnerUpId]) {
      if (final.season < (clubs[id]?.foundedSeason ?? 1)) continue;
      const recent = clubs[id]?.finals;
      if (recent && recent.length < 3) recent.push(line);
    }
  }

  completeHonours(clubs, opening, pool?.historyEdition);
  const market = pool && publicPlayerMarket(pool);
  for (const agent of market?.freeAgents ?? []) Object.assign(agent, career(agent.id));

  // Scout opinions are noisy observations of today's play. No private roll
  // or numeric scout estimate is included in the response.
  const watchlist = prospects
    .map(p => ({ id: p.id, score: scoutScore(p, season, session.player) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 8).map(p => p.id);
  return { season, clubs, watchlist, ...(pool && {
    historyEdition: pool.historyEdition,
    annualRankings: (pool.annualRanking?.history ?? []).map(({ debate, ...ballot }) => ({
      ...ballot, debate: debate && { higher: debate.higher, lower: debate.lower },
    })),
    league: publicLeague(session), market, rivalries: rivalryViews(pool, session.player),
    ...historyViews({ ...pool, runtimeByClubId: runtimes }, session.player, session.status === 'ended', titles),
  }) };
}
