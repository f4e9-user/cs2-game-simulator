import { formatMoney } from '../../../../shared/currency.js';
import { describe, expect, it } from 'vitest';
import { getEventById } from '../../data/events/index.js';
import { initPlayer } from '../player.js';
import { MONEY_MAX } from '../constants.js';
import {
  applyHomeFacilityUpgrade,
  applyHomeAssetAction,
  applyHousingChange,
  effectiveHousingCost,
  effectiveMoveCost,
  housingEventTags,
  processLivingEconomy,
} from '../housing.js';
import { processRecoverySystems } from '../recovery.js';
import { applyGrowth } from '../resolver.js';

function createHomeOwner(money: number, mortgagePrincipal?: number) {
  const player = initPlayer({
    name: 'HomeSaleTester',
    traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
    backgroundId: '',
  });
  player.stats.money = money;
  player.housing = {
    tier: 'owned-home',
    movedAtRound: 0,
    cityId: 'local-city',
    assets: {
      facilities: { trainingRoom: 0, reviewRoom: 0, restRoom: 0 },
      renovationLevel: 0,
      mortgagePrincipal,
    },
  };
  return player;
}

describe('housing economy', () => {
  it('initializes rookies in shared housing', () => {
    const player = initPlayer({
      name: 'HousingTester',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    });

    expect(player.housing?.tier).toBe('shared-housing');
  });

  it('deducts weekly living expenses and shared housing rent', () => {
    const player = initPlayer({
      name: 'HousingTester',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    });
    player.stats.money = 20;
    player.volatile.fatigue = 20;
    player.stress = 10;
    const effects: string[] = [];

    processLivingEconomy(player, effects, { rng: () => 0.99 });

    expect(player.stats.money).toBe(18);
    expect(player.volatile.fatigue).toBe(20);
    expect(player.stress).toBe(10);
    expect(effects).toEqual(expect.arrayContaining([
      '生活费支出 -¥1,000',
      '住宿支出：宿舍/合租 -¥1,000（本地城市）',
    ]));
  });

  it('applies higher housing recovery modifiers after weekly costs', () => {
    const player = initPlayer({
      name: 'ApartmentTester',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    });
    player.housing = { tier: 'standard-apartment', movedAtRound: 1 };
    player.stats.money = 20;
    player.volatile.fatigue = 10;
    player.stress = 5;
    const effects: string[] = [];

    processLivingEconomy(player, effects);

    expect(player.stats.money).toBe(13);
    expect(player.volatile.fatigue).toBe(6);
    expect(player.stress).toBe(2);
    expect(effects).toContain('住宿恢复：疲劳 -4，压力 -3');
  });

  it('charges a moving cost when switching housing tiers', () => {
    const player = initPlayer({
      name: 'MoveTester',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    });
    player.stats.money = 20;

    const result = applyHousingChange(player, 'basic-rental');

    expect(result.success).toBe(true);
    expect(result.player?.housing?.tier).toBe('basic-rental');
    expect(result.player?.stats.money).toBe(14);
    expect(result.message).toContain('搬家成本 -¥6,000');
  });

  it('rejects switching to the current housing tier', () => {
    const player = initPlayer({
      name: 'MoveTester',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    });

    expect(applyHousingChange(player, 'shared-housing')).toEqual({
      success: false,
      message: '已经住在该档位',
    });
  });

  it('does not charge weekly living costs during bailout-only recovery', () => {
    const player = initPlayer({
      name: 'BailoutTester',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    });
    player.stats.money = 20;

    processRecoverySystems(player, 'bailout-family');

    expect(player.stats.money).toBe(20);
  });

  it('applies lightweight housing volatility to low-tier housing weekly logs', () => {
    const player = initPlayer({
      name: 'NoiseTester',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    });
    player.stats.money = 20;
    player.volatile.fatigue = 10;
    player.stress = 10;
    const effects: string[] = [];

    processLivingEconomy(player, effects, { rng: () => 0 });

    expect(player.volatile.fatigue).toBeGreaterThan(10);
    expect(player.stress).toBeGreaterThan(10);
    expect(effects.some((effect) => effect.startsWith('住宿波动：'))).toBe(true);
  });

  it.each([
    { money: 0, fatigue: 99, stress: 100, message: '住宿波动：公共设备临时维修（疲劳 +1）' },
    { money: 3, fatigue: 98, stress: 97, message: '住宿波动：公共设备临时维修（疲劳 +2，压力 +3，资金 -¥1,000）' },
  ])('reports only actual shared-housing repairs at $money K', ({ money, fatigue, stress, message }) => {
    const player = createHomeOwner(money);
    player.housing = { tier: 'shared-housing', movedAtRound: 0 };
    player.volatile.fatigue = fatigue;
    player.stress = stress;
    const effects: string[] = [];
    const rolls = [0, 0.95];
    processLivingEconomy(player, effects, { rng: () => rolls.shift()! });

    expect(player.stats.money).toBe(0);
    expect(player.volatile.fatigue).toBe(100);
    expect(player.stress).toBe(100);
    expect(effects.at(-1)).toBe(message);
    if (!money) expect(effects).toHaveLength(1);
  });

  it('exposes housing event tags only for low and mid tier housing', () => {
    const player = initPlayer({
      name: 'HousingEventTester',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    });

    player.housing = { tier: 'shared-housing', movedAtRound: 0 };
    expect(housingEventTags(player)).toEqual(expect.arrayContaining(['housing-low', 'housing-unstable']));

    player.housing = { tier: 'basic-rental', movedAtRound: 0 };
    expect(housingEventTags(player)).toEqual(expect.arrayContaining(['housing-mid', 'housing-unstable']));

    player.housing = { tier: 'standard-apartment', movedAtRound: 0 };
    expect(housingEventTags(player)).toEqual(expect.arrayContaining(['housing-stable']));
    expect(housingEventTags(player)).not.toEqual(expect.arrayContaining(['housing-low', 'housing-mid']));

    const roommateNoise = getEventById('housing-roommate-noise');
    const internetOutage = getEventById('housing-internet-outage');
    expect(roommateNoise?.requireTags).toContain('housing-low');
    expect(internetOutage?.requireTags).toContain('housing-unstable');
    expect(internetOutage?.forbidTags).toContain('housing-stable');
  });

  it('treats owned home as a managed property asset', () => {
    const player = initPlayer({
      name: 'HomeOwner',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    });
    player.housing = { tier: 'owned-home', movedAtRound: 4 };
    player.stats.money = 50;

    expect(housingEventTags(player)).toEqual(expect.arrayContaining(['housing-home', 'housing-asset']));

    const upgrade = applyHomeFacilityUpgrade(player, 'training-room');

    expect(upgrade.success).toBe(true);
    expect(upgrade.player?.stats.money).toBe(38);
    expect(upgrade.player?.housing?.assets?.facilities.trainingRoom).toBe(1);
    expect(upgrade.message).toContain('训练室');
  });

  it('applies owned home facility upkeep and stable recovery during living economy settlement', () => {
    const player = initPlayer({
      name: 'HomeRecovery',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    });
    player.housing = {
      tier: 'owned-home',
      movedAtRound: 4,
      assets: {
        facilities: {
          trainingRoom: 1,
          reviewRoom: 1,
          restRoom: 1,
        },
        renovationLevel: 0,
      },
    };
    player.stats.money = 30;
    player.volatile.fatigue = 20;
    player.stress = 20;
    const effects: string[] = [];

    processLivingEconomy(player, effects, { rng: () => 0.99 });

    expect(player.stats.money).toBe(24);
    expect(player.volatile.fatigue).toBe(12);
    expect(player.stress).toBe(13);
    expect(effects).toContain('房产设施维护 -¥3,000');
    expect(effects).toContain('住宿恢复：疲劳 -5，压力 -4');
    expect(effects).toContain('房产设施加成：疲劳 -3，压力 -3');
  });

  it('reports partial upkeep and stops unpaid facility bonuses', () => {
    const player = createHomeOwner(4);
    player.housing!.assets!.facilities = { trainingRoom: 1, reviewRoom: 1, restRoom: 1 };
    player.volatile.fatigue = 4;
    player.stress = 0;
    const effects: string[] = [];
    processLivingEconomy(player, effects);

    expect(player.stats.money).toBe(0);
    expect(player.volatile.fatigue).toBe(0);
    expect(effects.slice(2)).toEqual(['房产设施维护 -¥1,000', '维护费用未结清，房产设施本周暂停。', '住宿恢复：疲劳 -4']);
    const nextEffects: string[] = [];
    processLivingEconomy(player, nextEffects);
    expect(nextEffects).toContain('维护费用未结清，房产设施本周暂停。');
    expect(player.buffs).toEqual([]);
  });

  it('reports rental and mortgage income actually credited at the balance cap', () => {
    const player = createHomeOwner(MONEY_MAX - 1);
    const mortgage = applyHomeAssetAction(player, 'mortgage');
    expect(mortgage.success).toBe(false);
    expect(mortgage.message).toContain('资金上限');
    expect(player.stats.money).toBe(MONEY_MAX - 1);
    expect(player.housing?.assets?.mortgagePrincipal).toBeUndefined();

    const landlord = createHomeOwner(MONEY_MAX);
    landlord.housing!.cityId = 'major-hub';
    landlord.housing!.assets!.rentalActive = true;
    const effects: string[] = [];
    processLivingEconomy(landlord, effects, { rng: () => 0.99 });
    expect(landlord.stats.money).toBe(MONEY_MAX);
    expect(effects).toContain('房产出租收入 +¥3,000（受资金上限影响）');
  });

  it('credits rent before subsistence expenses, clears poverty and records the real net', () => {
    const p = createHomeOwner(0);
    p.tags.push('broke');
    p.volatile.fatigue = 50;
    p.stress = 30;
    expect(applyHomeAssetAction(p, 'rent-out').success).toBe(true);
    expect(housingEventTags(p)).toContain('housing-low');
    expect(housingEventTags(p)).not.toContain('housing-home');
    processLivingEconomy(p, [], { rng: () => 0.99 });
    expect(p.stats.money).toBe(1);
    expect(p.tags).not.toContain('broke');
    expect(p.volatile.fatigue).toBe(50);
    expect(p.stress).toBe(30);
    expect(p.housing?.lastCost).toEqual({ round: p.round, rent: 3, net: 1 });
    expect(p.housing?.assets?.lastRental).toMatchObject({ living: 1, accommodation: 1, rent: 3, net: 1 });
    p.round++;
    processLivingEconomy(p, [], { rng: () => 0.99 });
    expect(p.housing?.assets?.rentalCollected).toBe(6);
    expect(p.stats.money).toBe(2);
  });

  it('refreshes two paid training boosts without stacking and suspends them during a lease', () => {
    const p = createHomeOwner(100);
    p.housing!.assets!.facilities = { trainingRoom: 1, reviewRoom: 1, restRoom: 0 };
    for (let i = 0; i < 2; i++) {
      processLivingEconomy(p);
      p.round++;
    }
    expect(p.buffs.map(b => b.remainingUses)).toEqual([2, 2]);
    for (const [stat, tag] of [['agility', 'ranked'], ['intelligence', 'training']] as const) {
      const base = applyGrowth(p.stats, stat, 0.15, 0, [], tag);
      const trained = applyGrowth(p.stats, stat, 0.15, 0, p.buffs, tag);
      expect(trained.grown).toBeCloseTo(base.grown * 1.08);
    }
    expect(applyHomeAssetAction(p, 'rent-out').success).toBe(true);
    expect(p.buffs).toEqual([]);
    expect(applyHomeFacilityUpgrade(p, 'rest-room').success).toBe(false);
    processLivingEconomy(p, [], { rng: () => 0.99 });
    expect(p.housing?.assets?.lastRental?.maintenance).toBe(0);
    expect(p.buffs).toEqual([]);
    expect(applyHomeAssetAction(p, 'stop-rental').success).toBe(true);
    expect(p.buffs).toEqual([]);
    processLivingEconomy(p);
    expect(p.buffs).toHaveLength(2);
  });

  it('increases rental value through two paid renovations and prevents free lease resale markups', () => {
    const p = createHomeOwner(250);
    expect(applyHomeAssetAction(p, 'renovate').success).toBe(true);
    expect(applyHomeAssetAction(p, 'renovate').success).toBe(true);
    expect(applyHomeAssetAction(p, 'renovate').success).toBe(false);
    expect(p.stats.money).toBe(100);
    const self = structuredClone(p);
    expect(applyHomeAssetAction(self, 'sell').success).toBe(true);
    expect(applyHomeAssetAction(p, 'rent-out').success).toBe(true);
    processLivingEconomy(p, [], { rng: () => 0.99 });
    expect(p.housing?.assets?.lastRental?.rent).toBe(5);
    expect(applyHomeAssetAction(p, 'sell').success).toBe(true);
    expect(p.stats.money).toBe(self.stats.money + 3);
  });

  it('registers owned-home identity asset events', () => {
    expect(getEventById('housing-family-visit')?.requireTags).toContain('housing-home');
    expect(getEventById('housing-renovation-plan')?.requireTags).toContain('housing-home');
    expect(getEventById('housing-neighbor-network')?.requireTags).toContain('housing-home');
    expect(getEventById('housing-asset-maintenance')?.requireTags).toContain('housing-asset');
  });

  it('applies city price bands to rent and moving costs', () => {
    const player = initPlayer({
      name: 'CityCost',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    });
    player.housing = { tier: 'standard-apartment', movedAtRound: 0, cityId: 'major-hub' };
    player.stats.money = 30;
    const effects: string[] = [];

    expect(effectiveHousingCost('standard-apartment', 'major-hub')).toBe(9);
    expect(effectiveMoveCost('basic-rental', 'major-hub')).toBe(9);

    processLivingEconomy(player, effects, { rng: () => 0.99 });

    expect(player.stats.money).toBe(20);
    expect(effects).toContain('住宿支出：标准公寓 -¥9,000（核心城市）');
  });

  const cityPrices = [
    { cityId: 'local-city', purchase: 1200, mortgage: 600, sale: 900, rentalMove: 6 },
    { cityId: 'regional-hub', purchase: 1440, mortgage: 720, sale: 1080, rentalMove: 7 },
    { cityId: 'major-hub', purchase: 1800, mortgage: 900, sale: 1350, rentalMove: 9 },
    { cityId: 'low-cost-city', purchase: 1020, mortgage: 510, sale: 765, rentalMove: 5 },
  ] as const;

  describe.each(cityPrices)('housing prices in $cityId', ({ cityId, purchase, mortgage, sale, rentalMove }) => {
    it.each([false, true])('uses the city purchase price for two sale cycles (mortgaged: %s)', (mortgaged) => {
      const player = createHomeOwner(6000);
      player.housing = { tier: 'basic-rental', movedAtRound: 0, cityId };
      expect(effectiveMoveCost('owned-home', cityId)).toBe(purchase);

      for (let cycle = 1; cycle <= 2; cycle += 1) {
        const balanceBefore = player.stats.money;
        const bought = applyHousingChange(player, 'owned-home');
        expect(bought.success).toBe(true);
        expect(player.stats.money).toBe(balanceBefore - purchase);
        expect(bought.message).toContain(`搬家成本 -${formatMoney(purchase)}`);
        if (mortgaged) {
          expect(applyHomeAssetAction(player, 'mortgage').success).toBe(true);
          expect(player.housing?.assets?.mortgagePrincipal).toBe(mortgage);
          expect(player.stats.money).toBe(balanceBefore - purchase + mortgage);
        }
        const sold = applyHomeAssetAction(player, 'sell');
        expect(sold.success).toBe(true);
        expect(sold.message).toContain(`售价 ${formatMoney(sale)}`);
        expect(player.stats.money).toBe(6000 - cycle * (purchase - sale));
        expect(player.housing?.assets).toBeUndefined();
      }
    });

    it('checks affordability against the same city purchase price that it charges', () => {
      const player = createHomeOwner(purchase - 1);
      player.housing = { tier: 'basic-rental', movedAtRound: 0, cityId };
      const before = structuredClone(player);

      const rejected = applyHousingChange(player, 'owned-home');

      expect(rejected.success).toBe(false);
      expect(rejected.message).toContain(`${formatMoney(purchase)}`);
      expect(player).toEqual(before);
      player.stats.money = purchase;
      expect(applyHousingChange(player, 'owned-home').success).toBe(true);
      expect(player.stats.money).toBe(0);
    });

    it('charges city-adjusted moving costs for rental housing', () => {
      const player = createHomeOwner(20);
      player.housing = { tier: 'shared-housing', movedAtRound: 0, cityId };

      const result = applyHousingChange(player, 'basic-rental');

      expect(result.success).toBe(true);
      expect(player.stats.money).toBe(20 - rentalMove);
      expect(result.message).toContain(`搬家成本 -${formatMoney(rentalMove)}`);
    });
  });

  it('supports owned-home rental, mortgage, sale, and renovation actions', () => {
    const player = initPlayer({
      name: 'AssetOps',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    });
    player.housing = {
      tier: 'owned-home',
      movedAtRound: 0,
      cityId: 'regional-hub',
      assets: {
        facilities: { trainingRoom: 0, reviewRoom: 0, restRoom: 0 },
        renovationLevel: 0,
      },
    };
    player.stats.money = 50;

    const rentOut = applyHomeAssetAction(player, 'rent-out');
    expect(rentOut.success).toBe(true);
    expect(player.housing?.assets?.rentalActive).toBe(true);

    const mortgage = applyHomeAssetAction(player, 'mortgage');
    expect(mortgage.success).toBe(true);
    expect(player.stats.money).toBe(122);
    expect(player.housing?.assets?.mortgagePrincipal).toBe(72);

    const renovate = applyHomeAssetAction(player, 'renovate');
    expect(renovate.success).toBe(true);
    expect(player.stats.money).toBe(62);
    expect(player.housing?.assets?.renovationLevel).toBe(1);

    const sell = applyHomeAssetAction(player, 'sell');
    expect(sell.success).toBe(true);
    expect(player.housing?.tier).toBe('shared-housing');
    expect(player.housing?.cityId).toBe('regional-hub');
    expect(player.housing?.assets).toBeUndefined();
    expect(player.stats.money).toBe(106);
    expect(sell.message).toContain('售价 ¥11.6万');
    expect(sell.message).toContain('清偿抵押 ¥72,000');
    expect(sell.message).toContain('净入账 +¥44,000');
  });

  it('credits the full sale price when there is no mortgage', () => {
    const player = createHomeOwner(10);

    const result = applyHomeAssetAction(player, 'sell');

    expect(result.success).toBe(true);
    expect(player.stats.money).toBe(100);
    expect(result.message).toContain('售价 ¥90,000');
    expect(result.message).toContain('清偿抵押 ¥0');
    expect(result.message).toContain('净入账 +¥90,000');
  });

  it('settles the outstanding mortgage before crediting sale proceeds', () => {
    const player = createHomeOwner(100, 60);
    player.round = 7;

    const result = applyHomeAssetAction(player, 'sell');

    expect(result.success).toBe(true);
    expect(player.stats.money).toBe(130);
    expect(player.housing).toEqual({ tier: 'basic-rental', movedAtRound: 7, cityId: 'local-city' });
    expect(result.message).toContain('售价 ¥90,000');
    expect(result.message).toContain('清偿抵押 ¥60,000');
    expect(result.message).toContain('净入账 +¥30,000');
  });

  it.each([
    [MONEY_MAX - 50, MONEY_MAX - 20, 30],
    [MONEY_MAX - 10, MONEY_MAX, 10],
  ])('settles a sale against the balance limit from %iK', (balance, expectedBalance, credited) => {
    const player = createHomeOwner(balance, 60);

    const result = applyHomeAssetAction(player, 'sell');

    expect(result.success).toBe(true);
    expect(player.stats.money).toBe(expectedBalance);
    expect(result.message).toContain('清偿抵押 ¥60,000');
    expect(result.message).toContain(`净入账 +${formatMoney(credited)}`);
    if (credited < 30) expect(result.message).toContain('资金上限');
  });

  it('preserves money, property, and debt when sale proceeds cannot cover the mortgage', () => {
    const player = createHomeOwner(10, 140);
    player.housing!.assets!.facilities = { trainingRoom: 2, reviewRoom: 1, restRoom: 1 };
    player.housing!.assets!.renovationLevel = 1;
    player.housing!.assets!.rentalActive = true;
    const before = structuredClone(player);

    const result = applyHomeAssetAction(player, 'sell');

    expect(result.success).toBe(false);
    expect(result.message).toContain('资金不足');
    expect(result.message).toContain('¥42,000');
    expect(player).toEqual(before);
  });

  it('uses available cash to fully settle mortgage debt above the sale price', () => {
    const player = createHomeOwner(30, 120);

    const result = applyHomeAssetAction(player, 'sell');

    expect(result.success).toBe(true);
    expect(player.stats.money).toBe(0);
    expect(player.housing?.tier).toBe('basic-rental');
    expect(player.housing?.assets).toBeUndefined();
    expect(result.message).toContain('清偿抵押 ¥12万');
    expect(result.message).toContain('净入账 -¥30,000');
  });

  it('does not create money across repeated buy, mortgage, and sale cycles', () => {
    const player = createHomeOwner(2400);
    player.housing = { tier: 'basic-rental', movedAtRound: 0, cityId: 'local-city' };

    for (const expectedBalance of [2100, 1800]) {
      expect(applyHousingChange(player, 'owned-home').success).toBe(true);
      expect(applyHomeAssetAction(player, 'mortgage').success).toBe(true);
      expect(player.housing?.assets?.mortgagePrincipal).toBe(600);
      expect(applyHomeAssetAction(player, 'sell').success).toBe(true);
      expect(player.stats.money).toBe(expectedBalance);
      expect(player.housing?.assets).toBeUndefined();
    }
  });

  it.each(['shared-housing', 'basic-rental', 'standard-apartment', 'high-end-apartment'] as const)(
    'preserves the leased property and its mortgage while selecting %s',
    (targetTier) => {
      const player = createHomeOwner(200, 60);
      player.housing!.assets!.facilities.trainingRoom = 1;
      const before = structuredClone(player);
      const result = applyHousingChange(player, targetTier);
      expect(result.success).toBe(false);
      expect(result.message).toContain('抵押');
      expect(player).toEqual(before);
      expect(applyHomeAssetAction(player, 'rent-out').success).toBe(true);
      if (targetTier !== 'shared-housing') {
        expect(applyHousingChange(player, targetTier).success).toBe(true);
      }
      expect(player.housing!.assets).toMatchObject({
        rentalActive: true, rentalResidence: targetTier, mortgagePrincipal: 60, facilities: { trainingRoom: 1 },
      });
      expect(applyHomeAssetAction(player, 'stop-rental').success).toBe(true);
      expect(player.housing?.assets?.mortgagePrincipal).toBe(60);
      expect(player.housing?.assets?.rentalResidence).toBeUndefined();
    },
  );

  it('prevents a move from silently deleting a paid-off property', () => {
    const player = createHomeOwner(20);
    const before = structuredClone(player);
    expect(applyHousingChange(player, 'basic-rental').success).toBe(false);
    expect(player).toEqual(before);
  });

  it('settles owned-home rental income and mortgage payment each week', () => {
    const player = initPlayer({
      name: 'AssetSettlement',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    });
    player.housing = {
      tier: 'owned-home',
      movedAtRound: 0,
      cityId: 'low-cost-city',
      assets: {
        facilities: { trainingRoom: 0, reviewRoom: 0, restRoom: 0 },
        renovationLevel: 1,
        rentalActive: true,
        mortgagePrincipal: 60,
      },
    };
    player.stats.money = 30;
    const effects: string[] = [];

    processLivingEconomy(player, effects, { rng: () => 0.99 });

    expect(player.stats.money).toBe(28);
    expect(effects).toContain('房产出租收入 +¥4,000');
    expect(effects).toContain('房产抵押还款 -¥4,000');
    expect(player.housing?.assets?.mortgagePrincipal).toBe(56);
    expect(housingEventTags(player)).toEqual(expect.arrayContaining(['housing-city-low-cost-city', 'housing-rented-out', 'housing-mortgaged']));
  });

  it('reduces mortgage principal across weeks and stops charging after full repayment', () => {
    const player = createHomeOwner(50, 6);
    const firstWeek: string[] = [];
    const secondWeek: string[] = [];
    const thirdWeek: string[] = [];

    processLivingEconomy(player, firstWeek, { rng: () => 0.99 });
    expect(player.stats.money).toBe(43);
    expect(player.housing?.assets?.mortgagePrincipal).toBe(2);
    expect(firstWeek).toContain('房产抵押还款 -¥4,000');

    processLivingEconomy(player, secondWeek, { rng: () => 0.99 });
    expect(player.stats.money).toBe(38);
    expect(player.housing?.assets?.mortgagePrincipal).toBe(0);
    expect(secondWeek).toContain('房产抵押还款 -¥2,000');
    expect(secondWeek).toContain('房产抵押已还清');
    expect(housingEventTags(player)).not.toContain('housing-mortgaged');

    processLivingEconomy(player, thirdWeek, { rng: () => 0.99 });
    expect(player.stats.money).toBe(35);
    expect(player.housing?.assets?.mortgagePrincipal).toBe(0);
    expect(thirdWeek.some((effect) => effect.includes('房产抵押'))).toBe(false);
  });

  it.each([
    { balance: 5, paid: 2, principal: 58 },
    { balance: 3, paid: 0, principal: 60 },
    { balance: 0, paid: 0, principal: 60 },
  ])('reduces principal only by the actual payment with $balance K available', ({ balance, paid, principal }) => {
    const player = createHomeOwner(balance, 60);
    const effects: string[] = [];

    processLivingEconomy(player, effects, { rng: () => 0.99 });

    expect(player.stats.money).toBe(0);
    expect(player.housing?.assets?.mortgagePrincipal).toBe(principal);
    expect(effects).not.toContain('房产抵押还款 -¥4,000');
    if (paid > 0) expect(effects).toContain(`房产抵押还款 -${formatMoney(paid)}`);
    else expect(effects.some((effect) => effect.startsWith('房产抵押还款 -'))).toBe(false);
    expect(effects).toContain(`资金不足，房产抵押本周少还 ${formatMoney(4 - paid)}，剩余本金 ${formatMoney(principal)}`);
  });

  it('clears only the remaining principal when selling after a weekly repayment', () => {
    const player = createHomeOwner(50, 60);
    processLivingEconomy(player, [], { rng: () => 0.99 });

    const result = applyHomeAssetAction(player, 'sell');

    expect(result.success).toBe(true);
    expect(player.stats.money).toBe(77);
    expect(result.message).toContain('清偿抵押 ¥56,000');
    expect(result.message).toContain('净入账 +¥34,000');
    expect(player.housing?.assets).toBeUndefined();
  });

  it('applies temporary recovery without billing for the stay again on away tournament weeks', () => {
    const player = initPlayer({
      name: 'AwayEvent',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    });
    player.housing = { tier: 'standard-apartment', movedAtRound: 0, cityId: 'local-city' };
    player.stats.money = 40;
    player.volatile.fatigue = 20;
    player.stress = 20;
    player.year = 1;
    player.week = 5;
    player.pendingMatch = {
      tournamentId: 'y1-c-02',
      tier: 'c',
      name: 'Community Open Hangzhou',
      resolveYear: 1,
      resolveWeek: 5,
      stageIndex: 0,
    };
    const effects: string[] = [];

    processLivingEconomy(player, effects, { rng: () => 0.99 });

    expect(player.stats.money).toBe(40);
    expect(player.volatile.fatigue).toBe(19);
    expect(player.stress).toBe(20);
    expect(effects.join('')).not.toContain('异地赛事临时驻地');
    expect(effects).not.toContain('生活费支出 -¥1,000');
    expect(effects.some((effect) => effect.startsWith('住宿支出：'))).toBe(false);
    expect(player.tags).toEqual(expect.arrayContaining(['travel-away', 'travel-city', 'travel-cross-region']));
  });

  it('keeps normal living economy for same-region tournament weeks', () => {
    const player = initPlayer({
      name: 'SameRegionEvent',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    });
    player.housing = { tier: 'basic-rental', movedAtRound: 0, cityId: 'regional-hub' };
    player.stats.money = 40;
    player.volatile.fatigue = 20;
    player.stress = 20;
    player.year = 1;
    player.week = 5;
    player.pendingMatch = {
      tournamentId: 'y1-c-02',
      tier: 'c',
      name: 'Community Open Hangzhou',
      resolveYear: 1,
      resolveWeek: 5,
      stageIndex: 0,
    };
    const effects: string[] = [];

    processLivingEconomy(player, effects, { rng: () => 0.99 });

    expect(player.stats.money).toBe(35);
    expect(effects).toContain('生活费支出 -¥1,000');
    expect(effects).toContain('住宿支出：普通租房 -¥4,000（区域中心）');
    expect(effects.some((effect) => effect.startsWith('异地赛事临时驻地：'))).toBe(false);
    expect(player.tags).not.toEqual(expect.arrayContaining(['travel-away']));
  });

  it('preserves personal rental income and mortgage during a club-funded trip', () => {
    const player = initPlayer({
      name: 'TravelingOwner',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    });
    player.housing = {
      tier: 'owned-home',
      movedAtRound: 0,
      cityId: 'regional-hub',
      assets: {
        facilities: { trainingRoom: 1, reviewRoom: 1, restRoom: 1 },
        renovationLevel: 1,
        rentalActive: true,
        mortgagePrincipal: 60,
      },
    };
    player.team = {
      clubId: 'club-iron-wolves',
      name: '黑砧',
      tag: 'ANV',
      region: '欧洲',
      tier: 'semi-pro',
      monthlySalary: 30,
      joinedRound: 1,
    };
    player.stats.money = 50;
    player.volatile.fatigue = 20;
    player.stress = 20;
    player.year = 1;
    player.week = 5;
    player.pendingMatch = {
      tournamentId: 'y1-c-02',
      tier: 'c',
      name: 'Community Open Hangzhou',
      resolveYear: 1,
      resolveWeek: 5,
      stageIndex: 0,
    };
    const effects: string[] = [];

    processLivingEconomy(player, effects, { rng: () => 0.99 });

    expect(player.stats.money).toBe(51);
    expect(player.volatile.fatigue).toBe(19);
    expect(player.stress).toBe(20);
    expect(effects.join('')).not.toContain('异地赛事临时驻地');
    expect(effects).toContain('房产出租收入 +¥5,000');
    expect(effects).toContain('房产抵押还款 -¥4,000');
    expect(player.housing?.assets?.lastRental).toMatchObject({ rent: 5, accommodation: 0, living: 0, repayment: 4, travel: true, net: 1 });
    expect(effects.some((effect) => effect.startsWith('房产设施加成：'))).toBe(false);
    expect(player.housing?.lastCost).toMatchObject({ net: 1, rent: 5 });
  });

  it('exposes tournament travel tags and travel recovery events', () => {
    const player = initPlayer({
      name: 'TravelTags',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    });
    player.housing = { tier: 'shared-housing', movedAtRound: 0, cityId: 'local-city' };
    player.year = 1;
    player.week = 5;
    player.pendingMatch = {
      tournamentId: 'y1-c-02',
      tier: 'c',
      name: 'Community Open Hangzhou',
      resolveYear: 1,
      resolveWeek: 5,
      stageIndex: 0,
    };

    expect(housingEventTags(player)).toEqual(expect.arrayContaining(['travel-away', 'travel-city', 'travel-venue-apac']));
    expect(getEventById('housing-travel-hotel-noise')).toBeUndefined();
    expect(getEventById('housing-travel-temp-training-room')).toBeUndefined();
    expect(getEventById('tournament-context-travel-hotel-noise')?.type).toBe('tournament-context');
    expect(getEventById('tournament-context-travel-temp-training-room')?.type).toBe('tournament-context');
  });
});
