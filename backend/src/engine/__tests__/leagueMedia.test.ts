import { PLANS_PER_YEAR } from '../../../../shared/calendar.js';
import { describe, expect, it } from 'vitest';
import { getClub } from '../../data/clubs.js';
import { getTournament } from '../../data/tournaments.js';
import { type GameSession } from '../../types.js';
import { recordCompetition, recordRankingDuel } from '../chronicle.js';
import { appendMedia, recordMatchMedia, tickLeagueMedia } from '../leagueMedia.js';
import { initPlayer } from '../player.js';
import { createSession } from '../session.js';
import { activateClubRuntime } from '../worldClubs.js';
import { createTournamentInstance, completeTournamentInstance } from '../tournamentInstance.js';
import { hashString } from '../utils.js';

const major = getTournament('y1-major-02')!;
function observer() {
  return createSession(
    initPlayer({ name: '小秋', traitIds: ['tactical-mind', 'aim-god', 'ice-cold'], backgroundId: '' }),
    104,
  );
}

function finals(event = major) {
  const session = observer();
  const draw = completeTournamentInstance(createTournamentInstance(session, event), false);
  const awards = draw.awards!;
  const win = awards.championClubId,
    loss = awards.runnerUpClubId;
  const pool = activateClubRuntime(activateClubRuntime(session, win, 'test'), loss, 'test').worldClubs!;
  const final = draw.stages.at(-1)!.matches[0]!;
  return { session, pool, player: session.player, draw, win, loss, final };
}

function week(session: GameSession, year: number, week: number) {
  return tickLeagueMedia({
    ...session,
    player: { ...session.player, year, week, day: 7, round: (year - 1) * PLANS_PER_YEAR + week - 1 },
  });
}

describe('world press and social accounts', () => {
  it('publishes a result, post-match interview and banter from an NPC draw in the week it actually ends', () => {
    const { pool, draw, win, loss, player, final } = finals();
    Object.assign(player, { year: 2, week: 6 });
    final.score = final.teamAClubId === win ? '3-2' : '2-3';
    const media = recordMatchMedia(pool, draw, major, player);
    expect(media.posts.map((p) => p.kind)).toEqual(['official', 'official', 'interview', 'result']);
    const [reply, taunt, interview, news] = media.posts;
    expect(news!.text).toContain(getClub(win)!.name + ' 以 3-2 战胜 ' + getClub(loss)!.name);
    expect(news!.text).toContain(draw.awards!.winnerMvp.playerName);
    expect(interview!.playerId).toBeTruthy();
    expect([draw.awards!.winnerMvp.playerId, draw.awards!.loserMvp.playerId]).toContain(interview!.playerId);
    expect(taunt).toMatchObject({ clubId: win, author: getClub(win)!.name, replyTo: news!.id });
    expect(reply).toMatchObject({ clubId: loss, author: getClub(loss)!.name, replyTo: taunt!.id });
    expect(media.posts.every((p) => p.season === 2 && p.week === 6 && p.tournamentId === major.id)).toBe(true);
    expect(pool.media).toBeUndefined();
    expect(recordMatchMedia({ ...pool, media }, draw, major, player)).toBe(media);
    expect(JSON.stringify(media)).not.toMatch(/账面余额|财报|预算|ownerCapital|clubTrust|salary/);
  });

  it('does not impersonate the human player or treat a qualifier as a championship', () => {
    const qualifier = getTournament('y1-a-open-02')!;
    const { pool, draw, player, win, final } = finals(qualifier);
    draw.playerTeamClubId = win;
    Object.assign(draw.awards!.winnerMvp, { playerId: 'player', playerName: player.name });
    const news = recordMatchMedia(pool, draw, qualifier, player).posts;
    expect(news.find((p) => p.kind === 'result')!.text).toContain('预选赛');
    expect(news.find((p) => p.kind === 'result')!.text).toContain(player.name);
    expect(news.find((p) => p.kind === 'result')!.text).not.toContain('冠军');
    expect(news.some((p) => p.kind === 'interview' && p.playerId === 'player')).toBe(false);
    final.score = '退赛';
    expect(recordMatchMedia(pool, draw, qualifier, player).posts).toEqual([]);
    final.score = '2-1';
    final.completed = false;
    expect(recordMatchMedia(pool, draw, qualifier, player).posts).toEqual([]);
  });

  it('opens a Top 20 debate again only after the two players actually face each other', () => {
    const { draw, pool, player } = finals();
    player.year = 2;
    player.week = 6;
    const { winnerMvp: a, loserMvp: b } = draw.awards!;
    const ranked = recordRankingDuel(
      pool,
      1,
      { id: a.playerId, name: a.playerName },
      { id: b.playerId, name: b.playerName },
      '评委偏好引发争论',
    );
    expect(recordMatchMedia(ranked, draw, major, player).posts.some((p) => p.kind === 'ranking')).toBe(false);
    const chronicle = recordCompetition(ranked, draw, major, player);
    const post = recordMatchMedia({ ...ranked, chronicle }, draw, major, player).posts.find(
      (p) => p.kind === 'ranking',
    );
    expect(post?.text).toContain(a.playerName);
    expect(post?.text).toContain(b.playerName);
    expect(post?.text).toContain('2026 年 Top 20');
  });

  it('lets clubs issue a challenge before a Major without leaking fixtures or inheriting an old owner’s rivalry', () => {
    const { session, draw, pool, player, win } = finals();
    pool.chronicle = recordCompetition(pool, draw, major, player);
    const signupDay = getTournament('y2-major-02')!.signupDay!;
    const eve = tickLeagueMedia({ ...session, worldClubs: pool, player: {
      ...player, year: 2, week: 48, day: signupDay - 1,
    } });
    expect(eve.worldClubs?.media?.posts.some(p => p.kind === 'official')).toBeFalsy();
    const start = tickLeagueMedia({ ...eve, player: { ...eve.player, day: signupDay } });
    const official = start.worldClubs!.media!.posts.filter((p) => p.kind === 'official');
    expect(official).toHaveLength(2);
    expect(official[0]!.replyTo).toBe(official[1]!.id);
    expect(official[1]!.text).toContain('报名');
    expect(official.every(p => p.day === signupDay)).toBe(true);
    expect(tickLeagueMedia(start)).toEqual(start);
    pool.runtimeByClubId[win]!.business!.orgId = 'successor';
    expect(
      week({ ...session, worldClubs: pool }, 2, 48).worldClubs!.media?.posts.some((p) => p.kind === 'official'),
    ).toBeFalsy();
  });

  it('follows up unverified reports about adult NPCs after two weeks, even after a transfer or reload', () => {
    const { session, pool, win, loss } = finals();
    const people = Object.values(pool.runtimeByClubId).flatMap((c) => c.fullRoster);
    for (const npc of people) npc.age = 17;
    const slot = hashString(session.id + ':gossip:2') % 64;
    expect(slot).toBeLessThan(30);
    const firstWeek = slot + 9;
    const first = { ...session, worldClubs: pool };
    expect(week(first, 2, firstWeek).worldClubs!.media?.posts.some((p) => p.kind === 'rumour')).toBeFalsy();
    const adult = pool.runtimeByClubId[win]!.fullRoster.find((p) => p.status === 'starter')!;
    adult.age = 18;
    const reported = week(first, 2, firstWeek);
    const rumour = reported.worldClubs!.media!.posts.find((p) => p.kind === 'rumour')!;
    expect(rumour).toMatchObject({ clubId: win, playerId: adult.id, role: '媒体' });
    expect(rumour.text).toContain('未');
    const next = week(structuredClone(reported), 2, firstWeek + 1);
    expect(next.worldClubs!.media!.posts.some((p) => p.replyTo === rumour.id)).toBe(false);
    const active = next.worldClubs!.runtimeByClubId;
    active[win]!.fullRoster = active[win]!.fullRoster.filter((p) => p.id !== adult.id);
    active[loss]!.fullRoster.push({ ...adult, clubId: loss });
    const updated = week(next, 2, firstWeek + 2);
    expect(updated.worldClubs!.media!.posts.filter((p) => p.replyTo === rumour.id)).toMatchObject([
      { kind: 'player', role: '职业选手', playerId: adult.id, clubId: loss },
    ]);
    expect(tickLeagueMedia(updated)).toBe(updated);
  });

  it('lets the losing side’s pregame taunt come back to haunt it only when the fixture was played', () => {
    const { draw, pool, player, win, loss, final } = finals();
    const preview = week(
      { ...observer(), worldClubs: { ...pool, chronicle: recordCompetition(pool, draw, major, player) } },
      1,
      48,
    );
    const call = preview.worldClubs!.media!.posts.find((p) => p.kind === 'official' && !p.replyTo)!;
    expect([win, loss]).toContain(call.clubId);
    const media = preview.worldClubs!.media!;
    const repost = recordMatchMedia({ ...pool, media }, draw, major, player).posts.find(
      (p) => p.id === call.id + ':after',
    );
    expect(repost).toMatchObject({ clubId: win, replyTo: call.id + ':reply', author: getClub(win)!.name });
    expect(repost!.text).toContain(getClub(loss)!.name);
    final.score = '退赛';
    expect(recordMatchMedia({ ...pool, media }, draw, major, player)).toBe(media);
  });

  it('uses the actual market signing as the first-person source, and skips an old story in the next year', () => {
    const { session, pool, win } = finals();
    const person = pool.runtimeByClubId[win]!.fullRoster[0]!;
    const clubName = getClub(win)!.name;
    pool.market = {
      season: 2,
      freeAgents: [],
      stories: [
        {
          id: 'example',
          season: 2,
          kind: 'signing',
          playerId: person.id,
          playerName: person.name,
          clubId: win,
          orgId: win,
          clubName,
          text: person.name + ' 签约 ' + clubName,
        },
      ],
    };
    const now = week({ ...session, worldClubs: pool }, 2, 2);
    const post = now.worldClubs!.media!.posts.find((p) => p.id === 'post:example');
    expect(post).toMatchObject({ kind: 'player', author: person.name, clubId: win, playerId: person.id });
    expect(post?.text).toContain(clubName);
    expect(
      week({ ...session, worldClubs: pool }, 3, 2).worldClubs!.media?.posts.some((p) => p.id === 'post:example'),
    ).toBeFalsy();
  });

  it('caps the rolling feed and refuses duplicate replies within and across batches', () => {
    const { pool, draw, player } = finals();
    const post = recordMatchMedia(pool, draw, major, player).posts[0]!;
    const many = Array.from({ length: 100 }, (_, i) => ({ ...post, id: String(i) }));
    const history = appendMedia(undefined, [...many, many[98]!]);
    expect(history.posts).toHaveLength(96);
    expect(history.posts[0]!.id).toEqual('99');
    expect(appendMedia(history, many.slice(-3))).toBe(history);
  });
});
