import { calendarYear } from '../../../shared/calendar.js';
import { archiveReport } from './tournamentReport.js';
import type { AnnualRanking } from '../../../shared/annualRanking.js';
import type { MediaPost } from '../../../shared/leagueMedia.js';
import type { GameSession, Player, TournamentInstance, WorldClubPool } from '../types.js';
import type { Tournament } from '../data/tournaments.js';
import { recordCompetition, recordRankingDuel } from './chronicle.js';
import { appendMedia, recordMatchMedia } from './leagueMedia.js';
import { recordRankedTournament } from './annualRanking.js';
import { clampFame, clampStress, hashString, nowIso } from './utils.js';

// Both brackets go through the same sequence. Record real meetings before
// quoting them and keep a callback with the ballot after it leaves the feed.
export function coverTournament(pool: WorldClubPool, draw: TournamentInstance, event: Tournament, player: Player) {
  const chronicle = recordCompetition(pool, draw, event, player);
  let annualRanking = recordRankedTournament(pool, draw, event, player);
  const media = recordMatchMedia({ ...pool, chronicle }, draw, event, player);
  const latest = media.posts[0];
  if (annualRanking && latest?.rankingSeason && latest.tournamentId === event.id && media !== pool.media) {
    const history = annualRanking.history.map((y) =>
      y.season !== latest.rankingSeason ? y : { ...y, discussion: [...(y.discussion ?? []), latest] },
    );
    annualRanking = { ...annualRanking, history };
  }
  return { chronicle, annualRanking, media, reports: archiveReport(pool,draw,event,player) };
}

// The news and the award both belong to the publication week. The season on
// the ballot, by contrast, identifies the results that were judged.
export function publishAnnualRanking(s: GameSession, list: AnnualRanking): GameSession {
  const no1 = list.entries[0];
  const id = 'annual-top:' + list.season;
  if (!no1 || s.weeklyNews?.some((n) => n.eventId === id)) return s;
  const p = s.player;
  const me = list.entries.find((entry) => entry.id === 'player');
  const debate = list.debate;
  const controversy = debate
    ? `第 ${debate.higher.rank} 名 ${debate.higher.name} 排在 ${debate.lower.name} 前面，引发争议。`
    : '';
  const result =
    no1.titles === 0
      ? '全年无冠，仍凭个人表现登顶'
      : no1.majorTitles
        ? `拿下 ${no1.majorTitles} 座 Major`
        : `拿下 ${no1.titles} 座冠军`;
  const item = {
    id,
    eventId: id,
    type: 'broadcast' as const,
    createdAt: nowIso(),
    source: { kind: 'broadcast' as const, year: p.year, week: p.week, resultId: id },
    title: `${calendarYear(list.season)} 年度 Top 20 公布，${no1.name} 当选年度第一`,
    narrative: `${no1.name} 在 ${no1.matches} 场系列赛中取得 ${no1.rating.toFixed(2)} Rating，${result}。${me ? '你位列第 ' + me.rank + ' 名。' : ''}${controversy}`,
  };
  const next = { ...s, weeklyNews: [...(s.weeklyNews ?? []), item] };
  const questioned = debate && (debate.higher.id === 'player' || debate.lower.id === 'player');
  if (!me && !questioned) return next;
  const life = { ...(p.life ?? { memories: [], legacy: [] }) };
  const line = me ? `年度 Top 20 第 ${me.rank} 名` : '与年度 Top 20 擦肩而过';
  life.memories = [`${calendarYear(list.season)} 年 · ${line}。`, ...life.memories].slice(0, 20);
  if (me?.rank === 1 && !life.legacy.includes('年度第一选手')) life.legacy = [...life.legacy, '年度第一选手'];
  if (questioned && (!life.spotlight || life.spotlight.until <= p.round)) {
    life.spotlight = {
      kind: 'ranking',
      title: '年度排名引发争议',
      story: `${controversy}${debate.rebuttal}记者邀请你回应这次评选。`,
      until: p.round + 4,
    };
    life.lastPress = p.round;
  }
  const gain = me ? (me.rank === 1 ? 8 : me.rank <= 5 ? 5 : 3) : 0;
  next.player = {
    ...p,
    life,
    fame: clampFame(p.fame + gain),
    stress: clampStress(p.stress + (questioned ? 3 : 0)),
  };
  return next;
}

// Only released remarks enter the saved thread. No upcoming response is sent
// to clients. Anonymous supporters are stable within the same discussion.
export function tickRankingDiscussion(s: GameSession): GameSession {
  const pool = s.worldClubs;
  const state = pool?.annualRanking;
  const list = state?.history[0];
  const best = list?.entries[0];
  const { year, week } = s.player;
  if (!pool || !state || !list || !best || list.season + 1 !== year || week > 3) return s;
  const prior = list.discussion ?? [];
  if (
    prior.some((post) => !post.tournamentId && post.week === week) ||
    (week > 1 && (!prior.length || !list.debate))
  )
    return s;
  const added: MediaPost[] = [];
  const key = 'ballot:' + list.season + ':';
  const index = hashString(s.id + key) >>> 0;
  const pick = (xs: string[]) => xs[index % xs.length]!;
  function say(
    id: string,
    author: string,
    role: MediaPost['role'],
    text: string,
    reply?: string,
    playerId?: string,
  ) {
    added.push({
      id: key + id,
      kind: 'ranking',
      author,
      role,
      text,
      week,
      season: year,
      replyTo: reply && key + reply,
      playerId,
    });
  }
  let world: WorldClubPool = pool;
  if (week === 1) {
    const headline =
      best.previousRank === 1
        ? '蝉联第一'
        : best.previousRank
          ? `从去年的第 ${best.previousRank} 名升至第一`
          : '摘得第一';
    say(
      'lead',
      '赛场周刊',
      '媒体',
      `${calendarYear(list.season)} 年度 Top 20，${best.name} ${headline}。前 ${Math.min(3, list.entries.length)} 名依次是 ${list.entries
        .slice(0, 3)
        .map((e) => e.name)
        .join('、')}。`,
    );
    const newcomer = list.entries.find((e) => list.season > 1 && !e.previousRank && e.id !== best.id);
    if (!list.debate) {
      const focus = newcomer ?? best;
      const praise = newcomer
        ? `翻出去年的榜单，连 ${focus.name} 的名字都找不到。今年第 ${focus.rank}，谁能想到？`
        : `又想去翻 ${focus.name} 的赛季集锦了。谁有完整版？`;
      say('fan', pick(['回放收藏家', '看台第六人', '熬夜看决赛']), '粉丝', praise, 'lead');
    }
  }
  const d = list.debate;
  if (d) {
    const { higher: a, lower: b } = d;
    if (week === 1) {
      const question =
        b.rank === 21
          ? '就差这一位，全年集锦的片头都没了。凭什么？'
          : !a.titles && b.titles
            ? '全年没举过一次奖杯，真能排这么高？'
            : pick([
                '我和开黑群里那几个人全猜反了，有评委出来解释一下吗？',
                '今年的投票能公开吗？想知道这两个人的票到底差多少。',
                `我自己排会把 ${b.name} 放前面。评委到底看重哪一项？`,
              ]);
      say(
        'question',
        pick(['白银也看比赛', '单排到天亮', '周末五排']),
        '普通玩家',
        `${a.name} 第 ${a.rank}，${b.name} 第 ${b.rank}？${question}`,
        'lead',
      );
      say('stand', pick(['二楼观众席', '整场看完再说', '大屏幕下面']), '观众', d.rebuttal, 'question');
    }
    if (week === 2) {
      say('jury', d.judge, '评委', d.reason, 'question');
      const pro = list.entries.find(
        (e) =>
          e.id !== 'player' &&
          e.id !== a.id &&
          e.id !== b.id &&
          Object.values(pool.runtimeByClubId).some((c) => c.fullRoster.some((p) => p.id === e.id)),
      );
      if (pro) {
        const comment = pick([
          `投 ${a.name} 我能理解。可要是明天打决赛，我赛前肯定会先研究 ${b.name}。`,
          `我会把票给 ${b.name}。回去看看他那些给队友补位的回合，数据表上找不到。`,
          `${a.name} 这个名次有道理。只是换我选队友，我先找 ${b.name}。`,
        ]);
        say('peer', pro.name, '职业选手', comment, 'jury', pro.id);
      }
    }
    if (week === 3) {
      // Never make a public statement in the human player's name, and
      // don't arrange a grudge if the two now share a dressing room.
      const speaker = b.id === 'player' ? a : b;
      const other = speaker === b ? a : b;
      const team = (id: string) =>
        id === 'player'
          ? s.player.team?.clubId
          : Object.values(pool.runtimeByClubId).find((c) => c.fullRoster.some((p) => p.id === id))?.clubId;
      const first = team(speaker.id),
        second = team(other.id);
      const challenge = first && second && first !== second && (a.rank <= 5 || index % 3 !== 0);
      if (challenge) {
        const text =
          speaker === b
            ? `我记住这个第 ${b.rank} 了。下次碰上 ${a.name}，希望评委也在看。`
            : `票是评委投的。下次碰到 ${b.name}，我会让你们记住比分。`;
        say('callout', speaker.name, '职业选手', text, 'jury', speaker.id);
        world = recordRankingDuel(
          pool,
          list.season,
          a,
          b,
          `${calendarYear(list.season)} 年度榜，${a.name} 第 ${a.rank}，${b.name} 第 ${b.rank}。${speaker.name} 公开约战 ${other.name}。`,
        );
      } else {
        say(
          'fans',
          pick(['北看台', '回放收藏家', '场边的橘子']),
          '粉丝',
          `一张榜单吵了三周。我还是把 ${a.name} 和 ${b.name} 的精彩回合放进了同一个合集。`,
          'jury',
        );
      }
    }
  }
  if (!added.length) return s;
  const history = [{ ...list, discussion: [...prior, ...added] }, ...state.history.slice(1)];
  return {
    ...s,
    worldClubs: { ...world, annualRanking: { ...state, history }, media: appendMedia(world.media, added) },
  };
}

// An explicit press choice is the only way to publish something on behalf
// of the player. The match response itself uses the existing press system.
export function respondToRanking(s: GameSession, choice: string) {
  const pool = s.worldClubs;
  const state = pool?.annualRanking;
  const list = state?.history[0];
  if (!pool || !state || !list?.debate || !['prove', 'speak'].includes(choice)) return;
  if (![list.debate.higher.id, list.debate.lower.id].includes('player')) return;
  const key = 'ballot:' + list.season + ':';
  const post: MediaPost = {
    id: key + 'response',
    kind: 'ranking',
    season: s.player.year,
    week: s.player.week,
    role: '媒体',
    author: '赛场周刊',
    playerId: 'player',
    replyTo: key + 'question',
    text:
      choice === 'prove'
        ? `谈到这份年度榜单，${s.player.name} 表示想用接下来的比赛回应质疑。`
        : `${s.player.name} 接受了采访，回应了围绕年度排名的讨论。`,
  };
  if (list.discussion?.some((p) => p.id === post.id)) return;
  const history = [{ ...list, discussion: [...(list.discussion ?? []), post] }, ...state.history.slice(1)];
  s.worldClubs = { ...pool, annualRanking: { ...state, history }, media: appendMedia(pool.media, [post]) };
}
