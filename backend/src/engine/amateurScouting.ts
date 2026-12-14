import type { AmateurNotice } from '../../../shared/amateur.js';
import { seasonStart } from '../../../shared/calendar.js';
import { academyParentId } from '../../../shared/clubNames.js';
import type { GameSession, TeammateRole, TransferRecord, WorldPlayer } from '../types.js';
import { getClub } from '../data/clubs.js';
import { sameMacroRegion } from './club.js';
import { organizationId } from './clubBusiness.js';
import { completeSigning, roleStrength, signingTerms, STORY_LIMIT } from './playerMarket.js';
import { TRANSFER_HISTORY_LIMIT } from './transferWindow.js';
import { activateClubRuntime, clubForSeason, deriveRosterNeed, previewClubRuntime } from './worldClubs.js';

type TrialOffer = NonNullable<AmateurNotice['offer']>;

export function registeredClubs(session: GameSession) {
  const pool = session.worldClubs!;
  return new Set([...pool.activeClubIds, ...pool.relevantClubIds, ...pool.staticClubIds]);
}

function alreadySigned(session: GameSession, id: string) {
  const pool = session.worldClubs!;
  return pool.market?.freeAgents.some(agent => agent.player.id === id) ||
    Object.values(pool.runtimeByClubId).some(c => c.paidTrial?.id === id ||
      c.fullRoster.some(p => p.id === id) || c.academy?.some(p => p.id === id));
}

// Evaluate a paid audition, not an immediate starting role. Use only current
// ability, published performances and actual needs, never hidden potential.
export function trialOpening(s: GameSession, region: string, role: TeammateRole, id: string, international = false) {
  const definition = getClub(id);
  if (!definition || definition.isRival || academyParentId(id) || id === s.player.team?.clubId) return;
  const club = clubForSeason(definition, s);
  if ((club.tier !== 'semi-pro' && club.tier !== 'pro') || club.clubArchetype === 'legacy-giant') return;
  if ((!sameMacroRegion(region, club.region) && !international) ||
      (club.originPreference === 'local-core' && region !== club.region)) return;
  const buyer = previewClubRuntime(s, id);
  const orgId = organizationId(buyer);
  if (buyer.paidTrial || buyer.business?.status === 'distressed' || buyer.business?.status === 'cutting' ||
      s.worldClubs?.league?.closures.some(c => c.orgId === orgId)) return;
  const starter = buyer.fullRoster.find(p => p.status === 'starter' && p.role === role);
  if (!starter || buyer.rebuildCorePlayerId === starter.id) return;
  return { club, buyer, starter, orgId };
}

function vacancy(s: GameSession, m: WorldPlayer, id: string) {
  if (id === s.player.pendingOffer?.clubId || id === s.player.pendingApplication?.clubId ||
      id === s.player.amateurScout?.clubId) return;
  const target = trialOpening(s, m.region, m.role, id);
  if (!target) return;
  const { buyer } = target;
  const terms = signingTerms(m, buyer, s.player.year, true);
  if (!terms || (buyer.business && buyer.business.balance < terms.signingBonus + terms.salary)) return;
  return { ...target, terms };
}

export function scoutingClub(s: GameSession, member: WorldPlayer): TrialOffer | undefined {
  const a = s.player.amateur;
  if (!s.worldClubs || s.player.team || !a?.wins || !a.matches || a.id !== member.clubId ||
      !a.members.some(m => m.id === member.id) || alreadySigned(s, member.id)) return;
  const ranking = s.worldClubs.annualRanking;
  const row = ranking?.season === s.player.year ? ranking.records[member.id] : undefined;
  const rating = row?.matches ? row.ratingSum / row.matches : undefined;
  const skill = roleStrength(member);
  // A replacement can't take credit for games played by their predecessor.
  if (rating == null ? member.joinedRound > a.formedRound || skill < 5.8 : rating < 0.98) return;
  const standout = (row?.matches ?? 0) >= 3 && (rating ?? 0) >= 1.14 && (a.titles > 0 || a.wins >= 3);
  const audition = skill + Math.min(2, ((rating ?? 1) - 1) * 5) + Math.min(1, (row?.highlights ?? 0) * 0.25);
  let best: { score: number; offer: TrialOffer } | undefined;
  for (const clubId of registeredClubs(s)) {
    const target = vacancy(s, member, clubId);
    if (!target) continue;
    const { club, buyer, starter, orgId } = target;
    if (club.tier === 'pro' && !standout) continue;
    const gap = roleStrength(starter) - audition;
    if (gap > 3 || audition < 5) continue;
    const needed = deriveRosterNeed(buyer).neededRoles.includes(member.role);
    const score = (club.region === member.region ? 3 : 0) + (needed ? 2 : 0) + (club.tier === 'pro' ? 4 : 0)
      + Math.max(0, -buyer.currentForm / 20) + Math.max(0, starter.age - 26) * 0.25 - gap;
    if (!best || score > best.score || (score === best.score && clubId < best.offer.clubId)) {
      best = { score, offer: { clubId, name: club.name, orgId } };
    }
  }
  return best?.offer;
}

export function signScoutedMember(s: GameSession, member: WorldPlayer, offer: TrialOffer): boolean {
  const a = s.player.amateur;
  if (!s.worldClubs || s.player.team || s.player.pendingMatch || !a || member.clubId !== a.id ||
      !a.members.some(m => m.id === member.id) || !registeredClubs(s).has(offer.clubId) ||
      alreadySigned(s, member.id)) return false;
  // Several weeks can pass while the five finish a competition. A new
  // organisation occupying the old league slot never inherits that invitation.
  const target = vacancy(s, member, offer.clubId);
  if (!target || target.orgId !== (offer.orgId ?? offer.clubId) || target.club.name !== offer.name) return false;
  const { year, round } = s.player;
  const pool = activateClubRuntime(s, offer.clubId, 'amateur-trial').worldClubs!;
  const team = pool.runtimeByClubId[offer.clubId]!;
  const signed = completeSigning(member, team, a.name, target.terms, year, round);
  const untilSeason = year + Number(seasonStart(year + 1, s.player) - round < 8);
  const paidTrial: WorldPlayer = {
    ...signed.member, status: 'trial',
    market: { ...signed.member.market!, untilSeason },
  };
  const summary = `${member.name} 离开${a.name}，加盟${offer.name}参加一队带薪试训，位置是 ${member.role}。`;
  const record: TransferRecord = {
    id: `amateur-trial:${year}:${member.id}`, season: year, type: 'poach',
    playerId: member.id, fromClubId: a.id, toClubId: offer.clubId, summary,
  };
  const signing = {
    id: record.id, season: year, kind: 'signing' as const, text: summary, playerId: member.id,
    playerName: member.name, clubId: offer.clubId, orgId: target.orgId, clubName: offer.name, fromClubId: a.id,
  };
  s.worldClubs = {
    ...pool,
    runtimeByClubId: { ...pool.runtimeByClubId, [offer.clubId]: { ...signed.buyer, paidTrial } },
    market: {
      season: pool.market?.season ?? pool.season, freeAgents: pool.market?.freeAgents ?? [],
      stories: [signing, ...(pool.market?.stories ?? [])].slice(0, STORY_LIMIT),
    },
  };
  s.transferHistory = [record, ...(s.transferHistory ?? [])].slice(0, TRANSFER_HISTORY_LIMIT);
  return true;
}
