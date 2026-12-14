import { describe, expect, it } from 'vitest';
import { getEventById } from '../../data/events/index.js';
import { applyChoice, createSession, endActionPhase, initPlayer } from '../gameEngine.js';
import { toPublicEvent } from '../events.js';

function promotionOffer(stage: 'youth' | 'second' = 'youth') {
  const youth = stage === 'youth';
  const tier = youth ? 'b' : 'a';
  const player = initPlayer({
    name: 'Onboarding', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
  });
  const session = createSession({
    ...player,
    stats: { ...player.stats, money: 100, constitution: 8 },
    round: 70, year: 2, week: 23, actionPoints: 0, stage, fame: 32,
    team: {
      clubId: youth ? 'club-school-team' : 'club-rising-force', name: '原队',
      tag: 'OLD', region: '本地', tier: youth ? 'youth' : 'semi-pro', monthlySalary: 6, joinedRound: 20,
    },
    everHadTeam: true, activeRole: 'AWPer', activeRoleRounds: 50,
    tierParticipations: { [tier]: 3 }, tierChampionships: { [tier]: 1 },
    promotionPending: youth ? 'second' : 'pro',
  }, 13);
  const offer = endActionPhase(session).session;
  expect(offer.currentEvent?.id).toBe(youth ? 'promotion-youth-to-second' : 'promotion-second-to-pro');
  return offer;
}

describe('promotion contract onboarding', () => {
  it.each([
    ['youth', 'accept-second-offer', 'second'],
    ['second', 'accept-pro-offer', 'pro'],
  ] as const)('assigns the new role before settling the %s promotion week', (stage, accept, nextStage) => {
    const offer = promotionOffer(stage);
    const signed = applyChoice(offer, accept, 50).session;
    expect(signed.currentEvent?.id).toBe('chain-team-promotion-onboarding');
    expect(signed.activeEventSequence).toMatchObject({
      type: 'team-onboarding', startedRound: 70, context: { onboardingKind: 'promotion' },
    });
    expect(signed.player).toMatchObject({
      stage: nextStage, round: 70, week: 23, activeRole: null, activeRoleRounds: 0, actionPoints: 0,
    });
    expect(signed.player.team?.clubId).not.toBe(offer.player.team?.clubId);
    const settled = applyChoice(signed, 'accept-role', 50).session;
    expect(settled.player.activeRole).toBeTruthy();
    expect(settled.player.roster?.some(tm => tm.role === settled.player.activeRole)).toBe(false);
    expect(settled.player).toMatchObject({ round: 71, week: 24, actionPoints: 100, activeRoleRounds: 1 });
    expect(settled.history.map(r => r.playedRound)).toEqual([71, 71]);
    expect(settled.phase).toBe('action');
    expect(settled.activeEventSequence).toBeUndefined();
  });

  it('still tries the assigned role on a failed check and preserves an older save’s queued event', () => {
    const offer = promotionOffer();
    const queued = toPublicEvent(getEventById('team-politics-ordinary-stand')!);
    offer.roundPlan = undefined;
    offer.queuedEvents = [queued];
    const signed = applyChoice(offer, 'accept-second-offer', 50).session;
    expect(signed.currentEvent?.id).toBe('chain-team-promotion-onboarding');
    const { session: assigned, result } = applyChoice(signed, 'accept-role', -50);
    expect(result.success).toBe(false);
    expect(assigned.player.activeRole).toBeTruthy();
    expect(assigned.player.round).toBe(70);
    expect(assigned.currentEvent?.id).toBe(queued.id);
    const settled = applyChoice(assigned, 'back-caller', 50).session;
    expect(settled.player).toMatchObject({ round: 71, week: 24, activeRoleRounds: 1 });
    expect(settled.history.map(r => r.eventId)).toEqual([
      'promotion-youth-to-second', 'chain-team-promotion-onboarding', queued.id,
    ]);
  });

  it('respects a deliberate flexible role', () => {
    const signed = applyChoice(promotionOffer(), 'accept-second-offer', 50).session;
    const settled = applyChoice(signed, 'stay-flexible', 50).session;
    expect(settled.player).toMatchObject({ round: 71, week: 24, activeRole: null, activeRoleRounds: 0 });
  });

  it('does not start onboarding or erase the old role after an unsuccessful negotiation', () => {
    const { session, result } = applyChoice(promotionOffer(), 'accept-second-offer', -50);
    expect(result.success).toBe(false);
    expect(session.player).toMatchObject({ stage: 'youth', round: 71, week: 24, activeRole: 'AWPer' });
    expect(session.phase).toBe('action');
    expect(session.activeEventSequence).toBeUndefined();
  });
});
