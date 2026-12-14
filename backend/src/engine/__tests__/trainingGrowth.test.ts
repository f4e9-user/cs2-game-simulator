import { describe, expect, it } from 'vitest';
import { trainingGrowth } from '../../../../frontend/src/lib/trainingGrowth';
import { applyAction } from '../action.js';
import { GROWTH_CAP, STAT_MAX } from '../constants.js';
import { initPlayer } from '../player.js';
import { createSession } from '../session.js';

function trainingSession(spent: number) {
  const player = initPlayer({
    name: '远舟',
    traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
    backgroundId: '',
  });
  Object.assign(player.stats, { agility: 16, intelligence: 16, mentality: 16, constitution: 16 });
  player.actionPoints = 100;
  player.volatile = { feel: 0, tilt: 0, fatigue: 0 };
  player.growthSpent = spent;
  return createSession(player, 1);
}

describe('training with limited career growth', () => {
  it('uses the supplied cap and only switches descriptions once all growth is spent', () => {
    expect(trainingGrowth(undefined, 7).label).toContain('7 / 7');
    expect(trainingGrowth(4.125, 7).label).toContain('2.88 / 7');
    const last = trainingGrowth(6.999, 7);
    expect(last.label).toContain('不足 0.01');
    expect(last.describe('action-fitness', '增强体能')).toBe('增强体能');
    const full = trainingGrowth(7, 7);
    expect(full.label).toContain('已满');
    expect(full.describe('structured-mind', '敏捷成长提高')).toBe('降低上头风险');
    expect(full.describe('practical-problems', '智力成长提高')).toBe('减少新增压力');
    expect(full.describe('action-rest-day', '休息')).toBe('休息');
  });

  it.each([
    ['action-ranked-grind', '手感', '实战问题'],
    ['action-structured-training', '上头', '结构化思路'],
    ['action-fitness', '少增疲劳', '身体激活'],
    ['action-mental-training', '压力和疲劳', ''],
  ])('keeps %s available and accurately reports the remaining effects', (id, benefit, combo) => {
    const session = trainingSession(GROWTH_CAP);
    const { player, actionResult } = applyAction(session, id);
    expect(actionResult.success).toBe(true);
    expect(player.actionPoints).toBe(70);
    expect(player.stats).toEqual(session.player.stats);
    expect(player.growthSpent).toBe(GROWTH_CAP);
    expect(actionResult.growthAmount).toBeUndefined();
    expect(actionResult.narrative).toContain('生涯成长已满');
    expect(actionResult.narrative).not.toMatch(/体能明显提升|抗压能力提升/);
    expect(trainingGrowth(player.growthSpent, GROWTH_CAP).describe(id, '')).toContain(benefit);
    if (combo) expect(actionResult.comboAddedLabels).toContain(combo);
    if (id === 'action-ranked-grind') expect(actionResult.feelChange).toBe(1);
    if (id === 'action-mental-training') {
      expect(actionResult.stressChange).toBeGreaterThan(0);
      expect(actionResult.fatigueChange).toBeGreaterThan(0);
    }
  });

  it('distinguishes reaching one stat limit from using the last available growth', () => {
    const session = trainingSession(GROWTH_CAP - 0.01);
    const { player, actionResult } = applyAction(session, 'action-fitness');
    expect(actionResult.growthAmount).toBeCloseTo(0.01);
    expect(player.growthSpent).toBe(GROWTH_CAP);
    expect(actionResult.narrative).not.toContain('没有增加');
    session.player.stats.constitution = STAT_MAX;
    const capped = applyAction(session, 'action-fitness');
    expect(capped.actionResult.narrative).toContain('该属性已达上限');
    expect(capped.player.growthSpent).toBe(GROWTH_CAP - 0.01);
  });
});
