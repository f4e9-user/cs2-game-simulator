import { describe, expect, it } from 'vitest';
import { applyAction } from '../action.js';
import { applyHomeAssetAction } from '../housing.js';
import { buildRiskInsights } from '../insights/riskInsight.js';
import { applyForLoan, applyFriendLoan } from '../loan.js';
import { initPlayer } from '../player.js';
import { createSession } from '../session.js';
import { pawnItem } from '../shop.js';
import type { Player } from '../../types.js';

function brokePlayer(): Player {
  const player = initPlayer({
    name: '资金回归',
    traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
    backgroundId: '',
  });
  player.stats.money = 0;
  player.tags = ['broke', 'cash-strapped'];
  player.tagExpiry = { broke: 22, 'cash-strapped': 33 };
  player.consecutiveBrokeRounds = 2;
  player.actionPoints = 100;
  return player;
}

function expectFunded(player: Player) {
  expect(player.stats.money).toBeGreaterThan(0);
  expect(player.tags).not.toContain('broke');
  expect(player.tags).toContain('cash-strapped');
  expect(player.tagExpiry).not.toHaveProperty('broke');
  expect(player.tagExpiry?.['cash-strapped']).toBe(33);
  expect(player.consecutiveBrokeRounds).toBe(2);
}

describe('recovering funds during the action phase', () => {
  it('clears the stale indicator after coaching without changing the original session', () => {
    const session = createSession(brokePlayer(), 1);
    const { player } = applyAction(session, 'action-coaching');
    expectFunded(player);
    expect(session.player.tags).toContain('broke');
    expect(session.player.tagExpiry?.broke).toBe(22);
  });

  it('keeps the indicator while the balance is still zero', () => {
    const { player } = applyAction(createSession(brokePlayer(), 1), 'action-rest-day');
    expect(player.stats.money).toBe(0);
    expect(player.tags).toContain('broke');
    expect(player.tagExpiry?.broke).toBe(22);
    expect(player.consecutiveBrokeRounds).toBe(2);
  });

  it.each(['mortgage', 'sell'] as const)('clears the indicator on a successful %s', (action) => {
    const player = brokePlayer();
    player.housing = { tier: 'owned-home', movedAtRound: 0 };
    expect(applyHomeAssetAction(player, action).success).toBe(true);
    expectFunded(player);
  });

  it.each(['bank', 'friend'])('clears the indicator on a successful %s loan', (source) => {
    const player = brokePlayer();
    player.stage = 'youth';
    const apply = source === 'bank' ? applyForLoan : applyFriendLoan;
    expect(apply(player, 20).success).toBe(true);
    expectFunded(player);
  });

  it('clears the indicator when pawning equipment', () => {
    const player = brokePlayer();
    player.ownedItems = ['ergo-chair'];
    const result = pawnItem(player, 'ergo-chair');
    expect(result.success).toBe(true);
    expectFunded(result.player!);
    expect(player.tagExpiry?.broke).toBe(22);
  });

  it.each([[0, '¥0'], [0.8, '¥800'], [4, '¥4,000']] as const)('shows the exact low balance at %s', (money, balance) => {
    const player = brokePlayer();
    player.stats.money = money;
    const risk = buildRiskInsights(player).find(({ id }) => id === 'low-money');
    expect(risk?.reason).toContain(`当前资金 ${balance}`);
    expect(risk?.severity).toBe(money === 0 ? 'danger' : 'warning');
  });
});
