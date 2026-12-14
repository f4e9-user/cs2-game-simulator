import { describe, expect, it } from 'vitest';
import { applyChoice, createSession, initPlayer } from '../gameEngine.js';
import { pickEvent, toPublicEvent } from '../events.js';
import { getEventById } from '../../data/events/index.js';
import type { Player, PlayerTeam } from '../../types.js';

function basePlayer(): Player {
  const player = initPlayer({
    name: 'PromotionTester',
    traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
    backgroundId: '',
    stats: {
      agility: 6,
      intelligence: 5,
      mentality: 5,
      experience: 0,
      constitution: 1,
      money: 0,
    },
  });
  const youthTeam: PlayerTeam = {
    clubId: 'club-local-wolves',
    name: '本地狼队',
    tag: 'LW',
    region: '本地',
    tier: 'youth',
    monthlySalary: 10,
    joinedRound: 1,
  };
  return {
    ...player,
    stage: 'youth',
    round: 10,
    team: youthTeam,
    everHadTeam: true,
    salaryTracker: { lastPayRound: 10, joinedRound: 1, payCycle: 4 },
    roster: [],
    teamTrust: 50,
    promotionPending: 'second',
  };
}

describe('promotion events', () => {
  it('rechecks fame and cooldown without forcing another tournament', () => {
    const player: Player = {
      ...basePlayer(), stage: 'second', fame: 24, promotionPending: null,
      tierParticipations: { a: 3 }, tierChampionships: { a: 1 },
    };
    const event = () => pickEvent({ player, recentEventIds: [], rng: () => 0.4 })?.id;
    expect(event()).not.toBe('promotion-second-to-pro');
    player.fame = 25;
    expect(event()).toBe('promotion-second-to-pro');
    player.promotionCooldown = player.round + 4;
    player.round += 3;
    expect(event()).not.toBe('promotion-second-to-pro');
    player.round += 1;
    expect(event()).toBe('promotion-second-to-pro');
  });

  it('never converts a stale youth offer to a pro offer or switches teams during a tournament', () => {
    const player = basePlayer();
    player.tierParticipations = { b: 3 };
    player.tierChampionships = { b: 1 };
    const event = () => pickEvent({ player, recentEventIds: [], rng: () => 0.4 })?.id;
    expect(event()).toBe('promotion-youth-to-second');
    player.pendingMatch = {
      tournamentId: 'y1-b-03', name: 'B Cup', tier: 'b', stageIndex: 1, resolveYear: 1, resolveWeek: 15,
    };
    expect(event()).not.toBe('promotion-youth-to-second');
    player.pendingMatch = null;
    player.stage = 'second';
    expect(event()).not.toBe('promotion-second-to-pro');
  });

  it('moves the player to a real semi-pro club when youth promotion succeeds', () => {
    const event = getEventById('promotion-youth-to-second');
    expect(event).toBeTruthy();

    const session = createSession(basePlayer(), 1);
    session.id = 'promotion-test-stable';
    session.currentEvent = toPublicEvent(event!, session.player.rivals, session.player.roster ?? []);

    const { session: updated, result } = applyChoice(session, 'accept-second-offer', 20);

    expect(result.success).toBe(true);
    expect(updated.player.stage).toBe('second');
    expect(updated.player.team?.tier).toBe('semi-pro');
    expect(updated.player.team?.clubId).not.toBe('club-local-wolves');
    expect(updated.player.team?.name).not.toBe('本地狼队');
    expect(updated.player.roster?.length).toBeGreaterThan(0);
    expect(updated.player.promotionPending).toBeNull();
  });

  it('uses a 4-round cooldown when a promotion offer is declined', () => {
    const event = getEventById('promotion-youth-to-second');
    expect(event).toBeTruthy();

    const session = createSession(basePlayer(), 1);
    session.currentEvent = toPublicEvent(event!, session.player.rivals, session.player.roster ?? []);

    const { session: updated } = applyChoice(session, 'decline-second-offer', 0);

    expect(updated.player.stage).toBe('youth');
    expect(updated.player.promotionPending).toBeNull();
    expect(updated.player.promotionCooldown).toBe(updated.player.round + 4);
  });
});
