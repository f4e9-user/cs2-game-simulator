import type { Player, RoundResult, RoleTransition, TeammateRole } from '../types.js';
import { roleFitScore, ROLE_PROFILES } from '../data/roleProfiles.js';

export function deriveRolePressure(player: Player, history: RoundResult[]): number {
  let pressure = 0;
  if (player.preferredRole && player.activeRole && player.preferredRole !== player.activeRole) {
    pressure += 20;
  }
  if (player.team && (player.teamTrust ?? 50) < 40) {
    pressure += Math.min(20, 40 - (player.teamTrust ?? 50));
  }
  if (player.activeRole && player.roster?.some((tm) => tm.role === player.activeRole)) {
    pressure += 25;
  }
  if (player.activeRole) {
    const activeFit = roleFitScore(player, player.activeRole);
    const bestAlternative = ROLE_PROFILES
      .filter((profile) => profile.role !== player.activeRole)
      .reduce((best, profile) => Math.max(best, roleFitScore(player, profile.role)), 0);
    if (bestAlternative - activeFit >= 15) pressure += 18;
  }
  if (hasPoorRecentMatch(history)) {
    pressure += 15;
  }
  if (player.roleTransition) {
    pressure += 10;
  }
  return Math.max(0, Math.min(100, pressure));
}

export function canCrystallizeRole(player: Player, history: RoundResult[]): boolean {
  if (!player.activeRole) return false;
  if ((player.activeRoleRounds ?? 0) < 24) return false;
  if (player.roleCrystallized) return true;
  return deriveRolePressure(player, history) <= 30;
}

export function normalizeRoleTransition(transition: RoleTransition | null | undefined): RoleTransition | null {
  if (!transition) return null;
  return {
    ...transition,
    stage: transition.stage ?? 'trial',
    source: transition.source ?? 'team-need',
  };
}

function hasPoorRecentMatch(history: RoundResult[]): boolean {
  const recent = [...history].reverse().slice(0, 5);
  const match = recent.find((entry) => entry.matchStats);
  return (match?.matchStats?.rating ?? 1) < 0.95;
}

// Offer the same positions that a successful training decision can start.
// Team changes may explicitly request a review of non-specialist roles.
const ROLE_STAT_REQUIREMENT: Record<TeammateRole, { stat: keyof Player['stats']; min: number }> = {
  IGL: { stat: 'intelligence', min: 12 },
  AWPer: { stat: 'agility', min: 12 },
  Entry: { stat: 'agility', min: 10 },
  Support: { stat: 'mentality', min: 10 },
  Lurker: { stat: 'intelligence', min: 10 },
};

export function transitionTargets(player: Player): TeammateRole[] {
  if (!player.team || !player.roster || player.roleTransition) return [];
  const roles = Object.keys(ROLE_STAT_REQUIREMENT) as TeammateRole[];
  const eligible = roles.filter((role) => {
    const { stat, min } = ROLE_STAT_REQUIREMENT[role];
    return role !== player.activeRole && role !== player.preferredRole && player.stats[stat] >= min;
  });
  const vacancies = eligible.filter((role) => !player.roster!.some((tm) => tm.role === role));
  if (player.tags.includes('role-transition-eligible') || player.forceNextEvent === 'chain-role-transition-start') {
    return vacancies.length ? vacancies : eligible;
  }
  return vacancies.filter((role) => role === 'AWPer' || role === 'IGL');
}
