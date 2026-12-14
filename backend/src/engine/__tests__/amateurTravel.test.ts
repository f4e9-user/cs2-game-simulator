import { describe, expect, it } from 'vitest';
import { amateurTravelLabel } from '../../../../shared/amateurTravel.js';
import { resolveLifeStory } from '../../../../shared/lifeStory.js';
import { getEventById } from '../../data/events/index.js';
import { getTournament } from '../../data/tournaments.js';
import type { Player } from '../../types.js';
import { chargeAmateurEntry, refundAmateurEntry } from '../amateur.js';
import { createSession, initPlayer } from '../gameEngine.js';
import { processLivingEconomy } from '../housing.js';
import { buildCalendarBlocks } from '../insights/calendarBlocks.js';
import { amateurEntryBlock } from '../tournamentEligibility.js';
import { amateurTravelQuote, pendingAwayTournamentTravelContext } from '../travel.js';
import { addAmateurSquad } from './amateurFixture.js';

function squad(region = '中国') {
  const s = createSession(initPlayer({
    name: '小树', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '', originRegion: region,
  }), 472);
  addAmateurSquad(s);
  return s;
}

function pending(p: Player, id: string) {
  const t = getTournament(id)!;
  p.pendingMatch = { tournamentId: id, name: t.name, tier: t.tier, resolveWeek: p.week, resolveYear: p.year, stageIndex: 0 };
  return t;
}

describe('team travel budgets', () => {
  it('uses a fixed five-player budget for the actual host and duration, with no local hotel or online travel', () => {
    const { player: p } = squad();
    p.lifeStory = resolveLifeStory({ mode: 'career', path: 'custom',
      background: { birthplace: '中国 · 成都', family: '工薪家庭', father: '教师', mother: '教师', parenting: '鼓励多尝试' } }, 7);
    const community = getTournament('y1-c-02')!;
    expect(community.city).toBe('Hangzhou');
    const local = amateurTravelQuote(p, { ...community, city: 'Chengdu' });
    expect(local).toMatchObject({ destination: '成都', kind: 'local', entry: 1, transport: 1, lodging: 0, total: 2 });
    expect(amateurTravelLabel(local)).toContain('当天往返');
    const regional = amateurTravelQuote(p, community);
    expect(regional).toMatchObject({ destination: '杭州', kind: 'regional', entry: 1, transport: 2, nights: 1, lodging: 1, total: 4 });
    expect(amateurTravelQuote(p, getTournament('y1-b-02')!)).toMatchObject({ nights: 2, lodging: 2 });
    const qualifier = amateurTravelQuote(p, getTournament('y1-a-open-01')!);
    expect(qualifier).toMatchObject({ nights: 6, lodging: 6, playoffLodgingCovered: true });
    expect(amateurTravelLabel(qualifier)).toContain('晋级后由主办方续住');
    expect(amateurTravelQuote(squad('欧洲').player, community)).toMatchObject({ kind: 'international', transport: 6, total: 8 });
    const online = pending(p, 'y1-c-01');
    expect(amateurTravelQuote(p, online)).toMatchObject({ kind: 'online', nights: 0, transport: 0, lodging: 0, total: 1 });
    expect(pendingAwayTournamentTravelContext(p)).toBeNull();
  });

  it('blocks underfunded entries in the calendar and charges only once on a later funded registration', () => {
    const s = squad();
    const p = s.player;
    const t = getTournament('y1-c-02')!;
    p.amateur!.funds = 3;
    const preview = () => buildCalendarBlocks(s, []).find(b => b.tournamentId === t.id)!;
    expect(amateurEntryBlock(p, t)).toBe('业余队经费不足');
    expect(preview()).toMatchObject({ action: 'none', status: '业余队经费不足', amateurTravel: { total: 4 } });
    const wallet = p.stats.money;
    pending(p, t.id);
    expect(() => chargeAmateurEntry(p)).toThrow(/经费不足/);
    expect(p.amateur!.funds).toBe(3);
    p.amateur!.funds = 10;
    chargeAmateurEntry(p);
    expect(p.pendingMatch?.amateurTravel?.total).toBe(4);
    expect(p.amateur?.funds).toBe(6);
    expect(p.amateur?.log[0]).toContain('五人往返 ¥2,000，住宿 ¥1,000');
    const reloaded: Player = JSON.parse(JSON.stringify(p));
    reloaded.originRegion = '欧洲';
    chargeAmateurEntry(reloaded);
    expect(reloaded.amateur?.funds).toBe(6);
    expect(refundAmateurEntry(reloaded)).toContain('¥4,000');
    expect(refundAmateurEntry(reloaded)).toBe('');
    expect(reloaded.amateur?.funds).toBe(10);
    expect(reloaded.stats.money).toBe(wallet);
    expect(reloaded.pendingMatch?.amateurTravel).toBeUndefined();
  });

  it('never bills an old all-in ticket again or refunds more than it cost', () => {
    const { player: p } = squad('欧洲');
    pending(p, 'y1-c-02');
    p.pendingMatch!.amateurFeePaid = 1;
    p.amateur!.funds = 9;
    chargeAmateurEntry(p);
    expect(p.amateur?.funds).toBe(9);
    expect(refundAmateurEntry(p)).toContain('¥1,000');
    expect(p.amateur?.funds).toBe(10);
  });

  it('does not bill away accommodation to either a club player or an amateur', () => {
    for (const contracted of [true, false]) {
      const s = squad('欧洲');
      const p = s.player;
      if (contracted) {
        delete p.amateur;
        p.team = { clubId: 'club-iron-wolves', name: '黑砧', tag: 'ANV', region: '欧洲',
          tier: 'semi-pro', monthlySalary: 30, joinedRound: 1 };
        expect(buildCalendarBlocks(s, []).some(b => b.amateurTravel)).toBe(false);
      }
      const before = p.stats.money;
      pending(p, 'y1-c-02');
      chargeAmateurEntry(p);
      expect(p.pendingMatch?.amateurFeePaid).toBe(contracted ? undefined : 8);
      expect(pendingAwayTournamentTravelContext(p)?.distance).toBe('cross-region');
      const effects: string[] = [];
      processLivingEconomy(p, effects, { rng: () => 0.99 });
      expect(p.stats.money).toBe(before);
      expect(p.amateur?.funds).toBe(contracted ? undefined : 2);
      expect(effects.join('')).not.toContain('¥');
    }
    for (const id of ['tournament-context-travel-hotel-noise', 'tournament-context-travel-temp-training-room']) {
      for (const option of getEventById(id)!.choices) {
        expect(option.success?.resourceDelta?.money).toBeUndefined();
        expect(option.failure?.resourceDelta?.money).toBeUndefined();
      }
    }
  });
});
