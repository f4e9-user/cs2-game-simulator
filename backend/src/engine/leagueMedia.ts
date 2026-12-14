import { calendarYear, dateLabel } from '../../../shared/calendar.js';
import type { LeagueMedia, MediaPost } from '../../../shared/leagueMedia.js';
import type {
  GameSession,
  Player,
  TournamentInstance,
  TournamentInstanceMatch,
  TournamentPlayerAward,
  WorldClubPool,
  WorldPlayer,
} from '../types.js';
import { getClub } from '../data/clubs.js';
import { buildYearTournaments, countsAsTitle, type Tournament } from '../data/tournaments.js';
import { WEEKS_PER_YEAR } from './constants.js';
import { hashString } from './utils.js';
import { majorMilestone } from './leagueHistory.js';

const LIMIT = 96;
const pick = <T>(key: string, options: readonly T[]) => options[hashString(key) % options.length]!;
const stamp = (p: Player) => ({ season: p.year, week: p.week, day: p.day });
const isNpc = (id: string) => !!id && id !== 'player' && !id.startsWith('player-entry:');

/** Append in publication order. The next view puts replies before their parent.
 * A repeated choice or opening the same week again cannot publish a second copy. */
export function appendMedia(media: LeagueMedia | undefined, posts: MediaPost[]): LeagueMedia {
  const old = media ?? { posts: [] };
  if (!posts.length) return old;
  const known = new Set(old.posts.map((p) => p.id));
  const fresh = posts.filter((p) => {
    if (known.has(p.id)) return false;
    known.add(p.id);
    return true;
  });
  return fresh.length ? { ...old, posts: [...fresh.reverse(), ...old.posts].slice(0, LIMIT) } : old;
}

function nameOf(pool: WorldClubPool, clubId: string) {
  return pool.runtimeByClubId[clubId]?.displayName ?? getClub(clubId)?.name;
}

// The award must belong to someone who played, not the incumbent whose
// starting spot the user occupied. A player's own words are never invented.
function speaker(draw: TournamentInstance, award: TournamentPlayerAward | undefined, clubId: string) {
  if (!award || award.clubId !== clubId || !isNpc(award.playerId)) return;
  const starters = draw.teamRosters?.[clubId]?.filter((p) => p.status === 'starter' && p.clubId === clubId);
  if (
    clubId === draw.playerTeamClubId &&
    !(draw.registeredTeammates ?? starters?.slice(0, 4))?.some((p) => p.id === award.playerId)
  )
    return;
  return starters?.find((p) => p.id === award.playerId);
}

function quote(
  guest: WorldPlayer,
  won: boolean,
  opponent: string,
  score: string,
  draw: TournamentInstance,
  recent: MediaPost[],
) {
  const { id, role, age, personality, market } = guest;
  const last = recent.find((p) => p.kind === 'result' && p.playerId === id);
  const busy = recent.filter((p) => p.kind === 'interview').slice(0, 15);
  const key = draw.id + ':' + id;
  const line = (options: string[]) => {
    const fresh = options.filter((x) => !busy.some((p) => p.text.includes(x)));
    return pick(key, fresh.length ? fresh : options);
  };
  if (guest.clubId.startsWith('player-entry:')) {
    return won ? line([
      '我们五个好不容易才凑齐时间训练，今天总算没白练。',
      '平常下了班、放了学才有空打，今晚群里肯定热闹了。',
    ]) : line([
      '我们先回去把录像看完，看看下一场怎么多拿几分。',
      '大家凑到一起打比赛不容易，输掉决赛确实有点不甘心。',
    ]);
  }
  if (!won) {
    return line([
      ...(personality === 'star' || personality === 'drama'
        ? [
            `赛后让我选一段精彩回放？等下次赢了 ${opponent} 再来问我。`,
            '能不能别再问我个人数据了？赢比赛的人在那边。',
          ]
        : []),
      `记分牌上是 ${score}。还挺想听听 ${opponent} 那边的语音，可惜人家肯定不给。`,
      '大家现在都不想说话。明天我先开复盘，把自己犯的错放给他们看。',
      '耳机摘下来以后，第一件事是看旁边队友的脸。我们都觉得还能再打一张。',
      `我今晚会把决赛再看一遍，特别是 ${opponent} 是怎么跟上我们变速的。`,
      `记住这个 ${score} 就够了，采访里说什么都没用。下一站再来。`,
      `这回 ${opponent} 给我们出了道好题。回去接着解，最好再碰一次。`,
    ]);
  }

  if (market?.priorClubName && market.joinedSeason === draw.season && !last) {
    return `刚从${market.priorClubName}过来的时候，连报点都得换一套说法。今天终于能跟他们一起站在这里了。`;
  }
  const specific = {
    drama: [
      `我跟官博说了，赢了 ${opponent} 就把草稿箱里那条发出来。现在轮到他紧张了。`,
      '教练说赢了随便吃。镜头在录吧？麻烦把这句剪进去。',
    ],
    strict: [
      '庆祝完就开复盘。我记了几个回合，赢下来也得看。',
      `跟 ${opponent} 打，最难的是五个人同时做决定。慢半秒都来不及。`,
    ],
    star: ['赛前就想过采访该说什么。现在只想问，摄影师拍到我了吗？', `下次再碰 ${opponent}，还请把麦克风留给我。`],
    grinder: [
      '最开心的是训练室那块白板终于可以擦了。这次我们把最后一个目标勾上了。',
      '摘下耳机的时候手还在抖。训练时反复练过的东西，总算在决赛里做出来了。',
    ],
    supportive: [
      '我拿着话筒，他们四个在旁边笑。明天得把他们一个个拉过来采访。',
      '也请给陪练一个镜头。我们练到多晚，他们就陪到多晚。',
    ],
  };
  const roleLine = {
    IGL: `跟 ${opponent} 对上，做指挥最怕自己先急了。队友提醒得很及时。`,
    Entry: `第一个进去经常什么都看不清。对上 ${opponent}，身后得有个敢跟你的搭档。`,
    Lurker: `每次研究 ${opponent} 的录像，都想看看他们什么时候回头。今天运气好。`,
    AWPer: `平常训练能不能打中，我自己心里有数。今天面对 ${opponent}，得猜他们会不会故意等我先急。`,
    Support: `打 ${opponent} 之前，队友让我把想法都说出来。打辅助也得有人听你的，这点最舒服。`,
  };
  return line([
    ...(age <= 19 && !last
      ? [
          `我才 ${age} 岁。刚刚队友还在给我比手势，提醒我看镜头。`,
          '爸妈发了好几条语音，最后一条只有欢呼声。我想把那条存下来。',
        ]
      : []),
    ...(last
      ? [`${dateLabel(last.season, last.week, last.day)}那次 MVP 我还记得。这次对 ${opponent}，感觉完全不同。`]
      : []),
    ...(specific[personality] ?? []),
    roleLine[role] ?? `今天这场打完，才知道 ${opponent} 有多难缠。`,
    `光看 ${score}，可能感觉不到我们中间有多紧张。`,
    `这回赢了 ${opponent}，教练终于能睡个好觉了。`,
  ]);
}

function banter(key: string, loser: string, score: string, recent: MediaPost[]) {
  const lines = [
    [`@${loser} 今天晚饭谁请？先报个数，${score}。`, '可以。账单和下一场训练赛邀请一起发，别装作没看见。'],
    [
      `@${loser} 你们官博还好吗？我们这里有一张 ${score} 的赛果图，借你们用？`,
      '谢谢，已经收藏。下次把两边队标换一下就能用。',
    ],
    [`@${loser} 今天的赛后采访我们先去啦。`, '慢点走，替我们跟主持人约好下次。'],
    [`刚刚把 ${score} 设成了手机壁纸。@${loser} 需要原图吗？`, '高清的发一张。挂在训练室，谁想早退先看一眼。'],
    [`@${loser} 要不要合拍一期《决赛到底怎么打》？`, '行。你们负责讲，我们负责找出破绽。'],
    [`@${loser} 找摄影师合影吗？记分牌还没关。`, '你们先拍。下次记得带一块更大的。'],
    [`想把本场回放设成自动播放。@${loser} 有意见吗？`, '有。麻烦把你们的队内语音也一起发出来。'],
    [`赛后投票，我们的最佳第六人是今天来加油的粉丝。@${loser} 你们选谁？`, '选自家小编。都这样了还在上班。'],
    [`@${loser} 谁会想到最难打的一场在赛后呢？你们小编该怎么写？`, '已经写完了，恭喜。还有一句，来日方长。'],
    [`@${loser} 分数发出来了，${score}。群里怎么突然没人说话了？`, '刚才忙着截屏。下回见面，拿这条给队员们看。'],
    [`@${loser} 要不要一起开直播聊这场？我们带回放。`, '你们来我们训练室播，看谁笑到最后。'],
    [`@${loser} 下次赛前海报给我们留个主角的位置？`, '好啊。一般最后一集才打得过的那种主角吗？'],
  ] as const;
  const replies = recent.filter((p) => p.id.endsWith(':reply') && p.kind === 'official').slice(0, 10);
  const fresh = lines.filter(([, reply]) => !replies.some((p) => p.text.endsWith(reply)));
  return pick(key, fresh.length ? fresh : lines);
}

// Only answer a pre-match taunt if the two teams were paired and actually
// played. A registration-week challenge alone cannot create a match.
function retort(
  draw: TournamentInstance,
  player: Player,
  media: LeagueMedia,
  team: (id: string) => string | undefined,
): MediaPost | undefined {
  const call = media.posts.find(
    (p) => p.tournamentId === draw.tournamentId && p.id.startsWith('callout:') && !p.replyTo,
  );
  if (!call?.clubId || team(call.clubId) !== call.author) return;
  const response = media.posts.find((p) => p.replyTo === call.id);
  const other = response?.clubId ?? draw.playerTeamClubId;
  if (!other || (response && team(other) !== response.author)) return;
  for (const [i, stage] of draw.stages.entries()) {
    if (!response && call.id !== `callout:${draw.tournamentId}:${i}:${call.clubId}`) continue;
    const match: TournamentInstanceMatch | undefined = stage.matches.find(
      (m) =>
        m.completed &&
        m.score &&
        m.score !== '退赛' &&
        ((m.teamAClubId === call.clubId && m.teamBClubId === other) ||
          (m.teamBClubId === call.clubId && m.teamAClubId === other)),
    );
    const winner: string | undefined = match?.winnerClubId;
    if (!winner || (winner !== call.clubId && winner !== other)) continue;
    const author = team(winner);
    const loser = team(winner === call.clubId ? other : call.clubId);
    if (!author || !loser) continue;
    return {
      ...stamp(player),
      id: call.id + ':after',
      kind: 'official',
      role: '俱乐部',
      author,
      clubId: winner,
      tournamentId: draw.tournamentId,
      replyTo: response?.id ?? call.id,
      text:
        winner === call.clubId
          ? `@${loser} 赛前的动态我们替你翻出来了。${stage.name}赢了，今晚可以放心看评论了。`
          : `@${loser} 这条我们从赛前就收藏了。现在${stage.name}打完了，再看一遍，还是想笑。`,
    };
  }
}

// Competition processing runs before the next transfers or promotions. All
// names are snapped here, so a new occupant of a league slot cannot inherit a post.
export function recordMatchMedia(
  pool: WorldClubPool,
  draw: TournamentInstance,
  event: Tournament,
  player: Player,
): LeagueMedia {
  const media = pool.media ?? { posts: [] };
  const awards = draw.awards;
  const final = draw.stages.at(-1)?.matches[0];
  if (
    !awards ||
    draw.status !== 'completed' ||
    draw.tournamentId !== event.id ||
    !final?.completed ||
    !final.score
  )
    return media;
  const { championClubId: win, runnerUpClubId: loss } = awards;
  if (
    !win ||
    !loss ||
    win === loss ||
    final.winnerClubId !== win ||
    ![final.teamAClubId, final.teamBClubId].includes(loss) ||
    ![final.teamAClubId, final.teamBClubId].includes(win)
  )
    return media;
  const raw = /^(\d+)[-:](\d+)$/.exec(final.score);
  if (!raw || Number(raw[1]) === Number(raw[2])) return media; // An unplayed final can be a forfeit.
  const hi = Math.max(Number(raw[1]), Number(raw[2])),
    lo = Math.min(Number(raw[1]), Number(raw[2]));
  const score = `${hi}-${lo}`;
  const team = (id: string) => draw.teams.find((t) => t.clubId === id)?.displayName ?? nameOf(pool, id);
  const winner = team(win),
    loser = team(loss);
  const base = 'press:' + event.id;
  if (!winner || !loser || media.posts.some((p) => p.id === base)) return media;
  const when = { ...stamp(player), tournamentId: event.id };
  const seed = `${player.year}/${draw.drawSeed ?? draw.id}/${event.id}`;
  const title = countsAsTitle(event);
  const major = event.tier === 'major';
  const elite = major || event.tier === 's-class';
  const milestone = major ? majorMilestone(pool, event.id) : '';
  const mvp = speaker(draw, awards.winnerMvp, win);
  const rival = speaker(draw, awards.loserMvp, loss);
  const focus =
    mvp?.name ??
    (awards.winnerMvp?.playerId === 'player' && win === draw.playerTeamClubId ? player.name : undefined);
  const posts: MediaPost[] = [
    {
      ...when,
      id: base,
      kind: 'result',
      role: '媒体',
      author: '终场快讯',
      clubId: win,
      playerId: focus ? awards.winnerMvp.playerId : undefined,
      text: `${event.displayName} 落幕，${winner} 以 ${score} 战胜 ${loser}${title ? '，捧起冠军奖杯' : '，赢下预选赛决赛'}。${focus ? `胜方 MVP 是 ${focus}。` : ''}${milestone}`,
    },
  ];

  const links = pool.chronicle?.rivalries ?? [];
  const rivalry = links.find((l) => l.kind === 'club' && l.lastEvent === event.id + '/' + final.id);
  const rematch = rivalry && rivalry.leftWins + rivalry.rightWins > 1;
  if (elite || draw.playerTeamClubId || rematch || hashString(seed + ':interview') % 3 === 0) {
    const askLoser = !mvp || (!!rival && hashString(seed + ':speaker') % 4 === 0);
    const guest = askLoser ? rival : mvp;
    if (guest) {
      const line = quote(
        guest,
        !askLoser,
        askLoser ? winner : loser,
        askLoser ? `${lo}-${hi}` : score,
        draw,
        media.posts,
      );
      posts.push({
        ...when,
        id: base + ':mic',
        replyTo: base,
        kind: 'interview',
        role: guest.clubId.startsWith('player-entry:') ? '业余选手' : '职业选手',
        author: `${guest.name} · ${askLoser ? loser : winner}`,
        playerId: guest.id,
        clubId: guest.clubId,
        text: `${event.displayName} 赛后，${askLoser ? '谈到失利' : '谈到决赛'}：“${line}”`,
      });
    }
  }
  const after = retort(draw, player, media, team);
  if (after) posts.push(after);
  if (
    !(after && (after.clubId === win || after.clubId === loss)) &&
    getClub(win) &&
    getClub(loss) &&
    (major || rematch || hashString(seed + ':banter') % (elite ? 2 : 9) === 0)
  ) {
    const [joke, response] = banter(seed, loser, score, media.posts);
    const count = rematch
      ? `这下，${rivalry.leftName} 对 ${rivalry.rightName} ${rivalry.leftWins} 胜 ${rivalry.rightWins} 负。`
      : '';
    posts.push(
      {
        ...when,
        id: base + ':joke',
        replyTo: base,
        kind: 'official',
        author: winner,
        role: '俱乐部',
        clubId: win,
        text: `${event.displayName} · ${count}${joke}`,
      },
      {
        ...when,
        id: base + ':reply',
        replyTo: base + ':joke',
        kind: 'official',
        author: loser,
        role: '俱乐部',
        clubId: loss,
        text: `回复 @${winner}　${response}`,
      },
    );
  }
  // Top 20 arguments can outlive the awards ceremony. Only an observed
  // head-to-head result can reopen the argument, even if either person moved.
  const duel = links.find(
    (l) => l.kind === 'duel' && l.lastRankingSeason && l.lastEvent.startsWith(event.id + '/'),
  );
  if (duel && duel.lastRankingSeason && duel.lastRankingSeason >= player.year - 2) {
    const ballot = pool.annualRanking?.history.find(y => y.season === duel.lastRankingSeason);
    const callbacks = ballot?.discussion?.filter(p => p.tournamentId) ?? [];
    // Keep the first meeting, then revisit it only on a bigger stage.
    if (callbacks.length && (!major || callbacks.length >= 2)) return appendMedia(media, posts);
    const reaction = callbacks.length
      ? '那次争论又回来了。这次两人在 Major 碰面，你站哪边？'
      : pick(seed + ':crowd', ['争得那么凶，今天这场看完，你还坚持当初的顺位吗？',
        '那期的评论区又热闹起来了。', '公布那天说要等这场的人，可以回来交作业了。']);
    posts.push({
      ...when,
      id: base + ':debate',
      kind: 'ranking',
      rankingSeason: duel.lastRankingSeason,
      role: '观众',
      author: '决胜图见',
      text: `${duel.latest}${calendarYear(duel.lastRankingSeason)} 年 Top 20 ${reaction}`,
    });
  }
  return appendMedia(media, posts);
}

export function tickLeagueMedia(session: GameSession): GameSession {
  const pool = session.worldClubs;
  if (!pool) return session;
  const media = appendMedia(pool.media, weeklyPosts(session, pool));
  return media === pool.media || !media.posts.length ? session : { ...session, worldClubs: { ...pool, media } };
}

// NPC fixtures are drawn at settlement. During Major registration only a
// challenge is public, never a prediction of the draw or an assumed invite.
function challenge(pool: WorldClubPool, player: Player, seed: string): MediaPost[] {
  const { year, week, pendingMatch: pending } = player;
  const own = player.team;
  if (
    pending?.opponent &&
    own &&
    own.clubId !== pending.opponent.clubId &&
    (pending.resolveYear > year || (pending.resolveYear === year && pending.resolveWeek >= week)) &&
    (pending.rivalry || pending.tier === 'major' || hashString(seed + pending.tournamentId) % 6 === 0)
  ) {
    return [
      {
        ...stamp(player),
        id: `callout:${pending.tournamentId}:${pending.stageIndex}:${pending.opponent.clubId}`,
        kind: 'official',
        author: pending.opponent.name,
        role: '俱乐部',
        clubId: pending.opponent.clubId,
        tournamentId: pending.tournamentId,
        text: `${pending.displayName ?? pending.name} 即将碰面。@${own.name} 今天赛前海报我们做，赛后道歉图你们自己准备？`,
      },
    ];
  }
  const major = buildYearTournaments(year, player).find(
    (e) => e.tier === 'major' && e.signupWeeks !== 'always' && e.signupWeeks.includes(week) && (player.day ?? 1) >= (e.signupDay ?? 1),
  );
  if (!major) return [];
  const candidates = pool.chronicle?.rivalries.filter(
    (l) => l.kind === 'club' && l.lastSeason >= year - 1 && l.heat >= 40,
  );
  if (!candidates?.length) return [];
  const active = new Map(
    Object.values(pool.runtimeByClubId).map((c) => [c.business?.orgId ?? c.clubId, c.clubId]),
  );
  const live = candidates.filter((l) => active.has(l.leftId) && active.has(l.rightId));
  if (!live.length) return [];
  const link = pick(seed, live);
  const id = 'callout:' + major.id;
  const [text, reply] = pick(seed + ':preview', [
    [`@${link.rightName} 这次想跟我们分到一边，还是想多打两轮？`, '都行。要不先约场训练赛，看看谁先找借口？'],
    [
      `@${link.rightName} 要不要提前准备新版赛前海报？上次那张我们看腻了。`,
      '设计师说可以。你们这次记得把队标发高清的。',
    ],
    [
      `@${link.rightName} 导播问，要是抽到你们会是什么心情。我们已经在笑了。`,
      '有机会就来碰一碰。记得把这条留到赛后。',
    ],
  ]);
  return [
    {
      ...stamp(player),
      id,
      kind: 'official',
      author: link.leftName,
      role: '俱乐部',
      clubId: active.get(link.leftId),
      tournamentId: major.id,
      text: `${major.displayName} 开放报名。${text}`,
    },
    {
      ...stamp(player),
      id: id + ':reply',
      replyTo: id,
      kind: 'official',
      author: link.rightName,
      role: '俱乐部',
      clubId: active.get(link.rightId),
      tournamentId: major.id,
      text: `回复 @${link.leftName}　${reply}`,
    },
  ];
}

function marketPost(pool: WorldClubPool, player: Player, seed: string): MediaPost | undefined {
  const kind =
    player.week === 2
      ? 'signing'
      : player.week === 4
        ? 'breakthrough'
        : player.week === 6
          ? 'injury-retirement'
          : undefined;
  if (!kind || !pool.market?.stories.length) return;
  const choices = pool.market.stories.filter(
    (s) => s.kind === kind && s.season === player.year && isNpc(s.playerId),
  );
  if (!choices.length) return;
  const story = pick(seed, choices);
  const text =
    kind === 'signing'
      ? pick(seed + ':move', [
          `第一天到${story.clubName}报到，队友把我的 ID 贴在座位上了。昨天还在等电话，今天又是首发。`,
          `官宣终于发了！这段时间试训碰到的朋友都替我保密，辛苦了。新赛季，${story.clubName}见。`,
        ])
      : kind === 'breakthrough'
        ? `刚转到${story.clubName}的时候，只想着把首发坐稳。现在手机里还存着上赛季拿 MVP 那天的合照。`
        : `伤病让我提前从${story.clubName}退役。今天收拾东西，发现抽屉里还有第一次参加线下赛的证件。谢谢大家陪我打到这里。`;
  return {
    ...stamp(player),
    id: 'post:' + story.id,
    kind: 'player',
    role: '职业选手',
    playerId: story.playerId,
    author: story.playerName,
    clubId: story.clubId,
    text,
  };
}

const offDay = [
  '把比赛用的队服寄回了家，今天收到我爸穿它去买菜的照片。',
  '打车的时候司机认出了队标。聊了一路，他支持的是我们的对手。',
  '今天让教练试了一下剪短视频，他只想知道能不能用这个给我们布置作业。',
  '粉丝把以前的青涩照片印在了应援牌上。队友问能不能也给他们一份。',
  '开了十分钟直播，弹幕一直在问我身后那盆绿植。好，明天让它播。',
  '本来打算休息日睡到中午，醒来发现全队都在线。你们管这叫放假？',
  '队友说新发型很好看，然后他转头去群里发了个投票。',
  '拍宣传片一条过。导演让我们假装在认真听教练讲话，这个熟。',
  '今天第一次自己给队服缝袖口。希望下次上镜的时候，导播别给特写。',
  '开箱收到了粉丝画的全队头像，我的那张已经换上了。',
  '刚把给家里人看的赛程翻译完，第一条回复是“那你什么时候回家吃饭？”',
  '队里办了个做饭比赛。现在我们在商量要不要把外卖也算一个参赛选手。',
];

function weeklyPosts(session: GameSession, pool: WorldClubPool): MediaPost[] {
  const { player } = session;
  const { year, week } = player;
  const seed = `${session.id}:social:${year}:${week}`;
  const posts = challenge(pool, player, seed);
  // Move off-day and market posts through the week. A save has one
  // publication day per batch, regardless of how the player got there.
  const publicationDay = 2 + hashString(seed + ':publication') % 5;
  if ((player.day ?? 1) < publicationDay) return posts;
  const transfer = marketPost(pool, player, seed);
  if (transfer) posts.push(transfer);
  const history = pool.media?.posts ?? [];
  if (
    history.some(
      (p) => p.kind === 'player' && p.replyTo?.startsWith('life:') && p.season === year && p.week === week,
    )
  )
    return posts;
  // No future reply or private relationship flag is stored in the save.
  // Use the original public post as the only source, even across a transfer.
  const gossip = history.find(
    (p) =>
      p.kind === 'rumour' &&
      p.playerId &&
      (year - p.season) * WEEKS_PER_YEAR + week - p.week >= 2 &&
      !history.some((q) => q.replyTo === p.id),
  );
  const active = () =>
    Object.values(pool.runtimeByClubId).flatMap((c) =>
      c.fullRoster.filter(
        (p) => p.status === 'starter' && p.clubId === c.clubId && isNpc(p.id) && !getClub(c.clubId)?.isRival,
      ),
    );
  if (gossip) {
    const person = active().find((p) => p.id === gossip.playerId && p.age >= 18);
    if (person) {
      posts.push({
        ...stamp(player),
        id: gossip.id + ':reply',
        replyTo: gossip.id,
        kind: 'player',
        role: '职业选手',
        author: person.name,
        playerId: person.id,
        clubId: person.clubId,
        text: pick(gossip.id, [
          '前几天的合照，同行的是老朋友，没有在交往。别再去打扰人家啦。',
          '看到大家在问恋情。是的，我们在一起了。她不做直播，也不想出镜，谢谢大家的祝福。',
          '最近好多人在问那张照片。感情的事想留给自己，采访还是多问问比赛吧。',
        ]),
      });
    }
  }

  // At most one unverified relationship report per season. Cover only adult
  // fictional starters. Never identify a companion or assign the user a partner.
  const slot = hashString(`${session.id}:gossip:${year}`) % 64;
  const rumour = slot < 30 && week === slot + 9;
  if (!rumour && (transfer || gossip || hashString(seed + ':rest') % 6 !== 0)) return posts;
  const candidates = active().filter((p) => !rumour || p.age >= 18);
  if (!candidates.length) return posts;
  const familiar = new Set(history.slice(0, 32).map((p) => p.playerId));
  const featured = candidates.filter((p) => familiar.has(p.id));
  const person = pick(seed, featured.length ? featured : candidates);
  const id = `life:${year}:${week}`;
  if (rumour) {
    posts.push({
      ...stamp(player),
      id,
      kind: 'rumour',
      author: '场边小报',
      role: '媒体',
      playerId: person.id,
      clubId: person.clubId,
      text: pick(seed + ':report', [
        `${nameOf(pool, person.clubId)} 的 ${person.name} 晒出休息日合照，有粉丝猜测同行的是他的女友。恋情消息尚未得到本人证实。`,
        `${person.name} 分享了看演唱会的合影。有观众留言询问身边的是不是女友，目前只有猜测，尚未得到证实。`,
        `训练之余，${person.name} 发了一张两人一起遛狗的照片。评论区都在猜恋情，选手本人还未回应。`,
        `${person.name} 更新了度假相册，其中一张双人合影引发恋爱传闻。双方均未公开确认关系。`,
      ]),
    });
  } else {
    const fresh = offDay.filter((text) => !history.some((p) => p.text === text));
    posts.push({
      ...stamp(player),
      id,
      kind: 'player',
      author: person.name,
      role: '职业选手',
      playerId: person.id,
      clubId: person.clubId,
      text: pick(seed + ':life', fresh.length ? fresh : offDay),
    });
  }
  return posts;
}

// Publish only decisions the user made. A series settlement has no new call.
export function reportRoundCall(before: GameSession, after: GameSession, result: import('../types.js').RoundResult) {
  const call = result.roundCall;
  const booking = before.player.pendingMatch;
  if (!after.worldClubs || !call?.manual || !booking || result.seriesStepKind === 'final') return;
  const key = [booking.tournamentInstanceId ?? booking.tournamentId, booking.stageIndex,
    booking.groupRound ?? booking.stageLosses ?? 0, result.seriesMapIndex ?? 1, call.mapName].join(':');
  const id = 'decision:' + key;
  const opponent = booking.opponent?.name ?? '对手';
  const squad = before.player.team ? undefined : before.player.amateur;
  const advisor = call.byTeammate || squad ? '队友' : '教练';
  const decision = call.followed ? `采纳了${advisor}的建议` : `没有采用${advisor}建议的「${call.recommendation}」`;
  const matchId = before.activeTournamentInstance?.stages[booking.stageIndex]?.matches.find(m=>m.playerMatch&&!m.completed)?.id;
  const when = result.playedDate;
  const published = when ? { season: when.year, week: when.week, day: when.day } : stamp(before.player);
  const common = { ...published, matchId, kind: 'decision' as const, tournamentId: booking.tournamentId,
    playerId:'player', clubId:before.player.team?.clubId ?? squad?.id };
  const post: MediaPost = { ...common, id, role:'媒体', author:'关键回合复盘',
    text: `${booking.displayName ?? booking.name} 对阵 ${opponent}，${call.mapName} 第 ${call.round} 回合（${call.teamScore}:${call.enemyScore}）。${squad ? squad.name + ' 的 ' : ''}${before.player.name} ${decision}，选择「${call.choice}」，${call.roundWon ? '拿下' : '丢掉'}这分。最终以 ${call.finalTeamScore}:${call.finalEnemyScore} ${call.mapWon ? '赢下' : '输掉'}这一图。` };
  const posts = [post];
  if (!call.followed || call.roundWon !== call.mapWon) {
    const text = call.roundWon
      ? call.mapWon ? `当时觉得应该听${advisor}的。看完这一分，我改主意了。` : '这一分打得漂亮，可惜没能把这张图拿下来。'
      : call.mapWon ? '丢了这分还能调整回来，这场看得我手心冒汗。' : `当时要是听${advisor}的，结局会不一样吗？`;
    posts.push({ ...common, id:id+':reply', replyTo:id, author:pick(key,['看台第六人','加时见','周末排位党']), role:'观众', text });
  }
  after.worldClubs = { ...after.worldClubs, media:appendMedia(after.worldClubs.media,posts) };
}
