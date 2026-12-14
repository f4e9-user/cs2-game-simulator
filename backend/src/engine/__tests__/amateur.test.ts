import { describe, expect, it } from 'vitest';
import { AMATEUR_BACKERS, amateurBoard, hasAmateurLineup } from '../../../../shared/amateur.js';
import { CLUBS } from '../../data/clubs.js';
import { getEventById } from '../../data/events/index.js';
import { addPlayerPoints, buildLeaderboard } from '../../data/leaderboard.js';
import { buildYearTournaments, getTournament } from '../../data/tournaments.js';
import type { GameSession, RoundResult } from '../../types.js';
import { applyAmateurCommand, settleAmateur } from '../amateur.js';
import { toPublicEvent } from '../events.js';
import { applyChoice, createSession, initPlayer } from '../gameEngine.js';
import { playLadder } from '../ladder.js';
import { amateurEntryBlock, canSignUpForTournament } from '../tournamentEligibility.js';
import { addAmateurSquad } from './amateurFixture.js';

function career() {
  const s = createSession(initPlayer({
    name: 'Moss', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
  }), 2345);
  s.id = 'fixture';
  return s;
}

function finishPlan(s: GameSession) {
  const next = { ...s, player: { ...s.player, round: s.player.round + 1, week: s.player.week + 1 } };
  const result = { passiveEffects: [] as string[] } as RoundResult;
  settleAmateur(s, next, result);
  return { next, effects: result.passiveEffects.join('') };
}

describe('unsigned five-player teams', () => {
  it('builds a well-formed five from public IDs only, never bills invalid requests', () => {
    const s = career();
    const { candidates } = amateurBoard(s.id, s.player);
    const request = {
      action: 'create', name: '江畔少年', role: 'IGL', round: s.player.round, memberIds: candidates.slice(1, 5).map(m => m.id),
    } as const;
    const before = JSON.stringify(s.player);
    for (const memberIds of [
      request.memberIds.slice(0, 3), [...request.memberIds.slice(1), 'fake'],
      [...request.memberIds.slice(1), request.memberIds[1]!], candidates.slice(0, 4).map(c => c.id),
    ]) expect(() => applyAmateurCommand(s, { ...request, memberIds })).toThrow();
    for (const name of ['X', '<test>', CLUBS[0]!.name]) expect(() => applyAmateurCommand(s, { ...request, name })).toThrow();
    expect(JSON.stringify(s.player)).toBe(before);
    expect(() => applyAmateurCommand({ ...s, player: { ...s.player, stats: { ...s.player.stats, money: 1 } } }, request)).toThrow(/队费/);
    const p = applyAmateurCommand(s, request).player;
    expect(hasAmateurLineup(p)).toBe(true);
    expect(p.team).toBeFalsy();
    expect(p.amateur!.members.some(m => m.name === p.name)).toBe(false);
    p.amateur!.members.pop();
    expect(amateurEntryBlock(p, getTournament('y1-c-01')!)).toBe('需组建五人队');
  });

  it('allows a ladder invite without playing a cup, preserves its four names and rejects expired invites', () => {
    const s = career();
    expect(amateurBoard(s.id, s.player).invite).toBeUndefined();
    s.player.ladder = playLadder(s, true).ladder;
    const invite = amateurBoard(s.id, s.player).invite!;
    const join = { action: 'join', round: s.player.round, inviteId: invite.id } as const;
    const next = applyAmateurCommand(s, join);
    expect(next.player.amateur).toMatchObject({ name: invite.name, role: invite.role, source: 'invited', cohesion: 54 });
    expect(next.player.amateur!.members.map(m => m.id)).toEqual(invite.members.map(m => m.id));
    expect(next.player.tournamentParticipations).toBe(0);
    expect(next.player.stats.money).toBe(s.player.stats.money - 2);
    expect(amateurBoard(s.id, next.player).invite).toBeUndefined();
    s.player.round = invite.untilRound;
    expect(() => applyAmateurCommand(s, { ...join, round: s.player.round })).toThrow(/失效/);
  });

  it('debits one weekly cost per plan, retains squad VRS between weeks, then disperses with no subsidy', () => {
    let s = career();
    const a = addAmateurSquad(s);
    a.matches = 1;
    s.leaderboard = addPlayerPoints(buildLeaderboard(s), 4);
    const currentEvent = toPublicEvent(getEventById('routine-standard')!);
    const step = applyChoice({ ...s, phase: 'event', currentEvent }, 'structured-training', 20);
    s = step.session;
    expect(s.player.amateur?.funds).toBe(9);
    expect(s.leaderboard?.find(row => row.isPlayer)).toMatchObject({ clubId: a.id, name: a.name, points: 4, kind: 'amateur' });
    for (let i = 0; i < 9; i++) s = finishPlan(s).next;
    expect(s.player.amateur?.funds).toBe(0);
    const { next, effects } = finishPlan(s);
    expect(next.player.amateur).toBeUndefined();
    expect(effects).toContain('散队');
    expect(next.worldClubs?.media?.posts[0]?.text).toContain(a.name);
    expect(next.player.stats.money).toBe(s.player.stats.money);
    addAmateurSquad(next);
    expect(buildLeaderboard(next).find(row => row.isPlayer)?.points).toBe(0);
  });

  it('permits one final collection and disbands before a future fixture with a full ticket refund', () => {
    const s = career();
    const a = addAmateurSquad(s);
    a.funds = 0;
    const topUp = { action: 'contribute', round: s.player.round, squadId: a.id } as const;
    const next = applyAmateurCommand(s, topUp);
    expect(next.player.amateur?.funds).toBe(5);
    expect(next.player.stats.money).toBe(s.player.stats.money - 1);
    expect(() => applyAmateurCommand(next, topUp)).toThrow(/已经追加/);
    s.player.pendingMatch = {
      tournamentId: 'y1-b-02', tier: 'b', name: 'B', stageIndex: 0, resolveWeek: 6, resolveYear: 1,
      qualificationSlotUsed: 'b-seed', qualificationSlotOwner: 'player',
    };
    const broken = finishPlan(s).next;
    expect(broken.player.pendingMatch).toBeNull();
    expect(broken.activeTournamentInstance).toBeNull();
    expect(broken.player.qualificationSlots?.['b-seed']).toBe(1);
    s.player.pendingMatch.participationRecorded = true;
    const live = finishPlan(s).next;
    expect(live.player.amateur?.members).toHaveLength(4);
    live.player.pendingMatch = null;
    expect(finishPlan(live).next.player.amateur).toBeUndefined();
  });

  it.each(['owner', 'sponsor'] as const)('gates %s by results, locks retries, pays and expires on schedule', action => {
    const s = career();
    const a = addAmateurSquad(s);
    const ask = () => applyAmateurCommand(s, { action, squadId: a.id, round: s.player.round });
    expect(() => ask()).toThrow();
    a.matches = a.wins = 3;
    a.funds = 0;
    const wallet = s.player.stats.money;
    const offers: GameSession[] = [];
    for (let round = 1; round <= 25; round++) {
      s.player.round = round;
      offers.push(ask());
    }
    const declined = offers.find(t => !t.player.amateur?.backer)!;
    expect(declined.player.actionPoints).toBe(s.player.actionPoints - 15);
    expect(() => applyAmateurCommand(declined, { action, squadId: a.id, round: declined.player.round })).toThrow(/再等/);
    let funded = offers.find(t => t.player.amateur?.backer)!;
    const terms = AMATEUR_BACKERS[action];
    expect(funded.player.amateur?.funds).toBe(terms.upfront);
    expect(funded.player.stats.money).toBe(wallet);
    expect(funded.weeklyNews?.at(-1)?.title).toContain('得到支持');
    for (let i = 0; i < terms.duration; i++) funded = finishPlan(funded).next;
    expect(funded.player.amateur?.funds).toBe(terms.upfront);
    expect(funded.player.amateur?.backer).toBeUndefined();
    expect(finishPlan(funded).next.player.amateur?.funds).toBe(terms.upfront - 1);
  });

  it('allows an earned A berth only for its original squad, never grants an S bypass', () => {
    const s = career();
    const a = addAmateurSquad(s);
    const p = s.player;
    const main = buildYearTournaments(1).find(t => t.qualificationTargets?.includes('a-main'))!;
    const date = (main.signupWeeks as number[])[0]!;
    a.funds = 20; // Isolate qualification from the six-night travel budget.
    p.fame = 100;
    p.qualificationSlots = { 'b-seed': 1 };
    expect(canSignUpForTournament(p, main, 200, date)).toBe(false);
    p.teamQualificationSlots = { 'a-main': 1 };
    expect(canSignUpForTournament(p, main, 200, date)).toBe(true);
    expect(canSignUpForTournament(p, main, 0, date)).toBe(false);
    expect(amateurEntryBlock(p, getTournament('y1-major-01')!)).toBe('需要签约战队');
    const left = applyAmateurCommand(s, { action: 'leave', squadId: a.id, round: p.round });
    expect(left.player.qualificationSlots?.['b-seed']).toBe(1);
    expect(left.player.teamQualificationSlots).toEqual({});
  });
});
