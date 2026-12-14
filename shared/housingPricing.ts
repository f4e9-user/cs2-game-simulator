import type { HomeAssetState, HomeFacilityId, HousingTierId, PlayerHousing } from './game.js';

interface HousingPriceTier {
  id: string;
  moveCost: number;
  weeklyCost: number;
}

interface HousingPriceCity {
  costMultiplier: number;
  propertyValueMultiplier: number;
}

export function housingMoveCost(tier: HousingPriceTier, city?: HousingPriceCity): number {
  const multiplier = tier.id === 'owned-home'
    ? (city?.propertyValueMultiplier ?? 1)
    : (city?.costMultiplier ?? 1);
  return Math.max(0, Math.round(tier.moveCost * multiplier));
}

export function housingWeeklyCost(tier: HousingPriceTier, city?: HousingPriceCity): number {
  return Math.max(0, Math.round(tier.weeklyCost * (city?.costMultiplier ?? 1)));
}

// Owning an apartment and living in it are independent while a lease is active.
export function residenceTier(housing?: PlayerHousing): HousingTierId {
  if (housing?.tier === 'owned-home' && housing.assets?.rentalActive) {
    return housing.assets.rentalResidence ?? 'shared-housing';
  }
  return housing?.tier ?? 'shared-housing';
}

export const FACILITY_KEYS = {
  'training-room': 'trainingRoom', 'review-room': 'reviewRoom', 'rest-room': 'restRoom',
} as const satisfies Record<HomeFacilityId, keyof HomeAssetState['facilities']>;
export const RENOVATION_LIMIT = 2;
export const MORTGAGE_WEEKLY = 4;

export function homeTerms(assets: HomeAssetState | undefined, city?: HousingPriceCity & { rentalIncome: number }) {
  // Older saves paid one tenth of the current purchase price. Preserve their
  // basis instead of handing them a windfall on sale or refinancing.
  const basis = assets?.purchasePrice ?? Math.round(120 * (city?.propertyValueMultiplier ?? 1));
  const level = Math.min(RENOVATION_LIMIT, assets?.renovationLevel ?? 0);
  const principal = Math.max(0, assets?.mortgagePrincipal ?? 0);
  const saleValue = Math.max(40, Math.round(basis * 0.75) + (assets?.renovationLevel ?? 0) * 8);
  return {
    rent: (city?.rentalIncome ?? 3) + level,
    renovation: 60 + level * 30,
    mortgage: Math.max(30, Math.round(basis * 0.5)),
    repayment: Math.min(principal, MORTGAGE_WEEKLY),
    principal,
    saleValue,
    proceeds: saleValue - principal,
    level,
  };
}
