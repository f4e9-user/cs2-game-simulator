import { describe, expect, it } from 'vitest';
import { ACTIONS } from '../../data/actions.js';
import { buildCareerInsight, buildSessionPayload } from '../insights/index.js';
import type { GameSession, Player } from '../../types.js';

function player(overrides: Partial<Player> = {}): Player {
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
      money: 20,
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
    originRegion: 'CN',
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
    creditScore: 60,
    familyBailoutCount: 0,
    roundCombos: [],
    ...overrides,
  } as Player;
}

function session(overrides: Partial<Player> = {}): GameSession {
  return {
    id: 's1',
    apiToken: 'token',
    player: player(overrides),
    phase: 'action',
    currentEvent: null,
    history: [],
    status: 'active',
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    leaderboard: [],
  };
}

describe('buildCareerInsight', () => {
  const academy = {
    clubId: 'club-school-team', name: '校队', tag: 'SCH', region: '本地',
    tier: 'youth', teamStatus: 'starter', monthlySalary: 10, joinedRound: 4,
  } as const;

  it.each([47, 48])('stops recommending post-retirement draws in Y12 W%i', (week) => {
    const base = session({
      stage: 'pro', fame: 100, year: 12, legacySeasons: 11, week, round: 528 + week - 1,
      team: { ...academy, tier: 'top' },
    });
    const insight = buildCareerInsight(base, 200);
    expect(insight.opportunities).toEqual([]);
    expect(insight.milestones[0]).toMatchObject({ id: 'career-closing', category: 'ending' });
    expect(insight.recommendations[0]?.reason).toContain('首战在退役后');
    expect(insight.calendarBlocks.some((block) => block.year > 12)).toBe(false);
    expect(insight.calendarBlocks.some((block) => ['signup', 'preregister'].includes(block.action ?? ''))).toBe(false);
    expect(insight.calendarBlocks).toContainEqual(expect.objectContaining({
      tournamentId: 'y12-major-02', status: '首战在退役后', action: 'none',
    }));
  });

  it('keeps a first match in the last playable week and its prep advice', () => {
    const base = session({
      stage: 'pro', fame: 100, year: 12, legacySeasons: 11, week: 46, day: 5, round: 573,
      team: { ...academy, tier: 'top' },
    });
    const entry = buildCareerInsight(base, 200);
    expect(entry.opportunities.map((item) => item.tournamentId)).toEqual(['y12-s-main-09']);
    expect(entry.calendarBlocks).toContainEqual(expect.objectContaining({
      tournamentId: 'y12-s-main-09', week: 46, action: 'signup',
    }));
    base.player.week = 47;
    base.player.round = 574;
    base.player.pendingMatch = {
      tournamentId: 'y12-s-main-09', tier: 's-class', name: 'StarSeries', stageIndex: 1, resolveYear: 12, resolveWeek: 48,
    };
    const booked = buildCareerInsight(base, 200);
    expect(booked.recommendations[0]?.title).toBe('下周有比赛');
    expect(booked.calendarBlocks).toContainEqual(expect.objectContaining({ kind: 'match', week: 48, year: 12 }));
  });

  it('warns about a pre-existing post-career draw without changing its results or schedule', () => {
    const base = session({
      stage: 'pro', year: 12, legacySeasons: 11, week: 48, round: 575,
      pendingMatch: {
        tournamentId: 'y12-s-main-10', tier: 's-class', name: 'Pro League', stageIndex: 0, resolveYear: 13, resolveWeek: 1,
      },
    });
    const before = JSON.stringify(base);
    const booked = buildCareerInsight(base);
    expect(booked.recommendations[0]?.reason).toContain('比赛在退役后');
    expect(booked.calendarBlocks).toContainEqual(expect.objectContaining({ kind: 'commitment', status: '比赛在退役后' }));
    expect(JSON.stringify(base)).toBe(before);
  });

  it('plans for the actual booked match and does not suggest signing up again', () => {
    const base = session({
      stage: 'youth', team: academy, week: 23, round: 22,
      pendingMatch: { tournamentId: 'y1-c-04', name: 'Rookie Circuit', tier: 'c', resolveYear: 1, resolveWeek: 24, stageIndex: 0 },
    });
    const booked = buildCareerInsight(base);
    expect(booked.milestones[0]?.nextStep).toMatch(/下周有比赛.*已报名.*Rookie Circuit.*2026年6月11日.*备赛周/);
    expect(booked.recommendations[0]?.title).toBe('下周有比赛');
    expect(booked.opportunities).toEqual([]);
    expect(booked.promotion.ready).toBe(false);
    expect(booked.calendarBlocks).toContainEqual(expect.objectContaining({ kind: 'match', week: 24 }));
    base.player.week = 24;
    base.player.restRounds = 1;
    const injured = buildCareerInsight(base);
    expect(injured.recommendations[0]?.expectedBenefit).toContain('申请退赛');
    expect(injured.recommendations[0]?.actionId).toBeUndefined();
    expect(injured.milestones[0]?.nextStep).toContain('申请退赛');
  });

  it('shows a real pre-registration and a later first match, including next year', () => {
    const base = session({ stage: 'youth', team: academy, week: 52, fame: 2 });
    const insight = buildCareerInsight(base);
    expect(insight.opportunities[0]).toMatchObject({ tournamentId: 'y2-b-03', available: true, week: 5 });
    expect(insight.milestones[0]?.nextStep).toMatch(/预报名.*Open Cup.*2027年1月31日.*2027年2月17日首战/);
    expect(insight.calendarBlocks).toContainEqual(expect.objectContaining({
      tournamentId: 'y2-b-03', week: 5, year: 2, action: 'preregister',
    }));
    base.player.pendingMatch = {
      tournamentId: 'y1-b-13', name: 'Late Cup', tier: 'b', resolveYear: 2, resolveWeek: 1, stageIndex: 1,
    };
    expect(buildCareerInsight(base).milestones[0]?.nextStep).toMatch(/下周有比赛.*2027年1月1日/);
  });

  it('offers an eligible lower-tier event when all promotion entries need a ticket', () => {
    const insight = buildCareerInsight(session({
      stage: 'second', team: { ...academy, tier: 'semi-pro' }, week: 47, fame: 20,
    }), 20);
    expect(insight.opportunities[0]).toMatchObject({ tournamentId: 'y2-b-01', available: true });
    expect(insight.opportunities).toContainEqual(expect.objectContaining({
      tournamentId: 'y2-a-open-01', available: false, status: '缺A级公开预选门票',
    }));
    expect(insight.milestones[0]?.nextStep).toMatch(/Academy League.*决赛.*A级公开预选门票/);
    expect(insight.recommendations[0]?.reason).toBe(insight.milestones[0]?.nextStep);
  });

  it.each([
    [{ stress: 65 }, 'action-meditation'],
    [{ stress: 88, actionPoints: 10 }, undefined],
    [{ tags: ['injury-limited'] }, 'action-rest-day'],
    [{ tags: ['injury-warning'], actionPoints: 15 }, 'action-meditation'],
    [{ volatile: { feel: 0, tilt: 0, fatigue: 71 } }, 'action-rest-day'],
  ] as const)('prioritizes affordable recovery under strain %j', (conditions, expected) => {
    const base = session({ stage: 'youth', team: academy, ...conditions } as Partial<Player>);
    const insight = buildCareerInsight(base);
    expect(insight.recommendations[0]?.actionId).toBe(expected);
    expect(JSON.stringify([insight.recommendations, insight.milestones])).not.toMatch(/系统训练|action-structured-training|网吧打工/);
    base.player.pendingApplication = { clubId: 'club-local-wolves', clubName: '本地狼队', appliedRound: 1, responseRound: 3 };
    expect(buildCareerInsight(base).milestones[0]?.nextStep).not.toContain('系统训练');
  });

  it('does not send a player already choosing the second event back to the action phase', () => {
    const base = session({ stage: 'youth', team: academy, stress: 72, week: 32, actionPoints: 10 });
    base.phase = 'event';
    const insight = buildCareerInsight(base);
    expect(insight.milestones[0]?.nextStep).toContain('先完成');
    expect(JSON.stringify([insight.milestones, insight.recommendations, insight.promotion]))
      .not.toMatch(/推进到事件阶段|行动面板选择|预报名|本周只剩/);
  });

  it('surfaces current club season goal pressure', () => {
    const insight = buildCareerInsight(session({
      team: {
        clubId: 'club-meteor-prime',
        name: 'Meteor Prime',
        tag: 'MTP',
        region: '欧洲',
        tier: 'top',
        monthlySalary: 100,
        joinedRound: 1,
        seasonGoal: {
          id: 'goal-1',
          type: 'reach-s-event',
          label: '打进 S 级赛事',
          season: 1,
          targetTier: 's-class',
          status: 'active',
          progress: 0.25,
          baseline: {
            tierParticipations: {},
            tierChampionships: {},
            vrsScore: 0,
            startYear: 1,
          },
        },
        managementPatience: 25,
        rebuildPressure: 70,
      },
    }));

    expect(insight.seasonGoal?.label).toBe('打进 S 级赛事');
    expect(insight.seasonGoal?.tone).toBe('critical');
    expect(insight.seasonGoal?.rebuildPressure).toBe(70);
  });

  it('explains the rookie route and first-round onboarding', () => {
    const insight = buildCareerInsight(session({ round: 1 }));

    expect(insight.stage.stage).toBe('rookie');
    expect(insight.stage.summary).toContain('直接向青训战队投递简历');
    expect(insight.stage.mainObjective).toContain('不是投递门槛');
    expect(insight.milestones).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'rookie-to-youth', status: 'ready', missing: [] }),
    ]));
    expect(insight.milestones[0]?.progressText).toBe('青训申请资格 1/1');
    expect(insight.milestones[0]?.nextStep).toContain('转会市场');
    expect(insight.milestones[0]?.nextStep).toContain('25 AP');
    expect(insight.recommendations[0]?.reason).toContain('发简历');
    expect(insight.onboarding?.mode).toBe('first_round');
    expect(insight.opportunities[0]?.week).toBeGreaterThanOrEqual(1);
  });

  it.each([
    [75, '系统训练'],
    [15, '冥想静心'],
    [0, '直接推进'],
  ] as const)('uses the pending application and %i remaining AP for the next step', (actionPoints, advice) => {
    const insight = buildCareerInsight(session({
      actionPoints,
      pendingApplication: {
        clubId: 'club-cyber-academy', clubName: '赛博学院', appliedRound: 1, responseRound: 3,
        path: 'youth-score', result: 'reject',
      },
    }));
    expect(insight.milestones[0]).toMatchObject({
      title: '等待战队回信', status: 'in_progress', progressText: expect.stringContaining('赛博学院'),
    });
    expect(insight.recommendations[0]?.reason).toContain('2 周后');
    expect(insight.recommendations[0]?.expectedBenefit).toContain(advice);
    expect(JSON.stringify(insight)).not.toMatch(/申请青训战队|保留 25 AP|拒绝|已被拒/);
    expect(insight.promotion.ready).toBe(true);
  });

  it('tracks the due week, reply, interview and offer independently of promotion requirements', () => {
    const base = session({
      stage: 'second',
      round: 4,
      pendingApplication: {
        clubId: 'club-meteor-prime', clubName: 'Meteor Prime', appliedRound: 1, responseRound: 4,
      },
    });
    expect(buildCareerInsight(base).milestones[0]?.progressText).toContain('已到预计回信时间');
    base.phase = 'event';
    base.currentEvent = { id: 'chain-club-response', type: 'tryout', title: '回信', narrative: '', choices: [] };
    expect(buildCareerInsight(base).recommendations[0]?.title).toBe('查看战队回信');
    base.player.tags = ['interview-pending'];
    expect(buildCareerInsight(base).recommendations[0]?.title).toBe('完成战队面试');
    base.currentEvent = null;
    base.phase = 'action';
    base.player.pendingApplication = null;
    base.player.tags = [];
    base.player.pendingOffer = {
      clubId: 'club-meteor-prime', clubName: 'Meteor Prime', tag: 'MTP',
      tier: 'top', region: '欧洲', monthlySalary: 100,
    };
    const insight = buildCareerInsight(base);
    expect(insight.recommendations[0]?.title).toBe('答复入队邀请');
    expect(insight.milestones[1]?.id).toBe('second-to-pro');
    expect(insight.promotion).toMatchObject({ milestoneId: 'second-to-pro', ready: false });
  });

  it('defers an unaffordable application until next week and does not recommend unavailable actions', () => {
    const insight = buildCareerInsight(session({ actionPoints: 10, stress: 90 }));
    expect(insight.milestones[0]).toMatchObject({ title: '下周再发简历', status: 'in_progress' });
    expect(insight.recommendations[0]?.reason).toContain('10 AP');
    expect(insight.recommendations.some((item) => item.actionId)).toBe(false);
    expect(insight.promotion.ready).toBe(true);
  });

  it.each([3, 5])('guides a rookie with no match history toward a scored application in week %s', (round) => {
    const insight = buildCareerInsight(session({ round }));

    expect(insight.onboarding?.message).toContain('直接');
    expect(insight.onboarding?.message).toContain('评分');
    expect(insight.onboarding?.checklist).not.toContain('补足赛事冠军或 B 级参赛');
    expect(insight.promotion).toMatchObject({ ready: true, missing: [] });
  });

  it('keeps youth applications ready when a rookie has tournament history', () => {
    const insight = buildCareerInsight(session({
      tierParticipations: { c: 2, b: 1 },
      tierChampionships: { b: 1 },
    }));

    expect(insight.milestones).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'rookie-to-youth', status: 'ready', missing: [] }),
    ]));
  });

  it('exposes promotion compatibility without a legacy careerGoal payload', () => {
    const insight = buildCareerInsight(session({
      tierParticipations: { c: 2, b: 1 },
      tierChampionships: { b: 1 },
    }));

    expect(insight.promotion).toMatchObject({
      ready: true,
      currentStage: 'rookie',
      nextStage: 'youth',
      nextStageLabel: '青训',
    });
    expect(insight.compatibility).toMatchObject({
      legacyCareerGoalExposed: false,
      persistenceSafe: true,
    });
    expect(insight).not.toHaveProperty('careerGoal');
  });

  it('keeps second-to-pro promotion locked until fame gate is met', () => {
    const insight = buildCareerInsight(session({
      stage: 'second',
      fame: 12,
      tierParticipations: { a: 3 },
      tierChampionships: { a: 1 },
    }));

    expect(insight.milestones[0]).toMatchObject({
      id: 'second-to-pro',
      status: 'in_progress',
    });
    expect(insight.promotion.ready).toBe(false);
    expect(insight.promotion.missing).toEqual(expect.arrayContaining([
      expect.stringContaining('名气'),
    ]));
  });

  it('builds a response-only session payload without persisting insight or debug fields', () => {
    const savedSession = {
      ...session({
        tierParticipations: { c: 2, b: 1 },
        tierChampionships: { b: 1 },
      }),
      debugTeamIdentity: { player: { scores: [] }, teammates: [], caller: null, star: null },
      debugRole: {} as GameSession['debugRole'],
    } as GameSession;

    const payload = buildSessionPayload(savedSession, { phase: 'action' as const });

    expect(payload.careerInsight.promotion.ready).toBe(true);
    expect(payload).not.toHaveProperty('careerGoal');
    expect(payload).not.toHaveProperty('debugTeamIdentity');
    expect(payload).not.toHaveProperty('debugRole');
    expect(savedSession).not.toHaveProperty('careerInsight');
  });

  it('prevents debug-only fields from being reintroduced through response overrides', () => {
    const savedSession = {
      ...session(),
      debugTeamIdentity: { player: { scores: [] }, teammates: [], caller: null, star: null },
      debugRole: {} as GameSession['debugRole'],
    } as GameSession;

    const payload = buildSessionPayload(savedSession, {
      phase: 'event' as const,
      debugTeamIdentity: { player: { scores: [{ identity: 'caller', score: 99, reasons: [] }] }, teammates: [], caller: null, star: null },
      debugRole: {} as GameSession['debugRole'],
    } as Partial<GameSession>);

    expect(payload.phase).toBe('event');
    expect(payload).not.toHaveProperty('debugTeamIdentity');
    expect(payload).not.toHaveProperty('debugRole');
  });

  it('sorts high stress and high fatigue risks before softer warnings', () => {
    const insight = buildCareerInsight(session({
      stress: 91,
      volatile: { feel: 0, tilt: 0, fatigue: 76 },
      stats: { agility: 3, intelligence: 2, experience: 0, money: 3, mentality: 2, constitution: 2 },
    }));

    expect(insight.risks[0]).toEqual(expect.objectContaining({ id: 'high-stress', severity: 'danger' }));
    expect(insight.risks.map((risk) => risk.id)).toEqual(expect.arrayContaining(['high-fatigue', 'low-money']));
  });

  it('keeps action recommendations short and avoids action-phase advice during events', () => {
    const insight = buildCareerInsight({ ...session({ stress: 88 }), phase: 'event' });

    expect(insight.recommendations.length).toBeLessThanOrEqual(3);
    expect(insight.recommendations[0]?.reason).toContain('事件阶段');
  });

  it('only recommends action ids that exist in the action catalog', () => {
    const actionIds = new Set(ACTIONS.map((action) => action.id));
    const insight = buildCareerInsight(session({
      stats: { agility: 3, intelligence: 2, experience: 0, money: 0, mentality: 2, constitution: 2 },
    }));

    for (const recommendation of insight.recommendations) {
      if (recommendation.actionId) {
        expect(actionIds.has(recommendation.actionId), recommendation.actionId).toBe(true);
      }
    }
  });

  it('exposes calendar blocks for visible tournament opportunities', () => {
    const base = session({
      stage: 'pro',
      year: 5,
      week: 6,
      team: {
        clubId: 'dragon-raiders',
        name: '龙腾电竞',
        tag: 'DRG',
        region: 'CN',
        tier: 'pro',
        monthlySalary: 65,
        joinedRound: 166,
      },
      qualificationSlots: { 'blast-closed': 2 },
      fame: 87,
    });
    base.leaderboard = [{ name: '龙腾电竞', tag: 'DRG', region: 'CN', points: 20, isPlayer: true }];
    const insight = buildCareerInsight(base, 20);

    expect(insight.calendarBlocks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: 'opportunity',
        week: 6,
        title: expect.stringContaining('IEM London'),
        status: expect.stringContaining('缺'),
      }),
      expect.objectContaining({
        kind: 'opportunity',
        week: 7,
        status: '阶段不符',
      }),
      expect.objectContaining({
        kind: 'opportunity',
        week: 12,
        title: expect.stringContaining('BLAST Bounty'),
        status: '可预报名',
        action: 'preregister',
      }),
    ]));
  });

  it('exposes all upcoming tournament blocks, not only current-stage progression goals', () => {
    const base = session({
      stage: 'pro',
      year: 5,
      week: 6,
      team: {
        clubId: 'dragon-raiders',
        name: '龙腾电竞',
        tag: 'DRG',
        region: 'CN',
        tier: 'pro',
        monthlySalary: 65,
        joinedRound: 166,
      },
      fame: 87,
    });
    base.leaderboard = [{ name: '龙腾电竞', tag: 'DRG', region: 'CN', points: 20, isPlayer: true }];

    const insight = buildCareerInsight(base, 20);

    expect(insight.opportunities.every((opportunity) => (
      ['S 级预选', 'S 级正赛', 'Major'].includes(opportunity.tier)
    ))).toBe(true);
    expect(insight.calendarBlocks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: 'opportunity',
        week: 8,
        title: expect.stringContaining('Platform Ladder Cup'),
        status: '阶段不符',
      }),
      expect.objectContaining({
        kind: 'opportunity',
        week: 13,
        title: expect.stringContaining('ESL Challenger League'),
      }),
    ]));
  });

  it('expands a pending match into prep and match calendar blocks', () => {
    const insight = buildCareerInsight(session({
      stage: 'pro',
      year: 5,
      week: 6,
      pendingMatch: {
        tournamentId: 'iem-london-2030-open-qualifier',
        tier: 's-class',
        name: 'iem-london-2030-open-qualifier',
        displayName: 'IEM London 2030 Open Qualifier',
        progressionTier: 's-qualifier',
        entryType: 'open_qualifier',
        resolveYear: 5,
        resolveWeek: 10,
        stageIndex: 0,
        stageLosses: 0,
      },
      tournamentContext: {
        tournamentId: 'iem-london-2030-open-qualifier',
        stageIndex: 0,
        signedUpAtRound: 196,
        signedUpAtYear: 5,
        signedUpAtWeek: 6,
        resolveYear: 5,
        resolveWeek: 10,
        phase: 'signup',
        contextEventQueue: [],
        consumedContextEventIds: [],
        pressureLevel: 2,
        stakesLevel: 3,
      },
    }));

    expect(insight.calendarBlocks).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'commitment', week: 6, status: '已报名' }),
      expect.objectContaining({ kind: 'commitment', week: 7, status: '等待比赛' }),
      expect.objectContaining({ kind: 'commitment', week: 8, status: '等待比赛' }),
      expect.objectContaining({ kind: 'commitment', week: 9, status: '备赛周' }),
      expect.objectContaining({ kind: 'match', week: 10, status: '比赛周' }),
    ]));
  });
});
