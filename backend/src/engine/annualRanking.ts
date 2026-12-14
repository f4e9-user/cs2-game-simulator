import {
  ANNUAL_JUDGES,
  ANNUAL_MINIMUM,
  type AnnualEntry,
  type AnnualRanking,
  type AnnualRankingState,
  type AnnualRecord,
} from '../../../shared/annualRanking.js';
import type { ReportLine } from '../../../shared/tournamentReport.js';
import { getClub } from '../data/clubs.js';
import { countsAsTitle, type Tournament } from '../data/tournaments.js';
import type {
  Player,
  TournamentInstance,
  TournamentInstanceMatch,
  TournamentPlayerPerformance,
  WorldClubPool,
} from '../types.js';
import { rosterSkills } from './npcDevelopment.js';
import { registeredTeammatesFor } from './tournamentInstance.js';
import { hashString } from './utils.js';

const weightByTier = { major: 1.4, 's-class': 1, 's-closed': 0.6, 's-open': 0.4, a: 0.55, b: 0.2, c: 0.1 };
const round2 = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

// The team snapshot may include a bench and the starter displaced by the human.
// Transfers and promotion at the end of the year must not alter old appearances.
export function entrants(draw: TournamentInstance, clubId: string, player: Player) {
  const home = draw.playerTeamClubId === clubId;
  const registered = home ? registeredTeammatesFor(draw) : undefined;
  const starters = (draw.teamRosters?.[clubId] ?? [])
    .filter(
      (p) => p.clubId === clubId && (registered ? registered.some((r) => r.id === p.id) : p.status === 'starter'),
    )
    .map((p) => {
      const { agility, intelligence, experience, mentality } = rosterSkills(p);
      const skill = (agility + intelligence + experience + mentality) / 4 + clamp(p.form / 10, -1.5, 1.5);
      return { id: p.id, name: p.name, skill };
    });
  const strength = starters.length ? starters.reduce((total, p) => total + p.skill, 0) / starters.length : 10;
  const members = new Map(starters.map((p) => [p.id, p]));
  // Some old teammate registrations have no WorldPlayer. Their participation
  // is known, but missing player stats must not be taken from a later lineup.
  for (const p of registered ?? []) {
    if (!members.has(p.id)) members.set(p.id, { ...p, skill: strength });
  }
  if (home) members.set('player', { id: 'player', name: player.name, skill: strength });
  return { strength, members: [...members.values()] };
}

function newRecord(id: string, name: string): AnnualRecord {
  return {
    id,
    name,
    clubs: [],
    estimated: false,
    events: 0,
    matches: 0,
    strongMatches: 0,
    eliteMatches: 0,
    highlights: 0,
    mvps: 0,
    eliteMvps: 0,
    titles: 0,
    eliteTitles: 0,
    majorTitles: 0,
    ratingSum: 0,
    weight: 0,
    weightedPerformance: 0,
    strongPerformance: 0,
  };
}

type Appearance = { match: TournamentInstanceMatch; opposition: number; playoff: boolean; margin: number };

type SeriesRating = Pick<Appearance, 'opposition' | 'playoff'> & {
  matchId: string;
  rating: number;
  stats?: TournamentPlayerPerformance;
  focus: boolean;
};

// Share the registration, match filtering, measurements and estimate between
// the live event page and the year-end ballot. A match can be present both
// in the current bracket and in a legacy stage's prior attempts.
function* scoredPlayers(draw: TournamentInstance, player: Player) {
  const squads = new Map(draw.teams.map((t) => [t.clubId, entrants(draw, t.clubId, player)]));
  const appearances = new Map<string, Appearance[]>();
  const seen = new Set<string>();
  for (const stage of draw.stages) {
    const playoff = stage.type === 'semifinal' || stage.type === 'final';
    for (const match of [...(stage.priorPlayerMatches ?? []), ...stage.matches]) {
      const a = match.teamAClubId,
        b = match.teamBClubId;
      if (
        !match.completed ||
        match.score === '退赛' ||
        a === b ||
        seen.has(match.id) ||
        (match.winnerClubId !== a && match.winnerClubId !== b) ||
        !squads.has(a) ||
        !squads.has(b)
      )
        continue;
      seen.add(match.id);
      // A close 2–0 is different from two blowouts. Use round share, so
      // overtime and longer series cannot inflate the size of a victory.
      let roundsA = 0,
        roundsB = 0;
      for (const map of match.maps ?? []) {
        roundsA += map.scoreA;
        roundsB += map.scoreB;
      }
      const margin = (roundsA - roundsB) / Math.max(1, roundsA + roundsB);
      for (const id of [a, b]) {
        const list = appearances.get(id) ?? [];
        list.push({
          match,
          opposition: squads.get(id === a ? b : a)!.strength,
          playoff,
          margin: id === a ? margin : -margin,
        });
        appearances.set(id, list);
      }
    }
  }
  const awards = draw.awards ? [draw.awards.winnerMvp, draw.awards.loserMvp] : [];
  for (const [clubId, matches] of appearances) {
    const club = getClub(clubId);
    if (club?.isRival) continue;
    const { members, strength } = squads.get(clubId)!;
    for (const { id, name, skill } of members) {
      const measured =
        draw.performances?.filter(
          (p) =>
            p.tournamentInstanceId === draw.id &&
            p.playerId === id &&
            p.clubId === clubId &&
            Number.isFinite(p.rating) &&
            p.rating > 0,
        ) ?? [];
      const award = awards.find((a) => a?.playerId === id && a.clubId === clubId);
      const series: SeriesRating[] = [];
      for (const { match, opposition, playoff, margin } of matches) {
        // A club can progress in the background after its human starter sits
        // out. A human performance must be measured, never estimated.
        const stats = measured[series.length];
        if (id === 'player' && (!match.playerMatch || !stats)) continue;
        const focus = !!match.standoutPlayerIds?.includes(id);
        let rating = stats?.rating;
        if (rating === undefined) {
          // A player's series-to-series variation is reproducible. More maps
          // mean less noise around the player's normal level.
          const roll = hashString(`${draw.drawSeed ?? draw.id}:${match.id}:${id}:series-form`) / 0x100000000;
          const variation = ((roll - 0.5) * 0.2) / Math.sqrt(match.maps?.length || 1);
          const estimate =
            1 +
            0.036 * clamp(skill - strength, -3.2, 3.2) +
            0.009 * clamp(skill - opposition, -6, 6) +
            (match.winnerClubId === clubId ? 0.022 : -0.053) +
            clamp(margin * 0.24, -0.12, 0.12) +
            variation +
            (focus ? 0.18 : 0);
          rating = clamp(estimate, 0.5, 1.8);
        }
        series.push({ matchId: match.id, rating, stats, focus, opposition, playoff });
      }
      if (award && Number.isFinite(award.rating) && award.rating > 0) {
        // An MVP's award is an event average, not a repeated match score.
        // Preserve the annual total without adjusting any real scoreboard.
        const estimated = series.filter((line) => !line.stats);
        if (estimated.length) {
          const mean = estimated.reduce((sum, line) => sum + line.rating, 0) / estimated.length;
          for (const line of estimated) line.rating *= award.rating / mean;
        }
      }
      if (series.length) yield { clubId, club, id, name, series };
    }
  }
}

/** Completed series only, including live and lower-tier events. A rating
 * estimate has no measured scoreboard and must not be displayed as zero KDA. */
export function tournamentLines(draw: TournamentInstance, player: Player): ReportLine[] {
  const lines: ReportLine[] = [];
  for (const { clubId, id, name, series } of scoredPlayers(draw, player)) {
    for (const { matchId, rating, stats } of series) {
      lines.push({
        matchId,
        playerId: id,
        name,
        clubId,
        rating,
        ...(stats ? { kills: stats.kills, deaths: stats.deaths, assists: stats.assists } : {}),
      });
    }
  }
  return lines;
}

/** Called once on completion from both the player and the background brackets. */
export function recordRankedTournament(
  pool: WorldClubPool,
  draw: TournamentInstance,
  event: Tournament,
  player: Player,
): AnnualRankingState | undefined {
  const last = pool.annualRanking;
  if (
    draw.status !== 'completed' ||
    !draw.awards ||
    draw.tournamentId !== event.id ||
    last?.played.includes(event.id) ||
    (last && last.season > pool.season)
  )
    return last;
  const records = last?.season === pool.season ? { ...last.records } : {};
  const trophy = countsAsTitle(event);
  const major = trophy && event.tier === 'major',
    elite = major || (trophy && event.tier === 's-class');
  const { winnerMvp, championClubId } = draw.awards;
  let recorded = false;
  for (const { clubId, club, id, name, series } of scoredPlayers(draw, player)) {
    recorded = true;
    const clubName = pool.runtimeByClubId[clubId]?.displayName ?? club?.name ??
      draw.teams.find(team => team.clubId === clubId)?.displayName ?? '业余队';
    const row = records[id] ? { ...records[id] } : newRecord(id, name);
    for (const { rating, stats, focus, opposition, playoff } of series) {
      if (!stats) row.estimated = true;
      row.matches++;
      row.ratingSum += rating;
      row.eliteMatches += Number(elite);
      row.highlights += Number(focus);
      const weight = weightByTier[event.tier] * (playoff ? 1.2 : 1);
      row.weight += weight;
      row.weightedPerformance += weight * (rating - 1);
      if (opposition >= 12) {
        row.strongMatches++;
        row.strongPerformance += rating - 1;
      }
    }
    row.events++;
    if (!row.clubs.includes(clubName)) row.clubs = [...row.clubs, clubName];
    if (clubId === championClubId) {
      row.titles += Number(trophy);
      row.eliteTitles += Number(elite);
      row.majorTitles += Number(major);
      if (winnerMvp?.playerId === id) {
        row.mvps++;
        row.eliteMvps += Number(elite);
      }
    }
    records[id] = row;
  }
  if (!recorded) return last;
  return {
    season: pool.season,
    records,
    history: last?.history ?? [],
    played: [event.id, ...(last?.played ?? [])].slice(0, 96),
  };
}

function candidate(row: AnnualRecord, worldId: string, previousRank?: number) {
  const {
    id,
    name,
    clubs,
    estimated,
    events,
    matches,
    strongMatches,
    eliteMatches,
    titles,
    eliteTitles,
    majorTitles,
    mvps,
    highlights,
  } = row;
  // Shrink small samples toward 1.00. Neither a short cup nor many low-tier
  // wins carry the same weight as a sustained year against strong opposition.
  const form = row.weightedPerformance / (row.weight + 5);
  const versus = row.strongPerformance / (strongMatches + 5);
  const spotlight = highlights / (matches + 4);
  const trophies = Math.min(6, majorTitles * 1.1 + eliteTitles * 0.9 + row.eliteMvps * 1.2);
  const base =
    50 +
    form * 115 +
    versus * 25 +
    spotlight * 20 +
    trophies +
    Math.min(4, eliteMatches / 5) +
    Math.min(2, mvps * 0.7);
  // The same observer follows the same player after a transfer or reload.
  // A favourite gets a modest tilt only in the observer's own area of interest.
  const emphasis = [
    form * 5 + spotlight * 2,
    versus * 7 + strongMatches / 24,
    trophies / 2.2 + eliteMatches / 30,
  ].map((v) => clamp(v, 0, 1.5));
  const merit = base + 0.3 * emphasis.reduce((total, v) => total + v, 0);
  const boosts = ANNUAL_JUDGES.map(({ name }, index) => {
    const follows = hashString(`${worldId}:panel:${name}:${id}`) % 100 < 4;
    return follows ? emphasis[index]! * 1.25 : 0;
  });
  const score = merit + boosts.reduce((n, v) => n + v, 0);
  const entry: AnnualEntry = {
    id,
    name,
    clubs,
    estimated,
    events,
    matches,
    strongMatches,
    eliteMatches,
    titles,
    eliteTitles,
    majorTitles,
    mvps,
    highlights,
    rating: round2(row.ratingSum / matches),
    rank: 0,
    score: round2(score),
    previousRank,
  };
  return { entry, boosts, merit, score };
}

type Candidate = ReturnType<typeof candidate>;

function explanation(index: number, p: AnnualEntry, variant: number) {
  const rating = p.rating.toFixed(2);
  const name = p.name;
  if (index === 0) {
    if (variant === 0 || !p.highlights)
      return `给 ${name} 这一票，看的是个人发挥。${p.matches} 场打完，全年 Rating 还有 ${rating}。`;
    if (variant === 1)
      return `我更看重个人发挥。${name} 全年 Rating ${rating}，有 ${p.highlights} 场获评焦点，这就是我投票的理由。`;
    return `奖杯是全队一起举的。只谈个人表现，我会投 ${name}。这一年有 ${p.highlights} 场比赛的焦点都是 ${name}。`;
  }
  if (index === 1) {
    if (variant === 0) return `我给 ${name} 投了票。评选时，我重点看了其中对阵强队的 ${p.strongMatches} 场比赛。`;
    if (variant === 1)
      return `全年 Rating 讲不清对手是谁。我更在意 ${name} 在那 ${p.strongMatches} 场强强对话里的表现。`;
    return `${name} 一年打了 ${p.matches} 场，其中 ${p.strongMatches} 场要对上强队。这份赛程的难度，在我这里有加分。`;
  }
  if (variant === 0 && p.majorTitles)
    return `我投 ${name}。这一年 ${p.majorTitles} 座 Major 冠军，光看个人数据很容易忽略这一点。`;
  if (variant === 1 && p.eliteTitles)
    return `我投票时把大赛成绩放在前面。${name} 在 S 级正赛和 Major 一共拿了 ${p.eliteTitles} 冠。`;
  return `我把 S 级正赛和 Major 的赛果单独列了出来。看完 ${name} 的 ${p.eliteMatches} 场比赛，我知道这票该给谁了。`;
}

function objection(higher: AnnualEntry, lower: AnnualEntry, variant: number) {
  const name = lower.name;
  let evidence: string;
  if (lower.majorTitles > higher.majorTitles) evidence = `${name} 赢下 ${lower.majorTitles} 座 Major`;
  else if (lower.eliteTitles > higher.eliteTitles) evidence = `${name} 拿到 ${lower.eliteTitles} 座大赛冠军`;
  else if (lower.titles > higher.titles) evidence = `${name} 全年拿到 ${lower.titles} 座冠军`;
  else if (lower.rating > higher.rating) evidence = `${name} 全年 Rating 达到 ${lower.rating.toFixed(2)}`;
  else if (lower.mvps > higher.mvps) evidence = `${name} 拿了 ${lower.mvps} 次胜方 MVP`;
  else if (lower.highlights > higher.highlights) evidence = `${name} 有 ${lower.highlights} 场获评焦点`;
  else if (lower.eliteMatches > higher.eliteMatches) evidence = `${name} 出战了 ${lower.eliteMatches} 场大赛`;
  else return;
  if (lower.rank === 21) return `${evidence}，连榜单最后一个位置都拿不到？`;
  if (!higher.titles && lower.titles) return `${evidence}，为什么还排在全年无冠的 ${higher.name} 后面？`;
  if (variant === 0) return `我觉得这个顺序该换一换。${evidence}，这也只能排第 ${lower.rank}？`;
  if (variant === 1) return `${evidence}，为什么还排在 ${higher.name} 后面？`;
  return `大家都在聊 ${higher.name}，是不是忘了 ${evidence}？这票我会给 ${name}。`;
}

function discussion(field: Candidate[], variant: number): AnnualRanking['debate'] {
  // Only report a dispute if removing the judge's preference would actually
  // reverse the order. Passing two players on equal merit is not a scandal.
  for (const a of field.filter((p) => p.entry.rank <= 5 || p.entry.rank === 20)) {
    for (const b of field.slice(a.entry.rank, a.entry.rank === 20 ? 21 : 12)) {
      const higher = a.entry,
        lower = b.entry;
      if (a.merit >= b.merit || higher.score <= lower.score) continue;
      const index = a.boosts.findIndex((v, i) => round2(a.score - v) < round2(b.score - b.boosts[i]!));
      if (index < 0) continue;
      const judge = ANNUAL_JUDGES[index]!.name;
      const rebuttal = objection(higher, lower, variant);
      if (!rebuttal) continue;
      return { higher, lower, judge, reason: explanation(index, higher, variant), rebuttal };
    }
  }
}

/** Freeze the outgoing season before any relegations, transfers or roster resets. */
export function finalizeAnnualRanking(pool: WorldClubPool, worldId: string): AnnualRankingState | undefined {
  const state = pool.annualRanking;
  if (!state || state.season !== pool.season) return state;
  const history = [...state.history];
  const previous = history.find((y) => y.season === pool.season - 1)?.entries;
  const field = Object.values(state.records)
    .filter(
      (r) =>
        r.matches >= ANNUAL_MINIMUM.matches &&
        r.events >= ANNUAL_MINIMUM.events &&
        r.eliteMatches >= ANNUAL_MINIMUM.eliteMatches,
    )
    .map((r) => candidate(r, worldId, previous?.find((p) => p.id === r.id)?.rank))
    .sort((a, b) => b.entry.score - a.entry.score || b.merit - a.merit || a.entry.id.localeCompare(b.entry.id));
  if (field.length) {
    for (const [i, row] of field.entries()) row.entry.rank = i + 1;
    const entries = field.slice(0, 20).map(({ entry }) => entry);
    // Two disputed ballots may be seasons apart. Vary the comments from
    // the preceding debate even when the same pair appears again.
    const variant = (hashString(worldId + ':jury') + 1 + history.filter((y) => y.debate).length) % 3;
    history.unshift({
      season: pool.season,
      eligible: field.length,
      entries,
      debate: discussion(field, variant),
    });
  }
  return { season: pool.season + 1, played: state.played, records: {}, history: history.slice(0, 32) };
}
