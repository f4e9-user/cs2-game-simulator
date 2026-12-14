import { describe, expect, it } from 'vitest';
import { economyOf } from '../../../../shared/economy.js';
import type { GameSession, RoundResult, RoundTeamSnapshot } from '../../types.js';
import { careerWorldNews } from '../careerWorldNews.js';
import { createSession, initPlayer } from '../gameEngine.js';
import { worldPlayerToTeammate } from '../npcDevelopment.js';
import { activateClubRuntime } from '../worldClubs.js';

const home = { clubId: 'club-cyber-academy', name: '南方学院', region: '亚太', tier: 'pro', tag: 'SOU' } satisfies RoundTeamSnapshot;
const rival: RoundTeamSnapshot = { clubId: 'club-starforge', name: '北方星火', region: '欧洲', tier: 'top', tag: 'NOR' };

function setup(round = 48): GameSession {
  const s = createSession(initPlayer({
    name: '青岚', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
  }), 17);
  s.player.team = { ...home, monthlySalary: 40, joinedRound: 0, teamStatus: 'starter' };
  s.player.round = round;
  return activateClubRuntime(activateClubRuntime(s, home.clubId, 'fixture'), rival.clubId, 'fixture');
}

function result(s: GameSession, round = s.player.round, success = true): RoundResult {
  return {
    round, playedRound: round, eventId: 'sample-fixture', eventTitle: '测试赛', eventType: 'match',
    teamSnapshot: home, opponentSnapshot: rival, choiceId: 'match-play', choiceLabel: '上场比赛',
    success, roll: 0, dc: 0, narrative: '无关文字', newStats: s.player.stats, statChanges: {},
    stageBefore: 'pro', stageAfter: 'pro', tagsAdded: [], tagsRemoved: [], passiveEffects: [],
    qualificationChanges: [], stressChange: 0, fameChange: 0, feelChange: 0, tiltChange: 0, fatigueChange: 0,
    buffsAdded: [], createdAt: new Date(0).toISOString(),
    matchStats: {
      kills: 16, deaths: 17, assists: 3, headshotRate: 42, rating: 0.97,
      teamScore: success ? 13 : 9, enemyScore: success ? 9 : 13,
    },
  };
}

function rest(s: GameSession): RoundResult {
  return { ...result(s), eventType: 'routine', matchStats: undefined, opponentSnapshot: undefined };
}

describe('career-linked world news', () => {
  it('uses one result per series and the actual week even across a season boundary with a followup', () => {
    const s = setup();
    const rematch = result(s);
    rematch.seriesStepKind = 'final';
    rematch.seriesScore = { player: 2, opponent: 1 };
    const close = rest(s);
    s.history = [
      result(s, 33, false),
      { ...result(s, 45), seriesStepKind: 'map' },
      { ...result(s, 45), seriesStepKind: 'break' },
      { ...result(s, 47), choiceId: 'forfeit-injury' },
      rematch, close,
    ];
    const news = careerWorldNews(s, close);
    expect(news).toHaveLength(1);
    expect(news[0]!.source).toMatchObject({ year: 1, week: 48, clubId: rival.clubId });
    expect(news[0]!.title).toContain('扳回一城');
    expect(news[0]!.narrative).toContain('2026年8月19日');
    expect(news[0]!.narrative).toContain('2 比 1');
    expect(news[0]!.narrative).toContain('1 胜 1 负');
    expect(news[0]!.narrative).not.toContain('13 比 9');
    s.weeklyNews = news;
    expect(careerWorldNews(s, close)).toHaveLength(0);
    s.player.round++;
    expect(careerWorldNews(s, result(s))).toHaveLength(0);
    s.player.round += 7;
    expect(careerWorldNews(s, result(s))).toHaveLength(1);
  });

  it('recognizes a former club by ID, not a text fragment or shared team name', () => {
    const s = setup(54);
    const now = result(s);
    const playedFor = { ...result(s, 5), teamSnapshot: rival, opponentSnapshot: home };
    s.history = [playedFor, now];
    const item = careerWorldNews(s, now)[0]!;
    expect(item.title).toContain('老东家北方星火');
    expect(item.narrative).toContain('2026年2月4日');
    expect(item.source).toMatchObject({ year: 2, week: 2 });
    s.history = [{ ...playedFor, teamSnapshot: { ...rival, clubId: 'unrelated' } }];
    expect(careerWorldNews(s, now)).toEqual([]);
    s.history = [playedFor];
    expect(careerWorldNews(s, { ...now, narrative: rival.name, opponentSnapshot: undefined })).toEqual([]);
    expect(careerWorldNews(s, { ...now, choiceId: 'forfeit-injury' })).toEqual([]);
  });

  it('does not infer a former teammate from a rumor, a concurrent move or an outdated roster', () => {
    const s = setup();
    const club = s.worldClubs!.runtimeByClubId[rival.clubId]!;
    const member = club.fullRoster[0]!;
    const now = result(s);
    member.joinedRound = 27;
    expect(careerWorldNews(s, now)).toHaveLength(0);
    s.transferHistory = [{
      id: '1-transfer-from-player-team', playerId: member.id, type: 'poach', season: 1,
      fromClubId: home.clubId, toClubId: rival.clubId, summary: '已转会',
    }];
    const report = careerWorldNews(s, now)[0]!;
    expect(report.narrative).toContain(member.name);
    expect(report.narrative).toContain(home.name);
    expect(report.narrative).toContain(rival.name);
    member.joinedRound = 47;
    expect(careerWorldNews(s, now)).toHaveLength(0);
    club.fullRoster = club.fullRoster.slice(1);
    expect(careerWorldNews(s, now)).toHaveLength(0);
  });

  it('reports the rotation and starter confirmation with actual appearances', () => {
    const s = setup(4);
    s.player.team!.teamStatus = 'rotation';
    s.history = [result(s, 2), rest(s)];
    const rotation = careerWorldNews(s, rest(s));
    expect(rotation[0]!.narrative).toContain('轮换');
    expect(rotation[0]!.narrative).toContain('出场 1 次');
    s.weeklyNews = rotation;
    s.player.round = 12;
    s.player.team!.teamStatus = 'starter';
    expect(careerWorldNews(s, rest(s))).toHaveLength(0);
    const close = { ...rest(s), passiveEffects: ['队伍定位更新：你已进入首发名单'] };
    expect(careerWorldNews(s, close)[0]!.title).toContain('首发');
  });

  it('introduces an academy newcomer only after they join the actual roster', () => {
    const s = setup(50);
    const club = s.worldClubs!.runtimeByClubId[home.clubId]!;
    const prospect = { ...club.academy![0]!, joinedRound: 48, status: 'starter' as const };
    club.fullRoster = [prospect, ...club.fullRoster.slice(1)];
    expect(careerWorldNews(s, result(s))).toHaveLength(0);
    s.player.roster = [worldPlayerToTeammate(prospect, 50)];
    const item = careerWorldNews(s, result(s))[0]!;
    expect(item.narrative).toContain(prospect.name);
    expect(item.narrative).toContain(prospect.age + ' 岁');
    s.player.round++;
    s.history = [{ ...result(s, 50), opponentSnapshot: undefined }];
    expect(careerWorldNews(s, result(s))).toHaveLength(0);
  });

  it('publishes commercial milestones sparingly and never discloses income', () => {
    const s = setup(50);
    s.player.economy = { ...economyOf(s.player), broadcasts: 4, commercialCount: 1, lastBusiness: 49, latest: '秘密报酬 ¥40,000' };
    s.history = [result(s, 48), rest(s)];
    const report = careerWorldNews(s, rest(s))[0]!;
    expect(report.narrative).toContain('4 次直播复盘、1 次品牌活动');
    expect(report.narrative).toContain(rival.name);
    expect(report.narrative).not.toContain('¥');
    s.player.economy.broadcasts++;
    expect(careerWorldNews(s, rest(s))).toHaveLength(0);
  });

  it('honors a major win from the world feed and ignores it when stale', () => {
    const s = setup();
    s.worldClubs!.tournamentSnapshots = [{
      id: 'major-test', tournamentId: 'major-test', tournamentName: '北海赛', tier: 'major',
      year: 1, signupWeek: 33, resultYear: 1, resultWeek: 42, round: 42, participants: [],
      championClubId: rival.clubId, runnerUpClubId: home.clubId, finalScore: '2:0', createdAt: new Date(0).toISOString(),
    }];
    expect(careerWorldNews(s, result(s))[0]!.narrative).toContain('北海赛');
    expect(careerWorldNews(s, result(s, 48, false))).toHaveLength(0);
    s.player.round = 58;
    expect(careerWorldNews(s, result(s))).toHaveLength(0);
  });

  it('never scans the full archive', () => {
    const s = setup(190);
    const older = result(s, 1);
    Object.defineProperty(older, 'eventType', { get() { throw new Error('read outside news window'); } });
    s.history = [older, ...Array.from({ length: 128 }, (_, i) => ({ ...rest(s), playedRound: i + 3 }))];
    expect(careerWorldNews(s, result(s))).toEqual([]);
  });
});
