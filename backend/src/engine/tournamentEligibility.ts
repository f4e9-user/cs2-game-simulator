import { amateurTravelQuote } from './travel.js';
import { hasAmateurLineup } from '../../../shared/amateur.js';
import { PLANS_PER_YEAR, seasonStart } from '../../../shared/calendar.js';
import type { Player, PlayerTeam, ClubTier } from '../types.js';
import type { Tournament } from '../data/tournaments.js';
import { careerRounds } from './constants.js';
import {
  qualificationFallbackSlots,
  qualificationSlotLabel,
  qualificationSlotOwner,
} from './qualification.js';

const WEEKS_PER_YEAR = PLANS_PER_YEAR;

export function playerTeamMeetsRequirement(playerTeam: PlayerTeam | null, required: ClubTier | null): boolean {
  if (!required) return true;
  if (!playerTeam) return false;
  const tierOrder: ClubTier[] = ['youth', 'semi-pro', 'pro', 'top'];
  return tierOrder.indexOf(playerTeam.tier) >= tierOrder.indexOf(required);
}

export function tournamentDirectEntryBypassApplies(
  playerTeam: PlayerTeam | null,
  tournament: Tournament,
  playerPoints: number,
): boolean {
  const bypass = tournament.directEntryBypass;
  if (!bypass || !playerTeam) return false;
  const tierOrder: ClubTier[] = ['youth', 'semi-pro', 'pro', 'top'];
  if (bypass.minTeamTier && tierOrder.indexOf(playerTeam.tier) < tierOrder.indexOf(bypass.minTeamTier)) {
    return false;
  }
  if (bypass.minVrsScore !== undefined && playerPoints < bypass.minVrsScore) {
    return false;
  }
  return true;
}

export function canUseTeamTicket(player: Player): boolean {
  return player.team ? player.team.teamStatus === 'starter' : hasAmateurLineup(player);
}

function hasUsableQualificationSlot(player: Player, tournament: Tournament): boolean {
  if (!tournament.qualificationTargets?.length) return true;
  return tournament.qualificationTargets
    .flatMap((slot) => qualificationFallbackSlots(slot))
    .some((slot) => {
      const owner = qualificationSlotOwner(slot);
      if (owner === 'team' && !canUseTeamTicket(player)) return false;
      const pool = owner === 'team'
        ? (player.teamQualificationSlots ?? {})
        : (player.qualificationSlots ?? {});
      return (pool[slot] ?? 0) > 0;
    });
}

export function canReturnToBCircuit(player: Player, tournament: Tournament): boolean {
  return player.stage === 'pro' && (player.team?.tier === 'semi-pro' || player.team?.tier === 'youth') &&
    tournament.tier === 'b' && tournament.stages.includes('second');
}

export function tournamentQualificationStageWaiverApplies(
  player: Player,
  tournament: Tournament,
  playerPoints: number,
): boolean {
  // A relegated club may keep a pro player. Allow its regular B circuit, while
  // preserving youth-only cups, fame thresholds and qualification requirements.
  if (canReturnToBCircuit(player, tournament)) return true;
  if (!tournament.qualificationTargets?.length) return false;
  if (tournamentDirectEntryBypassApplies(player.team, tournament, playerPoints)) return true;
  return hasUsableQualificationSlot(player, tournament);
}

function tournamentQualificationTierWaiverApplies(
  player: Player,
  tournament: Tournament,
): boolean {
  const teamTier = player.team?.tier;
  if (!teamTier) return false;
  if (tournament.progressionTier === 'b') {
    return teamTier === 'semi-pro' || teamTier === 'pro' || teamTier === 'top';
  }
  if (tournament.progressionTier === 'a') {
    return teamTier === 'pro' || teamTier === 'top';
  }
  return false;
}

function parseTournamentYear(tournament: Tournament): number {
  const match = /^y(\d+)-/.exec(tournament.id);
  return match ? Number(match[1]) : 1;
}

function calendarIndex(year: number, week: number): number {
  return (year - 1) * WEEKS_PER_YEAR + week;
}

export function isCareerWeek(year: number, week: number, player?: Player): boolean {
  return seasonStart(year, player) + week <= careerRounds(player);
}

// Signup occupies the first week and preparation the next. A first match
// during the last playable week still counts, regardless of bracket length.
export function firstMatchFitsCareer(year: number, signupWeek: number, player?: Player): boolean {
  return isCareerWeek(year, signupWeek + 2, player);
}

export function tournamentRequiresQualificationSlot(
  player: Player,
  tournament: Tournament,
  playerPoints: number,
): boolean {
  if (!tournament.qualificationTargets?.length) return false;
  if (tournamentDirectEntryBypassApplies(player.team, tournament, playerPoints)) return false;
  if (tournamentQualificationTierWaiverApplies(player, tournament)) return false;
  return true;
}

function rotationWait(player: Player, tournament: Tournament, week: number) {
  const review = player.management?.rotation?.untilRound;
  if (review === undefined) return 0;
  const date = calendarIndex(parseTournamentYear(tournament), week);
  const now = calendarIndex(player.year, player.week);
  return Math.max(0, review - player.round - Math.max(0, date - now));
}

export function beforeRegistration(player: Player, t: Tournament, week: number) {
  const window = calendarIndex(parseTournamentYear(t), week);
  const now = calendarIndex(player.year, player.week);
  return window > now || (window === now && (player.day ?? 1) < (t.signupDay ?? 1));
}

// A community entry never confers a club contract, academy status, or
// a VRS bypass. The same five can redeem an earned A main-stage berth.
export function amateurEvent(t: Tournament): boolean {
  return (t.teamRequirement == null && (t.tier === 'c' || t.tier === 'b')) ||
    (t.tier === 'a' && (t.entryType === 'open_qualifier' && !!t.qualificationTargets?.includes('a-open') ||
      !!t.qualificationTargets?.includes('a-main')));
}

export function amateurEntryBlock(player: Player, t: Tournament) {
  if (player.team) return;
  if (!amateurEvent(t)) return '需要签约战队';
  if (player.amateur?.vacancy) return '阵容缺人';
  if (player.amateur?.notice) return '队友准备离队';
  if (!hasAmateurLineup(player)) return '需组建五人队';
  if (player.amateur!.funds < amateurTravelQuote(player, t).total) return '业余队经费不足';
}

export function canSignUpForTournament(
  player: Player,
  tournament: Tournament,
  playerPoints: number,
  week = player.week ?? 1,
): boolean {
  if (amateurEntryBlock(player, tournament)) return false;
  if (rotationWait(player, tournament, week)) return false;
  if (!firstMatchFitsCareer(parseTournamentYear(tournament), week, player)) return false;
  const stageOk = tournament.stages.includes(player.stage);
  const stageWaived = tournamentQualificationStageWaiverApplies(player, tournament, playerPoints);
  if (!stageOk && !stageWaived) return false;
  if (tournament.fameRequired !== undefined && (player.fame ?? 0) < tournament.fameRequired) return false;
  if (tournament.pointsRequired !== undefined && playerPoints < tournament.pointsRequired) return false;
  if (tournament.signupWeeks !== 'always' && !tournament.signupWeeks.includes(week)) return false;
  const teamReq = tournament.teamRequirement ?? null;
  const requiresQualificationSlot = tournamentRequiresQualificationSlot(player, tournament, playerPoints);
  if (!player.team) return !requiresQualificationSlot || hasUsableQualificationSlot(player, tournament);
  if (!playerTeamMeetsRequirement(player.team, teamReq)) {
    if (tournamentDirectEntryBypassApplies(player.team, tournament, playerPoints)) {
      return true;
    }
    if (!tournament.qualificationTargets?.length) return false;
    return hasUsableQualificationSlot(player, tournament);
  }
  if (tournamentDirectEntryBypassApplies(player.team, tournament, playerPoints)) {
    return true;
  }
  if (requiresQualificationSlot && !hasUsableQualificationSlot(player, tournament)) return false;
  return true;
}

export function tournamentSignupDate(
  player: Player,
  tournament: Tournament,
  currentWeek = player.week ?? 1,
  lookaheadWeeks = 12,
): { year: number; week: number } | null {
  const currentYear = player.year ?? 1;
  if (tournament.signupWeeks === 'always') {
    return { year: currentYear, week: currentWeek };
  }
  const currentIndex = calendarIndex(currentYear, currentWeek);
  const tournamentYear = parseTournamentYear(tournament);
  const signupDates = tournament.signupWeeks.map((week) => ({
    year: tournamentYear,
    week,
  }));

  const candidate = signupDates
    .filter(({ year, week }) => {
      const index = calendarIndex(year, week);
      return index >= currentIndex && index <= currentIndex + lookaheadWeeks;
    })
    .sort((a, b) => calendarIndex(a.year, a.week) - calendarIndex(b.year, b.week))[0];

  return candidate ?? null;
}

export function resolveTournamentSignupWeek(
  player: Player,
  tournament: Tournament,
  playerPoints: number,
  currentWeek = player.week ?? 1,
  lookaheadWeeks = 12,
): number | null {
  const candidate = tournamentSignupDate(player, tournament, currentWeek, lookaheadWeeks);
  if (!candidate || !firstMatchFitsCareer(candidate.year, candidate.week, player)) return null;
  return canSignUpForTournament(player, tournament, playerPoints, candidate.week) ? candidate.week : null;
}

export function canSeeTournamentOpportunity(
  player: Player,
  tournament: Tournament,
  playerPoints: number,
): boolean {
  const week = resolveTournamentSignupWeek(player, tournament, playerPoints);
  return week !== null;
}

export function tournamentOpportunityStatus(
  player: Player,
  tournament: Tournament,
  playerPoints: number,
  week = tournamentSignupDate(player, tournament)?.week ?? (player.week ?? 1),
): string {
  if (tournament.change?.kind === 'cancelled') return '本届取消';
  const early = beforeRegistration(player, tournament, week);
  if (rotationWait(player, tournament, week)) return '轮休中，复评后可报名';
  const stageOk = tournament.stages.includes(player.stage);
  const stageWaived = tournamentQualificationStageWaiverApplies(player, tournament, playerPoints);
  if (!stageOk && !stageWaived) return '阶段不符';
  if (!firstMatchFitsCareer(parseTournamentYear(tournament), week, player)) return '首战在退役后';
  if (tournament.fameRequired !== undefined && (player.fame ?? 0) < tournament.fameRequired) {
    return `名气不足 ${player.fame ?? 0}/${tournament.fameRequired}`;
  }
  if (tournament.pointsRequired !== undefined && playerPoints < tournament.pointsRequired) {
    return `VRS 不足 ${playerPoints}/${tournament.pointsRequired}`;
  }
  if (tournament.signupWeeks !== 'always' && !tournament.signupWeeks.includes(week)) {
    return early ? '未到预报名期' : '报名未开放';
  }
  const teamReq = tournament.teamRequirement ?? null;
  const teamOk = playerTeamMeetsRequirement(player.team, teamReq);
  const requiresQualificationSlot = tournamentRequiresQualificationSlot(player, tournament, playerPoints);
  if (!player.team && !amateurEvent(tournament)) return '需要签约战队';
  if (!teamOk && !tournament.qualificationTargets?.length) return '战队不足';
  if (!teamOk && tournamentDirectEntryBypassApplies(player.team, tournament, playerPoints)) {
    return '排名直通';
  }
  if (requiresQualificationSlot && !hasUsableQualificationSlot(player, tournament)) {
    const missing = tournament.qualificationTargets?.[0];
    if (!missing) return '缺资格';
    const owner = qualificationSlotOwner(missing);
    if (owner === 'team' && !canUseTeamTicket(player)) return '需首发资格';
    return `缺${qualificationSlotLabel(missing)}`;
  }
  return amateurEntryBlock(player, tournament) ?? (early ? '可预报名' : '可报名');
}
