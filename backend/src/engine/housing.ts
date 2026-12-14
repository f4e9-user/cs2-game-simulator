import {
  DEFAULT_HOUSING_CITY_ID,
  HOME_FACILITY_DEFINITIONS,
  HOUSING_CITY_PROFILES,
  HOUSING_TIERS,
  WEEKLY_LIVING_EXPENSE,
  getHousingCityProfile,
  getHomeFacility,
  getHousingTier,
} from '../data/housing.js';
import type { HomeAssetState, HomeAssetActionId, HomeFacilityId, HousingCityId, HousingTierId, Player } from '../types.js';
import {
  FACILITY_KEYS, RENOVATION_LIMIT, homeTerms,
  housingMoveCost, housingWeeklyCost, residenceTier,
} from '../../../shared/housingPricing.js';
import { formatMoney } from '../../../shared/currency.js';
import { MONEY_MAX } from './constants.js';
import { applyMoneyTransaction, roundMoney } from './money.js';
import { clearBrokeTagIfFunded } from './tags.js';
import { awayTournamentTravelContext, tournamentTravelEventTags, type TournamentTravelContext } from './travel.js';
import { clampFatigue, clampStress } from './utils.js';

export interface ApplyHousingChangeResult {
  success: boolean;
  message: string;
  player?: Player;
}

interface HousingVolatility {
  label: string;
  fatigueDelta: number;
  stressDelta: number;
  moneyDelta?: number;
}

const HOUSING_VOLATILITY: Partial<Record<HousingTierId, { chance: number; events: HousingVolatility[] }>> = {
  'shared-housing': {
    chance: 0.35,
    events: [
      { label: '室友通宵连麦，睡眠被打断', fatigueDelta: 6, stressDelta: 4 },
      { label: '楼道半夜吵到停不下来', fatigueDelta: 4, stressDelta: 5 },
      { label: '公共设备临时维修', fatigueDelta: 2, stressDelta: 3, moneyDelta: -1 },
    ],
  },
  'basic-rental': {
    chance: 0.2,
    events: [
      { label: '楼上装修，休息质量下降', fatigueDelta: 3, stressDelta: 3 },
      { label: '网络不稳，训练节奏被打断', fatigueDelta: 2, stressDelta: 4 },
    ],
  },
};

function resolveHousingCity(player: Player): HousingCityId {
  return player.housing?.cityId ?? DEFAULT_HOUSING_CITY_ID;
}

function resolveCityProfile(player: Player) {
  return getHousingCityProfile(resolveHousingCity(player));
}

function travelRecoveryProfile(ctx: TournamentTravelContext): { fatigueRecovery: number; stressRecovery: number; benefitScale: number } {
  if (ctx.distance === 'same-region') {
    return { fatigueRecovery: 1, stressRecovery: 1, benefitScale: 0.5 };
  }
  return { fatigueRecovery: 1, stressRecovery: 0, benefitScale: 0 };
}

function ensureHousingAssets(player: Player): HomeAssetState | undefined {
  if (player.housing?.tier !== 'owned-home') return undefined;
  const current = player.housing.assets;
  // Choices only shallow-copy the player. Never settle debt on the input snapshot.
  player.housing = {
    ...player.housing,
    assets: current ? { ...current, facilities: { ...current.facilities } } : defaultHomeAssets(),
  };
  return player.housing.assets;
}

export function effectiveHousingCost(tierId: HousingTierId, cityId?: HousingCityId): number {
  const tier = getHousingTier(tierId);
  if (!tier) throw new Error(`unknown housing tier: ${tierId}`);
  const city = getHousingCityProfile(cityId);
  return housingWeeklyCost(tier, city);
}

export function effectiveMoveCost(tierId: HousingTierId, cityId?: HousingCityId): number {
  const tier = getHousingTier(tierId);
  if (!tier) throw new Error(`unknown housing tier: ${tierId}`);
  const city = getHousingCityProfile(cityId);
  return housingMoveCost(tier, city);
}

export function effectiveHousingEventWeightMultiplier(player: Player): number {
  return resolveCityProfile(player).eventWeightMultiplier;
}

export function housingEventTags(player: Player): string[] {
  const tier = residenceTier(player.housing);
  const travel = awayTournamentTravelContext(player);
  const tags = travel ? tournamentTravelEventTags(travel) : [];
  if (tier === 'shared-housing') tags.push('housing-low', 'housing-unstable');
  else if (tier === 'basic-rental') tags.push('housing-mid', 'housing-unstable');
  else tags.push('housing-stable');
  if (tier === 'owned-home') tags.push('housing-home');
  if (player.housing?.tier === 'owned-home') {
    const assets = player.housing.assets;
    tags.push('housing-asset');
    if (assets?.rentalActive) tags.push('housing-rented-out');
    if ((assets?.mortgagePrincipal ?? 0) > 0) tags.push('housing-mortgaged');
  }
  tags.push(`housing-city-${resolveHousingCity(player)}`);
  return tags;
}

function defaultHomeAssets(): HomeAssetState {
  return {
    facilities: {
      trainingRoom: 0,
      reviewRoom: 0,
      restRoom: 0,
    },
    renovationLevel: 0,
  };
}

function clearHomeTraining(player: Player): void {
  player.buffs = player.buffs.filter(b => b.id !== 'home-aim' && b.id !== 'home-review');
}

function prepareHomeTraining(player: Player, facilities: HomeAssetState['facilities']): void {
  if (facilities.trainingRoom) player.buffs.push({
    id: 'home-aim', label: '家用训练室', actionTag: 'ranked', growthKey: 'agility',
    growthMultiplier: 1.08, remainingUses: 2, consumeOn: 'growth',
  });
  if (facilities.reviewRoom) player.buffs.push({
    id: 'home-review', label: '家用复盘室', actionTag: 'training', growthKey: 'intelligence',
    growthMultiplier: 1.08, remainingUses: 2, consumeOn: 'growth',
  });
}

export function processLivingEconomy(
  player: Player,
  effects?: string[],
  options?: { rng?: () => number },
): void {
  const housing = player.housing ?? { tier: 'shared-housing' as const, movedAtRound: player.round ?? 0 };
  const tier = getHousingTier(residenceTier(housing));
  if (!tier) throw new Error(`unknown housing tier: ${housing.tier}`);
  const city = resolveCityProfile(player);
  const travel = awayTournamentTravelContext(player);
  const travelProfile = travel ? travelRecoveryProfile(travel) : null;
  const initialMoney = player.stats.money;
  if (!player.housing) player.housing = housing;
  const assets = ensureHousingAssets(player);
  const terms = homeTerms(assets, city);
  const rental = !!assets?.rentalActive;
  const rate = rental ? terms.rent : 0;
  // Rent is paid even on away fixtures. Settle before bills for cash-starved
  // players, then credit any amount initially blocked by the balance cap.
  let rent = rate ? applyMoneyTransaction(player, rate) : 0;
  const living = travel ? 0 : Math.abs(applyMoneyTransaction(player, -WEEKLY_LIVING_EXPENSE));
  // Club trips are covered by the club. Amateur bookings have already
  // reserved the team's entire stay. Neither is a personal hotel charge.
  const due = travel ? 0 : effectiveHousingCost(tier.id, housing.cityId);
  const accommodation = Math.abs(applyMoneyTransaction(player, -due));
  if (living) effects?.push(`生活费支出 ${formatMoney(-living)}`);
  if (accommodation) effects?.push(`住宿支出：${tier.name} ${formatMoney(-accommodation)}（${city.name}）`);
  const covered = accommodation === due;
  if (!covered && (tier.fatigueRecovery || tier.stressRecovery)) {
    effects?.push('住宿费用不足，本周没有额外恢复。');
  }
  const baseFatigueRecovery = covered ? travelProfile?.fatigueRecovery ?? tier.fatigueRecovery : 0;
  const baseStressRecovery = covered ? travelProfile?.stressRecovery ?? tier.stressRecovery : 0;
  let fatigueRecovery = baseFatigueRecovery;
  let stressRecovery = baseStressRecovery;
  let repayment = 0;
  let maintenance = 0;
  if (assets) {
    clearHomeTraining(player);
    if (terms.repayment > 0) {
      repayment = Math.abs(applyMoneyTransaction(player, -terms.repayment));
      assets.mortgagePrincipal = terms.principal - repayment;
      if (repayment > 0) effects?.push(`房产抵押还款 ${formatMoney(-repayment)}`);
      if (repayment < terms.repayment) {
        effects?.push(`资金不足，房产抵押本周少还 ${formatMoney(terms.repayment - repayment)}，剩余本金 ${formatMoney(assets.mortgagePrincipal)}`);
      } else if (!assets.mortgagePrincipal) {
        effects?.push('房产抵押已还清');
      }
    }
    if (rental) {
      if (rent < rate) rent += applyMoneyTransaction(player, rate - rent);
      assets.rentalCollected = (assets.rentalCollected ?? 0) + rent;
      const limit = rent < rate ? '（受资金上限影响）' : '';
      effects?.push(`房产出租收入 +${formatMoney(rent)}${limit}`);
    } else {
      const upkeep = HOME_FACILITY_DEFINITIONS.reduce((sum, f) =>
        sum + f.weeklyUpkeep * assets.facilities[FACILITY_KEYS[f.id]], 0) + terms.level;
      maintenance = upkeep ? Math.abs(applyMoneyTransaction(player, -upkeep)) : 0;
      if (maintenance) effects?.push(`房产设施维护 ${formatMoney(-maintenance)}`);
      if (maintenance === upkeep && covered) {
        const scale = travelProfile?.benefitScale ?? 1;
        for (const f of HOME_FACILITY_DEFINITIONS) {
          const level = assets.facilities[FACILITY_KEYS[f.id]];
          fatigueRecovery += f.fatigueRecovery * level * scale;
          stressRecovery += f.stressRecovery * level * scale;
        }
        stressRecovery += terms.level * scale;
        if (!travel) prepareHomeTraining(player, assets.facilities);
      } else if (upkeep) {
        effects?.push('维护费用未结清，房产设施本周暂停。');
      }
    }
  }
  if (travel) {
    const note = !assets || rental ? '使用临时驻地恢复'
      : travel.distance === 'cross-region' ? '自住房设施恢复暂停' : '自住房设施恢复减半';
    effects?.push(`赛事驻地调整：${travel.tournamentName}，${note}`);
  }
  if (fatigueRecovery > 0 || stressRecovery > 0) {
    const fatigueBefore = player.volatile?.fatigue ?? 0;
    const stressBefore = player.stress ?? 0;
    player.volatile = {
      ...(player.volatile ?? { feel: 0, tilt: 0, fatigue: 0 }),
      fatigue: clampFatigue(fatigueBefore - fatigueRecovery),
    };
    player.stress = clampStress(stressBefore - stressRecovery);
    // Attribute only the remaining recovery to facilities, after rounding and caps.
    const fatigueAfterBase = clampFatigue(fatigueBefore - baseFatigueRecovery);
    const stressAfterBase = clampStress(stressBefore - baseStressRecovery);
    const reportRecovery = (label: string, fatigue: number, stress: number) => {
      const recovered = [fatigue > 0 && `疲劳 -${fatigue}`, stress > 0 && `压力 -${stress}`].filter(Boolean);
      if (recovered.length) effects?.push(`${label}：${recovered.join('，')}`);
    };
    reportRecovery(travel ? '临时驻地恢复' : '住宿恢复', fatigueBefore - fatigueAfterBase, stressBefore - stressAfterBase);
    reportRecovery('房产设施加成', fatigueAfterBase - player.volatile.fatigue, stressAfterBase - player.stress);
  }
  if (travel) {
    const nextTags = new Set(player.tags ?? []);
    const nextExpiry = { ...(player.tagExpiry ?? {}) };
    for (const tag of tournamentTravelEventTags(travel)) {
      nextTags.add(tag);
      nextExpiry[tag] = Math.max(nextExpiry[tag] ?? 0, (player.round ?? 0) + 2);
    }
    player.tags = [...nextTags];
    player.tagExpiry = nextExpiry;
  }

  const volatility = HOUSING_VOLATILITY[tier.id];
  const rng = options?.rng ?? Math.random;
  if (!travel && volatility && rng() < volatility.chance) {
    const picked = volatility.events[Math.floor(rng() * volatility.events.length)] ?? volatility.events[0]!;
    const fatigueBefore = player.volatile?.fatigue ?? 0;
    const stressBefore = player.stress ?? 0;
    player.volatile = {
      ...(player.volatile ?? { feel: 0, tilt: 0, fatigue: 0 }),
      fatigue: clampFatigue(fatigueBefore + picked.fatigueDelta),
    };
    player.stress = clampStress(stressBefore + picked.stressDelta);
    const money = picked.moneyDelta ? applyMoneyTransaction(player, picked.moneyDelta) : 0;
    maintenance -= money;
    const changes = [
      player.volatile.fatigue > fatigueBefore && `疲劳 +${player.volatile.fatigue - fatigueBefore}`,
      player.stress > stressBefore && `压力 +${player.stress - stressBefore}`,
      money !== 0 && `资金 ${formatMoney(money)}`,
    ].filter(Boolean);
    if (changes.length) effects?.push(`住宿波动：${picked.label}（${changes.join('，')}）`);
  }
  player.housing = { ...player.housing, lastCost: { round: player.round, net: roundMoney(player.stats.money - initialMoney), rent } };
  if (assets && rental) {
    assets.lastRental = {
      round: player.round, rent, living, accommodation, maintenance, repayment,
      net: roundMoney(player.stats.money - initialMoney), travel: !!travel,
    };
    clearBrokeTagIfFunded(player);
  }
}

export function applyHomeAssetAction(player: Player, actionId: HomeAssetActionId): ApplyHousingChangeResult {
  if (player.housing?.tier !== 'owned-home') {
    return { success: false, message: '只有自有房产才能操作长期资产' };
  }
  const assets = ensureHousingAssets(player) ?? defaultHomeAssets();
  const city = resolveCityProfile(player);
  const tierName = getHousingTier('owned-home')?.name ?? '自有房产';
  const terms = homeTerms(assets, city);

  if (actionId === 'rent-out') {
    if (assets.rentalActive) return { success: false, message: '房产已经处于出租状态' };
    assets.rentalActive = true;
    assets.rentalResidence = 'shared-housing';
    clearHomeTraining(player);
    player.housing = { ...player.housing, assets };
    return { success: true, message: `已开始出租，每周收取 ${formatMoney(terms.rent)}。暂住合租房，可另选住处。`, player };
  }

  if (actionId === 'stop-rental') {
    if (!assets.rentalActive) return { success: false, message: '房产当前未出租' };
    assets.rentalActive = false;
    delete assets.rentalResidence;
    player.housing = { ...player.housing, assets };
    return { success: true, message: '已停租并搬回自住房', player };
  }

  if (actionId === 'mortgage') {
    if ((assets.mortgagePrincipal ?? 0) > 0) return { success: false, message: '房产已经抵押' };
    const mortgageValue = terms.mortgage;
    if (player.stats.money + mortgageValue > MONEY_MAX) {
      return { success: false, message: '抵押款会超过资金上限，请先留出收款空间' };
    }
    assets.mortgagePrincipal = mortgageValue;
    const credited = applyMoneyTransaction(player, mortgageValue);
    clearBrokeTagIfFunded(player);
    player.housing = { ...player.housing, assets };
    return { success: true, message: `已抵押${tierName}，到账 +${formatMoney(credited)}`, player };
  }

  if (actionId === 'renovate') {
    if (terms.level >= RENOVATION_LIMIT) return { success: false, message: '装修已满级' };
    const cost = terms.renovation;
    if (player.stats.money < cost) return { success: false, message: `资金不足，装修需要 ${formatMoney(cost)}` };
    applyMoneyTransaction(player, -cost);
    assets.renovationLevel += 1;
    player.housing = { ...player.housing, assets };
    return { success: true, message: `已完成装修，花费 ${formatMoney(-cost)}`, player };
  }

  if (actionId === 'sell') {
    const { saleValue, principal: mortgagePrincipal, proceeds: netProceeds } = terms;
    if (player.stats.money + netProceeds < 0) {
      return { success: false, message: `资金不足，出售房产需补足 ${formatMoney(-netProceeds)} 以清偿抵押` };
    }
    // Settle the debt before applying the balance cap to the remaining proceeds.
    const credited = applyMoneyTransaction(player, netProceeds);
    clearBrokeTagIfFunded(player);
    clearHomeTraining(player);
    player.housing = {
      tier: assets.rentalActive ? residenceTier(player.housing) : 'basic-rental',
      movedAtRound: player.round ?? 0,
      cityId: player.housing.cityId ?? DEFAULT_HOUSING_CITY_ID,
    };
    const balanceLimitNotice = credited < netProceeds ? '（受资金上限影响）' : '';
    return {
      success: true,
      message: `已出售${tierName}，售价 ${formatMoney(saleValue)}，清偿抵押 ${formatMoney(mortgagePrincipal)}，净入账 ${credited >= 0 ? '+' : ''}${formatMoney(credited)}${balanceLimitNotice}`,
      player,
    };
  }

  return { success: false, message: '未知长期资产操作' };
}

export function applyHomeFacilityUpgrade(player: Player, facilityId: HomeFacilityId): ApplyHousingChangeResult {
  if (player.housing?.tier !== 'owned-home') {
    return { success: false, message: '只有自有房产才能升级附属功能' };
  }
  const facility = getHomeFacility(facilityId);
  if (!facility) {
    return { success: false, message: '未知房产设施' };
  }
  const assets = ensureHousingAssets(player) ?? defaultHomeAssets();
  if (assets.rentalActive) return { success: false, message: '出租期间不能建设自用设施' };
  const current = assets.facilities[FACILITY_KEYS[facilityId]];
  if (current >= facility.maxLevel) {
    return { success: false, message: `${facility.name}已满级` };
  }
  if (player.stats.money < facility.upgradeCost) {
    return { success: false, message: `资金不足，升级${facility.name}需要 ${formatMoney(facility.upgradeCost)}` };
  }

  applyMoneyTransaction(player, -facility.upgradeCost);
  assets.facilities[FACILITY_KEYS[facilityId]] = current + 1;
  player.housing = {
    ...player.housing,
    assets,
  };

  return {
    success: true,
    message: `已升级${facility.name}，花费 ${formatMoney(-facility.upgradeCost)}`,
    player,
  };
}

export function applyHousingChange(player: Player, targetTierId: HousingTierId): ApplyHousingChangeResult {
  const currentHousing = player.housing ?? { tier: 'shared-housing' as const, movedAtRound: player.round ?? 0 };
  if (residenceTier(currentHousing) === targetTierId) {
    return { success: false, message: '已经住在该档位' };
  }

  const target = getHousingTier(targetTierId);
  if (!target) {
    return { success: false, message: '未知住宿档位' };
  }
  const owns = currentHousing.tier === 'owned-home';
  if (owns && targetTierId === 'owned-home') return applyHomeAssetAction(player, 'stop-rental');
  if (owns && !currentHousing.assets?.rentalActive) {
    return { success: false, message: '请先出租或出售自住房，再选择其他住处。抵押余额会保留至还清。' };
  }
  const moveCost = effectiveMoveCost(targetTierId, currentHousing.cityId);
  if (player.stats.money < moveCost) {
    return { success: false, message: `资金不足，搬家需要 ${formatMoney(moveCost)}` };
  }
  applyMoneyTransaction(player, -moveCost);
  const assets = targetTierId === 'owned-home'
    ? { ...defaultHomeAssets(), purchasePrice: moveCost }
    : owns && currentHousing.assets
      ? { ...currentHousing.assets, rentalResidence: targetTierId }
      : undefined;
  player.housing = {
    tier: owns ? 'owned-home' : target.id,
    movedAtRound: player.round ?? 0,
    cityId: currentHousing.cityId ?? DEFAULT_HOUSING_CITY_ID,
    assets,
  };
  return {
    success: true,
    message: `已搬入${target.name}，搬家成本 ${formatMoney(-moveCost)}`,
    player,
  };
}

export { HOUSING_TIERS, WEEKLY_LIVING_EXPENSE, HOME_FACILITY_DEFINITIONS, HOUSING_CITY_PROFILES };
