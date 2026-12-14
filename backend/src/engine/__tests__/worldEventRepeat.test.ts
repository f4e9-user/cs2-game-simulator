import { describe, expect, it } from 'vitest';
import {
  AI_EVENT_PICK_COOLDOWN, buildAiPickCandidates, makeCachedAiEvent, markAiEventActive,
  parseAiEventCache, recordAiEventUsed, releaseActiveAiEvent, resolveAiEventById,
} from '../../ai/eventCache.js';
import { localWorldEvent } from '../../ai/localWorldEvent.js';
import { applyChoice, createSession, initPlayer } from '../gameEngine.js';
import { pickEvent, pickRoundEvent, toPublicEvent } from '../events.js';
import { composeRoundPlan } from '../roundPlan.js';

function setup() {
  const player = initPlayer({ name: '小林', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '' });
  // Weeks 17–20 are the review theme. Retain the original cache ages.
  player.round = 19;
  player.week = 20;
  const story = JSON.stringify({
    title: '复盘里的节奏问题',
    scene: '你看完录像，依然想不清那几分钟的问题。',
    think: ['再看一遍', '你找到了答案。', '你仍然没有头绪。'],
    rest: ['出去散步', '你放松了下来。', '你放不下这个问题。'],
  });
  const world = (round: number) => localWorldEvent(story, { ...player, round })![0]!;
  return { player, first: world(17), second: world(18) };
}

describe('one-off local world events', () => {
  it.each([true, false])('keeps the pending choice resolvable but never repeats it after cooldown (active: %s)', (active) => {
    const { player, first } = setup();
    const cache = { version: 2 as const, active: null, entries: [makeCachedAiEvent(first, player)] };
    // A follow-up may still be in entries when /choice marks it used before resolution.
    const pending = active ? markAiEventActive(cache, first) : cache;
    const used = releaseActiveAiEvent(recordAiEventUsed(pending, first.id, player.round), player);
    expect(resolveAiEventById(used, first.id)).toBe(first);
    const later = { ...player, round: player.round + AI_EVENT_PICK_COOLDOWN };
    const saved = parseAiEventCache(JSON.stringify(used), later).cache;
    expect(buildAiPickCandidates(saved, later)).toEqual([]);
    expect(releaseActiveAiEvent(saved, later).entries).toEqual([]);
  });

  it('uses history if an old array cache lost the use counters', () => {
    const { player, first, second } = setup();
    const session = createSession(player, 1);
    session.currentEvent = toPublicEvent(first, player.rivals, player.roster ?? []);
    const { result } = applyChoice(session, 'analyze', 0, [first]);
    const later = { ...player, round: 27, week: 28 };
    const legacy = parseAiEventCache(JSON.stringify([first, second]), later, [result]).cache;
    expect(buildAiPickCandidates(legacy, later, [result]).map(c => c.event.id)).toEqual([second.id]);
  });

  it('falls back to an ordinary event when another world story would win the same week', () => {
    const { player, first, second } = setup();
    const plan = composeRoundPlan({ player }, first)!;
    const ctx = { player, recentEventIds: [first.id], rng: () => 0, aiEvents: [second] };
    expect(pickEvent(ctx)?.id).toBe(second.id);
    const followup = pickRoundEvent(ctx, plan);
    expect(followup).not.toBeNull();
    expect(followup?.id).not.toMatch(/^ai-world-/);
    const nextPlan = composeRoundPlan({ player }, followup!)!;
    expect(pickRoundEvent(ctx, nextPlan)?.id).toBe(second.id);
  });
});
