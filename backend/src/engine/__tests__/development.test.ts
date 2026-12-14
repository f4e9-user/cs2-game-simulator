import { PLANS_PER_YEAR } from '../../../../shared/calendar.js';
import { applyEconomyCommand } from '../economy.js';
import { describe, expect, it } from 'vitest';
import { resolveLifeStory } from '../../../../shared/lifeStory.js';
import { getEventById } from '../../data/events/index.js';
import { decodeSession, encodeSession } from '../../storage/sessionCodec.js';
import type { GameSession } from '../../types.js';
import { applyAction } from '../action.js';
import { applyChoice } from '../choice.js';
import { GROWTH_CAP } from '../constants.js';
import { applyDevelopmentCommand, settleDevelopment, startDevelopment } from '../development.js';
import { toPublicEvent } from '../events.js';
import { initPlayer } from '../player.js';
import { applyGrowth, makeRng } from '../resolver.js';
import { createSession } from '../session.js';
import { rollTalent, trainingGain } from '../talent.js';
import { firstMatchFitsCareer } from '../tournamentEligibility.js';

function start(year = 1, week = 1) {
  const p = initPlayer({ name: '南风', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '' });
  const story = resolveLifeStory({ mode: 'realistic' }, 12);
  const talent = rollTalent('realistic', makeRng(147));
  const player = startDevelopment(p, story, talent);
  Object.assign(player, { round: (year - 1) * PLANS_PER_YEAR + week - 1, year, week, age: 15 + year });
  player.stats.money = 100;
  player.actionPoints = 100;
  return { ...createSession(player, 170), talent };
}

function playWeek(s: GameSession, id = 'structured-training') {
  return applyChoice({
    ...s, phase: 'event', currentEvent: toPublicEvent(getEventById('routine-standard')!),
  }, id, 20).session;
}

describe('life development', () => {
  it('keeps the personal curve across a save and extends the tournament calendar only for new players', async () => {
    const s = start();
    const saved = await decodeSession(await encodeSession(s));
    expect(saved.talent).toEqual(s.talent);
    expect(saved.player.age).toBe(16);
    expect(firstMatchFitsCareer(12, 48, saved.player)).toBe(true);
    expect(firstMatchFitsCareer(12, 48, { ...saved.player, development: undefined })).toBe(false);
    expect(firstMatchFitsCareer(16, PLANS_PER_YEAR - 1, saved.player)).toBe(false);
  });

  it('allows independent growth after the legacy budget and tapers near the individual ceiling', () => {
    const { player, talent } = start();
    const stats = { ...player.stats, agility: 5, mentality: 5 };
    player.stats = stats;
    talent.ceilings.agility = 5;
    talent.ceilings.mentality = 11;
    const context = { player, talent };
    expect(applyGrowth(stats, 'mentality', 0.2, GROWTH_CAP, [], 'training', 16).grown).toBe(0);
    expect(applyGrowth(stats, 'agility', 0.2, GROWTH_CAP, [], 'training', 16, context).grown).toBe(0);
    const early = applyGrowth(stats, 'mentality', 0.2, GROWTH_CAP, [], 'training', 16, context);
    expect(early.grown).toBeGreaterThan(0);
    stats.mentality = 10.9;
    const late = trainingGain(talent, player, 'mentality', 0.2);
    expect(late).toBeGreaterThan(0);
    expect(late).toBeLessThan(early.grown);
  });

  it('recognizes practice in both action and story, including the week that triggers the report', () => {
    const s = start(1, 4);
    s.player = applyAction(s, 'action-structured-training').player;
    const d = playWeek(s).player.development!;
    expect(d.practice.intelligence).toBe(2);
    expect(d.progress.intelligence).toBeGreaterThan(0);
    expect(d.reviews[0]).toMatchObject({ kind: 'first', season: 1, week: 4 });
    expect(d.reviews[0]!.observation).toContain('2 次基础练习');
  });

  it('warns early without a number, respects passion, and stops treating established players as beginners', () => {
    const s = start(1, 4);
    s.talent.ceilings = { agility: 10, intelligence: 10, mentality: 10, constitution: 10 };
    const d = s.player.development!;
    d.passion = 12;
    const first = playWeek(s).player.development!.reviews[0]!;
    expect(first.observation).toContain('保留读书');
    expect(first.observation).not.toMatch(/上限|潜力|天赋|10/);
    d.passion = 90;
    expect(playWeek(s).player.development!.reviews[0]!.advice).not.toBe(first.advice);
    s.player.stage = 'pro';
    expect(playWeek(s).player.development!.reviews[0]!.observation).not.toContain('保留读书');
    const idle = start(1, 4);
    expect(playWeek(idle, 'rest-day').player.development!.reviews[0]!.observation).toContain('有了记录再判断');
  });

  it('reports changes since the previous checkpoint, archives the season and accepts only one plan', () => {
    const s = start(1, 12);
    const d = s.player.development!;
    Object.assign(d, { seasonMatches: 2, seasonWins: 1, seasonRating: 2 });
    const quarter = playWeek(s);
    const half = start(1, 24);
    half.player.development = quarter.player.development!;
    Object.assign(half.player.development, { seasonMatches: 5, seasonWins: 3, seasonRating: 5 });
    const summer = playWeek(half);
    expect(summer.player.development!.reviews.at(-1)!.observation).toContain('又打了 3 场，赢了 2 场');
    const winter = start(1, PLANS_PER_YEAR);
    winter.player.development = summer.player.development!;
    const next = playWeek(winter);
    expect(next.player.age).toBe(17);
    expect(next.player.development!.seasonMatches).toBe(0);
    expect(next.player.development!.reviews.at(-1)).toMatchObject({ kind: 'annual', record: { matches: 5, wins: 3 } });
    const plan = { type: 'plan', plan: 'balance', season: 1 } as const;
    expect(() => applyDevelopmentCommand(next, { ...plan, season: 2 })).toThrow();
    next.player = applyDevelopmentCommand(next, plan);
    expect(next.player.development!.reviews.at(-1)!.decision).toBe('balance');
    expect(() => applyDevelopmentCommand(next, plan)).toThrow();
  });

  it('bases annual plans on interest, available practice and workload without locking a player in', () => {
    const s = start(1, PLANS_PER_YEAR);
    const d = s.player.development!;
    Object.assign(d, { passion: 90, seasonMatches: 6, seasonWins: 1, seasonRating: 4.5 });
    s.talent.ceilings = { agility: 10, intelligence: 10, mentality: 10, constitution: 10 };
    const advice = () => playWeek(s).player.development!.reviews.at(-1)!.advice;
    expect(advice()).toContain('尝试转型');
    d.seasonRating = 7.8;
    expect(advice()).toContain('争取首发');
    s.player.stress = 85;
    expect(advice()).toContain('兼顾学业与生活');
    s.player.stress = 0;
    d.passion = 10;
    expect(advice()).toContain('想停下来');
    expect(d.plan).toBeUndefined();
  });

  it('counts a series only on completion, with no appearance for an injury withdrawal', () => {
    const s = start();
    const after = playWeek(s);
    const match = {
      ...after.history.at(-1)!, eventType: 'match' as const, success: true,
      matchStats: { kills: 10, deaths: 7, assists: 4, headshotRate: 40, rating: 1.1, teamScore: 13, enemyScore: 11 },
    };
    for (const seriesStepKind of ['map', 'break', 'final'] as const) {
      const result = { ...structuredClone(match), seriesStepKind };
      const next = settleDevelopment(s, after.player, result).player.development!;
      expect(next.careerMatches).toBe(seriesStepKind === 'final' ? 1 : 0);
      if (seriesStepKind === 'final') {
        expect(next.seasonWins).toBe(1);
        expect(next.reviews[0]!.kind).toBe('match');
      }
    }
    const withdrawn = settleDevelopment(s, after.player, { ...match, choiceId: 'forfeit-injury' });
    expect(withdrawn.player.development!.careerMatches).toBe(0);
  });

  it('limits drills and pays for exactly four weeks of support', () => {
    let s: GameSession = start();
    const drill = { type: 'drill', skill: 'calling' } as const;
    const hire = { type: 'hire', role: 'language' } as const;
    const language = 40;
    s.player.development!.english = language;
    s.player = applyDevelopmentCommand(s, hire);
    expect(() => applyDevelopmentCommand(s, hire)).toThrow();
    expect(s.player.stats.money).toBe(88);
    s.player = applyDevelopmentCommand(s, drill);
    expect(s.player.actionPoints).toBe(70);
    expect(s.player.development!.form.calling).toBe(6);
    expect(() => applyDevelopmentCommand(s, drill)).toThrow();
    for (let i = 1; i <= 5; i++) {
      s = playWeek(s, 'rest-day');
      expect(s.player.development!.english).toBe(language + 2 * Math.min(4, i));
      expect(Boolean(s.player.development!.staff)).toBe(i < 4);
    }
    s.player.restRounds = 1;
    expect(() => applyDevelopmentCommand(s, drill)).toThrow(/休养/);
  });

  it('applies the plan and mental coach before checking the stress streak', () => {
    const s = start();
    s.player.stress = 100;
    s.player.stressMaxRounds = 2;
    s.player.development!.plan = 'balance';
    s.player = applyDevelopmentCommand(s, { type: 'hire', role: 'mental' });
    const next = playWeek(s);
    expect(next.player.stress).toBeLessThan(100);
    expect(next.player.stressMaxRounds).toBe(0);
    expect(next.status).toBe('active');
  });

  it('allows one earned breakthrough and stays private across seasons', () => {
    const s = start(3, PLANS_PER_YEAR);
    const d = s.player.development!;
    Object.assign(d, { seasonMatches: 6, hardMatches: 6, seasonRating: 6, plan: 'reinvent' });
    d.practice.intelligence = 10;
    const next = playWeek(s);
    expect(next.talent?.breakthrough).toBe('intelligence');
    const later = start(4, PLANS_PER_YEAR);
    later.talent = next.talent!;
    later.player.development = { ...d, practice: { ...d.practice, agility: 15 } };
    expect(playWeek(later).talent?.breakthrough).toBe('intelligence');
  });

  it('moves the retirement horizon, then closes the record without inviting a new season', () => {
    const early = start(14, PLANS_PER_YEAR);
    early.player.development!.passion = 3;
    expect(playWeek(early).player.development!.lastSeason).toBe(15);
    const late = start(15, PLANS_PER_YEAR);
    Object.assign(late.player.development!, { passion: 95, seasonMatches: 7 });
    late.player.stats.constitution = 8;
    expect(playWeek(late).player.development!.lastSeason).toBe(17);
    const last = playWeek(start(16, PLANS_PER_YEAR));
    expect(last.status).toBe('ended');
    expect(last.player.development!.reviews.at(-1)!.title).toContain('最后一份');
  });
});

describe('professional development budgets', () => {
  it('checks prepaid terms and limits a professional to two different roles', () => {
    const s = start();
    s.player.stats.money = 800;
    const hire = (role:'coach'|'recovery'|'mental', weeks:4|12|48) => applyDevelopmentCommand(s,{type:'hire',role,weeks});
    expect(() => hire('coach',48)).toThrow('时长');
    s.player.stage = 'pro';
    expect(() => hire('coach',-4 as 4)).toThrow('时长');
    s.player = hire('coach',48);
    expect(s.player.stats.money).toBe(464);
    expect(s.player.development?.staff?.untilRound).toBe(48);
    expect(() => hire('coach',4)).toThrow();
    s.player = hire('recovery',12);
    expect(s.player.stats.money).toBe(404);
    expect(s.player.development?.assistant?.untilRound).toBe(12);
    expect(() => hire('mental',4)).toThrow();
  });

  it('reserves the seasonal project, time and cash for camp and expires after 12 weeks', () => {
    const s = start();
    s.player.stats.money = 500;
    s.player.stage = 'pro';
    s.player.development!.english = 25;
    s.talent.ceilings.agility = 18;
    const amount = trainingGain(s.talent,s.player,'agility',1);
    s.player = applyEconomyCommand(s,{action:'camp',round:0});
    expect(s.player.stats.money).toBe(320);
    expect(s.player.actionPoints).toBe(40);
    expect(s.player.economy?.pending?.services).toBe(-180);
    expect(trainingGain(s.talent,s.player,'agility',1)).toBeGreaterThan(amount);
    expect(() => applyEconomyCommand(s,{action:'family',round:0})).toThrow('本季已有安排');
    const week = playWeek(s,'rest-day');
    expect(week.player.development?.english).toBe(26);
    expect(trainingGain(s.talent,{...s.player,round:12},'agility',1)).toEqual(amount);
    s.player.stats.agility=20;
    expect(trainingGain(s.talent,s.player,'agility',1)).toBe(0);
  });
});
