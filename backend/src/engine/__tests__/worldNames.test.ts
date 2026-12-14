import { describe, expect, it } from 'vitest';
import { CLUBS, getClub } from '../../data/clubs.js';
import { makeRng } from '../resolver.js';
import { hashString } from '../utils.js';
import { academyName, starterName } from '../worldNames.js';

describe('regional player handles', () => {
  it('consumes the exact legacy number of draws in both starter branches and for trialists', () => {
    const club = getClub('club-cyber-academy')!;
    for (let i = 0; i < 100; i++) {
      const seed = hashString('nickname-' + i);
      const rng = makeRng(seed), previous = makeRng(seed);
      starterName(club, i % 5, rng);
      if (previous() < 0.55) previous();
      previous();
      expect(rng()).toBe(previous());
      academyName(club.region, rng, []);
      previous();
      previous();
      expect(rng()).toBe(previous());
    }
  });

  it('creates distinct, repeatable regional handles without numbered club prefixes', () => {
    const handles: string[] = [];
    for (const club of CLUBS.filter(c => !c.isRival)) {
      const names = () => {
        const rng = makeRng(hashString('handles:' + club.id));
        const roster = Array.from({ length: 5 }, (_, i) => ({ name: starterName(club, i, rng) }));
        while (roster.length < 7) roster.push({ name: academyName(club.region, rng, roster) });
        return roster.map(p => p.name);
      };
      const roster = names();
      expect(roster).toEqual(names());
      expect(new Set(roster).size).toBe(7);
      const chinese = club.region === '中国' || club.region === '本地';
      for (const name of roster) expect(name).toMatch(chinese ? /^[\p{Script=Han}]{2}$/u : /^[a-zA-Z]+$/);
      handles.push(...roster);
    }
    expect(new Set(handles).size).toBeGreaterThan(handles.length * 0.92);
  });

  it('keeps mapped rivals identifiable and resolves collisions without extra draft rolls', () => {
    const rival = { ...getClub('club-rival-semi')!, tag: 'ECF', region: 'EU' };
    const rng = makeRng(123);
    expect(starterName(rival, 2, rng)).toMatch(/^ECF_/);
    const first = makeRng(741), second = makeRng(741);
    const name = academyName('中国', first, []);
    expect(academyName('中国', second, [{ name }])).not.toBe(name);
    expect(first()).toBe(second());
  });
});
