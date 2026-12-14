import { PLANS_PER_YEAR } from '../../../../shared/calendar.js';
import { describe, expect, it } from 'vitest';
import { lifeMenu, leastExperienced, type LifeCommand } from '../../../../shared/careerLife.js';
import { economyOf } from '../../../../shared/economy.js';
import { resolveLifeStory } from '../../../../shared/lifeStory.js';
import { getEventById } from '../../data/events/index.js';
import { getTournament } from '../../data/tournaments.js';
import { decodeSession, encodeSession } from '../../storage/sessionCodec.js';
import type { GameSession, RoundResult } from '../../types.js';
import { applyLife, settleLife, settlePressure } from '../careerLife.js';
import { generateTeamOffer, joinTeamFromOffer } from '../club.js';
import { applyChoice } from '../choice.js';
import { settleDevelopment, startDevelopment } from '../development.js';
import { settleEconomy } from '../economy.js';
import { toPublicEvent } from '../events.js';
import { buildSessionPayload } from '../insights/index.js';
import { simulateMatch } from '../matchSimulator.js';
import { initPlayer } from '../player.js';
import { makeRng } from '../resolver.js';
import { createSession } from '../session.js';
import { rollTalent } from '../talent.js';
import { canSignUpForTournament, tournamentOpportunityStatus } from '../tournamentEligibility.js';

function pro() {
  const base = initPlayer({ name: '洛川', traitIds: ['tactical-mind', 'aim-god', 'ice-cold'], backgroundId: '' });
  const talent = rollTalent('realistic', makeRng(122));
  const p = startDevelopment(base, resolveLifeStory({ mode: 'realistic' }, 7), talent);
  p.stats.money = 5000;
  const s = createSession(
    { ...p, age: 28, stage: 'pro', fame: 72, round: 12, week: 13, year: 1, stress: 10 },
    377,
  );
  s.talent = talent;
  const offer = generateTeamOffer('club-meteor-prime', s);
  s.player = joinTeamFromOffer(s, s.player, { ...offer, teamStatus: 'starter' }, { contractDispute: false });
  s.player.economy = economyOf(s.player);
  s.player.pendingDeparture = undefined;
  return s;
}

function pick(s: GameSession, type: LifeCommand['type'], id: string) {
  s.player = applyLife(s, { type, id, round: s.player.round });
}

const final: RoundResult = {
  eventTitle: 'Major',
  choiceLabel: '确认',
  roll: 10,
  dc: 0,
  narrative: '',
  statChanges: {},
  newStats: { agility: 10, constitution: 10, intelligence: 10, mentality: 10, experience: 10, money: 5000 },
  stageBefore: 'pro',
  stageAfter: 'pro',
  tagsAdded: [],
  tagsRemoved: [],
  qualificationChanges: [],
  stressChange: 0,
  fatigueChange: 0,
  feelChange: 0,
  tiltChange: 0,
  fameChange: 0,
  buffsAdded: [],
  createdAt: '',
  eventType: 'match',
  eventId: 'tournament-y1-major-01--5',
  seriesStepKind: 'final',
  round: 13,
  playedRound: 13,
  matchStats: {
    kills: 16,
    deaths: 12,
    assists: 4,
    headshotRate: 0.45,
    rating: 1.18,
    teamScore: 13,
    enemyScore: 10,
  },
  choiceId: 'confirm',
  success: true,
  passiveEffects: [],
};
function next(s: GameSession, result: RoundResult) {
  const world = {
    ...s,
    player: { ...s.player, round: s.player.round + 1, week: s.player.week + 1, actionPoints: 100 },
  };
  settlePressure(s, world.player, undefined, result.passiveEffects);
  world.player = settleDevelopment(s, world.player, result).player;
  settleLife(s, world, result);
  world.player = settleEconomy(s.player, world.player, result, 0, false, true);
  return world;
}
function quiet(s: GameSession) {
  return next(s, {
    ...final,
    eventType: 'routine',
    eventId: 'routine-standard',
    matchStats: undefined,
    round: s.player.round + 1,
    seriesStepKind: undefined,
    passiveEffects: [],
    statChanges: {},
    stressChange: 0,
    fatigueChange: 0,
    fameChange: 0,
  });
}

describe('career projects and personal commitments', () => {
  it('charges the verified buyout, settles owed salary, and respects active tournaments', () => {
    const s = pro();
    const p = s.player;
    const cost = lifeMenu(p).find((o) => o.command.id === 'buyout')!.cost;
    p.pendingMatch = { tournamentId: 'y1-major-01' } as NonNullable<typeof p.pendingMatch>;
    expect(() => pick(s, 'project', 'buyout')).toThrow();
    p.pendingMatch = null;
    pick(s, 'project', 'buyout');
    expect(s.player.team).toBeNull();
    expect(s.player.economy?.pending?.services).toBe(-cost);
    expect(s.player.stats.money).toBe(p.stats.money - cost + (s.player.economy?.pending?.pay ?? 0));
    expect(() => pick(s, 'project', 'buyout')).toThrow();
  });
  it('a rehab programme preserves mandatory time off, a family home is not a second rental', () => {
    const s = pro();
    s.player.restRounds = 2;
    s.player.volatile.fatigue = 60;
    pick(s, 'project', 'rehab');
    expect(s.player.restRounds).toBe(2);
    expect(() => pick(s, 'project', 'base')).toThrow();
    const w = quiet(s);
    expect(w.player.volatile.fatigue).toBe(55);
    expect(w.player.economy?.accounts.at(-1)).toMatchObject({ services: -180, other: 0 });
    w.player.restRounds = 0;
    pick(w, 'project', 'home');
    const closing = quiet(quiet(quiet(w)));
    expect(closing.player.stress).toBe(5);
    expect(closing.player.economy?.accounts.at(-1)?.rent).toBe(0);
    expect(() => pick(closing, 'project', 'home')).toThrow();
  });
  it('pays exactly four brand quarters using private opinion and real heat, then stops', () => {
    for (const level of [0, 100]) {
      let s = pro();
      s.sentiment = level;
      pick(s, 'project', 'brand');
      const opening = s.player.stats.money;
      for (let i = 1; i <= 60; i++) {
        s.player.economy!.heat = level;
        s = quiet(s);
        expect(s.player.economy!.accounts.at(-1)!.media).toBe(level && !(i % 12) && i <= 48 ? 320 : 0);
      }
      expect(s.player.stats.money - opening).toBe(level ? 1280 : 0);
      expect(s.player.life?.brandStart).toBeUndefined();
    }
  });
  it('trains a specific teammate over four weeks and logs one accomplishment', () => {
    let s = pro();
    const t = leastExperienced(s.player)!;
    pick(s, 'goal', 'mentor');
    expect(() => pick(s, 'goal', 'wealth')).toThrow();
    for (let i = 0; i < 4; i++) {
      pick(s, 'project', 'guide');
      expect(() => pick(s, 'project', 'guide')).toThrow();
      s = quiet(s);
    }
    expect(s.player.roster?.find((v) => v.id === t.id)?.stats.experience).toBe(t.stats.experience + 1);
    expect(s.player.life?.goal?.complete).toBe(true);
    expect(s.player.life?.legacy.filter((t) => t === '薪火相传')).toHaveLength(1);
  });
  it('requires a deliberate final season and retires on its actual last week', () => {
    const s = pro();
    Object.assign(s.player, { year: 13, round: 13 * PLANS_PER_YEAR - 1, week: PLANS_PER_YEAR });
    expect(lifeMenu(s.player).find((o) => o.command.id === 'last')?.confirm).toContain('退役');
    pick(s, 'goal', 'last');
    const ending = applyChoice(
      { ...s, phase: 'event', currentEvent: toPublicEvent(getEventById('routine-standard')!) },
      'structured-training',
      20,
    ).session;
    expect(ending.player.round).toBe(13 * PLANS_PER_YEAR);
    expect(ending.status).toBe('ended');
    expect(ending.player.life?.goal?.complete).toBe(false);
  });
  it('keeps a realistic rookie goal through a promotion without lowering the senior goal', () => {
    const s = pro();
    s.player.stage = 'rookie';
    pick(s, 'goal', 'prove');
    expect(s.player.life?.goal).toMatchObject({ target: 1, minimumRating: 0.85 });
    s.player.stage = 'youth';
    s.history = [
      { ...final, eventId: 'tournament-y1-b-01--0', matchStats: { ...final.matchStats!, rating: 0.87 } },
    ];
    expect(quiet(s).player.life?.goal?.complete).toBe(true);
    const senior = pro();
    pick(senior, 'goal', 'prove');
    expect(senior.player.life?.goal).toMatchObject({ target: 3, minimumRating: 1.1 });
  });
  it('counts the official score once even with a map and a subsequent interview', () => {
    const s = pro();
    pick(s, 'goal', 'major');
    s.history = [{ ...final, seriesStepKind: 'map' }];
    expect(quiet(s).player.life?.goal?.progress).toBe(0);
    s.history.push(final);
    const w = quiet(s);
    expect(w.player.life?.goal?.complete).toBe(true);
    expect(w.player.development?.majorMatches).toBe(1);
    expect(quiet(w).player.development?.majorMatches).toBe(1);
  });
  it('tracks pressure and reactions separately from public heat and never sends the hidden number', async () => {
    const s = pro();
    s.player.economy!.recent = [10, 11, 13].map((round) => ({
      round,
      won: false,
      strong: true,
      title: false,
      rating: 0.85,
    }));
    s.history = [{ ...final, success: false }];
    let w = quiet(s);
    expect(w.player.life?.scar?.title).toContain('奖杯');
    expect(w.player.stress).toBeGreaterThan(s.player.stress + 10);
    expect(w.player.life?.spotlight?.kind).toBe('losses');
    const old = w.sentiment!;
    pick(w, 'press', 'speak');
    expect(w.sentiment).toBeGreaterThan(old);
    expect(() => pick(w, 'press', 'speak')).toThrow();
    w = await decodeSession(await encodeSession(w));
    expect(w.sentiment).toBe(old + 7);
    expect(buildSessionPayload(w)).not.toHaveProperty('sentiment');
    w.history.push({ ...final, round: 14, playedRound: 14 });
    expect(quiet(w).player.life?.scar).toBeUndefined();
  });
  it('allows a booking after review, without a live opportunity during the suspension', () => {
    const s = pro();
    const major = getTournament('y1-major-01')!;
    s.player.management!.rotation = { untilRound: 16, scrims: 0 };
    s.player.team!.tier = 'top';
    expect(canSignUpForTournament(s.player, major, 200, 15)).toBe(false);
    expect(tournamentOpportunityStatus(s.player, major, 200, 15)).toContain('轮休');
    s.player.management!.rotation.untilRound = 14;
    expect(canSignUpForTournament(s.player, major, 200, 15)).toBe(true);
  });
  it('retains an upset chance without allowing a superstar to carry four rookies through a Major as favourites', () => {
    const s = pro();
    const p = s.player;
    Object.assign(p.stats, { agility: 20, experience: 20, intelligence: 20, mentality: 20 });
    const run = (skill: number) => {
      const roster = p.roster!.map((t) => ({
        ...t,
        stats: { agility: skill, intelligence: skill, mentality: skill, experience: skill },
      }));
      return simulateMatch(
        { ...p, roster },
        {
          progressionTier: 'major',
          tier: 'major',
          entryType: 'invite',
          effectiveDifficulty: 5,
          stageIndex: 3,
          opponent: { power: 17, vrsScore: 190, form: 0 },
        },
        makeRng(44),
      ).winProb;
    };
    expect(run(5)).toBeGreaterThan(0);
    expect(run(5)).toBeLessThan(0.2);
    expect(run(14)).toBeGreaterThan(run(5) * 2);
  });
});
