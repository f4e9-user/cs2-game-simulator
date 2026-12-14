import { describe, expect, it } from 'vitest';
import {
  academyAffiliation,
  applicationBlockReason,
  clubCanApply,
  filterClubMarket,
  getMarketNeedLabel,
  getMarketStatus,
  marketHint,
  marketOptions,
  matchesMarketNeed,
  pendingApplicationText,
} from '../../../frontend/src/lib/clubApplication';
import { CLUBS } from '../data/clubs.js';
import type { ClubApplicationSummary, Stage } from '../../../frontend/src/lib/types';

describe('frontend club application eligibility', () => {
  it.each([
    { traits: [], tierParticipations: {}, tierChampionships: {} },
    { traits: [], tierParticipations: { c: 1 }, tierChampionships: {} },
    { traits: ['aim-god'], tierParticipations: {}, tierChampionships: {} },
    { traits: [], tierParticipations: { c: 2, b: 1 }, tierChampionships: { c: 1 } },
  ])('allows a rookie youth application regardless of resume: %j', (resume) => {
    const rookie = { stage: 'rookie' as const, fame: 0, ...resume };

    expect(clubCanApply(rookie, { requiredStage: 'youth' })).toEqual({ eligible: true, reason: null });
  });

  it('still enforces youth clubs’ fame requirement for rookies', () => {
    const club = { requiredStage: 'youth' as const, requiredFame: 10 };

    expect(clubCanApply({ stage: 'rookie', fame: 9 }, club)).toEqual({
      eligible: false,
      reason: '声望需达到 10',
    });
    expect(clubCanApply({ stage: 'rookie', fame: 10 }, club).eligible).toBe(true);
  });

  it.each<[Stage, Stage, boolean]>([
    ['rookie', 'second', false],
    ['rookie', 'pro', false],
    ['youth', 'second', false],
    ['second', 'pro', false],
    ['youth', 'youth', true],
    ['second', 'youth', true],
    ['pro', 'second', true],
  ])('preserves the stage gate for %s applying to %s', (stage, requiredStage, eligible) => {
    expect(clubCanApply({ stage, fame: 100 }, { requiredStage }).eligible).toBe(eligible);
  });
});

describe('transfer market', () => {
  const rookie = {
    stage: 'rookie' as const,
    fame: 0,
    preferredRole: null,
    activeRole: null,
    team: null,
    pendingApplication: null,
    pendingOffer: null,
    pendingMatch: null,
    restRounds: 0,
    tags: [],
    actionPoints: 100,
  };
  const local = CLUBS.find((club) => club.id === 'club-local-wolves')!;
  const popular: ClubApplicationSummary = {
    ...CLUBS.find((club) => club.id === 'club-iron-wolves')!,
    runtimeSummary: {
      rosterStyle: 'tactical',
      currentForm: 35,
      rosterStability: 45,
      internalChemistry: 30,
      clubTrust: 75,
      needs: ['Support 位', 'caller 身份'],
      storylines: [],
      hint: '近期状态火热 · 磨合吃紧 · 正在寻找Support 位 / caller 身份',
    },
  };

  it('puts eligible teams ahead of hotter or better paid gated clubs only in recommendation mode', () => {
    const clubs = [popular, local, { ...popular, id: 'fame', requiredStage: 'youth' as const, requiredFame: 1 }];
    const entries = filterClubMarket(clubs, rookie, {});
    expect(entries[0]?.club.id).toBe(local.id);
    expect(entries.slice(1).every((item) => !item.recommended)).toBe(true);
    for (const sort of ['salary-desc', 'tier-desc'] as const) {
      expect(filterClubMarket(clubs, rookie, { sort }).at(-1)?.club.id).toBe(local.id);
    }
    expect(filterClubMarket(clubs, rookie, { sort: 'salary-asc' })[0]?.club.id).toBe(local.id);
  });

  it.each([
    [-25, 'cold'], [-24, 'stable'], [0, 'stable'], [24, 'stable'], [25, 'hot'],
  ] as const)('classifies signed form %i as %s', (currentForm, status) => {
    expect(getMarketStatus({ currentForm })).toBe(status);
  });

  it('offers only real regions, keeps local and Eastern European spellings, and excludes rival placeholders', () => {
    const options = marketOptions(CLUBS, local.id);
    expect(options.regions).toContain('本地');
    expect(options.regions).toContain('CIS / 东欧');
    expect(options.regions).not.toContain('???');
    expect(options.listed.some((club) => club.id === local.id)).toBe(false);
    for (const region of options.regions) {
      const results = filterClubMarket(options.listed, rookie, { regions: [region] });
      expect(results.length).toBeGreaterThan(0);
      expect(results.every(({ club }) => club.region === region)).toBe(true);
    }
  });

  it('normalizes role and identity suffixes for filtering, matching and display', () => {
    const options = marketOptions([local, popular]);
    expect(options.needs).toEqual(['Support', 'caller']);
    for (const need of options.needs) {
      expect(filterClubMarket(options.listed, rookie, { needs: [need] }).map(({ club }) => club.id)).toEqual([popular.id]);
    }
    for (const search of ['辅助', '指挥', 'support', 'CALLER']) {
      expect(filterClubMarket(options.listed, rookie, { search }).map(({ club }) => club.id)).toEqual([popular.id]);
    }
    expect(matchesMarketNeed({ ...rookie, visibleTeamIdentity: 'star-caller' }, 'caller 身份')).toBe(true);
    expect(matchesMarketNeed({ ...rookie, activeRole: 'Support' }, 'Support 位')).toBe(true);
    expect(getMarketNeedLabel('star 身份')).toBe('核心火力');
    expect(marketHint(popular.runtimeSummary!)).toBe('战术体系 · 磨合吃紧');
  });

  it('keeps the sent resume visible until a response without leaking the application result', () => {
    const pending = {
      ...rookie,
      pendingApplication: {
        clubId: local.id, clubName: local.name, appliedRound: 2, responseRound: 5, result: 'reject' as const,
      },
      round: 3,
      actionPoints: 0,
    };
    const other = { ...local, id: 'another', baseSalary: 50 };
    const entries = filterClubMarket([other, local], pending, {});
    expect(pendingApplicationText(pending)).toBe(`已向${local.name}投递简历，预计 2026年2月5日 收到回复。`);
    expect(pendingApplicationText({
      ...pending, legacySeasons: 1, round: 48, pendingApplication: { ...pending.pendingApplication, responseRound: 49 },
    })).toContain('2027年1月8日');
    expect(pendingApplicationText({ ...pending, round: 5 })).toContain('战队事件');
    expect(entries[0]?.applied).toBe(true);
    expect(applicationBlockReason(pending, entries[0]!, true)).toBe('已投递，等待回复');
    expect(applicationBlockReason(pending, entries[1]!, true)).toBe('已有申请待回复');
  });

  it('links parent and academy by current club name and never guesses a missing team', () => {
    const clubs = new Map([['club-zenith-legacy', '新一队'], ['club-golden-grain', '新青训']]);
    const currentName = (id: string) => clubs.get(id);
    expect(academyAffiliation('club-zenith-legacy', currentName)).toBe('直属青训 · 新青训');
    expect(academyAffiliation('club-golden-grain', currentName)).toBe('所属主队 · 新一队');
    clubs.clear();
    expect(academyAffiliation('club-golden-grain', currentName)).toBeUndefined();
  });

  it('matches the application gates of the server', () => {
    const entry = filterClubMarket([local], rookie, {})[0]!;
    expect(applicationBlockReason(rookie, entry, true)).toBeNull();
    expect(applicationBlockReason({ ...rookie, tags: ['transfer-ban'] }, entry, true)).toContain('禁令');
    expect(applicationBlockReason({ ...rookie, actionPoints: 24 }, entry, true)).toBe('AP 不足');
    expect(applicationBlockReason({ ...rookie, restRounds: 1 }, entry, false)).toBe('休养中');
    expect(applicationBlockReason(rookie, entry, false)).toBe('行动阶段可投递');
  });
});
