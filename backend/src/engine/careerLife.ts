import { calendarYear, PLANS_PER_YEAR } from '../../../shared/calendar.js';
import { TEAMMATE_GROWTH_CAP } from './constants.js';
import { respondToRanking } from './rankingPress.js';
import { syncClubTraining } from './npcDevelopment.js';
import { weeklyMatch } from './weeklyMatch.js';
import {
  GOALS,
  proofGoal,
  leastExperienced,
  lifeMenu,
  type CareerLife,
  type GoalId,
  type LifeCommand,
} from '../../../shared/careerLife.js';
import { formatMoney } from '../../../shared/currency.js';
import { economyOf, livingBudget } from '../../../shared/economy.js';
import { investmentValue } from '../../../shared/investment.js';
import { getTournament } from '../data/tournaments.js';
import type { GameSession, Player, RoundResult, TeammateRole } from '../types.js';
import { releaseFromClub } from './club.js';
import { recordCash } from './economy.js';
import { applyMoneyTransaction } from './money.js';
import { clearBrokeTagIfFunded } from './tags.js';
import { clampFatigue, clampStress } from './utils.js';

function lifeOf(p: Player): CareerLife {
  const life = p.life ?? { memories: [], legacy: [] };
  return { ...life, goal: life.goal && { ...life.goal } };
}
function remember(life: CareerLife, year: number, text: string, legacy?: string) {
  life.memories = [`${calendarYear(year)} 年 · ${text}`, ...life.memories].slice(0, 20);
  if (legacy && !life.legacy.includes(legacy)) life.legacy = [...life.legacy, legacy];
}
const bound = (v: number) => Math.min(100, Math.max(0, v));

function opinion(s: GameSession, life: CareerLife, delta: number) {
  s.sentiment = bound((s.sentiment ?? 50) + delta);
  life.pressNote =
    s.sentiment >= 75
      ? '老粉和同行都愿意为你说话。'
      : s.sentiment >= 58
        ? '最近的表现赢得了一些认可。'
        : s.sentiment <= 30
          ? '嘘声压过了支持，赞助商也在观望。'
          : s.sentiment <= 43
            ? '评论区开始怀疑你的状态。'
            : '大多数人还在看下一场表现。';
}

function achieve(p: Player, life: CareerLife, year: number) {
  const g = life.goal!;
  if (g.complete || g.progress < g.target) return;
  g.complete = true;
  const label = GOALS[g.id].label;
  remember(life, year, `完成了个人目标「${label}」。`, label);
  if (p.development) p.development = { ...p.development, passion: bound(p.development.passion + 5) };
  life.notice = `达成「${label}」${p.development ? '，重新找到了比赛的热情。' : '。'}`;
}

function supportTeammate(s: GameSession, p: Player, life: CareerLife, guide: boolean) {
  const mate = (guide && p.roster?.find((t) => t.id === life.goal?.teammateId)) || leastExperienced(p);
  if (!mate || !p.roster) throw Error('队友已离开');
  if (guide) {
    life.lastMentor = p.round;
    const g = life.goal!;
    if (g.teammateId !== mate.id) {
      g.progress = 0;
      g.teammateId = mate.id;
    }
    g.progress++;
    achieve(p, life, p.year);
  } else life.youthSeason = p.year;
  const graduate = !guide || life.goal!.complete;
  const chemistry = bound((mate.chemistry ?? 50) + (guide ? 3 : 8));
  const gain = graduate
    ? Math.max(0, Math.min(1, 20 - mate.stats.experience, TEAMMATE_GROWTH_CAP - mate.growthSpent))
    : 0;
  p.roster = p.roster.map((t) =>
    t.id === mate.id
      ? {
          ...t,
          chemistry,
          growthSpent: t.growthSpent + gain,
          stats: { ...t.stats, experience: t.stats.experience + gain },
        }
      : t,
  );
  const pool = s.worldClubs;
  const club = p.team && pool?.runtimeByClubId[p.team.clubId];
  if (pool && club) {
    const updated = syncClubTraining(club, p);
    const fullRoster = updated.fullRoster.map((member) =>
      member.id === mate.id ? { ...member, internalChemistry: chemistry } : member,
    );
    s.worldClubs = {
      ...pool,
      runtimeByClubId: { ...pool.runtimeByClubId, [club.clubId]: { ...updated, fullRoster } },
    };
  }
  if (graduate)
    remember(
      life,
      p.year,
      guide ? `与 ${mate.name} 完成四次录像课。` : `资助 ${mate.name} 参加训练营。`,
      '提携队友',
    );
}

export function applyLife(s: GameSession, command: LifeCommand): Player {
  const before = s.player;
  if (
    s.status !== 'active' ||
    s.phase !== 'action' ||
    s.currentEvent ||
    s.activeEventSequence ||
    command?.round !== before.round
  )
    throw Error('请刷新存档，在本周行动阶段安排');
  const item = lifeMenu(before).find((o) => o.group === command.type && o.command.id === command.id);
  if (!item || item.disabled) throw Error(item?.disabled ?? '此安排已不可用');
  const life = lifeOf(before);
  let p = { ...before, life, actionPoints: before.actionPoints - item.ap, economy: { ...economyOf(before) } };
  life.notice = item.label;
  const { id, type } = command;
  if (type === 'goal') {
    const key = id as GoalId;
    life.goal = {
      id: key,
      season: p.year,
      progress: 0,
      target: GOALS[key].target,
      ...(key === 'prove' ? proofGoal(p.stage) : {}),
      description: item.detail,
      complete: false,
      clubId: p.team?.clubId,
      teammateId: key === 'mentor' ? leastExperienced(p)?.id : undefined,
    };
    if (key === 'last' && p.development) p.development = { ...p.development, lastSeason: p.year };
  } else if (type === 'role') {
    p.activeRole = id as TeammateRole;
    p.activeRoleRounds = 0;
    p.roleCrystallized = false;
  } else if (type === 'press') {
    if (life.spotlight?.kind === 'ranking') respondToRanking(s, id);
    if (id === 'offline') {
      p.stress = clampStress(p.stress - 10);
      p.economy.heat = bound(p.economy.heat - 6);
    } else if (id === 'speak') {
      p.stress = clampStress(p.stress + 4);
      p.economy.heat = bound(p.economy.heat + 4);
      opinion(s, life, 7);
    } else if (id === 'prove') life.responseUntil = p.round + 8;
    remember(life, p.year, `${life.spotlight!.title}，你选择了「${item.label}」。`);
    life.spotlight = undefined;
  } else {
    if (id !== 'guide') life.lastProject = p.round;
    if (item.cost) recordCash(p, 'services', applyMoneyTransaction(p, -item.cost));
    switch (id) {
      case 'buyout': {
        s.player = p;
        const released = releaseFromClub(s, '自费解约');
        p = { ...released, life, economy: economyOf(released) };
        break;
      }
      case 'overseas':
        life.overseasUntil = p.round + 12;
        break;
      case 'base':
        life.base = true;
        break;
      case 'team':
        life.staffUntil = p.round + 48;
        break;
      case 'rehab':
        life.rehabUntil = p.round + 12;
        life.scar = undefined;
        break;
      case 'home':
        life.familyHome = true;
        break;
      case 'brand':
        life.brandStart = p.round;
        break;
      case 'guide':
      case 'youth':
        supportTeammate(s, p, life, id === 'guide');
        break;
    }
    if (item.cost) {
      life.notice = item.label + ' · 支出 ' + formatMoney(item.cost);
      if (id !== 'youth') remember(life, p.year, life.notice, item.label);
      p.economy.latest = life.notice;
    }
  }
  return p;
}

// Resolve once, after housing and normal recovery and before the stress-ending check.
// A BO3/BO5 only reaches this point on its deciding step.
export function settlePressure(s: GameSession, p: Player, won: boolean | undefined, effects: string[]) {
  const before = s.player;
  const life = lifeOf(p);
  p.life = life;
  life.notice = undefined;
  if (life.spotlight && life.spotlight.until <= p.round) life.spotlight = undefined;
  const heat = economyOf(before).heat;
  const audience = Math.max(heat, before.fame);
  const prior = won === undefined ? weeklyMatch(s) : undefined;
  won ??= prior?.result.success;
  const tier = prior?.tier ?? before.pendingMatch?.progressionTier ?? before.pendingMatch?.tier;
  const major = tier === 'major';
  const big = major || tier === 's-main';
  const match = won !== undefined && (!!before.pendingMatch || !!prior);
  const recent = economyOf(before).recent.filter((m) => m.round < p.round && m.round > p.round - 24);
  const streak = match && !won && recent.slice(-2).filter((m) => !m.won).length === 2;
  const pressure = (amount: number, label: string) => {
    const prev = p.stress;
    p.stress = clampStress(prev + amount);
    if (prev !== p.stress) effects.push(`${label} · 压力 ${p.stress > prev ? '+' : ''}${p.stress - prev}`);
  };
  if (
    before.management?.contract?.commercialBonus &&
    before.economy?.lastBusiness === before.round &&
    before.management.lastBusiness !== before.round
  )
    pressure(3, '商业合同履约');
  if (life.familyHome && p.round % 4 === 0) pressure(-5, '和家人通话');
  if (match) {
    const stage = before.pendingMatch!;
    const final = prior?.final ?? getTournament(stage.tournamentId)?.bracket.length === stage.stageIndex + 1;
    if (big && audience >= 40)
      pressure(
        (major ? 5 : 3) +
          (final ? 4 : 0) +
          (major && life.goal?.id === 'major' && life.goal.season === before.year && !life.goal.complete ? 3 : 0),
        '大赛期待',
      );
    if (big && life.scar) {
      if (won) {
        pressure(-8, '重新赢下硬仗');
        life.scar = undefined;
        remember(life, before.year, '在大赛中走出决赛失利的阴影。', '重回赛场');
      } else pressure(4, '旧日决赛的失利浮上心头');
    }
    if (major && final && !won) {
      life.scar = {
        title: '离奖杯一步之遥',
        detail: 'Major 决赛落败后，大赛失利压力 +4。再赢一场 S 级正赛或 Major，或完成身心康复即可化解。',
      };
      remember(life, before.year, '在 Major 决赛与奖杯擦肩而过。');
      effects.push(life.scar.title + ' · ' + life.scar.detail);
    }
    if (life.responseUntil !== undefined && p.round <= life.responseUntil) {
      pressure(won ? -12 : 8, won ? '赢球回应质疑' : '承诺后再次失利');
    }
  }
  if (match && !won && audience >= 55) pressure(4, '高关注下失利');
  if (!life.spotlight && p.round - (life.lastPress ?? -12) >= 8 && audience >= 35) {
    const commercial = heat >= 65 && before.economy?.lastBusiness === before.round && (s.sentiment ?? 50) < 50;
    if (streak || commercial) {
      const title = streak
        ? p.team?.teamStatus === 'starter'
          ? '三连败，首发位置遭到质疑'
          : '三连败，观众质疑你的状态'
        : '商务活动挤占了训练吗？';
      const story = streak
        ? '赛后三场比赛的片段被反复转发。有人觉得你不在状态，也有人为你辩护。记者想听听你的回应。'
        : '一条商务短片赶在低谷期上线，评论区都在追问你的训练时间。';
      life.spotlight = { title, story, kind: streak ? 'losses' : 'business', until: p.round + 3 };
      life.lastPress = p.round;
      pressure(streak ? 10 : 6, title);
    }
  }
}

function settleProjects(
  p: Player,
  life: CareerLife,
  s: GameSession,
  result: RoundResult,
  match: boolean,
  strong: boolean,
) {
  const before = s.player;
  const effects = result.passiveEffects;
  const training = before.currentWeekRoutineActions?.some((id) =>
    ['action-structured-training', 'action-mental-training', 'action-fitness'].includes(id),
  );
  const relief = (training && life.base ? 3 : 0) + ((life.rehabUntil ?? 0) >= p.round ? 5 : 0);
  if (relief) {
    const fatigue = p.volatile.fatigue;
    p.volatile = { ...p.volatile, fatigue: clampFatigue(fatigue - relief) };
    result.fatigueChange += p.volatile.fatigue - fatigue;
  }
  const overseas = (life.overseasUntil ?? 0) >= p.round;
  const staff = (life.staffUntil ?? 0) >= p.round && match;
  if (p.development && (overseas || staff)) {
    const d = { ...p.development, form: { ...p.development.form } };
    if (overseas) {
      d.english = bound(d.english + 2);
      if (match && strong) d.form.calling = bound(d.form.calling + 2);
    }
    if (staff) {
      d.form.synergy = bound(d.form.synergy + 2);
      d.form.composure = bound(d.form.composure + 2);
    }
    p.development = d;
  }
  for (const [until, label] of [
    [life.staffUntil, '分析团队'],
    [life.overseasUntil, '海外驻训'],
    [life.rehabUntil, '身心康复'],
  ] as const)
    if (until === p.round) effects.push(label + '结束，未自动续费。');
  if (life.brandStart === undefined) return;
  const age = p.round - life.brandStart;
  if (age > 0 && age % 12 === 0) {
    const demand = economyOf(p).heat * 0.55 + (s.sentiment ?? 50) * 0.45;
    const actual = applyMoneyTransaction(p, Math.min(320, Math.max(0, Math.round((demand - 30) * 6))));
    recordCash(p, 'media', actual);
    if (actual) clearBrokeTagIfFunded(p);
    effects.push('个人品牌季度收入 ' + formatMoney(actual) + (age === 48 ? '。本期经营结束。' : ''));
    if (age >= 48) life.brandStart = undefined;
  }
}

export function settleLife(s: GameSession, world: GameSession, result: RoundResult) {
  const p = world.player;
  const before = s.player;
  const life = (p.life = lifeOf(p));
  const fixture = weeklyMatch(s, result);
  const tier = fixture?.tier;
  const strong = tier === 'major' || tier === 's-main' || tier === 'a';
  const match = fixture?.result;
  let delta = 0;
  if (match) {
    delta = (match.success ? 3 : -3) * (strong ? 2 : 1) + (match.matchStats!.rating >= 1.2 ? 2 : 0);
    if (life.responseUntil !== undefined && life.responseUntil >= p.round) {
      delta += match.success ? 9 : -6;
      life.responseUntil = undefined;
    }
  }
  if (life.responseUntil !== undefined && life.responseUntil <= p.round) life.responseUntil = undefined;
  if (life.lastPress === p.round) delta -= 5;
  if (before.economy?.lastBusiness === before.round && economyOf(before).heat > 60) delta -= 2;
  if (p.round % 4 === 0) delta += Math.sign(50 - (s.sentiment ?? 50));
  if (delta) opinion(world, life, delta);
  settleProjects(p, life, s, result, !!match, strong);
  const oldClub = before.team?.clubId;
  if (oldClub && p.team?.clubId === oldClub) {
    life.service = {
      clubId: oldClub,
      weeks:
        (life.service?.clubId === oldClub
          ? life.service.weeks
          : Math.max(0, before.round - before.team!.joinedRound)) + 1,
    };
  } else life.service = undefined;
  const g = life.goal;
  if (!g || g.season !== before.year || g.complete) return;
  switch (g.id) {
    case 'best':
      if (match?.success && strong && oldClub === g.clubId && before.team?.teamStatus === 'starter')
        g.strongWin = true;
      g.progress = Number(
        g.strongWin &&
          world.leaderboard?.[0]?.clubId === g.clubId &&
          p.team?.clubId === g.clubId &&
          p.team?.teamStatus === 'starter',
      );
      break;
    case 'loyal':
      g.progress = life.service && life.service.clubId === g.clubId ? Math.min(48, life.service.weeks) : 0;
      break;
    case 'major':
      if (match?.success && tier === 'major' && fixture?.final) g.progress++;
      break;
    case 'prove':
      if (match && match.matchStats!.rating >= (g.minimumRating ?? 1.1)) g.progress++;
      break;
    case 'wealth':
      g.progress = Math.max(
        0,
        Math.floor((p.stats.money + investmentValue(p.investment) - livingBudget(p).debt) / 10),
      );
      break;
    case 'last':
      if (match?.success) g.progress++;
      break;
  }
  achieve(p, life, before.year);
  if (g.complete) result.passiveEffects.push(life.notice!);
  else if (before.week === PLANS_PER_YEAR) {
    const text = `「${GOALS[g.id].label}」未完成，进度 ${g.progress}/${g.target}。`;
    remember(life, before.year, text);
    result.passiveEffects.push(text);
  }
}
