import { describe, expect, it } from 'vitest';
import { applyAction, applyChoice, createSession, initPlayer } from '../gameEngine.js';
import { toPublicEvent } from '../events.js';
import type { EventDef, EventSequence, Player } from '../../types.js';
import type { InitInput } from '../gameEngine.js';

function event(id: string, title: string): EventDef {
  return {
    id,
    type: 'life',
    title,
    narrative: `${title} narrative`,
    stages: ['rookie', 'youth', 'second', 'pro'],
    difficulty: 0,
    choices: [
      {
        id: 'continue',
        label: '继续',
        description: '推进流程',
        check: { primary: 'mentality', dc: 0 },
        success: { narrative: `${title} success` },
        failure: { narrative: `${title} failure` },
      },
    ],
  };
}

function player(): Player {
  return {
    ...initPlayer({
      name: 'SequenceTester',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    }),
    stats: {
      agility: 10,
      intelligence: 10,
      mentality: 10,
      experience: 10,
      constitution: 10,
      money: 20,
    },
    round: 8,
    year: 1,
    week: 8,
    actionPoints: 75,
    stage: 'rookie',
  };
}

function sequence(events: EventDef[]): EventSequence {
  return {
    id: 'seq-test-1',
    type: 'test-sequence',
    currentIndex: 0,
    startedRound: 8,
    mustCompleteInCurrentRound: true,
    status: 'active',
    context: {},
    steps: events.map((generatedEvent, index) => ({
      id: `step-${index + 1}`,
      generatedEvent,
      completeSequenceAfter: index === events.length - 1,
    })),
  };
}

describe('event sequence', () => {
  it('uses rngSeed to create deterministic session identifiers', () => {
    const input: InitInput = {
      name: 'SeedTester',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    };
    const sameA = createSession(initPlayer(input), 123);
    const sameB = createSession(initPlayer(input), 123);
    const different = createSession(initPlayer(input), 124);

    expect(sameA.id).toBe(sameB.id);
    expect(sameA.apiToken).toBe(sameB.apiToken);
    expect(sameA.id).not.toBe(different.id);
    expect(sameA.apiToken).not.toBe(different.apiToken);
  });

  it('keeps non-final steps in the same round and advances only after final step', () => {
    const events = [
      event('seq-step-1', 'Step 1'),
      event('seq-step-2', 'Step 2'),
      event('seq-step-3', 'Step 3'),
    ];
    const base = createSession(player(), 1);
    const session = {
      ...base,
      phase: 'event' as const,
      currentEvent: toPublicEvent(events[0]!),
      activeEventSequence: sequence(events),
    };

    const first = applyChoice(session, 'continue');
    expect(first.session.player.round).toBe(8);
    expect(first.session.player.week).toBe(8);
    expect(first.session.player.actionPoints).toBe(75);
    expect(first.session.phase).toBe('event');
    expect(first.session.currentEvent?.id).toBe('seq-step-2');
    expect(first.result.sequenceId).toBe('seq-test-1');
    expect(first.result.sequenceStepIndex).toBe(1);
    expect(first.result.sequenceFinal).toBe(false);

    const second = applyChoice(first.session, 'continue');
    expect(second.session.player.round).toBe(8);
    expect(second.session.currentEvent?.id).toBe('seq-step-3');
    expect(second.result.sequenceStepIndex).toBe(2);
    expect(second.result.sequenceFinal).toBe(false);

    const third = applyChoice(second.session, 'continue');
    expect(third.session.player.round).toBe(9);
    expect(third.session.player.week).toBe(9);
    expect(third.session.phase).toBe('action');
    expect(third.session.currentEvent).toBeNull();
    expect(third.session.activeEventSequence).toBeUndefined();
    expect(third.result.sequenceStepIndex).toBe(3);
    expect(third.result.sequenceFinal).toBe(true);
    expect(third.session.history.map((item) => item.sequenceId)).toEqual([
      'seq-test-1',
      'seq-test-1',
      'seq-test-1',
    ]);
  });

  it('counts capped stress and insolvency once per week across a three-step story', () => {
    const events = ['a', 'b', 'c'].map((id) => event(id, id));
    for (const step of events) step.choices[0]!.check.automatic = true;
    const p = player();
    p.stats.money = 0;
    p.stats.mentality = 5;
    p.stress = 100;
    p.stressMaxRounds = 2;
    p.consecutiveBrokeRounds = 1;
    const session = {
      ...createSession(p, 1),
      phase: 'event' as const,
      currentEvent: toPublicEvent(events[0]!),
      activeEventSequence: sequence(events),
    };

    const first = applyChoice(session, 'continue');
    const second = applyChoice(first.session, 'continue');
    for (const step of [first, second]) {
      expect(step.session.status).toBe('active');
      expect(step.session.player.stressMaxRounds).toBe(2);
      expect(step.session.player.consecutiveBrokeRounds).toBe(1);
      expect(step.result.passiveEffects.some((effect) => effect.startsWith('stress-pegged-'))).toBe(false);
    }

    const final = applyChoice(second.session, 'continue');
    expect(final.session.player.stressMaxRounds).toBe(3);
    expect(final.session.player.consecutiveBrokeRounds).toBe(2);
    expect(final.result.passiveEffects).toContain('stress-pegged-3');
    expect(final.session.ending).toBe('stress_breakdown');
    expect(final.session.history.map((step) => step.playedRound)).toEqual([9, 9, 9]);
    expect(final.session.player.stats.mentality).toBe(4);
    const effects = final.session.history.flatMap((step) => step.passiveEffects);
    expect(effects.filter((effect) => effect === 'broke-mentality-drain')).toHaveLength(1);
    expect(effects.filter((effect) => effect === 'stress-from-broke')).toHaveLength(1);
  });

  it('applies insolvency penalties when funds first run out in the middle of a week', () => {
    const events = ['a', 'b', 'c'].map((id) => event(id, id));
    for (const step of events) step.choices[0]!.check.automatic = true;
    events[1]!.choices[0]!.success.resourceDelta = { money: -20 };
    const session = {
      ...createSession(player(), 1),
      phase: 'event' as const,
      currentEvent: toPublicEvent(events[0]!),
      activeEventSequence: sequence(events),
    };
    const first = applyChoice(session, 'continue');
    const second = applyChoice(first.session, 'continue');
    const final = applyChoice(second.session, 'continue');
    expect(first.result.passiveEffects).not.toContain('stress-from-broke');
    expect(second.result.passiveEffects).toContain('stress-from-broke');
    expect(second.session.player.consecutiveBrokeRounds).toBe(0);
    expect(final.result.passiveEffects).not.toContain('stress-from-broke');
    expect(final.session.player.consecutiveBrokeRounds).toBe(1);
    expect(final.session.player.stats.mentality).toBe(9);
  });

  it('resets weekly streaks at settlement and charges passive mentality stress just once', () => {
    const events = ['a', 'b', 'c'].map((id) => event(id, id));
    const session = {
      ...createSession({
        ...player(), stress: 55, stressMaxRounds: 2, consecutiveBrokeRounds: 2,
        tags: ['breaking-down'],
      }, 1),
      phase: 'event' as const,
      currentEvent: toPublicEvent(events[0]!),
      activeEventSequence: sequence(events),
    };

    const first = applyChoice(session, 'continue');
    const second = applyChoice(first.session, 'continue');
    for (const step of [first, second]) {
      expect(step.session.player.stressMaxRounds).toBe(2);
      expect(step.session.player.consecutiveBrokeRounds).toBe(2);
      expect(step.result.passiveEffects).not.toContain('stress-eased');
    }

    const final = applyChoice(second.session, 'continue');
    expect(final.session.player.stressMaxRounds).toBe(0);
    expect(final.session.player.consecutiveBrokeRounds).toBe(0);
    expect(final.result.passiveEffects).toContain('stress-eased');
    const effects = final.session.history.flatMap((step) => step.passiveEffects);
    expect(effects.filter((effect) => effect === 'stress-decay-mentality')).toHaveLength(1);
  });

  it('applies forced rest recovery once per week even during a multi-step story', () => {
    const events = [event('first', 'First'), event('last', 'Last')];
    const session = {
      ...createSession({
        ...player(), restRounds: 2, tags: ['injured', 'forced-rest'],
        volatile: { feel: 0, tilt: 0, fatigue: 90 },
      }, 1),
      phase: 'event' as const,
      currentEvent: toPublicEvent(events[0]!),
      activeEventSequence: sequence(events),
    };
    const first = applyChoice(session, 'continue');
    expect(first.session.player.volatile.fatigue).toBe(90);
    expect(first.session.player.restRounds).toBe(2);
    const final = applyChoice(first.session, 'continue');
    expect(final.session.player.restRounds).toBe(1);
    expect(final.session.player.tags).toContain('forced-rest');
    const effects = final.session.history.flatMap((step) => step.passiveEffects);
    expect(effects.filter((effect) => effect.startsWith('强制休养：身体恢复'))).toHaveLength(1);
  });

  it('locks non-sequence operations while a sequence is active', () => {
    const events = [event('seq-lock-1', 'Lock 1'), event('seq-lock-2', 'Lock 2')];
    const base = createSession(player(), 1);
    const session = {
      ...base,
      phase: 'event' as const,
      currentEvent: toPublicEvent(events[0]!),
      activeEventSequence: sequence(events),
    };

    expect(() => applyAction(session, 'action-rest')).toThrow('当前事件流程未结束');
  });
});
