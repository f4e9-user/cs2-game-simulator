import { CLUBS, getClub } from '../data/clubs.js';
import { academyParentId } from '../../../shared/clubNames.js';
import type { ClubRuntimeState, ClubTier, WorldClubPool, TournamentAwards } from '../types.js';

// Cumulative division sizes. Leave at least 32 senior opponents even when
// the player skips the Major. An existing, lopsided league converges gradually.
const divisions: ClubTier[] = ['youth', 'semi-pro', 'pro', 'top'];
// Keep the opening division sizes after expansion, so a bigger league does
// not promote extra teams just to fill obsolete quotas.
const targets = divisions.slice(0, -1).map((_, i) =>
  CLUBS.filter(c => !c.isRival && divisions.indexOf(c.tier) <= i).length,
);

function merit(c: ClubRuntimeState) {
  const s = c.seasonRecord;
  return (
    c.seasonPoints / Math.max(4, s?.events ?? 0) +
    Math.min(5, s?.titles ?? 0) * 2 +
    (s?.majorTitles ?? 0) * 8 +
    c.currentForm / 12
  );
}

export function divisionChanges(clubs: ClubRuntimeState[], playerClubId?: string) {
  const league = clubs.filter((c) => {
    const club = getClub(c.clubId);
    return club && !club.isRival;
  });
  // A sparse save may contain only the teams the player encountered.
  if (league.length < 35) return;
  const up = new Set<string>();
  const down = new Set<string>();
  const ranked = divisions.map((tier) =>
    league
      .filter((c) => c.tier === tier && c.clubId !== playerClubId)
      .sort((a, b) => merit(b) - merit(a) || b.currentForm - a.currentForm || a.clubId.localeCompare(b.clubId)),
  );
  for (const [i, target] of targets.entries()) {
    const below = league.filter((c) => divisions.indexOf(c.tier) <= i).length;
    const gap = below - target;
    // Academy is an affiliation. A first team cannot become a junior squad
    // through relegation. Junior squads can compete up to the second circuit.
    const lower = ranked[i]!.filter(c => i !== 1 || !academyParentId(c.clubId));
    const upper = ranked[i + 1]!.filter(c => i !== 0 || academyParentId(c.clubId));
    const contenders = lower.filter(
      (c) =>
        !down.has(c.clubId) &&
        (c.seasonRecord?.titles ||
          (c.seasonRecord?.wins ?? 0) >= 2 ||
          (c.seasonPoints >= 36 && c.currentForm >= 15)),
    );
    const vulnerable = [...upper]
      .reverse()
      .filter(
        (c) =>
          !c.seasonRecord?.majorTitles &&
          (gap < 0 || (!c.seasonRecord?.titles && (c.currentForm < 0 || c.seasonPoints <= 10))),
      );
    if (i === 0) {
      // Keep places on the junior circuit while rewarding an exceptional
      // cohort even when there is no promoted academy to swap with.
      const relegated = vulnerable.filter(c => !c.seasonRecord?.titles && c.currentForm < 0).slice(0, 2);
      for (const c of relegated) down.add(c.clubId);
      const places = Math.max(0, 3 - upper.length + relegated.length);
      for (const c of contenders.filter(c => (c.seasonRecord?.titles ?? 0) >= 2 ||
        (c.seasonPoints >= 36 && c.currentForm >= 15)).slice(0, Math.min(2, places))) up.add(c.clubId);
      continue;
    }
    const swaps = Math.min(
      2,
      contenders.length,
      vulnerable.length,
      Math.floor(lower.length / 3),
      Math.floor(upper.length / 3),
    );
    // Only one division per season, even for a team with a very poor record.
    const extraUp = Math.min(4, Math.max(0, gap));
    const extraDown = Math.min(4, Math.max(0, -gap));
    const candidates = gap > 0 ? lower.filter((c) => !down.has(c.clubId)) : contenders;
    const promotions = candidates.slice(0, Math.min(swaps + extraUp, Math.max(0, lower.length - 2)));
    const relegations = vulnerable.slice(0, Math.min(swaps + extraDown, Math.max(0, upper.length - 2)));
    for (const club of promotions) up.add(club.clubId);
    for (const club of relegations) down.add(club.clubId);
  }
  return { up, down };
}

export function rememberMajor(
  history: WorldClubPool['majorHistory'],
  tournamentId: string,
  season: number,
  awards: TournamentAwards,
) {
  const { championClubId, runnerUpClubId, winnerMvp } = awards;
  return [
    { tournamentId, season, championClubId, runnerUpClubId, winnerMvp },
    ...(history ?? []).filter((item) => item.tournamentId !== tournamentId),
  ].slice(0, 48);
}
