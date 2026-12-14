import { describe, expect, it } from 'vitest';
import { generateTeamOffer, joinTeamFromOffer } from '../club.js';
import { createSession, initPlayer } from '../gameEngine.js';
import { buildSessionPayload } from '../insights/index.js';
import { teammateHistory } from '../leagueHistory.js';
import { buildWorldOverview } from '../worldNews.js';
import { worldPlayerToTeammate } from '../npcDevelopment.js';

const clubId = 'club-titan-corp';

function join() {
  const player = initPlayer({
    name: '学徒', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
  });
  const session = createSession(player, 363);
  session.player = joinTeamFromOffer(session, player, generateTeamOffer(clubId, session), { contractDispute: false });
  return session;
}

describe('public teammate records', () => {
  it('matches the world profile on a weekly response with no world or private roster attached', () => {
    const session = join();
    const before = JSON.stringify(session.player.roster);
    const view = buildSessionPayload(session, { worldClubs: undefined });
    const rows = view.careerInsight.teammateHistory!;
    expect(view.worldClubs).toBeUndefined();
    expect(Object.keys(rows)).toEqual(session.player.roster!.map(p => p.id));
    expect(rows[clubId + ':starter-1']).toMatchObject({ age: 27, majorTitles: 4 });
    const team = buildWorldOverview(session).clubs[clubId]!;
    for (const p of session.player.roster!) {
      const member = team.roster.find(m => m.id === p.id)!;
      expect(rows[p.id]).toEqual({ age: member.age, ...member.honours });
    }
    expect(JSON.stringify(session.player.roster)).toBe(before);
  });

  it('combines current and archived titles once, follows age and never credits the replacement', () => {
    const session = join();
    const pool = session.worldClubs!;
    const club = pool.runtimeByClubId[clubId]!;
    const star = club.fullRoster[0]!;
    const initial = teammateHistory(session)![star.id]!;
    pool.chronicle = {
      otherWins: { [star.id]: 2 }, rivalries: [], recentIds: [],
      titles: [{
        id: 'major-1', major: true, season: 1, orgId: clubId, name: 'Red Orbit',
        starters: [{ id: star.id, name: star.name }],
      }],
    };
    star.age++;
    const updated = { age: initial.age + 1, titles: initial.titles + 3, majorTitles: initial.majorTitles + 1 };
    expect(teammateHistory(session)![star.id]).toEqual(updated);
    expect(teammateHistory(session)![star.id]).toEqual(updated);
    const rookie = { ...star, id: 'graduate', age: 17 };
    club.fullRoster[0] = rookie;
    expect(teammateHistory(session)![star.id]).toBeUndefined();
    session.player.roster![0] = worldPlayerToTeammate(rookie, 40);
    expect(teammateHistory(session)![rookie.id]).toEqual({ age: 17, titles: 0, majorTitles: 0 });
  });

  it('does not award opening titles to legacy players or attach records from a successor organisation', () => {
    const session = join();
    delete session.worldClubs!.historyEdition;
    expect(teammateHistory(session)![clubId + ':starter-1']).toMatchObject({ titles: 0, majorTitles: 0 });
    session.player.team!.orgId = 'different';
    expect(teammateHistory(session)).toBeUndefined();
  });
});
