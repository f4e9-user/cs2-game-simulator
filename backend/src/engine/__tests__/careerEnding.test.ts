import { describe, expect, it } from 'vitest';
import { buildCareerReview, careerEndDate, careerHistory } from '../../../../frontend/src/lib/careerReview';
import { formatEnding } from '../../../../shared/endings.js';
import { getEventById } from '../../data/events/index.js';
import { SessionRepo } from '../../storage/d1.js';
import type { Player } from '../../types.js';
import { MAX_ROUNDS } from '../constants.js';
import { checkEnding } from '../ending.js';
import { toPublicEvent } from '../events.js';
import { applyChoice, createSession, endActionPhase, initPlayer } from '../gameEngine.js';

function veteran(overrides: Partial<Player> = {}): Player {
  return {
    ...initPlayer({
      name: '长局测试',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      backgroundId: '',
    }),
    year: 13,
    week: 1,
    stage: 'pro',
    round: MAX_ROUNDS,
    fame: 80,
    everHadTeam: true,
    ...overrides,
  };
}

describe('long career endings', () => {
  it('retains early titles after their temporary event tags expire', () => {
    expect(checkEnding(veteran({ tierChampionships: { major: 1 } }), false)).toBe('champion');
    expect(checkEnding(veteran({ everHadTeam: false, tournamentChampionships: 1 }), false)).toBe('free-agent-legend');
    expect(checkEnding(veteran({ tags: ['major-champion'] }), false)).toBe('champion');
    expect(checkEnding(veteran({ round: MAX_ROUNDS - 1, tierChampionships: { major: 1 } }), false)).toBeUndefined();
    expect(checkEnding(veteran({ tierChampionships: { major: 1 } }), true, 'voluntary_retirement')).toBe('voluntary_retirement');
  });

  it('counts a first Major title earned in the last BO5 before checking for a grand slam', () => {
    const session = createSession(veteran({
      year: 12, week: 48, round: MAX_ROUNDS - 1,
      championshipSeries: { pgl: 1, blast: 1 },
      forceMatchResult: 'win',
      pendingMatch: {
        tournamentId: 'y12-major-02', tier: 'major', name: 'PGL Major', stageIndex: 5,
        resolveYear: 12, resolveWeek: 48,
      },
    }), 17);
    let cursor = endActionPhase(session).session;
    for (const action of ['match-play', 'break-recover', 'match-play', 'break-recover', 'match-play']) {
      cursor = applyChoice(cursor, action).session;
      expect(cursor.status).toBe('active');
    }
    const final = applyChoice(cursor, 'series-confirm').session;
    expect(final.player.championshipSeries?.major).toBe(1);
    expect(final.status).toBe('ended');
    expect(final.ending).toBe('legend');
    expect(final.player.round).toBe(MAX_ROUNDS);
    expect(careerEndDate(final.player, final.ending, final.history.at(-1))).toEqual({ year: 12, week: 48 });
  });

  it('uses neutral retirement text for a player who reached the time limit without a trophy', () => {
    const ending = checkEnding(veteran({ fame: 1, stage: 'rookie' }), false);
    expect(ending).toBe('retired_on_top');
    expect(formatEnding(ending)).not.toMatch(/巅峰|冠军/);
    const review = buildCareerReview(veteran({ fame: 100, stage: 'rookie', everHadTeam: false }), ending);
    expect(review.title).toBe('高人气选手');
    expect(review.summary).toContain('未签约俱乐部，峰值人气 100。尚未参加正式赛事');
    expect(JSON.stringify(review)).not.toContain('效力 0 回合');
  });

  it('keeps immediate retirement in the current week and counts a partial week for an abrupt ending', () => {
    const p = veteran({ round: 48, year: 2, week: 1 });
    expect(careerEndDate(p, 'voluntary_retirement')).toEqual({ year: 2, week: 1 });
    expect(careerEndDate(p, 'stress_breakdown')).toEqual({ year: 1, week: 48 });
  });

  it('reads a twelve-season legacy save and preserves every decision in multi-event weeks', async () => {
    const start = createSession(veteran({ round: 0, year: 1, week: 1 }), 77);
    start.currentEvent = toPublicEvent(getEventById('routine-standard')!);
    const { result } = applyChoice(start, 'structured-training', 20);
    const session = createSession(veteran({ stage: 'retired', careerPeaks: undefined }), 77);
    session.status = 'ended';
    session.ending = 'voluntary_retirement';
    session.history = Array.from({ length: MAX_ROUNDS * 2 }, (_, i) => ({
      ...result,
      playedRound: undefined,
      playedDate: undefined,
      round: Math.floor((i + 1) / 2),
    }));
    const data = JSON.stringify(session);
    const db = {
      prepare: () => ({ bind: () => ({ first: async () => ({ data }) }) }),
    } as unknown as D1Database;
    const restored = await new SessionRepo(db).load(session.id);
    expect(restored?.history).toHaveLength(1152);
    const timeline = careerHistory(restored!.history);
    expect(timeline[0]).toMatchObject({ number: 1152, year: 12, week: 48 });
    expect(timeline.at(-1)).toMatchObject({ number: 1, year: 1, week: 1 });
    for (let season = 1; season <= 12; season++) {
      const items = timeline.filter((entry) => entry.year === season);
      expect(items).toHaveLength(96);
      expect(items.map(({ week }) => week)).toEqual(Array.from({ length: 96 }, (_, i) => 48 - Math.floor(i / 2)));
    }
    expect(buildCareerReview(restored!.player, restored?.ending, restored!.history).highestStage).toBe('pro');
  });

  it('avoids inventing a trophy tier or reporting an outstanding loan as a default', () => {
    const p = veteran({
      tournamentParticipations: 9, tournamentChampionships: 1, fame: 30,
      loans: [{ id: 'bank', principal: 20, remainingPrincipal: 20, interestRate: 0.1,
        issuedRound: MAX_ROUNDS - 2, dueRound: MAX_ROUNDS + 2, paid: false, defaulted: false }],
    });
    const review = buildCareerReview(p, 'voluntary_retirement');
    expect(review.summary).toContain('共夺冠 1 次');
    expect(review.chips.some(({ label }) => label.includes('贷款状态异常'))).toBe(false);
  });
});
