import type { StatKey, Stats, Trait } from './types';

export function openingStatValue(
  allocation: Stats,
  traits: Trait[],
  key: Exclude<StatKey, 'money'>,
  maximum: number,
): number {
  // Positive modifiers are already included in the allocated floor.
  const penalty = traits.reduce((sum, trait) => sum + Math.min(0, trait.modifiers[key] ?? 0), 0);
  return Math.max(0, Math.min(maximum, allocation[key] + penalty));
}
