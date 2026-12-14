import {
  AMATEUR_REASONS, AMATEUR_RECRUIT_AP, AMATEUR_RELIEF, AMATEUR_TALK_AP, amateurLife,
  amateurRecruits, hasAmateurLineup,
  type AmateurCommand, type AmateurLife, type AmateurNotice, type AmateurReason, type AmateurSquad,
} from '../../../shared/amateur.js';
import { playerDate } from '../../../shared/calendar.js';
import { formatMoney } from '../../../shared/currency.js';
import type { GameSession, Player, RoundResult, WorldPlayer } from '../types.js';
import { scoutingClub, signScoutedMember } from './amateurScouting.js';
import { appendMedia } from './leagueMedia.js';
import { clearTeamQualifications } from './qualification.js';
import { hashString, nowIso } from './utils.js';

function note(p: Player, a: AmateurSquad, text: string) {
  p.amateur = { ...a, log: [playerDate(p) + ' · ' + text, ...a.log].slice(0, 8) };
}

function clamp(n: number) {
  return Math.min(100, Math.max(0, n));
}

export function adjustMemberPressure(a: AmateurSquad, change: number, absence = 0, members = a.members): AmateurSquad {
  const lives = { ...a.lives };
  for (const m of members) {
    const life = amateurLife(m, a);
    lives[m.id] = { ...life, financial: clamp(life.financial + change), schedule: clamp(life.schedule + absence) };
  }
  return { ...a, lives };
}

// Personal details stay in the team chat. Only confirmed roster changes go public.
function announce(s: GameSession, member: WorldPlayer, description: string, clubId?: string) {
  const p = s.player;
  const a = p.amateur!;
  const { year, week, day } = p;
  const id = 'mix-move:' + a.id + ':' + p.round + ':' + member.id;
  s.weeklyNews = [...(s.weeklyNews ?? []), {
    id, eventId: id, type: 'broadcast', title: a.name + ' 阵容变动', narrative: description,
    source: { kind: 'broadcast', year, week, day }, createdAt: nowIso(),
  }];
  if (s.worldClubs) s.worldClubs = { ...s.worldClubs, media: appendMedia(s.worldClubs.media, [{
    id, season: year, week, day, kind: 'official', role: '业余选手', author: a.name,
    text: description, clubId, playerId: member.id,
  }]) };
}

/** A registered five always finishes the edition together. This also runs
 * immediately when an eligible withdrawal or organiser cancellation unlocks it. */
export function finishDeferredDeparture(s: GameSession, failedAppeal = false): string | undefined {
  const p = s.player;
  const a = p.amateur;
  const notice = a?.notice;
  if (!a || !notice?.leaving || p.team || p.pendingMatch) return;
  const member = a.members.find(m => m.id === notice.memberId);
  if (!member) return;
  const offer = notice.offer;
  if (notice.reason === 'poach' && (!offer || !signScoutedMember(s, member, offer))) {
    const text = (offer?.name ?? '对方') + ' 的试训名额有变，' + member.name + ' 决定留下。';
    note(p, { ...a, notice: undefined, nextConcernRound: p.round + 4 }, text);
    return text;
  }
  const destination = offer?.name;
  const explanation = {
    family: '要先帮家里分担开支', study: '决定回去专心上课', work: '无法再协调排班',
    poach: '接受了' + destination + '的一队带薪试训邀请',
  }[notice.reason];
  const lives = { ...a.lives };
  delete lives[member.id];
  // The entrant had to keep the exact five for a team-owned A main berth.
  // Four returning players retain the team's VRS, history and sponsorship.
  const lost = Object.values(p.teamQualificationSlots ?? {}).reduce((n, v) => n + v, 0);
  Object.assign(p, clearTeamQualifications(p));
  const text = (failedAppeal ? '挽留未果。' : '') + `${member.name} ${explanation}，已离开${a.name}。补齐五人后可再报名。` +
    (lost ? `原阵容的 ${lost} 张战队门票失效。` : '');
  note(p, { ...a, members: a.members.filter(m => m.id !== member.id), lives, notice: undefined,
    vacancy: { memberId: member.id, role: member.role, name: member.name, reason: notice.reason, round: p.round, destination },
    departedNames: [member.name, ...(a.departedNames ?? [])].slice(0, 10),
    cohesion: Math.max(0, a.cohesion - 8),
  }, text);
  if (a.matches || destination) announce(s, member, destination
    ? `${member.name} 将从${a.name}前往${destination}参加一队带薪试训。谢谢一起打过的比赛，祝试训顺利！`
    : `${member.name} 已退出${a.name}的参赛阵容。感谢这段时间的付出，我们会继续寻找合适的队友。`, offer?.clubId);
  return text;
}

function acceptDeparture(s: GameSession, failedAppeal = false) {
  const p = s.player;
  const a = p.amateur!;
  const notice = a.notice!;
  const member = a.members.find(m => m.id === notice.memberId)!;
  const text = (failedAppeal ? '挽留未果。' : '') + member.name + ' 决定离开，答应打完这届比赛再走。';
  const leaving = { ...a, notice: { ...notice, leaving: true } };
  if (p.pendingMatch) note(p, leaving, text);
  else p.amateur = leaving;
  return finishDeferredDeparture(s, failedAppeal) ?? text;
}

type RosterCommand = Extract<AmateurCommand, { action: 'retain' | 'release' | 'recruit' }>;

export function handleRosterCommand(s: GameSession, c: RosterCommand) {
  const p = s.player;
  const a = p.amateur!;
  if (c.action === 'recruit') {
    const member = amateurRecruits(p).find(m => m.id === c.memberId);
    if (!member || member.role !== a.vacancy?.role) throw Error('候选人已变化，请重新选人');
    const recruit: WorldPlayer = { ...member, joinedRound: p.round, status: 'starter', clubId: a.id };
    const updated = { ...a, vacancy: undefined, members: [...a.members, recruit], nextConcernRound: p.round + 4 };
    if (!hasAmateurLineup({ amateur: updated })) throw Error('补位后必须凑齐五个不同的位置');
    p.actionPoints -= AMATEUR_RECRUIT_AP;
    note(p, updated, `${member.name} 补上了 ${a.vacancy.name} 的位置。五人到齐，可以报名了。`);
    if (a.matches) announce(s, member, `${member.name} 加入${a.name}，接下来将一起备战公开赛。`);
    return;
  }
  const notice = a.notice;
  const member = a.members.find(m => m.id === notice?.memberId);
  if (!notice || !member || notice.id !== c.noticeId) throw Error('这次离队意向已变化，请刷新');
  if (c.action === 'release') {
    acceptDeparture(s);
    return;
  }
  p.actionPoints -= AMATEUR_TALK_AP;
  if (hashString(notice.id + ':answer') % 100 >= notice.chance) {
    acceptDeparture(s, true);
    return;
  }
  const { reason } = notice;
  const support = reason === 'family' ? AMATEUR_RELIEF : 0;
  const lightWeeks = reason === 'study' ? 2 : reason === 'work' ? 3 : 0;
  const life = amateurLife(member, a);
  const lives = { ...a.lives, [member.id]: { ...life, settledUntil: p.round + 10,
    duesWaived: support ? true : life.duesWaived,
    financial: support ? 10 : life.financial, schedule: lightWeeks ? 5 : life.schedule } };
  const reply = {
    family: '队里给了我 ' + formatMoney(support) + ' 补助，这段时间能撑住了。谢谢大家。',
    study: '说好了，接下来两周少练几晚，等考完我就回来加练。',
    work: '接下来三周改到周末练，排班就能错开了。',
    poach: '我回绝了试训。咱们再一起冲一次，看看能走多远。',
  }[reason];
  note(p, { ...a, notice: undefined, funds: a.funds - support, lives, nextConcernRound: p.round + 4,
    lightPracticeUntil: lightWeeks ? p.round + lightWeeks : a.lightPracticeUntil,
  }, `${member.name} 决定留下。“${reply}”`);
}

function updateLives(before: GameSession, p: Player, team: AmateurSquad) {
  const lives: Record<string, AmateurLife> = {};
  const exams = p.week <= 3 || (p.week >= 21 && p.week <= 26) || p.week >= 48;
  const light = (team.lightPracticeUntil ?? 0) > before.player.round;
  for (const member of team.members) {
    const life = amateurLife(member, team);
    const occupation = member.age >= 23 ? 'work' : life.occupation;
    const strain = occupation === 'study' ? (exams ? 9 : 2) : (p.week % 4 === 0 ? 9 : 4);
    const budget = team.backer ? -5 : team.funds <= 2 ? 10 : occupation === 'study' ? 5 : 3;
    lives[member.id] = { ...life, occupation, financial: clamp(life.financial + budget),
      schedule: clamp(life.schedule + (light ? -6 : strain) - (life.schedule >= 60 ? 3 : 0)) };
  }
  return { ...team, lives };
}

function proposal(s: GameSession, a: AmateurSquad, member: WorldPlayer, reason: AmateurReason): AmateurNotice | undefined {
  const offer = reason === 'poach' ? scoutingClub(s, member) : undefined;
  if (reason === 'poach' && !offer) return;
  const message = {
    family: '我家里这阵子手头很紧。我想少花点时间打比赛，去找份兼职分担开销。',
    study: '课落下不少，家里让我先把成绩稳住。再这样每晚练下去，我可能得退队了。',
    work: '最近的晚班都和训练撞了，同事也不能一直替我顶班。我得先保住这份工作。',
    poach: `${offer?.name} 问我愿不愿意去一队带薪试训。我想试试，但也想先听听你的意见。`,
  }[reason];
  const base = { family: 77, study: 75, work: 66, poach: 14 }[reason];
  const chance = Math.min(95, base + Math.floor(a.cohesion / 5) + (a.backer ? 8 : 0) -
    (reason === 'poach' && member.personality === 'star' ? 10 : 0));
  return { id: [a.id, member.id, reason, s.player.round].join(':'), memberId: member.id, reason, offer,
    message, chance, dueRound: s.player.round + 2 };
}

function pickConcern(s: GameSession, a: AmateurSquad) {
  const round = s.player.round;
  const risks: { member: WorldPlayer; reason: AmateurReason; priority: number }[] = [];
  for (const member of a.members) {
    const life = amateurLife(member, a);
    if ((life.settledUntil ?? 0) > round || round - member.joinedRound < 2) continue;
    const check = (reason: AmateurReason, likelihood: number) => {
      const roll = hashString(`${a.id}:${round}:${member.id}:${reason}`) % 100;
      if (roll < likelihood) risks.push({ member, reason, priority: likelihood - roll });
    };
    // Scout interest is capped and still requires a concrete offer and a
    // fitting opening. A successful team need not lose its strongest player.
    if (a.lastWinRound !== undefined && round - a.lastWinRound <= 3 && member.joinedRound <= a.lastWinRound) {
      check('poach', Math.min(8, a.titles + a.wins + Number(member.personality === 'star')));
    }
    check('family', (life.financial - 52) * .18);
    check(life.occupation, (life.schedule - 50) * .22);
  }
  for (const risk of risks.sort((a, b) => b.priority - a.priority)) {
    const notice = proposal(s, a, risk.member, risk.reason);
    if (notice) return notice;
  }
}

export function settleAmateurRoster(before: GameSession, next: GameSession, result: RoundResult) {
  const p = next.player;
  const a = p.amateur;
  if (!a || p.team || next.status !== 'active' || p.stage === 'retired') return;
  const birthday = p.year > before.player.year;
  const updated = updateLives(before, p, birthday
    ? { ...a, members: a.members.map(m => ({ ...m, age: m.age + 1 })) } : a);
  p.amateur = updated;
  if (updated.vacancy) return;
  const notice = updated.notice;
  if (notice?.leaving) {
    const text = finishDeferredDeparture(next);
    if (text) result.passiveEffects.push(text);
    return;
  }
  const prev = before.player;
  const matchWeek = prev.pendingMatch?.resolveYear === prev.year && prev.pendingMatch.resolveWeek === prev.week;
  if (notice) {
    if (prev.restRounds > 0 || matchWeek) {
      updated.notice = { ...notice, dueRound: notice.dueRound + 1 };
    } else if (notice.dueRound <= p.round) {
      result.passiveEffects.push(acceptDeparture(next));
    }
    return;
  }
  if (p.round < (a.nextConcernRound ?? a.formedRound + 3) || p.restRounds > 0 ||
    (p.pendingMatch?.resolveYear === p.year && p.pendingMatch.resolveWeek === p.week)) return;
  const concern = pickConcern(next, updated);
  if (!concern) return;
  const member = a.members.find(m => m.id === concern.memberId)!;
  const text = member.name + ' 想离队（' + AMATEUR_REASONS[concern.reason] + '）。请在「战队」查看留言。';
  note(p, { ...updated, notice: concern }, member.name + '：“' + concern.message + '”');
  result.passiveEffects.push(text);
}
