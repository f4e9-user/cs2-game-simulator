import { dateLabel } from '../../../shared/calendar.js';
import type { GameSession, Player, RoundResult } from '../types.js';
import { getTournament } from '../data/tournaments.js';
import {
  businessOptions,
  economyOf,
  periodAt,
  type EconomyState,
  type EconomyCommand,
  type WeekAccount,
} from '../../../shared/economy.js';
import { formatMoney } from '../../../shared/currency.js';
import { applyMoneyDeltaToStats, roundMoney } from './money.js';
import { clampStress, clampFame } from './utils.js';
import { clearBrokeTagIfFunded } from './tags.js';
import { MONEY_MAX } from './constants.js';

export function recordCash(player: Player, field: keyof NonNullable<EconomyState['pending']>, value: number) {
  const e = economyOf(player);
  player.economy = { ...e, pending: { ...e.pending, [field]: roundMoney((e.pending?.[field] ?? 0) + value) } };
}

export function applyPublicity(player: Player, delta: number): Player {
  const e = economyOf(player);
  const exposure = delta > 0 ? Math.ceil(delta / (1 + e.publicEvents)) : delta;
  return {
    ...player,
    economy: {
      ...e,
      publicEvents: e.publicEvents + Number(delta > 0),
      publicityTotal: (e.publicityTotal ?? 0) + Number(delta > 0),
      heat: clampFame(e.heat + exposure),
      exposure: e.exposure + exposure,
    },
  };
}

export function applyEconomyCommand(s: GameSession, command: EconomyCommand): Player {
  const p = s.player;
  if (s.status !== 'active' || s.phase !== 'action' || s.currentEvent || s.activeEventSequence)
    throw Error('请在行动阶段安排');
  const options = businessOptions(p);
  if (
    command?.round !== p.round ||
    typeof command.action !== 'string' ||
    !Object.hasOwn(options, command.action)
  )
    throw Error('安排无效，请刷新');
  const action = command.action;
  const o = options[action];
  if (o.reason) throw Error(o.reason);
  if (p.actionPoints < o.ap) throw Error('行动点不足');
  if (p.stats.money + o.cash < 0) throw Error('资金不足');
  if (p.stats.money + o.cash > MONEY_MAX) throw Error('钱包空间不足');
  const e = { ...economyOf(p) };
  const next: Player = {
    ...p,
    economy: e,
    stats: applyMoneyDeltaToStats(p.stats, o.cash),
    stress: clampStress(p.stress + o.stress),
    actionPoints: p.actionPoints - o.ap,
  };
  if (action === 'brand' || action === 'stream') {
    e.lastBusiness = p.round;
    if (action === 'brand') e.commercialCount++;
    else e.broadcasts++;
    e.exposure += o.exposure;
    e.heat = clampFame(e.heat + o.exposure);
  } else {
    e.lastProject = p.round;
    e[action] = (e[action] ?? 0) + 1;
    if (action === 'camp') e.campUntil = p.round + 12;
    if (p.development)
      next.development = {
        ...p.development,
        english: Math.min(100, p.development.english + (action === 'study' ? 8 : 0)),
        memories: [
          ...p.development.memories,
          `${dateLabel(p.year, p.week, p.day)}，你${action === 'camp' ? '参加跨赛区集训，和不同赛区的选手交流。' : action === 'study' ? '报名了进修课程，给赛场外的生活多留了一条路。' : '拿出部分积蓄，帮家人改善了生活。'}`,
        ],
      };
  }
  e.latest = `${dateLabel(p.year, p.week, p.day)} · ${o.title} ${o.cash > 0 ? '+' : ''}${formatMoney(o.cash)}`;
  recordCash(next, o.cash < 0 ? 'services' : 'media', o.cash);
  clearBrokeTagIfFunded(next);
  return next;
}

// Only a new competitive milestone can lift an established player's standing.
// A losing appearance still produces publicity, but cannot manufacture a legend.
export function reputationGain(fame: number, raw: number, tier?: string, final = false, won = false) {
  if (raw <= 0) return raw;
  const ceiling = !tier
    ? 50
    : tier === 'major' && final && won
      ? 100
      : tier === 's-main' && final && won
        ? 97
        : tier === 'major' || tier === 's-main'
          ? final
            ? 89
            : won
              ? 84
              : 70
          : tier === 'a' || tier === 's-qualifier'
            ? 70
            : 50;
  const gain = fame >= 70 ? Math.ceil(raw * 0.5) : Math.round(raw);
  return Math.min(Math.max(0, ceiling - fame), gain);
}

export function settleEconomy(
  before: Player,
  p: Player,
  result: RoundResult,
  prize: number,
  final: boolean,
  advance: boolean,
): Player {
  const e = { ...(p.economy ?? economyOf(before)) };
  const next = { ...p, economy: e };
  if (prize) recordCash(next, 'prize', prize);
  const official =
    result.eventType === 'match' &&
    result.matchStats &&
    result.choiceId !== 'forfeit-injury' &&
    (!result.seriesStepKind || result.seriesStepKind === 'final');
  const tier = before.pendingMatch?.progressionTier ?? before.pendingMatch?.tier;
  let exposure = 0;
  if (official) {
    const strong = tier === 'a' || tier === 's-main' || tier === 'major';
    const m = {
      round: p.round,
      rating: result.matchStats!.rating,
      won: result.success,
      strong,
      title: final && result.success,
    };
    next.economy.recent = [...e.recent.filter((r) => r.round > p.round - 96), m].slice(-96);
    const spotlight = tier === 'major' ? 13 : tier === 's-main' ? 10 : strong ? 8 : tier === 'b' ? 4 : 2;
    exposure = spotlight + (m.title ? spotlight : 0) + (m.rating >= 1.3 ? 4 : 0);
  } else if (result.eventType === 'media') exposure = result.success ? 5 : 2;
  else if (result.fameChange) exposure = Math.min(6, Math.abs(result.fameChange));
  const state = next.economy;
  state.exposure += exposure;
  state.heat = clampFame(state.heat + exposure);
  if (advance && periodAt(before.round) !== periodAt(p.round)) {
    const previous = state.periodStart;
    state.heat = clampFame(Math.round(previous * 0.75 + state.exposure));
    state.lastPeriod = { previous, exposure: state.exposure, current: state.heat };
    state.periodStart = state.heat;
    state.exposure = 0;
    state.publicEvents = 0;
  }
  if (advance) {
    const rental = p.housing?.lastCost;
    const active = rental?.round === p.round ? rental : undefined;
    const row: WeekAccount = {
      round: p.round,
      opening: state.opening,
      closing: p.stats.money,
      pay: 0,
      bonus: 0,
      prize: 0,
      media: 0,
      investment: 0,
      services: 0,
      ...state.pending,
      rent: active?.rent ?? 0,
      housing: active ? roundMoney(active.net - active.rent) : 0,
      other: 0,
    };
    row.other = roundMoney(
      row.closing -
      row.opening -
      row.pay -
      row.bonus -
      row.prize -
      row.media -
      row.investment -
      row.services -
      row.rent -
      row.housing -
      (row.property ?? 0) -
      (row.borrowing ?? 0));
    state.accounts = [...state.accounts.slice(-11), row];
    state.opening = row.closing;
    state.pending = undefined;
  }
  return next;
}

// Legacy saves have full scorecards but no form ledger. Recover only
// verifiable official series, including replays in a double-elimination group
// on separate weeks. Never replay cash, heat, objectives or teammate ratings.
export function restoreContractForm(p: Player, history?: readonly RoundResult[]): Player {
  const e = economyOf(p);
  if (e.recent.length || !history?.length) return p;
  const recent: EconomyState['recent'] = [];
  const counted = new Set<number>();
  for (let i = history.length - 1; i >= 0; --i) {
    const r = history[i]!;
    const round = r.playedRound ?? r.round;
    if (round <= p.round - 96) break;
    if (round > p.round || counted.has(round) || r.eventType !== 'match' || !r.matchStats ||
        !Number.isFinite(r.matchStats.rating) || r.choiceId === 'forfeit-injury' ||
        (r.seriesStepKind && r.seriesStepKind !== 'final')) continue;
    const id = /^tournament-(.+)--(\d+)$/.exec(r.eventId) ?? /^tourney-injury-(.+)-(\d+)$/.exec(r.eventId);
    if (!id) continue;
    const event = getTournament(id[1]!);
    if (!event) continue;
    counted.add(round);
    recent.push({
      round, rating: r.matchStats.rating, won: r.success,
      strong: ['a', 's-main', 'major'].includes(event.progressionTier),
      title: r.success && Number(id[2]) === event.bracket.length - 1,
    });
  }
  return recent.length ? { ...p, economy: { ...e, recent: recent.reverse() } } : p;
}

// Renewal previews and server quotes must use the same current form and budget.
export { guaranteedQuote as salaryQuote } from '../../../shared/management.js';
