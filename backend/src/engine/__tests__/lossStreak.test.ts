import { describe, expect, it } from 'vitest';
import { getEventById } from '../../data/events/index.js';
import { SessionRepo } from '../../storage/d1.js';
import type { GameSession, RoundResult } from '../../types.js';
import { toPublicEvent } from '../events.js';
import { applyChoice, createSession, endActionPhase, initPlayer } from '../gameEngine.js';

function beforeHotel(consecutiveLosses = 0) {
  const player = initPlayer({
    name: '青柠', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
  });
  const session = createSession({
    ...player,
    consecutiveLosses,
    week: 5,
    round: 4,
    pendingMatch: {
      tournamentId: 'y1-c-02', tier: 'c', name: 'Community Open Hangzhou',
      resolveYear: 1, resolveWeek: 6, stageIndex: 0,
    },
    forceMatchResult: 'loss',
  }, 551);
  session.phase = 'event';
  session.currentEvent = toPublicEvent(getEventById('tournament-context-travel-hotel-noise')!);
  return session;
}

function playFirstMatch() {
  const hotel = applyChoice(beforeHotel(), 'pay-quiet-room', -100);
  const week6 = endActionPhase(hotel.session).session;
  const match = applyChoice(week6, 'match-play');
  return { hotel, match };
}

describe('official match loss streaks', () => {
  it('counts a failed hotel change followed by a lost Hangzhou match as one defeat', () => {
    const { hotel, match } = playFirstMatch();
    expect(hotel.result.success).toBe(false);
    expect(hotel.session.player.consecutiveLosses).toBe(0);
    expect(match.result.eventId).toBe('tournament-y1-c-02--0');
    expect(match.result.success).toBe(false);
    expect(match.session.player.consecutiveLosses).toBe(1);
  });

  it('preserves a losing streak when a pre-match decision succeeds', () => {
    const hotel = applyChoice(beforeHotel(2), 'pay-quiet-room', 100);
    expect(hotel.result.success).toBe(true);
    expect(hotel.session.player.consecutiveLosses).toBe(2);
  });

  it.each(['win', 'loss'] as const)('changes the streak only on the BO3 %s confirmation', (forced) => {
    const session = beforeHotel(2);
    session.phase = 'action';
    session.currentEvent = null;
    session.player.pendingMatch = {
      tournamentId: 'y1-b-01', tier: 'b', name: 'Academy League',
      stageIndex: 1, resolveYear: 1, resolveWeek: 5,
    };
    session.player.forceMatchResult = forced;
    let cursor = endActionPhase(session).session;
    for (const choice of ['match-play', 'break-recover', 'match-play']) {
      cursor = applyChoice(cursor, choice).session;
      expect(cursor.player.consecutiveLosses).toBe(2);
    }
    const final = applyChoice(cursor, 'series-confirm');
    expect(final.session.player.consecutiveLosses).toBe(forced === 'win' ? 0 : 3);
  });

  it('counts a result when playing injured but skips a withdrawal without a match', () => {
    const session = beforeHotel(2);
    session.phase = 'action';
    session.currentEvent = null;
    session.player.week = 6;
    session.player.restRounds = 2;
    const cursor = endActionPhase(session).session;
    expect(applyChoice(cursor, 'play-injured').session.player.consecutiveLosses).toBe(3);
    expect(applyChoice(cursor, 'forfeit-injury').session.player.consecutiveLosses).toBe(2);
  });
});

async function readLegacy(history: RoundResult[], stored: number) {
  const save = beforeHotel(stored);
  delete save.matchStreakVersion;
  save.history = history;
  save.player.round = history.at(-1)!.round;
  const db = {
    prepare: () => ({
      bind: () => ({ first: async () => ({ data: JSON.stringify(save) }) }),
    }),
  } as unknown as D1Database;
  return new SessionRepo(db).load(save.id);
}

describe('legacy match streaks', () => {
  it('repairs context and map losses in a complete save, preserving real defeats', async () => {
    const { hotel, match } = playFirstMatch();
    const next = await readLegacy([
      { ...hotel.result, round: 1 },
      { ...match.result, eventId: 'tournament-series-y1-b-01-1-map-1', round: 1 },
      { ...match.result, round: 2 },
    ], 3);
    expect(next?.player.consecutiveLosses).toBe(1);
    expect(next?.matchStreakVersion).toBe(1);
  });

  it('restores a genuine loss erased by a successful hotel event', async () => {
    const { hotel, match } = playFirstMatch();
    const next = await readLegacy([
      { ...match.result, round: 1 },
      { ...hotel.result, round: 2, success: true },
    ], 0);
    expect(next?.player.consecutiveLosses).toBe(1);
  });

  it('keeps unverified counts when the saved history is incomplete', async () => {
    const { hotel, match } = playFirstMatch();
    const next = await readLegacy([hotel.result, match.result], 4);
    expect(next?.player.consecutiveLosses).toBe(4);
    const gap = await readLegacy([{ ...hotel.result, round: 1 }, match.result], 4);
    expect(gap?.player.consecutiveLosses).toBe(4);
  });

  it('does not revive a losing streak from a previous team', async () => {
    const { hotel, match } = playFirstMatch();
    const next = await readLegacy([
      {
        ...match.result,
        round: 1,
        teamSnapshot: { clubId: 'club-local-wolves', name: '本地狼队', tag: 'LW', region: '本地', tier: 'youth' },
      },
      { ...hotel.result, round: 2 },
    ], 1);
    expect(next?.player.consecutiveLosses).toBe(0);
  });
});
