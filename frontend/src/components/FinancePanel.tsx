'use client';

import { roundDate } from '../../../shared/calendar';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Player } from '@/lib/types';
import { formatMoney } from '@/lib/format';
import { api } from '@/lib/api';
import {
  businessOptions,
  careerStyle,
  economyOf,
  livingBudget,
  type BusinessAction,
  type WeekAccount,
} from '../../../shared/economy';
import { investmentProfit, investmentValue, type InvestmentCommand } from '../../../shared/investment';
import { STAFF } from '../../../shared/development';
import { Projects, type CareerControls } from './CareerLife';
import { InvestmentPanel } from './InvestmentPanel';
import styles from './FinancePanel.module.css';

const labels = { accounts: '收支', shop: '商店与住房', business: '商务', invest: '投资', projects: '事业与家庭' };
type View = keyof typeof labels;
const cashNames = {
  pay: '合同月薪',
  bonus: '赛季奖金',
  prize: '赛事分成',
  rent: '租金到账',
  housing: '生活与住房',
  property: '房产交易、搬迁与设施',
  borrowing: '新增借款',
  services: '购物、典当、聘用与计划',
  media: '商业活动',
  investment: '投资转入 / 转出',
  other: '其他行动与事件',
};
const money = (x: number) => (x > 0 ? '+' : '') + formatMoney(x);
const keys = Object.keys(cashNames) as (keyof typeof cashNames)[];

function Entries({ entries }: { entries: Partial<WeekAccount> }) {
  return (
    <>
      {keys.map((k) =>
        entries[k] ? (
          <div className={styles.row} key={k}>
            <span>{cashNames[k]}</span>
            <b>{money(entries[k]!)}</b>
          </div>
        ) : null,
      )}
    </>
  );
}

export function FinancePanel({
  sessionId,
  token,
  player: p,
  disabled,
  update,
  busy,
  loan,
  children,
  controls,
}: {
  controls: CareerControls;
  sessionId: string;
  token?: string;
  player: Player;
  disabled: boolean;
  update: (player: Player) => void;
  busy: (v: boolean) => void;
  loan: () => void;
  children: ReactNode;
}) {
  const [view, setView] = useState<View>('accounts');
  const [confirm, setConfirm] = useState<BusinessAction>();
  const [error, setError] = useState('');
  const e = economyOf(p);
  const contracts = businessOptions(p);
  const active = [p.development?.staff, p.development?.assistant];
  const upkeep = active.reduce((n, s) => n + (s ? STAFF[s.role].cost : 0), 0);
  const { weekly, cash, debt } = livingBudget(p);
  const weeks = weekly + upkeep / 4 > 0 ? Math.floor(cash / (weekly + upkeep / 4)) : null;
  const portfolio = investmentValue(p.investment);
  const current = {
    ...e.pending,
    other: p.stats.money - e.opening - Object.values(e.pending ?? {}).reduce((n, v) => n + v, 0),
  };
  const change = p.stats.money - e.opening;
  const trade = async (cmd: InvestmentCommand) => {
    busy(true);
    try {
      update((await api.investment(sessionId, cmd, token)).player);
    } finally {
      busy(false);
    }
  };
  const arrange = async (action: BusinessAction) => {
    if (disabled) return;
    if (confirm !== action) {
      setConfirm(action);
      setError('');
      return;
    }
    busy(true);
    try {
      update((await api.economy(sessionId, { action, round: p.round }, token)).player);
      setConfirm(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : '安排失败');
    } finally {
      busy(false);
    }
  };
  return (
    <div className={styles.root}>
      <nav className={styles.nav} aria-label="财务分类">
        {(Object.keys(labels) as View[]).map((key) => (
          <button
            type="button"
            key={key}
            aria-pressed={view === key}
            onClick={() => {
              setView(key);
              setConfirm(undefined);
              setError('');
            }}
          >
            {labels[key]}
          </button>
        ))}
      </nav>
      {view === 'projects' && <Projects controls={controls}/>}
      {view === 'shop' && children}
      {view === 'invest' && <InvestmentPanel player={p} disabled={disabled} onTrade={trade} />}
      {view === 'accounts' && (
        <>
          <section className={styles.balance}>
            <span>可用现金</span>
            <strong>{formatMoney(p.stats.money)}</strong>
            <div className={styles.row}>
              <span>投资市值 {formatMoney(portfolio)}</span>
              <span>待偿付 {formatMoney(debt)}</span>
            </div>
            <div className={styles.row}>
              <span>每四周合同收入</span>
              <b>{formatMoney(p.team?.monthlySalary ?? 0)}</b>
            </div>
            <div className={styles.row}>
              <span>上周住房和生活净收支</span>
              <b>{p.housing?.lastCost ? money(p.housing.lastCost.net) : '首次结算后可见'}</b>
            </div>
            <div className={styles.row}>
              <span>个人团队每四周</span>
              <b>{formatMoney(upkeep)}</b>
            </div>
            <p>
              {weeks === null ? '目前固定收入可覆盖日常开支' : `停薪后预计能维持 ${weeks} 周`}
              。按最近生活费、团队续聘和预留债务粗估，不含投资变现。
            </p>
            <button className="ghost-button" type="button" onClick={loan}>
              查看借款与还款计划
            </button>
          </section>
          <section>
            <h3>每周账单</h3>
            <details open={!!change}>
              <summary>本周进行中　{money(change)}</summary>
              <Entries entries={current} />
            </details>
            {e.accounts
              .slice()
              .reverse()
              .map((row, i) => (
                <details key={row.round} open={i === 0}>
                  <summary>
                    {roundDate(row.round, true, p)} 结算　
                    {money(row.closing - row.opening)}
                  </summary>
                  <Entries entries={row} />
                  <div className={styles.row}>
                    <span>期末现金</span>
                    <b>{formatMoney(row.closing)}</b>
                  </div>
                </details>
              ))}
            {!e.accounts.length && <p>完成本周后，工资、奖金、租金和开销会分开列出。保留最近 12 周。</p>}
          </section>
        </>
      )}
      {view === 'business' && (
        <>
          <section className={styles.balance}>
            <div className={styles.row}>
              <h3>公众关注</h3>
              <span>{careerStyle(p)}</span>
            </div>
            <div className={styles.row}>
              <b>竞技声望　{p.fame}</b>
              <b>近期热度　{e.heat}</b>
            </div>
            <p>声望决定竞技机会，热度影响品牌邀约。每四周保留上期热度的 75%，再加本期曝光。</p>
            {e.lastPeriod && (
              <p>
                上期热度 {e.lastPeriod.previous} · 新增曝光 {e.lastPeriod.exposure} · 结算后{' '}
                {e.lastPeriod.current}
              </p>
            )}
            {(e.campUntil ?? 0) > p.round && <p>跨赛区集训至 {roundDate(e.campUntil!, true, p)}</p>}
            {e.latest && <div role="status">{e.latest}</div>}
          </section>
          {error && <div role="alert">{error}</div>}
          {(['brand', 'stream', 'study', 'family', 'camp'] as const).map((key, i) => {
            const o = contracts[key];
            const block =
              o.reason ||
              (disabled
                ? '暂不可安排'
                : p.stats.money + o.cash < 0
                  ? '现金不足'
                  : p.actionPoints < o.ap
                    ? '行动点不足'
                    : '');
            return (
              <div key={key}>
                {i === 0 && <h3>四周一次 · 商务活动</h3>}
                {i === 2 && <h3>每季选一项 · 个人计划</h3>}
                <section>
                  <div className={styles.row}>
                    <b>{o.title}</b>
                    <b>{money(o.cash)}</b>
                  </div>
                  <p>{o.detail}</p>
                  <div className={styles.row}>
                    <span>
                      {[
                        o.ap && `${o.ap} AP`,
                        o.stress && `压力 ${o.stress > 0 ? '+' : ''}${o.stress}`,
                        o.exposure && `热度 +${o.exposure}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    <button
                      type="button"
                      disabled={!!block}
                      className="ghost-button"
                      onClick={() => void arrange(key)}
                    >
                      {block || (confirm === key ? '确认安排' : '安排' + o.title.split(' · ').at(-1))}
                    </button>
                  </div>
                </section>
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}

export function RetirementBalance({ player: p }: { player: Player }) {
  const e = economyOf(p);
  return (
    <div className={styles.root}>
      <div className={styles.row}>
        <span>生涯方向</span>
        <b>{careerStyle(p)}</b>
      </div>
      <div className={styles.row}>
        <span>退役时投资市值</span>
        <b>{formatMoney(investmentValue(p.investment))}</b>
      </div>
      <div className={styles.row}>
        <span>累计投资盈亏</span>
        <b>{money(investmentProfit(p.investment))}</b>
      </div>
      <div className={styles.row}>
        <span>
          品牌合作 {e.commercialCount} 次 · 直播 {e.broadcasts} 次
        </span>
        <span>
          集训 {e.camp ?? 0} 次 · 进修 {e.study} 次 · 支持家人 {e.family} 次
        </span>
      </div>
    </div>
  );
}
