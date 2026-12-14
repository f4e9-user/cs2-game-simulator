import { describe, expect, it } from 'vitest';
import { buildCareerReview } from '../../../frontend/src/lib/careerReview';
import { departureStatus, formatTag } from '../../../frontend/src/lib/format';
import { openingStatValue } from '../../../frontend/src/lib/openingStats';
import { getEventById, getEventRegistry } from '../data/events/index.js';
import { SKIN_EVENTS } from '../data/events/skins.js';
import { getTrait } from '../data/traits.js';
import { pickEvent, toPublicEvent } from '../engine/events.js';
import {
  applyAction, applyChoice, applyClubRequest, createSession, generateTeamOffer, initPlayer, processLivingEconomy, respondTeamOffer,
} from '../engine/gameEngine.js';
import { resolveChoice } from '../engine/resolver.js';

const traitIds = ['procrastinator', 'gambler', 'scapegoat'];
const stats = { intelligence: 3, agility: 5, mentality: 4, constitution: 2, experience: 0, money: 0 };
const makePlayer = () => initPlayer({ name: '青柠', traitIds, backgroundId: '', stats });

function onlyCandidate(id: string) {
  return {
    player: makePlayer(), recentEventIds: [], rng: () => 0,
    excludedEventIds: getEventRegistry().getAll().map((e) => e.id).filter((other) => other !== id),
  };
}

describe('career playthrough regressions', () => {
  it('previews mixed positive and negative traits exactly as saved', () => {
    const player = makePlayer();
    const traits = traitIds.map((id) => getTrait(id)!);
    for (const key of ['intelligence', 'agility', 'mentality', 'constitution', 'experience'] as const) {
      expect(openingStatValue(stats, traits, key, 20)).toBe(player.stats[key]);
    }
    expect(player.stats.mentality).toBe(3);
  });

  it('names all opening debuffs in the profile and final review', () => {
    for (const tag of ['opening-physical-debt', 'opening-mental-scar', 'opening-tactical-gap', 'opening-mechanical-gap']) {
      expect(formatTag(tag)).not.toBe(tag);
    }
  });

  it('separates voluntary retirement with low stamina from a career-ending injury', () => {
    const player = { ...makePlayer(), tournamentParticipations: 1 };
    const voluntary = buildCareerReview(player, 'voluntary_retirement');
    expect(voluntary.title).not.toContain('伤');
    expect(voluntary.summary).toContain('参加了 1 次赛事，尚未夺冠');
    expect(buildCareerReview(player, 'injury_ended_career').title).toContain('因伤');
  });

  it('clears the old rejection when a new application is accepted for review', () => {
    const session = createSession({ ...makePlayer(), tags: ['club-rejected-notify'] }, 1);
    const player = applyClubRequest(session, 'club-school-team');
    expect(player.tags).not.toContain('club-rejected-notify');
    expect(player.tags).toContain('applying');
  });

  it.each([
    ['club-regional-youth', '打进 A 级主赛'],
    ['club-local-wolves', '保住当前级别'],
    ['club-school-team', '培养新人'],
  ])('previews the same goal as the signed contract for %s', (clubId, label) => {
    const session = createSession(makePlayer(), 5);
    const offer = generateTeamOffer(clubId, session);
    session.player.pendingOffer = offer;
    const signed = respondTeamOffer(session, true);
    expect(offer.seasonGoalPreview).toBe(`赛季目标：${label}`);
    expect(signed.team?.seasonGoal?.label).toBe(label);
    expect(signed.team?.monthlySalary).toBe(offer.monthlySalary);
  });

  it('shows actual housing recovery after clamping and omits zero changes', () => {
    const player = makePlayer();
    player.housing = { tier: 'standard-apartment', movedAtRound: 0 };
    player.volatile = { feel: 0, tilt: 0, fatigue: 1 };
    const effects: string[] = [];
    processLivingEconomy(player, effects, { rng: () => 0.99 });
    expect(effects).toContain('住宿恢复：疲劳 -1');
    expect(effects.join(' ')).not.toContain('-0');
  });

  it('avoids consecutive skin scams in the same week', () => {
    const id = 'skin-scam-fake-steam-support';
    const context = onlyCandidate(id);
    expect(pickEvent(context)?.id).toBe(id);
    expect(pickEvent({ ...context, roundPlan: {
      archetype: 'money', targetCount: 2, servedCount: 1,
      servedEventIds: ['skin-scam-discord-giveaway'], hardDecisionCap: 1, servedHardDecisions: 0,
    } })).toBeNull();
  });

  it('requires a real post-match loss before mentioning losing the last match', () => {
    const id = 'skin-gamble-tilt-cases';
    const context = onlyCandidate(id);
    expect(pickEvent(context)).toBeNull();
    context.player.tournamentContext = {
      tournamentId: 'y1-c-02', stageIndex: 0, signedUpAtRound: 1, signedUpAtYear: 1, signedUpAtWeek: 2,
      resolveYear: 1, resolveWeek: 6, phase: 'post-match', contextEventQueue: [], consumedContextEventIds: [],
      pressureLevel: 0, stakesLevel: 0, lastMatchResult: {
        won: false, isFinalStage: false, teamScore: 8, enemyScore: 13,
        kills: 9, deaths: 11, assists: 3, rating: 0.63, headshotRate: 0.4,
      },
    };
    expect(pickEvent(context)?.id).toBe(id);
    context.player.tournamentContext.lastMatchResult!.won = true;
    expect(pickEvent(context)).toBeNull();
  });

  const trades = SKIN_EVENTS.filter((event) => event.id.startsWith('skin-market-') ||
    ['skin-gamble-market-night', 'skin-gamble-flip-for-dream-knife'].includes(event.id));
  it.each(trades)('can decline $id without a dice roll or loss of money', (event) => {
    const player = makePlayer();
    player.stats.money = 17;
    const choice = event.choices.find((item) => item.id === 'skip-trade')!;
    const result = resolveChoice({ player, event, choice, traits: [], rng: () => { throw new Error('unexpected roll'); } });
    expect(result.nextStats.money).toBe(17);
    expect(result.naturalRoll).toBe(0);
    for (const risk of event.choices.filter((item) => item.id !== choice.id)) {
      expect(risk.description).toContain(Math.abs(risk.failure.resourceDelta!.money!) + 'K');
    }
  });

  const offers = SKIN_EVENTS.filter((event) => event.id.startsWith('skin-scam-') ||
    /^skin-gamble-.*-cases$/.test(event.id) ||
    ['skin-gray-money-group', 'skin-gray-fire-sale', 'skin-gray-boost-托管'].includes(event.id));
  it.each(offers)('can walk away from $id with the same balance and no reward', (event) => {
    const player = makePlayer();
    player.stats.money = 25;
    const choice = event.choices.find((item) => item.check.automatic)!;
    const result = resolveChoice({ player, event, choice, traits: [], rng: () => { throw new Error('unexpected roll'); } });
    expect(result.nextStats.money).toBe(25);
    expect(result.naturalRoll).toBe(0);
    expect(result.chosenOutcome).toEqual({ narrative: expect.any(String) });
    for (const risk of event.choices) {
      const cost = risk.failure.resourceDelta?.money;
      if (cost && cost < 0) expect(risk.description).toContain(Math.abs(cost) + 'K');
    }
  });

  it('only offers the AWP role conflict if two players actually want the same role', () => {
    const context = onlyCandidate('team-role-clash');
    const session = createSession(context.player, 5);
    session.player.pendingOffer = generateTeamOffer('club-school-team', session);
    const player = respondTeamOffer(session, true);
    player.round = 16;
    player.week = 17;
    player.roster![0]!.role = 'AWPer';
    player.activeRole = 'Support';
    player.preferredRole = 'IGL';
    expect(pickEvent({ ...context, player })).toBeNull();
    player.preferredRole = 'AWPer';
    expect(pickEvent({ ...context, player })?.id).toBe('team-role-clash');
    player.roster = player.roster!.filter((item) => item.role !== 'AWPer');
    expect(pickEvent({ ...context, player })).toBeNull();
  });

  it('makes the week after a successful doctor visit a real recovery week', () => {
    const player = makePlayer();
    player.stats.money = 30;
    const session = createSession({ ...player, week: 16, round: 15 }, 551);
    session.phase = 'event';
    session.currentEvent = toPublicEvent(getEventById('life-wrist-pain')!);
    const visit = applyChoice(session, 'see-doctor', 100);
    expect(visit.result.success).toBe(true);
    expect(visit.session.player.week).toBe(17);
    expect(visit.session.player.restRounds).toBe(1);
    expect(visit.result.passiveEffects).toContain('本次休养已记录，之后还需休养 1 周');
    expect(() => applyAction(visit.session, 'action-structured-training')).toThrow(/休养/);
    visit.session.phase = 'event';
    visit.session.currentEvent = toPublicEvent(getEventById('rest-physio-rookie')!);
    const rest = applyChoice(visit.session, 'full-rest');
    expect(rest.session.player.restRounds).toBe(0);
    expect(rest.session.player.tags).not.toContain('forced-rest');
    expect(() => applyAction(rest.session, 'action-structured-training')).not.toThrow();
  });

  it('shows the departure window and pressure without promising a departure date', () => {
    const player = makePlayer();
    player.round = 35;
    player.pendingDeparture = {
      slotId: 'slot-1', destTeamName: '其他队', rumorShown: true, revealed: false, earlyRecruit: false,
      departureRound: 36, pressure: 28, pressureThreshold: 100, baseWindowStartRound: 36,
    };
    expect(departureStatus(player)).toBe('2026年9月10日 开始评估');
    player.round++;
    expect(departureStatus(player)).toBe('未达到离队条件');
    player.pendingDeparture.pressure = 100;
    player.pendingDeparture.lockedUntilRound = 39;
    expect(departureStatus(player)).toBe('阵容保护至 2026年9月30日');
    player.round = 39;
    expect(departureStatus(player)).toBe('离队风险高');
    expect(formatTag('role-crystallize-cd')).toBe('位置评估冷却');
  });
});
