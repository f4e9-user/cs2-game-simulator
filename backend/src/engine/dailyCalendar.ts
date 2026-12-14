import { addPlans, dateLabel, planDays, type ScheduleChange } from '../../../shared/calendar.js';
import type { MediaPost } from '../../../shared/leagueMedia.js';
import { buildYearTournaments, getTournament } from '../data/tournaments.js';
import type { GameSession, Player, WeeklyNewsItem } from '../types.js';
import { settlePendingPlayoffs } from './eventResults.js';
import { appendMedia, tickLeagueMedia } from './leagueMedia.js';
import { releaseUnplayedBooking } from './qualification.js';
import { refundAmateurEntry } from './amateur.js';
import { finishDeferredDeparture } from './amateurRoster.js';
import { buildLeaderboard } from '../data/leaderboard.js';
import { hashString, nowIso } from './utils.js';
import { applyWorldTournamentTick } from './worldClubs.js';
import { buildWorldTournamentNews } from './worldNews.js';
import { firstMatchFitsCareer } from './tournamentEligibility.js';

// The draw is deterministic for a given save. Only published changes are
// stored on the player, so inspecting an earlier calendar cannot spoil it.
export function organiserPlans(id: string, year: number): ScheduleChange[] {
  const plans: ScheduleChange[] = [];
  for (const half of [0, 1]) {
    const key = id + ':organiser:' + year + ':' + half;
    if (hashString(key + ':active') % 100 >= 55) continue;
    // Protect Majors and their qualification chains. A generic B seed
    // works at multiple independent cups and can safely be refunded.
    const candidates = buildYearTournaments(year).filter(t =>
      !t.qualificationTargets?.some(slot => slot !== 'b-seed') && !t.entryType.endsWith('qualifier') && t.tier !== 'major' &&
      t.signupWeeks !== 'always' && t.signupWeeks[0]! >= 5 + half * 21 && t.signupWeeks[0]! <= 24 + half * 21);
    if (!candidates.length) continue;
    const event = candidates[hashString(key + ':event') % candidates.length]!;
    const originalWeek = event.signupWeeks[0] as number;
    const cancelled = hashString(key + ':cancel') % 100 < 35;
    plans.push({
      id: event.id, year, week: originalWeek - 2, day: 4, originalWeek,
      reason: cancelled ? '主赞助商退出，主办方未能补齐赛事预算' :
        event.city ? '场馆档期冲突，主办方重新协调了比赛场地' : '赛事平台需要紧急维护，主办方调整了比赛档期',
      kind: cancelled ? 'cancelled' : 'postponed',
      newWeek: cancelled ? undefined : originalWeek + 1 + hashString(key + ':delay') % 2,
    });
  }
  return plans;
}

function bulletin(session: GameSession, change: ScheduleChange, day: number): GameSession {
  const { year, week, id, originalWeek, newWeek, reason } = change;
  const event = getTournament(id)!;
  const title = event.displayName;
  const oldDate = dateLabel(year, originalWeek, event.signupDay);
  const delayed = newWeek !== undefined;
  const newsId = 'calendar:' + id;
  const existing = session.player.scheduleChanges?.some(c => c.id === id);
  const postId = newsId + ':' + day;
  if (day < 5 ? existing : !existing) return session;
  if (session.weeklyNews?.some(n => n.eventId === postId)) return session;
  const player = { ...session.player };
  let draw = session.activeTournamentInstance;
  let heading: string;
  let body: string;
  let post: Pick<MediaPost, 'author' | 'role' | 'kind' | 'replyTo'>;
  let note = '';
  if (day === 2) {
    heading = title + ' 的赛期可能有变';
    body = `「${title}」原定于 ${oldDate} 开放报名。两支队伍告诉记者，主办方让他们暂缓确认参赛名单，具体原因还没公布。`;
    post = { author: '赛场快讯', role: '媒体', kind: 'rumour' };
  } else if (day === 4) {
    player.scheduleChanges = [...(player.scheduleChanges ?? []), change];
    heading = title + (delayed ? ' 宣布延期' : ' 取消本届比赛');
    body = reason + '。' + (delayed
      ? `报名从 ${oldDate} 改至 ${dateLabel(year, newWeek, event.signupDay)}，首战改至 ${dateLabel(year, newWeek + 2, event.firstDay)}。原有报名保留。`
      : `原定 ${oldDate} 开放报名的比赛停办，本届不颁发奖金和积分。`);
    post = { author: event.brand + ' 赛事组', role: '媒体', kind: 'calendar', replyTo: newsId + ':2' };
    const pending = player.pendingMatch;
    if (pending?.tournamentId === id && !pending.participationRecorded) {
      if (delayed && firstMatchFitsCareer(year, newWeek, player)) {
        const starts = addPlans(year, newWeek, 2);
        const dates = { resolveYear: starts.year, resolveWeek: starts.week };
        player.pendingMatch = { ...pending, ...dates, currentDay: 1 };
        if (player.tournamentContext) player.tournamentContext = { ...player.tournamentContext, ...dates };
        if (draw) draw = { ...draw, starts };
        note = '你的备赛计划和首战日期已同步调整。';
      } else {
        const refund = refundAmateurEntry(player);
        releaseUnplayedBooking(player);
        draw = null;
        note = (delayed ? '新赛期超出生涯期限，' : '') + '你的赛程已释放，未扣除退赛费用。' +
          (pending.qualificationSlotUsed ? '资格票已退回。' : '') + refund;
      }
    }
  } else {
    heading = title + ' 赛程调整后续';
    body = delayed ? `受 ${title} 延期影响，多支队伍已经重新约了训练赛。原定 ${oldDate} 报名的队伍需要核对新赛程。`
      : `${title} 停办后，几支队伍开始寻找同期的公开赛。社区里已有选手在征集队伍，想用空出来的档期办一场邀请赛。`;
    post = { author: '赛场观察', role: '媒体', kind: 'calendar', replyTo: newsId + ':4' };
  }
  const news: WeeklyNewsItem = { id: postId, eventId: postId, title: heading, narrative: body + note,
    type: 'broadcast', source: { kind: 'broadcast', tournamentId: id, year, week, day }, createdAt: nowIso() };
  const pool = session.worldClubs;
  const posts: MediaPost[] = [{ ...post, id: postId, season: year, week, day, tournamentId: id, text: heading + '。' + body }];
  if (day === 5) posts.push({ id: postId + ':fan', season: year, week, day, tournamentId: id, replyTo: newsId + ':4',
    author: '看台第六人', role: '观众', kind: 'calendar', text: delayed ? '刚调好班，又得重新找同事换了。' : '每年都看这站。今年停了，明年还办吗？' });
  const next: GameSession = { ...session, player, activeTournamentInstance: draw, weeklyNews: [...(session.weeklyNews ?? []), news],
    worldClubs: pool && { ...pool, media: appendMedia(pool.media, posts) } };
  if (session.player.pendingMatch && !player.pendingMatch) {
    const departure = finishDeferredDeparture(next);
    if (departure) {
      news.narrative += departure;
      next.leaderboard = buildLeaderboard(next, session.leaderboard);
    }
  }
  return next;
}

/** All paths (single step, fast forward, result settlement and match travel)
 * traverse the same dates. Never grant a fresh weekly budget mid-plan. */
export function advanceWithinPlan(session: GameSession, through: number): GameSession {
  const { year, week, day = 1 } = session.player;
  if (!Number.isInteger(through) || through < day || through > planDays(year, week)) throw new Error('日历已变化，请刷新后重试');
  if (day === through) return session;
  const change = organiserPlans(session.id, year).find(c => c.week === week);
  let next = session;
  for (let d = day + 1; d <= through; d++) {
    next = { ...next, player: { ...next.player, day: d } };
    if (d <= 6) next = tickLeagueMedia(next);
    if (change && (d === 2 || d === 4 || d === 5)) next = bulletin(next, change, d);
    // Background draws also finish on the last fixture day, never at signup.
    if (d === 7) {
      next = settlePendingPlayoffs(next, next.player.round + 1);
      next = applyWorldTournamentTick(next, next.player.round, 'round');
    }
    if (d <= 4 || d === 7) {
      const items = buildWorldTournamentNews(next);
      if (items.length) next = { ...next, weeklyNews: [...(next.weeklyNews ?? []), ...items] };
    }
  }
  return { ...next, updatedAt: nowIso() };
}
