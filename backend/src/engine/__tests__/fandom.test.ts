import { WEEKS_PER_YEAR } from '../constants.js';
import { describe, expect, it } from 'vitest';
import { childhoodFinals, FIRST_SEASON_YEAR, historicalFinals } from '../../../../shared/leagueHistory.js';
import {
  backgroundOptions, previewLifeStory, randomChildhood, replayScene, resolveLifeStory, wishStatus,
  type ChildhoodFavorite, type LifeStoryInput,
} from '../../../../shared/lifeStory.js';
import { careerContext } from '../../ai/memory.js';
import { getClub } from '../../data/clubs.js';
import { getTournament } from '../../data/tournaments.js';
import type { GameSession, RoundResult } from '../../types.js';
import { applyChoice, applyClubRequest, createSession, endActionPhase, generateTeamOffer, initPlayer, respondTeamOffer } from '../gameEngine.js';
import { activateClubRuntime, assignPendingMatchOpponent, tickWorldClubRuntimes } from '../worldClubs.js';
import { createTournamentContext } from '../tournamentContext.js';
import { createTournamentInstance, drawTournamentInstance } from '../tournamentInstance.js';
import { settleFandom } from '../fandom.js';

const final = childhoodFinals[0]!;

function fixture(kind: ChildhoodFavorite['kind'], replay = final) {
  const story = resolveLifeStory({ mode: 'career', roll: 541, fandom: { finalId: replay.id, kind } }, 0);
  const player = initPlayer({ name: '少年', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '' });
  const start = createSession({ ...player, lifeStory: story }, 81);
  return activateClubRuntime(start, replay.clubId, 'fixture');
}

function sign(s: GameSession, clubId: string) {
  s.player.pendingOffer = generateTeamOffer(clubId, s);
  s.player = respondTeamOffer(s, true);
}

function register(s: GameSession, opponent?: string) {
  s.player.pendingMatch = {
    tournamentId: 'cup', name: '邀请赛', tier: 'b', stageIndex: 0,
    tournamentInstanceId: 'cup-1', resolveYear: 1, resolveWeek: 1,
    opponent: opponent ? { clubId: opponent, name: '对手', tag: 'OPP', region: '欧洲', tier: 'top', vrsScore: 100, power: 80, form: 1 } : undefined,
  };
  s.activeTournamentInstance = {
    id: 'cup-1', tournamentId: 'cup', season: 1, teams: [], stages: [], status: 'in-progress',
    playerTeamClubId: s.player.team?.clubId,
    registeredTeammates: s.player.roster?.map(p => ({ id: p.id, name: p.name })),
    teamRosters: opponent ? { [opponent]: structuredClone(s.worldClubs!.runtimeByClubId[opponent]!.fullRoster) } : {},
  };
}

function play(s: GameSession, change: Partial<RoundResult> = {}) {
  const result = { eventType: 'match', choiceId: 'play', matchStats: { rating: 1 }, passiveEffects: [], ...change } as RoundResult;
  s.player = settleFandom(s, s, result);
  return result.passiveEffects;
}

function moments(s: GameSession) {
  return s.player.lifeStory!.fandom!.progress.map(p => p.moment);
}

describe('childhood replays and career wishes', () => {
  it('keeps every idol and club available in every birthplace, including the hand-played prologue', () => {
    const { background, answers } = randomChildhood(137);
    for (const birthplace of backgroundOptions.birthplace) {
      for (const replay of childhoodFinals) {
        for (const kind of ['idol', 'club'] as const) {
          const input: LifeStoryInput = {
            mode: 'career', roll: 137, path: 'play', background: { ...background, birthplace }, answers,
            fandom: { kind, finalId: replay.id },
          };
          const preview = previewLifeStory(input, 0);
          expect(preview.favorite).toEqual(input.fandom);
          const story = resolveLifeStory(input, 234);
          expect(story.fandom).toMatchObject({ kind, playerId: replay.playerId, clubId: replay.clubId });
          expect(story.birthplace).toBe(birthplace);
        }
      }
    }
  });

  it('gives widely shared players a global audience while keeping a local boost and independent club draws', () => {
    const idol = childhoodFinals.find(f => f.playerName === 'Zoryn')!;
    const local = childhoodFinals.find(f => f.playerName === '鹤鸣')!;
    const emerging = childhoodFinals.find(f => f.playerName === 'Snegyr')!;
    const counts = { idol: 0, local: 0, abroad: 0, emerging: 0, club: 0 };
    for (let seed = 0; seed < 4000; seed++) {
      const cn = randomChildhood(seed, '中国 · 成都').fandom;
      const fr = randomChildhood(seed, '法国 · 里昂').fandom;
      if (cn.kind === 'idol' && cn.finalId === idol.id) counts.idol++;
      if (cn.kind === 'idol' && cn.finalId === emerging.id) counts.emerging++;
      if (cn.kind === 'club' && cn.finalId === idol.id) counts.club++;
      if (cn.finalId === local.id) counts.local++;
      if (fr.finalId === local.id) counts.abroad++;
    }
    expect(counts.emerging).toBeGreaterThan(0);
    expect(counts.idol).toBeGreaterThan(counts.emerging * 3);
    expect(counts.club).toBeGreaterThan(0);
    expect(counts.abroad).toBeGreaterThan(0);
    expect(counts.local).toBeGreaterThan(counts.abroad);
  });

  it('lets a Chengdu fan play locally before meeting and eventually teaming up with a foreign idol', () => {
    const replay = childhoodFinals.find(f => f.playerName === 'Zoryn')!;
    const { background } = randomChildhood(541);
    const story = resolveLifeStory({
      mode: 'career', path: 'custom', roll: 541, background: { ...background, birthplace: '中国 · 成都' },
      fandom: { finalId: replay.id, kind: 'idol' },
    }, 0);
    expect(story.originRegion).toBe('中国');
    const memory = story.milestones.find(m => m.title === replayScene.title)?.description;
    expect(memory).toContain('中文解说');
    expect(memory).toContain(replay.highlight);
    expect(memory).toContain('Zoryn');
    const s = fixture('idol', replay);
    s.player.lifeStory = story;
    s.player.originRegion = story.originRegion;
    sign(s, 'club-dragon-corp');
    register(s, replay.clubId);
    play(s);
    expect(moments(s)).toEqual(['opponent']);
    s.player.pendingMatch = null;
    s.activeTournamentInstance = null;
    sign(s, replay.clubId);
    register(s);
    s.activeTournamentInstance!.registeredTeammates = [{ id: replay.playerId, name: replay.playerName }];
    expect(play(s).join('')).toContain('在成都隔着屏幕');
    expect(s.player.originRegion).toBe('中国');
    expect(careerContext(s.player).童年心愿).toMatchObject({ 出生地: '中国 · 成都', 进度: '已圆梦' });
  });

  it('uses real archived finalists, opening players and attainable youth partners for every screening', () => {
    for (const f of childhoodFinals) {
      expect(f.year).toBeLessThanOrEqual(FIRST_SEASON_YEAR - 6);
      const event = historicalFinals.find(t => t.id === f.id)!;
      expect(event.starters).toContainEqual({ id: f.playerId, name: f.playerName });
      const s = fixture('idol', f);
      expect(s.worldClubs!.runtimeByClubId[f.clubId]!.fullRoster).toContainEqual(
        expect.objectContaining({ id: f.playerId, name: f.playerName, status: 'starter' }));
      expect(getClub(f.academyId)).toMatchObject({ name: f.academyName, tier: 'youth' });
      expect(applyClubRequest(s, f.academyId).pendingApplication?.path).toBe('youth-score');
      sign(s, f.clubId);
      expect(moments(s)).toEqual(['joined']);
    }
  });

  it('records the same memory in each path, allows no wish and rejects fabricated progress', () => {
    const { background, answers } = randomChildhood(1);
    const input: LifeStoryInput = { mode: 'realistic', roll: 1, fandom: { finalId: final.id, kind: 'idol' } };
    const quick = resolveLifeStory(input, 0);
    for (const path of ['custom', 'play'] as const) {
      const story = resolveLifeStory({ ...input, path, answers, background }, 0);
      expect(story.fandom).toEqual(quick.fandom);
      expect(story.milestones.find(m => m.title === replayScene.title)?.description).toContain(final.playerName);
    }
    expect(previewLifeStory({ ...input, path: 'play', answers: answers.slice(0, 4) }, 0).story.fandom).toBeUndefined();
    const none = resolveLifeStory({ ...input, fandom: { finalId: final.id, kind: 'none' } }, 0);
    expect(none.fandom).toBeUndefined();
    const screening = none.milestones.find(m => m.title === replayScene.title);
    expect(screening?.description).toContain(final.highlight);
    expect(screening?.description).not.toMatch(/做队友|合作青训/);
    expect(none.statBonus).toEqual(quick.statBonus);
    for (const fandom of [null, 'idol', { ...input.fandom, progress: ['debut'] }, { ...input.fandom, finalId: 'unknown' }, { ...input.fandom, kind: 'win' }]) {
      expect(() => resolveLifeStory({ ...input, fandom } as LifeStoryInput, 0)).toThrow();
    }
  });

  it('earns a capped interview recommendation through a youth appearance, without waiving entry requirements', () => {
    const s = fixture('club');
    expect(() => applyClubRequest(s, final.clubId)).toThrow();
    sign(s, final.academyId);
    expect(moments(s)).toEqual(['academy']);
    register(s);
    play(s, { seriesStepKind: 'map' });
    play(s, { choiceId: 'forfeit-injury' });
    expect(moments(s)).toEqual(['academy']);
    expect(play(s, { seriesStepKind: 'final' }).join('')).toContain('青训教练');
    expect(play(s)).toEqual([]);
    expect(moments(s)).toEqual(['academy', 'academyDebut']);
    const free = { ...s.player, team: null, roster: null, pendingMatch: null };
    expect(() => applyClubRequest({ ...s, player: free }, final.clubId)).toThrow();
    const pro = { ...free, stage: 'pro' as const, fame: 55 };
    const recommended = applyClubRequest({ ...s, player: pro }, final.clubId).pendingApplication!;
    const base = applyClubRequest({ ...s, player: { ...pro, lifeStory: undefined } }, final.clubId).pendingApplication!;
    expect(recommended.exceptionBonus).toBe(base.exceptionBonus! + 1);
    expect(recommended.exceptionReasons?.join('')).toContain(final.academyName);
    s.player = pro;
    s.activeTournamentInstance = null;
    sign(s, final.clubId);
    expect(moments(s)).toContain('joined');
    register(s);
    play(s);
    expect(wishStatus(s.player.lifeStory!.fandom!)).toBe('已圆梦');
  });

  it('uses the actual four registered teammates and starting opponents rather than the club badge', () => {
    const s = fixture('idol');
    sign(s, final.academyId);
    register(s, final.clubId);
    const snapshot = s.activeTournamentInstance!.teamRosters![final.clubId]!;
    snapshot[0]!.status = 'bench';
    expect(play(s)).toEqual([]);
    snapshot[0]!.status = 'starter';
    expect(play(s).join('')).toContain('对面');
    s.player.pendingMatch = null;
    s.activeTournamentInstance = null;
    sign(s, final.clubId);
    register(s);
    s.activeTournamentInstance!.registeredTeammates = [];
    expect(play(s)).toEqual([]);
    expect(moments(s)).toEqual(['opponent', 'joined']);
    s.activeTournamentInstance!.registeredTeammates = [{ id: final.playerId, name: final.playerName }];
    expect(play(s).join('')).toContain('共同出场');
    expect(play(s)).toEqual([]);
    expect(careerContext(s.player).童年心愿?.进度).toBe('已圆梦');
    expect(JSON.stringify(careerContext(s.player))).not.toContain(final.playerId);
  });

  it('records a real generated tournament appearance from the match through weekly settlement', () => {
    const s = fixture('club');
    sign(s, final.academyId);
    Object.assign(s.player, { round: 20, week: 21, actionPoints: 0 });
    const t = getTournament('y1-b-03')!;
    const draw = drawTournamentInstance(createTournamentInstance(s, t, { playerEntry: true }));
    s.activeTournamentInstance = draw;
    const { session, pendingMatch } = assignPendingMatchOpponent(s, {
      tournamentId: t.id, name: t.name, tier: t.tier, entryType: t.entryType,
      tournamentInstanceId: draw.id, resolveYear: 1, resolveWeek: 21, stageIndex: 0,
    });
    session.player.pendingMatch = pendingMatch;
    session.player.tournamentContext = createTournamentContext(session.player, pendingMatch, t);
    const ready = endActionPhase(session).session;
    expect(ready.currentEvent?.id).toBe('tournament-y1-b-03--0');
    const played = applyChoice(ready, 'match-play');
    expect(moments(played.session)).toEqual(['academy', 'academyDebut']);
    expect(played.result.passiveEffects.join('')).toContain('青训教练');
  });

  it('tracks a transfer by identity and distinguishes veteran retirement from a missing roster', () => {
    const before = activateClubRuntime(fixture('idol'), final.academyId, 'fixture');
    const moved = structuredClone(before);
    const teams = moved.worldClubs!.runtimeByClubId;
    const star = teams[final.clubId]!.fullRoster.shift()!;
    expect(play(moved, { eventType: 'daily' })).toEqual([]);
    expect(moments(moved)).toEqual([]);
    teams[final.academyId]!.fullRoster.push({ ...star, clubId: final.academyId, age: 37 });
    expect(play(moved, { eventType: 'daily' }).join('')).toContain(final.academyName);
    expect(play(moved, { eventType: 'daily' })).toEqual([]);
    expect(moved.player.lifeStory!.fandom?.idolClub?.clubId).toBe(final.academyId);
    const retired = tickWorldClubRuntimes({ ...moved, player: { ...moved.player, year: 2, week: 1, round: WEEKS_PER_YEAR } }, WEEKS_PER_YEAR);
    retired.player = settleFandom(moved, retired, { passiveEffects: [] } as unknown as RoundResult);
    expect(moments(retired)).toEqual(['retired']);
    expect(moments(moved)).toEqual([]);
    expect(play(retired, { eventType: 'daily' })).toEqual([]);
  });

  it('keeps a partnership attached to the original youth organisation and its current tier', () => {
    const s = activateClubRuntime(fixture('club'), final.academyId, 'fixture');
    const school = s.worldClubs!.runtimeByClubId[final.academyId]!;
    school.tier = 'semi-pro';
    play(s, { eventType: 'daily' });
    expect(s.player.lifeStory?.fandom?.academyPromoted).toBe(true);
    school.tier = 'youth';
    play(s, { eventType: 'daily' });
    expect(s.player.lifeStory?.fandom?.academyPromoted).toBe(false);
    school.business!.orgId = 'new-program';
    play(s, { eventType: 'daily' });
    sign(s, final.academyId);
    register(s);
    play(s);
    expect(moments(s)).toEqual(['academyClosed']);
  });

  it('marks a real rebuild once and never mistakes the successor in the same league slot for the old club', () => {
    const start = fixture('club');
    const rebuilt = structuredClone(start);
    rebuilt.worldClubs!.runtimeByClubId[final.clubId]!.fullRoster.splice(0, 2);
    const result = { passiveEffects: [] } as unknown as RoundResult;
    rebuilt.player = settleFandom(start, rebuilt, result, final.clubId);
    expect(moments(rebuilt)).toEqual(['rejected', 'rebuild']);
    const replacement = structuredClone(rebuilt);
    replacement.worldClubs!.runtimeByClubId[final.clubId]!.business!.orgId = 'successor';
    replacement.player = settleFandom(rebuilt, replacement, result);
    sign(replacement, final.clubId);
    register(replacement);
    play(replacement);
    expect(moments(replacement)).toEqual(['rejected', 'rebuild', 'closed']);
  });
});
