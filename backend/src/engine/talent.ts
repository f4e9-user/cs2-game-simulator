import { hasStaff, type TrainingSkill } from '../../../shared/development.js';
import type { TalentMode } from '../../../shared/lifeStory.js';
import type { Player, StatKey } from '../types.js';

// Internal only. Never attach these rolls to a Player, event, debug response or AI prompt.
export interface Talent {
  ceilings: Record<TrainingSkill, number>;
  learning: number;
  peakAge: number;
  timing: 'early' | 'steady' | 'late';
  breakthrough?: TrainingSkill;
}
export const SKILLS: TrainingSkill[] = ['agility', 'intelligence', 'mentality', 'constitution'];

export function rollTalent(mode: TalentMode, rng: () => number): Talent {
  // One common distribution, conditional on entry population. The final 0.05%
  // is a rare combination of strengths, not a guarantee of success.
  const floor = mode === 'prodigy' ? 0.97 : mode === 'career' ? 0.75 : 0;
  const sample = floor + (1 - floor) * rng();
  const base = sample < 0.45 ? 9.4 : sample < 0.75 ? 11.4 : sample < 0.90 ? 13.2
    : sample < 0.97 ? 14.9 : sample < 0.995 ? 16.3 : sample < 0.9995 ? 17.7 : 19.25;
  const aptitude = () => rng() * 4.4 - 2.2;
  const pair = () => (aptitude() + aptitude()) / 2;
  const strong = SKILLS[Math.floor(rng() * SKILLS.length)]!;
  const ceiling = (key: TrainingSkill) => Math.min(20, base + pair() + (key === strong ? 1.8 : 0));
  const timingRoll = rng();
  const timing = timingRoll < 0.23 ? 'early' : timingRoll < 0.76 ? 'steady' : 'late';
  return {
    ceilings: {
      agility: ceiling('agility'), intelligence: ceiling('intelligence'),
      mentality: ceiling('mentality'), constitution: ceiling('constitution'),
    },
    learning: 0.82 + rng() * 0.44,
    peakAge: (timing === 'late' ? 26 : timing === 'early' ? 22 : 24) + Math.floor(rng() * 3),
    timing,
  };
}

export function ceilingFor(talent: Talent, key: TrainingSkill, age: number) {
  const physical = key === 'agility' || key === 'constitution';
  const ageLoss = physical ? Math.max(0, age - talent.peakAge) * (key === 'agility' ? 0.38 : 0.29) : 0;
  return Math.min(20, talent.ceilings[key] + (talent.breakthrough === key ? 0.8 : 0)) - ageLoss;
}

export function trainingGain(talent: Talent, player: Player, key: TrainingSkill, raw: number): number {
  const remaining = ceilingFor(talent, key, player.age) - player.stats[key];
  if (remaining <= 0) return 0;
  const development = player.development!;
  const staff = hasStaff(development, 'coach') ? 1.15 : 1;
  const camp = (player.economy?.campUntil ?? 0) > player.round ? 1.12 : 1;
  const timing = talent.timing === 'late' ? player.age < 20 ? 0.72 : player.age <= 25 ? 1.26 : 1
    : talent.timing === 'early' && player.age < 20 ? 1.22 : 1;
  const pace = development.plan === 'balance' ? 0.9 : development.plan === 'reinvent'
    ? key === 'agility' ? 0.9 : key === 'constitution' ? 1 : 1.15 : 1;
  const readiness = 1 - Math.max(0, player.volatile.fatigue - 45) / 175 - Math.max(0, player.stress - 60) / 200;
  const environment = player.team?.tier === 'top' || player.team?.tier === 'pro' ? 1.08 : 1;
  // Progress tapers smoothly. Round down at the boundary so no result exposes
  // the exact ceiling or permanently charges a fraction the player never got.
  const growth = raw * staff * camp * timing * pace * talent.learning * readiness * environment
    * Math.min(1.05, remaining / 5) * (0.85 + development.passion / 500);
  return Math.floor(Math.min(remaining, growth) * 1000) / 1000;
}

// The same training can be scheduled on the action panel or arise in a story.
// Count both before the week's review, including plateaued practice sessions.
export function recordPractice(player: Player, key: StatKey | undefined, amount: number): void {
  const d = player.development;
  if (!d || !key || key === 'money' || key === 'experience') return;
  player.development = {
    ...d,
    practice: { ...d.practice, [key]: d.practice[key] + 1 },
    progress: { ...d.progress, [key]: Math.round((d.progress[key] + amount) * 1000) / 1000 },
  };
}
