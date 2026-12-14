import { describe, expect, it } from 'vitest';
import { amateurBoard } from '../../../../shared/amateur.js';
import { getTournament } from '../../data/tournaments.js';
import type { GameSession, RoundResult } from '../../types.js';
import { applyAmateurCommand, chargeAmateurEntry, recordAmateurMatch } from '../amateur.js';
import { applyChoice, createSession, endActionPhase, initPlayer, respondTeamOffer } from '../gameEngine.js';
import { applyClubRequest } from '../club.js';
import { settleManagement } from '../management.js';
import { settlePlayerScouting } from '../playerScouting.js';
import { createTournamentInstance, drawTournamentInstance } from '../tournamentInstance.js';
import { assignPendingMatchOpponent } from '../worldClubs.js';

function squad(seed = 4) {
  const s = createSession(initPlayer({ name: '青石', traitIds: ['aim-god', 'ice-cold', 'tactical-mind'],
    backgroundId: '', originRegion: '中国' }), 733 + seed);
  s.id = 'scouted-' + seed;
  const candidates = amateurBoard(s.id, s.player).candidates;
  const formed = applyAmateurCommand(s, { action: 'create', role: 'IGL', round: 0, name: '河岸五人组',
    memberIds: candidates.slice(1,5).map(m => m.id) });
  Object.assign(formed.player.stats, { agility: 9, intelligence: 9, mentality: 9, constitution: 8, experience: 6 });
  return formed;
}

function play(seed: number) {
  const s = squad(seed);
  const t = getTournament('y1-c-01')!;
  const draw = drawTournamentInstance(createTournamentInstance(s, t, { playerEntry: true }));
  s.activeTournamentInstance = draw;
  const { week, year } = draw.starts!;
  Object.assign(s.player, { week, year, round: week - 1 });
  const entry = assignPendingMatchOpponent(s, {
    tournamentId: t.id, name: t.name, tier: t.tier, progressionTier: t.progressionTier,
    tournamentInstanceId: draw.id, stageIndex: 0, stageLosses: 0, resolveYear: year,
    resolveWeek: week, resolveDay: t.firstDay, currentDay: 1,
  });
  entry.session.player.pendingMatch = entry.pendingMatch;
  chargeAmateurEntry(entry.session.player);
  return applyChoice(endActionPhase(entry.session).session, 'match-play');
}

function review(s: GameSession) {
  const next = { ...s, player: { ...s.player, round: s.player.round + 1, week: s.player.week + 1 } };
  settlePlayerScouting(s, next, { passiveEffects: [] });
  return next;
}

function watched() {
  const game = play(4);
  expect(game.session.player.amateurScout).toMatchObject({
    tier: 'semi-pro', rating: game.result.matchStats!.rating, matches: 1, teamName: '河岸五人组',
  });
  return game.session;
}

function offered() {
  const s = review(watched());
  expect(s.player.pendingOffer?.amateurInvite).toBeDefined();
  return s;
}

describe('open circuit scouting of the player', () => {
  it('reviews an actual series in private and sends the same paid quote after a reload', () => {
    const s = watched();
    expect(s.player.pendingOffer).toBeNull();
    const next = review(s);
    const offer = next.player.pendingOffer!;
    expect(offer).toMatchObject({ clubId: s.player.amateurScout!.clubId, teamStatus: 'trial', joinMode: 'trial-sixth' });
    expect(offer.monthlySalary).toBeGreaterThan(0);
    expect(review(JSON.parse(JSON.stringify(s))).player.pendingOffer).toEqual(offer);
    expect(next.transferHistory?.some(r => r.playerId === 'player')).toBeFalsy();
    expect(next.worldClubs?.media?.posts.some(p => p.id.startsWith('amateur-signing:'))).toBeFalsy();
    expect(next.player.ladder).toBeUndefined();
    const stale = review({ ...s, player: { ...s.player, amateurScout: { ...s.player.amateurScout!, orgId: 'closed' } } });
    expect(stale.player.pendingOffer).toBeNull();
    expect(stale.player.amateurScoutNote).toContain('名额有变');
  });

  it('keeps the opportunity after dissolution and does not override an application or a ban', () => {
    const s = watched();
    const noSquad = review({ ...s, player: { ...s.player, amateur: undefined } });
    expect(respondTeamOffer(noSquad, true).team?.teamStatus).toBe('trial');
    s.player.tags.push('transfer-ban');
    expect(review(s).player.pendingOffer).toBeNull();
    s.player.tags = [];
    s.player.fame = 20;
    const applied = applyClubRequest(s, 'club-cyber-academy');
    expect(applied.amateurScout).toBeUndefined();
    expect(review({ ...s, player: applied }).player.pendingOffer).toBeNull();
  });

  it('distinguishes declining, accepting, losing the place and waiting for a locked squad', () => {
    const s = offered();
    const offer = s.player.pendingOffer!;
    const t = s.player.amateur!;
    s.player.pendingMatch = { name: '公开赛', tier: 'b', tournamentId: 'y1-b-01', stageIndex: 0, resolveYear: 1, resolveWeek: 12 };
    expect(() => respondTeamOffer(s, true)).toThrow(/锁定/);
    const stayed = respondTeamOffer(s, false);
    expect(stayed.amateur).toEqual(t);
    expect(stayed.pendingOffer).toBeNull();
    expect(stayed.amateurScoutAfter).toBeGreaterThan(stayed.round);
    expect(stayed.tags).not.toContain('poach-cd');
    s.player.pendingMatch = null;
    const expired = structuredClone(s);
    expired.player.pendingOffer!.amateurInvite!.orgId = 'closed';
    expect(() => respondTeamOffer(expired, true)).toThrow(/失效/);
    expect(respondTeamOffer(expired, false).pendingOffer).toBeNull();
    s.player.teamQualificationSlots = { 'a-main': 1 };
    s.player.qualificationSlots = { 'b-seed': 1 };
    s.player.round += 2;
    s.player = respondTeamOffer(s, true);
    expect(s.player.team).toMatchObject({ clubId: offer.clubId, teamStatus: 'trial',
      teamStatusUntilRound: s.player.round + 8, monthlySalary: offer.monthlySalary });
    expect(s.player.stage).toBe('second');
    expect(s.player.roster?.some(tm => tm.role === offer.amateurInvite!.role)).toBe(false);
    expect(s.player.amateur).toBeUndefined();
    expect(s.player.teamQualificationSlots).toEqual({});
    expect(s.player.qualificationSlots).toEqual({ 'b-seed': 1 });
    expect(s.player.tags).not.toContain('contract-dispute');
    expect(s.transferHistory?.filter(r => r.playerId === 'player')).toHaveLength(1);
    expect(s.worldClubs?.media?.posts.find(p => p.id.startsWith('amateur-signing:'))).toBeDefined();
    expect(s.weeklyNews?.find(item => item.title.includes('官宣'))?.narrative).toContain(t.name);
    expect(() => respondTeamOffer(s, true)).toThrow(/没有待处理/);
  });

  it('counts two series in one trial week, without crediting intermediate maps', () => {
    const s = offered();
    s.player = respondTeamOffer(s, true);
    const t = getTournament('y1-b-06')!;
    const draw = drawTournamentInstance(createTournamentInstance(s, t, { playerEntry: true }));
    s.activeTournamentInstance = draw;
    const { year, week } = draw.starts!;
    Object.assign(s.player, { year, week, round: week - 1, forceMatchResult: 'win' });
    const entry = assignPendingMatchOpponent(s, {
      tournamentId: t.id, name: t.name, tier: t.tier, progressionTier: t.progressionTier,
      tournamentInstanceId: draw.id, stageIndex: 0, stageLosses: 0, resolveYear: year,
      resolveWeek: week, resolveDay: t.firstDay, currentDay: 1,
    });
    entry.session.player.pendingMatch = entry.pendingMatch;
    const first = applyChoice(endActionPhase(entry.session).session, 'match-play');
    let current = first.session;
    for (const choice of ['match-play', 'break-recover', 'match-play']) {
      if (choice === 'match-play') current.player.forceMatchResult = 'win';
      current = applyChoice(current, choice).session;
      expect(current.player.team?.scoutedTrial?.matches).toBe(1);
    }
    const last = applyChoice(current, 'series-confirm');
    expect(last.session.player.team?.scoutedTrial).toMatchObject({ matches: 2,
      ratingSum: first.result.matchStats!.rating + last.result.matchStats!.rating });
  });

  it('can notice a standout on the losing side, never credits a weak passenger or a repeat settlement', () => {
    const s = squad();
    const booking = { name: '公开赛', tier: 'b', tournamentId: 'y1-b-01', stageIndex: 0, resolveYear: 1, resolveWeek: 1 };
    s.player.pendingMatch = booking;
    function draw(index: number, rating: number, won: boolean) {
      const before = { ...s, id: 'sample-' + index };
      const amateur = recordAmateurMatch(s.player.amateur!, won, true, undefined, { booking, rating, round: 0 });
      const next = { ...before, player: { ...s.player, amateur, pendingMatch: null, round: 1 } };
      const result = { passiveEffects: [], matchStats: { rating } } as unknown as RoundResult;
      settlePlayerScouting(before, next, result);
      return next;
    }
    const losing = Array.from({ length: 8 }, (_,i) => draw(i, 1.48, false)).find(n => n.player.amateurScout);
    expect(losing?.player.amateurScout?.tier).toBe('semi-pro');
    const poor = draw(1, .73, true);
    expect(poor.player.amateurScout).toBeUndefined();
    expect(review(poor).player.amateurScout).toBeUndefined();
  });

  it('requires a larger sample and stronger competition for a second-tier trial', () => {
    const s = squad();
    const prospect = (tier: string, index: number) => {
      const booking = { name: '邀请赛', tier, tournamentId: 'sample', stageIndex: 0, resolveYear: 1, resolveWeek: 1 };
      const a = { ...s.player.amateur!, matches: 2, wins: 2,
        recentSeries: Array.from({ length: 2 }, () => ({ round: 0, won: true, tier: 'c', rating: 1.36 })) };
      const before = { ...s, id: 'strong-' + index, player: { ...s.player, amateur: a, pendingMatch: booking } };
      const amateur = recordAmateurMatch(a, true, true, undefined, { booking, rating: 1.36, round: 0 });
      const next = { ...before, player: { ...s.player, amateur, pendingMatch: null, round: 1 } };
      settlePlayerScouting(before, next, { passiveEffects: [], matchStats: { rating: 1.36 } as RoundResult['matchStats'] });
      return review(next).player.pendingOffer;
    };
    const opportunities = Array.from({ length: 12 }, (_,i) => i);
    expect(opportunities.some(i => prospect('b',i)?.tier === 'pro')).toBe(true);
    expect(opportunities.some(i => prospect('c',i)?.tier === 'pro')).toBe(false);
  });

  it.each([
    [1.12, 40, 'starter'], [.92, 35, 'rotation'], [.69, 32, 'released'], [0, 40, 'rotation'],
  ] as const)('reviews an eight-week trial with Rating %s and trust %s', (rating, trust, outcome) => {
    const s = offered();
    s.player = respondTeamOffer(s, true);
    const p = s.player;
    p.teamTrust = trust;
    const start = p.team!.joinedRound;
    p.team!.scoutedTrial = { role: 'IGL', matches: rating ? 3 : 0, ratingSum: rating * 3 };
    p.round = start + 7;
    const next = { ...s, player: { ...p, round: start + 8 } };
    const result = { passiveEffects: [] } as unknown as RoundResult;
    settleManagement(s, next, result);
    expect(next.player.team?.teamStatus ?? 'released').toBe(outcome);
    expect(result.passiveEffects.join('')).toContain('试训');
  });
});
