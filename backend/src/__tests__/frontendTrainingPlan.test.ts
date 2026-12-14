import { describe, expect, it } from 'vitest';
import { planBlock } from '../../../frontend/src/lib/trainingPlan';
import { RULES_META } from '../engine/constants.js';
import { initPlayer } from '../engine/player.js';
import { createSession } from '../engine/gameEngine.js';
import { generateTeamOffer } from '../engine/club.js';
import { addAmateurSquad } from '../engine/__tests__/amateurFixture.js';

describe('weekly training queue', () => {
  it('allows practice while an offer has to wait for a booked amateur tournament', () => {
    const p = initPlayer({ name: '秋风', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '' });
    const s = createSession(p, 567);
    addAmateurSquad(s);
    s.player.pendingOffer = generateTeamOffer('club-china-lights', s);
    const reason = () => planBlock(s.player, 'action-structured-training', RULES_META.insightRisk);
    expect(reason()).toContain('待处理');
    s.player.pendingMatch = { tournamentId: 'y1-b-01', name: '联赛', tier: 'b', resolveYear: p.year,
      resolveWeek: p.week + 1, stageIndex: 0 };
    expect(reason()).toBe('');
    s.player.pendingMatch.resolveWeek = p.week;
    expect(reason()).toContain('比赛');
    s.player.pendingMatch = null;
    expect(reason()).toContain('待处理');
  });
  it('checks the latest player before each step, allowing recovery while stressed', () => {
    const p = initPlayer({ name: '南风', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '' });
    const reason = (id = 'action-structured-training') => planBlock(p, id, RULES_META.insightRisk);
    expect(reason()).toBe('');
    p.stress = RULES_META.insightRisk.mediumStress;
    expect(reason()).toContain('压力');
    expect(reason('action-vacation')).toBe('');
    p.restRounds = 1;
    expect(reason('action-vacation')).toContain('休养');
    p.restRounds = 0;
    p.stress = 0;
    p.actionPoints = 10;
    expect(reason()).toContain('不足');
    p.actionPoints = 100;
    p.pendingMatch = {
      tournamentId: 'y1-b-01',
      name: '联赛',
      tier: 'b',
      resolveYear: p.year,
      resolveWeek: p.week,
      stageIndex: 0,
    };
    expect(reason()).toContain('比赛');
  });
});
