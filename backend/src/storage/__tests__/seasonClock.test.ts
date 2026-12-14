import { describe, expect, it } from 'vitest';
import { roundDate, roundPoint, seasonStart } from '../../../../shared/calendar.js';
import { businessOptions, economyOf } from '../../../../shared/economy.js';
import { resolveLifeStory } from '../../../../shared/lifeStory.js';
import { getEventById } from '../../data/events/index.js';
import { startDevelopment } from '../../engine/development.js';
import { toPublicEvent } from '../../engine/events.js';
import { applyChoice, createSession, initPlayer } from '../../engine/gameEngine.js';
import { promoteProspect } from '../../engine/npcDevelopment.js';
import { makeRng } from '../../engine/resolver.js';
import { evaluateGoalProgress, generateSeasonGoal } from '../../engine/seasonGoal.js';
import { evaluateStagePressure } from '../../engine/stageProgression.js';
import { rollTalent } from '../../engine/talent.js';
import { firstMatchFitsCareer, isCareerWeek } from '../../engine/tournamentEligibility.js';
import { applyWorldTournamentTick, tickWorldClubRuntimes } from '../../engine/worldClubs.js';
import type { GameSession } from '../../types.js';
import { SessionRepo } from '../d1.js';
import { encodeSession, FRAME_PREFIX } from '../sessionCodec.js';

function repo(data: string) {
  return new SessionRepo({
    prepare: () => ({ bind: () => ({ first: async () => ({ data }) }) }),
  } as unknown as D1Database);
}

function legacyCareer() {
  const player = initPlayer({ name: '归来', traitIds: ['aim-god', 'ice-cold', 'tactical-mind'], backgroundId: '' });
  const talent = rollTalent('realistic', makeRng(147));
  const p = startDevelopment(player, resolveLifeStory({ mode: 'realistic' }, 12), talent);
  Object.assign(p, { year: 14, week: 48, age: 29, stage: 'pro', fame: 40, round: 671 });
  delete p.day;
  p.development!.lastSeason = 14;
  p.stats.money = 100;
  p.team = { clubId: 'club-zenith-legacy', name: '天生赢家', tag: 'B2W', region: 'CIS / 东欧', tier: 'top',
    monthlySalary: 100, joinedRound: 555 };
  const s = createSession(p, 1395);
  s.talent = talent;
  return s;
}

function playPlan(s: GameSession) {
  return applyChoice({ ...s, phase: 'event', currentEvent: toPublicEvent(getEventById('routine-standard')!) },
    'structured-training', 20).session;
}

describe('careers saved before the calendar change', () => {
  it('keeps the recorded Major semifinal and ends after one December rollover at the correct age', async () => {
    const saved = legacyCareer();
    const clubId = saved.player.team!.clubId;
    const runtime = saved.worldClubs!.runtimeByClubId[clubId]!;
    runtime.seasonGoal = { ...generateSeasonGoal(saved, clubId, 14), type: 'major-playoffs' };
    const result = playPlan(structuredClone(saved)).history[0]!;
    saved.history = [13, 14].map(year => ({
      ...result, eventId: 'tournament-y' + year + '-major-01--3', success: true, choiceId: 'series-confirm',
      playedRound: (year - 1) * 48 + 18, round: (year - 1) * 48 + 18, playedDate: undefined,
    }));
    let s = (await repo(await encodeSession(saved)).load(saved.id))!;
    expect(s.player).toMatchObject({ year: 14, week: 48, age: 29, legacySeasons: 13, round: 671 });
    expect(roundPoint(624, s.player)).toEqual({ year: 13, week: 48 });
    expect(roundPoint(625, s.player)).toEqual({ year: 14, week: 1 });
    expect(roundDate(676, true, s.player)).toBe('2039年12月31日');
    expect(firstMatchFitsCareer(14, 50, s.player)).toBe(true);
    expect(firstMatchFitsCareer(14, 51, s.player)).toBe(false);
    expect(evaluateGoalProgress(s, runtime, runtime.seasonGoal).progress).toBe(1);
    expect(evaluateStagePressure(s, s.player).pressure.reasons).not.toContain('本赛季没有 S 级或 Major 深度成绩');
    for (let i = 0; i < 4; i++) s = playPlan(s);
    s = (await repo(await encodeSession(s)).load(s.id))!;
    expect(s.status).toBe('active');
    expect(s.player).toMatchObject({ year: 14, week: 52, age: 29, legacySeasons: 13, round: 675 });
    const ended = playPlan(s);
    expect(ended.status).toBe('ended');
    expect(ended.player).toMatchObject({ year: 15, week: 1, age: 30, round: 676 });
    expect(ended.player.development!.reviews.at(-1)).toMatchObject({ season: 14, kind: 'annual' });
    expect(ended.worldClubs!.seasonSummaries?.[0]?.playerGoal?.status).toBe('completed');
    expect(ended.player.stagePressure?.reasons).not.toContain('本赛季没有 S 级或 Major 深度成绩');
    const reloaded = (await repo(await encodeSession(ended)).load(ended.id))!;
    const repeat = tickWorldClubRuntimes(reloaded, 676);
    expect(repeat.worldClubs!.seasonSummaries).toHaveLength(1);
    expect(repeat.transferHistory).toEqual(ended.transferHistory);
    const club = repeat.worldClubs!.runtimeByClubId[clubId]!;
    expect(promoteProspect(club, repeat.id, 15, 'Entry').prospect.joinedRound).toBe(676);
  });

  it('restores the same clock from the fast action header, keeping the old fixed budget without development', async () => {
    const s = legacyCareer();
    Object.assign(s.player, { development: undefined, year: 12, week: 48, round: 575 });
    const frame = await repo(FRAME_PREFIX + JSON.stringify({ id: s.id, player: s.player })).loadForAction(s.id);
    if (!frame || !('head' in frame)) throw new Error('Missing action frame');
    const { player } = frame.head;
    expect(player.legacySeasons).toBe(11);
    player.economy = { ...economyOf(player), lastProject: 530 };
    expect(businessOptions(player).study.reason).toBe('本季已有安排');
    expect(businessOptions({ ...player, round: 580 }).study.reason).toBe('');
    expect(isCareerWeek(12, 48, player)).toBe(true);
    expect(isCareerWeek(12, 49, player)).toBe(false);
    expect(playPlan({ ...s, player }).status).toBe('ended');
  });

  it('never classifies a daily save or a 52-plan cursor as a pre-calendar season', async () => {
    const s = legacyCareer();
    s.player.day = 1;
    expect((await repo(JSON.stringify(s)).load(s.id))!.player.legacySeasons).toBeUndefined();
    delete s.player.day;
    s.player.round = 13 * 52 + 47;
    const current = (await repo(JSON.stringify(s)).load(s.id))!;
    expect(current.player.legacySeasons).toBeUndefined();
    expect(seasonStart(15, current.player)).toBe(14 * 52);
  });

  it('never crowns a second winner when the same edition previously ended on another date', async () => {
    const old = legacyCareer();
    Object.assign(old.player, { week: 18, round: 641 });
    const saved = (await repo(JSON.stringify(old)).load(old.id))!;
    saved.player.day = 7;
    const first = applyWorldTournamentTick(saved, 641, 'round');
    const pool = first.worldClubs!;
    const edition = pool.tournamentSnapshots!.find(t => t.tournamentId === 'y14-major-01')!;
    edition.resultWeek = 17;
    edition.id = edition.tournamentId + ':14:17';
    pool.processedTickKeysByClubId.__global = [];
    const next = applyWorldTournamentTick(first, 641, 'round');
    expect(next.worldClubs!.tournamentSnapshots!.filter(t => t.tournamentId === edition.tournamentId)).toEqual([edition]);
    expect(next.worldClubs!.runtimeByClubId[edition.championClubId]!.seasonRecord)
      .toEqual(pool.runtimeByClubId[edition.championClubId]!.seasonRecord);
  });
});
