import type { Club, GameSession, Player, WeeklyNewsItem, WorldClubPool } from '../types.js';
import type { PublicLeague } from '../../../shared/worldOverview.js';
import { guaranteedQuote, isProfessional } from '../../../shared/management.js';

// Both the static catalogue and the application endpoint use this projection.
// A successor can have a very different owner from the club that held the slot.
export function publicClub({ capital: _capital, ...listing }: Club) {
  return listing;
}

// Calculate a fresh forecast after the last action or match. The persisted
// pricing inputs and old offers' owner scores never travel with the player.
export function playerTerms(p: Player): Player {
  const offer = p.pendingOffer;
  const state = p.management;
  const budget = state?.budget;
  if (!budget && !(offer && 'capital' in offer)) return p;
  const next = { ...p };
  if (offer && 'capital' in offer) {
    const { capital: _capital, ...publicOffer } = offer;
    next.pendingOffer = publicOffer;
  }
  if (state && budget) {
    const { budget: _budget, ...management } = state;
    if (isProfessional(p) && Array.isArray(budget.range) && Number.isFinite(budget.capital)) {
      management.renewalEstimate = guaranteedQuote(p, budget.range, budget.capital);
    }
    next.management = management;
  }
  return next;
}

// Old 'business:' bulletins embedded the private account reason, including
// investment figures. Keep their position in the feed, never the raw copy.
export function publicNews(items: WeeklyNewsItem[]): WeeklyNewsItem[] {
  return items.map((item) => {
    if (!item.eventId?.startsWith('business:')) return item;
    const old = item.narrative;
    const name = old.split(/ 连续 \d+ 季| 公布新赛季预算| 出现资金缺口/)[0];
    const known = name && name !== old;
    const narrative = !known
      ? '本期联赛经营简报已归档。'
      : old.includes('宣布破产解散')
        ? name + ' 已宣布解散。'
        : old.includes('公布新赛季预算')
          ? name + ' 的出资方追加了投入。'
          : name + ' 正面临资金压力。';
    return { ...item, title: '联赛旧闻', narrative };
  });
}

export function publicLeague(session: GameSession): PublicLeague | undefined {
  const league = session.worldClubs?.league;
  // The existence of a pending private review is itself a spoiler.
  if (!league?.season && !session.weeklyNews?.some((item) => item.eventId?.startsWith('club-news:'))) return;
  const news: PublicLeague['news'] = [];
  const feed = session.weeklyNews ?? [];
  for (let i = feed.length - 1; i >= 0 && news.length < 48; i--) {
    const item = feed[i]!;
    if (!item.eventId?.startsWith('club-news:')) continue;
    news.push({
      id: item.eventId,
      season: item.source?.year ?? 1,
      week: item.source?.week ?? 1,
      title: item.title,
      text: item.narrative,
    });
  }
  return {
    season: league?.season ?? 0,
    regions: league?.regions ?? [],
    closures: (league?.closures ?? []).map(
      ({
        season,
        clubId,
        orgId,
        name,
        region,
        tier,
        successorId,
        successorName,
        successorRegion,
        successorTier,
      }) => ({
        season,
        clubId,
        orgId,
        name,
        region,
        tier,
        successorId,
        successorName,
        successorRegion,
        successorTier,
      }),
    ),
    news,
  };
}

// The legacy full-session response is also used when a career ends. The
// browser receives public league facts separately from the world endpoint.
export function playerWorld(pool: WorldClubPool): WorldClubPool {
  const { pendingPlayoffs: _pendingPlayoffs, reports: _reports, league: _league, media: _media, annualRanking: _ranking, runtimeByClubId, ...world } = pool;
  return {
    ...world,
    runtimeByClubId: Object.fromEntries(
      Object.entries(runtimeByClubId).map(([id, runtime]) => {
        const { business: _business, ...visible } = runtime;
        return [id, visible];
      }),
    ),
  };
}

// A season change may also deliver transfer reports, tournament updates and a
// scouting report. Keep this week's public statements visible in a short feed.
export function weeklyHeadlines(session: GameSession): WeeklyNewsItem[] {
  const feed = session.weeklyNews ?? [];
  const latest = feed.slice(-8);
  const current = feed
    .slice(-64)
    .filter(
      (item) =>
        (item.eventId?.startsWith('club-news:') || item.eventId?.startsWith('annual-top:') || item.eventId?.startsWith('calendar:')) &&
        item.source?.year === session.player.year &&
        item.source.week === session.player.week,
    );
  if (!current.length) return publicNews(latest);
  return publicNews([...latest.filter((item) => !current.includes(item)), ...current].slice(-8));
}
