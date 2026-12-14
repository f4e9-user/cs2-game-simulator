import { WEEKS_PER_YEAR } from '../constants.js';
import { describe, expect, it } from 'vitest';
import type { GameSession } from '../../types.js';
import { initPlayer } from '../player.js';
import { createSession } from '../session.js';
import { activateClubRuntime } from '../worldClubs.js';
import { worldPlayerToTeammate } from '../npcDevelopment.js';
import {
  completeSigning,
  publicContract,
  publicPlayerMarket,
  releaseDisplaced,
  settlePlayerMarket,
  signingTerms,
} from '../playerMarket.js';
import { makeRng } from '../resolver.js';
import { hashString } from '../utils.js';

const home = 'club-cyber-academy';
const buyer = 'club-meteor-prime';
function fixture() {
  const p = initPlayer({ name: '见证者', traitIds: ['aim-god', 'ice-cold', 'tactical-mind'], backgroundId: '' });
  let session = createSession(p, 411);
  for (const club of [home, buyer]) session = activateClubRuntime(session, club, 'test');
  const previous = structuredClone(session.worldClubs!);
  session.worldClubs!.season = 2;
  session.player.year = 2;
  session.player.round = WEEKS_PER_YEAR;
  return {
    session,
    previous,
    source: session.worldClubs!.runtimeByClubId[home]!,
    target: session.worldClubs!.runtimeByClubId[buyer]!,
  };
}

function freeAgents(s: GameSession) {
  return s.worldClubs!.market!.freeAgents;
}

describe('contract and free agent market', () => {
  it('settles a real fee and bonus on signing only, rejecting unfunded bids and unaffordable salaries', () => {
    const { source, target } = fixture();
    const player = source.fullRoster[0]!;
    const terms = signingTerms(player, target, 2)!;
    const initial = structuredClone(target);
    const signed = completeSigning(player, target, '龙腾电竞青训', terms, 2, WEEKS_PER_YEAR, source);
    expect(target).toEqual(initial);
    expect(signed.member.id).toEqual(player.id);
    expect(signed.member.market!.salary).toBe(terms.salary);
    expect(signed.seller!.business!.balance).toBe(source.business!.balance + terms.fee);
    expect(signed.buyer.business!.balance).toBe(target.business!.balance - terms.fee - terms.signingBonus);
    expect(signed.buyer.business!.transferBudget).toBe(
      target.business!.transferBudget - terms.fee - terms.signingBonus,
    );
    expect(signingTerms(signed.member, source, 3)).toBeNull();
    target.business!.transferBudget = 0;
    expect(signingTerms(player, target, 2)).toBeNull();
    expect(signingTerms(player, target, 2, true)).toBeNull();
  });

  it('keeps academy departures recognisable on the market and gives them a real chance to earn a role elsewhere', () => {
    const { session, previous, source, target } = fixture();
    const p = previous.runtimeByClubId[home]!.academy![0]!;
    p.age = 20;
    p.stats = { agility: 17, experience: 6, constitution: 14, intelligence: 16, mentality: 17 };
    source.academy = source.academy!.filter((member) => member.id !== p.id);
    const before = structuredClone(previous);
    const next = settlePlayerMarket(session, previous, 2);
    expect(previous).toEqual(before);
    expect(settlePlayerMarket(next, previous, 2)).toBe(next);
    const listed = publicPlayerMarket(next.worldClubs!);
    const observed = listed.freeAgents.find((a) => a.id === p.id)!;
    expect(observed).toMatchObject({ name: p.name, age: 21, formerClubId: home, reason: '青训落选' });
    expect(observed).not.toHaveProperty('stats');
    expect(listed.stories.find((s) => s.playerId === p.id)).toMatchObject({
      kind: 'academy-rejection',
      orgId: home,
    });
    const newPool = structuredClone(next.worldClubs!);
    for (const m of newPool.runtimeByClubId[buyer]!.fullRoster) m.market!.untilSeason = 5;
    const incumbent = newPool.runtimeByClubId[buyer]!.fullRoster.find((m) => m.role === p.role)!;
    incumbent.stats = { agility: 1, experience: 1, constitution: 2, intelligence: 1, mentality: 1 };
    const third = settlePlayerMarket({ ...next, worldClubs: newPool }, next.worldClubs!, 3);
    const signed = third.worldClubs!.runtimeByClubId[buyer]!.fullRoster.find((member) => member.id === p.id)!;
    expect(signed).toMatchObject({
      age: 22,
      role: p.role,
      clubId: buyer,
      status: 'starter',
      scoutedRound: p.joinedRound,
      promotedRound: 2 * WEEKS_PER_YEAR,
    });
    expect(freeAgents(third).some((a) => a.player.id === p.id)).toBe(false);
    expect(freeAgents(third).some((a) => a.player.id === incumbent.id)).toBe(true);
    expect(third.worldClubs!.runtimeByClubId[buyer]!.business!.transferBudget).toBeLessThan(
      target.business!.transferBudget,
    );
    const frozen = structuredClone(third.worldClubs!);
    frozen.majorHistory = [
      {
        championClubId: buyer,
        runnerUpClubId: home,
        season: 3,
        tournamentId: 'y3-major-01',
        winnerMvp: { clubId: buyer, playerId: p.id, playerName: p.name, rating: 1.25, award: 'MVP' },
      },
    ];
    const fourth = settlePlayerMarket(third, frozen, 4);
    const breakout = fourth.worldClubs!.market!.stories.find(
      (s) => s.playerId === p.id && s.kind === 'breakthrough',
    )!;
    expect(breakout.text).toContain('Major');
    expect(breakout.fromClubId).toBe(home);
    expect(breakout.clubId).toBe(buyer);
  });

  it('releases a dissolved roster without duplicating live members, and preserves the old organization identity', () => {
    const { session, previous, source } = fixture();
    const former = previous.runtimeByClubId[home]!;
    const released = [...former.fullRoster, ...former.academy!];
    source.business!.orgId = home + '@2';
    source.displayName = '新东家';
    source.fullRoster = source.fullRoster.map((p) => ({ ...p, id: p.id + '@2' }));
    source.academy = source.academy!.map((p) => ({ ...p, id: p.id + '@2' }));
    const next = settlePlayerMarket(session, previous, 2, released);
    const listed = freeAgents(next).filter((p) => p.formerOrgId === home);
    expect(listed).toHaveLength(7);
    expect(listed.every((p) => p.reason === '俱乐部解散' && p.formerClub === '龙腾电竞青训')).toBe(true);
    expect(listed[0]!.player.age).toBe(released[0]!.age + 1);
    expect(
      next.worldClubs!.market!.stories.filter((s) => s.orgId === home).every((s) => s.kind === 'dissolution'),
    ).toBe(true);
  });

  it('respects a signed contract then honors a teammate walking away at expiry and fills exactly that role', () => {
    const { session, previous, source } = fixture();
    const member = source.fullRoster[0]!;
    let seed = 0;
    while (makeRng(hashString(`w${seed}:walk:2:${member.id}`))() > 0.8) seed++;
    session.id = 'w' + seed;
    member.market = { ambition: '薪资', salary: 100, askingSalary: 108, untilSeason: 2 };
    session.player.team = {
      clubId: home,
      name: '龙腾电竞青训',
      tier: 'youth',
      region: '亚太',
      tag: 'DRGJ',
      joinedRound: 1,
      monthlySalary: 10,
    };
    session.player.roster = source.fullRoster.slice(0, 4).map((m) => worldPlayerToTeammate(m, 50));
    const held = settlePlayerMarket(session, previous, 2);
    expect(held.player.roster![0]!.id).toEqual(member.id);
    member.market.untilSeason = 1;
    const next = settlePlayerMarket(session, previous, 2);
    expect(freeAgents(next).find((a) => a.player.id === member.id)).toMatchObject({ reason: '主动离队' });
    const replacement = next.worldClubs!.runtimeByClubId[home]!.fullRoster[0]!;
    expect(replacement.id).not.toEqual(member.id);
    expect(replacement.role).toEqual(member.role);
    expect(next.player.roster![0]!.id).toEqual(replacement.id);
    expect(next.worldClubs!.runtimeByClubId[home]!.academy).toHaveLength(2);
  });

  it('retains an outgoing starter once when a teammate signing is resolved mid-season', () => {
    const { source, previous } = fixture();
    const old = previous.runtimeByClubId[home]!;
    const displaced = old.fullRoster[0]!;
    source.fullRoster.shift();
    const once = releaseDisplaced(previous, old, source, 1);
    const twice = releaseDisplaced(once, old, source, 1);
    expect(twice.market!.freeAgents.filter((a) => a.player.id === displaced.id)).toHaveLength(1);
    expect(once.market!.stories).toEqual(twice.market!.stories);
    expect(twice.market!.freeAgents[0]!.reason).toBe('失去首发');
  });

  it.each([false, true])(
    'records injury severity and never returns a medical retiree to the market (%s)',
    (severe) => {
      const { session, source, previous } = fixture();
      const p = source.fullRoster[0]!;
      p.market = { ...publicContract(p, source), injurySeason: 1, untilSeason: 5 };
      previous.runtimeByClubId[home]!.seasonRecord!.events = 24;
      let seed = 0;
      while (
        makeRng(hashString(`w${seed}:health:2:${p.id}`))() >= 0.04 ||
        makeRng(hashString(`w${seed}:severity:2:${p.id}`))() < 0.45 !== severe
      )
        seed++;
      session.id = 'w' + seed;
      const next = settlePlayerMarket(session, previous, 2);
      const club = next.worldClubs!.runtimeByClubId[home]!;
      const current = club.fullRoster.find((m) => m.id === p.id);
      if (severe) {
        expect(current).toBeUndefined();
        expect(club.fullRoster[0]!.role).toBe(p.role);
        expect(freeAgents(next).some((a) => a.player.id === p.id)).toBe(false);
        expect(
          next.worldClubs!.market!.stories.some((s) => s.kind === 'injury-retirement' && s.playerId === p.id),
        ).toBe(true);
      } else {
        expect(current!.stats.agility).toBeLessThan(p.stats.agility);
        expect(current!.market!.injury).toBeDefined();
        expect(current!.market!.injurySeason).toBe(2);
      }
    },
  );
});
