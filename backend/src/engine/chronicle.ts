import { calendarYear } from '../../../shared/calendar.js';
import { LEGEND, type Chronicle, type EliteTitle, type Grudge } from '../../../shared/chronicle.js';
import type { DynastyView, LegendView, RivalryView } from '../../../shared/worldOverview.js';
import type { GameSession, Player, TournamentInstance, WorldClubPool } from '../types.js';
import { registeredTeammatesFor } from './tournamentInstance.js';
import { hashString } from './utils.js';
import { getClub } from '../data/clubs.js';
import { archivedTitles } from './leagueHistory.js';
import { countsAsTitle, type Tournament } from '../data/tournaments.js';

type Side = { id: string; name: string };

function identity(pool: WorldClubPool, id: string): Side | undefined {
  const c = pool.runtimeByClubId[id];
  const base = getClub(id);
  if (!base || base.isRival) return;
  return { id: c?.business?.orgId ?? id, name: c?.displayName ?? base.name };
}

function heat(link: Grudge, season: number) {
  return Math.max(0, link.heat - Math.max(0, season - link.lastSeason) * 14);
}

function strength(link: Grudge, season: number): RivalryView['intensity'] {
  const n = heat(link, season);
  return n >= 78 ? '宿敌' : n >= 48 ? '激烈' : n >= 16 ? '初生' : '沉寂';
}

function history(pool: WorldClubPool): Chronicle {
  return pool.chronicle ?? { rivalries: [], titles: [], recentIds: [] };
}

function personal(link: Grudge) {
  return link.leftId === 'player' || (link.kind === 'duel' && link.rightId === 'player');
}

function remember(links: Grudge[], entry: Grudge): Grudge[] {
  const remaining = links.filter(
    (l) => !(l.leftId === entry.leftId && l.rightId === entry.rightId && l.kind === entry.kind),
  );
  // Prioritise the human player's own history even in a very busy world.
  if (remaining.length >= 120) {
    let weakest = -1;
    for (const [i, link] of remaining.entries()) {
      if (
        !personal(link) &&
        (weakest < 0 || heat(link, entry.lastSeason) <= heat(remaining[weakest]!, entry.lastSeason))
      )
        weakest = i;
    }
    if (weakest >= 0) remaining.splice(weakest, 1);
    else if (!personal(entry)) return links;
    else remaining.pop();
  }
  return [entry, ...remaining];
}

function duelBetween(links: Grudge[], first: string, second: string) {
  return links.find(
    (l) =>
      l.kind === 'duel' &&
      ((l.leftId === first && l.rightId === second) || (l.leftId === second && l.rightId === first)),
  );
}

// Each rival must be registered on exactly one of the two opposing sides.
function duelSide(link: Grudge, a: { has(id: string): boolean }, b: { has(id: string): boolean }) {
  const left = a.has(link.leftId);
  if (left === b.has(link.leftId) || left === a.has(link.rightId) || left !== b.has(link.rightId)) return;
  return left ? 'left' : 'right';
}

function newDuel(left: Side, right: Side, season: number, origin: string, key: string): Grudge {
  return {
    kind: 'duel',
    leftId: left.id,
    leftName: left.name,
    rightId: right.id,
    rightName: right.name,
    since: season,
    origin,
    latest: origin,
    lastSeason: season,
    heat: 0,
    leftWins: 0,
    rightWins: 0,
    lastEvent: key,
  };
}

// Top 20 debates can start a rivalry before two players have ever met. Keep
// the original left/right order if the jury reverses its verdict next year.
export function recordRankingDuel(
  pool: WorldClubPool,
  season: number,
  higher: Side,
  lower: Side,
  origin: string,
): WorldClubPool {
  if (!higher.id || !lower.id || higher.id === lower.id || !origin.trim()) return pool;
  const past = history(pool);
  const prior = duelBetween(past.rivalries, higher.id, lower.id);
  // The ballot is for the preceding season. The callout and its consequences
  // take effect when the list is published, not a season retroactively.
  const published = Math.max(pool.season, season);
  if (prior && ((prior.lastRankingSeason ?? 0) >= season || prior.lastSeason > published)) return pool;
  const key = `top20:${season}:${higher.id}:${lower.id}`;
  const entry = prior ?? newDuel(higher, lower, published, origin, key);
  const rivalries = remember(past.rivalries, {
    ...entry,
    lastEvent: key,
    lastRankingSeason: season,
    latest: origin,
    lastSeason: published,
    heat: Math.min(100, heat(entry, published) + 45),
  });
  return { ...pool, chronicle: { ...past, rivalries } };
}

export function personalHistory(
  pool: WorldClubPool,
  person: Side,
  clubId: string,
  reason: string,
  eventId: string,
): WorldClubPool {
  const club = identity(pool, clubId);
  if (!club) return pool;
  const past = history(pool);
  const prior = past.rivalries.find((l) => l.kind === 'person' && l.leftId === person.id && l.rightId === club.id);
  if (prior?.lastEvent === eventId) return pool;
  const entry: Grudge = {
    kind: 'person',
    leftId: person.id,
    leftName: person.name,
    rightId: club.id,
    rightName: club.name,
    since: prior?.since ?? pool.season,
    origin: prior?.origin ?? reason,
    latest: reason,
    lastSeason: pool.season,
    leftWins: prior?.leftWins ?? 0,
    rightWins: prior?.rightWins ?? 0,
    heat: Math.min(100, (prior ? heat(prior, pool.season) : 0) + 45),
    lastEvent: eventId,
  };
  return { ...pool, chronicle: { ...past, rivalries: remember(past.rivalries, entry) } };
}

export function marketRivalries(pool: WorldClubPool) {
  let next = pool;
  const titles = [...archivedTitles(pool), ...(pool.chronicle?.titles ?? [])];
  for (const story of pool.market?.stories ?? []) {
    if (story.season !== pool.season || (story.kind !== 'academy-rejection' && story.kind !== 'release')) continue;
    if (identity(pool, story.clubId)?.id !== story.orgId) continue;
    // Most roster changes are routine. A missed academy opportunity or
    // breaking up a winning lineup is more likely to leave a mark.
    const decorated = titles.some(
      (t) => t.orgId === story.orgId && t.starters.some((p) => p.id === story.playerId),
    );
    const threshold = story.kind === 'academy-rejection' ? 32 : decorated ? 28 : 7;
    if ((hashString(story.id + ':rivalry') >>> 0) % 100 >= threshold) continue;
    next = personalHistory(
      next,
      { id: story.playerId, name: story.playerName },
      story.clubId,
      story.text,
      story.id,
    );
  }
  return next;
}

// The human side registers four teammates plus the player. Keep the exact
// lineup even if a later transfer changes the club's roster.
function lineup(draw: TournamentInstance, clubId: string, player: Player): Side[] {
  const squad = (draw.teamRosters?.[clubId] ?? [])
    .filter((p) => p.status === 'starter' && p.clubId === clubId)
    .map(({ id, name }) => ({ id, name }));
  if (draw.playerTeamClubId !== clubId) return squad;
  const teammates = registeredTeammatesFor(draw);
  return [{ id: 'player', name: player.name }, ...teammates.slice(0, 4)];
}

export function recordCompetition(
  pool: WorldClubPool,
  draw: TournamentInstance,
  event: Tournament,
  player: Player,
): Chronicle {
  const previous = history(pool);
  const awards = draw.awards;
  if (
    !awards ||
    draw.status !== 'completed' ||
    draw.tournamentId !== event.id ||
    previous.recentIds.includes(event.id)
  )
    return previous;
  const season = pool.season;
  let { rivalries, titles, otherWins } = previous;
  const registrations = new Map<string, Map<string, Side>>();
  function startersFor(clubId: string) {
    let players = registrations.get(clubId);
    if (!players) {
      players = new Map(lineup(draw, clubId, player).map((p) => [p.id, p]));
      registrations.set(clubId, players);
    }
    return players;
  }
  const elite = event.tier === 'major' || event.tier === 's-class';
  const champion = identity(pool, awards.championClubId);
  const amateurWon = awards.championClubId === draw.playerTeamClubId && awards.championClubId.startsWith('player-entry:');
  if (!elite && (champion || amateurWon) && countsAsTitle(event)) {
    otherWins = { ...otherWins };
    for (const id of startersFor(awards.championClubId).keys()) {
      otherWins[id] = (otherWins[id] ?? 0) + 1;
    }
  }
  if (elite && champion && !titles.some((t) => t.id === event.id)) {
    const starters = [...startersFor(awards.championClubId).values()];
    const mvp = awards.winnerMvp?.playerId;
    titles = [
      {
        id: event.id,
        season,
        major: event.tier === 'major',
        orgId: champion.id,
        name: champion.name,
        starters,
        mvp: starters.some((s) => s.id === mvp) ? mvp : undefined,
      },
      ...titles,
    ].slice(0, 360);
  }
  const seen = new Set<string>();
  for (const [stageIndex, stage] of draw.stages.entries()) {
    for (const match of [...(stage.priorPlayerMatches ?? []), ...stage.matches]) {
      if (!match.completed || !match.winnerClubId || match.score === '退赛' || seen.has(match.id)) continue;
      seen.add(match.id);
      const a = identity(pool, match.teamAClubId);
      const b = identity(pool, match.teamBClubId);
      if (!a || !b || a.id === b.id) continue;
      if (match.winnerClubId !== match.teamAClubId && match.winnerClubId !== match.teamBClubId) continue;
      const winner = match.winnerClubId === match.teamAClubId ? a : b;
      const loser = winner === a ? b : a;
      const loserClubId = winner === a ? match.teamBClubId : match.teamAClubId;
      const final = stageIndex === draw.stages.length - 1;
      const key = event.id + '/' + match.id;
      const fixture = event.displayName + (final ? '决赛' : ' · ' + stage.name);
      const detail = `${fixture}，${winner.name} 战胜了 ${loser.name}。`;
      const old = rivalries.find(
        (l) =>
          l.kind === 'club' &&
          ((l.leftId === a.id && l.rightId === b.id) || (l.leftId === b.id && l.rightId === a.id)),
      );
      if ((final && elite) || old) {
        const left = old?.leftId === b.id ? b : a;
        const right = left === a ? b : a;
        const gain = final && event.tier === 'major' ? 75 : final && elite ? 48 : final ? 24 : elite ? 16 : 7;
        rivalries = remember(rivalries, {
          kind: 'club',
          leftId: left.id,
          leftName: left.name,
          rightId: right.id,
          rightName: right.name,
          since: old?.since ?? season,
          origin: old?.origin ?? detail,
          latest: detail,
          lastSeason: season,
          lastEvent: key,
          heat: Math.min(100, (old ? heat(old, season) : 0) + gain),
          leftWins: (old?.leftWins ?? 0) + Number(winner === left),
          rightWins: (old?.rightWins ?? 0) + Number(winner === right),
        });
      }
      const wonBy = startersFor(match.winnerClubId);
      const lostBy = startersFor(loserClubId);
      // A close score alone is common. Outside a Major, the winner's MVP
      // must have stood out in the final, with a comparable rival across
      // the event. This only gates new duels, never a rematch.
      const closeFinal =
        final &&
        event.tier === 's-class' &&
        (match.seriesType === 'bo5'
          ? /^(2-3|3-2)$/.test(match.score ?? '')
          : match.seriesType === 'bo3' && /^(1-2|2-1)$/.test(match.score ?? '')) &&
        match.standoutPlayerIds?.includes(awards.winnerMvp?.playerId) &&
        Math.abs(Math.round(awards.winnerMvp.rating * 100) - Math.round(awards.loserMvp?.rating * 100)) <= 8;
      if (
        final &&
        (event.tier === 'major' || closeFinal) &&
        match.winnerClubId === awards.championClubId &&
        loserClubId === awards.runnerUpClubId &&
        awards.winnerMvp?.clubId === match.winnerClubId &&
        awards.loserMvp?.clubId === loserClubId
      ) {
        const first = wonBy.get(awards.winnerMvp.playerId);
        const second = lostBy.get(awards.loserMvp.playerId);
        if (
          first?.id &&
          second?.id &&
          !wonBy.has(second.id) &&
          !lostBy.has(first.id) &&
          !duelBetween(rivalries, first.id, second.id)
        ) {
          const reason = `${detail}${first.name} 和 ${second.name} 分获胜方与败方 MVP。`;
          rivalries = remember(rivalries, newDuel(first, second, season, reason, key));
        }
      }
      for (const link of rivalries) {
        if (link.kind === 'duel') {
          const side = duelSide(link, wonBy, lostBy);
          if (!side) continue;
          const leftWon = side === 'left';
          const first = leftWon ? link.leftName : link.rightName;
          const second = leftWon ? link.rightName : link.leftName;
          const gain = final && elite ? (event.tier === 'major' ? 55 : 40) : elite ? 24 : 14;
          rivalries = remember(rivalries, {
            ...link,
            lastEvent: key,
            latest: `${fixture}，${first} 随 ${winner.name} 击败了 ${second} 效力的 ${loser.name}。`,
            lastSeason: season,
            heat: Math.min(100, heat(link, season) + gain),
            leftWins: link.leftWins + Number(leftWon),
            rightWins: link.rightWins + Number(!leftWon),
          });
          continue;
        }
        if (link.kind !== 'person' || (link.rightId !== a.id && link.rightId !== b.id)) continue;
        const opposite = link.rightId === a.id ? match.teamBClubId : match.teamAClubId;
        if (!startersFor(opposite).has(link.leftId)) continue;
        const won = winner.id !== link.rightId;
        rivalries = remember(rivalries, {
          ...link,
          lastEvent: key,
          latest: detail,
          lastSeason: season,
          heat: Math.min(100, heat(link, season) + (elite ? 30 : 20)),
          leftWins: link.leftWins + Number(won),
          rightWins: link.rightWins + Number(!won),
        });
      }
    }
  }
  return { rivalries, titles, otherWins, recentIds: [event.id, ...previous.recentIds].slice(0, 96) };
}

function involves(l: Grudge, org: string | undefined) {
  return personal(l) || (l.kind !== 'duel' && l.rightId === org) || (l.kind === 'club' && l.leftId === org);
}

export function currentRivalry(session: Pick<GameSession, 'worldClubs' | 'player' | 'activeTournamentInstance'>) {
  const { player, worldClubs: pool } = session;
  const other = player.pendingMatch?.opponent?.clubId;
  if (!pool?.chronicle || !other || !player.team) return;
  const home = identity(pool, player.team.clubId);
  const away = identity(pool, other);
  if (!home || !away || home.id === away.id) return;
  const draw = session.activeTournamentInstance;
  function starters(clubId: string) {
    if (
      draw &&
      draw.tournamentId === player.pendingMatch?.tournamentId &&
      draw.playerTeamClubId === player.team?.clubId &&
      (draw.teamRosters?.[clubId] || (draw.playerTeamClubId === clubId && draw.registeredTeammates))
    ) {
      return new Set(lineup(draw, clubId, player).map((p) => p.id));
    }
    return clubId === player.team?.clubId
      ? new Set(['player', ...(player.roster ?? []).slice(0, 4).map((p) => p.id)])
      : new Set(pool?.runtimeByClubId[clubId]?.fullRoster.filter((p) => p.status === 'starter').map((p) => p.id));
  }
  const atHome = starters(player.team.clubId);
  const visiting = starters(other);
  return pool.chronicle.rivalries
    .filter((l) => {
      // An academy rejection can predate a player's Major debut by years.
      // A first meeting on the big stage is still worth remembering.
      const firstReunion =
        l.kind !== 'club' &&
        l.leftWins + l.rightWins === 0 &&
        (player.pendingMatch?.tier === 'major' || player.pendingMatch?.tier === 's-class');
      if (!firstReunion && heat(l, pool.season) < 16) return false;
      if (l.kind === 'club')
        return (l.leftId === home.id && l.rightId === away.id) || (l.rightId === home.id && l.leftId === away.id);
      if (l.kind === 'duel') return Boolean(duelSide(l, atHome, visiting));
      if (l.rightId === away.id) return atHome.has(l.leftId);
      if (l.rightId === home.id) return visiting.has(l.leftId);
      return false;
    })
    .sort((a, b) => Number(personal(b)) - Number(personal(a)) || heat(b, pool.season) - heat(a, pool.season))[0];
}

export function clashText(l: Grudge) {
  if (l.kind === 'duel') {
    const reverse = l.rightId === 'player';
    const left = personal(l) ? '你' : l.leftName;
    const right = reverse ? l.leftName : l.rightName;
    const [wins, losses] = reverse ? [l.rightWins, l.leftWins] : [l.leftWins, l.rightWins];
    const record = wins + losses ? `随队交手 ${wins} 胜 ${losses} 负` : '结怨后首次交手';
    return `${left} 对阵 ${right} · ${record} · ${calendarYear(l.since)} 年结怨。${l.origin}`;
  }
  const subject =
    l.kind === 'club' ? '两队旧账' : `${l.leftId === 'player' ? '你' : l.leftName}和${l.rightName}的旧事`;
  return `${subject} · ${calendarYear(l.since)} 年，${l.origin}`;
}

export function rivalryViews(pool: WorldClubPool, player: Player): RivalryView[] {
  const home = player.team && identity(pool, player.team.clubId);
  const closed = new Set(pool.league?.closures.map((c) => c.orgId));
  const teammates = new Set(player.roster?.map((p) => p.id));
  const available = new Set(pool.market?.freeAgents.map((a) => a.player.id));
  if (player.stage !== 'retired') available.add('player');
  for (const id of teammates) available.add(id);
  for (const club of Object.values(pool.runtimeByClubId)) {
    for (const p of club.fullRoster) available.add(p.id);
    for (const p of club.academy ?? []) available.add(p.id);
    if (club.paidTrial) available.add(club.paidTrial.id);
  }
  return history(pool)
    .rivalries.map((l) => {
      const leftInactive = l.kind === 'club' ? closed.has(l.leftId) : !available.has(l.leftId);
      const rightInactive = l.kind === 'duel' ? !available.has(l.rightId) : closed.has(l.rightId);
      const { heat: _, lastEvent: __, lastRankingSeason: ___, ...info } = l;
      return {
        ...info,
        meetings: l.leftWins + l.rightWins,
        intensity: leftInactive || rightInactive ? ('沉寂' as const) : strength(l, pool.season),
        involvingPlayer:
          involves(l, home?.id) ||
          (l.kind !== 'club' && teammates.has(l.leftId)) ||
          (l.kind === 'duel' && teammates.has(l.rightId)),
      };
    })
    .sort(
      (a, b) =>
        Number(b.involvingPlayer) - Number(a.involvingPlayer) ||
        b.lastSeason - a.lastSeason ||
        b.meetings - a.meetings,
    );
}

// A stable core needs at least three players who actually won together in
// different seasons. Four early wins and one with an entirely new lineup
// must never turn a single-season peak into a dynasty.
function championshipCore(rows: EliteTitle[]): string[] {
  const count = new Map<string, number>();
  for (const row of rows) for (const p of row.starters) count.set(p.id, (count.get(p.id) ?? 0) + 1);
  const threshold = Math.ceil(rows.length * 0.75);
  let best: Side[] = [];
  for (const [i, a] of rows.entries()) {
    for (const b of rows.slice(i + 1)) {
      if (a.season === b.season) continue;
      const shared = a.starters.filter(
        (p) => count.get(p.id)! >= threshold && b.starters.some((s) => s.id === p.id),
      );
      if (shared.length > best.length) best = shared;
    }
  }
  return best.map((p) => p.name);
}

export function historyViews(
  pool: WorldClubPool, player: Player, ended = player.stage === 'retired', titles = history(pool).titles,
) {
  const clubs = new Map<string, EliteTitle[]>();
  const legends = new Map<string, LegendView>();
  const active = new Set<string>();
  if (player.team && !ended) active.add('player');
  for (const club of Object.values(pool.runtimeByClubId)) {
    for (const p of club.fullRoster) active.add(p.id);
    if (club.paidTrial) active.add(club.paidTrial.id);
  }
  const free = new Set(pool.market?.freeAgents.map((x) => x.player.id));
  for (const title of titles) {
    if (title.regional) continue;
    const byClub = clubs.get(title.orgId) ?? [];
    byClub.push(title);
    clubs.set(title.orgId, byClub);
    for (const p of title.starters) {
      const row: LegendView = legends.get(p.id) ?? {
        playerId: p.id,
        name: p.name,
        clubs: [],
        majors: 0,
        eliteTitles: 0,
        mvps: 0,
        majorMvps: 0,
        score: 0,
        firstSeason: title.season,
        lastSeason: title.season,
        status: active.has(p.id)
          ? '现役'
          : free.has(p.id) || (p.id === 'player' && !ended)
            ? '自由人'
            : '离开赛场',
        label: '冠军成员',
      };
      if (!row.clubs.includes(title.name)) row.clubs.unshift(title.name);
      row.firstSeason = Math.min(row.firstSeason, title.season);
      row.lastSeason = Math.max(row.lastSeason, title.season);
      if (title.major) row.majors++;
      else row.eliteTitles++;
      if (title.mvp === p.id) {
        row.mvps++;
        if (title.major) row.majorMvps++;
      }
      // Only dated top-level results count, with extra credit for longevity
      // and individual play. Celebrity, contracts and hidden talent are absent.
      row.score =
        row.majors * 10 +
        row.eliteTitles * 3 +
        row.mvps * 3 +
        row.majorMvps * 4 +
        Math.min(6, row.lastSeason - row.firstSeason);
      row.label =
        row.score >= LEGEND.score &&
        row.mvps >= LEGEND.mvps &&
        (row.majorMvps > 0 || row.mvps >= LEGEND.withoutMajorMvp) &&
        row.lastSeason > row.firstSeason
          ? '传奇'
          : row.score >= 18
            ? '名将'
            : '冠军成员';
      legends.set(p.id, row);
    }
  }
  const dynasties: DynastyView[] = [];
  for (const [orgId, records] of clubs) {
    // Classify the best run with at least three shared championship starters.
    // Two unrelated winning lineups at the same club do not make a dynasty.
    let best: DynastyView | undefined;
    const seasons = [...new Set(records.map((t) => t.season))];
    for (const end of seasons)
      for (const span of [1, 2]) {
        const rows = records.filter((r) => r.season <= end && r.season >= end - span);
        if (rows.length < 2) continue;
        const names = championshipCore(rows);
        const majors = rows.filter((t) => t.major).length;
        const eliteTitles = rows.length - majors;
        const start = Math.min(...rows.map((t) => t.season));
        const multi = start < end && names.length >= 3;
        const label =
          multi && majors >= 2 && rows.length >= 5
            ? '王朝'
            : multi && majors >= 1 && rows.length >= 4
              ? '统治期'
              : '争冠期';
        if (rows.length < 2 || (!majors && rows.length < 3)) continue;
        const candidate: DynastyView = {
          orgId,
          name: rows[0]!.name,
          start,
          end,
          majors,
          eliteTitles,
          label,
          core: names.slice(0, 5),
        };
        const value = (d: DynastyView) =>
          (d.label === '王朝' ? 200 : d.label === '统治期' ? 100 : 0) + d.majors * 4 + d.eliteTitles;
        if (!best || value(candidate) > value(best)) best = candidate;
      }
    if (best) dynasties.push(best);
  }
  return {
    dynasties: dynasties.sort(
      (a, b) =>
        Number(b.label === '王朝') - Number(a.label === '王朝') ||
        b.majors - a.majors ||
        b.eliteTitles - a.eliteTitles,
    ),
    legends: [...legends.values()].sort((a, b) => b.score - a.score || b.majorMvps - a.majorMvps).slice(0, 50),
  };
}

// A projection for the existing event/AI contexts. No generated opponent is
// attached to a new player and nothing is copied across unrelated clubs.
export function rivalsFor(pool: WorldClubPool | undefined, p: Player): Player['rivals'] {
  if (!pool?.chronicle) return [];
  const home = p.team && identity(pool, p.team.clubId);
  const candidates = new Map<string, number>();
  for (const link of pool.chronicle.rivalries) {
    if (link.kind === 'duel') continue;
    const n = heat(link, pool.season);
    if (n < 16) continue;
    const target =
      link.leftId === 'player'
        ? link.rightId
        : link.kind === 'club' && home
          ? link.leftId === home.id
            ? link.rightId
            : link.rightId === home.id
              ? link.leftId
              : undefined
          : undefined;
    if (!target || target === home?.id) continue;
    candidates.set(target, Math.max(n, candidates.get(target) ?? 0));
  }
  const result: Player['rivals'] = [];
  for (const [id] of [...candidates].sort((a, b) => b[1] - a[1])) {
    const club = Object.values(pool.runtimeByClubId).find((c) => (c.business?.orgId ?? c.clubId) === id);
    const base = getClub(club?.clubId ?? id);
    if (!base || base.isRival || (!club && pool.runtimeByClubId[id]?.business?.orgId)) continue;
    result.push({
      clubId: base.id,
      name: club?.displayName ?? base.name,
      region: club?.displayRegion ?? base.region,
      tag: club?.displayTag ?? base.tag,
    });
    if (result.length >= 4) break;
  }
  return result;
}
