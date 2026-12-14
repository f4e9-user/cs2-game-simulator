import { describe, expect, it } from 'vitest';
import { addPlans, planDays, PLANS_PER_YEAR } from '../../../../shared/calendar.js';
import { CLUBS } from '../../data/clubs.js';
import { getTournament } from '../../data/tournaments.js';
import type { GameSession } from '../../types.js';
import { initPlayer } from '../player.js';
import { createSession } from '../session.js';
import { recordTournamentStanding, tickWorldClubRuntimes } from '../worldClubs.js';
import { directorOptions } from '../worldDirector.js';
import { divisionChanges } from '../worldSeason.js';

function observer() {
  const player = initPlayer({
    name: '观察者',
    traitIds: ['aim-god', 'ice-cold', 'tactical-mind'],
    backgroundId: '',
  });
  return createSession({ ...player, stage: 'rookie' }, 111);
}

function at(session: GameSession, round: number) {
  const { year, week } = addPlans(1, 1, round);
  const player = { ...session.player, round, year, week, day: planDays(year, week) };
  return tickWorldClubRuntimes({ ...session, player }, round);
}

describe('independent league seasons', () => {
  it('gives distant clubs the same calendar, roster development and transfers for rookie and pro observers', () => {
    let rookie = observer();
    let pro = createSession({ ...structuredClone(rookie.player), stage: 'pro' }, 111);
    const distant = rookie.worldClubs!.staticClubIds;
    expect(distant.length).toBeGreaterThan(10);
    for (let round = 1; round <= PLANS_PER_YEAR; round++) {
      rookie = at(rookie, round);
      pro = at(pro, round);
      if (round === 4) {
        for (const id of distant) {
          const club = rookie.worldClubs!.runtimeByClubId[id]!;
          expect(club.updatedRound).toBe(4);
          expect(club.academy).toHaveLength(2);
        }
        expect(directorOptions(rookie).some((option) => distant.includes(option.clubId))).toBe(true);
      }
    }
    const pool = rookie.worldClubs!;
    expect(pool.tournamentSnapshots).toEqual(pro.worldClubs!.tournamentSnapshots);
    expect(rookie.transferHistory).toEqual(pro.transferHistory);
    expect(pool.runtimeByClubId).toEqual(pro.worldClubs!.runtimeByClubId);
    expect(pool.seasonSummaries![0]!.clubTable).toHaveLength(CLUBS.filter((c) => !c.isRival).length);
    expect(directorOptions(rookie, PLANS_PER_YEAR + 1).every((o) => o.description.includes('往季VRS'))).toBe(true);
    expect(at(rookie, PLANS_PER_YEAR).worldClubs).toEqual(pool);
  });

  it('does not award the same cup twice when the player exited before the scheduled final', () => {
    const s = observer();
    expect(at(s, 17).worldClubs!.majorHistory?.[0]?.tournamentId).toBe('y1-major-01');
    s.tournamentHistory = [
      {
        id: 'y1-major-01:1',
        season: 1,
        tournamentId: 'y1-major-01',
        championClubId: 'club-crown-line',
        playerFinalPlacement: 17,
      },
    ];
    const pool = at(s, 17).worldClubs!;
    expect((pool.tournamentSnapshots ?? []).some((e) => e.tournamentId === 'y1-major-01')).toBe(false);
    expect(pool.majorHistory ?? []).toHaveLength(0);
  });

  it('retains a real Major MVP after results leave the feed, with no seed-based rewards', () => {
    let s = observer();
    for (let round = 1; round <= 20; round++) s = at(s, round);
    const pool = s.worldClubs!;
    const first = pool.tournamentSnapshots!.find((e) => e.tier === 'major')!;
    expect(first.participants).toHaveLength(32);
    expect(first.standout?.id).toBe(first.winnerMvp!.playerId);
    const club = pool.runtimeByClubId[first.championClubId]!;
    expect(club.fullRoster.some((p) => p.id === first.standout?.id && p.status === 'starter')).toBe(true);
    expect(club.seasonRecord?.majorTitles).toBe(1);
    const results = first.participants.map(
      (p) =>
        pool.runtimeByClubId[p.clubId]!.recentResults.find((r) => r.tournamentId === first.tournamentId)!.result,
    );
    expect(results.filter((r) => r === 'deep-run')).toHaveLength(3);
    expect(results.slice(0, 4)).toContain('early-exit');
    for (let round = 21; round <= 75; round++) s = at(s, round);
    expect(s.worldClubs!.tournamentSnapshots!.some((e) => e.tournamentId === first.tournamentId)).toBe(false);
    expect(s.worldClubs!.majorHistory!.find((e) => e.tournamentId === first.tournamentId)?.winnerMvp).toEqual(
      first.winnerMvp,
    );
    expect(s.worldClubs!.seasonSummaries![0]!.clubTable!.find((c) => c.clubId === club.clubId)?.majorTitles).toBe(
      1,
    );
  });

  it('counts a qualifier as a win without inventing a trophy or changing the past roster', () => {
    const club = Object.values(at(observer(), 4).worldClubs!.runtimeByClubId)[0]!;
    const before = structuredClone(club);
    const result = recordTournamentStanding(club, getTournament('y1-s-open-01')!, 'win', club.fullRoster[0]!.id);
    expect(result.seasonRecord?.wins).toBe((club.seasonRecord?.wins ?? 0) + 1);
    expect(result.seasonRecord?.titles).toBe(club.seasonRecord?.titles);
    expect(result.fullRoster[0]!.reputation).toBeGreaterThan(club.fullRoster[0]!.reputation);
    expect(club).toEqual(before);
  });

  it('gradually repairs a collapsed division without demoting a Major winner or moving anyone twice', () => {
    const clubs = Object.values(at(observer(), 4).worldClubs!.runtimeByClubId).filter(
      (c) => !c.clubId.startsWith('club-rival-'),
    );
    for (const [i, c] of clubs.entries()) c.tier = i < 9 ? 'youth' : i < 12 ? 'semi-pro' : i < 21 ? 'pro' : 'top';
    const holder = clubs.at(-1)!;
    holder.seasonRecord = { events: 4, wins: 1, titles: 1, majorTitles: 1 };
    holder.currentForm = -90;
    const changes = divisionChanges(clubs)!;
    expect(changes.down.size).toBeGreaterThan(0);
    expect(changes.down.has(holder.clubId)).toBe(false);
    expect([...changes.up].some((id) => changes.down.has(id))).toBe(false);
    expect(clubs.filter((c) => c.tier === 'top' && changes.down.has(c.clubId)).length).toBeLessThanOrEqual(6);
  });
});
