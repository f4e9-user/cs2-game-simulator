'use client';

import { useEffect } from 'react';
import { shopActionCost } from '../../../shared/shopRules';
import { formatMoney, formatTag } from '@/lib/format';
import type { Player, ShopItem, ShopNegativeEvent } from '@/lib/types';

interface Props {
  item: ShopItem;
  price: number;
  player: Player;
  busy: boolean;
  error?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

interface EffectChip {
  label: string;
  variant: 'up' | 'down' | 'neu' | 'buff';
}

function parseEffectChips(item: ShopItem): EffectChip[] {
  const e = item.effect;
  if (!e) return [];

  const chips: EffectChip[] = [];
  const ap = shopActionCost(item.id);
  if (ap) chips.push({ label: `消耗 ${ap} AP`, variant: 'neu' });

  if (e.fatigueDelta !== undefined) {
    const v = Math.round(e.fatigueDelta);
    const sign = v >= 0 ? '+' : '';
    // fatigue up = bad (down), fatigue down = good (up)
    const variant = e.fatigueDelta > 0 ? 'down' : e.fatigueDelta < 0 ? 'up' : 'neu';
    chips.push({ label: `疲劳 ${sign}${v}`, variant });
  }

  if (e.stressDelta !== undefined) {
    const v = Math.round(e.stressDelta);
    const sign = v >= 0 ? '+' : '';
    // stress up = bad (down), stress down = good (up)
    const variant = e.stressDelta > 0 ? 'down' : e.stressDelta < 0 ? 'up' : 'neu';
    chips.push({ label: `压力 ${sign}${v}`, variant });
  }

  if (e.fameDelta !== undefined) {
    const v = Math.round(e.fameDelta);
    const sign = v >= 0 ? '+' : '';
    // fame up = good (up), fame down = bad (down)
    const variant = e.fameDelta > 0 ? 'up' : e.fameDelta < 0 ? 'down' : 'neu';
    chips.push({ label: `热度最多 ${sign}${v}`, variant });
  }

  if (e.constitutionDelta !== undefined) {
    const v = Math.round(e.constitutionDelta);
    const sign = v >= 0 ? '+' : '';
    // constitution up = good (up), down = bad (down)
    const variant = e.constitutionDelta > 0 ? 'up' : e.constitutionDelta < 0 ? 'down' : 'neu';
    chips.push({ label: `体能 ${sign}${v}`, variant });
  }

  if (e.mentalityDelta !== undefined) {
    const v = Math.round(e.mentalityDelta);
    const sign = v >= 0 ? '+' : '';
    const variant = e.mentalityDelta > 0 ? 'up' : e.mentalityDelta < 0 ? 'down' : 'neu';
    chips.push({ label: `心态 ${sign}${v}`, variant });
  }

  if (e.moneyDelta !== undefined) {
    const v = Math.round(e.moneyDelta);
    const sign = v >= 0 ? '+' : '';
    const variant = e.moneyDelta > 0 ? 'up' : e.moneyDelta < 0 ? 'down' : 'neu';
    chips.push({ label: `资金 ${sign}${formatMoney(v)}`, variant });
  }

  if (e.feelReset) {
    chips.push({ label: '手感归零', variant: 'neu' });
  }

  if (e.buffAdd) {
    chips.push({ label: `${e.buffAdd.label} · ${e.buffAdd.remainingUses} 次`, variant: 'buff' });
  }

  if (e.buffRemoveId) {
    chips.push({ label: '移除增益', variant: 'neu' });
  }

  if (e.tagAdd) {
    chips.push({ label: `获得 ${formatTag(e.tagAdd)}`, variant: 'neu' });
  }

  if (e.tagRemove) {
    chips.push({ label: `移除 ${formatTag(e.tagRemove)}`, variant: 'neu' });
  }

  return chips;
}

export function ShopConfirmModal({ item, price, player, busy, error, onConfirm, onCancel }: Props) {
  const effectChips = parseEffectChips(item);
  const negativeEvents = item.negativeEvents ?? [];

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
        return;
      }
      if (e.key !== 'Enter' || busy || e.repeat || (e.target instanceof HTMLElement && e.target.closest('.modal button'))) return;
      e.preventDefault();
      onConfirm();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel, onConfirm, busy]);

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={"确认购买" + item.name} onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }}>
        <div style={{
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          color: 'var(--fg-2)',
          marginBottom: 4,
        }}>
          预计余额 {formatMoney(player.stats.money - price)}
          {shopActionCost(item.id) > 0 && <> · 剩余 {player.actionPoints - shopActionCost(item.id)} AP</>}
          {item.cooldownRounds > 0 && <> · 冷却 {item.cooldownRounds} 周</>}
        </div>
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          marginBottom: 12,
        }}>
          <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--fg)' }}>
            确认购买 {item.name}
          </div>
          <span className="badge accent" style={{ fontSize: 14, fontWeight: 700, flexShrink: 0 }}>
            {formatMoney(price)}
          </span>
        </div>

        <div style={{
          fontSize: 14,
          color: 'var(--fg-2)',
          lineHeight: 1.6,
          marginBottom: 16,
        }}>
          {item.description}
        </div>

        {effectChips.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <div style={{
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
              color: 'var(--fg-2)',
              marginBottom: 8,
            }}>
              效果预览
            </div>
            <div className="chips-row">
              {effectChips.map((chip, i) => (
                <span
                  key={i}
                  className={`chip chip-${chip.variant}`}
                >
                  {chip.label}
                </span>
              ))}
            </div>
          </div>
        )}

        {negativeEvents.length > 0 && (
          <div style={{
            background: 'rgba(210, 153, 34, 0.08)',
            border: '1px solid rgba(210, 153, 34, 0.25)',
            borderRadius: 8,
            padding: '12px 14px',
            marginBottom: 16,
          }}>
            <div style={{
              fontSize: 13,
              fontWeight: 700,
              color: 'var(--warn)',
              marginBottom: 8,
            }}>
              ⚠ 可能发生的意外
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {negativeEvents.map((ev: ShopNegativeEvent, i: number) => (
                <div
                  key={i}
                  style={{
                    fontSize: 13,
                    color: 'var(--fg-2)',
                    lineHeight: 1.5,
                  }}
                >
                  <span style={{
                    display: 'inline-block',
                    fontSize: 11,
                    fontWeight: 700,
                    color: 'var(--warn)',
                    background: 'rgba(210, 153, 34, 0.15)',
                    padding: '1px 6px',
                    borderRadius: 3,
                    marginRight: 6,
                  }}>
                    {Math.round(ev.chance * negativeEvents.slice(0, i).reduce((p, event) => p * (1 - event.chance), 1) * 100)}% 概率
                  </span>
                  {ev.narrative}
                </div>
              ))}
            </div>
          </div>
        )}

        {error && <div role="alert" style={{ color: 'var(--danger)', marginBottom: 10 }}>{error}</div>}
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="ghost-button"
            onClick={onCancel}
            style={{ flex: 1 }}
          >
            取消
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={busy}
            onClick={onConfirm}
            style={{ flex: 2 }}
          >
            {busy ? '处理中…' : '确认购买'}
          </button>
        </div>
      </div>
    </div>
  );
}
