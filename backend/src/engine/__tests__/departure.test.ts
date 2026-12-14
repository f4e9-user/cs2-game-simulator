import { describe, expect, it } from 'vitest';
import type { PendingDeparture } from '../../types.js';
import { applyChoice, applyRetainCoreTeammate, createSession, endActionPhase, initPlayer, respondTeamOffer } from '../gameEngine.js';
import { processTeammateDeparture } from '../choiceWorld.js';
import { recalcPendingDeparture, shouldTriggerPendingDeparture } from '../departure.js';

function setup() {
  const session = createSession(initPlayer({
    name: '离队测试', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
  }), 42);
  session.player.pendingOffer = {
    clubId: 'club-cyber-academy', clubName: '赛博学院', tag: 'CYA',
    tier: 'youth', region: '亚太', monthlySalary: 10,
  };
  session.player = respondTeamOffer(session, true);
  const player = session.player;
  const runtime = session.worldClubs!.runtimeByClubId[player.team!.clubId]!;
  const departure = {
    ...player.pendingDeparture!, baseWindowStartRound: 40, departureRound: 40, lastPressureRound: 39,
  };
  return { session, player, runtime, departure };
}

describe('teammate departure pressure', () => {
  it('lets a player react when a match blocked the named transfer warning', () => {
    const { session, player, departure } = setup();
    player.round = 41;
    player.week = 42;
    player.teamTrust = 30;
    const star = player.roster![0]!;
    star.role = 'IGL';
    star.personality = 'star';
    star.stats.agility = 50;
    player.pendingDeparture = {
      ...departure, slotId: star.id, destTeamName: '星锻战队', rumorShown: true, pressure: 100,
    };
    const effects: string[] = [];
    const warned = processTeammateDeparture(session, session, player, true, effects, () => 0.5);
    expect(warned.player.forceNextEvent).toBe('chain-teammate-transfer-reveal');
    const ready = endActionPhase({ ...session, phase: 'action', player: warned.player }).session;
    expect(ready.currentEvent?.narrative).toContain('星锻战队');
    expect(ready.currentEvent?.narrative).toContain(star.name);
    const response = applyChoice(ready, 'confront-teammate', 50);
    expect(response.result.choiceLabel).toContain(star.name);
    expect(response.result.narrative).toContain(star.name);
    expect(response.session.player.pendingDeparture?.revealed).toBe(true);
    expect(response.session.player.roster![0]!.name).toBe(star.name);
    expect(applyRetainCoreTeammate(response.session).player.pendingDeparture?.retentionAttempted).toBe(true);
  });

  it('reports the actual trust reduction rather than a chemistry loss on a transfer', () => {
    const { session, player, departure } = setup();
    player.round = 41;
    player.teamTrust = 3;
    player.pendingDeparture = { ...departure, revealed: true, pressure: 100 };
    const effects: string[] = [];
    const result = processTeammateDeparture(session, session, player, true, effects, () => 0.5);
    expect(result.player.teamTrust).toBe(0);
    expect(effects.join(' ')).toContain('队伍信任 -3');
    expect(effects.join(' ')).not.toContain('默契 -20');
  });

  it.each([['win', 6], ['deep-run', 4]] as const)(
    'expires %s protection after %i rounds without renewing it',
    (result, duration) => {
      const { session, player, runtime, departure } = setup();
      runtime.recentResults = [{ round: 40, tier: 'b', result, note: 'B 级联赛' }];
      player.teamTrust = 0;
      for (const teammate of player.roster!) teammate.chemistry = 0;
      let pending: PendingDeparture = { ...departure, pressure: 100 };
      for (let round = 41; round <= 40 + duration; round++) {
        player.round = round;
        pending = recalcPendingDeparture(session, player, pending);
        const protectedNow = round < 40 + duration;
        expect(shouldTriggerPendingDeparture(player, pending)).toBe(!protectedNow);
        if (protectedNow) expect(pending.lockedUntilRound).toBe(40 + duration);
        expect(pending.reasonTags?.includes('赛事表现暂时稳住阵容')).toBe(protectedNow);
      }
    },
  );

  it('does not shorten a longer retention lock or mistake the protection end for an exit date', () => {
    const { session, player, runtime, departure } = setup();
    player.round = 41;
    runtime.recentResults = [{ round: 40, tier: 'b', result: 'win', note: 'B 级联赛' }];
    const next = recalcPendingDeparture(session, player, { ...departure, lockedUntilRound: 60 });
    expect(next.lockedUntilRound).toBe(60);
    expect(next.departureRound).toBeGreaterThanOrEqual(60);
  });

  it('refreshes form and result reasons but preserves the source of transfer interest', () => {
    const { session, player, runtime, departure } = setup();
    player.round = 41;
    runtime.currentForm = -30;
    runtime.recentResults = [{ round: 40, tier: 'b', result: 'early-exit', note: '早出局' }];
    const first = recalcPendingDeparture(session, player, {
      ...departure, reasonTags: ['豪门关注', '转会窗口传闻'],
    });
    expect(first.reasonTags).toEqual(expect.arrayContaining(['近期状态低迷', '关键赛事早出局']));
    player.round++;
    runtime.currentForm = 30;
    runtime.recentResults = [{ round: 41, tier: 'b', result: 'deep-run', note: '进入决赛' }];
    const second = recalcPendingDeparture(session, player, first);
    expect(second.reasonTags).toEqual(expect.arrayContaining(['豪门关注', '转会窗口传闻', '近期状态火热', '关键赛事深轮']));
    expect(second.reasonTags).not.toContain('近期状态低迷');
    expect(second.reasonTags).not.toContain('关键赛事早出局');
  });

  it('ignores stale results that would otherwise affect pressure forever on an idle team', () => {
    const { session, player, runtime, departure } = setup();
    player.round = 60;
    const baseline = recalcPendingDeparture(session, player, departure);
    runtime.recentResults = [{ round: 40, tier: 'b', result: 'win', note: '旧赛果' }];
    const stale = recalcPendingDeparture(session, player, departure);
    expect(stale).toEqual(baseline);
    expect(recalcPendingDeparture(session, player, stale)).toEqual(stale);
  });
});
