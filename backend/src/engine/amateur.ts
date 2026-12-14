import {
  AMATEUR_AP, AMATEUR_BACKERS, AMATEUR_DUES, AMATEUR_ROLES, AMATEUR_WEEKLY,
  amateurBlock, amateurBoard, contributingMembers, hasAmateurLineup,
  type AmateurCommand, type AmateurSquad,
} from '../../../shared/amateur.js';
import { amateurTravelLabel } from '../../../shared/amateurTravel.js';
import { getTournament } from '../data/tournaments.js';
import { amateurTravelQuote } from './travel.js';
import { adjustMemberPressure, finishDeferredDeparture, handleRosterCommand, settleAmateurRoster } from './amateurRoster.js';
import { playerDate } from '../../../shared/calendar.js';
import { formatMoney } from '../../../shared/currency.js';
import { economyOf } from '../../../shared/economy.js';
import { canWithdrawTournament } from '../../../shared/tournamentWithdrawal.js';
import { CLUBS } from '../data/clubs.js';
import type { GameSession, Player, RoundResult, TeammateRole, WorldPlayer } from '../types.js';
import { clearTeamQualifications, releaseUnplayedBooking } from './qualification.js';
import { recordCash } from './economy.js';
import { appendMedia } from './leagueMedia.js';
import { applyMoneyTransaction } from './money.js';
import { hashString, nowIso } from './utils.js';

function form(p: Player, id: string, name: string, role: TeammateRole, players: WorldPlayer[],
  source: AmateurSquad['source']): AmateurSquad {
  const squad: AmateurSquad = {
    id, name, role, source, formedRound: p.round, matches: 0, wins: 0, titles: 0, contributed: false,
    funds: 5 * AMATEUR_DUES, cohesion: source === 'invited' ? 54 : 40,
    members: players.map(m => ({ ...m, clubId: id, joinedRound: p.round, status: 'starter' })),
    log: [source === 'legacy' ? '沿用原报名资格，已补登记四名队友。'
      : playerDate(p) + ' · 五个人各出 ' + formatMoney(AMATEUR_DUES) + '，共筹得 ' + formatMoney(5 * AMATEUR_DUES) + '。'],
  };
  if (!hasAmateurLineup({ amateur: squad })) throw Error('需要四名不同的队友，五个位置各一人');
  return squad;
}

// Old careers could have a single unnamed seat. Complete that registration
// without rewriting played matches, recharging the entry or changing the draw ID.
export function restoreAmateurRegistration(s: GameSession): GameSession {
  const p = s.player;
  if (p.team || p.amateur || !p.pendingMatch || s.status !== 'active') return s;
  const old = s.activeTournamentInstance?.playerTeamClubId;
  const id = old?.startsWith('player-entry:') ? old : 'player-entry:' + s.id;
  const role = p.activeRole ?? p.preferredRole ?? 'Entry';
  const members = amateurBoard(s.id, p).candidates.slice(0, 5).filter(m => m.role !== role);
  const amateur = form(p, id, '回声五人组', role, members, 'legacy');
  // Reconstructing a missing bracket must not turn a later round into a
  // fresh booking eligible for withdrawal or another qualification refund.
  const pendingMatch = !s.activeTournamentInstance && p.pendingMatch.stageIndex > 0 &&
    p.pendingMatch.participationRecorded === undefined ? { ...p.pendingMatch, participationRecorded: true } : p.pendingMatch;
  return { ...s, player: { ...p, amateur, pendingMatch, amateurNote: '原报名已转为五人队参赛，本届无需补交报名费。' } };
}

function log(a: AmateurSquad, text: string): AmateurSquad {
  return { ...a, log: [text, ...a.log].slice(0, 8) };
}

function payment(p: Player, amount: number) {
  p.economy = economyOf(p);
  const spent = applyMoneyTransaction(p, -amount);
  recordCash(p, 'services', spent);
}

function post(s: GameSession, a: AmateurSquad, suffix: string, title: string, text: string) {
  const { year, week, day } = s.player;
  const id = `amateur:${a.id}:${s.player.round}:${suffix}`;
  s.weeklyNews = [...(s.weeklyNews ?? []), {
    id, eventId: id, type: 'broadcast', title, narrative: text,
    source: { kind: 'broadcast', year, week, day }, createdAt: nowIso(),
  }];
  if (s.worldClubs) s.worldClubs = { ...s.worldClubs, media: appendMedia(s.worldClubs.media, [{
    id, season: year, week, day, kind: 'player', role: '普通玩家', author: a.members[0]!.name, text,
  }]) };
}

function selectSquad(s: GameSession, c: Extract<AmateurCommand, { action: 'create' | 'join' }>) {
  const p = s.player;
  const { candidates, invite } = amateurBoard(s.id, p);
  const id = `player-entry:${s.id}:${p.round}`;
  if (c.action === 'join') {
    if (!invite || invite.id !== c.inviteId) throw Error('邀请已失效，请重新查看');
    return form(p, id, invite.name, invite.role, invite.members, 'invited');
  }
  const name = typeof c.name === 'string' ? c.name.trim().normalize('NFKC') : '';
  if (!/^[\p{L}\p{N} .·_-]{2,16}$/u.test(name) || !/[\p{L}\p{N}]/u.test(name)) throw Error('队名需 2–16 字，至少包含一个文字或数字');
  const folded = name.toLowerCase().replaceAll(' ', '');
  const taken = [...CLUBS.flatMap(club => [club.name, club.tag]),
    ...Object.values(s.worldClubs?.runtimeByClubId ?? {}).map(club => club.displayName)];
  if (taken.some(label => label?.toLowerCase().replaceAll(' ', '') === folded)) throw Error('这个名字已由俱乐部使用');
  if (!Array.isArray(c.memberIds) || c.memberIds.length !== 4 || !AMATEUR_ROLES.includes(c.role))
    throw Error('请确定自己的位置，再选四名队友');
  return form(p, id, name, c.role, candidates.filter(m => c.memberIds.includes(m.id)), 'created');
}

export function applyAmateurCommand(s: GameSession, c: AmateurCommand): GameSession {
  if (s.status !== 'active' || s.phase !== 'action' || s.currentEvent || s.activeEventSequence?.status === 'active')
    throw Error('请先处理当前事件');
  if (!c || c.round !== s.player.round || !['create','join','contribute','sponsor','owner','leave','retain','release','recruit'].includes(c.action))
    throw Error('组队信息已变化，请刷新');
  const p = { ...s.player };
  const reason = amateurBlock(p, c.action);
  if (reason) throw Error(reason);
  const next = { ...s, player: p, updatedAt: nowIso() };
  if (c.action === 'create' || c.action === 'join') {
    const a = selectSquad(s, c);
    payment(p, AMATEUR_DUES);
    Object.assign(p, clearTeamQualifications(p));
    p.amateur = a;
    p.actionPoints -= AMATEUR_AP;
    p.amateurNote = undefined;
    return next;
  }
  const a = p.amateur;
  if (!a || c.squadId !== a.id) throw Error('当前队伍已变化');
  if (c.action === 'retain' || c.action === 'release' || c.action === 'recruit') {
    handleRosterCommand(next, c);
    return next;
  }
  if (c.action === 'leave') {
    Object.assign(p, clearTeamQualifications(p));
    p.amateur = undefined;
    p.amateurLeftRound = p.round;
    p.amateurNote = `你离开了${a.name}，公款和战队资格归原队。个人参赛记录和个人资格票保留。`;
    return next;
  }
  if (c.action === 'contribute') {
    payment(p, 1);
    const paying = contributingMembers(a);
    const count = 1 + paying.length;
    const strained = adjustMemberPressure(a, 23, 0, paying);
    p.amateur = log({ ...strained, funds: a.funds + count, contributed: true },
      playerDate(p) + ' · ' + count + ' 人各出 ' + formatMoney(1) + '，共 ' + formatMoney(count) + '。这是最后一次集资。');
    return next;
  }
  p.actionPoints -= AMATEUR_AP;
  const kind = c.action;
  const company = kind === 'owner' ? '栖木电竞馆的老板' : '回线外设';
  const chance = Math.min(90, (kind === 'owner' ? 24 : 46) +
    4 * Math.min(5, a.wins) + 12 * a.titles + Math.min(15, p.fame) + Math.floor(a.cohesion / 10));
  if (hashString(`${a.id}:funding:${kind}:${p.round}`) % 100 >= chance) {
    p.amateur = log({ ...a, retryRound: p.round + 2 },
      `${playerDate(p)} · ${company}看过战绩后暂不出资。再打些比赛，两周后可以重新联系。`);
    return next;
  }
  const terms = AMATEUR_BACKERS[kind];
  const backer = { name: company, kind, weekly: terms.weekly, untilRound: p.round + terms.duration };
  p.amateur = log({ ...a, funds: a.funds + terms.upfront, backer, retryRound: undefined },
    `${playerDate(p)} · ${company}首笔资助 ${formatMoney(terms.upfront)} 已到队账，未来 ${terms.duration} 周每周资助 ${formatMoney(terms.weekly)}。`);
  post(next, a, kind, a.name + ' 得到支持', `谢谢${company}愿意支持${a.name}。接下来 ${terms.duration} 周的训练费有着落了，我们五个可以接着打了！`);
  return next;
}

export function recordAmateurMatch(a: AmateurSquad, won: boolean, final: boolean, receipt?: string,
  match?: { teamPrize?: number; booking: Player['pendingMatch']; round: number; rating?: number }): AmateurSquad {
  const { teamPrize = 0, booking } = match ?? {};
  if (booking && match?.rating !== undefined && Number.isFinite(match.rating)) {
    const recent = (a.recentSeries ?? []).filter(r => match.round - r.round <= 12);
    a = { ...a, recentSeries: [...recent, { round: match.round, rating: match.rating, won, tier: booking.tier }].slice(-6) };
  }
  if (match && won) a = { ...a, lastWinRound: match.round };
  // First contest only. Long trips take more time off work or school, but
  // the trip itself was already paid from the team account at registration.
  const trip = !booking?.participationRecorded && booking?.amateurTravel;
  const absence = trip && trip.kind !== 'online' ? Math.min(32, 5 + 4 * trip.nights + (trip.kind === 'international' ? 7 : 0)) : 0;
  if (teamPrize || absence) a = adjustMemberPressure(a, -Math.round((teamPrize / 5) * 14), absence);
  const result = won ? final ? '决赛获胜，捧起奖杯！' : '胜利。' : '失利。';
  return log({ ...a, matches: a.matches + 1, wins: a.wins + Number(won), titles: a.titles + Number(won && final),
    cohesion: Math.min(100, Math.max(0, a.cohesion + (won ? 4 : -2))) },
    `第 ${a.matches + 1} 场 · ${result}${receipt ?? ''}`);
}

export function chargeAmateurEntry(p: Player) {
  const a = p.amateur;
  const m = p.pendingMatch;
  if (!a || p.team || !m || m.amateurFeePaid !== undefined) return;
  const tournament = getTournament(m.tournamentId, p);
  if (!tournament) throw Error('未找到报名赛事');
  const q = amateurTravelQuote(p, tournament);
  if (a.funds < q.total) throw Error('业余队经费不足');
  const journey = q.kind === 'online' ? '，无需差旅'
    : `，五人往返 ${formatMoney(q.transport)}` + (q.nights ? `，住宿 ${formatMoney(q.lodging)}` : '');
  p.amateur = log({ ...a, funds: a.funds - q.total },
    `${playerDate(p)} · ${m.name}（${amateurTravelLabel(q)}）报名 ${formatMoney(q.entry)}${journey}，合计 ${formatMoney(q.total)}。`);
  p.pendingMatch = { ...m, amateurFeePaid: q.total, amateurTravel: q };
}

export function refundAmateurEntry(p: Player): string {
  const a = p.amateur;
  const m = p.pendingMatch;
  if (!a || p.team || !m?.amateurFeePaid) return '';
  // A legacy booking only has a paid total. Never recompute from current
  // location, dates or prices when cancelling an existing reservation.
  const label = m.amateurTravel?.kind === 'online' ? '报名费' : '报名及差旅费';
  const text = `${label} ${formatMoney(m.amateurFeePaid)} 已退回队账。`;
  p.amateur = log({ ...a, funds: a.funds + m.amateurFeePaid }, `${playerDate(p)} · ${m.name} ${text}`);
  p.pendingMatch = { ...m, amateurFeePaid: undefined, amateurTravel: undefined };
  return text;
}

// One settlement per completed plan. The last week at zero gives all five
// players a chance to cover the shortfall. A live draw is always honoured.
export function settleAmateur(before: GameSession, next: GameSession, result: RoundResult) {
  const p = next.player;
  const a = p.amateur;
  if (!a || p.team || p.round <= before.player.round) return;
  const paid = a.backer && before.player.round < a.backer.untilRound ? a.backer.weekly : 0;
  const cash = a.funds + paid - AMATEUR_WEEKLY;
  const pending = p.pendingMatch;
  const inEvent = pending && !canWithdrawTournament(p, next.activeTournamentInstance, next.history);
  if (cash < 0 && !inEvent) {
    if (pending) {
      // Never strand a spent ticket or leave an orphan draw on the calendar.
      releaseUnplayedBooking(p);
      next.activeTournamentInstance = null;
    }
    if (a.notice?.leaving) {
      const departure = finishDeferredDeparture(next);
      if (departure) result.passiveEffects.push(departure);
    }
    const record = a.matches ? `这段时间我们一起打了 ${a.matches} 场，赢了 ${a.wins} 场。` : '可惜还没来得及一起打场正式比赛。';
    const text = `${a.name} 凑不齐下周的训练费，大家商量后决定散队。${record}`;
    Object.assign(p, clearTeamQualifications(p));
    p.amateur = undefined;
    p.amateurNote = text + (pending ? ' 尚未开赛的报名已撤销，已用的个人资格票退回。' : '');
    result.passiveEffects.push(p.amateurNote);
    if (a.matches) post(next, a, 'disband', a.name + ' 宣布解散', text);
    return;
  }
  const expires = a.backer && a.backer.untilRound <= p.round;
  const training = !a.vacancy && (a.lightPracticeUntil ?? 0) <= before.player.round;
  let updated = { ...a, funds: Math.max(0, cash), cohesion: Math.min(100, a.cohesion + Number(training)),
    backer: expires ? undefined : a.backer };
  if (expires) {
    const text = a.backer!.name + ' 的资助到期，可以重新找赞助了。';
    result.passiveEffects.push(text);
    updated = { ...updated, log: log(a, playerDate(p) + ' · ' + text).log };
  }
  if (updated.funds <= 2 && !updated.backer) {
    result.passiveEffects.push(updated.funds > 0 ? `${a.name} 的队费只够再练 ${updated.funds} 周，去「战队」找资金。`
      : inEvent ? `${a.name} 的队费已用完，大家答应先把比赛打完。`
      : `${a.name} 的队费已经用完。本周再凑不到钱，队伍就要解散了。`);
  }
  p.amateur = updated;
  settleAmateurRoster(before, next, result);
}
