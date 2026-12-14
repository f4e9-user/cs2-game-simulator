'use client';

import { useRef, useState } from 'react';
import { api } from '@/lib/api';
import type { HomeAssetActionId, Player } from '@/lib/types';
import { formatMoney } from '@/lib/format';
import { MONEY_MAX } from '../../../shared/currency';
import {
  FACILITY_KEYS, MORTGAGE_WEEKLY, RENOVATION_LIMIT, homeTerms, housingMoveCost, housingWeeklyCost, residenceTier,
} from '../../../shared/housingPricing';
import styles from './ShopPanel.module.css';

interface Props {
  catalog: Awaited<ReturnType<typeof api.listHousingTiers>>;
  sessionId: string;
  token?: string;
  enabled: boolean;
  onBusy?: (busy: boolean) => void;
  player: Player;
  onUpdate: (next: Player) => void;
}

function signed(n: number) {
  return (n > 0 ? '+' : '') + formatMoney(n);
}

type Request = { title: string; description: string; submit: () => Promise<{ player: Player; message: string }> };

export function HousingPanel({ catalog, player, sessionId, token, onUpdate, enabled, onBusy }: Props) {
  const [request, setRequest] = useState<Request>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const { tiers, cityProfiles, homeFacilities, weeklyLivingExpense } = catalog;
  const current = residenceTier(player.housing);
  const city = cityProfiles.find(c => c.id === (player.housing?.cityId ?? 'local-city')) ?? cityProfiles[0];
  const tier = tiers.find(t => t.id === current);
  if (!tier || !city) return <div role="alert">暂时没有可用的住房信息。</div>;
  const owns = player.housing?.tier === 'owned-home';
  const assets = owns ? player.housing?.assets : undefined;
  const renting = !!assets?.rentalActive;
  const last = assets?.lastRental;
  const terms = homeTerms(assets, city);
  const funds = player.stats.money;
  const room = Math.max(0, MONEY_MAX - funds);
  const saleCredit = Math.min(terms.proceeds, room);
  const saleWarning = saleCredit < terms.proceeds
    ? `受现金上限影响，超出的 ${formatMoney(terms.proceeds - saleCredit)} 将无法到账。` : '';
  const facilities = homeFacilities.map(f => ({ ...f, level: assets?.facilities[FACILITY_KEYS[f.id]] ?? 0 }));
  const sum = (key: 'weeklyUpkeep' | 'fatigueRecovery' | 'stressRecovery') => renting
    ? 0 : facilities.reduce((n, f) => n + f.level * f[key], 0);
  const renovation = renting ? 0 : terms.level;
  const upkeep = sum('weeklyUpkeep') + renovation;
  const housing = housingWeeklyCost(tier, city);
  const rent = renting ? terms.rent : 0;
  const net = rent - weeklyLivingExpense - housing - upkeep - terms.repayment;
  const stage = (r: Request) => {
    setMessage('');
    setError('');
    setRequest(r);
  };
  const assetAction = (id: HomeAssetActionId, title: string, description: string) =>
    stage({ title, description, submit: () => api.runHomeAssetAction(sessionId, id, token) });
  const confirm = async () => {
    if (lock.current || !request || !enabled) return;
    lock.current = true;
    onBusy?.(true);
    setBusy(true);
    setError('');
    try {
      const res = await request.submit();
      onUpdate(res.player);
      setRequest(undefined);
      setMessage(res.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请稍后再试。');
    } finally {
      setBusy(false);
      onBusy?.(false);
      lock.current = false;
    }
  };
  const leaseDescription = `每周收租 ${formatMoney(terms.rent)}，异地比赛照常收款。出租后先住合租房，可另选住处。自住房的恢复和训练加成及设施维护费同时暂停。`;
  return <>
    <section className={styles.block}>
      <div className={styles.row}><h3>{tier.name} · {city.name}</h3><b>预计每周 {signed(net)}</b></div>
      <p>生活 {formatMoney(weeklyLivingExpense)} · 住宿 {formatMoney(housing)}
        {upkeep > 0 && <> · 维护 {formatMoney(upkeep)}</>}
        {terms.repayment > 0 && <> · 还款 {formatMoney(terms.repayment)}</>}
        {rent > 0 && <> · 收租 {signed(rent)}</>}
      </p>
      <div>每周恢复　疲劳 −{tier.fatigueRecovery + sum('fatigueRecovery')}　压力 −{tier.stressRecovery + sum('stressRecovery') + renovation}</div>
      <p>按在家且付清费用估算，外出参赛和临时开支另计。</p>
    </section>
    {owns && <section className={styles.block + ' ' + styles.lease}>
      <div className={styles.row}>
        <h3>我的房产 · {renting ? '出租中' : '自住'}</h3>
        <strong>{renting ? '周租' : '可收周租'} {signed(terms.rent)}</strong>
      </div>
      {renting ? <p>已另住{tier.name}。自住房恢复、训练加成及维护费暂停。</p> : <p>{leaseDescription}</p>}
      {last ? <details open={renting} className={styles.details}>
        <summary>最近收租 {signed(last.rent)} · 住房净收支 {signed(last.net)}</summary>
        <dl>
          <dt>累计实收租金</dt><dd>{formatMoney(assets?.rentalCollected ?? 0)}</dd>
          <dt>上次租金到账</dt><dd>{signed(last.rent)}</dd>
          {(last.living > 0 || last.accommodation > 0) && <>
            <dt>生活和住宿</dt><dd>{signed(-last.living - last.accommodation)}</dd>
          </>}
          {!!last.repayment && <><dt>抵押还款</dt><dd>{signed(-last.repayment)}</dd></>}
          {!!last.maintenance && <><dt>维修</dt><dd>{signed(-last.maintenance)}</dd></>}
        </dl>
      </details> : renting && <p>首笔租金将在本周结算时到账。</p>}
      <div className={styles.group}>
        <button type="button" className="ghost-button" disabled={!enabled || busy}
          onClick={() => renting
            ? assetAction('stop-rental', '停租并搬回', '停止收租，退掉现在住的房子，恢复自住权益和维护费。')
            : assetAction('rent-out', '出租房产', leaseDescription)}>
          {renting ? '停租并搬回' : '出租房产'}
        </button>
        <span>{terms.principal ? '未偿抵押 ' + formatMoney(terms.principal) : '无抵押'}</span>
      </div>
    </section>}
    {(!owns || renting) && <details className={styles.details} open={!owns}>
      <summary>{renting ? '更换租住地点' : '比较住房'}</summary>
      {tiers.filter(t => t.id !== current && (!owns || t.id !== 'owned-home')).map(t => {
        const move = housingMoveCost(t, city);
        const weekly = housingWeeklyCost(t, city) + weeklyLivingExpense;
        const buying = t.id === 'owned-home';
        const label = (buying ? '购入' : '搬入') + t.name;
        const cost = buying ? '购房' : '搬家';
        return <div key={t.id} className={styles.item}>
          <div>
            <h3>{t.name} <span>{cost} {formatMoney(move)}</span></h3>
            <p>含生活费每周 {formatMoney(weekly)} · 疲劳 −{t.fatigueRecovery} · 压力 −{t.stressRecovery}</p>
            {buying && <p>可建训练设施或出租，基础周租 {formatMoney(city.rentalIncome)}。</p>}
          </div>
          <button type="button" className="ghost-button" disabled={!enabled || busy || move > funds}
            aria-label={label} onClick={() => stage({
              title: label, description: `${cost}支付 ${formatMoney(move)}，剩余 ${formatMoney(funds - move)}。每周生活和住宿共 ${formatMoney(weekly)}。${renting ? '原房产继续出租。' : ''}`,
              submit: () => api.changeHousing(sessionId, t.id, token),
            })}>{move > funds ? '资金不足' : buying ? '购入' : '搬入'}</button>
        </div>;
      })}
    </details>}
    {owns && <details className={styles.details}>
      <summary>装修与训练设施</summary>
      <div className={styles.item}>
        <div>
          <h3>装修 {terms.level} / {RENOVATION_LIMIT}</h3>
          <p>每级装修自住时每周多减 1 压力、增加 {formatMoney(1)} 维护费，出租时周租提高 {formatMoney(1)}。</p>
        </div>
        <button type="button" className="ghost-button" disabled={!enabled || busy || terms.level >= RENOVATION_LIMIT || funds < terms.renovation}
          onClick={() => assetAction('renovate', '升级装修', `支付 ${formatMoney(terms.renovation)}。升级后可收周租 ${formatMoney(terms.rent + 1)}，转售估价增加 ${formatMoney(8)}。`)}>
          {terms.level >= RENOVATION_LIMIT ? '已满级' : formatMoney(terms.renovation)}
        </button>
      </div>
      {renting ? <p>停租后可使用和建设自住训练设施。</p> : facilities.map(f =>
        <div key={f.id} className={styles.item}>
          <div>
            <h3>{f.name}</h3>
            <p>{f.description}</p>
            <p>周维护 {formatMoney(f.weeklyUpkeep)} · 疲劳 −{f.fatigueRecovery} · 压力 −{f.stressRecovery}</p>
          </div>
          <button type="button" className="ghost-button" disabled={!enabled || busy || f.level >= f.maxLevel || funds < f.upgradeCost}
            aria-label={'建设' + f.name} onClick={() => stage({
              title: '建设' + f.name, description: `建设费用 ${formatMoney(f.upgradeCost)}，自住时每周另付 ${formatMoney(f.weeklyUpkeep)} 维护费。${f.description}`,
              submit: () => api.upgradeHomeFacility(sessionId, f.id, token),
            })}>{f.level >= f.maxLevel ? '已建成' : formatMoney(f.upgradeCost)}</button>
        </div>)}
    </details>}
    {owns && <details className={styles.details}>
      <summary>房产抵押与出售</summary>
      <div className={styles.item}>
        <div>
          <h3>{terms.principal ? '还款中' : '抵押借款'}</h3>
          <p>{terms.principal ? '剩余本金 ' + formatMoney(terms.principal) : '可借 ' + formatMoney(terms.mortgage)}，每周还款 {formatMoney(MORTGAGE_WEEKLY)}。</p>
          {!terms.principal && terms.mortgage > room && <div className={styles.warning}>抵押款会超过现金上限，暂时无法办理。</div>}
        </div>
        <button type="button" className="ghost-button" disabled={!enabled || busy || !!terms.principal || terms.mortgage > room}
          onClick={() => assetAction('mortgage', '抵押房产', `收到 ${formatMoney(terms.mortgage)}，每周偿还 ${formatMoney(MORTGAGE_WEEKLY)}。出售时先清偿剩余本金。`)}>抵押</button>
      </div>
      <div className={styles.item}>
        <div>
          <h3>出售房产</h3>
          <p>估价 {formatMoney(terms.saleValue)} · 清偿抵押后 {signed(saleCredit)}</p>
          {saleWarning && <div className={styles.warning}>{saleWarning}</div>}
        </div>
        <button type="button" className="ghost-button" disabled={!enabled || busy || terms.proceeds + funds < 0}
          onClick={() => assetAction('sell', '出售房产', `清偿抵押后现金预计变化 ${signed(saleCredit)}。${saleWarning}交易后将失去房产和附属设施，${renting ? '继续租住现有住处' : '自动搬到普通租房'}。此操作无法撤销。`)}>
          卖房
        </button>
      </div>
    </details>}
    {message && <div className={styles.status} role="status">{message}</div>}
    {request && <div className="modal-backdrop" onClick={() => { if (!busy) setRequest(undefined); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={request.title} onClick={e => e.stopPropagation()}>
        <h2>{request.title}</h2>
        <p style={{ marginBlock: 12 }}>{request.description}</p>
        {error && <div role="alert" className={styles.warning}>{error}</div>}
        <div className={styles.group}>
          <button type="button" className="ghost-button" disabled={busy} onClick={() => setRequest(undefined)}>取消</button>
          <button type="button" className="primary-button" disabled={!enabled || busy} onClick={confirm}>{busy ? '处理中…' : '确认' + request.title}</button>
        </div>
      </div>
    </div>}
  </>;
}
