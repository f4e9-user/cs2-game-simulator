import { describe, expect, it } from 'vitest';
import { amateurLife } from '../../../../shared/amateur.js';
import { AMATEUR_EVENTS } from '../../data/events/amateur.js';
import { getEventById, getEventRegistry } from '../../data/events/index.js';
import type { GameSession, Player, RoundPlan } from '../../types.js';
import { amateurEventEligible, applyAmateurEvent } from '../amateurEvents.js';
import { pickEvent, toPublicEvent } from '../events.js';
import { applyChoice, createSession, initPlayer } from '../gameEngine.js';
import { addAmateurSquad } from './amateurFixture.js';

function fixture() {
  const s = createSession(initPlayer({
    name: '夜航', originRegion: '中国', backgroundId: '', traitIds: ['aim-god', 'ice-cold', 'tactical-mind'],
  }), 412);
  s.id = 'local-scrim';
  const a = addAmateurSquad(s);
  return { s, p: s.player, a };
}

function only(p: Player, id: string, roundPlan?: RoundPlan) {
  return pickEvent({ player: p, roundPlan, recentEventIds: [], rng: () => 0,
    excludedEventIds: getEventRegistry().getAll().map(e => e.id).filter(other => other !== id) });
}

function play(s: GameSession, id: string, answer: string) {
  const currentEvent = toPublicEvent(only(s.player, id)!);
  return applyChoice({ ...s, currentEvent, phase: 'event' }, answer);
}

describe('choices in an amateur squad', () => {
  it('admits a personalised offer in the ordinary rookie pool without changing the event template', () => {
    const { s, p, a } = fixture();
    const id = 'amateur-scrim';
    // Sample the real, unfiltered pool, not just a forced prompt.
    const draws = Array.from({ length: 120 }, (_, i) =>
      pickEvent({ player: p, session: s, recentEventIds: [], rng: () => (i + .5) / 120 }));
    const found = draws.filter(e => e?.id === id);
    expect(found.length).toBeGreaterThan(0);
    expect(found.length).toBeLessThan(draws.length / 2);
    expect(found[0]?.narrative).toContain(a.members[0]!.name);
    expect(getEventById(id)?.narrative).toMatch(/^队友/);
    expect(only({ ...p, amateur: undefined }, id)).toBeNull();
    expect(only(p, id, { archetype: 'money', targetCount: 2, servedCount: 1,
      servedEventIds: ['amateur-venue'], hardDecisionCap: 1, servedHardDecisions: 0 })).toBeNull();
  });

  it('never adds a second commitment during an absence, departure, locked roster or agreed break', () => {
    const { p, a } = fixture();
    const id = 'amateur-scrim';
    expect(only(p, id)?.id).toBe(id);
    p.restRounds = 1;
    expect(only(p, id)).toBeNull();
    p.restRounds = 0;
    a.lightPracticeUntil = p.round + 1;
    expect(only(p, id)).toBeNull();
    delete a.lightPracticeUntil;
    a.notice = { memberId: a.members[0]!.id, dueRound: p.round + 2, id: 'notice', chance: 90,
      reason: 'study', message: '我得准备考试。' };
    expect(only(p, id)).toBeNull();
    delete a.notice;
    p.pendingMatch = { tournamentId: 'y1-c-02', tier: 'c', name: '公开赛', resolveYear: 1, resolveWeek: 8, stageIndex: 0 };
    expect(amateurEventEligible(p, id)).toBe(false);
    p.pendingMatch = null;
    a.members.pop();
    expect(only(p, id)).toBeNull();
  });

  it('ties a rematch to the original decision, expires it and never records an official win', () => {
    const { s, a } = fixture();
    const playNow = play(s, 'amateur-scrim', 'play');
    expect(playNow.result.naturalRoll).toBe(0);
    const saved = JSON.parse(JSON.stringify(playNow.session)) as GameSession;
    const later = saved.player;
    expect(later.amateur?.matches).toBe(0);
    expect(later.amateur?.funds).toBe(a.funds - 1);
    expect(later.amateur?.cohesion).toBeGreaterThan(a.cohesion);
    expect(a.stories).toBeUndefined();
    expect(only(later, 'amateur-rematch')?.id).toBe('amateur-rematch');
    expect(only({ ...later, round: s.player.round + 5 }, 'amateur-rematch')).toBeNull();
    const second = play(saved, 'amateur-rematch', 'compare').session.player;
    expect(second.amateur?.stories?.followUp).toBeUndefined();
    expect(only({ ...second, round: second.round + 4 }, 'amateur-rematch')).toBeNull();
    const skip = play(s, 'amateur-scrim', 'notes').session.player;
    expect(only(skip, 'amateur-rematch')).toBeNull();
    expect(amateurLife(a.members[0]!, skip.amateur).schedule).toBeLessThan(amateurLife(a.members[0]!, later.amateur).schedule);
  });

  it('offers a review only for an unreviewed match and caps the effect', () => {
    const { s, p, a } = fixture();
    expect(only(p, 'amateur-replay')).toBeNull();
    a.matches = 2;
    a.cohesion = 99;
    const after = play(s, 'amateur-replay', 'together');
    expect(after.session.player.amateur?.cohesion).toBe(100);
    expect(after.result.passiveEffects.join(' ')).toContain('默契 +1');
    const later = { ...after.session.player, round: p.round + 6 };
    expect(only(later, 'amateur-replay')).toBeNull();
    later.amateur!.matches++;
    expect(only(later, 'amateur-replay')?.id).toBe('amateur-replay');
    later.amateur!.recentSeries = [{ round: later.round - 1, rating: 1.1, won: false, tier: 'c' }];
    expect(only({ ...later, round: later.round + 8 }, 'amateur-replay')).toBeNull();
    later.amateur!.members[0]!.joinedRound = later.round;
    expect(only(later, 'amateur-replay')).toBeNull();
  });

  it('lets the teammate with the tightest schedule raise the issue and changes future pressure', () => {
    const { s, p, a } = fixture();
    const busy = a.members[2]!;
    expect(only(p, 'amateur-calendar')).toBeNull();
    a.lives = { [busy.id]: { ...amateurLife(busy, a), schedule: 56 } };
    expect(only(p, 'amateur-calendar')?.narrative).toContain(busy.name);
    const short = play(s, 'amateur-calendar', 'short').session.player;
    const prep = play(s, 'amateur-calendar', 'prepare').session.player;
    expect(amateurLife(busy, short.amateur).schedule).toBeLessThan(amateurLife(busy, prep.amateur).schedule);
    expect(short.amateur!.cohesion).toBeLessThan(prep.amateur!.cohesion);
    expect(amateurLife(busy, a).schedule).toBe(56);
  });

  it('offsets one training bill for actual work but never pays the player or renews the subsidy', () => {
    const { s, p, a } = fixture();
    expect(only(p, 'amateur-venue')).toBeNull();
    a.funds = 3;
    a.backer = { kind: 'sponsor', name: '本地赞助', untilRound: 9, weekly: 1 };
    expect(only(p, 'amateur-venue')).toBeNull();
    delete a.backer;
    const accepted = play(s, 'amateur-venue', 'help').session;
    const refused = play(s, 'amateur-venue', 'rest').session;
    expect(accepted.player.amateur?.funds).toBe(3);
    expect(refused.player.amateur?.funds).toBe(2);
    expect(accepted.player.stats.money).toBe(refused.player.stats.money);
    applyAmateurEvent(p, accepted.player, 'amateur-venue', 'help', []);
    expect(accepted.player.amateur?.funds).toBe(3);
    expect(accepted.player.volatile.fatigue).toBeGreaterThan(refused.player.volatile.fatigue);
    expect(only(refused.player, 'amateur-open-night')).toBeNull();
    const visit = play(accepted, 'amateur-open-night', 'visit').session.player;
    expect(visit.amateur?.funds).toBe(2);
    expect(only({ ...visit, round: visit.round + 12 }, 'amateur-venue')).toBeNull();
    const changed = { ...p, amateur: { ...a, id: 'different' } };
    applyAmateurEvent(p, changed, 'amateur-venue', 'help', []);
    expect(changed.amateur.funds).toBe(3);
    expect(AMATEUR_EVENTS.every(e => e.choices.every(c => c.check.automatic))).toBe(true);
  });
});
