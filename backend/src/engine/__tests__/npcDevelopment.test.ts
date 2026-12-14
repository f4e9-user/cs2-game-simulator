import { WEEKS_PER_YEAR } from '../constants.js';
import { describe, expect, it } from 'vitest';
import { createSession, initPlayer, respondTeamOffer } from '../gameEngine.js';
import { SessionRepo } from '../../storage/d1.js';
import { createTournamentInstance } from '../tournamentInstance.js';
import { getTournament } from '../../data/tournaments.js';
import { activateClubRuntime, createClubRuntimeState, tickWorldClubRuntimes } from '../worldClubs.js';
import { processTeammateDeparture } from '../choiceWorld.js';
import { applyTeammateGrowth } from '../team.js';
import { normalizeTransferRoster, runTransferWindow } from '../transferWindow.js';
import {
  developClubRoster, developWorldPlayer, fillAcademy, normalizeWorldPlayer, promoteProspect,
  rosterSkills, scoutScore, syncClubTraining, worldPlayerToTeammate,
} from '../npcDevelopment.js';

const home = 'club-cyber-academy';
const rival = 'club-starforge';

function fixture() {
  const session = createSession(initPlayer({
    name: '青训观察', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
  }), 86);
  session.id = 'academy-observation';
  return activateClubRuntime(activateClubRuntime(session, home, 'fixture'), rival, 'fixture');
}

function signed() {
  const session = fixture();
  session.player.pendingOffer = {
    clubId: home, clubName: '龙腾电竞青训', tag: 'DRGJ', region: '亚太', tier: 'youth', monthlySalary: 10,
  };
  session.player = respondTeamOffer(session, true);
  return session;
}

function academyFor(id: string) {
  return fillAcademy(createClubRuntimeState({ ...fixture(), id }, home), id, 1);
}

describe('world player development', () => {
  it('draws a reproducible two-player academy without publishing potential or exposing trialists', () => {
    const s = fixture();
    const club = s.worldClubs!.runtimeByClubId[home]!;
    const academy = club.academy!;
    expect(academy).toHaveLength(2);
    expect(academy).toEqual(fixture().worldClubs!.runtimeByClubId[home]!.academy);
    expect(academy).not.toEqual(fillAcademy({ ...club, academy: [] }, 'another-world', 1).academy);
    expect(new Set([...club.fullRoster, ...academy].map((p) => p.id)).size).toBe(7);
    for (const prospect of academy) {
      expect(prospect.status).toBe('prospect');
      expect(prospect.age).toBeGreaterThanOrEqual(16);
      expect(prospect.age).toBeLessThanOrEqual(18);
      expect(prospect.scoutingNote).toBeTruthy();
      expect(Object.values(prospect.stats).every((v) => v > 0 && v <= 20)).toBe(true);
    }
    expect(JSON.stringify(s.worldClubs)).not.toMatch(/ceilings|peakAge|learning|timing|breakthrough/);
    expect(JSON.stringify(academy).length).toBeLessThan(1600);
  });

  it('keeps ordinary recruits common and exceptional teenagers rare across fixed cohorts', () => {
    const base = { ...fixture().worldClubs!.runtimeByClubId[home]!, academy: [] };
    const specialty = { IGL: 'intelligence', AWPer: 'agility', Entry: 'agility', Support: 'mentality', Lurker: 'intelligence' } as const;
    let ordinary = 0, exceptional = 0;
    for (let seed = 0; seed < 1000; seed++) {
      const worldId = 'world-' + seed;
      for (let member of fillAcademy(base, worldId, 1).academy!) {
        while (member.age < 18) member = developWorldPlayer(member, worldId, true);
        const skill = member.stats[specialty[member.role]];
        if (skill < 10) ordinary++;
        if (skill >= 13) exceptional++;
      }
    }
    expect(ordinary).toBeGreaterThan(1800);
    expect(exceptional).toBeGreaterThan(0);
    expect(exceptional).toBeLessThan(20);
  });

  it('lets a late bloomer earn a place after an ordinary trial and progress without a guaranteed title', () => {
    const id = 'world-1598';
    let club = academyFor(id);
    const recruit = club.academy!.find(p => p.role === 'Entry')!;
    for (let year = 2; year <= 9; year++) {
      club = developClubRoster(club, id, year);
      const player = [...club.academy!, ...club.fullRoster].find(p => p.id === recruit.id)!;
      if (player.age === 18) {
        expect(player.status).toBe('prospect');
        expect(player.stats.agility).toBeLessThan(11);
      }
      if (player.age === 20) {
        expect(player).toMatchObject({ status: 'starter', scoutedRound: 0, promotedRound: 3 * WEEKS_PER_YEAR, joinedRound: 3 * WEEKS_PER_YEAR });
        expect(player.scoutingNote).toContain('过去一年');
        expect(player.stats.agility).toBeGreaterThan(13);
        expect(club.playerIds).toEqual(club.fullRoster.map(p => p.id));
        expect(club.academy).toHaveLength(2);
      }
      expect(player.reputation).toBe(recruit.reputation);
    }
    const graduate = club.fullRoster.find(p => p.id === recruit.id)!;
    expect(graduate.stats.agility).toBeGreaterThan(18);
    expect(graduate.archetype).toBe('role-player');
    expect(JSON.stringify(graduate)).not.toMatch(/ceilings|peakAge|learning|timing|breakthrough|天才|巨星/);
  });

  it('respects the incumbent, the designated core and the player’s roster during early call-ups', () => {
    const id = 'world-915';
    const club = academyFor(id);
    const scout = club.academy!.find(p => p.role === 'AWPer')!;
    const starter = club.fullRoster.find(p => p.role === scout.role)!;
    const promoted = developClubRoster(club, id, 2);
    expect(promoted.fullRoster.find(p => p.id === scout.id)).toMatchObject({ age: 18, role: scout.role, status: 'starter' });
    expect(promoted.fullRoster).toHaveLength(5);
    expect(promoted.academy!.some(p => p.id === scout.id)).toBe(false);
    expect(developClubRoster({ ...club, rebuildCorePlayerId: starter.id }, id, 2).fullRoster.map(p => p.id)).toContain(starter.id);
    expect(developClubRoster(club, id, 2, true).fullRoster.map(p => p.id)).toContain(starter.id);
    const strong = { ...starter, stats: { ...starter.stats, agility: 17 } };
    const better = { ...club, fullRoster: club.fullRoster.map(p => p === starter ? strong : p) };
    expect(developClubRoster(better, id, 2).fullRoster.map(p => p.id)).toContain(starter.id);
  });

  it('credits senior results only from the player’s actual stint in the completed season', () => {
    const id = 'world-915';
    const club = developClubRoster(academyFor(id), id, 2);
    const prospect = club.fullRoster.find(p => p.scoutedRound === 0)!;
    prospect.joinedRound = 72;
    const result = { tier: 'b' as const, result: 'win' as const, note: '赛果' };
    const previous = { ...club, recentResults: [WEEKS_PER_YEAR, 67, 72, 2 * WEEKS_PER_YEAR + 1].map(round => ({ ...result, round })) };
    const reputation = (next: typeof club) => next.fullRoster.find(p => p.id === prospect.id)!.reputation;
    expect(reputation(developClubRoster(previous, id, 3))).toBe(prospect.reputation);
    const current = { ...previous, recentResults: [...previous.recentResults, { ...result, round: 2 * WEEKS_PER_YEAR }] };
    expect(reputation(developClubRoster(current, id, 3))).toBe(prospect.reputation + 2);
    expect(reputation(developClubRoster(current, id, 3, true))).toBe(prospect.reputation);
  });

  it('preserves the observed player and growth history through an academy promotion and a club transfer', () => {
    const s = fixture();
    const club = developClubRoster(s.worldClubs!.runtimeByClubId[home]!, s.id, 2);
    const prospect = club.academy![0]!;
    expect(prospect.growthSpent).toBeGreaterThan(0);
    const { prospect: promoted, academy } = promoteProspect(club, s.id, 2, prospect.role);
    expect(promoted).toMatchObject({ id: prospect.id, stats: prospect.stats, name: prospect.name, growthSpent: prospect.growthSpent });
    expect(scoutScore(promoted, 2)).toBe(scoutScore(prospect, 2));
    expect(academy.map((member) => member.id)).not.toContain(promoted.id);
    const destination = s.worldClubs!.runtimeByClubId[rival]!;
    const moved = normalizeTransferRoster({ ...destination, fullRoster: [promoted, ...destination.fullRoster] }, 2, s.id).fullRoster[0]!;
    expect(moved.clubId).toBe(rival);
    expect(moved.id).toBe(promoted.id);
    expect(worldPlayerToTeammate(moved, 45).growthSpent).toBe(prospect.growthSpent);
    expect(developWorldPlayer(moved, s.id, false).stats).toEqual(developWorldPlayer(promoted, s.id, false).stats);
  });

  it('announces the real academy graduate instead of inventing a transfer from the same club', () => {
    const s = fixture();
    const club = s.worldClubs!.runtimeByClubId[home]!;
    club.rebuildPressure = 100;
    club.currentForm = -40;
    const after = runTransferWindow(s, 1);
    const record = after.transferHistory!.find((item) => item.type === 'prospect-promotion')!;
    const old = club.academy!.find((prospect) => prospect.id === record.playerId)!;
    expect(after.worldClubs!.runtimeByClubId[home]!.fullRoster.map((p) => p.id)).toContain(old.id);
    const news = after.weeklyNews!.find((item) => item.source?.resultId === record.id)!;
    expect(news.narrative).toContain(old.name);
    expect(news.narrative).toContain(old.scoutingNote);
    expect(news.narrative).not.toContain('签下');
  });

  it('applies yearly training once, preserves the signed roster and publishes an observed report', () => {
    const s = signed();
    const club = s.worldClubs!.runtimeByClubId[home]!;
    const original = s.player.roster![0]!;
    const trained = applyTeammateGrowth(original, 'intelligence', 0.55);
    s.player.roster![0] = trained;
    const synced = syncClubTraining(club, s.player);
    expect(synced.fullRoster[0]!.stats.intelligence).toBeCloseTo(club.fullRoster[0]!.stats.intelligence + 0.55);
    expect(syncClubTraining(synced, s.player)).toBe(synced);
    const next = tickWorldClubRuntimes({ ...s, player: { ...s.player, year: 2, week: 1, round: WEEKS_PER_YEAR } }, WEEKS_PER_YEAR);
    const member = next.worldClubs!.runtimeByClubId[home]!.fullRoster[0]!;
    expect(member.age).toBe(club.fullRoster[0]!.age + 1);
    expect(member.growthSpent).toBeGreaterThan(0.55);
    expect(next.player.roster![0]!.stats).toEqual(rosterSkills(member));
    const repeated = tickWorldClubRuntimes(next, WEEKS_PER_YEAR);
    expect(repeated.worldClubs!.runtimeByClubId[home]!.fullRoster[0]).toEqual(member);
    const reports = repeated.weeklyNews!.filter((item) => item.eventId.startsWith('academy-scout:'));
    expect(reports).toHaveLength(1);
    expect(reports[0]!.title).toContain('龙腾电竞青训');
  });

  it('replaces retiring teammates at the same role, refills the academy and tells the player', () => {
    const s = signed();
    const club = s.worldClubs!.runtimeByClubId[home]!;
    const veteran = club.fullRoster[0]!;
    veteran.age = 38;
    s.player.pendingDeparture = { ...s.player.pendingDeparture!, slotId: veteran.id, revealed: true };
    s.player.forceNextEvent = 'chain-teammate-transfer-reveal';
    const next = tickWorldClubRuntimes({ ...s, player: { ...s.player, year: 2, week: 1, round: WEEKS_PER_YEAR } }, WEEKS_PER_YEAR);
    const team = next.worldClubs!.runtimeByClubId[home]!;
    const replacement = team.fullRoster[0]!;
    expect(replacement.role).toBe(veteran.role);
    expect(replacement.age).toBeLessThanOrEqual(20);
    expect(team.academy).toHaveLength(2);
    expect(team.playerIds).not.toContain(veteran.id);
    expect(next.player.roster![0]!.id).toBe(replacement.id);
    expect(next.player.pendingDeparture?.slotId).not.toBe(veteran.id);
    expect(next.player.pendingDeparture?.revealed).toBe(false);
    expect(next.player.pendingDeparture!.baseWindowStartRound).toBeGreaterThan(WEEKS_PER_YEAR);
    expect(next.player.forceNextEvent).not.toBe('chain-teammate-transfer-reveal');
    expect(next.weeklyNews?.some((n) => n.eventId.startsWith('teammate-retired:') && n.narrative.includes(replacement.name))).toBe(true);
  });

  it('uses individual limits for joint practice even after twenty points of general development', () => {
    const s = signed();
    const member = s.player.roster![0]!;
    const tm = { ...member, stats: { ...member.stats, intelligence: 4 }, growthSpent: 24 };
    expect(applyTeammateGrowth(tm, 'intelligence', 0.5, s).stats.intelligence).toBeGreaterThan(4);
    expect(applyTeammateGrowth(tm, 'intelligence', 0.5)).toBe(tm);
    const capped = { ...tm, stats: { ...tm.stats, intelligence: 20 } };
    expect(applyTeammateGrowth(capped, 'intelligence', 0.5, s)).toBe(capped);
    let practiced = tm;
    for (let i = 0; i < 100; i++) practiced = applyTeammateGrowth(practiced, 'intelligence', 0.5, s);
    expect(practiced.stats.intelligence).toBeLessThan(20);
    expect(applyTeammateGrowth(practiced, 'intelligence', 0.5, s)).toBe(practiced);
  });

  it('reconstructs a legacy transfer recruit whose visible stats had already been clipped to twenty', () => {
    const member = fixture().worldClubs!.runtimeByClubId[rival]!.fullRoster[0]!;
    const fixed = normalizeWorldPlayer({
      ...member, id: 'club-starforge:transfer-prospect-2-awper-5', role: 'AWPer',
      stats: { agility: 20, intelligence: 20, mentality: 20, constitution: 55, experience: 20 },
    });
    expect(fixed.stats.agility).toBeGreaterThan(10);
    expect(fixed.stats.agility).toBeLessThan(14);
    expect(fixed.stats.constitution).toBe(11);
    expect(normalizeWorldPlayer(fixed)).toBe(fixed);
  });

  it('synchronizes a teammate replacement and keeps the departing player’s training at the destination', () => {
    const s = signed();
    s.player.round = 41;
    s.player.teamTrust = 2;
    const member = s.player.roster![0]!;
    s.player.roster![0] = applyTeammateGrowth(member, 'intelligence', 0.45);
    s.player.pendingDeparture = {
      ...s.player.pendingDeparture!, slotId: member.id, baseWindowStartRound: 40, departureRound: 40,
      lastPressureRound: 39, pressure: 100, revealed: true, destClubId: rival, destTeamName: '星锻战队',
    };
    const after = processTeammateDeparture(s, s, s.player, true, [], () => 0.3);
    const replacement = after.player.roster![0]!;
    const teams = after.session.worldClubs!.runtimeByClubId;
    expect(replacement.id).not.toBe(member.id);
    expect(teams[home]!.fullRoster).toContainEqual(expect.objectContaining({ id: replacement.id, name: replacement.name }));
    expect(teams[rival]!.fullRoster.find((person) => person.id === member.id)?.growthSpent).toBeCloseTo(0.45);
    expect(teams[home]!.fullRoster.some((p) => p.id === member.id)).toBe(false);
  });

  it('repairs legacy 100-point starters, teammate views and frozen draws idempotently', async () => {
    const s = signed();
    const roster = s.worldClubs!.runtimeByClubId[home]!.fullRoster;
    roster[0]!.stats = { agility: 63, intelligence: 48, constitution: 55, mentality: 52, experience: 39 };
    s.worldClubs!.runtimeByClubId[home]!.academy![0]!.stats = { ...roster[0]!.stats };
    s.player.roster![0]!.stats = { agility: 20, intelligence: 20, mentality: 20, experience: 20 };
    s.activeTournamentInstance = createTournamentInstance(s, getTournament('y1-b-01')!);
    const load = async (data: string) => new SessionRepo({ prepare: () => ({
      bind: () => ({ first: async () => ({ data }) }),
    }) } as unknown as D1Database).load(s.id);
    const repaired = (await load(JSON.stringify(s)))!;
    const first = repaired.worldClubs!.runtimeByClubId[home]!.fullRoster[0]!;
    expect(first.stats).toEqual({ agility: 12.6, intelligence: 9.6, constitution: 11, mentality: 10.4, experience: 7.8 });
    expect(repaired.worldClubs!.runtimeByClubId[home]!.academy![0]!.stats).toEqual(first.stats);
    expect(repaired.activeTournamentInstance!.teamRosters![home]![0]!.stats).toEqual(first.stats);
    expect(repaired.player.roster![0]!.stats).toEqual(rosterSkills(first));
    const again = (await load(JSON.stringify(repaired)))!;
    expect(again.worldClubs).toEqual(repaired.worldClubs);
    expect(again.player.roster).toEqual(repaired.player.roster);
    expect(again.history).toEqual(repaired.history);
  });

  it('keeps profiles bounded, develops young talent at different rates and ages veterans across twelve seasons', () => {
    let club = fixture().worldClubs!.runtimeByClubId[home]!;
    const sample = { ...club.fullRoster[0]!, age: 17, role: 'Entry' as const, stats: { ...club.fullRoster[0]!.stats, agility: 4 } };
    const rates = Array.from({ length: 30 }, (_, index) => developWorldPlayer({ ...sample, id: 'test-' + index }, 'w', false).stats.agility);
    expect(Math.max(...rates) - Math.min(...rates)).toBeGreaterThan(0.35);
    const veteran = { ...sample, age: 31, stats: { ...sample.stats, agility: 14 } };
    expect(developWorldPlayer(veteran, 'w', false).stats.agility).toBeLessThan(14);
    for (let year = 2; year <= 13; year++) {
      club = developClubRoster(club, 'w', year);
      expect(club.academy).toHaveLength(2);
      expect(club.academy!.every((p) => p.age <= 20)).toBe(true);
      for (const p of [...club.fullRoster, ...club.academy!]) {
        expect(Object.values(p.stats).every((value) => value >= 0 && value <= 20)).toBe(true);
      }
    }
  });
});
