import { calendarYear, PLANS_PER_YEAR } from '../../../shared/calendar.js';
import { weeklyMatch } from './weeklyMatch.js';
import type { LifeStory } from '../../../shared/lifeStory.js';
import {
  PLANS, SPECIALTIES, STAFF, hasStaff, type Development, type DevelopmentCommand,
  type DevelopmentReview, type Specialty, type TrainingSkill,
} from '../../../shared/development.js';
import type { GameSession, Player, RoundResult } from '../types.js';
import { checkEnding } from './ending.js';
import { applyInjuryRiskTick } from './action.js';
import { applyMoneyDeltaToStats } from './money.js';
import { SKILLS, type Talent } from './talent.js';

const clamp = (n: number) => Math.max(0, Math.min(100, n));
const round = (n: number) => Math.round(n * 1000) / 1000;
const names: Record<TrainingSkill, string> = {
  agility: '个人对抗', intelligence: '比赛阅读', constitution: '体能分配', mentality: '应对压力',
};

export function startDevelopment(player: Player, story: LifeStory, talent: Talent): Player {
  const stats = applyMoneyDeltaToStats(player.stats, story.startMoneyDelta);
  for (const key of [...SKILLS, 'experience'] as const) {
    stats[key] = Math.min(20, round(stats[key] + (story.statBonus[key] ?? 0)));
    // Respect the player's opening allocation, even on an unusual roll.
    if (key !== 'experience') talent.ceilings[key] = Math.max(stats[key], talent.ceilings[key]);
  }
  return {
    ...player, age: 16, originRegion: story.originRegion, lifeStory: story, stats,
    development: {
      passion: story.passion, english: story.english, reviews: [], memories: [],
      practice: { agility: 0, intelligence: 0, mentality: 0, constitution: 0 },
      progress: { agility: 0, intelligence: 0, mentality: 0, constitution: 0 },
      form: { duel: 0, calling: 0, composure: 0, synergy: Math.round(story.teamwork / 5) },
      seasonMatches: 0, seasonWins: 0, seasonRating: 0, careerMatches: 0, majorMatches: 0, hardMatches: 0,
      careerStart: 16, lastSeason: 16,
    },
  };
}

function review(player: Player, talent: Talent, season: number, week: number, kind: DevelopmentReview['kind']): DevelopmentReview {
  const d = player.development!;
  const trained = SKILLS.reduce((sum, key) => sum + d.practice[key], 0);
  const proven = SKILLS.filter(k => d.practice[k] >= 2).sort((a, b) =>
    d.progress[b] / d.practice[b] - d.progress[a] / d.practice[a]);
  const strength = proven.find(k => d.progress[k] > 0);
  const plateau = proven.find(k => d.practice[k] >= 5 && d.progress[k] / d.practice[k] < 0.01);
  const evidence = plateau
    ? `${names[plateau]}练了 ${d.practice[plateau]} 次，变化已经很小了。可以把时间分给其他项目。`
    : strength ? `${names[strength]}在 ${d.practice[strength]} 次练习中有进步。` : '';
  const focus = strength && strength !== plateau ? names[strength] : '团队配合';
  const playedPro = player.stage === 'pro' || player.stage === 'second';
  const limited = !playedPro && SKILLS.reduce((sum, key) => sum + talent.ceilings[key], 0) / SKILLS.length < 12.8;
  const excited = d.passion >= 65;
  const tired = d.passion < 40;
  const matches = d.seasonMatches;
  const rating = matches ? d.seasonRating / matches : 0;
  const record = { matches, wins: d.seasonWins, rating: round(rating) };
  const results = matches
    ? `本季出场 ${matches} 次，${d.seasonWins} 胜，平均 Rating ${rating.toFixed(2)}。`
    : '本季还没有正式对阵，训练表现只能作为初步参考。';
  const coach = player.team ? player.team.name + '教练' : '训练观察';
  const note = (title: string, observation: string, advice: string): DevelopmentReview => ({
    season, week, kind, title, passion: d.passion, record, observation: results + coach + '：' + observation, advice,
  });
  const noSample = !trained && !matches;
  if (kind === 'match') {
    const first = d.careerMatches === 1;
    const impression = first
      ? rating >= 1.05 ? '第一次出场就有亮眼表现，值得再试几次。' : '第一次上场难免紧张，一场比赛还看不出你能走多远。'
      : matches < 3 ? '这已经是你第 3 次出场了。挑两次在相同位置的表现比一比。'
      : rating >= 1.05 ? '连续几场的发挥都值得拿去试训。' : '先分清是自己发挥起伏，还是和队友的分工没谈好。';
    return note(first ? '第一次上场' : '打完前三场', impression,
      tired ? (first ? '比赛结束后，你更想再来一场，还是松了一口气？先休息一下再决定。' : '先别加赛。找个熟悉的队友聊聊，最近有没有享受比赛的时刻。')
      : first ? '把印象最深的一个回合记下来，下次遇到相同局面再回看。'
      : limited ? '先在当前级别争取稳定出场，留些时间给学业，别急着把所有精力都押在训练上。'
      : `约一场对练，看看${focus}能不能在更快的节奏里发挥出来。`);
  }
  if (kind === 'first') {
    const impression = noSample ? '先尝试两种基础练习，有了记录再判断。'
      : limited ? '眼下离稳定的职业首发还有距离。先保留读书或工作的选择，加量之前看看练习能不能转化为比赛表现。'
      : '可以再找一组水平相近的对手，看看练习成果是否稳定。';
    return note('第一个月，看看自己走得怎么样', `四周里完成了 ${trained} 次基础练习。` + evidence + impression,
      tired ? '最近很少盼着下一场？把训练缩到两天，给自己留一个空周末。'
      : excited ? `你还很想打。接下来四周集中练${focus}，每周留一天休息。` : '先定一个小目标，四周后再决定要不要增加训练。');
  }
  if (kind === 'check' && week === 12) {
    return note('三个月，找一个练习方向', evidence + (matches ? '把训练和正赛的录像放在一起，看看哪些习惯在紧张时消失了。' : '试试报名一次公开赛，看看练习效果。'),
      tired ? '把最消耗精力的一项训练先停一周，看看还想不想上场。'
      : limited ? '换一种分工试试，记录自己帮队友创造了几次机会。别让个人评分替你做决定。'
      : `下一场只盯一个目标，看看${focus}能不能帮到队友。`);
  }

  // Compare only recorded results. Do not treat a change of level as proof of lost ability.
  const annual = kind === 'annual';
  const previous = d.reviews.find(r => annual && season > 1
    ? r.kind === 'annual' && r.season === season - 1
    : r.kind === 'check' && r.season === season && r.week === (annual ? 24 : 12));
  let trend = '';
  if (previous?.record) {
    const last = previous.record;
    if (annual && season > 1) {
      if (matches >= 3 && last.matches >= 3) trend = `上季出场 ${last.matches} 次，平均 Rating ${last.rating.toFixed(2)}。`;
    } else if (matches > last.matches) {
      trend = `上次复盘后又打了 ${matches - last.matches} 场，赢了 ${d.seasonWins - last.wins} 场。`;
    }
    if (Math.abs(d.passion - previous.passion) >= 10) trend += d.passion < previous.passion
      ? '你对下一场的期待比上次少了。' : '最近，你又开始盼着比赛日了。';
  }
  if (!annual) {
    return note('半年了，场上感觉如何？', trend + evidence + (limited && !noSample
      ? '想走职业这条路，先看有没有稳定的上场机会，别急着放下学业。' : '回想这半年，哪种分工让你最自在？'),
      tired ? '和家人聊聊这半年的得失，先给学习和生活留够时间。'
      : matches < 3 ? '下半年争取参加几次地区赛，再判断自己适不适合长期参赛。'
      : rating < 0.92 ? '挑两场失利，和队友一起复盘。下一次试试辅助或指挥，让队友也能发挥长处。'
      : '带上这几场的记录，争取一次更高水平的试训。');
  }
  const impression = noSample ? '这一年还没有足够的训练或比赛记录来判断适合的位置。'
    : playedPro ? !matches ? '先确认轮换顺序，避免长期坐在替补席。'
      : rating >= 1.05 ? '你已经在这个级别站稳了，可以试着多承担关键回合。'
      : '和队友谈谈分工。辅助或指挥的贡献不能只看个人评分。'
    : limited ? matches >= 3 && rating >= 1.1
      ? '这一级别的表现值得肯定。先找更强的对手试训，再决定是否走全职。'
      : '目前离稳定的职业首发还有距离。单靠加练可能收效有限，建议保留读书或工作的选择。'
    : matches && rating < 0.92 ? '比赛里发挥还不稳定，下季可以试试新的分工。'
    : '下季可以去试训，看看面对更强的对手时还能不能发挥出来。';
  // A plan is always optional. Explain the recommendation using visible evidence.
  let advice: string;
  if (tired) {
    const pause = ['给自己留一个没有排位的周末，看看还会不会想念赛场。',
      '和熟悉的朋友聊聊现状。有些事可以等休息好了再决定。',
      '这一季辛苦了。没有成绩要求时，你还愿不愿意打开游戏？'][season % 3]!;
    advice = pause + '可以选「兼顾学业与生活」减轻压力，想停下来也可以。';
  } else if (player.stress >= 70 || player.restRounds > 0 || player.volatile.fatigue >= 80) {
    const strain = player.restRounds > 0 ? '伤还没养好' : player.stress >= 70 ? '压力还很大' : '疲劳还没缓过来';
    advice = (excited ? '你还想继续打，但' : '眼下') + strain + '。选「兼顾学业与生活」，先把休息时间留出来，再决定要不要加赛。';
  } else if (noSample) {
    advice = '可以暂时不选计划，先参加一次公开赛，看看自己是否喜欢比赛日的节奏。';
  } else if (player.age >= 29) {
    advice = d.plan === 'reinvent'
      ? '如果新分工更适合现在的身体状态，可以继续「尝试转型」，和教练商量轮换。'
      : '可以选「尝试转型」，把经验用在读局和沟通上，给恢复多留一点时间。';
  } else if (!excited) {
    advice = `选「兼顾学业与生活」，给${focus}定个四周的小目标，再看看自己是否期待下一场。`;
  } else if (limited && (matches < 3 || rating < 1.1)) {
    advice = `你还很想打。可以选「尝试转型」，在地区赛里练${focus}，看看换个分工能不能争取到固定位置。`;
  } else if (matches >= 3 && (rating < 0.92 || plateau === 'agility')) {
    advice = '可以选「尝试转型」，找队友商量一次分工调整。四周后，除了评分，也问问他们配合起来是否更顺手。';
  } else if (matches < 3) {
    advice = '上场机会还少。选「争取首发」前，先问清楚下季能打几场，别让自己一直等在替补席上。';
  } else {
    advice = d.plan === 'compete'
      ? `这季扛住了比赛压力。若继续「争取首发」，试着把${focus}带进更强的对局，每次赛后留出恢复时间。`
      : `你仍然期待上场。选「争取首发」能多积累比赛经验，记得给${focus}和休息都留些时间。`;
  }
  if (season + 1 === d.lastSeason) advice += ' 下一季是预计的最后一季。';
  return note(`${calendarYear(season)} 年 · 还想继续吗？`, trend + evidence + impression, advice);
}

function recordMatch(d: Development, before: Player, result: RoundResult, effects: string[], tier?: string) {
  const stats = result.matchStats!;
  d.seasonMatches++;
  d.careerMatches++;
  d.seasonWins += Number(result.success);
  d.seasonRating = round(d.seasonRating + stats.rating);
  if (tier === 'major') d.majorMatches++;
  if (tier === 'major' || tier === 's-main' || tier === 'a') d.hardMatches++;
  const earned: Specialty = before.activeRole === 'IGL' ? 'calling'
    : before.activeRole === 'Support' ? 'synergy' : 'duel';
  const extra = tier === 'major' || tier === 's-main' || Math.abs(stats.teamScore - stats.enemyScore) <= 2;
  const improve = (skill: Specialty, points: number) => {
    const was = d.form[skill];
    d.form[skill] = clamp(was + points);
    if (was < 60 && d.form[skill] >= 60) effects.push(`专项熟练 · ${SPECIALTIES[skill].name}`);
  };
  improve(earned, result.success || stats.rating >= 1 ? 3 : 1);
  if (extra) improve('composure', 3);
  if (before.team) improve('synergy', 1);
  d.passion = clamp(d.passion + (result.success ? 1 : -1) - (before.stress >= 75 ? 2 : 0));
}

function finishSeason(p: Player, d: Development, talent: Talent, year: number, effects: string[]): Talent {
  const peak = talent.peakAge;
  if (p.age > peak) {
    const ageFactor = Math.min(1, (p.age - peak) / 8);
    for (const key of ['agility', 'constitution'] as const) {
      const care = d.practice[key] >= 6 || hasStaff(d, 'recovery') ? 0.5 : 1;
      p.stats[key] = Math.max(0, round(p.stats[key] - ageFactor * care * (key === 'agility' ? 0.6 : 0.4)));
    }
    effects.push('赛季体测 · 爆发力与体能有所下滑，规律训练或康复支持可以减缓变化。');
  }
  // One small, earned breakthrough per career. Do not publish the change in ceiling.
  if (!talent.breakthrough && d.hardMatches >= 6 && d.seasonMatches >= 4 &&
      (hasStaff(d, 'coach') || d.plan === 'reinvent') && d.seasonRating >= d.seasonMatches) {
    const key = [...SKILLS].sort((a, b) => d.practice[b] - d.practice[a]).find(k => d.practice[k] >= 8 && talent.ceilings[k] < 20);
    if (key) {
      talent = { ...talent, breakthrough: key };
      effects.push(`复盘强敌时找到了新的练习方法，${names[key]}有了新的进展。`);
    }
  }
  const story = p.lifeStory!;
  const memory = year === 1
    ? story.support >= 60 ? '家里打来电话问训练近况，提醒你别把休息落下。' : `家人问起这一年的收获。你们约好，也给学业留些时间。`
    : year === 3 ? `${story.friend}发来一张旧合照，问起你们在${story.birthplace}一起玩游戏的日子。`
    : year === 6 ? `从${story.firstCsAge}岁第一次玩 CS 到今天，${story.friend}还记得你最初用的昵称。` : '';
  if (memory) {
    d.memories = [...d.memories, memory];
    effects.push(memory);
    d.passion = clamp(d.passion + (story.support >= 60 ? 4 : 1));
  }
  // Forced rotation counts as missed availability, never as an appearance.
  const rotationWeeks = d.rotationWeeks ?? 0;
  const matchesRequired = Math.max(1, 4 - Math.floor(rotationWeeks / 4));
  if (p.age >= 30 && year + 1 < d.lastSeason && ((!d.seasonMatches && !rotationWeeks) || d.passion < 25 || p.restRounds > 0)) {
    d.lastSeason = Math.max(year + 1, d.lastSeason - 1);
  }
  if (year + 1 === d.lastSeason && p.age >= 30 && p.age < 37 &&
      d.passion >= 50 && d.seasonMatches >= matchesRequired && p.restRounds === 0 && p.stats.constitution >= 4) {
    d.lastSeason++;
    effects.push('这季依然有上场机会，身体和热爱也撑得住。你决定把退役计划往后推一年。');
  }
  return talent;
}

// Settle once per played week, after the series decider (never per map/break).
export function settleDevelopment(session: GameSession, player: Player, result: RoundResult, endRun = false): { player: Player; talent?: Talent } {
  const { talent } = session;
  if (!talent || !player.development || !player.lifeStory || player.round <= session.player.round) return { player, talent };
  const d: Development = { ...player.development, form: { ...player.development.form } };
  const p = { ...player, development: d, stats: { ...player.stats }, volatile: { ...player.volatile } };
  const effects = result.passiveEffects;
  const { year, week } = session.player;
  const match = weeklyMatch(session, result);
  if (session.player.management?.rotation && !match) d.rotationWeeks = (d.rotationWeeks ?? 0) + 1;
  if (match) recordMatch(d, session.player, match.result, effects, match.tier);
  if ((p.economy?.campUntil ?? 0) >= player.round) {
    d.english = clamp(d.english + 1);
    if (p.economy?.campUntil === player.round) effects.push('跨赛区集训结束。');
  }
  if (hasStaff(d, 'language')) d.english = clamp(d.english + 2);
  if (week % 4 === 0) {
    const recovering = session.player.currentWeekRoutineActions?.some(id => id === 'action-vacation' || id === 'action-rest-day');
    const strain = p.stress >= 70 || p.restRounds > 0;
    const baseline = player.lifeStory.passion;
    const drift = Math.round((baseline - d.passion) / 14);
    d.passion = clamp(d.passion + drift + (strain ? -3 : recovering && d.passion < baseline ? 1 : 0));
    for (const key of Object.keys(d.form) as Specialty[]) d.form[key] = clamp(d.form[key] - 1);
  }
  let nextTalent = talent;
  if (week === PLANS_PER_YEAR) nextTalent = finishSeason(p, d, talent, year, effects);
  const kind = week === PLANS_PER_YEAR ? 'annual' : year === 1 && week === 4 ? 'first'
    : year === 1 && (week === 12 || week === 24) ? 'check'
    : match && (d.careerMatches === 1 || d.careerMatches === 3) ? 'match' : null;
  const ending = checkEnding(p, endRun);
  if (kind && (!ending || kind === 'annual')) {
    const note = review(p, nextTalent, year, week, kind);
    if (ending) {
      note.title = `${calendarYear(year)} 年 · 最后一份赛季记录`;
      note.observation = `本季出战 ${d.seasonMatches} 场，赢下 ${d.seasonWins} 场。`;
      note.advice = d.passion >= 65 ? '离开赛场这一天，你依然喜欢这款游戏。' : '这段路走到了终点，终于可以按自己的节奏生活了。';
    }
    d.reviews = [...d.reviews, note];
    effects.push(note.title + ' · ' + note.advice);
  }
  if (d.assistant && d.assistant.untilRound <= player.round) {
    effects.push(`${STAFF[d.assistant.role].name}服务到期，未自动扣款。`);
    d.assistant = undefined;
  }
  if (d.staff && d.staff.untilRound <= player.round) {
    effects.push(`${STAFF[d.staff.role].name}服务到期，未自动扣款。`);
    d.staff = d.assistant;
    d.assistant = undefined;
  }
  if (week === PLANS_PER_YEAR) {
    d.rotationWeeks = 0;
    d.seasonMatches = d.seasonWins = d.seasonRating = 0;
    d.practice = { agility: 0, intelligence: 0, mentality: 0, constitution: 0 };
    d.progress = { ...d.practice };
    d.plan = undefined;
  }
  result.stressChange += p.stress - player.stress;
  result.fatigueChange += p.volatile.fatigue - player.volatile.fatigue;
  for (const k of [...SKILLS, 'experience'] as const) {
    const diff = round(p.stats[k] - session.player.stats[k]);
    if (diff) result.statChanges[k] = diff;
    else delete result.statChanges[k];
  }
  result.newStats = p.stats;
  return { player: p, talent: nextTalent };
}

export function applyDevelopmentCommand(session: GameSession, command: DevelopmentCommand): Player {
  const p = session.player;
  if (session.status !== 'active' || session.phase !== 'action' || session.currentEvent || session.activeEventSequence || !p.development) {
    throw new Error('只能在生涯行动阶段调整培养计划');
  }
  const d = { ...p.development };
  const player = { ...p, development: d };
  if (command?.type === 'plan' && typeof command.plan === 'string' && Object.hasOwn(PLANS, command.plan)) {
    const annual = d.reviews.find(r => r.kind === 'annual' && r.season === p.year - 1);
    if (!annual || command.season !== annual.season || annual.decision || d.plan) throw new Error('本季计划不可重复选择');
    d.plan = command.plan;
    d.reviews = d.reviews.map(r => r === annual ? { ...r, decision: command.plan } : r);
    d.passion = clamp(d.passion + (command.plan === 'balance' ? 4 : command.plan === 'reinvent' ? 2 : 0));
  } else if (command?.type === 'hire' && typeof command.role === 'string' && Object.hasOwn(STAFF, command.role)) {
    if (hasStaff(d, command.role) || (d.staff && (p.stage !== 'pro' || d.assistant))) throw new Error('当前服务尚未到期');
    const weeks = command.weeks ?? 4;
    if (![4,12,48].includes(weeks) || (weeks > 4 && p.stage !== 'pro')) throw new Error('无效的聘用时长');
    const cost = STAFF[command.role].cost * (weeks / 4);
    if (p.stats.money < cost) throw new Error('资金不足');
    player.stats = applyMoneyDeltaToStats(p.stats, -cost);
    d[d.staff ? 'assistant' : 'staff'] = { role: command.role, untilRound: p.round + weeks };
  } else if (command?.type === 'drill' && typeof command.skill === 'string' && Object.hasOwn(SPECIALTIES, command.skill)) {
    if (p.restRounds > 0 || (p.pendingMatch?.resolveYear === p.year && p.pendingMatch?.resolveWeek === p.week)) throw new Error('休养或比赛周不能专项加练');
    if (p.actionPoints < 30 || d.lastDrill === p.round) throw new Error('每周可加练一次，需要 30 AP');
    const key = command.skill;
    if (d.form[key] >= 100) throw new Error('这项技术已很熟练');
    const points = hasStaff(d, 'analyst') && (key === 'calling' || key === 'synergy') ? 12 : hasStaff(d, 'coach') ? 7 : 6;
    d.form = { ...d.form, [key]: clamp(d.form[key] + points) };
    d.lastDrill = p.round;
    player.actionPoints -= 30;
    player.volatile = { ...p.volatile, fatigue: clamp(p.volatile.fatigue + 8) };
    return applyInjuryRiskTick(player, 'routine', []);
  } else throw new Error('无效的培养操作');
  return player;
}
