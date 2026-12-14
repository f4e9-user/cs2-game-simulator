import { addAmateurSquad } from './amateurFixture.js';
import { describe, expect, it } from 'vitest';
import { contractDisputeCost, transferEntryStatus } from '../../../../shared/teamTransfer.js';
import { getTournament } from '../../data/tournaments.js';
import { getEventById } from '../../data/events/index.js';
import type { GameSession, PendingMatch } from '../../types.js';
import { applyChoice, createSession, endActionPhase, generateTeamOffer, initPlayer, respondTeamOffer } from '../gameEngine.js';
import { toPublicEvent } from '../events.js';
import { createTournamentContext } from '../tournamentContext.js';
import {
  createTournamentInstance, drawTournamentInstance, ensurePlayerTournamentEntry,
  instanceOpponentFor, recordPlayerMatchInInstance,
} from '../tournamentInstance.js';
import { assignPendingMatchOpponent } from '../worldClubs.js';

const oldClub = 'club-school-team';
const outsideClub = 'club-titan-corp';

function registered(id = 'y1-b-03', solo = false): GameSession {
  const session = createSession({
    ...initPlayer({ name: 'Transfer', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '' }),
    activeRole: 'Support', activeRoleRounds: 7, preferredRole: 'IGL',
    roleTransition: solo ? null : { targetRole: 'AWPer', startedRound: 17, resolveRound: 22 },
    tags: ['veteran', 'role-transition-active', 'role-transition-eligible', 'caller-backed', 'team-trust', 'locker-tension'],
    tagExpiry: { veteran: 44, 'role-transition-active': 28, 'team-trust': 25 },
    forceNextEvent: 'chain-role-transition-resolve',
    round: 20, week: 21, fame: 50, stress: 20, stage: 'youth',
    team: solo ? null : {
      clubId: oldClub, name: '校队', tag: 'SCH', tier: 'youth', region: '本地', monthlySalary: 6, joinedRound: 3,
    },
    contractRenewals: 2, consecutiveLosses: 3,
    teamQualificationSlots: solo ? {} : { 'a-main': 2 },
    qualificationSlots: { 'b-seed': 1 },
    tournamentParticipations: 8, tierParticipations: { b: 6, c: 2 },
    tournamentChampionships: 2, tierChampionships: { c: 2 },
  }, 13);
  if (solo) addAmateurSquad(session);
  const tournament = getTournament(id)!;
  const instance = drawTournamentInstance(createTournamentInstance(session, tournament, { playerEntry: true }));
  session.activeTournamentInstance = instance;
  const pending: PendingMatch = {
    tournamentId: id, name: tournament.name, tier: tournament.tier, entryType: tournament.entryType,
    tournamentInstanceId: instance.id, resolveYear: 1, resolveWeek: 23, stageIndex: 0, participationRecorded: false,
  };
  const assigned = assignPendingMatchOpponent(session, pending);
  assigned.session.player.pendingMatch = assigned.pendingMatch;
  assigned.session.player.tournamentContext = createTournamentContext(assigned.session.player, pending, tournament);
  return assigned.session;
}

function accept(session: GameSession, clubId = outsideClub) {
  session.player.pendingOffer = generateTeamOffer(clubId, session);
  session.player = respondTeamOffer(session, true);
}

function expectRebound(session: GameSession, clubId: string) {
  const draw = session.activeTournamentInstance!;
  const ids = draw.teams.map((entry) => entry.clubId);
  expect(draw.playerTeamClubId).toBe(clubId);
  expect(draw.teams.filter((entry) => entry.source === 'player').map((entry) => entry.clubId)).toEqual([clubId]);
  expect(new Set(ids).size).toBe(ids.length);
  expect(draw.teamRosters?.[clubId]?.length).toBeGreaterThan(0);
  expect(session.player.pendingMatch?.opponent?.clubId).toBe(instanceOpponentFor(draw, 0));
  expect(session.player.pendingMatch?.tournamentInstanceId).toBe(draw.id);
  for (const [stageIndex, stage] of draw.stages.entries()) {
    const participants = stage.matches.flatMap((match) => [match.teamAClubId, match.teamBClubId]);
    expect(new Set(participants).size).toBe(participants.length);
    expect(participants.every((id) => ids.includes(id))).toBe(true);
    expect(stage.matches.find((match) => match.playerMatch)).toMatchObject({
      teamAClubId: clubId, teamBClubId: instanceOpponentFor(draw, stageIndex),
    });
  }
  expect(ensurePlayerTournamentEntry(session)).toBe(session);
}

describe('transfers while registered for tournaments', () => {
  it('preserves a personal place, career stats and tickets, and clears old club effects', () => {
    const session = registered();
    const oldDraw = session.activeTournamentInstance!;
    const booking = session.player.pendingMatch!;
    session.player.tagExpiry['family-crisis-cd'] = Number.MAX_SAFE_INTEGER;
    booking.qualificationSlotOwner = 'player';
    booking.qualificationSlotUsed = 'b-seed';
    expect(transferEntryStatus(booking, oldDraw)).toBe('carry');
    expect(contractDisputeCost(session.player)).toEqual({ fameLoss: 15, stressGain: 25 });
    accept(session);
    expectRebound(session, outsideClub);
    expect(session.activeTournamentInstance?.teams).toHaveLength(oldDraw.teams.length);
    expect(session.activeTournamentInstance?.teams.some((team) => team.clubId === oldClub)).toBe(false);
    expect(session.activeTournamentInstance?.teamRosters?.[oldClub]).toBeUndefined();
    expect(session.player.pendingMatch).toEqual(booking);
    expect(session.player).toMatchObject({
      fame: 35, stress: 45, consecutiveLosses: 0, contractRenewals: 0,
      roleTransition: null, preferredRole: 'IGL', activeRole: null, forceNextEvent: null,
      qualificationSlots: { 'b-seed': 1 }, teamQualificationSlots: {},
      tournamentParticipations: 8, tournamentChampionships: 2, tierChampionships: { c: 2 },
      teamCareer: { longestTeamName: '校队', longestTeamRounds: 17 },
      team: { seasonGoal: { baseline: { tierParticipations: { b: 6, c: 2 }, tierChampionships: { c: 2 } } } },
    });
    expect(session.player.tags.sort()).toEqual(['contract-dispute', 'veteran']);
    expect(session.player.tagExpiry).toEqual({ 'contract-dispute': 32, veteran: 44, 'family-crisis-cd': Number.MAX_SAFE_INTEGER });
    expect(oldDraw.playerTeamClubId).toBe(oldClub);
  });

  it('does not transfer a locked amateur place to the opposing club', () => {
    const session = registered('y1-b-03', true);
    const draw = session.activeTournamentInstance;
    const opponent = session.player.pendingMatch!.opponent!.clubId;
    expect(() => accept(session, opponent)).toThrow('业余队阵容已锁定');
    expect(session.activeTournamentInstance).toBe(draw);
    expect(session.player.amateur?.id).toBe(draw?.playerTeamClubId);
    expect(session.player.team).toBeNull();
  });

  it('avoids playing the new club against itself when signing for the opponent', () => {
    const session = registered('y1-b-03');
    const next = session.player.pendingMatch!.opponent!.clubId;
    const before = session.activeTournamentInstance!;
    accept(session, next);
    expectRebound(session, next);
    expect(session.activeTournamentInstance?.teams).toHaveLength(before.teams.length);
    expect(session.player.pendingMatch?.opponent?.clubId).toBe(oldClub);
  });

  it('retains only played matches with their original club when the player leaves mid-draw', () => {
    const session = registered();
    session.activeTournamentInstance = recordPlayerMatchInInstance(session.activeTournamentInstance!, 0, true);
    const booking = session.player.pendingMatch!;
    booking.stageIndex = 1;
    booking.participationRecorded = true;
    expect(transferEntryStatus(booking, session.activeTournamentInstance)).toBe('started');
    accept(session);
    expect(session.activeTournamentInstance).toBeNull();
    expect(session.player.pendingMatch).toBeNull();
    expect(session.player.tournamentContext).toBeUndefined();
    expect(session.player.tournamentParticipations).toBe(8);
    const previous = session.tournamentHistory![0]!;
    expect(previous.playerTeamClubId).toBe(oldClub);
    expect(previous.playerMatches).toHaveLength(1);
    expect(previous.playerMatches![0]?.winnerClubId).toBe(oldClub);
    expect(previous.championClubId).toBeUndefined();
  });

  it.each([
    ['y1-a-01', 'a-main', 'team'],
    ['y1-a-01', 'a-main', undefined],
    ['y1-s-main-01', undefined, undefined],
  ] as const)('does not carry a club invitation or ticket (%s / %s / %s)', (id, slot, owner) => {
    const session = registered(id);
    const pending = session.player.pendingMatch!;
    pending.qualificationSlotUsed = slot;
    pending.qualificationSlotOwner = owner;
    expect(transferEntryStatus(pending, session.activeTournamentInstance)).toBe('team');
    accept(session);
    expect(session.player.pendingMatch).toBeNull();
    expect(session.activeTournamentInstance).toBeNull();
    expect(session.player.tournamentContext).toBeUndefined();
    expect(session.tournamentHistory ?? []).toHaveLength(0);
  });

  it('repairs a stale pre-transfer draw on load without charging for a second transfer', () => {
    const session = registered();
    const opponent = session.player.pendingMatch!.opponent!.clubId;
    session.player.pendingMatch!.tournamentInstanceId = undefined;
    session.player.team = { ...session.player.team!, clubId: opponent };
    const repaired = ensurePlayerTournamentEntry(session);
    expectRebound(repaired, opponent);
    expect(repaired.player.fame).toBe(50);
    expect(repaired.player.stress).toBe(20);
    expect(session.activeTournamentInstance?.playerTeamClubId).toBe(oldClub);
  });

  it('still plays the scheduled match when onboarding happens on match day', () => {
    const session = registered();
    session.player.pendingMatch!.resolveWeek = session.player.week;
    session.player.actionPoints = 0;
    accept(session);
    const event = getEventById('chain-team-promotion-onboarding')!;
    session.currentEvent = toPublicEvent(event);
    session.phase = 'event';
    session.activeEventSequence = {
      id: 'team-onboarding-20', type: 'team-onboarding', currentIndex: 0, startedRound: 20,
      mustCompleteInCurrentRound: true, status: 'active', context: { onboardingKind: 'promotion' },
      steps: [{ id: 'team-joined', eventId: event.id, completeSequenceAfter: true }],
    };
    const onboarded = applyChoice(session, 'accept-role', 20).session;
    expect(onboarded.player).toMatchObject({ round: 20, week: 21, actionPoints: 0 });
    const match = endActionPhase(onboarded).session;
    expect(match.currentEvent?.id).toBe('tournament-y1-b-03--0');
    match.player.forceMatchResult = 'win';
    const played = applyChoice(match, 'match-play').session;
    expect(played.player.round).toBe(21);
    expect(played.player.tournamentParticipations).toBe(9);
    expect(played.activeTournamentInstance?.stages[0]!.matches.find((entry) => entry.playerMatch))
      .toMatchObject({ completed: true, winnerClubId: outsideClub });
  });

  it('applies only the displayed cost near caps and leaves the draw alone on decline', () => {
    const session = registered();
    session.player.fame = 5;
    session.player.stress = 91;
    const draw = session.activeTournamentInstance;
    session.player.pendingOffer = generateTeamOffer(outsideClub, session);
    const declined = respondTeamOffer(session, false);
    expect(declined).toMatchObject({ fame: 5, stress: 91, pendingMatch: session.player.pendingMatch });
    expect(session.activeTournamentInstance).toBe(draw);
    expect(contractDisputeCost(declined)).toEqual({ fameLoss: 5, stressGain: 9 });
    accept(session);
    expect(session.player).toMatchObject({ fame: 0, stress: 100 });
  });
});
