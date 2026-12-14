import { describe, expect, it } from 'vitest';
import {
  backgroundOptions, childhoodScenes, previewLifeStory, randomChildhood, resolveLifeStory,
  type LifeStoryInput,
} from '../../../shared/lifeStory.js';
import { CLUBS } from '../data/clubs.js';
import { startDevelopment } from '../engine/development.js';
import { initPlayer } from '../engine/player.js';
import { rollTalent, SKILLS } from '../engine/talent.js';

const roll = 347178;
const { background, answers } = randomChildhood(roll);
const custom: LifeStoryInput = { mode: 'career', path: 'custom', roll, background, answers };

describe('childhood and origin', () => {
  it('carries the reviewed opening into the sixteen-year-old player without exposing the talent roll', () => {
    const story = resolveLifeStory(custom, 1);
    const base = initPlayer({
      name: '试训新人', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
      stats: { agility: 6, intelligence: 5, mentality: 4, constitution: 2, experience: 0, money: 0 },
    });
    const player = startDevelopment(base, story, rollTalent(story.mode, () => 0.35));
    expect(player.age).toBe(16);
    expect(player.originRegion).toBe(story.originRegion);
    expect(player.stats.money).toBe(base.stats.money + story.startMoneyDelta);
    for (const key of [...SKILLS, 'experience'] as const) {
      expect(player.stats[key]).toBeCloseTo(base.stats[key] + (story.statBonus[key] ?? 0));
    }
    expect(player.development?.passion).toBe(story.passion);
    expect(player.development?.english).toBe(story.english);
    expect(player.development?.form.synergy).toBe(Math.round(story.teamwork / 5));
    expect(JSON.stringify(player)).not.toMatch(/ceilings|peakAge|learning/);
  });

  it('replays exactly the same public background in all three paths independently of talent', () => {
    const quick = resolveLifeStory({ mode: 'career', roll }, 123);
    const edited = resolveLifeStory(custom, 321);
    const played = resolveLifeStory({ ...custom, path: 'play', mode: 'realistic' }, 2323);
    expect(edited).toEqual({ ...quick, path: 'custom' });
    expect(played).toEqual({ ...edited, path: 'play', mode: 'realistic' });
    expect(quick.milestones[0]?.age).toBe(0);
    expect(quick.milestones.at(-1)?.age).toBe(16);
    // Birth and the final replay are memories, not extra training decisions.
    expect(quick.milestones).toHaveLength(childhoodScenes.length + 2);
    expect(quick.milestones.at(-1)?.description).toBeTruthy();
    expect(JSON.stringify(played)).not.toMatch(/potential|ceiling|peakAge|learning/i);
    expect(resolveLifeStory({ mode: 'career' }, roll)).toEqual(quick);
  });

  it('keeps the classroom, the final and the invitation in order when revisiting age ten', () => {
    const before = answers.slice(0, 4);
    const lesson = [...before, '擅长数理'];
    const input = { ...custom, path: 'play' as const };
    const classroom = previewLifeStory({ ...input, answers: before }, 1);
    expect(classroom.scene?.question).toContain('向全班介绍');
    expect(classroom.story.milestones.at(-1)?.age).toBe(9);
    const { scene, story } = previewLifeStory({ ...input, answers: lesson }, 1);
    expect(story.choiceIds).toEqual(lesson);
    expect(story.education).toBe('擅长数理');
    expect(story.milestones.filter(m => m.age === 10)).toEqual([
      expect.objectContaining({ description: expect.stringContaining('柱状图') }),
      expect.objectContaining({ description: expect.stringContaining(story.fandom!.highlight) }),
    ]);
    expect(story.firstCsAge).toBe(0);
    expect(scene?.age).toBe(11);
    for (const [choice, age] of [['start', 11], ['study', 12], ['wait', 13]] as const) {
      const next = previewLifeStory({ ...input, answers: [...lesson, choice] }, 1);
      expect(next.story.firstCsAge).toBe(age);
      expect(next.story.hours).toBe((16 - age) * 240);
      expect(next.scene?.age).toBe(13);
      expect(next.story.milestones.slice(0, -1)).toEqual(story.milestones);
    }
  });

  it('uses a club region for every supported birthplace without changing childhood bonuses', () => {
    const base = resolveLifeStory(custom, 1);
    for (const birthplace of backgroundOptions.birthplace) {
      const story = resolveLifeStory({ ...custom, background: { ...background, birthplace } }, 1);
      expect(CLUBS.some((club) => !club.isRival && club.region === story.originRegion)).toBe(true);
      expect(story.statBonus).toEqual(base.statBonus);
      expect(story.startMoneyDelta).toBe(base.startMoneyDelta);
    }
  });

  it('lets players reconsider earlier decisions, including contact age and study focus, without stacking effects', () => {
    const early = { ...custom, answers: [...answers] };
    const late = { ...custom, answers: [...answers] };
    early.answers[4] = '偏爱外语';
    early.answers[5] = 'start';
    late.answers[4] = '擅长数理';
    late.answers[5] = 'wait';
    const first = resolveLifeStory(early, 1);
    const second = resolveLifeStory(late, 1);
    expect(first.firstCsAge).toBe(11);
    expect(second.firstCsAge).toBe(13);
    expect(first.hours).toBeGreaterThan(second.hours);
    expect(first.english).toBeGreaterThan(second.english);
    expect(first.passion).toBeGreaterThan(second.passion);
    expect(first.statBonus).not.toEqual(second.statBonus);
    expect(resolveLifeStory(early, 1)).toEqual(first);
  });

  it('reflects family trust in the later invitation and carries forward the first friend', () => {
    const choose = (parenting: string) => previewLifeStory({
      ...custom, path: 'play', background: { ...background, parenting }, answers: answers.slice(0, 11),
    }, 1);
    const strict = choose('看重成绩');
    const relaxed = choose('鼓励多尝试');
    expect(relaxed.story.support).toBeGreaterThan(strict.story.support);
    expect(strict.scene?.prompt(strict.story)).not.toBe(relaxed.scene?.prompt(relaxed.story));
    expect(relaxed.story.milestones.some((m) => m.description.includes(relaxed.story.friend))).toBe(true);
    expect(relaxed.story.milestones).toHaveLength(13);
  });

  it('gives a bounded opening change to every randomized background', () => {
    for (let i = 0; i < 300; i++) {
      const s = resolveLifeStory({ mode: 'prodigy' }, i * 70937);
      for (const rating of [s.passion, s.support, s.teamwork, s.english]) {
        expect(rating).toBeGreaterThanOrEqual(0);
        expect(rating).toBeLessThanOrEqual(100);
      }
      expect(Object.values(s.statBonus).reduce((sum, value) => sum + value, 0)).toBeCloseTo(1.3);
      expect(s.startMoneyDelta).toBeGreaterThanOrEqual(-4);
      expect(s.startMoneyDelta).toBeLessThanOrEqual(5);
    }
  });

  it('rejects incomplete, forged or invalid paths before creating a save', () => {
    for (const payload of [
      null, [], {}, { mode: 'god' }, { mode: 'career', path: 'unknown' }, { ...custom, roll: -1 },
      { ...custom, roll: 0.2 }, { ...custom, roll: 2 ** 32 }, { ...custom, passion: 100 }, { ...custom, statBonus: { agility: 20 } },
      { ...custom, background: { ...background, birthplace: 'unknown' } }, { ...custom, background: null },
      { ...custom, background: { ...background, family: { support: 90 } } }, { ...custom, answers: [] },
      { ...custom, path: 'play', answers: undefined }, { ...custom, path: 'quick' }, { ...custom, answers: 'test' },
      { ...custom, answers: ['pro', ...answers.slice(1)] }, { ...custom, answers: [...answers, 'pro'] },
    ]) expect(() => resolveLifeStory(payload as LifeStoryInput, 1)).toThrow();
  });
});
