import { describe, expect, it } from 'vitest';
import { academyClubId, academyParentId, openingClubById } from '../../../../shared/clubNames.js';
import { CLUBS, getClub } from '../clubs.js';

describe('club pool', () => {
  it('gives each real league slot its own display name and scoreboard tag', () => {
    const teams = CLUBS.filter(c => !c.isRival);
    const names = teams.map(c => c.name.replace(/\s+/g, '').toLowerCase());
    const tags = teams.map(c => c.tag.toUpperCase());
    expect(new Set(names).size).toBe(teams.length);
    expect(new Set(tags).size).toBe(teams.length);
    expect(new Set(teams.map(t => t.id)).size).toBe(teams.length);
    expect(names.filter(name => /titan|泰坦/.test(name))).toEqual([]);
  });

  it('ties each junior roster to one senior organisation in its own region', () => {
    for (const squad of CLUBS.filter(c => !c.isRival)) {
      const owner = academyParentId(squad.id);
      expect(!!owner).toBe(squad.tier === 'youth');
      if (!owner) continue;
      const parent = getClub(owner)!;
      expect(parent.tier).not.toBe('youth');
      expect(academyClubId(parent.id)).toBe(squad.id);
      expect(squad.region).toBe(parent.region);
      expect(squad.name).toContain(parent.name);
      expect(squad.tag).toBe(parent.tag + 'J');
      expect(openingClubById(squad.id)?.name).toBe(squad.name);
    }
    expect(getClub(academyClubId('club-zenith-legacy')!)?.name).toBe('天生赢家青训');
  });

  it('has a sufficiently large world club pool with region coverage', () => {
    const fixedClubs = CLUBS.filter((club) => !club.isRival);
    const countsByTier = fixedClubs.reduce<Record<string, number>>((acc, club) => {
      acc[club.tier] = (acc[club.tier] ?? 0) + 1;
      return acc;
    }, {});
    const countsByRegion = fixedClubs.reduce<Record<string, number>>((acc, club) => {
      acc[club.region] = (acc[club.region] ?? 0) + 1;
      return acc;
    }, {});

    expect(fixedClubs.length).toBeGreaterThanOrEqual(41);
    expect(countsByTier.youth ?? 0).toBeGreaterThanOrEqual(8);
    expect(countsByTier['semi-pro'] ?? 0).toBeGreaterThanOrEqual(12);
    expect(countsByTier.pro ?? 0).toBeGreaterThanOrEqual(10);
    expect(countsByTier.top ?? 0).toBeGreaterThanOrEqual(8);
    expect(countsByRegion['欧洲'] ?? 0).toBeGreaterThanOrEqual(11);
    expect(countsByRegion['北美']).toBe(4);
    expect(countsByRegion['CIS / 东欧']).toBeGreaterThanOrEqual(7);
    expect(countsByRegion['南美']).toBeGreaterThanOrEqual(5);
    expect(fixedClubs.filter(c => c.region === '中国' && c.tier === 'top')).toEqual([]);
    expect(countsByRegion['蒙古'] ?? 0).toBeGreaterThanOrEqual(2);
    expect(countsByRegion['中国'] ?? 0).toBeGreaterThanOrEqual(4);
  });

  it('has the required top-tier archetype distribution', () => {
    const topClubs = CLUBS.filter((club) => club.tier === 'top' && !club.isRival);
    const counts = topClubs.reduce<Record<string, number>>((acc, club) => {
      if (club.clubArchetype) acc[club.clubArchetype] = (acc[club.clubArchetype] ?? 0) + 1;
      return acc;
    }, {});

    expect(counts['legacy-giant'] ?? 0).toBeGreaterThanOrEqual(3);
    expect(counts['capital-project'] ?? 0).toBeGreaterThanOrEqual(2);
  });
});
