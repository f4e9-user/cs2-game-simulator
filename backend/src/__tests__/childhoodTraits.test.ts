import { describe, expect, it } from 'vitest';
import {
  childhoodScenes, randomChildhood, resolveLifeStory, type LifeStoryInput,
} from '../../../shared/lifeStory.js';
import { childhoodTraitMatch } from '../../../shared/traitOrigins.js';
import { getTrait } from '../data/traits.js';
import { computeTraitMods, initPlayer, rollRandomTraits } from '../engine/player.js';
import { makeRng } from '../engine/resolver.js';
import app from '../index.js';

function childhood(family: string, ...choices: string[]): LifeStoryInput {
  const { background, answers } = randomChildhood(230);
  for (const choice of choices) {
    const index = childhoodScenes.findIndex(scene => scene.choices.some(item => item.id === choice));
    if (index < 0) throw new Error(`Missing childhood choice ${choice}`);
    answers[index] = choice;
  }
  return { mode: 'career', path: 'custom', roll: 230, background: { ...background, family }, answers };
}

function post(route: string, body: object) {
  return app.request(`https://localhost/api/game/${route}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
}

describe('childhood-dependent opening traits', () => {
  it('uses the same public decisions for quick, custom and played childhoods, regardless of talent mode', () => {
    const roll = 362;
    const { answers, background } = randomChildhood(roll);
    const inputs: LifeStoryInput[] = [
      { mode: 'career', path: 'quick', roll },
      { mode: 'realistic', path: 'custom', roll, answers, background },
      { mode: 'prodigy', path: 'play', roll, answers, background },
    ];
    const sets = inputs.map(input => {
      const story = resolveLifeStory(input, 0);
      const rng = makeRng(926);
      return Array.from({ length: 20 }, () => rollRandomTraits(3, story, rng).map(t => t.id));
    });
    expect(sets[0]).toEqual(sets[1]);
    expect(sets[1]).toEqual(sets[2]);
  });

  it.each([
    ['手头紧', 'hardship-kid'],
    ['工薪家庭', 'middle-class-family'],
    ['家境宽裕', 'upper-class-family'],
  ])('links at least one trait to the story and respects %s across rerolls', (family, expectedId) => {
    const story = resolveLifeStory(childhood(family, 'ladder', 'replay', 'save'), 0);
    const rng = makeRng(730);
    const families = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const traits = rollRandomTraits(3, story, rng);
      const traitIds = traits.map(t => t.id);
      expect(traitIds.some(id => childhoodTraitMatch(id, story).origin)).toBe(true);
      for (const trait of traits) {
        if (trait.openingMoney) families.add(trait.id);
        if (trait.id === 'scene-kid') expect(family).toBe('手头紧');
      }
      expect(() => initPlayer({ name: '测试', backgroundId: '', story, traitIds })).not.toThrow();
    }
    expect([...families]).toEqual([expectedId]);
  });

  it.each([
    ['bilingual-link', 'speak', 'sub', 'support'],
    ['replay-notebook', 'replay', 'talk', 'tactical'],
    ['band-rhythm', '乐器', '足球', 'mechanical'],
    ['community-host', 'host', 'camp', 'igl'],
    ['travel-fund', 'save', 'camp', 'streetwise'],
  ])('ties %s and its gameplay effects to the chosen scene', (id, choice, alternative, tag) => {
    const story = resolveLifeStory(childhood('工薪家庭', choice), 0);
    const other = resolveLifeStory(childhood('工薪家庭', alternative), 0);
    const traits = rollRandomTraits(50, story, () => 1);
    expect(traits.map(t => t.id)).toContain(id);
    expect(childhoodTraitMatch(id, story).origin).toMatch(/岁/);
    expect(childhoodTraitMatch(id, other).eligible).toBe(false);
    const trait = getTrait(id)!;
    expect(trait.tags).toContain(tag);
    expect(computeTraitMods([trait]).floor).not.toEqual(computeTraitMods([]).floor);
  });

  it('keeps a casual weekend player out of the high-volume ladder pool', () => {
    const casual = resolveLifeStory(childhood('手头紧', 'wait', 'weekend', 'cast', 'save'), 0);
    const intense = resolveLifeStory(childhood('手头紧', 'start', 'ladder', 'practice', 'camp'), 0);
    for (const id of ['ranked-warrior', 'grinder', 'addicted', 'night-owl', 'scene-kid']) {
      expect(childhoodTraitMatch(id, casual).eligible).toBe(false);
      expect(childhoodTraitMatch(id, intense).origin).toBeTruthy();
    }
  });

  it('rejects incompatible family and scene traits on start, even without a previous roll', async () => {
    for (const [family, id] of [
      ['手头紧', 'upper-class-family'], ['手头紧', 'middle-class-family'],
      ['工薪家庭', 'hardship-kid'], ['家境宽裕', 'scene-kid'], ['家境宽裕', 'travel-fund'],
    ] as const) {
      const result = await post('start', {
        lifeStory: childhood(family, 'camp'), traitIds: [id, 'aim-god', 'tactical-mind'],
      });
      expect(result.status).toBe(400);
      expect(await result.text()).toContain('与家庭或童年经历不符');
    }
  });

  it('accepts legacy empty rolls but requires complete, server-validated stories when supplied', async () => {
    expect((await app.request('https://localhost/api/game/roll-traits', { method: 'POST' })).status).toBe(200);
    const lifeStory = childhood('手头紧', '乐器');
    const response = await post('roll-traits', { lifeStory });
    expect(response.status).toBe(200);
    const { traits } = await response.json() as { traits: { id: string }[] };
    expect(traits).toHaveLength(3);
    expect(traits.some(t => childhoodTraitMatch(t.id, resolveLifeStory(lifeStory, 0)).origin)).toBe(true);
    for (const invalid of [{ ...lifeStory, path: 'play', answers: [] }, { ...lifeStory, choiceIds: ['host'] }]) {
      expect((await post('roll-traits', { lifeStory: invalid })).status).toBe(400);
    }
  });
});
