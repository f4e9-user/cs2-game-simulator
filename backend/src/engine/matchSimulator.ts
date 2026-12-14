import type { MatchStats, Player, Teammate } from '../types.js';
import type {
  TournamentEntryType,
  TournamentProgressionTier,
  TournamentTier,
} from '../data/tournaments.js';
import { calcSynergyBonus, calcTeamChemistryModifier, deriveTeamChemistry } from './synergy.js';
import { rosterSkills } from './npcDevelopment.js';
import { roleFitScore } from '../data/roleProfiles.js';
import { applyAgeToStats } from './age.js';
import { prepareKeyRound, type MapRoundContext } from './keyRounds.js';

export type { MatchStats } from '../types.js';

export interface MatchSimResult extends MatchStats {
  won: boolean;
  summary: string;
  opponentName?: string;
  feelDelta: number;
  tiltDelta: number;
  fatigueDelta: number;
  // For synthetic ResolveResult
  winProb: number;
}

export interface MatchContext {
  map?: MapRoundContext;
  tier: TournamentTier;
  progressionTier: TournamentProgressionTier;
  entryType: TournamentEntryType;
  stageIndex: number;
  effectiveDifficulty: number;
  opponent?: {
    name?: string;
    power: number;
    vrsScore: number;
    form: number;
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function matchBuffs(player: Player) {
  return (player.buffs ?? []).filter((buff) =>
    buff.remainingUses > 0 &&
    buff.consumeOn === 'match' &&
    (buff.actionTag === 'match' || buff.actionTag === 'all')
  );
}

function product(values: number[]): number {
  return values.reduce((acc, value) => acc * value, 1);
}

function normalizeMatchContext(contextOrDifficulty: MatchContext | number): MatchContext {
  if (typeof contextOrDifficulty !== 'number') return contextOrDifficulty;
  return {
    tier: 'b',
    progressionTier: 'b',
    entryType: 'direct_signup',
    stageIndex: 0,
    effectiveDifficulty: contextOrDifficulty,
  };
}

function matchWeights(progressionTier: TournamentProgressionTier): { personal: number; team: number } {
  if (progressionTier === 'c') return { personal: 0.82, team: 0.18 };
  if (progressionTier === 'b') return { personal: 0.75, team: 0.25 };
  if (progressionTier === 'a') return { personal: 0.68, team: 0.32 };
  if (progressionTier === 'major') return { personal: 0.55, team: 0.45 };
  return { personal: 0.60, team: 0.40 };
}

function expectedRosterPowerByTier(progressionTier: TournamentProgressionTier, stageIndex: number): number {
  const lateStage = stageIndex >= 1;
  switch (progressionTier) {
    case 'c':
      return lateStage ? 4 : 3.5;
    case 'b':
      return lateStage ? 5 : 4.5;
    case 'a':
      return lateStage ? 8 : 7;
    case 'major':
      return lateStage ? 14 : 13;
    case 's-qualifier':
    case 's-main':
      return lateStage ? 11 : 10;
    default:
      return lateStage ? 8 : 7;
  }
}

function rosterAveragePower(roster: Pick<Teammate, 'stats'>[]): number {
  const total = roster.reduce((sum, tm) => (
    sum +
    tm.stats.agility * 0.45 +
    tm.stats.intelligence * 0.25 +
    tm.stats.experience * 0.20 +
    tm.stats.mentality * 0.10
  ), 0);
  return total / roster.length;
}

function pickupTeamPower(context: MatchContext): number {
  if (context.progressionTier === 'c') return 45;
  if (context.progressionTier === 'b') return 40;
  return 35;
}

// 场上五人实力之外，世界战力还包含状态、默契、信任和近期剧情。
// 同一档赛事里比较对手与该档常见战力的差距，避免状态被计算两次。
const OPPONENT_POWER_BY_TIER: Record<TournamentProgressionTier, number> = {
  c: 6,
  b: 8,
  a: 11,
  's-qualifier': 12,
  's-main': 15,
  major: 16,
};

export function deriveEnemyPower(
  context: Pick<MatchContext, 'progressionTier' | 'stageIndex' | 'effectiveDifficulty' | 'opponent'>,
): number {
  // effectiveDifficulty 已含阶段难度。两轮杯赛从入围赛直接跳到 BO3 决赛，
  // 这里把这一步的强度差从 16 收窄到 12，仍保留难度更高的 B 级赛事。
  const shortCupFinal = context.stageIndex === 1 &&
    (context.progressionTier === 'c' || context.progressionTier === 'b');
  const base = 25 + context.effectiveDifficulty * 8 - (shortCupFinal ? 4 : 0);
  if (!context.opponent) return clamp(base, 20, 90);
  const difference = context.opponent.power - OPPONENT_POWER_BY_TIER[context.progressionTier];
  // 战力差距越大，边际影响越小。极端连胜状态最多改变单图胜率 15 个百分点。
  const adjustment = 9 * Math.tanh(difference / 9);
  return clamp(base + adjustment, 20, 90);
}

function roleMatchModifiers(player: Player, role: Player['activeRole']): { personalPower: number; teamPower: number; rating: number; summary: string | null } {
  if (!role) return { personalPower: 0, teamPower: 0, rating: 0, summary: null };
  const fit = roleFitScore(player, role);
  const fitDelta = clamp((fit - 60) / 20, -1, 1);
  const crystallized = player.roleCrystallized ? 0.5 : 0;
  const pressure = player.tags.includes('role-confusion') || player.roleTransition ? -0.5 : 0;
  const base = clamp(fitDelta + crystallized + pressure, -1, 1);
  switch (role) {
    case 'IGL':
      return { personalPower: 0, teamPower: base * 2, rating: 0, summary: '指挥位影响队伍节奏' };
    case 'Support':
      return { personalPower: 0, teamPower: base * 1.5, rating: 0.01 * base, summary: '辅助位影响执行容错' };
    case 'AWPer':
      return { personalPower: base * 2, teamPower: 0, rating: 0.03 * base, summary: '狙击手影响火力上限' };
    case 'Entry':
      return { personalPower: base * 1.5, teamPower: 0, rating: 0.02 * base, summary: '突破手影响开局主动权' };
    case 'Lurker':
      return { personalPower: base, teamPower: base, rating: 0.015 * base, summary: '潜伏位影响信息差和残局' };
  }
}

export function deriveTeamPower(player: Player, context: MatchContext): number {
  const squad = player.team ? undefined : player.amateur;
  if (squad?.members.length === 4) {
    const lineup = squad.members.map(p => ({ stats: rosterSkills(p) }));
    const expected = expectedRosterPowerByTier(context.progressionTier, context.stageIndex);
    const skill = clamp((rosterAveragePower(lineup) - expected) * 3, -12, 12);
    const cohesion = (squad.cohesion - 50) * 0.14;
    return clamp(pickupTeamPower(context) + skill + cohesion, 20, 70);
  }
  const roster = player.roster ?? [];
  if (!player.team || roster.length === 0) return pickupTeamPower(context);

  const expected = expectedRosterPowerByTier(context.progressionTier, context.stageIndex);
  const rosterPower = clamp((rosterAveragePower(roster) - expected) * 3, -12, 12);
  const synergyPower = clamp(calcSynergyBonus(player, roster) * 2, -6, 8);
  const chemistryPower =
    calcTeamChemistryModifier(deriveTeamChemistry(roster, player.teamTrust ?? 50)) * 4;

  return clamp(50 + rosterPower + synergyPower + chemistryPower, 20, 80);
}

function matchStrength(player: Player, context: MatchContext) {
  const { volatile } = player;
  const stats = applyAgeToStats(player.stats, player.age);
  const { feel, tilt, fatigue } = volatile;
  const activeMatchBuffs = matchBuffs(player);

  // ── 派生 AIM ──────────────────────────────────────────────────
  const aimBase = (stats.agility * 0.7 + stats.experience * 0.3) / 20 * 100;
  const decisionBase = (stats.intelligence * 0.7 + stats.experience * 0.3) / 20 * 100;

  const feelEffect = feel * 3;
  const fatigueDebuff = Math.max(0, (fatigue - 60) * 0.2);
  const tiltDebuff = tilt * 3;
  const amateur = player.team ? undefined : player.amateur;
  const role = amateur?.role ?? player.activeRole;
  const roleMods = roleMatchModifiers(player, role);
  const expertise = player.development?.form;
  const pressure = context.progressionTier === 'major' || context.progressionTier === 's-main' || player.stress >= 55;
  const composure = pressure ? (expertise?.composure ?? 0) * 0.045 : 0;
  const coordination = amateur || player.roster?.length ? (expertise?.synergy ?? 0) * 0.035 : 0;
  const calling = (expertise?.calling ?? 0) * (role === 'IGL' || role === 'Support' ? 0.05 : 0.02);
  const currentAim = aimBase + feelEffect - fatigueDebuff - tiltDebuff + (expertise?.duel ?? 0) * 0.04 + composure;
  const personalPower = clamp(currentAim, 5, 99) + roleMods.personalPower;
  const teamPower = deriveTeamPower(player, context) + roleMods.teamPower + coordination + calling;

  // 辅助和指挥也可以靠道具配合、临场判断补足枪法差距。保留原有的
  // 枪法路线，战术贡献仅用于胜负，不会凭空增加击杀或爆头。
  const composureBase = (stats.mentality * 0.7 + stats.experience * 0.3) / 20 * 100;
  const tacticalPower = role === 'Support'
    ? (decisionBase + composureBase) / 2
    : role === 'IGL' ? decisionBase : aimBase;
  const tacticalContribution = Math.max(0, tacticalPower - aimBase) * 0.7;
  const impactPower = clamp(currentAim + tacticalContribution, 5, 99) + roleMods.personalPower;

  // ── 对手强度 ──────────────────────────────────────────────────
  const enemyPower = deriveEnemyPower(context);

  // ── 胜率 ──────────────────────────────────────────────────────
  const weights = matchWeights(context.progressionTier);
  const matchPower = impactPower * weights.personal + teamPower * weights.team;
  const powerAdv = matchPower - enemyPower;
  const stabilityBonus = (stats.mentality / 20 - 0.5) * 0.08;
  const matchWinrateDelta = activeMatchBuffs.reduce((sum, buff) => sum + (buff.matchWinrateDelta ?? 0), 0);
  // A star can carry a map. Four inexperienced teammates still have to win
  // their own duels and play the objective, particularly over a long Major.
  let ceiling = 0.95;
  if (context.progressionTier === 'major') {
    const lineup = player.team && player.roster?.length ? rosterAveragePower(player.roster) : 0;
    const opposition = Math.min(14, context.opponent?.power ?? 14);
    const deficit = Math.max(0, opposition - lineup - 3);
    ceiling = 0.05 + 0.9 * Math.exp(-0.32 * deficit);
  }
  const winProb = Math.max(0.05, Math.min(ceiling,
    0.5 + powerAdv / 60 + stabilityBonus + matchWinrateDelta + (context.map?.advantage ?? 0) * 0.05,
  ));
  return { winProb, stats, activeMatchBuffs, personalPower, decisionBase, enemyPower, roleMods, feel };
}

export function previewMatchRound(player: Player, context: MatchContext) {
  if (!context.map) return undefined;
  return prepareKeyRound(player, context.map, matchStrength(player, context).winProb).preview;
}

// Older callers without a scheduled map (e.g. emergency substitutions) keep
// their original RNG sequence and do not generate a fictional player call.
function simpleScore(winProb: number, rng: () => number) {
  const won = rng() < winProb;

  // ── 比分（先到 13 局）：强弱差影响分差，爆冷局通常更接近 ─────────────
  const winnerConfidence = won ? winProb : 1 - winProb;
  const confidenceMargin = Math.max(0, winnerConfidence - 0.5);
  const upsetTightener = winnerConfidence < 0.5 ? -2 : 0;
  const margin = clamp(
    Math.round(3 + confidenceMargin * 12 + (rng() - 0.5) * 4 + upsetTightener),
    2,
    11,
  );
  const loserScore = clamp(13 - margin, 2, 11);
  const enemyScore = won ? loserScore : 13;
  const teamScore = won ? 13 : loserScore;
  return { won, teamScore, enemyScore };
}

export function simulateMatch(
  player: Player,
  contextOrDifficulty: MatchContext | number,
  rng: () => number,
  choiceId = 'match-play',
): MatchSimResult {
  const context = normalizeMatchContext(contextOrDifficulty);
  const { winProb, stats, activeMatchBuffs, personalPower, decisionBase, enemyPower, roleMods, feel } =
    matchStrength(player, context);
  const roundCall = context.map ? prepareKeyRound(player, context.map, winProb).resolve(choiceId) : undefined;
  const { won, teamScore, enemyScore } = roundCall
    ? { won: roundCall.mapWon, teamScore: roundCall.finalTeamScore, enemyScore: roundCall.finalEnemyScore }
    : simpleScore(winProb, rng);
  const totalRounds = teamScore + enemyScore;

  // ── 个人 K / D / A：按每回合参与生成，避免短局被 K/D 下限抬高 ───────
  const aimScore = personalPower / 100;
  const decisionScore = decisionBase / 100;
  const stabilityScore = stats.mentality / 20;
  const enemyPressure = enemyPower / 100;
  const lostRoundPressure = enemyScore / totalRounds;

  // Open-circuit opponents vary widely in strength. Judge the player's
  // output relative to that field, with more variance in short series.
  // Keep the same random draw and the already resolved map result.
  const performance = rng() - 0.5;
  const openCircuit = !player.team && player.amateur;
  const kpr = clamp(openCircuit ?
    0.65 +
      (aimScore - enemyPressure) * 0.52 +
      (decisionScore - enemyPressure) * 0.12 +
      (won ? 0.04 : -0.03) +
      performance * (totalRounds < 22 ? 0.58 : 0.46)
    : 0.58 +
      (aimScore - 0.50) * 0.35 +
      (decisionScore - 0.50) * 0.10 +
      (won ? 0.04 : -0.03) +
      performance * 0.16,
    0.25,
    1.10,
  );
  const dpr = clamp(
    0.52 +
      (enemyPressure - 0.50) * 0.22 +
      (lostRoundPressure - 0.50) * 0.35 -
      (stabilityScore - 0.50) * 0.08 +
      (rng() - 0.5) * 0.14,
    0.25,
    1.05,
  );
  const apr = clamp(
    0.12 + decisionScore * 0.12 + (rng() - 0.5) * 0.08,
    0.04,
    0.35,
  );

  const kills = clamp(Math.round(kpr * totalRounds), 0, 40);
  const deaths = clamp(Math.round(dpr * totalRounds), 1, 30);
  const assists = clamp(Math.round(apr * totalRounds), 0, 15);

  // ── 爆头率：先按击杀数生成爆头击杀，再反推比例 ────────────────────
  const hsChance = clamp(
    0.22 + aimScore * 0.28 + feel * 0.025 + (rng() - 0.5) * 0.12,
    0.10,
    0.75,
  );
  const headshotKills = clamp(Math.round(kills * hsChance), 0, kills);
  const headshotRate = kills > 0 ? headshotKills / kills : 0;

  // ── Rating：每回合贡献模型，低击杀小样本不再只因 K/D 高而抬分 ─────
  const actualKpr = kills / totalRounds;
  const actualDpr = deaths / totalRounds;
  const actualApr = assists / totalRounds;
  const decisionMod = (decisionBase - 50) / 100 * 0.10;
  const resultModifier = won ? 0.05 : -0.05;
  const marginBonus =
    Math.abs(teamScore - enemyScore) >= 8 ? 0.05 :
    Math.abs(teamScore - enemyScore) >= 5 ? 0.03 :
    Math.abs(teamScore - enemyScore) >= 2 ? 0.01 :
    0;
  const rawRating =
    0.34 +
    actualKpr * 0.98 -
    actualDpr * 0.24 +
    actualApr * 0.18 +
    headshotRate * 0.10 +
    decisionMod +
    resultModifier +
    marginBonus;
  const matchRatingDelta = activeMatchBuffs.reduce((sum, buff) => sum + (buff.matchRatingDelta ?? 0), 0);
  const rating = round2(clamp(rawRating + matchRatingDelta + roleMods.rating, 0.50, 2.50));

  // ── 状态变化 ─────────────────────────────────────────────────
  const ratingVsAvg = rating - 1.0;
  // 新人或辅助赢图时也可能低于 1.0 Rating。赢图保底稳住手感，
  // 避免在 BO3 中越赢越冷；高表现仍能进一步提升手感。
  const feelDelta = clamp(Math.round(ratingVsAvg * 3 * 2) / 2, won ? 0 : -2, 2);
  // fatigueDelta: 比赛消耗，20–32
  const fatigueMultiplier = product(activeMatchBuffs
    .map((buff) => buff.matchFatigueMultiplier)
    .filter((value): value is number => typeof value === 'number'));
  const fatigueDelta = Math.round((20 + (totalRounds - 16) * 1.5) * fatigueMultiplier);
  // tiltDelta: 爆冷输球 → 心态波动
  let tiltDelta = 0;
  if (!won && winProb > 0.65) tiltDelta += 1;
  if (!won && winProb > 0.80) tiltDelta += 1;
  if (won && winProb < 0.35) tiltDelta -= 1; // 逆转胜 → 反而平稳

  const opponentName = context.opponent?.name ?? player.pendingMatch?.opponent?.name;
  const summary = buildSummary(
    { kills, deaths, assists, headshotRate, rating, teamScore, enemyScore },
    player,
    won,
    fatigueDelta,
    winProb,
    opponentName,
  );
  const roleSummary = roleMods.summary ? ` ${roleMods.summary}。` : '';
  const callSummary = roundCall
    ? `${roundCall.mapName} 第 ${roundCall.round} 回合，${roundCall.manual ? '你选择' : '队伍采用'}「${roundCall.choice}」，${roundCall.roundWon ? '拿下' : '丢掉'}这一分。`
    : '';

  return {
    won,
    kills,
    deaths,
    assists,
    headshotRate,
    rating,
    teamScore,
    enemyScore,
    summary: callSummary + summary + roleSummary,
    ...(roundCall ? { roundCall } : {}),
    opponentName,
    feelDelta,
    tiltDelta,
    fatigueDelta,
    winProb,
  };
}

export function matchScoreLine(
  teamScore: number,
  enemyScore: number,
  won: boolean,
  opponentName?: string,
  upset = false,
): string {
  const result = opponentName
    ? `${won ? '击败' : '不敌'} ${opponentName}`
    : won ? '取胜' : '落败';
  return `以 ${teamScore}:${enemyScore} ${upset ? '爆冷' : ''}${result}。`;
}

function buildSummary(
  stats: MatchStats,
  player: Player,
  won: boolean,
  fatigueDelta: number,
  winProb: number,
  opponentName?: string,
): string {
  const { kills, deaths, assists, headshotRate, rating, teamScore, enemyScore } = stats;
  const { feel, tilt, fatigue } = player.volatile;
  const upset = won ? winProb < 0.4 : winProb > 0.7;
  const parts = [`你们${matchScoreLine(teamScore, enemyScore, won, opponentName, upset)}`];

  // Feel is the form going into the match. Rating measures the actual outing.
  if (feel >= 1) {
    const form = feel >= 2 ? '火热' : '不错';
    parts.push(`你赛前手感${form}${rating < 1 ? '，但没能把这种状态带进比赛' : ''}。`);
  } else if (feel <= -1) {
    parts.push(`你赛前手感偏冷${rating >= 1 ? '，但在比赛中找回了节奏' : ''}。`);
  }

  const performance = rating >= 1.5 ? '表现抢眼'
    : rating >= 1.2 ? '发挥出色'
    : rating >= 1 ? '发挥稳定'
    : rating >= 0.85 ? '表现平平'
    : '发挥欠佳';
  const headshots = rating >= 1.2 ? `，爆头率 ${Math.round(headshotRate * 100)}%` : '';
  parts.push(`本场你${performance}，${kills} 杀 ${deaths} 死 ${assists} 助攻${headshots}，Rating ${rating.toFixed(2)}。`);

  if (tilt >= 2) parts.push('上场时你的心态已有些波动。');
  if (fatigue >= 80) parts.push('开赛前你的体能已严重透支。');
  else if (fatigue >= 65) parts.push('开赛前你已有些疲惫。');
  else if (fatigueDelta >= 28) parts.push('这场比赛消耗了大量体力。');

  return parts.join('');
}
