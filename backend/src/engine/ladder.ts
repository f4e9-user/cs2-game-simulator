import { LADDER_BANDS, LADDER_BATCH, LADDER_FORM, LADDER_START, ladderBand, ladderRestricted, type LadderRecord } from '../../../shared/ladder.js';
import { academyParentId } from '../../../shared/clubNames.js';
import { CLUBS } from '../data/clubs.js';
import type { GameSession, Player, RoundResult } from '../types.js';
import { generateTeamOffer } from './club.js';
import { makeRng } from './resolver.js';
import { hashString } from './utils.js';
import { clubForSeason, deriveRosterNeed } from './worldClubs.js';

// No hidden talent roll, fame, team status or official match Rating is an
// input to matchmaking. An excellent individual session can still lose games.
function skill(p: Player) {
  return p.stats.agility * .60 + p.stats.intelligence * .22 + p.stats.mentality * .18;
}

export function playLadder(session: Pick<GameSession, 'player' | 'id'>, practicedWell: boolean) {
  const p = session.player;
  const last = p.ladder;
  const start = last?.elo ?? LADDER_START;
  const games = last?.games ?? 0;
  const rng = makeRng(hashString(`${session.id}:ladder:${p.round}:${games}`));
  const { feel, tilt, fatigue } = p.volatile;
  const effective = 1000 + (skill(p) - 4.6) * 235 + (p.traits.includes('ranked-warrior') ? 80 : 0)
    + feel * 28 - tilt * 42 - Math.max(fatigue - 40, 0) * 3 - Math.max(p.stress - 50, 0) * 2
    + (practicedWell ? 40 : -90);
  let elo = start;
  let peak = last?.peak ?? start;
  let wins = 0;
  const recent = [...(last?.recent ?? [])];
  for (let i = 0; i < LADDER_BATCH; i++) {
    const opponent = Math.max(100, elo + Math.round((rng() - .5) * 240));
    const expected = 1 / (1 + 10 ** ((opponent - elo) / 700));
    const won = rng() < .5 + .36 * Math.tanh((effective - opponent) / 540);
    elo = Math.max(100, elo + Math.round(50 * (Number(won) - expected)));
    peak = Math.max(peak, elo);
    wins += Number(won);
    recent.push(won);
  }
  const change = elo - start;
  const ladder: LadderRecord = {
    ...last, elo, peak, games: games + LADDER_BATCH, wins: (last?.wins ?? 0) + wins,
    recent: recent.slice(-LADDER_FORM), lastRound: p.round, lastChange: change,
  };
  const report = `天梯 ${wins} 胜 ${LADDER_BATCH - wins} 负，${elo} 分（${change > 0 ? '+' : ''}${change}）。`;
  return { ladder, report };
}

type Band = typeof LADDER_BANDS[number];

// League slots can change hands. Track the organisation that actually
// contacted the player, and review its current needs again before bidding.
function selectScout(s: GameSession, band: Band, rng: () => number) {
  const p = s.player;
  const role = p.activeRole ?? p.preferredRole;
  const pool = s.worldClubs?.runtimeByClubId;
  let best = -Infinity;
  let selected: LadderRecord['scouting'];
  for (const definition of CLUBS) {
    const runtime = pool?.[definition.id];
    if (!runtime || runtime.tier !== band.tier || definition.isRival || academyParentId(definition.id)) continue;
    const club = clubForSeason(definition, s);
    const sameRegion = p.originRegion === club.region;
    const fit = role && deriveRosterNeed(runtime).neededRoles.includes(role);
    const demand = (fit ? 2 : 0) + Math.max(0, -runtime.currentForm / 18)
      + Math.max(0, (60 - runtime.rosterStability) / 15);
    const preference = sameRegion ? 2 : club.originPreference === 'local-core' ? -2
      : (p.development?.english ?? 30) >= 50 ? .5 : 0;
    const score = demand + preference + rng() * 5;
    if (score > best) {
      selected = { clubId: club.id, orgId: runtime.business?.orgId ?? club.id,
        name: club.name, tier: band.tier, startGames: p.ladder!.games };
      best = score;
    }
  }
  return selected;
}

const evaluations = {
  'semi-pro': { minimum: 7.4, chance: .55 },
  pro: { minimum: 9.7, chance: .32 },
  top: { minimum: 12.5, chance: .10 },
};

// Only the full world settlement reads lineups or creates a contract. Routine
// action calls (including replaying plans) stay on the small player projection.
export function settleLadder(before: GameSession, world: GameSession, result: Pick<RoundResult, 'passiveEffects'>) {
  const p = world.player;
  const previous = p.ladder;
  if (!previous || world.player.round <= before.player.round) return;
  const watching = previous.scouting;
  const active = previous.lastRound === before.player.round;
  const unavailable = p.team || p.stage === 'retired' || before.player.pendingApplication ||
    p.pendingApplication || p.pendingOffer || ladderRestricted(p);
  if (unavailable || p.round - previous.lastRound > 4) {
    if (watching) p.ladder = { ...previous, scouting: undefined, note: undefined };
    return;
  }
  if (!active || p.restRounds > 0 || p.pendingMatch || p.amateurScout || (previous.reviewAfter ?? 0) > p.round) return;
  const rng = makeRng(hashString(`${world.id}:scout:${previous.games}:${p.round}`));
  const publish = (note: string, cooldown = 0, scouting?: LadderRecord['scouting']) => {
    p.ladder = { ...previous, scouting, note, reviewAfter: p.round + cooldown };
    result.passiveEffects.push(note);
  };
  if (!watching) {
    const band = ladderBand(previous);
    if (!band) return;
    const scout = selectScout(world, band, rng);
    if (scout) publish(`${scout.name} 的分析师注意到了你在 ${previous.elo} 分段的表现，想再看 ${band.sample} 场天梯录像。`, 0, scout);
    return;
  }

  const team = world.worldClubs?.runtimeByClubId[watching.clubId];
  if (!team || academyParentId(watching.clubId) || (team.business?.orgId ?? team.clubId) !== watching.orgId || team.tier !== watching.tier) {
    publish(`${watching.name} 的阵容计划有变，本次天梯考察结束。`, 1);
    return;
  }
  const band = LADDER_BANDS.find(b => b.tier === watching.tier)!;
  const watched = previous.games - watching.startGames;
  if (watched < band.sample) return;
  const rules = evaluations[band.tier];
  const recent = previous.recent.filter(Boolean).length / previous.recent.length;
  if (previous.elo < band.elo - 50 || recent < .45) {
    publish(`${watching.name} 暂时搁置了试训。分析师希望看到你在 ${band.elo} 分附近稳定赢球。`, 3);
    return;
  }
  if (skill(p) < rules.minimum) {
    publish(`${watching.name} 的教练看完了录像，建议你加强系统训练和心理训练，再来冲击试训席位。`, 4);
    return;
  }
  const role = p.activeRole ?? p.preferredRole;
  const fit = role && deriveRosterNeed(team).neededRoles.includes(role);
  const form = Math.max(0, recent - .5) + Math.max(0, previous.elo - band.elo) / 1200;
  const interest = rules.chance * (1 + form + (fit ? .4 : 0) + (team.currentForm < -10 ? .25 : 0));
  if (rng() >= Math.min(.9, interest)) {
    publish(`${watching.name} 看完了你的高分局。本轮补强没有为你留出位置，其他战队仍可发来邀请。`, 3);
    return;
  }
  p.pendingOffer = {
    ...generateTeamOffer(team.clubId, world), teamStatus: 'trial', teamStatusUntilRound: p.round + 8,
    joinMode: 'trial-sixth', ladderInvite: {
      tier: band.tier, elo: previous.elo, games: previous.games, watched, orgId: watching.orgId,
    },
  };
  publish(`${watching.name} 的分析师向教练组推荐了你。对方已发来一队试训合同，你可以查看报价再决定。`, 3);
}
