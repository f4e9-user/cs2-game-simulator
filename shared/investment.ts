// The wallet settles in whole thousands; holdings keep yuan precision between trades.
export type InvestmentCommand =
  | { type: 'buy'; round: number; amount: number; stockPercent: number }
  | { type: 'sell'; round: number; percent: number };

export interface MarketQuote {
  stock: number;
  fund: number;
}

export interface InvestmentState {
  round: number;
  stockYuan: number;
  fundYuan: number;
  costYuan: number;
  realizedYuan: number;
  // One closing quote per week. Old saves start at par on their first visit.
  quotes: MarketQuote[];
  news?: string;
  lastTrade?: { round: number; type: 'buy' | 'sell'; amount: number };
}

export const MARKET_PAR = 100_000;

export function emptyInvestment(round: number): InvestmentState {
  return {
    round, stockYuan: 0, fundYuan: 0, costYuan: 0, realizedYuan: 0,
    quotes: [{ stock: MARKET_PAR, fund: MARKET_PAR }],
  };
}

export function investmentValue(state?: InvestmentState): number {
  return state ? (state.stockYuan + state.fundYuan) / 1000 : 0;
}

export function investmentProfit(state?: InvestmentState): number {
  return state ? (state.stockYuan + state.fundYuan + state.realizedYuan - state.costYuan) / 1000 : 0;
}

// For a partial sale, only withdraw whole thousands. The remainder stays invested.
// On final exit, round once for the entire portfolio, never separately per asset.
export function saleProceeds(state: InvestmentState, percent: number): number {
  return percent === 100 ? Math.round(investmentValue(state))
    : Math.floor((state.stockYuan + state.fundYuan) * percent / 100_000);
}
