import { SHOP_ITEMS, getShopItem } from '../data/shop.js';
import type { ShopEffect } from '../data/shop.js';
import type { Buff, GameSession, Player } from '../types.js';
import {
  FEEL_CAP_DEFAULT,
  FEEL_CAP_MAX,
  PERIPHERAL_PRICES,
} from './constants.js';
import { applyMoneyDeltaToStats } from './money.js';
import { applyPublicity } from './economy.js';
import { pawnValueForGear, purchasesThisWeek, shopActionCost, shopBlockReason, shopLimit } from '../../../shared/shopRules.js';
import { clampStats } from './resolver.js';
import { clampFatigue, clampFeel, clampStress } from './utils.js';
import {
  applyAutomaticTagCleanup,
  clearBrokeTagIfFunded,
  refreshTagExpiry,
} from './tags.js';
import { assertNoActiveEventSequence } from './phase.js';

export interface ApplyShopResult {
  player: Player;
  itemName: string;
  shopNarrative?: string;
  shopNarrativePositive?: boolean;
  shopBuffLabelsAdded?: string[];
  shopBuffLabelsRemoved?: string[];
  shopTagsAdded?: string[];
  shopTagsRemoved?: string[];
}

// Retire the unlimited growth modifiers on pre-rebalance saves. Keep the item
// and its remaining service instead of charging again or resetting progress.
export function normalizeShopBonuses(player: Player): Player {
  if (!player.buffs?.some(b =>
    (b.id === 'agent-support' && b.consumeOn !== 'stress') ||
    (b.id === 'pro-gear' && (b.remainingUses > 12 || b.growthMultiplier !== 1.08)))) return player;
  return {
    ...player,
    buffs: player.buffs.map(b => {
      if (b.id === 'agent-support' && b.consumeOn !== 'stress') {
        return { ...getShopItem('hire-agent')!.effect.buffAdd!, remainingUses: Math.min(12, b.remainingUses) };
      }
      return b.id === 'pro-gear' ? { ...b, growthMultiplier: 1.08, remainingUses: Math.min(12, b.remainingUses) } : b;
    }),
  };
}

export function applyShopPurchase(session: GameSession, itemId: string): ApplyShopResult {
  if (session.status !== 'active') throw new Error('session is not active');
  assertNoActiveEventSequence(session);
  const item = getShopItem(itemId);
  if (!item) throw new Error(`未知商品: ${itemId}`);
  const player = normalizeShopBonuses(session.player);
  const round = player.round;
  const blocked = shopBlockReason(player, item, SHOP_ITEMS, PERIPHERAL_PRICES);
  if (blocked) throw new Error(blocked);
  const weeklyLimit = shopLimit(item.category);
  const purchaseCount = purchasesThisWeek(player, itemId);
  const currentYear = player.year;
  const currentWeek = player.week;

  if (itemId === 'pro-peripherals') {
    // Equipment has a known price and a one-week adjustment period. No roll
    // can permanently lower the cap or turn repeated purchases into rerolls.
    const newTier = (player.peripheralTier ?? 0) + 1;
    const price = PERIPHERAL_PRICES[newTier - 1]!;
    const newFeelCap = Math.min(FEEL_CAP_MAX, FEEL_CAP_DEFAULT + newTier * 0.5);
    let shopNarrative = `外设已升级至 ${newTier} 级，手感上限为 ${newFeelCap}。`;
    const newBuffs = [...(player.buffs ?? [])];
    if (newTier === PERIPHERAL_PRICES.length) {
      newBuffs.push({
        id: 'pro-gear', label: '顶级外设磨合', actionTag: 'ranked', growthKey: 'agility',
        growthMultiplier: 1.08, remainingUses: 12, consumeOn: 'growth',
      });
      shopNarrative += '接下来 12 次天梯敏捷收益提高 8%。';
    }
    return {
      player: {
        ...player,
        stats: applyMoneyDeltaToStats(player.stats, -price),
        feelCap: newFeelCap,
        peripheralTier: newTier,
        buffs: newBuffs,
        ownedItems: player.ownedItems?.includes(itemId) ? player.ownedItems : [...(player.ownedItems ?? []), itemId],
        shopCooldowns: { ...player.shopCooldowns, [itemId]: round + item.cooldownRounds },
      },
      itemName: item.name,
      shopNarrative,
      shopNarrativePositive: true,
    };
  }

  const { effect } = item;
  let stats = applyMoneyDeltaToStats(player.stats, -item.priceMoney);
  if (effect.constitutionDelta) {
    stats.constitution = Math.max(0, Math.min(20, stats.constitution + effect.constitutionDelta));
  }
  stats = clampStats(stats);

  const volatile = player.volatile ?? { feel: 0, tilt: 0, fatigue: 0 };
  let feel = volatile.feel;
  let tilt = volatile.tilt;
  let fatigue = volatile.fatigue;
  if (effect.fatigueDelta) fatigue = clampFatigue(fatigue + effect.fatigueDelta);
  if (effect.feelReset) feel = clampFeel(0, player.feelCap ?? FEEL_CAP_DEFAULT);
  let stress = player.stress ?? 0;
  let publicity = effect.fameDelta ?? 0;
  if (effect.stressDelta) stress = clampStress(stress + effect.stressDelta);

  let buffs = [...(player.buffs ?? [])];
  if (effect.buffRemoveId) buffs = buffs.filter((b) => b.id !== effect.buffRemoveId);
  if (effect.buffAdd) {
    buffs = buffs.filter((b) => b.id !== effect.buffAdd!.id);
    buffs.push({ ...effect.buffAdd });
  }

  let tags = [...player.tags];
  if (effect.tagRemove) tags = tags.filter((t) => t !== effect.tagRemove);
  if (effect.tagRemoveAny?.length) {
    const remove = new Set(effect.tagRemoveAny);
    tags = tags.filter((t) => !remove.has(t));
  }
  if (effect.tagAdd && !tags.includes(effect.tagAdd)) tags.push(effect.tagAdd);

  const nextShopCooldowns = { ...(player.shopCooldowns ?? {}) };
  if (item.cooldownRounds > 0) nextShopCooldowns[itemId] = round + item.cooldownRounds;
  const nextWeeklyShopPurchases = { ...(player.weeklyShopPurchases ?? {}) };
  if (weeklyLimit !== undefined) {
    nextWeeklyShopPurchases[itemId] = { year: currentYear, week: currentWeek, count: purchaseCount + 1 };
  }

  let shopNarrative: string | undefined;
  let negativeEffect: ShopEffect | undefined;
  if (item.negativeEvents) {
    for (const neg of item.negativeEvents) {
      if (Math.random() < neg.chance) {
        negativeEffect = neg.effect;
        if (neg.effect.moneyDelta) stats = clampStats(applyMoneyDeltaToStats(stats, neg.effect.moneyDelta));
        if (neg.effect.stressDelta) stress = clampStress(stress + neg.effect.stressDelta);
        if (neg.effect.fatigueDelta) fatigue = clampFatigue(fatigue + neg.effect.fatigueDelta);
        publicity += neg.effect.fameDelta ?? 0;
        if (neg.effect.feelReset) feel = clampFeel(0, player.feelCap ?? FEEL_CAP_DEFAULT);
        if (neg.effect.buffRemoveId) buffs = buffs.filter((b) => b.id !== neg.effect.buffRemoveId);
        if (neg.effect.buffAdd) {
          buffs = buffs.filter((b) => b.id !== neg.effect.buffAdd!.id);
          buffs.push({ ...neg.effect.buffAdd });
        }
        if (neg.effect.tagAdd && !tags.includes(neg.effect.tagAdd)) tags.push(neg.effect.tagAdd);
        if (neg.effect.tagRemove) tags = tags.filter((t) => t !== neg.effect.tagRemove);
        shopNarrative = neg.narrative;
        break;
      }
    }
  }

  let tagExpiry = refreshTagExpiry(
    tags,
    player.tagExpiry ?? {},
    round,
    [effect.tagAdd, negativeEffect?.tagAdd]
      .filter((tag): tag is string => Boolean(tag)),
  );

  let nextPlayer: Player = {
    ...player,
    stats,
    volatile: { feel, tilt, fatigue },
    buffs,
    stress,
    actionPoints: player.actionPoints - shopActionCost(itemId),
    tags,
    tagExpiry,
    shopCooldowns: nextShopCooldowns,
    weeklyShopPurchases: nextWeeklyShopPurchases,
    ownedItems: item.category === 'equipment' && !(player.ownedItems ?? []).includes(itemId)
      ? [...(player.ownedItems ?? []), itemId]
      : player.ownedItems,
  };
  if (publicity) nextPlayer = applyPublicity(nextPlayer, publicity);
  const shopTagsRemoved: string[] = [
    ...(effect.tagRemove ? [effect.tagRemove] : []),
    ...(effect.tagRemoveAny ?? []).filter((tag) => player.tags.includes(tag)),
  ];
  nextPlayer = applyAutomaticTagCleanup(nextPlayer, shopTagsRemoved);
  tagExpiry = nextPlayer.tagExpiry ?? tagExpiry;

  return {
    player: nextPlayer,
    itemName: item.name,
    shopNarrative:
      shopNarrative
      ?? (itemId === 'hire-agent'
        ? '已签约商务代理。合作期内品牌报价提高 10%，代理会分担接下来 12 次压力。'
        : itemId === 'fire-agent'
          ? '已结束商务代理合约。'
          : undefined),
    shopNarrativePositive:
      shopNarrative ? false : (itemId === 'hire-agent' || itemId === 'fire-agent' ? true : undefined),
    shopBuffLabelsAdded: [
      ...(effect.buffAdd ? [effect.buffAdd.label] : []),
      ...(negativeEffect?.buffAdd ? [negativeEffect.buffAdd.label] : []),
    ].length > 0
      ? [
          ...(effect.buffAdd ? [effect.buffAdd.label] : []),
          ...(negativeEffect?.buffAdd ? [negativeEffect.buffAdd.label] : []),
        ]
      : undefined,
    shopBuffLabelsRemoved: effect.buffRemoveId
      ? (player.buffs ?? []).filter((b) => b.id === effect.buffRemoveId).map((b) => b.label)
      : undefined,
    shopTagsAdded: [
      ...(effect.tagAdd ? [effect.tagAdd] : []),
      ...(negativeEffect?.tagAdd ? [negativeEffect.tagAdd] : []),
    ].length > 0
      ? [
          ...(effect.tagAdd ? [effect.tagAdd] : []),
          ...(negativeEffect?.tagAdd ? [negativeEffect.tagAdd] : []),
        ]
      : undefined,
    shopTagsRemoved: shopTagsRemoved.length > 0 ? shopTagsRemoved : undefined,
  };
}

export function pawnItem(
  player: Player,
  itemId: string,
): { success: boolean; message?: string; pawnValue?: number; player?: Player } {
  if (!player.ownedItems.includes(itemId)) {
    return { success: false, message: '未拥有该装备，无法典当' };
  }
  if ((player.pawnedItemIds ?? []).includes(itemId)) {
    return { success: false, message: '该装备已经典当过了' };
  }
  if (itemId !== 'ergo-chair' && itemId !== 'pro-peripherals') {
    return { success: false, message: '只有装备类物品可以典当' };
  }

  let pawnValue: number;
  let nextPlayer: Player;

  if (itemId === 'ergo-chair') {
    pawnValue = Math.floor(35 * 0.6);
    const newStats = applyMoneyDeltaToStats(player.stats, pawnValue);
    nextPlayer = {
      ...player,
      stats: newStats,
      buffs: (player.buffs ?? []).filter((b) => b.id !== 'ergo-recovery'),
      ownedItems: player.ownedItems.filter((id) => id !== itemId),
      pawnedItemIds: [...(player.pawnedItemIds ?? []), itemId],
    };
  } else {
    const tier = player.peripheralTier ?? 0;
    if (tier <= 0) {
      return { success: false, message: '当前没有可典当的外设升级' };
    }
    pawnValue = pawnValueForGear(tier, PERIPHERAL_PRICES);
    const newFeelCap = FEEL_CAP_DEFAULT;
    const newStats = clampStats({
      ...applyMoneyDeltaToStats(player.stats, pawnValue),
    });
    nextPlayer = {
      ...player,
      stats: newStats,
      peripheralTier: 0,
      feelCap: newFeelCap,
      volatile: {
        ...(player.volatile ?? { feel: 0, tilt: 0, fatigue: 0 }),
        feel: clampFeel(player.volatile?.feel ?? 0, newFeelCap),
      },
      buffs: (player.buffs ?? []).filter((b) => b.id !== 'pro-gear'),
      ownedItems: player.ownedItems.filter((id) => id !== itemId),
      pawnedItemIds: [...(player.pawnedItemIds ?? []), itemId],
    };
  }

  clearBrokeTagIfFunded(nextPlayer);
  return { success: true, pawnValue: nextPlayer.stats.money - player.stats.money, player: nextPlayer };
}
