'use client';

import { useState } from 'react';
import { formatMoney } from '@/lib/format';
import type { Player } from '@/lib/types';
import {
  emptyInvestment, investmentValue, investmentProfit, saleProceeds,
  type InvestmentCommand, type InvestmentState, type MarketQuote,
} from '../../../shared/investment';
import styles from './InvestmentPanel.module.css';

interface Props {
  player: Player;
  disabled: boolean;
  onTrade: (command: InvestmentCommand) => Promise<void>;
}

const presets = [
  [0, '全基金'], [50, '各一半'], [100, '全股票'],
] as const;

function signed(amount: number) {
  return (amount > 0 ? '+' : '') + formatMoney(amount);
}

function quoteChange(quotes: MarketQuote[], key: keyof MarketQuote) {
  const base = quotes[0]![key];
  return quotes.map(q => (q[key] / base - 1) * 100);
}

function MarketHistory({ state }: { state: InvestmentState }) {
  const weeks = state.quotes.length - 1;
  if (!weeks) return <p>本周结束后，这里会出现收盘价和行业消息。</p>;
  const stock = quoteChange(state.quotes, 'stock');
  const fund = quoteChange(state.quotes, 'fund');
  const change = (values: number[]) => {
    const n = values.at(-1)!;
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  };
  const low = Math.min(-0.1, ...stock, ...fund);
  const high = Math.max(0.1, ...stock, ...fund);
  const y = (v: number) => 78 - (v - low) / (high - low) * 72;
  const points = (values: number[]) => values.map((v, i) => (i * 300 / weeks) + ',' + y(v)).join(' ');
  return <details className={styles.history}>
    <summary>近 {weeks} 周走势与持仓明细</summary>
    <div className={styles.row}>
      <span className={styles.stock}>星帆外设 · 股票 {change(stock)}</span>
      <span className={styles.fund}>多行业基金 {change(fund)}</span>
    </div>
    <svg viewBox="0 0 300 84" preserveAspectRatio="none" className={styles.chart} role="img"
      aria-label={`近 ${weeks} 周累计涨跌。股票实线 ${change(stock)}，基金虚线 ${change(fund)}，中间基准线为零。`}>
      <line x1="0" y1={y(0)} x2="300" y2={y(0)} stroke="var(--muted)" opacity=".45" />
      <polyline points={points(stock)} className={styles.stock} />
      <polyline points={points(fund)} className={styles.fund} strokeDasharray="5 3" />
    </svg>
    <div className={styles.row}><span>{weeks} 周前</span><span>本周</span></div>
    <div className={styles.row}><span>股票市值</span><span>{formatMoney(state.stockYuan / 1000)}</span></div>
    <div className={styles.row}><span>基金市值</span><span>{formatMoney(state.fundYuan / 1000)}</span></div>
    <div className={styles.row}><span>剩余持仓成本</span><span>{formatMoney(state.costYuan / 1000)}</span></div>
    <div className={styles.row}><span>已实现盈亏</span><span>{signed(state.realizedYuan / 1000)}</span></div>
  </details>;
}

export function InvestmentPanel({ player, onTrade, disabled }: Props) {
  const [stock, setStock] = useState(50);
  const [yuan, setYuan] = useState('');
  const [selling, setSelling] = useState(false);
  const [percent, setPercent] = useState(100);
  const [review, setReview] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { round, stats } = player;
  const state = player.investment ?? emptyInvestment(round);
  const value = investmentValue(state);
  const profit = investmentProfit(state);
  const sell = selling && value > 0;
  const input = Number(yuan) / 1000;
  const valid = Number.isSafeInteger(input) && input > 0 && input <= stats.money;
  const proceeds = saleProceeds(state, percent);
  const amount = sell ? proceeds : valid ? input : 0;
  const command: InvestmentCommand = sell
    ? { type: 'sell', round, percent }
    : { type: 'buy', round, amount, stockPercent: stock };
  const action = sell ? '卖出' : '买入';
  const key = JSON.stringify([command, stats.money, value]);
  const reviewed = review === key;
  const done = state.lastTrade?.round === round ? state.lastTrade : null;
  const locked = busy || disabled;
  const submit = async () => {
    if (locked || done || !amount) return;
    if (!reviewed) {
      setReview(key);
      setError('');
      return;
    }
    setBusy(true);
    try {
      await onTrade(command);
      setYuan('');
      setSelling(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : '交易失败，请刷新后再试。');
    } finally {
      setBusy(false);
      setReview('');
    }
  };
  return <div className={styles.panel}>
    <div className={styles.row}>
      <div><span>持仓市值</span><strong>{formatMoney(value)}</strong></div>
      <div><span>累计盈亏</span><strong className={profit > 0 ? styles.up : profit < 0 ? styles.down : ''}>{signed(profit)}</strong></div>
      <div><span>可用现金</span><strong>{formatMoney(stats.money)}</strong></div>
    </div>
    {state.news && <p className={styles.news}>{state.news}</p>}
    <MarketHistory state={state} />
    {done ? <div role="status" className={styles.completed}>
      {done.type === 'buy' ? '已买入' : '卖出到账'} {formatMoney(done.amount)} · 下周可再次交易
    </div> : <>
      {value > 0 && <div className={styles.options}>
        <button type="button" disabled={locked} aria-pressed={!sell} onClick={() => { setSelling(false); setReview(''); setError(''); }}>追加投资</button>
        <button type="button" disabled={locked} aria-pressed={sell} onClick={() => { setSelling(true); setReview(''); setError(''); }}>卖出持仓</button>
      </div>}
      <fieldset className={styles.form} disabled={locked} onChange={() => { setReview(''); setError(''); }}>
        {sell ? <>
          <label>卖出持仓的 {percent}%
            <input type="range" min={1} max={100} step={1} value={percent} onChange={e => setPercent(Number(e.target.value))} />
          </label>
          <p>{percent === 100 ? '清仓后按千元四舍五入到账。' : '按持仓比例一起卖出，不足千元的部分留在持仓中。'}</p>
          {!amount && <p className={styles.warn}>卖出金额太少，请提高比例或等待下周。</p>}
        </> : <>
          <div className={styles.options}>
            {presets.map(([weight, label]) => <button type="button" key={weight} aria-pressed={stock === weight}
              onClick={() => { setStock(weight); setReview(''); setError(''); }}>{label}</button>)}
          </div>
          <label>
            <span className={styles.row}><span>股票 {stock}%</span><span>基金 {100 - stock}%</span></span>
            <input type="range" aria-label="本次买入的股票比例" min={0} max={100} step={1} value={stock} onChange={e => setStock(Number(e.target.value))} />
          </label>
          <p>{stock === 0 ? '多行业基金 · 分散持有，仍可能亏损。' : stock === 100
            ? '星帆外设 · 受电竞赛事与赞助表现影响，波动较大。' : '星帆外设股票和多行业基金。比例只影响本次买入。'}</p>
          <label>买入金额（元）
            <input type="number" min={1000} max={stats.money * 1000} step={1000} inputMode="numeric" placeholder="按 1,000 元递增"
              value={yuan} onChange={e => setYuan(e.target.value)} />
          </label>
          {yuan && !valid && <p className={styles.warn}>{input > stats.money ? '可用现金不足。' : '请输入正整数千元，如 10000。'}</p>}
          {valid && stats.money - amount < 8 && <p className={styles.warn}>剩余现金不足四周的基础生活和合租费用。</p>}
        </>}
      </fieldset>
      {reviewed && <div role="status" className={styles.review}>
        <span>{sell ? `预计到账 ${formatMoney(proceeds)}`
          : `股票 ${formatMoney(amount * stock / 100)} · 基金 ${formatMoney(amount * (100 - stock) / 100)}`}</span>
        <span>交易后现金 {formatMoney(stats.money + (sell ? amount : -amount))}</span>
      </div>}
      <div className={styles.actions}>
        {reviewed && <button type="button" className="ghost-button" disabled={busy} onClick={() => setReview('')}>取消</button>}
        <button type="button" className="primary-button" disabled={locked || !amount} onClick={submit}>
          {busy ? '交易中…' : disabled ? '行动阶段可交易' : (reviewed ? '确认' : '预览') + action + (amount ? ' ' + formatMoney(amount) : '')}
        </button>
      </div>
      {error && <p role="alert" className={styles.down}>{error}</p>}
    </>}
    <p>虚构行情，按周结算。每周可交易一次，盈亏随市场变化。</p>
  </div>;
}
