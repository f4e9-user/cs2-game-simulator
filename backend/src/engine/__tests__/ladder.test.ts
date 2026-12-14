import { describe, expect, it } from 'vitest';
import { LADDER_BANDS, LADDER_BATCH, LADDER_FORM, ladderStatus, type LadderRecord } from '../../../../shared/ladder.js';
import { academyParentId } from '../../../../shared/clubNames.js';
import { DAILY_EVENTS } from '../../data/events/daily.js';
import { buildLeaderboard } from '../../data/leaderboard.js';
import { buildYearTournaments } from '../../data/tournaments.js';
import { canSignUpForTournament } from '../tournamentEligibility.js';
import type { GameSession, Player } from '../../types.js';
import { applyAction, applyChoice, createSession, initPlayer, replayLastWeekRoutineActions, respondTeamOffer } from '../gameEngine.js';
import { toPublicEvent } from '../events.js';
import { pickPromotionClub } from '../club.js';
import { playLadder, settleLadder } from '../ladder.js';
import { buildCareerInsight } from '../insights/index.js';
import { tickWorldClubRuntimes } from '../worldClubs.js';

const actionId = 'action-ranked-grind';

function fixture() {
  const p = initPlayer({
    name: '砾石', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
    stats: { agility: 6, intelligence: 5, mentality: 4, constitution: 2, experience: 0, money: 0 },
  });
  return tickWorldClubRuntimes(createSession({ ...p, round: 1, age: 16 }, 654), 0);
}

function profile(overrides: Partial<LadderRecord> = {}): LadderRecord {
  return { elo: 2040, peak: 2050, games: 60, wins: 43, recent: Array(20).fill(true), lastRound: 1, lastChange: 45, ...overrides };
}

function evaluate(session: GameSession, changes: Partial<Player> = {}) {
  const next = { ...session, player: { ...session.player, ...changes, round: session.player.round + 1 } };
  const result = { passiveEffects: [] as string[] };
  settleLadder(session, next, result);
  return next;
}

function recruit(band: typeof LADDER_BANDS[number]) {
  const s = fixture();
  Object.assign(s.player.stats, { agility: 17, intelligence: 14, mentality: 13 });
  s.player.ladder = profile({ elo: band.elo + 200, games: band.games });
  const shortlist = evaluate(s);
  const record = shortlist.player.ladder!;
  expect(record.scouting?.tier).toBe(band.tier);
  expect(shortlist.player.pendingOffer).toBeNull();
  expect(ladderStatus(shortlist.player)).toContain(record.scouting!.name);
  const observed = { ...record, lastRound: shortlist.player.round };
  const early = evaluate(shortlist, { ladder: { ...observed, games: observed.games + band.sample - 5 } });
  expect(early.player.pendingOffer).toBeNull();
  for (let i = 0; i < 100; i++) {
    const reviewed = evaluate({ ...shortlist, id: 'world-' + i }, { ladder: { ...observed, games: observed.games + band.sample } });
    if (reviewed.player.pendingOffer) return reviewed;
  }
  throw new Error('No invitation could be generated');
}

describe('independent ladder recruitment', () => {
  it('tracks five results per paid action across replays and saves, with no official match credit', () => {
    const s = fixture();
    const { player, actionResult } = applyAction(s, actionId);
    expect(actionResult.narrative).toContain('天梯');
    expect(player.actionPoints).toBe(70);
    expect(player.ladder?.games).toBe(LADDER_BATCH);
    expect(s.player.ladder).toBeUndefined();
    expect(applyAction(s, actionId).player.ladder).toEqual(player.ladder);
    const p = replayLastWeekRoutineActions({
      ...s, player: { ...JSON.parse(JSON.stringify(player)), lastWeekRoutineActions: [actionId, actionId] },
    }).player;
    expect(p.ladder!.games).toBe(15);
    expect(p.ladder!.recent.filter(Boolean).length).toBe(p.ladder!.wins);
    expect(p.tournamentParticipations).toBe(0);
    expect(p.tierParticipations).toEqual({});
    expect(p.actionPoints).toBe(10);
    expect(() => applyAction({ ...s, player: p }, actionId)).toThrow('行动力不足');
    expect(buildCareerInsight({ ...s, player: p }).milestones[0]?.id).toBe('ladder-scouting');
  });

  it('also credits a routine story exactly once and carries the record past settlement', () => {
    const s = fixture();
    const event = DAILY_EVENTS.find(e => e.id === 'routine-standard')!;
    const { session, result } = applyChoice({ ...s, phase: 'event', currentEvent: toPublicEvent(event) }, 'ranked-grind');
    expect(result.narrative).toContain('天梯');
    expect(session.player.ladder?.games).toBe(LADDER_BATCH);
    expect(session.player.ladder?.lastRound).toBe(s.player.round);
    expect(session.player.tournamentParticipations).toBe(0);
  });

  it('limits stored form, prices opponents and allows rating to fall despite successful practice', () => {
    const s = fixture();
    s.player.ladder = profile({ elo: 3300, peak: 3500 });
    const record = playLadder(s, true).ladder;
    expect(record.elo).toBeLessThan(3300);
    expect(record.peak).toBe(3500);
    expect(record.recent).toHaveLength(LADDER_FORM);
    expect(record.elo - 3300).toBe(record.lastChange);
  });

  it.each(LADDER_BANDS)('can sign directly on a trial at $tier with no official games, academy or fame', band => {
    const s = recruit(band);
    const offer = s.player.pendingOffer!;
    expect(offer.ladderInvite).toMatchObject({ tier: band.tier, watched: band.sample });
    expect(offer.teamStatus).toBe('trial');
    expect(s.player.stage).toBe('rookie');
    expect(s.player.tournamentParticipations).toBe(0);
    expect(s.player.fame).toBe(0);
    expect(s.weeklyNews?.some(item => item.id.startsWith('ladder-signing:'))).toBe(false);
    const joined = respondTeamOffer(s, true);
    expect(joined.stage).toBe(band.tier === 'semi-pro' ? 'second' : 'pro');
    expect(joined.team).toMatchObject({ clubId: offer.clubId, teamStatus: 'trial', tier: band.tier });
    expect(joined.team!.monthlySalary).toBeGreaterThan(0);
    expect(joined.pendingOffer).toBeNull();
    expect(joined.ladder!.games).toBe(s.player.ladder!.games);
    expect(joined.ladder!.scouting).toBeUndefined();
    expect(joined.roster).toHaveLength(4);
    const points = buildLeaderboard({ ...s, player: joined }).find(t => t.isPlayer)!.points;
    const eligible = buildYearTournaments(1).filter(t => t.signupWeeks !== 'always'
      && t.signupWeeks.some(week => canSignUpForTournament(joined, t, points, week)));
    expect(eligible.some(t => t.tier === (band.tier === 'semi-pro' ? 'b' : 'a'))).toBe(true);
    expect(eligible.some(t => t.tier === 'major')).toBe(false);
    const release = s.weeklyNews!.find(item => item.id.startsWith('ladder-signing:'))!;
    expect(release.source).toMatchObject({ kind: 'world-transfer', clubId: offer.clubId, day: 1 });
    expect(s.worldClubs!.media?.posts.some(post => post.replyTo === release.id)).toBe(true);
    expect(joined.life?.pressNote).toContain(band.tier === 'top' ? '担心' : '记住');
    expect(joined.economy!.heat).toBeGreaterThan(0);
    expect(joined.tournamentParticipations).toBe(0);
  });

  it('excludes promoted youth squads from first-team scouting, reviews and contracts', () => {
    const s = recruit(LADDER_BANDS[0]);
    const clubs = s.worldClubs!.runtimeByClubId;
    const junior = Object.values(clubs).find(c => academyParentId(c.clubId))!;
    junior.tier = 'semi-pro';
    for (let round = 1; round <= 64; round++) {
      const promoted = pickPromotionClub('semi-pro', s, round);
      expect(promoted).not.toBeNull();
      expect(academyParentId(promoted!.id)).toBeUndefined();
    }
    const orgId = junior.business?.orgId ?? junior.clubId;
    const clubId = junior.clubId;
    s.worldClubs!.runtimeByClubId = { [clubId]: junior };
    const offer = s.player.pendingOffer!;
    offer.clubId = clubId;
    offer.ladderInvite!.orgId = orgId;
    expect(() => respondTeamOffer(s, true)).toThrow('失效');
    s.player.pendingOffer = null;
    const ladder = profile({ lastRound: s.player.round });
    expect(evaluate(s, { ladder }).player.ladder?.scouting).toBeUndefined();
    ladder.scouting = { clubId, orgId, name: '青训队', tier: 'semi-pro', startGames: 40 };
    const review = evaluate(s, { ladder });
    expect(review.player.ladder?.note).toContain('考察结束');
    expect(review.player.pendingOffer).toBeNull();
  });

  it('blocks stale or banned bids and lets players decline without losing Elo or signing', () => {
    const s = recruit(LADDER_BANDS[0]);
    expect(() => respondTeamOffer({ ...s, player: { ...s.player, tags: ['transfer-ban'] } }, true)).toThrow('自由签约');
    s.player.pendingOffer!.ladderInvite!.orgId = 'former-club';
    expect(() => respondTeamOffer(s, true)).toThrow('失效');
    const p = respondTeamOffer(s, false);
    expect(p.ladder!.elo).toBe(s.player.ladder!.elo);
    expect(p.team).toBeNull();
    expect(p.pendingOffer).toBeNull();
    expect(p.ladder!.reviewAfter).toBeGreaterThan(p.round);
    expect(p.fame).toBe(0);
    expect(s.weeklyNews?.some(item => item.id.startsWith('ladder-signing:'))).toBe(false);
  });

  it('never recruits on volume alone, inactivity, an active application, a ban, or a poor review', () => {
    const s = fixture();
    const ladder = profile();
    expect(evaluate(s, { ladder: profile({ games: 30 }) }).player.ladder?.scouting).toBeUndefined();
    expect(evaluate(s, { ladder: profile({ elo: 1390, games: 1000 }) }).player.ladder?.scouting).toBeUndefined();
    expect(evaluate(s, { ladder: profile({ lastRound: 0 }) }).player.ladder?.scouting).toBeUndefined();
    expect(evaluate(s, { ladder, tags: ['banned'] }).player.ladder?.scouting).toBeUndefined();
    expect(evaluate(s, { ladder, pendingApplication: { clubId: 'club-a', clubName: 'A', appliedRound: 0, responseRound: 4 } }).player.ladder?.scouting).toBeUndefined();
    const shortlist = evaluate(s, { ladder });
    const reviewing = { ...shortlist.player.ladder!, games: 80, lastRound: 2 };
    const rejected = evaluate(shortlist, { ladder: { ...reviewing, recent: Array(20).fill(false) } });
    expect(rejected.player.pendingOffer).toBeNull();
    expect(rejected.player.ladder!.scouting).toBeUndefined();
    expect(rejected.player.ladder!.note).toContain('搁置');
    expect(evaluate(shortlist, { ladder: reviewing }).player.ladder!.note).toContain('系统训练');
  });
});
