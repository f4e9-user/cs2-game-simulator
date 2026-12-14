'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useGameStore } from '@/store/gameStore';
import type { Player, ShopItem } from '@/lib/types';
import { formatMoney } from '@/lib/format';
import { purchasesThisWeek, shopActionCost, shopBlockReason } from '../../../shared/shopRules';
import { ShopConfirmModal } from './ShopConfirmModal';
import { ShopResultModal } from './ShopResultModal';
import { PawnConfirmModal } from './PawnConfirmModal';
import { HousingPanel } from './HousingPanel';
import styles from './ShopPanel.module.css';

const PRICES = [30, 60, 100, 150];
const SECTIONS = ['补给', '备赛', '训练', '装备', '社交', '住房'] as const;
type Section = typeof SECTIONS[number];

function sectionFor(item: ShopItem): Section {
  if (item.category === 'consumable') return '补给';
  if (item.category === 'equipment') return '装备';
  if (item.category === 'social') return '社交';
  if (item.effect?.buffAdd?.consumeOn === 'match') return '备赛';
  return ['aim-coach', 'tactical-review', 'foundation-rehab'].includes(item.id) ? '训练' : '补给';
}

type Purchase = Awaited<ReturnType<typeof api.buyShopItem>>;
type Catalog = { items: ShopItem[]; housing: Awaited<ReturnType<typeof api.listHousingTiers>> };
let catalogRequest: Promise<Catalog> | undefined;

function loadCatalog() {
  return catalogRequest ??= Promise.all([api.listShopItems(), api.listHousingTiers()])
    .then(([store, housing]) => ({ items: store.items, housing }))
    .catch(error => {
      catalogRequest = undefined;
      throw error;
    });
}

interface Props {
  sessionId: string;
  player: Player;
  onBusy?: (busy: boolean) => void;
  onPlayerUpdate: (p: Player) => void;
  onRequestLoan?: () => void;
  onShopResult?: (result: Omit<Purchase, 'player'> & { itemId: string }) => void;
  enabled?: boolean;
  disabledReason?: string;
}

export function ShopPanel({
  sessionId, player, onPlayerUpdate, onBusy, onRequestLoan, onShopResult, enabled = true, disabledReason,
}: Props) {
  const token = useGameStore(s => s.apiToken) ?? undefined;
  const [catalog, setCatalog] = useState<Catalog>();
  const [attempt, retry] = useState(0);
  const [section, setSection] = useState<Section>('补给');
  const [loading, setLoading] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const [showPawn, setShowPawn] = useState(false);
  const [confirmItem, setConfirmItem] = useState<ShopItem>();
  const [receipt, setReceipt] = useState<{ result: Purchase; before: Player }>();
  useEffect(() => {
    let cancelled = false;
    loadCatalog()
      .then(data => { if (!cancelled) setCatalog(data); })
      .catch(() => { if (!cancelled) setError('商品加载失败'); });
    return () => { cancelled = true; };
  }, [attempt]);

  if (!catalog) return error ? <div role="alert">{error} <button type="button" className="ghost-button"
    onClick={() => { setError(''); retry(n => n + 1); }}>重试</button></div> : <p>正在加载商品…</p>;
  const { items, housing } = catalog;
  const submit = async () => {
    if (!enabled || !confirmItem || pending.current) return;
    pending.current = true;
    onBusy?.(true);
    setLoading(true);
    setError('');
    try {
      const result = await api.buyShopItem(sessionId, confirmItem.id, token);
      setReceipt({ result, before: player });
      setConfirmItem(undefined);
      const { player: next, ...details } = result;
      onPlayerUpdate(next);
      onShopResult?.({ itemId: confirmItem.id, ...details });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      pending.current = false;
      setLoading(false);
      onBusy?.(false);
    }
  };

  const canPawn = player.ownedItems?.some(id =>
    !player.pawnedItemIds?.includes(id) && (id === 'ergo-chair' || (id === 'pro-peripherals' && player.peripheralTier > 0)));
  const price = (item: ShopItem) => item.id === 'pro-peripherals' ? PRICES[player.peripheralTier ?? 0] : item.priceMoney;
  const used = (category: ShopItem['category']) => items.filter(i => i.category === category)
    .reduce((sum, i) => sum + purchasesThisWeek(player, i.id), 0);
  const services = Math.max(0, 1 - used('service'));
  const visible = items.filter(item => {
    if (sectionFor(item) !== section) return false;
    if (item.id === 'hire-agent') return !player.tags.includes('has-agent');
    if (item.id === 'fire-agent') return player.tags.includes('has-agent');
    return item.id !== 'foundation-rehab' || player.tags.some(tag => tag.startsWith('opening-'));
  });
  return (
    <div className={styles.root}>
      <header className={styles.row}>
        <div><span>可用资金</span><h2>{formatMoney(player.stats.money)}</h2></div>
        <div className={styles.group}>
          {onRequestLoan && <button className="ghost-button" type="button" onClick={onRequestLoan} disabled={!enabled}>
            {player.loans?.some(l => !l.paid && !l.defaulted) ? '查看贷款' : '贷款'}</button>}
          {canPawn && <button type="button" className="ghost-button" onClick={() => setShowPawn(true)} disabled={!enabled}>典当</button>}
        </div>
      </header>
      <nav aria-label="商店分类" className={styles.tabs}>
        {SECTIONS.map(name => <button type="button" key={name} aria-pressed={section === name}
          onClick={() => setSection(name)}>{name}</button>)}
      </nav>
      {!enabled && <div className={styles.note}>{disabledReason || '当前只能查看'}</div>}
      {section === '住房' ? <HousingPanel catalog={housing} player={player} sessionId={sessionId} token={token}
        enabled={enabled} onBusy={onBusy} onUpdate={onPlayerUpdate}/> : <>
        {section === '补给' && <p>本周消耗品还可买 {Math.max(0, 2 - used('consumable'))} 次，服务还可预约 {services} 次。</p>}
        {section === '备赛' && <p>三选一，效果持续到下一场正式对阵结束。本周服务剩余 {services} 次。</p>}
        {section === '训练' && <p>仅在对应训练有进步时扣除次数。本周服务剩余 {services} 次。</p>}
        {section === '社交' && <p>自费宣传影响近期热度，同期重复曝光效果递减。</p>}
        {visible.map(item => {
          const blocked = shopBlockReason(player, item, items, PRICES);
          const amount = price(item);
          const cost = shopActionCost(item.id);
          return <div key={item.id} className={styles.item}>
            <div>
              <h3>{item.name} {cost > 0 && <span>{cost} AP</span>}</h3>
              <p>{item.description}</p>
              {blocked && <div className={styles.note}>{blocked}</div>}
            </div>
            <button type="button" className="ghost-button" disabled={!enabled || !!blocked || loading}
              aria-label={item.name + (amount ? ' ' + formatMoney(amount) : '')}
              onClick={() => { setError(''); setConfirmItem(item); }}>
              {amount == null ? '已满级' : amount ? formatMoney(amount) : '解约'}
            </button>
          </div>;
        })}
      </>}
      {showPawn && <PawnConfirmModal onBusy={onBusy} sessionId={sessionId} player={player} onClose={p => { onPlayerUpdate(p); setShowPawn(false); }}/>}
      {confirmItem && <ShopConfirmModal item={confirmItem} price={price(confirmItem) ?? 0} player={player}
        busy={loading || !enabled} error={error} onConfirm={submit} onCancel={() => { if (!pending.current) setConfirmItem(undefined); }}/>}
      {receipt && <ShopResultModal {...receipt.result} prevPlayer={receipt.before}
        newPlayer={receipt.result.player} onClose={() => setReceipt(undefined)}/>}
    </div>
  );
}
