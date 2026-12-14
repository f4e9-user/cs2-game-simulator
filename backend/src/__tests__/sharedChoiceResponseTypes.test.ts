import { describe, expect, expectTypeOf, it } from 'vitest';
import type * as Browser from '../../../frontend/src/lib/types';
import type * as Shared from '../../../shared/types';
import type { CareerInsight } from '../engine/insights/types.js';
import { buildSessionPayload } from '../engine/insights/index.js';
import { applyChoice, createSession, endActionPhase, initPlayer } from '../engine/gameEngine.js';
import type { HomeFacilityDefinition, HousingCityProfile, HousingTier } from '../data/housing.js';
import type { ShopItem } from '../data/shop.js';
import type { Tournament } from '../data/tournaments.js';

describe('shared game contracts', () => {
  it('accepts engine payloads in the client without a type assertion', () => {
    const player = initPlayer({
      name: 'Shared',
      backgroundId: '',
      traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      stats: { intelligence: 4, agility: 6, mentality: 5, constitution: 2, experience: 0, money: 20 },
    });
    const session = createSession(player, 1234);
    const start: Browser.StartGameResponse = buildSessionPayload(session, { sessionId: session.id });
    expect(start.sessionId).toBe(start.id);
    expect(start.careerInsight?.stage.stage).toBe(start.player.stage);
    expect(session).not.toHaveProperty('careerInsight');

    const event = endActionPhase(session).session;
    const choice = event.currentEvent?.choices[0];
    if (!choice) throw new Error('Expected a choice in the first event');
    const next = applyChoice(event, choice.id);
    const response: Browser.ChoiceResponse = buildSessionPayload(next.session, { result: next.result });
    expect(response.history.at(-1)?.choiceId).toBe(choice.id);
    expect(response.careerInsight?.generatedAtRound).toBe(response.player.round);
    expect(response.phase).toBe(next.session.phase);
  });

  it('keeps response types aligned and checks catalog compatibility during typecheck', () => {
    expectTypeOf<Browser.ChoiceResponse>().toEqualTypeOf<Shared.ChoiceResponse>();
    expectTypeOf<Browser.CareerInsight>().toEqualTypeOf<CareerInsight>();
    expectTypeOf<Browser.PlayerTeam['seasonGoal']>().toEqualTypeOf<Shared.ClubSeasonGoal | undefined>();
    expectTypeOf<HousingTier>().toEqualTypeOf<Browser.HousingTier>();
    expectTypeOf<HomeFacilityDefinition>().toEqualTypeOf<Browser.HomeFacilityDefinition>();
    expectTypeOf<HousingCityProfile>().toEqualTypeOf<Browser.HousingCityProfile>();
    expectTypeOf<ShopItem>().toMatchTypeOf<Browser.ShopItem>();
    expectTypeOf<Tournament>().toMatchTypeOf<Browser.Tournament>();
  });
});
