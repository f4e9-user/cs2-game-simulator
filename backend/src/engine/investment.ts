import {
  emptyInvestment, saleProceeds, type InvestmentCommand, type InvestmentState,
} from '../../../shared/investment.js';
import type { GameSession, Player } from '../types.js';
import { MONEY_MAX } from './constants.js';
import { applyMoneyDeltaToStats } from './money.js';
import { makeRng } from './resolver.js';
import { clearBrokeTagIfFunded } from './tags.js';
import { hashString } from './utils.js';

// Only the latest completed world tick informs the close. Market randomness is
// isolated from story/match rolls. Buying, selling or reloading cannot reroll it.
function marketChange(session: GameSession) {
  const { round } = session.player;
  const rng = makeRng(hashString(`${session.id}:market:${round}`));
  const centered = () => rng() + rng() + rng() - 1.5;
  const economy = centered();
  const sector = centered();
  // Basis points. Both instruments see the same economy, but the diversified
  // fund has little exposure to one fictional esports supplier.
  const stock = 9 + 205 * economy + 470 * sector;
  const fund = 5 + 115 * economy + 25 * centered();
  const world = session.worldClubs;
  const annual = world?.seasonSummaries?.find(s => s.round === round);
  const closes = world?.tournamentSnapshots?.filter(t => t.round === round) ?? [];
  const event = closes.find(t => t.tier === 'major') ?? closes.find(t => t.tier === 's-class') ?? closes[0];
  let impact = 0;
  let news: string;
  if (event) {
    const exposure = event.tier === 'major' ? 380 : event.tier === 's-class' ? 200 : 75;
    // An unexpected winner shifts attention away from established partners.
    const surprise = event.darkHorseClubId === event.championClubId || event.upsetClubId;
    const sponsor = hashString(`${session.id}:sponsor:${event.championClubId}`) % 3 === 0;
    impact = sponsor ? exposure : surprise ? -exposure * 0.7 : -exposure * 0.25;
    news = `${event.tournamentName}落幕，` + (sponsor
      ? '合作战队夺冠，星帆外设曝光增加。'
      : surprise ? '赛场爆冷，星帆的赞助回报低于预期。' : '冠军使用了对手品牌，星帆承压。');
  } else if (annual && annual.promotedClubIds.length) {
    impact = 130;
    news = `${annual.promotedClubIds.length} 支战队升级，星帆接到新赛季的设备订单。`;
  } else {
    news = Math.abs(economy) > Math.abs(sector)
      ? economy > 0 ? '消费回暖，市场对企业盈利更有信心。' : '消费需求转弱，多行业订单放缓。'
      : sector > 0 ? '新款键盘预售走强，星帆上调出货预期。' : '外设渠道库存增加，星帆加大促销力度。';
  }
  return { stock: Math.round(stock + impact), fund: Math.round(fund + impact * 0.04), news };
}

// Run after world simulation, once for each completed week, even without holdings.
export function settleInvestment(session: GameSession): Player {
  const player = session.player;
  if (!player.round || (player.investment && player.investment.round >= player.round)) return player;
  const state = player.investment ?? emptyInvestment(player.round - 1);
  const last = state.quotes.at(-1)!;
  const move = marketChange(session);
  const price = (base: number, bps: number) => Math.max(1, Math.round(base * (1 + bps / 10_000)));
  const quote = { stock: price(last.stock, move.stock), fund: price(last.fund, move.fund) };
  // Use the published prices as the sole basis for valuation.
  const investment: InvestmentState = {
    ...state, round: player.round, news: move.news, quotes: [...state.quotes.slice(-12), quote],
    stockYuan: Math.round(state.stockYuan * quote.stock / last.stock),
    fundYuan: Math.round(state.fundYuan * quote.fund / last.fund),
  };
  return { ...player, investment };
}

export function applyInvestmentCommand(session: GameSession, command: InvestmentCommand): Player {
  const p = session.player;
  if (session.status !== 'active' || session.phase !== 'action' || session.currentEvent || session.activeEventSequence) {
    throw new Error('只能在行动阶段交易');
  }
  if (command?.round !== p.round) throw new Error('周次已更新，请刷新行情后再交易');
  const state = p.investment ?? emptyInvestment(p.round);
  if (state.lastTrade?.round === p.round) throw new Error('每周只能交易一次');
  const investment = { ...state };
  let delta: number;
  if (command.type === 'buy') {
    const { amount, stockPercent } = command;
    if (!Number.isSafeInteger(amount) || amount < 1 || !Number.isInteger(stockPercent) || stockPercent < 0 || stockPercent > 100) {
      throw new Error('金额须为整千元，股票比例须为 0 至 100 的整数');
    }
    if (amount > p.stats.money) throw new Error('可用现金不足');
    investment.stockYuan += amount * 10 * stockPercent;
    investment.fundYuan += amount * 10 * (100 - stockPercent);
    investment.costYuan += amount * 1000;
    delta = -amount;
  } else if (command.type === 'sell') {
    const { percent } = command;
    if (!Number.isInteger(percent) || percent < 1 || percent > 100) throw new Error('卖出比例须为 1 至 100 的整数');
    const total = state.stockYuan + state.fundYuan;
    if (!total) throw new Error('没有可卖出的持仓');
    delta = saleProceeds(state, percent);
    if (!delta) throw new Error('卖出金额不足结算单位，请提高比例或等待下周');
    if (p.stats.money + delta > MONEY_MAX) throw new Error('到账后将超过现金上限，请降低卖出比例');
    const sold = percent === 100 ? total : delta * 1000;
    const fraction = sold / total;
    const soldStock = Math.round(state.stockYuan * fraction);
    const soldCost = Math.round(state.costYuan * fraction);
    investment.stockYuan -= soldStock;
    investment.fundYuan -= sold - soldStock;
    investment.costYuan -= soldCost;
    investment.realizedYuan += delta * 1000 - soldCost;
  } else {
    throw new Error('无效的投资操作');
  }
  investment.lastTrade = { type: command.type, round: p.round, amount: Math.abs(delta) };
  const player = { ...p, investment, stats: applyMoneyDeltaToStats(p.stats, delta) };
  clearBrokeTagIfFunded(player);
  return player;
}
