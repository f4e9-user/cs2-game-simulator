import type { Player, Stage } from './game.js';

type SaleItem = {
  id: string;
  category: 'consumable' | 'service' | 'equipment' | 'social';
  priceMoney: number;
  requireStage?: Stage[];
  requireFame?: number;
  effect?: { buffAdd?: { id: string } };
};

const RECOVERY_TAGS = [
  'opening-mental-scar', 'opening-physical-debt', 'opening-tactical-gap', 'opening-mechanical-gap',
];
const UNAVAILABLE_DURING_TOURNAMENT = ['team-dinner', 'fan-meetup', 'short-trip', 'pr-interview'];

export function shopActionCost(id: string): number {
  switch (id) {
    case 'fan-meetup':
    case 'pr-interview': return 20;
    case 'short-trip': return 40;
    case 'mental-rehearsal':
    case 'series-recovery':
    case 'match-analysis': return 15;
    default: return 0;
  }
}

export function purchasesThisWeek(player: Player, id: string): number {
  const record = player.weeklyShopPurchases?.[id];
  return record?.year === player.year && record.week === player.week ? record.count : 0;
}

export function shopLimit(category: SaleItem['category']): number | undefined {
  return category === 'consumable' ? 2 : category === 'service' ? 1 : undefined;
}

export function shopBlockReason(
  player: Player,
  item: SaleItem,
  catalog: SaleItem[],
  peripheralPrices: readonly number[],
): string | undefined {
  const { id } = item;
  if (player.restRounds > 0) return '休养期间不能购买商店物品';
  if (player.pawnedItemIds?.includes(id)) return '该装备已永久典当，无法重新购买';
  if (id === 'pro-peripherals' && (player.peripheralTier ?? 0) >= peripheralPrices.length) return '外设已满级';
  if (item.category === 'equipment' && id !== 'pro-peripherals' && player.ownedItems?.includes(id)) return '已经拥有该装备';
  if (item.requireStage && !item.requireStage.includes(player.stage)) return '当前阶段不可用';
  if (item.requireFame !== undefined && player.fame < item.requireFame) return `竞技声望达到 ${item.requireFame} 时可用`;
  if (id === 'foundation-rehab' && !player.tags.some(t => RECOVERY_TAGS.includes(t))) return '仅限存在开局负面溢出恢复标签时购买';
  if (id === 'hire-agent' && player.tags.includes('has-agent')) return '已签约商务代理';
  if (id === 'fire-agent' && !player.tags.includes('has-agent')) return '当前没有商务代理';
  if (player.pendingMatch && UNAVAILABLE_DURING_TOURNAMENT.includes(id)) return '赛事进行中，暂不可安排';
  const remaining = (player.shopCooldowns?.[id] ?? 0) - player.round;
  if (remaining > 0) return `商品冷却中，还需 ${remaining} 回合`;
  const limit = shopLimit(item.category);
  if (limit) {
    const count = catalog.filter(other => other.category === item.category)
      .reduce((sum, other) => sum + purchasesThisWeek(player, other.id), 0);
    if (count >= limit) return `本周购买次数已达上限（${count}/${limit}）`;
  }
  const buff = item.effect?.buffAdd;
  if (buff && player.buffs.some(b => b.id === buff.id && b.remainingUses > 0)) {
    return buff.id === 'series-preparation' ? '已有赛前安排，比赛后可再选' : '同类效果仍生效';
  }
  const ap = shopActionCost(id);
  if (ap > player.actionPoints) return `本周还需要 ${ap - player.actionPoints} AP`;
  const price = id === 'pro-peripherals' ? peripheralPrices[player.peripheralTier ?? 0]! : item.priceMoney;
  if (player.stats.money < price) return '资金不足';
}

export function pawnValueForGear(tier: number, prices: readonly number[]): number {
  return Math.floor(prices.slice(0, tier).reduce((sum, cost) => sum + cost, 0) / 2);
}
