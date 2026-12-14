import { academyParentId } from '../../../shared/clubNames.js';
import type { ClubRuntimeState, WorldClubPool, WorldPlayer } from '../types.js';
import { getClub } from '../data/clubs.js';
import { organizationId } from './clubBusiness.js';
import { seasonStart } from '../../../shared/calendar.js';
import { scoutScore } from './npcDevelopment.js';
import { completeSigning, roleStrength, signingTerms } from './playerMarket.js';

function sameOrganization(previous: WorldClubPool, club: ClubRuntimeState) {
  const before = previous.runtimeByClubId[club.clubId];
  return before && organizationId(before) === organizationId(club) ? before : undefined;
}

function seasonAtClub(previous: WorldClubPool, player: Pick<WorldPlayer, 'id' | 'clubId'>) {
  const table = previous.annualRanking;
  if (table?.season !== previous.season) return;
  const row = table.records[player.id];
  const club = previous.runtimeByClubId[player.clubId];
  const name = club?.displayName ?? getClub(player.clubId)?.name;
  if (row?.clubs.length === 1 && row.clubs[0] === name) return row;
}

function seasonRating(previous: WorldClubPool, player: Pick<WorldPlayer, 'id' | 'clubId'>): number | undefined {
  const row = seasonAtClub(previous, player);
  // Compare a sustained slump with a genuine body of work in one team.
  if (!row || row.matches < 6 || row.events < 2) return;
  return row.ratingSum / row.matches;
}

/** A childhood favourite is not a qualification. Only series actually played
 * for this academy can earn the human player a priority introduction. */
export function playerAcademyForm(previous: WorldClubPool, club: ClubRuntimeState) {
  const before = sameOrganization(previous, club);
  if (!before || !academyParentId(club.clubId)) return;
  const member = { id: 'player', clubId: club.clubId };
  const row = seasonAtClub(previous, member);
  const rating = seasonRating(previous, member);
  if (!row || row.estimated || rating === undefined || !Number.isFinite(rating)) return;
  if (rating >= 1.12 || (rating >= 1.05 && row.titles && row.mvps)) return { rating, matches: row.matches };
}

interface Bid {
  outgoing: WorldPlayer;
  rating: number;
  player: WorldPlayer;
}
type AcademyBid = Bid & ({ seller?: undefined } | { seller: ClubRuntimeState; partnerRating: number });

// A poor season opens a spot even at a club that is not a development factory.
// A trialist must be close to first-team standard in the *same* role.
export function academyBid(
  previous: WorldClubPool, club: ClubRuntimeState, partner: ClubRuntimeState | undefined,
): AcademyBid | undefined {
  if (!sameOrganization(previous, club)) return;
  const season = previous.season + 1;
  const candidates: AcademyBid[] = [];
  for (const outgoing of club.fullRoster) {
    if (outgoing.status !== 'starter' || outgoing.id === club.rebuildCorePlayerId || outgoing.market?.injury) continue;
    const rating = seasonRating(previous, outgoing);
    if (rating === undefined || rating >= 0.94) continue;
    const threshold = Math.max(roleStrength(outgoing) - 0.5, { youth: 7, 'semi-pro': 8, pro: 9, top: 11 }[club.tier]);
    const player = club.academy?.find(p => p.status === 'prospect' && p.role === outgoing.role);
    if (player && player.age >= 18 && player.age <= 20 && !player.market?.injury &&
        player.joinedRound < seasonStart(season, club) && roleStrength(player) >= threshold &&
        scoutScore(player, season, club) >= Math.max(9, threshold)) {
      candidates.push({ outgoing, rating, player });
      continue;
    }
    // Keep following a linked academy that earned promotion to the second
    // tier, but never present a lateral move or a demotion as a call-up.
    if (!partner || !sameOrganization(previous, partner) ||
        academyParentId(partner.clubId) !== club.clubId || club.tier === 'youth' ||
        (partner.tier === 'semi-pro' && club.tier === 'semi-pro')) continue;
    const junior = partner.fullRoster.find(p => p.status === 'starter' && p.role === outgoing.role);
    if (!junior || junior.age > 23 || junior.id === partner.rebuildCorePlayerId || junior.market?.injury ||
        roleStrength(junior) < threshold || !signingTerms(junior, club, season, true)) continue;
    const partnerRating = seasonRating(previous, junior);
    if (partnerRating === undefined) continue;
    // Open tournaments put youth players up against stronger opposition.
    // A team's leading performer can merit a trial even without a 1.10.
    const leader = partnerRating >= 0.98 && partnerRating - rating >= 0.10 &&
      partner.fullRoster.every(p => (seasonRating(previous, p) ?? Infinity) <= partnerRating);
    if (partnerRating >= 1.10 || leader) {
      candidates.push({ outgoing, rating, player: junior, seller: partner, partnerRating });
    }
  }
  return candidates.sort((a, b) => a.rating - b.rating)[0];
}

function unchangedFive(before: ClubRuntimeState, club: ClubRuntimeState): boolean {
  const members = club.fullRoster;
  return !club.rebuildCorePlayerId && members.length === 5 && before.fullRoster.length === 5 &&
    new Set(members.map(p => p.role)).size === 5 && new Set(members.map(p => p.id)).size === 5 &&
    members.every(p => p.status === 'starter' && p.clubId === club.clubId &&
      before.fullRoster.some(old => old.id === p.id && old.role === p.role && old.status === 'starter'));
}

const strength = (club: ClubRuntimeState) => club.fullRoster.reduce((sum, p) => sum + roleStrength(p), 0) / 5;
const region = (club: ClubRuntimeState) => club.displayRegion ?? getClub(club.clubId)?.region;

export function academyGraduate(player: WorldPlayer, season: number, club: ClubRuntimeState): WorldPlayer {
  return {
    ...player,
    scoutedRound: player.scoutedRound ?? player.joinedRound,
    promotedRound: player.promotedRound ?? seasonStart(season, club),
  };
}

// Negotiate on immutable drafts. An unaffordable fifth contract voids the
// entire deal. A five-player block carries a discount on release fees only.
function buyFive(seller: ClubRuntimeState, buyer: ClubRuntimeState, season: number) {
  const members: WorldPlayer[] = [];
  const formerName = seller.displayName ?? getClub(seller.clubId)!.name;
  for (const player of seller.fullRoster) {
    const terms = signingTerms(player, buyer, season, false, 0.55);
    if (!terms) return;
    const signing = completeSigning(academyGraduate(player, season, seller), buyer, formerName, terms,
      season, seasonStart(season, seller), seller);
    members.push(signing.member);
    buyer = signing.buyer;
    seller = signing.seller!;
  }
  return { buyer, seller, members };
}

// Only registered junior rosters have five starters and their own results.
// The two trial players kept by each squad cannot be sold as a whole roster.
export function academyPackage(previous: WorldClubPool, clubs: ClubRuntimeState[]) {
  const sellers: Array<{ club: ClubRuntimeState; titles: number }> = [];
  const buyers: ClubRuntimeState[] = [];
  for (const club of clubs) {
    const prior = sameOrganization(previous, club);
    if (!prior || !unchangedFive(prior, club) || !prior.seasonRecord || prior.seasonRecord.events < 3) continue;
    const { titles } = prior.seasonRecord;
    if (academyParentId(club.clubId)) {
      if (titles < 2 || prior.fullRoster.some(p => p.age > 22 || p.market?.injury)) continue;
      // An annual row credits the players present for the titles. On older
      // saves without rows, insist on five starters present since opening day.
      const annual = previous.annualRanking;
      const together = prior.fullRoster.every(p => {
        if (annual?.season !== previous.season) return p.joinedRound <= seasonStart(previous.season, prior) + 1;
        return seasonAtClub(previous, p)?.titles === titles;
      });
      if (together) sellers.push({ club, titles });
    } else if ((club.tier === 'semi-pro' || club.tier === 'pro') && !titles &&
        (prior.currentForm < -10 || (prior.rebuildPressure ?? 0) >= 65) && club.business?.transferBudget) {
      buyers.push(club);
    }
  }
  sellers.sort((a, b) => b.titles - a.titles || strength(b.club) - strength(a.club));
  for (const { club: seller, titles } of sellers) {
    const fit = (c: ClubRuntimeState) => (region(c) === region(seller) ? 1 : 0) - strength(c) - c.currentForm / 25;
    for (const buyer of buyers.sort((a, b) => fit(b) - fit(a))) {
      if (academyParentId(seller.clubId) === buyer.clubId) continue;
      // A struggling second-tier side can trade a small individual skill gap
      // for continuity. A pro club needs at least equivalent playing strength.
      if (strength(seller) + (buyer.tier === 'semi-pro' ? 1 : 0) < strength(buyer)) continue;
      const deal = buyFive(seller, buyer, previous.season + 1);
      if (deal) return { ...deal, titles };
    }
  }
}
