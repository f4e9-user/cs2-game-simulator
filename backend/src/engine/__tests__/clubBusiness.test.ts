import { academyClubId } from '../../../../shared/clubNames.js';
import { WEEKS_PER_YEAR } from '../constants.js';
import { describe, expect, it } from 'vitest';
import { CLUBS, getClub } from '../../data/clubs.js';
import { getTournament } from '../../data/tournaments.js';
import type { ClubRuntimeState, GameSession } from '../../types.js';
import {
  businessPower,
  businessWage,
  initialBusiness,
  organizationId,
  previewClubBusiness,
  regionEntryBonus,
  settleClubBusiness,
} from '../clubBusiness.js';
import { generateTeamOffer } from '../club.js';
import { initPlayer } from '../player.js';
import { createSession } from '../session.js';
import { createTournamentInstance } from '../tournamentInstance.js';
import { playerWorld } from '../clubPublic.js';
import { clubForSeason, recordTournamentStanding, tickWorldClubRuntimes } from '../worldClubs.js';
import { directorOptions } from '../worldDirector.js';

const id = 'club-titan-corp';
function observer(seed: number) {
  return createSession(
    initPlayer({
      name: '观察者',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    }),
    seed,
  );
}

function fixture(seed = 22) {
  const s = tickWorldClubRuntimes(observer(seed), 4);
  const club = s.worldClubs!.runtimeByClubId[id]!;
  club.business = initialBusiness(getClub(id)!);
  s.player.year = 2;
  s.player.round = WEEKS_PER_YEAR;
  return s;
}

function insolvent(s: GameSession, years = 2) {
  const club = s.worldClubs!.runtimeByClubId[id]!;
  Object.assign(club.business!, { balance: -50_000, deficitYears: years, status: 'distressed' });
  club.seasonRecord = { events: 10, titles: 0, wins: 0, majorTitles: 0 };
  return club;
}

function trophySeason(club: ClubRuntimeState, majors: number) {
  club.seasonRecord = { events: 10, wins: majors + 2, titles: majors + 2, majorTitles: majors };
  club.seasonPoints = 150;
}

function underperformingClub(seed: number) {
  const s = fixture(seed);
  Object.assign(s.player, { year: 1, round: WEEKS_PER_YEAR - 6, week: WEEKS_PER_YEAR - 5 });
  const club = s.worldClubs!.runtimeByClubId[id]!;
  club.business!.balance = -800;
  club.currentForm = -30;
  club.seasonRecord = { events: 8, wins: 0, titles: 0, majorTitles: 0 };
  club.seasonPoints = 0;
  return s;
}

function settle(s: GameSession) {
  return settleClubBusiness({ ...s, player: { ...s.player, year: 2, round: WEEKS_PER_YEAR, week: 1 } }, WEEKS_PER_YEAR);
}

const privateDetails = /[\d¥￥]|预算|资不抵债|赤字|资金缺口|账面|余额|支出|千元|转会费/;

describe('public reporting of private ownership decisions', () => {
  it('publishes the two reports once in the weekly news and uses the new backer for market terms', () => {
    let s = tickWorldClubRuntimes(underperformingClub(5), WEEKS_PER_YEAR - 6);
    const reports = () =>
      s.weeklyNews!.filter((item) => item.eventId.startsWith('club-news:') && item.source?.clubId === id);
    expect(reports().map((item) => item.title)).toEqual([expect.stringContaining('媒体爆料')]);
    s = tickWorldClubRuntimes(s, WEEKS_PER_YEAR - 6);
    for (let round = WEEKS_PER_YEAR - 5; round <= WEEKS_PER_YEAR; round++) {
      const player = { ...s.player, round, year: round === WEEKS_PER_YEAR ? 2 : 1, week: 1 + (round % WEEKS_PER_YEAR) };
      s = tickWorldClubRuntimes({ ...s, player }, round);
    }
    s = tickWorldClubRuntimes(s, WEEKS_PER_YEAR);
    expect(reports().map((item) => item.title)).toEqual([
      expect.stringContaining('媒体爆料'),
      expect.stringContaining('官方公告'),
    ]);
    const capital = clubForSeason(getClub(id)!, s).capital;
    expect(capital).toBe(s.worldClubs!.runtimeByClubId[id]!.business!.ownerCapital);
    expect(capital).toBeLessThan(getClub(id)!.capital!);
  });

  it('leaks once, survives a reload, and only changes funding at the official decision', () => {
    const s = underperformingClub(5);
    const original = structuredClone(s.worldClubs!.runtimeByClubId[id]!.business!);
    expect(previewClubBusiness(s, 38).bulletins).toEqual([]);
    const preview = previewClubBusiness(s, WEEKS_PER_YEAR - 6);
    expect(preview.bulletins).toHaveLength(1);
    expect(preview.bulletins[0]).toMatchObject({
      kind: 'rumour',
      orgId: id,
      title: expect.stringContaining('媒体爆料'),
    });
    expect(preview.bulletins[0]!.text).toContain('可能');
    expect(s.worldClubs!.runtimeByClubId[id]!.business).toEqual(original);
    s.worldClubs!.league = structuredClone(preview.league);
    expect(previewClubBusiness(s, WEEKS_PER_YEAR - 6).bulletins).toEqual([]);
    expect(previewClubBusiness(s, WEEKS_PER_YEAR - 5).league).toBe(s.worldClubs!.league);

    const result = settle(s);
    const updated = result.runtimeByClubId[id]!.business!;
    expect(updated.ownerCapital).toBeLessThan(original.ownerCapital);
    expect(updated.investment).toBe(0);
    expect(updated.transferBudget).toBeLessThan(original.transferBudget);
    expect(updated.balance).toBe(original.balance + updated.revenue - updated.expenses);
    expect(result.league.ownerReview).toBeUndefined();
    expect(result.bulletins).toHaveLength(1);
    expect(result.bulletins[0]).toMatchObject({
      kind: 'confirmed',
      orgId: id,
      title: expect.stringContaining('官方公告'),
      text: expect.stringContaining('退出合作'),
    });
    const news = [...preview.bulletins, ...result.bulletins];
    expect(new Set(news.map((item) => item.id)).size).toBe(2);
    for (const item of news) {
      expect(item.id).toMatch(/^club-news:/);
      expect(item.title + item.text).not.toMatch(privateDetails);
    }
    s.worldClubs!.league = result.league;
    s.worldClubs!.runtimeByClubId = result.runtimeByClubId;
    expect(settle(s).bulletins).toEqual([]);
  });

  it('can overturn the same report with a late Major win and clear the rumour publicly', () => {
    const s = underperformingClub(5);
    const preview = previewClubBusiness(s, WEEKS_PER_YEAR - 6);
    expect(preview.bulletins[0]?.kind).toBe('rumour');
    s.worldClubs!.league = preview.league;
    const club = s.worldClubs!.runtimeByClubId[id]!;
    trophySeason(club, 1);
    const result = settle(s);
    expect(result.runtimeByClubId[id]!.business!.ownerCapital).toBe(club.business!.ownerCapital);
    expect(result.bulletins).toHaveLength(1);
    expect(result.bulletins[0]).toMatchObject({
      kind: 'denied',
      orgId: id,
      title: expect.stringContaining('官方公告'),
      text: expect.stringContaining('撤资传闻'),
    });
    expect(result.headlines.join('')).not.toMatch(privateDetails);
  });

  it('announces a reduction directly with no invented leak, including skipped press windows', () => {
    const s = underperformingClub(1);
    const preview = previewClubBusiness(s, WEEKS_PER_YEAR - 6);
    expect(preview.bulletins).toEqual([]);
    expect(preview.league?.ownerReview?.clubId).toBe(id);
    const skipped = settle(s);
    s.worldClubs!.league = preview.league;
    const result = settle(s);
    expect(result.bulletins).toEqual(skipped.bulletins);
    expect(result.bulletins[0]).toMatchObject({
      kind: 'confirmed',
      text: expect.stringContaining('减少投入'),
    });
    expect(result.headlines.join('')).not.toMatch(/传闻|爆料/);
    expect(result.headlines.join('')).not.toMatch(privateDetails);
  });

  it('combines the final response and closure without promising signings for a dissolved club', () => {
    const s = underperformingClub(5);
    s.worldClubs!.league = previewClubBusiness(s, WEEKS_PER_YEAR - 6).league;
    insolvent(s);
    const result = settle(s);
    expect(result.bulletins).toHaveLength(1);
    expect(result.bulletins[0]).toMatchObject({ kind: 'closure', orgId: id });
    expect(result.headlines[0]).toContain('出资方退出');
    expect(result.headlines[0]).toContain(result.league.closures[0]!.successorName);
    expect(result.headlines[0]).not.toMatch(/引援计划/);
    expect(result.headlines[0]).not.toMatch(privateDetails);
  });
});

describe('club accounts and regional form', () => {
  it('accrues group travel once per LAN only on private club accounts and clears it at year end', () => {
    const s = fixture();
    const club = { ...s.worldClubs!.runtimeByClubId[id]!, displayRegion: '欧洲' };
    const online = recordTournamentStanding(club, getTournament('y1-c-01')!, 'early-exit');
    expect(online.business?.pendingTravel ?? 0).toBe(0);
    const away = recordTournamentStanding(online, getTournament('y1-c-02')!, 'win');
    expect(away.business?.pendingTravel).toBe(7);
    const wallet = s.player.stats.money;
    s.worldClubs!.runtimeByClubId[id] = away;
    expect(JSON.stringify(playerWorld(s.worldClubs!))).not.toContain('pendingTravel');
    const bill = settleClubBusiness(s, WEEKS_PER_YEAR).runtimeByClubId[id]!.business!;
    expect(bill.pendingTravel).toBe(0);
    s.worldClubs!.runtimeByClubId[id] = { ...away, business: { ...away.business!, pendingTravel: 0 } };
    const local = settleClubBusiness(s, WEEKS_PER_YEAR).runtimeByClubId[id]!.business!;
    expect(bill.expenses - local.expenses).toBe(7);
    expect(s.player.stats.money).toBe(wallet);
  });

  it('settles once, excludes placeholders, and charges salaries and operating costs exactly once', () => {
    const s = fixture();
    const old = s.worldClubs!.runtimeByClubId[id]!;
    const initial = old.business!.balance;
    const next = settleClubBusiness(s, WEEKS_PER_YEAR);
    const updated = next.runtimeByClubId[id]!;
    const books = updated.business!;
    expect(books.payroll).toBe(60 * businessWage.top);
    expect(books.expenses).toBeGreaterThan(books.payroll);
    expect(books.balance).toBe(initial + books.revenue + books.investment - books.expenses);
    expect(books.transferBudget).toBeLessThanOrEqual(Math.max(0, books.balance));
    expect(old.business!.season).toBe(0);
    expect(next.league.regions.reduce((sum, r) => sum + r.clubs, 0)).toBe(CLUBS.filter(c => !c.isRival).length);
    expect(settleClubBusiness(s, WEEKS_PER_YEAR)).toEqual(next);
    s.worldClubs = { ...s.worldClubs!, league: next.league, runtimeByClubId: next.runtimeByClubId };
    const again = settleClubBusiness(s, WEEKS_PER_YEAR);
    expect(again.runtimeByClubId[id]!.business).toEqual(books);
    expect(again.headlines).toEqual([]);
  });

  it('rescues a cash-strapped roster with real owner money without changing match facts', () => {
    const s = underperformingClub(6);
    const club = s.worldClubs!.runtimeByClubId[id]!;
    const result = settle(s);
    const updated = result.runtimeByClubId[id]!;
    expect(result.bulletins[0]).toMatchObject({ kind: 'investment', orgId: id });
    expect(result.headlines[0]).not.toMatch(privateDetails);
    const b = updated.business!;
    expect(b.balance - b.investment).toBeLessThan(0);
    expect(b.balance).toBeGreaterThan(0);
    expect(b.transferBudget).toBeGreaterThan(0);
    expect(b.reason).toContain('老板注资');
    expect(updated.fullRoster).toEqual(club.fullRoster);
    expect(updated.seasonRecord).toEqual(club.seasonRecord);
  });

  it('counts the player in place of one starter, including the actual negotiated monthly salary', () => {
    const s = fixture();
    const { name, tag, tier, region } = getClub(id)!;
    s.player.team = { name, tag, tier, region, clubId: id, joinedRound: 1, monthlySalary: 143 };
    const books = settleClubBusiness(s, WEEKS_PER_YEAR).runtimeByClubId[id]!.business!;
    expect(books.payroll).toBe((4 * businessWage.top + 143) * 12);
  });

  it('makes cash shortages visible before bankruptcy and defers closures during a registered event', () => {
    const s = fixture();
    const club = insolvent(s, 0);
    const first = settleClubBusiness(s, WEEKS_PER_YEAR);
    expect(first.closedIds).not.toContain(id);
    const distressed = first.runtimeByClubId[id]!;
    expect(distressed.business).toMatchObject({ deficitYears: 1, status: 'distressed', transferBudget: 0 });
    expect(businessPower(distressed)).toBeLessThan(0);
    insolvent(s);
    s.activeTournamentInstance = createTournamentInstance(s, getTournament('y1-major-01')!);
    expect(s.activeTournamentInstance.teams.some((t) => t.clubId === id)).toBe(true);
    expect(settleClubBusiness(s, WEEKS_PER_YEAR).closedIds).not.toContain(id);
    s.activeTournamentInstance = null;
    trophySeason(club, 1);
    expect(settleClubBusiness(s, WEEKS_PER_YEAR).closedIds).not.toContain(id);
  });

  it('protects a real application and offer from being silently assigned to a replacement', () => {
    const s = fixture();
    insolvent(s);
    s.player.pendingApplication = {
      clubId: id,
      clubName: getClub(id)!.name,
      appliedRound: WEEKS_PER_YEAR - 1,
      responseRound: WEEKS_PER_YEAR + 1,
    };
    expect(settleClubBusiness(s, WEEKS_PER_YEAR).closedIds).not.toContain(id);
    s.player.pendingApplication = null;
    s.player.pendingOffer = generateTeamOffer(id, s);
    expect(settleClubBusiness(s, WEEKS_PER_YEAR).closedIds).not.toContain(id);
    s.player.pendingOffer = null;
    s.player.pendingApplication = {
      clubId: academyClubId(id)!, clubName: getClub(academyClubId(id)!)!.name,
      appliedRound: WEEKS_PER_YEAR - 1, responseRound: WEEKS_PER_YEAR + 1,
    };
    expect(settleClubBusiness(s, WEEKS_PER_YEAR).closedIds).not.toContain(id);
    s.player.pendingApplication = null;
    expect(settleClubBusiness(s, WEEKS_PER_YEAR).closedIds).toContain(id);
  });

  it('releases the player from the junior squad when the parent closes, not when the junior ledger runs short', () => {
    const s = fixture();
    const junior = getClub(academyClubId(id)!)!;
    const academy = s.worldClubs!.runtimeByClubId[junior.id]!;
    Object.assign(academy.business!, { balance: -50_000, deficitYears: 3, status: 'distressed' });
    expect(settleClubBusiness(s, WEEKS_PER_YEAR).closedIds).not.toContain(junior.id);
    s.player.team = { ...junior, clubId: junior.id, monthlySalary: 12, joinedRound: 4 };
    s.player.stage = 'youth';
    insolvent(s);
    const next = tickWorldClubRuntimes(s, WEEKS_PER_YEAR);
    expect(next.player.team).toBeNull();
    expect(next.worldClubs!.runtimeByClubId[junior.id]!.fullRoster.some(p => academy.fullRoster.some(old => old.id === p.id))).toBe(false);
  });

  it('settles the player contract and makes unretired starters available to other organisations', () => {
    const s = fixture();
    const club = insolvent(s);
    const { name, tag, tier, region } = getClub(id)!;
    s.player.team = { name, tag, tier, region, clubId: id, joinedRound: 1, monthlySalary: 120 };
    s.player.stage = 'pro';
    club.fullRoster[0]!.age = 21;
    const old = club.fullRoster[0]!.id;
    const next = tickWorldClubRuntimes(s, WEEKS_PER_YEAR);
    expect(next.player.team).toBeNull();
    expect(next.player.management?.log[0]).toContain('解散');
    const pool = next.worldClubs!;
    expect(pool.market!.freeAgents).toContainEqual(
      expect.objectContaining({
        player: expect.objectContaining({ id: old }),
        formerClub: name,
        formerOrgId: id,
        reason: '俱乐部解散',
      }),
    );
    expect(pool.seasonSummaries![0]!.clubTable!.find((row) => row.clubId === id)?.orgId).toBe(id);
    expect(organizationId(pool.runtimeByClubId[id]!)).toBe(id + '@2');
  });

  it('keeps distinct legal identities and releases the old roster when a failed club loses its slot', () => {
    const s = fixture();
    const club = insolvent(s);
    const academyId = academyClubId(id)!;
    const academy = s.worldClubs!.runtimeByClubId[academyId]!;
    const ids = [club, academy].flatMap(c => [...c.fullRoster, ...c.academy!]).map((p) => p.id).sort();
    const end = settleClubBusiness(s, WEEKS_PER_YEAR);
    expect(end.closedIds).toEqual([id, academyId]);
    const newJunior = end.runtimeByClubId[academyId]!;
    const newSenior = end.runtimeByClubId[id]!;
    expect(newJunior).toMatchObject({
      displayName: newSenior.displayName + '青训', displayRegion: newSenior.displayRegion,
      tier: 'youth', business: { orgId: academyId + '@2', ownerCapital: newSenior.business!.ownerCapital },
    });
    expect(end.bulletins[0]!.text).toContain(getClub(academyId)!.name);
    expect(end.league.closures[1]?.clubId).toBe(academyId);
    expect(end.released.map((p) => p.id).sort()).toEqual(ids);
    const next = end.runtimeByClubId[id]!;
    expect(organizationId(next)).toBe(id + '@2');
    expect(organizationId(club)).toBe(id);
    expect(next.tier).toBe('pro');
    expect(next.displayName).not.toBe(getClub(id)!.name);
    expect(next.seasonRecord!.titles).toBe(0);
    expect(next.recentResults).toEqual([]);
    const players = [...next.fullRoster, ...next.academy!];
    expect(players).toHaveLength(7);
    expect(players.every((p) => p.clubId === id && !ids.includes(p.id))).toBe(true);
    expect(new Set(next.fullRoster.map((p) => p.role)).size).toBe(5);
    expect(end.league.closures[0]).toMatchObject({
      name: getClub(id)!.name,
      orgId: id,
      successorId: id + '@2',
      successorName: next.displayName,
    });
    expect(end.headlines[0]).toContain('破产解散');
  });

  it('keeps the former Major champion in the archives without showing its honours to the successor’s director', () => {
    let s = observer(10);
    function advanceTo(round: number) {
      for (let r = s.player.round + 1; r <= round; r++) {
        const player = { ...s.player, round: r, year: 1 + Math.floor(r / WEEKS_PER_YEAR), week: 1 + (r % WEEKS_PER_YEAR), day: 7 };
        s = tickWorldClubRuntimes({ ...s, player }, r);
      }
    }
    // Simulate an actual Major. Only the financial shock is injected. The
    // champion retains its slot for S2 and closes after another year in debt.
    advanceTo(WEEKS_PER_YEAR - 1);
    const winner = s.worldClubs!.majorHistory![0]!;
    const slot = winner.championClubId;
    const definition = getClub(slot)!;
    s.worldClubs!.runtimeByClubId[slot]!.business!.balance = -50_000;
    // The rotating six-story shortlist may legitimately omit the champion.
    // Ask for the director's brief about this specific organization.
    const brief = () => directorOptions({
      ...s,
      worldClubs: { ...s.worldClubs!, activeClubIds: [slot], relevantClubIds: [], staticClubIds: [] },
    }).find((option) => option.clubId === slot)?.description;
    advanceTo(WEEKS_PER_YEAR + 9);
    expect(brief()).toContain('往季VRS 2026年');
    expect(brief()).toContain('2026年赢得Major');
    expect(clubForSeason(definition, s).clubArchetype).toBe(definition.clubArchetype);

    advanceTo(2 * WEEKS_PER_YEAR + 1);
    const pool = s.worldClubs!;
    const successor = pool.runtimeByClubId[slot]!;
    expect(pool.majorHistory).toContainEqual(winner);
    const s1 = pool.seasonSummaries!.find((summary) => summary.season === 1)!;
    expect(s1.clubTable!.find((row) => row.clubId === slot)).toMatchObject({
      orgId: slot,
      name: definition.name,
      majorTitles: pool.majorHistory!.filter(item => item.season === 1 && item.championClubId === slot).length,
    });
    expect(successor.business).toMatchObject({ orgId: slot + '@3', foundedSeason: 3, deficitYears: 0 });
    expect(clubForSeason(definition, s)).toMatchObject({
      name: successor.displayName,
      tier: successor.tier,
      capital: successor.business!.ownerCapital,
      clubArchetype: 'regional-pride',
      heritage: 15,
    });
    expect(successor.seasonRecord!.majorTitles).toBe(0);
    expect(brief()).toContain(successor.displayName);
    expect(brief()).not.toMatch(/往季VRS|赢得Major/);

    // Once the new club has a completed season, its own VRS is visible.
    advanceTo(3 * WEEKS_PER_YEAR + 1);
    expect(brief()).toContain('往季VRS 2028年');
    expect(brief()).not.toMatch(/202[67]年/);
  }, 15_000);

  it('reacts to sustained wins outside traditional powerhouses and recedes after losses', () => {
    const s = fixture();
    const pool = s.worldClubs!;
    const club = pool.runtimeByClubId['club-oceanic-core']!;
    const region = getClub(club.clubId)!.region;
    for (let season = 1; season <= 4; season++) {
      pool.season = season;
      for (const c of Object.values(pool.runtimeByClubId)) {
        if (getClub(c.clubId)?.region !== region) continue;
        c.seasonRecord = { events: 10, wins: 0, titles: 0, majorTitles: 0 };
        c.seasonPoints = 0;
      }
      if (season === 2 || season === 3) trophySeason(club, 2);
      const result = settleClubBusiness(s, WEEKS_PER_YEAR * season);
      pool.league = result.league;
      const form = result.league.regions.find((r) => r.region === region)!;
      if (season === 3) {
        expect(form.rising).toBe(true);
        expect(form.history).toHaveLength(3);
        expect(form.majorTitles).toBe(2);
        expect(regionEntryBonus(result.runtimeByClubId[club.clubId]!)).toBeGreaterThan(0);
      }
      if (season === 4) expect(form.delta).toBeLessThan(0);
    }
  });
});
