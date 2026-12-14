import { describe, expect, it } from 'vitest';
import type { GameSession, WorldPlayer } from '../../types.js';
import { CLUBS } from '../../data/clubs.js';
import { addAmateurSquad } from './amateurFixture.js';
import { finishDeferredDeparture } from '../amateurRoster.js';
import { scoutingClub, signScoutedMember } from '../amateurScouting.js';
import { settleClubBusiness } from '../clubBusiness.js';
import { WEEKS_PER_YEAR } from '../constants.js';
import { createSession, initPlayer } from '../gameEngine.js';
import { settlePlayerMarket } from '../playerMarket.js';
import { activateClubRuntime, previewClubRuntime, tickWorldClubRuntimes } from '../worldClubs.js';
import { buildWorldOverview } from '../worldNews.js';

function fixture() {
  const s = createSession(initPlayer({
    name: '路人队长', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '', originRegion: '中国',
  }), 817);
  s.id = 'scouting-fixture';
  const a = addAmateurSquad(s);
  a.matches = 4;
  a.wins = 3;
  a.titles = 1;
  const m = a.members[0]!;
  m.stats = { agility: 8, intelligence: 8, mentality: 8, constitution: 8, experience: 5 };
  m.age = 20;
  Object.assign(s.player, { week: 9, round: 8 });
  return { s, a, m };
}

function rating(s: GameSession, m: WorldPlayer, value: number, matches = 4) {
  s.worldClubs!.annualRanking = {
    season: 1, history: [], played: [],
    records: { [m.id]: {
      id: m.id, name: m.name, clubs: [s.player.amateur!.name], estimated: true, events: 1,
      matches, ratingSum: value * matches, strongMatches: 0, eliteMatches: 0, highlights: 2, mvps: 1,
      eliteMvps: 0, titles: 1, eliteTitles: 0, majorTitles: 0, weight: 0, weightedPerformance: 0, strongPerformance: 0,
    } },
  };
}

function signedTrial(round = 8) {
  const { s, m, a } = fixture();
  s.player.round = round;
  s.player.week = round + 1;
  const target = scoutingClub(s, m)!;
  expect(signScoutedMember(s, m, target)).toBe(true);
  a.members = a.members.filter(p => p.id !== m.id);
  return { s, m, target, team: s.worldClubs!.runtimeByClubId[target.clubId]! };
}

function newSeason(s: GameSession) {
  const next = structuredClone(s);
  next.player.year++;
  next.player.round = (next.player.year - 1) * WEEKS_PER_YEAR;
  next.player.week = 1;
  return next;
}

describe('amateur scouting and paid trials', () => {
  it('prefers nearby senior clubs, requires wins and individual form before offering a trial', () => {
    const { s, a, m } = fixture();
    const before = structuredClone(s.worldClubs);
    const first = scoutingClub(s, m)!;
    const club = previewClubRuntime(s, first.clubId);
    expect(club.tier).toBe('semi-pro');
    expect(['中国', '亚太', '东南亚', '蒙古', '大洋洲']).toContain(club.fullRoster[0]!.region);
    expect(scoutingClub(structuredClone(s), m)).toEqual(first);
    expect(s.worldClubs).toEqual(before);
    a.wins = 0;
    expect(scoutingClub(s, m)).toBeUndefined();
    a.wins = 3;
    rating(s, m, 0.75);
    expect(scoutingClub(s, m)).toBeUndefined();
    // A second-division team with a genuine need must see a body of work,
    // even when a single high Rating would easily beat the incumbent.
    const local = CLUBS.find(c => c.region === m.region && c.tier === 'pro' && !c.isRival)!;
    const interested = activateClubRuntime(s, local.id, 'scout');
    const buyer = interested.worldClubs!.runtimeByClubId[local.id]!;
    const incumbent = buyer.fullRoster.find(p => p.role === m.role)!;
    incumbent.stats = { ...m.stats, agility: 4, intelligence: 4, mentality: 4 };
    rating(interested, m, 1.32, 1);
    expect(previewClubRuntime(interested, scoutingClub(interested, m)!.clubId).tier).toBe('semi-pro');
    rating(interested, m, 1.32);
    expect(scoutingClub(interested, m)?.clubId).toBe(buyer.clubId);
  });

  it('leaves all five starters and both academy players intact and publishes a real, searchable agreement', () => {
    const { s: source, a, m } = fixture();
    const target = scoutingClub(source, m)!;
    const s = activateClubRuntime(source, target.clubId, 'watch');
    const previous = s.worldClubs!;
    const old = previous.runtimeByClubId[target.clubId]!;
    const before = structuredClone(old);
    expect(signScoutedMember(s, m, target)).toBe(true);
    expect(signScoutedMember(s, m, target)).toBe(false);
    expect(signScoutedMember(s, a.members[1]!, target)).toBe(false);
    expect(old).toEqual(before);
    const team = s.worldClubs!.runtimeByClubId[target.clubId]!;
    expect(team.fullRoster).toEqual(before.fullRoster);
    expect(team.academy).toEqual(before.academy);
    expect(team.business!.balance).toBeLessThan(before.business!.balance);
    expect(team.paidTrial?.market).toMatchObject({ priorClubName: a.name, untilSeason: 1 });
    expect(team.paidTrial?.market?.salary).toBeGreaterThan(0);
    expect(s.transferHistory?.filter(t => t.playerId === m.id)).toHaveLength(1);
    expect(s.worldClubs!.market?.stories[0]).toMatchObject({ playerId: m.id, orgId: target.orgId, kind: 'signing' });
    const world = buildWorldOverview(JSON.parse(JSON.stringify(s)));
    const profile = world.clubs[target.clubId]!;
    expect(profile.roster.filter(p => p.status === 'starter')).toHaveLength(5);
    const shown = profile.roster.find(p => p.id === m.id)!;
    expect(shown.status).toBe('trial');
    expect(shown.milestones?.join('')).toContain(a.name);
    expect(shown.contract?.salary).toBe(team.paidTrial?.market?.salary);
    expect(shown).not.toHaveProperty('stats');
    expect(profile).not.toHaveProperty('business');
  });

  it('fulfils a deferred invitation exactly once on unlocking the roster and leaves a vacancy', () => {
    const { s, a, m } = fixture();
    const offer = scoutingClub(s, m)!;
    a.notice = {
      id: 'accept', memberId: m.id, reason: 'poach', message: '试训', offer, leaving: true,
      chance: 0, dueRound: s.player.round,
    };
    s.player.pendingMatch = { tournamentId: 'y1-c-01', name: '进行中', tier: 'c', resolveYear: 1, resolveWeek: 9, stageIndex: 0 };
    expect(finishDeferredDeparture(s)).toBeUndefined();
    expect(s.player.amateur!.members).toHaveLength(4);
    const loaded = JSON.parse(JSON.stringify(s)) as GameSession;
    loaded.player.pendingMatch = null;
    expect(finishDeferredDeparture(loaded)).toContain(offer.name);
    expect(finishDeferredDeparture(loaded)).toBeUndefined();
    expect(loaded.player.amateur!.members).toHaveLength(3);
    expect(loaded.player.amateur!.vacancy).toMatchObject({ memberId: m.id, role: m.role, destination: offer.name });
    expect(loaded.worldClubs!.runtimeByClubId[offer.clubId]!.paidTrial?.id).toBe(m.id);
    expect(loaded.worldClubs!.media!.posts[0]?.text).toContain(offer.name);
    expect(loaded.transferHistory?.length).toBe(1);
  });

  it('rejects stale offers, budgets that can no longer cover the trial and an unfinished draw', () => {
    const { s: source, m } = fixture();
    const target = scoutingClub(source, m)!;
    const s = activateClubRuntime(source, target.clubId, 'test');
    s.player.pendingMatch = { tournamentId: 'y1-c-01', tier: 'c', name: '报名中', stageIndex: 0, resolveWeek: 10, resolveYear: 1 };
    expect(signScoutedMember(s, m, target)).toBe(false);
    s.player.pendingMatch = null;
    const business = s.worldClubs!.runtimeByClubId[target.clubId]!.business!;
    business.orgId += ':successor';
    expect(signScoutedMember(s, m, target)).toBe(false);
    business.orgId = target.orgId!;
    business.transferBudget = 0;
    expect(signScoutedMember(s, m, target)).toBe(false);
    expect(s.transferHistory).toBeUndefined();
  });

  it('charges pro-rated wages to the club, then lets a strong trialist earn a genuine starting place', () => {
    const { s, m, target, team } = signedTrial(WEEKS_PER_YEAR / 2);
    const upcoming = newSeason(s);
    const accounts = settleClubBusiness(upcoming, WEEKS_PER_YEAR);
    const control = structuredClone(upcoming);
    delete control.worldClubs!.runtimeByClubId[target.clubId]!.paidTrial;
    const without = settleClubBusiness(control, WEEKS_PER_YEAR);
    expect(accounts.runtimeByClubId[target.clubId]!.business!.payroll -
      without.runtimeByClubId[target.clubId]!.business!.payroll).toBe(team.paidTrial!.market!.salary * 6);
    const previous = s.worldClubs!;
    const buyer = upcoming.worldClubs!.runtimeByClubId[target.clubId]!;
    const incumbent = buyer.fullRoster.find(p => p.role === m.role)!;
    incumbent.stats = { agility: 1, intelligence: 1, mentality: 1, constitution: 1, experience: 1 };
    const market = settlePlayerMarket(upcoming, previous, 2).worldClubs!;
    const changed = market.runtimeByClubId[target.clubId]!;
    expect(changed.paidTrial).toBeUndefined();
    expect(changed.fullRoster).toHaveLength(5);
    expect(changed.fullRoster.find(p => p.id === m.id)).toMatchObject({ status: 'starter', age: m.age + 1 });
    expect(market.market!.freeAgents.some(p => p.player.id === incumbent.id)).toBe(true);
    expect(market.market!.freeAgents.some(p => p.player.id === m.id)).toBe(false);
  });

  it('continues a late trial into the next year and releases a player unable to compete', () => {
    const { s, m, target } = signedTrial(WEEKS_PER_YEAR - 3);
    const next = tickWorldClubRuntimes(newSeason(s), WEEKS_PER_YEAR);
    const team = next.worldClubs!.runtimeByClubId[target.clubId]!;
    expect(team.paidTrial).toMatchObject({ id: m.id, age: 21, market: { untilSeason: 2 } });
    const incumbent = team.fullRoster.find(p => p.role === m.role)!;
    incumbent.stats = { agility: 19, intelligence: 19, mentality: 19, constitution: 19, experience: 19 };
    const third = settlePlayerMarket(newSeason(next), next.worldClubs!, 3).worldClubs!;
    expect(third.runtimeByClubId[target.clubId]?.paidTrial).toBeUndefined();
    expect(third.market!.freeAgents.find(p => p.player.id === m.id)).toMatchObject({ reason: '合同到期', player: { age: 22 } });
  });

  it('does not carry a trial over to the replacement organisation after a closure', () => {
    const { s, m, target } = signedTrial(WEEKS_PER_YEAR - 3);
    const next = newSeason(s);
    next.worldClubs!.runtimeByClubId[target.clubId]!.business!.orgId += ':new';
    const market = settlePlayerMarket(next, s.worldClubs!, 2).worldClubs!;
    expect(market.runtimeByClubId[target.clubId]!.paidTrial).toBeUndefined();
    expect(market.market!.freeAgents.find(p => p.player.id === m.id)).toMatchObject({
      reason: '俱乐部解散', formerOrgId: target.orgId,
    });
  });
});
