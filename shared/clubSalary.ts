import type { TeamOffer } from './game.js';

// Scored youth offers are based on the club's full starter quote.
export const YOUTH_SALARY_PERCENT = {
  starter: 100,
  rotation: 80,
  trial: 60,
} as const satisfies Record<NonNullable<TeamOffer['teamStatus']>, number>;
