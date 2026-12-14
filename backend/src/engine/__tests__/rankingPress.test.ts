import { PLANS_PER_YEAR } from '../../../../shared/calendar.js';
import { describe, expect, it } from 'vitest';
import type { AnnualEntry, AnnualRanking } from '../../../../shared/annualRanking.js';
import { getTournament } from '../../data/tournaments.js';
import { applyLife } from '../careerLife.js';
import { weeklyHeadlines } from '../clubPublic.js';
import { buildSessionPayload } from '../insights/index.js';
import { initPlayer } from '../player.js';
import { createSession } from '../session.js';
import { coverTournament, publishAnnualRanking, tickRankingDiscussion } from '../rankingPress.js';
import { createTournamentInstance, completeTournamentInstance } from '../tournamentInstance.js';
import { tickWorldClubRuntimes } from '../worldClubs.js';
import { buildWorldOverview } from '../worldNews.js';

function game() {
  return createSession(
    initPlayer({ name: '秋野', traitIds: ['tactical-mind', 'aim-god', 'ice-cold'], backgroundId: '' }),
    104,
  );
}

function contested(cutoff = false) {
  const s = game();
  const player = s.player;
  Object.assign(player, { year: 2, week: 1, round: PLANS_PER_YEAR, fame: 24, stress: 3 });
  const winner: AnnualEntry = {
    id: 'player',
    name: player.name,
    rank: 1,
    clubs: ['甲'],
    matches: 24,
    events: 5,
    titles: 0,
    majorTitles: 0,
    eliteTitles: 0,
    highlights: 9,
    strongMatches: 13,
    eliteMatches: 12,
    mvps: 0,
    rating: 1.24,
    score: 80,
    estimated: false,
  };
  const other = {
    ...winner,
    id: 'second',
    name: '阿君',
    clubs: ['乙'],
    rank: 2,
    rating: 1.18,
    score: 79,
    titles: 1,
    majorTitles: 1,
    eliteTitles: 1,
  };
  const higher = cutoff ? { ...other, rank: 20 } : winner;
  const lower = cutoff ? { ...winner, rank: 21 } : other;
  const list: AnnualRanking = {
    season: 1,
    eligible: 30,
    entries: cutoff ? [{ ...winner, id: 'first', name: '栾云' }, higher] : [higher, lower],
    debate: { higher, lower, judge: '评委甲', reason: '将在第二周公开的意见', rebuttal: '两位都值得一票。' },
  };
  s.worldClubs = {
    ...s.worldClubs!,
    season: 2,
    annualRanking: { season: 2, records: {}, played: [], history: [list] },
  };
  return { s, list };
}

describe('annual awards and their public consequences', () => {
  it('waits for a real decision before publishing the human response, even on a repeated week', () => {
    const { s, list } = contested();
    const out = tickRankingDiscussion(publishAnnualRanking(s, list));
    expect(out.player.fame).toBe(32);
    expect(out.player.stress).toBe(6);
    expect(out.player.life?.spotlight?.kind).toBe('ranking');
    expect(out.player.life?.legacy).toContain('年度第一选手');
    expect(out.worldClubs!.media?.posts.some((p) => p.playerId === 'player')).toBe(false);
    expect(tickRankingDiscussion(publishAnnualRanking(out, list))).toBe(out);
    expect(JSON.stringify(buildWorldOverview(out))).not.toContain('将在第二周公开的意见');
    const raw = buildSessionPayload(out);
    expect(raw.worldClubs).not.toHaveProperty('annualRanking');
    expect(raw.worldClubs).not.toHaveProperty('media');
    const quiet = structuredClone(out);
    quiet.player = applyLife(quiet, { round: PLANS_PER_YEAR, type: 'press', id: 'pass' });
    expect(quiet.worldClubs!.media?.posts.some((p) => p.playerId === 'player')).toBe(false);
    out.player = applyLife(out, { round: PLANS_PER_YEAR, type: 'press', id: 'prove' });
    expect(out.player.life?.responseUntil).toBe(PLANS_PER_YEAR + 8);
    expect(out.worldClubs!.media?.posts[0]).toMatchObject({ playerId: 'player', role: '媒体' });
    expect(out.worldClubs!.annualRanking!.history[0]!.discussion?.at(-1)?.text).toContain('秋野');
    const follow = tickRankingDiscussion({ ...out, player: { ...out.player, week: 2, round: PLANS_PER_YEAR + 1 } });
    expect(buildWorldOverview(follow).annualRankings![0]?.discussion?.at(-1)?.text).toBe('将在第二周公开的意见');
    expect(s.player.fame).toBe(24);
  });

  it('lets a disputed number 21 answer but never awards them an entry bonus', () => {
    const { s, list } = contested(true);
    const out = publishAnnualRanking(s, list);
    expect(out.player.life?.spotlight?.kind).toBe('ranking');
    expect(out.player.fame).toBe(s.player.fame);
    expect(out.player.life?.memories[0]).toContain('擦肩而过');
  });

  it('keeps a real three-week dispute and its later rematch in the original ballot across seasons', () => {
    let s = game();
    const event = getTournament('y3-major-01')!;
    let rematch: ReturnType<typeof completeTournamentInstance> | undefined;
    for (let round = 1; round <= PLANS_PER_YEAR * 3 + 1; round++) {
      const year = 1 + Math.floor(round / PLANS_PER_YEAR);
      s = tickWorldClubRuntimes({ ...s, player: { ...s.player, round, year, day: 7, week: 1 + (round % PLANS_PER_YEAR) } }, round);
      if (round === 2 * PLANS_PER_YEAR) expect(weeklyHeadlines(s).some((n) => n.eventId === 'annual-top:2')).toBe(true);
      if (round === 2 * PLANS_PER_YEAR) {
        // A good ballot can be unanimous. Inject only the controversy, between
        // two real starters who will face each other in a simulated fixture.
        const pool = s.worldClubs!;
        const list = pool.annualRanking!.history[0]!;
        rematch = completeTournamentInstance(createTournamentInstance(s, event), false);
        const clubOf = (entry: AnnualEntry) => rematch!.teams.find(t =>
          rematch!.teamRosters![t.clubId]?.some(p => p.status === 'starter' && p.id === entry.id))?.clubId;
        const met = (a:AnnualEntry,b:AnnualEntry) => rematch!.stages.some(stage=>stage.matches.some(m=>
          [m.teamAClubId,m.teamBClubId].includes(clubOf(a)!) && [m.teamAClubId,m.teamBClubId].includes(clubOf(b)!)));
        const pair = list.entries.slice(0,5).flatMap(higher=>list.entries
          .filter(lower=>lower.rank>higher.rank && clubOf(higher)!==clubOf(lower) && met(higher,lower))
          .map(lower=>({higher,lower})))[0]!;
        expect(pair).toBeDefined();
        list.discussion = [];
        list.debate = {...pair,judge:'主评',reason:'强强对话中的表现更稳定。',rebuttal:'团队冠军也该算。'};
        s = tickRankingDiscussion(s);
      }
      if (round === 2 * PLANS_PER_YEAR + 2) {
        const pool=s.worldClubs!;
        s = structuredClone({...s, worldClubs:{...pool, ...coverTournament(pool,rematch!,event,s.player)}});
      }
    }
    const ballot = buildWorldOverview(s).annualRankings!.find((x) => x.season === 2)!;
    expect(ballot.entries).toHaveLength(20);
    expect(ballot.discussion?.map((p) => p.role)).toEqual(
      expect.arrayContaining(['普通玩家', '观众', '评委', '职业选手']),
    );
    const pair = ballot.debate!;
    expect(
      ballot.discussion?.some(
        (p) =>
          p.rankingSeason === 2 &&
          p.tournamentId &&
          p.text.includes(pair.higher.name) &&
          p.text.includes(pair.lower.name),
      ),
    ).toBe(true);
    expect(s.weeklyNews?.filter((n) => n.eventId === 'annual-top:2')).toHaveLength(1);
  }, 15000);

  it('has repeatable map margins without changing score orientation or playing a map after victory', () => {
    const s = game(),
      event = getTournament('y1-major-01')!;
    const base = createTournamentInstance(s, event);
    const scores = new Set<string>();
    for (let seed = 1; seed <= 24; seed++) {
      const tournament = { ...base, drawSeed: seed };
      const a = completeTournamentInstance(tournament, false);
      const matches = a.stages.flatMap((x) => x.matches);
      if (seed === 1) expect(completeTournamentInstance(tournament, false).stages).toEqual(a.stages);
      for (const m of matches) {
        if (!m.completed || !m.score) continue;
        const [left, right] = m.score.split('-').map(Number) as [number, number];
        expect(left > right ? m.teamAClubId : m.teamBClubId).toBe(m.winnerClubId);
        expect(Math.max(left, right)).toBe(m.seriesType === 'bo5' ? 3 : m.seriesType === 'bo3' ? 2 : 1);
        scores.add(Math.max(left, right) + '-' + Math.min(left, right));
      }
    }
    expect([...scores]).toEqual(expect.arrayContaining(['2-0', '2-1']));
  });
});
