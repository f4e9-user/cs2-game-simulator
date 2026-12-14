import { dateLabel, roundPoint } from '../../../shared/calendar.js';
import type { GameSession, RoundResult, WeeklyNewsItem, WeeklyNewsSource } from '../types.js';

function played(r: RoundResult) {
  return r.playedRound ?? r.round;
}

function official(r: RoundResult) {
  return r.eventType === 'match' && r.matchStats && r.choiceId !== 'forfeit-injury'
    && (!r.seriesStepKind || r.seriesStepKind === 'final');
}

// A series score takes precedence over the round score on the last map.
function score(r: RoundResult) {
  const a = r.seriesScore?.player ?? r.matchStats?.teamScore;
  const b = r.seriesScore?.opponent ?? r.matchStats?.enemyScore;
  return a != null && b != null && a !== b && (a > b) === r.success ? `${a} 比 ${b}` : '';
}

// Use actual snapshots and roster IDs only. A name in a random narrative is
// not evidence that the player met a particular club or teammate.
export function careerWorldNews(session: GameSession, close: RoundResult): WeeklyNewsItem[] {
  const p = session.player;
  const when = (round: number) => {
    const { year, week } = roundPoint(round, p);
    return dateLabel(year, week, 7);
  };
  const round = played(close);
  if (round < 1 || round !== p.round) return [];
  const recent = session.weeklyNews?.slice(-64) ?? [];
  if (recent.some(n => n.eventId.startsWith('career-world:') && n.eventId.endsWith(':' + round))) return [];
  const journal = session.history.slice(-128).reverse();
  // On weeks with several decisions the final click can be a post-match event.
  const result = journal.find(r => played(r) === round && official(r)) ?? close;
  const team = p.team;
  const opponent = result.opponentSnapshot;
  const match = official(result);
  const prior = journal.filter(r => played(r) < round && official(r));
  const stories: WeeklyNewsItem[] = [];
  const post = (topic: string, kind: WeeklyNewsSource['kind'], title: string, narrative: string, clubId?: string) => {
    const prefix = 'career-world:' + topic + ':';
    const id = prefix + round;
    if (stories.length >= 2 || recent.some(n =>
      n.eventId.startsWith(prefix) && Number(n.eventId.slice(prefix.length)) > round - 8)) return;
    stories.push({
      id, eventId: id, type: 'broadcast', title, narrative, createdAt: close.createdAt,
      source: { kind, ...(result.playedDate ?? roundPoint(round, p)), clubId, resultId: id },
    });
  };

  if (match && opponent?.name && opponent.clubId && opponent.clubId !== result.teamSnapshot?.clubId) {
    const id = opponent.clubId;
    const former = prior.find(r => r.teamSnapshot?.clubId === id);
    const meetings = prior.filter(r => r.opponentSnapshot?.clubId === id).slice(0, 3);
    const last = meetings[0];
    const club = session.worldClubs?.runtimeByClubId[id];
    const moved = session.transferHistory?.slice(0, 32).find(r =>
      r.toClubId === id && r.id.endsWith('-from-player-team') && r.fromClubId === result.teamSnapshot?.clubId);
    const teammate = moved && club?.fullRoster.find(m =>
      m.id === moved.playerId && m.clubId === id && m.joinedRound < round - 1);
    const champ = session.worldClubs?.tournamentSnapshots?.slice(0, 24).find(t =>
      t.championClubId === id && t.round < round && round - t.round <= 12 && ['major', 's-class'].includes(t.tier));
    const subject = result.teamSnapshot ? `${p.name} 代表${result.teamSnapshot.name}` : `${p.name} 所在的一方`;
    const scoreline = score(result);
    const line = `${subject}${scoreline ? '以' + scoreline : ''}${result.success ? '战胜' : '负于'}${opponent.name}。`;
    if (former) {
      post('reunion-' + id, 'world-tournament', `${p.name} 迎战老东家${opponent.name}`,
        `${when(played(former))}，${p.name} 还在为${former.teamSnapshot!.name}出场。本周换到另一边，${line}`, id);
    } else if (teammate) {
      post('teammate-' + teammate.id, 'world-transfer', `${p.name} 与旧队友分列两队`,
        `从${result.teamSnapshot!.name}转出的 ${teammate.name} 如今在${opponent.name}的名单里。本周两队碰面，${line}`, id);
    } else if (last) {
      const wins = Number(result.success) + meetings.filter(m => m.success).length;
      const total = 1 + meetings.length;
      const headline = !last.success && result.success ? `${p.name} 扳回一城`
        : last.success && !result.success ? `${opponent.name} 赢下再战` : `${p.name} 再遇${opponent.name}`;
      post('rematch-' + id, 'world-tournament', headline,
        `上次交手在${when(played(last))}，${p.name} ${last.success ? '赢下比赛' : '落败'}。这一次，${line}近 ${total} 次对阵，${p.name} 取得 ${wins} 胜 ${total - wins} 负。`, id);
    } else if (champ && result.success) {
      post('champ-' + id, 'world-tournament', `${p.name} 击败新科冠军`,
        `${opponent.name}在${when(champ.round)}捧起了 ${champ.tournamentName} 的奖杯。本周，${line}`, id);
    }
  }

  if (team && result.teamSnapshot?.clubId === team.clubId) {
    const tenure = round - team.joinedRound;
    const starting = team.teamStatus === 'starter' && close.passiveEffects.includes('队伍定位更新：你已进入首发名单');
    const rotation = (team.tier === 'pro' || team.tier === 'top') && team.teamStatus === 'rotation' && tenure === 4;
    if (starting || rotation) {
      const appearances = journal.filter(r => r.teamSnapshot?.clubId === team.clubId && official(r)
        && played(r) > Math.max(team.joinedRound, round - 12) && played(r) <= round);
      const recentForm = appearances.length
        ? `最近 ${Math.min(12, tenure)} 周里，${p.name} 为球队出场 ${appearances.length} 次，拿下 ${appearances.filter(r => r.success).length} 胜。`
        : '这段时间还没有正式比赛的出场记录。';
      post((starting ? 'starter-' : 'rotation-') + team.clubId, 'world-club-season', starting ? `${p.name} 进入首发名单` : `${p.name} 在${team.name}的第一个月`,
        (starting ? `${team.name}确认了 ${p.name} 的首发位置。` : `${p.name} 目前仍在轮换名单中。`) + recentForm, team.clubId);
    } else if (match && !stories.length) {
      const rookie = session.worldClubs?.runtimeByClubId[team.clubId]?.fullRoster.find(m =>
        m.traits.includes('prospect') && m.status === 'starter' && m.joinedRound > 0 &&
        m.joinedRound < round && round - m.joinedRound <= 8 && p.roster?.some(tm => tm.id === m.id));
      if (rookie && !prior.some(r => r.teamSnapshot?.clubId === team.clubId && played(r) > rookie.joinedRound)) {
        post('youth-' + rookie.id, 'world-club-season', `${team.name}的年轻面孔`,
          `${rookie.age} 岁的青训选手 ${rookie.name} 已进入一队首发名单。本周 ${p.name} 代表${team.name}出场，${result.success ? '拿下胜利' : '未能取胜'}。`, team.clubId);
      }
    }
  }

  const e = p.economy;
  if (!stories.length && e?.lastBusiness === round - 1) {
    const count = e.commercialCount + e.broadcasts;
    if (count === 1 || count === 5 || (count > 0 && count % 10 === 0)) {
      const recentMatch = match ? result : prior[0];
      const tie = recentMatch?.opponentSnapshot && round - played(recentMatch) <= 4
        ? `${when(played(recentMatch))}，${p.name} 刚刚${recentMatch.success ? '击败' : '负于'}${recentMatch.opponentSnapshot.name}。` : '';
      const activities = [e.broadcasts && `${e.broadcasts} 次直播复盘`, e.commercialCount && `${e.commercialCount} 次品牌活动`]
        .filter(Boolean).join('、');
      post('media', 'broadcast', `${p.name} 的场外日程`, `${tie}截至本周，${p.name} 已完成 ${activities}。`, team?.clubId);
    }
  }
  return stories;
}
