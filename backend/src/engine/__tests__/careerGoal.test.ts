import { describe, expect, it } from 'vitest';
import { buildYearTournaments } from '../../data/tournaments.js';
import { buildCareerGoal, visibleOpportunities } from '../careerGoal.js';
import type { Player } from '../../types.js';

function player(overrides: Partial<Player>): Player {
  return {
    name: 'tester',
    stress: 0,
    fame: 0,
    restRounds: 0,
    stressMaxRounds: 0,
    year: 1,
    week: 1,
    stats: {
      agility: 3,
      intelligence: 2,
      experience: 0,
      money: 0,
      mentality: 2,
      constitution: 2,
    },
    volatile: { feel: 0, tilt: 0, fatigue: 0 },
    feelCap: 3,
    peripheralTier: 0,
    buffs: [],
    growthSpent: 0,
    traits: [],
    backgroundId: '',
    stage: 'rookie',
    round: 1,
    tags: [],
    tagExpiry: {},
    rivals: [],
    tournamentParticipations: 0,
    tournamentChampionships: 0,
    tierParticipations: {},
    tierChampionships: {},
    promotionPending: null,
    promotionCooldown: 0,
    pendingOffer: null,
    ownedItems: [],
    loans: [],
    salaryTracker: null,
    pawnedItemIds: [],
    roster: null,
    preferredRole: null,
    activeRole: null,
    roleCrystallized: false,
    activeRoleRounds: 0,
    roleTransition: null,
    teamTrust: 50,
    pendingMatch: null,
    actionPoints: 100,
    shopCooldowns: {},
    weeklyShopPurchases: {},
    weeklyTeamActions: {},
    team: null,
    pendingApplication: null,
    qualificationSlots: {},
    teamQualificationSlots: {},
    consecutiveLosses: 0,
    everHadTeam: false,
    contractRenewals: 0,
    forceNextEvent: null,
    forceMatchResult: null,
    bailoutCooldown: 0,
    teamBailoutCooldown: 0,
    consecutiveBrokeRounds: 0,
    roundCombos: [],
    ...overrides,
  } as Player;
}

describe('buildCareerGoal', () => {
  it('limits stage waivers to the actual signup window and uses the correct year for next season', () => {
    const team = {
      clubId: 'club-school-team', name: '校队', tag: 'SCH', region: '本地', tier: 'youth',
      monthlySalary: 10, joinedRound: 4, teamStatus: 'starter',
    } as const;
    const goal = buildCareerGoal(player({
      year: 1, week: 52, stage: 'youth', fame: 10, team, qualificationSlots: { 'b-seed': 2 },
    }));
    expect(goal.opportunities.length).toBeGreaterThan(0);
    expect(goal.opportunities.every((event) => event.year === 2 && event.week <= 12)).toBe(true);
    expect(goal.opportunities.map((event) => event.week)).toEqual([2, 3, 5, 7, 9, 12]);
  });

  it('keeps an actionable lower division when the only eligible target is just outside the calendar', () => {
    const goal = buildCareerGoal(player({ stage: 'youth', week: 16, fame: 0,
      team: { clubId: 'club-school-team', name: '校队', tag: 'SCH', region: '本地', tier: 'youth',
        monthlySalary: 10, joinedRound: 4, teamStatus: 'starter' } }));
    expect(goal.opportunities).toContainEqual(expect.objectContaining({
      tournamentId: 'y1-c-04', week: 22, alternative: true, available: true,
    }));
    expect(goal.opportunities).toContainEqual(expect.objectContaining({ tournamentId: 'y1-b-11', offset: 12 }));
  });

  it('offers rookie youth applications without requiring match history and keeps upcoming open events', () => {
    const goal = buildCareerGoal(player({
      stage: 'rookie',
      week: 6,
      tierParticipations: { b: 1 },
      tierChampionships: {},
    }));

    expect(goal.stageLabel).toBe('路人新人');
    expect(goal.nextStageLabel).toBe('青训');
    expect(goal.goals).toEqual([
      expect.objectContaining({ id: 'youth-application', current: 1, target: 1, completed: true }),
    ]);
    expect(goal.summary).toContain('赛事履历和特质会影响申请评分');
    expect(goal.opportunities[0]?.week).toBeGreaterThanOrEqual(6);
  });

  it('marks rookie youth application eligibility ready under scored application rules', () => {
    const goal = buildCareerGoal(player({
      stage: 'rookie',
      tierParticipations: {},
      tierChampionships: {},
      traits: [],
    }));

    expect(goal.goals).toEqual([
      expect.objectContaining({ id: 'youth-application', completed: true }),
    ]);
  });

  it('uses tournament gates for youth and second stages', () => {
    const youthGoal = buildCareerGoal(player({
      stage: 'youth',
      tierParticipations: { b: 2 },
      tierChampionships: { b: 1 },
    }));
    const secondGoal = buildCareerGoal(player({
      stage: 'second',
      tierParticipations: { a: 3 },
      tierChampionships: { a: 0 },
    }));

    expect(youthGoal.nextStageLabel).toBe('半职业');
    expect(youthGoal.goals).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'B 级赛事参赛', current: 2, target: 3 }),
      expect.objectContaining({ label: 'B 级赛事冠军', current: 1, target: 1, completed: true }),
    ]));
    expect(secondGoal.nextStageLabel).toBe('职业');
    expect(secondGoal.goals).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'A 级赛事参赛', current: 3, target: 3, completed: true }),
      expect.objectContaining({ label: 'A 级赛事冠军', current: 0, target: 1, completed: false }),
    ]));
  });

  it('includes the fame gate for second to pro promotion goals', () => {
    const goal = buildCareerGoal(player({
      stage: 'second',
      fame: 12,
      tierParticipations: { a: 3 },
      tierChampionships: { a: 1 },
    }));

    expect(goal.goals).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'fame', label: '名气', current: 12, target: 25, completed: false }),
    ]));
  });

  it('shows top career goals for pro stage', () => {
    const goal = buildCareerGoal(player({
      stage: 'pro',
      fame: 42,
      tierParticipations: { 's-main': 2, major: 1 },
      tierChampionships: { major: 1 },
    }));

    expect(goal.nextStageLabel).toBeUndefined();
    expect(goal.goals).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 's-participations', current: 3, target: 4 }),
      expect.objectContaining({ id: 's-championships', current: 1, target: 1, completed: true }),
      expect.objectContaining({ id: 'fame', current: 42, target: 60 }),
    ]));
  });

  it.each(['semi-pro', 'youth'] as const)('offers a playable cross-year schedule for a pro on a %s team with zero VRS', (tier) => {
    const goal = buildCareerGoal(player({
      stage: 'pro', fame: 100, year: 9, week: 52,
      team: {
        clubId: 'club-sea-reach', name: '测试战队', tag: 'TST', region: 'CN',
        tier, monthlySalary: 20, joinedRound: 100, teamStatus: 'starter',
      },
    }), 0);
    expect(goal.stage).toBe('pro');
    expect(goal.summary).toContain('B 级赛事');
    expect(visibleOpportunities(goal)[0]).toMatchObject({
      tournamentId: 'y10-b-01', year: 10, week: 2, offset: 2, available: true, alternative: true,
    });
    expect(goal.goals.some((item) => item.id === 's-championships')).toBe(true);
  });

  it('marks gated A-tier opportunities unavailable without the required ticket', () => {
    const blockedGoal = buildCareerGoal(player({
      stage: 'second',
      week: 22,
      fame: 20,
      team: {
        clubId: 'semi-pro-test',
        name: '二线测试队',
        tag: 'SPT',
        region: 'CN',
        tier: 'semi-pro',
        monthlySalary: 20,
        joinedRound: 1,
        teamStatus: 'starter',
      },
    }), 20);

    expect(blockedGoal.opportunities).toEqual(expect.arrayContaining([
      expect.objectContaining({
        week: 22,
        tier: 'A 级赛事',
        available: false,
        status: '缺A级公开预选门票',
      }),
    ]));
  });

  it('shows A-tier opportunities for a second-tier team with the required ticket', () => {
    const ticketGoal = buildCareerGoal(player({
      stage: 'second',
      week: 22,
      day: 5,
      fame: 20,
      team: {
        clubId: 'semi-pro-test',
        name: '二线测试队',
        tag: 'SPT',
        region: 'CN',
        tier: 'semi-pro',
        monthlySalary: 20,
        joinedRound: 1,
        teamStatus: 'starter',
      },
      qualificationSlots: { 'a-open': 1 },
    }), 20);

    expect(ticketGoal.opportunities).toEqual(expect.arrayContaining([
      expect.objectContaining({ week: 22, tier: 'A 级赛事', available: true, status: '可报名' }),
    ]));
  });

  it('shows all target opportunities in the next twelve weeks', () => {
    const goal = buildCareerGoal(player({
      stage: 'second',
      week: 21,
      fame: 30,
      team: {
        clubId: 'semi-pro-test',
        name: '二线测试队',
        tag: 'SPT',
        region: 'CN',
        tier: 'semi-pro',
        monthlySalary: 20,
        joinedRound: 1,
        teamStatus: 'starter',
      },
      qualificationSlots: { 'a-open': 1, 'a-main': 1 },
    }), 30);

    expect(goal.opportunities.map((opportunity) => opportunity.week)).toEqual([22, 25, 27, 29, 30, 33]);
  });

  it('includes additional A-tier open qualifiers in early second-stage planning', () => {
    const goal = buildCareerGoal(player({
      stage: 'second',
      week: 6,
      fame: 20,
      team: {
        clubId: 'semi-pro-test',
        name: '二线测试队',
        tag: 'SPT',
        region: 'CN',
        tier: 'semi-pro',
        monthlySalary: 20,
        joinedRound: 1,
        teamStatus: 'starter',
      },
      qualificationSlots: { 'a-open': 1 },
    }), 20);

    expect(goal.opportunities.map((opportunity) => opportunity.week)).toEqual([8, 11, 13, 15, 16]);
    expect(goal.opportunities.filter((opportunity) => opportunity.name.includes('Open Qualifier')).length)
      .toBeGreaterThanOrEqual(2);
  });

  it('does not lock youth and second B-tier A-open tickets behind championships only', () => {
    const bMainEvents = buildYearTournaments(1).filter((tournament) => (
      tournament.tier === 'b'
      && tournament.stages.includes('youth')
      && tournament.stages.includes('second')
      && tournament.teamRequirement === 'youth'
      && tournament.qualificationMilestones?.some((milestone) => (
        milestone.rewards.some((reward) => reward.slot === 'a-open')
      ))
    ));

    expect(bMainEvents.length).toBeGreaterThanOrEqual(8);
    for (const tournament of bMainEvents) {
      expect(tournament.qualificationMilestones).toEqual(expect.arrayContaining([
        expect.objectContaining({
          stageIndex: 0,
          label: '晋级决赛',
          rewards: expect.arrayContaining([expect.objectContaining({ slot: 'a-open' })]),
        }),
      ]));
    }
  });

  it('adds a direction hint from the current club profile', () => {
    const goal = buildCareerGoal(player({
      stage: 'youth',
      team: {
        clubId: 'club-cyber-academy',
        name: '赛博学院',
        tag: 'CYA',
        region: '亚太',
        tier: 'youth',
        monthlySalary: 10,
        joinedRound: 1,
        teamStatus: 'trial',
        teamStatusUntilRound: 9,
      },
    }));

    expect(goal.teamHint).toContain('战术体系晋级');
    expect(goal.teamHint).toContain('试训期');
  });
});
