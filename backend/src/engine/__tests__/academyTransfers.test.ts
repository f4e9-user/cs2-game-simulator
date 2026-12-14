import { WEEKS_PER_YEAR } from '../constants.js';
import { describe, expect, it } from 'vitest';
import { childhoodFinals } from '../../../../shared/leagueHistory.js';
import type { AnnualRecord } from '../../../../shared/annualRanking.js';
import type { GameSession, WorldPlayer } from '../../types.js';
import { getClub } from '../../data/clubs.js';
import { academyBid, academyPackage } from '../academyTransfers.js';
import { applyChoice, createSession, endActionPhase, initPlayer, respondTeamOffer } from '../gameEngine.js';
import { settlePlayerMarket, signingTerms } from '../playerMarket.js';
import { runTransferWindow } from '../transferWindow.js';
import { activateClubRuntime, tickWorldClubRuntimes } from '../worldClubs.js';
import { buildWorldOverview, buildWorldTransferNews } from '../worldNews.js';

const junior = 'club-cyber-academy', senior = 'club-rising-force';
const stats = (n: number) => ({ agility: n, intelligence: n, mentality: n, experience: n, constitution: n });

function fixture(from = junior, to = senior) {
  let session = createSession(initPlayer({
    name: '转会观察', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
  }), 441);
  session.id = 'academy-contracts';
  session = activateClubRuntime(activateClubRuntime(session, from, 'trial'), to, 'trial');
  const pool = session.worldClubs!;
  const source = pool.runtimeByClubId[from]!, target = pool.runtimeByClubId[to]!;
  pool.runtimeByClubId = { [from]: source, [to]: target };
  pool.activeClubIds = [from, to];
  pool.relevantClubIds = pool.staticClubIds = [];
  source.seasonRecord = { events: 8, wins: 3, titles: 2, majorTitles: 0 };
  target.seasonRecord = { events: 8, wins: 0, titles: 0, majorTitles: 0 };
  target.currentForm = -30;
  for (const p of source.fullRoster) {
    p.age = 18;
    p.joinedRound = 0;
    p.stats = stats(10);
  }
  for (const p of target.fullRoster) {
    p.age = 23;
    p.stats = stats(8);
  }
  target.business!.balance = 5000;
  target.business!.transferBudget = 1000;
  target.business!.lastOwnerChangeSeason = 1;
  return { session, source, target, pool };
}

function yearTwo(session: GameSession): GameSession {
  return { ...session, player: { ...session.player, year: 2, week: 1, round: WEEKS_PER_YEAR } };
}

function row(p: WorldPlayer, rating: number, titles = 0): AnnualRecord {
  return {
    id: p.id, name: p.name, clubs: [getClub(p.clubId)!.name], titles, ratingSum: rating * 10,
    matches: 10, events: 4, estimated: true, strongMatches: 0, eliteMatches: 0, eliteTitles: 0,
    majorTitles: 0, mvps: 0, highlights: 0, weight: 10, weightedPerformance: 0, strongPerformance: 0, eliteMvps: 0,
  };
}

describe('academy transfer window', () => {
  it('does not sell an academy to its own first team or depend on a childhood final for promotion', () => {
    const { source, target, pool } = fixture('club-sea-academy', 'club-eastwave');
    const previous = structuredClone(pool);
    expect(academyPackage(previous, [source, target])).toBeUndefined();
    const player = source.fullRoster[0]!;
    player.stats = stats(14);
    const out = target.fullRoster.find(p => p.role === player.role)!;
    previous.annualRanking = {
      season: 1, played: [], history: [], records: { [player.id]: row(player, 1.21), [out.id]: row(out, 0.87) },
    };
    expect(academyBid(previous, target, source)?.player.id).toBe(player.id);
  });

  it('sells an actual five-player cohort in the season rollover with one announcement and five real releases', () => {
    const { session, source, target } = fixture();
    const ids = source.fullRoster.map(p => p.id);
    const s = tickWorldClubRuntimes(yearTwo(session), WEEKS_PER_YEAR);
    const pool = s.worldClubs!, buyer = pool.runtimeByClubId[senior]!, seller = pool.runtimeByClubId[junior]!;
    expect(buyer.playerIds).toEqual(ids);
    expect(buyer.fullRoster.map(p => p.id)).toEqual(ids);
    for (const p of buyer.fullRoster) {
      const old = source.fullRoster.find(member => member.id === p.id)!;
      expect(p).toMatchObject({
        clubId: senior, name: old.name, role: old.role, age: 19, status: 'starter', scoutedRound: 0, promotedRound: WEEKS_PER_YEAR,
        market: { priorClubId: junior, joinedSeason: 2 },
      });
      expect(p.market!.salary).toBeGreaterThan(0);
    }
    expect(seller.playerIds).toEqual(expect.arrayContaining(source.academy!.map(p => p.id)));
    const active = [seller, buyer].flatMap(c => [...c.fullRoster, ...c.academy!]);
    expect(new Set(active.map(p => p.id)).size).toBe(14);
    expect(new Set(seller.fullRoster.map(p => p.role)).size).toBe(5);
    const released = pool.market!.freeAgents.filter(a => a.reason === '失去首发');
    expect(released.map(a => a.player.id).sort()).toEqual(target.fullRoster.map(p => p.id).sort());
    const table = pool.seasonSummaries![0]!.clubTable!;
    expect(table.find(c => c.clubId === junior)?.titles).toBe(2);
    expect(table.find(c => c.clubId === senior)?.titles).toBe(0);
    const group = s.transferHistory!.filter(t => t.groupId?.startsWith('academy-package:'));
    expect(group).toHaveLength(10);
    expect(new Set(group.map(t => t.groupId)).size).toBe(1);
    const news = s.weeklyNews!.filter(n => n.title.includes('整队'));
    expect(news).toHaveLength(1);
    for (const p of source.fullRoster) expect(news[0]!.narrative).toContain(p.name);
    expect(buildWorldTransferNews(s)).toEqual([]);
    expect(buildWorldTransferNews({ ...s, weeklyNews: [] })).toHaveLength(1);
    const members = buildWorldOverview(s).clubs[senior]!.roster;
    for (const id of ids) expect(members.find(p => p.id === id)?.milestones?.join('')).toContain('青训五人组');
    expect(tickWorldClubRuntimes(structuredClone(s), WEEKS_PER_YEAR).transferHistory).toEqual(s.transferHistory);
  });

  it('checks the full budget before signing, pays the actual sellers and refuses a changed or unproven cohort', () => {
    const { pool, source, target } = fixture();
    const previous = structuredClone(pool);
    const price = source.fullRoster.map(p => signingTerms(p, target, 2, false, 0.55)!);
    const fees = price.reduce((sum, t) => sum + t.fee, 0);
    const cost = fees + price.reduce((sum, t) => sum + t.signingBonus, 0);
    const select = () => academyPackage(previous, [source, target]);
    target.business!.transferBudget = cost - 1;
    const before = structuredClone(pool);
    expect(select()).toBeUndefined();
    expect(pool).toEqual(before);
    target.business!.transferBudget = cost;
    const deal = select()!;
    expect(deal.buyer.business!.transferBudget).toBe(0);
    expect(deal.buyer.business!.balance).toBe(target.business!.balance - cost);
    expect(deal.seller.business!.balance).toBe(source.business!.balance + fees);
    const prior = previous.runtimeByClubId[junior]!;
    prior.seasonRecord!.titles = 1;
    expect(select()).toBeUndefined();
    prior.seasonRecord!.titles = 2;
    previous.annualRanking = { season: 1, history: [], played: [], records: {} };
    for (const p of source.fullRoster) previous.annualRanking.records[p.id] = row(p, 1.06, 2);
    expect(select()).toBeDefined();
    previous.annualRanking.records[source.fullRoster[0]!.id]!.titles = 1;
    expect(select()).toBeUndefined();
    previous.annualRanking.records[source.fullRoster[0]!.id] = { ...row(source.fullRoster[0]!, 1.06, 2), clubs: ['老东家'] };
    expect(select()).toBeUndefined();
    previous.annualRanking = undefined;
    source.fullRoster[0]!.id += '-new';
    expect(select()).toBeUndefined();
  });

  it('leaves the human roster untouched even if the club qualifies for an offer', () => {
    const { session, source, pool } = fixture();
    session.player.pendingOffer = {
      clubId: junior, clubName: '赛博学院', tag: 'CYA', region: '亚太', tier: 'youth', monthlySalary: 10,
    };
    session.player = respondTeamOffer(session, true);
    const s = runTransferWindow(yearTwo(session), 2, structuredClone(pool));
    expect(s.transferHistory?.some(t => t.groupId)).toBe(false);
    expect(s.worldClubs!.runtimeByClubId[junior]!.fullRoster).toEqual(source.fullRoster);
    expect(s.player.roster).toEqual(session.player.roster);
  });

  it('prioritises a real partner for a proven player, with a voluntary approach and a consistent offer', () => {
    const { clubId, academyId } = childhoodFinals[0]!;
    const { session, source, target } = fixture(academyId, clubId);
    const rival = 'club-meteor-prime';
    const active = activateClubRuntime(session, rival, 'second bidder');
    const pool = active.worldClubs!;
    const other = pool.runtimeByClubId[rival]!;
    other.rebuildPressure = 100;
    other.currentForm = -100;
    other.fullRoster = other.fullRoster.slice(0, 3);
    target.rebuildPressure = 85;
    const academy = getClub(academyId)!;
    active.player = {
      ...active.player, fame: 48, stage: 'youth',
      team: {
        clubId: academyId, name: academy.name, tag: academy.tag, region: academy.region,
        tier: 'youth', monthlySalary: 12, joinedRound: 1,
      },
    };
    const previous = structuredClone(pool);
    const stats = { ...row(source.fullRoster[0]!, 1.23), name: active.player.name, id: 'player', estimated: false };
    previous.annualRanking = { season: 1, played: [], history: [], records: { player: stats } };
    pool.season = 2;
    const approach = () => runTransferWindow(yearTwo(active), 2, previous);
    const rumor = (s: GameSession) => s.transferRumors?.find(t => t.playerId === 'player');
    const contacted = approach();
    expect(rumor(contacted)).toMatchObject({ fromClubId: academyId, toClubId: clubId, resolved: false });
    expect(contacted.player.team?.clubId).toBe(academyId);
    expect(contacted.player.pendingOffer).toBeFalsy();
    active.player.fame = 0;
    expect(rumor(approach())?.toClubId).toBe(clubId);
    active.player.fame = 48;
    const news = buildWorldTransferNews(contacted).find(n => n.source?.resultId === rumor(contacted)?.id);
    expect(news?.narrative).toContain(academy.name + ' 的教练向一队推荐了你');
    expect(news?.narrative).toContain('1.23');
    const pending = endActionPhase(contacted).session;
    expect(pending.currentEvent?.id).toBe('chain-rival-poach');
    const declined = applyChoice(structuredClone(pending), 'reject-poach').session;
    expect(declined.player.pendingOffer).toBeFalsy();
    expect(declined.player.team?.clubId).toBe(academyId);
    expect(rumor(declined)?.resolved).toBe(true);
    const heard = applyChoice(pending, 'hear-offer', 100).session;
    expect(heard.player.pendingOffer?.clubId).toBe(clubId);
    expect(heard.player.team?.clubId).toBe(academyId);
    expect(respondTeamOffer(heard, true).team?.clubId).toBe(clubId);

    stats.estimated = true;
    expect(rumor(approach())?.toClubId).toBe(rival);
    stats.estimated = false;
    stats.clubs = ['另一支青训队'];
    expect(rumor(approach())?.toClubId).toBe(rival);
    stats.clubs = [academy.name];
    stats.ratingSum = 9;
    expect(rumor(approach())?.toClubId).toBe(rival);
    stats.ratingSum = 12.3;
    active.player.tags = [...active.player.tags, 'transfer-ban'];
    expect(rumor(approach())).toBeUndefined();
  });

  it('uses a season of poor form to open the same role to a signed reserve and release the incumbent', () => {
    const { session, target, pool } = fixture();
    const reserve = target.academy![0]!;
    reserve.age = 19;
    reserve.stats = stats(12);
    const out = target.fullRoster.find(p => p.role === reserve.role)!;
    const previous = structuredClone(pool);
    const poor = row(out, 0.85);
    previous.annualRanking = { season: 1, played: [], history: [], records: { [out.id]: poor } };
    expect(academyBid(previous, { ...target, rebuildCorePlayerId: out.id }, undefined)).toBeUndefined();
    poor.matches = 5;
    expect(academyBid(previous, target, undefined)).toBeUndefined();
    poor.matches = 10;
    pool.season = 2;
    const s = settlePlayerMarket(runTransferWindow(yearTwo(session), 2, previous), previous, 2);
    const next = s.worldClubs!.runtimeByClubId[senior]!;
    expect(next.playerIds).toContain(reserve.id);
    expect(next.academy!.map(p => p.id)).not.toContain(reserve.id);
    expect(next.academy).toHaveLength(2);
    expect(s.worldClubs!.market!.freeAgents.some(a => a.player.id === out.id && a.reason === '失去首发')).toBe(true);
    expect(s.weeklyNews!.find(n => n.title === '青训新秀升入一队')?.narrative).toContain('0.85');
    expect(buildWorldTransferNews(s)).toEqual([]);
  });

  it('brings a proven junior from the linked academy to the first team with the existing identity and contract', () => {
    const { clubId, academyId } = childhoodFinals[0]!;
    const { session, source, target, pool } = fixture(academyId, clubId);
    const star = source.fullRoster[0]!;
    star.stats = stats(14);
    const out = target.fullRoster.find(p => p.role === star.role)!;
    const previous = structuredClone(pool);
    previous.annualRanking = {
      season: 1, played: [], history: [], records: { [star.id]: row(star, 1.21), [out.id]: row(out, 0.87) },
    };
    pool.season = 2;
    const s = settlePlayerMarket(runTransferWindow(yearTwo(session), 2, previous), previous, 2);
    const next = s.worldClubs!.runtimeByClubId[clubId]!;
    expect(next.fullRoster.find(p => p.id === star.id)).toMatchObject({
      role: out.role, status: 'starter', market: { priorClubId: academyId, joinedSeason: 2 },
    });
    expect(s.worldClubs!.runtimeByClubId[academyId]!.playerIds).not.toContain(star.id);
    expect(s.worldClubs!.market!.freeAgents.some(a => a.player.id === out.id)).toBe(true);
    expect(s.weeklyNews?.some(n => n.narrative.includes('升入一队') && n.narrative.includes('1.21'))).toBe(true);
  });
});
