import { describe, expect, it } from 'vitest';
import { getEventById, getEventRegistry, PROMOTION_EVENTS } from '../../data/events/index.js';
import type { GameSession, Player } from '../../types.js';
import { createSession, initPlayer } from '../gameEngine.js';
import { pickEvent, toPublicEvent } from '../events.js';
import { applyAutomaticTagCleanup } from '../tags.js';

const club = {
  clubId: 'club-school-team', name: '校队', tag: 'SSC', region: '中国',
  tier: 'youth' as const, monthlySalary: 10, joinedRound: 1,
};

function player(): Player {
  return {
    ...initPlayer({ name: '北风', traitIds: ['aim-god', 'ice-cold', 'tactical-mind'], backgroundId: '' }),
    stage: 'pro', round: 12, week: 13, fame: 35, stress: 75, everHadTeam: true,
  };
}

// Include the repeat fallback and, when requested, the old-save forced path.
function only(p: Player, id: string, force = false, session?: GameSession) {
  const excludedEventIds = [...getEventRegistry().getAll(), ...PROMOTION_EVENTS]
    .map(e => e.id).filter(candidate => candidate !== id);
  return pickEvent({
    player: { ...p, forceNextEvent: force ? id : null }, session,
    recentEventIds: [id], excludedEventIds, rng: () => 0,
  })?.id;
}

describe('stories follow the current roster and real pending decisions', () => {
  it.each(['tryout-invite', 'chain-rival-scout', 'promotion-rookie-to-youth'])(
    'keeps an open %s choice readable but never schedules a phantom scouting invitation', id => {
      const p = player();
      p.stage = id === 'tryout-invite' ? 'youth' : 'rookie';
      p.tierParticipations = { b: 3 };
      p.tags = ['elite-prospect', 'has-open-match-exp', 'rival-scout-eligible'];
      expect(toPublicEvent(getEventById(id)!).choices.length).toBeGreaterThan(0);
      expect(only(p, id)).toBeUndefined();
      expect(only(p, id, true)).toBeUndefined();
      expect(applyAutomaticTagCleanup({ ...p, forceNextEvent: id }).forceNextEvent).toBeNull();
    });

  it('does not give an unsigned former pro a coach or a company, even via stale tags', () => {
    const p = player();
    p.tags = ['has-team', 'missed-practice', 'main-awper', 'natural-igl', 'dirty-money', 'rebuild-rumor-step'];
    for (const id of ['stress-snap', 'chain-missed-practice-coach', 'chain-igl-opportunity',
      'training-demo-review', 'chain-dirty-money-pressure', 'chain-awper-training', 'chain-rebuild-rumor',
      'skin-social-teammate-flex', 'skin-epic-sponsor-mandates-skin', 'betting-scrim-broker']) {
      expect(only(p, id), id).toBeUndefined();
      expect(only(p, id, true), id).toBeUndefined();
      expect(only({ ...p, team: club }, id), id).toBe(id);
    }
    expect(getEventById('life-wrist-pain')!.choices[0]!.success.narrative).not.toContain('教练');
    expect(applyAutomaticTagCleanup(p).tags).not.toContain('missed-practice');
  });

  it('waits for the promised response and ignores interview flags without a live application', () => {
    const p = player();
    p.tags = ['applying', 'interview-pending', 'interview-ready', 'application-response-ready'];
    expect(only(p, 'chain-club-interview')).toBeUndefined();
    expect(only(p, 'chain-club-response', true)).toBeUndefined();
    expect(applyAutomaticTagCleanup(p).tags).toEqual([]);
    p.tags = ['applying', 'application-response-ready'];
    p.pendingApplication = { clubId: club.clubId, clubName: club.name, appliedRound: 11, responseRound: 13 };
    expect(only(p, 'chain-club-response', true)).toBeUndefined();
    expect(only(p, 'chain-club-interview', true)).toBeUndefined();
    p.round = 13;
    expect(only(p, 'chain-club-response')).toBe('chain-club-response');
    p.pendingOffer = { ...club, clubName: club.name };
    expect(only(p, 'chain-club-response')).toBeUndefined();
    expect(only(p, 'chain-club-interview', true)).toBeUndefined();
  });

  it('defers automatic promotions and renewals until a competing offer is answered', () => {
    const p = player();
    p.stage = 'youth';
    p.tierParticipations = { b: 3 };
    p.tierChampionships = { b: 1 };
    p.team = club;
    p.round = 51;
    p.pendingOffer = { ...club, clubName: club.name };
    for (const id of ['promotion-youth-to-second', 'chain-contract-renewal']) {
      expect(only(p, id)).toBeUndefined();
      expect(only(p, id, true)).toBeUndefined();
      expect(only({ ...p, pendingOffer: null }, id)).toBe(id);
    }
    p.pendingOffer = null;
    p.tags = ['transfer-ban'];
    expect(only(p, 'promotion-youth-to-second')).toBeUndefined();
  });

  it('never replays an arrival through the random fallback or misidentifies a previous teammate', () => {
    const p = player();
    p.team = club;
    p.tags = ['just-joined-team'];
    for (const id of ['chain-team-joined', 'chain-team-transfer-onboarding', 'chain-team-promotion-onboarding']) {
      expect(only(p, id)).toBeUndefined();
    }
    expect(only(p, 'chain-teammate-transfer-reveal', true)).toBeUndefined();
    const contact = getEventById('chain-old-teammate-contact')!;
    expect(JSON.stringify(contact)).not.toContain('{teammate0}');
  });

  it('reserves a victory interview for the aftermath of a win', () => {
    const p = player();
    p.team = club;
    const id = 'media-post-game-interview';
    expect(only(p, id)).toBeUndefined();
    p.tournamentContext = {
      tournamentId: 'y1-b-01', stageIndex: 0, signedUpAtRound: 1, signedUpAtYear: 1, signedUpAtWeek: 2,
      resolveYear: 1, resolveWeek: 12, phase: 'post-match', contextEventQueue: [], consumedContextEventIds: [],
      pressureLevel: 0, stakesLevel: 0, lastMatchResult: {
        won: false, isFinalStage: false, teamScore: 8, enemyScore: 13,
        kills: 9, deaths: 11, assists: 3, rating: 0.63, headshotRate: 0.4,
      },
    };
    expect(only(p, id)).toBeUndefined();
    Object.assign(p.tournamentContext.lastMatchResult!, { won: true, teamScore: 13, enemyScore: 8 });
    expect(only(p, id)).toBe(id);
    const session = createSession(p, 123);
    session.history = [{
      round: p.round, playedRound: p.round, eventId: 'test-match', eventTitle: '杯赛', eventType: 'match',
      choiceId: 'match-play', choiceLabel: '上场比赛', success: true, roll: 0, dc: 0, narrative: '获胜',
      newStats: p.stats, statChanges: {}, stageBefore: p.stage, stageAfter: p.stage, tagsAdded: [], tagsRemoved: [],
      passiveEffects: [], qualificationChanges: [], stressChange: 0, fameChange: 0, feelChange: 0,
      tiltChange: 0, fatigueChange: 0, buffsAdded: [], createdAt: new Date(0).toISOString(),
      matchStats: p.tournamentContext.lastMatchResult, teamSnapshot: { ...club, clubId: 'other-club' },
    }];
    expect(only(p, id, false, session)).toBeUndefined();
    p.tournamentContext = undefined;
    session.history[0]!.teamSnapshot = club;
    expect(only(p, id, false, session)).toBe(id);
    p.round++;
    expect(only(p, id, false, session)).toBeUndefined();
  });
});
