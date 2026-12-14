import { CLUBS, getClub } from '../data/clubs.js';
import { academyParentId } from '../../../shared/clubNames.js';
import { clubCapital, clubHeritage } from '../data/clubIdentity.js';
import type { Club, ClubTier, EventDef, GameSession, Player, TransferRumor } from '../types.js';
import { STAGE_ORDER } from './constants.js';
import { clubForSeason, resolveClubDisplayInfo } from './worldClubs.js';

const TIERS: ClubTier[] = ['youth', 'semi-pro', 'pro', 'top'];

export function isPoachEvent(id: string): boolean {
  return id === 'chain-rival-poach' || id === 'chain-team-promote-offer';
}

// A transfer-window bid can fast-track a player, or move them laterally
// between elite clubs. Ordinary approaches must meet the higher club's gates.
export function poachCandidate(player: Player, session: GameSession | undefined, definition: Club, windowBid = false): Club | null {
  if (definition.isRival || !player.team || player.team.clubId === definition.id || player.pendingOffer || player.pendingApplication ||
    player.tags.includes('transfer-ban') || player.stage === 'retired' || player.stage === 'rookie') return null;
  const club = clubForSeason(definition, session);
  const higher = TIERS.indexOf(club.tier) > TIERS.indexOf(player.team.tier);
  const callUp = academyParentId(player.team.clubId) === club.id;
  const lateral = windowBid && player.team.tier === 'top' && club.tier === 'top' &&
    (clubCapital(club) >= 80 || clubHeritage(club) >= 80);
  if (!higher && !lateral) return null;
  if (!(callUp && windowBid) && (player.fame ?? 0) < (club.requiredFame ?? 0)) return null;
  if (!windowBid && STAGE_ORDER.indexOf(player.stage) < STAGE_ORDER.indexOf(club.requiredStage)) return null;
  const display = session ? resolveClubDisplayInfo(session, club.id) : undefined;
  const identity = display ?? club;
  return { ...club, name: identity.name, tag: identity.tag, region: identity.region };
}

function currentRumor(rumor: TransferRumor, player: Player): boolean {
  return !rumor.resolved && rumor.playerId === 'player' && rumor.type === 'poach' &&
    rumor.fromClubId === player.team?.clubId && rumor.season === player.year;
}

export function poachTarget(player: Player, session?: GameSession): Club | null {
  if (!player.team || player.pendingOffer || player.tags.includes('poach-cd')) return null;
  const rumor = session?.transferRumors?.find((entry) => currentRumor(entry, player));
  if (rumor) {
    const buyer = getClub(rumor.toClubId);
    return buyer ? poachCandidate(player, session, buyer, true) : null;
  }
  if (player.team.tier === 'top') return null;
  let alternative: Club | null = null;
  for (const definition of CLUBS) {
    const candidate = poachCandidate(player, session, definition);
    if (!candidate) continue;
    if (candidate.isRival) return candidate;
    alternative ??= candidate;
  }
  return alternative;
}

export function poachEvent(event: EventDef, club: Club, player: Player): EventDef {
  if (player.team && academyParentId(player.team.clubId) === club.id) {
    return { ...event, title: '一队的邀请', narrative: `${club.name} 一队教练看过你在青训队的比赛，想和你谈谈升入一队的位置和合同。` };
  }
  const kind = club.tier === player.team?.tier ? '同在顶级联赛的' : '更高级别的';
  const narrative = event.id === 'chain-rival-poach'
    ? `${kind}${club.name} 正在补强阵容。对方看过你的比赛，希望和你谈谈转会条件。`
    : `${club.name} 的经理发来邮件，邀请你聊聊加盟这支更高级别战队的条件。`;
  return { ...event, narrative };
}

// promote-eligible was once persisted with no expiry. Never let that marker
// generate a new approach or keep an expired bid blocking future windows.
export function cleanPoachState(session: GameSession): GameSession {
  const player = session.player;
  const staleFlag = player.tags?.includes('promote-eligible') || player.tagExpiry?.['promote-eligible'] !== undefined;
  const live = session.transferRumors?.find((entry) => currentRumor(entry, player));
  const hasBid = live && poachTarget(player, session);
  const staleForce = player.forceNextEvent === 'chain-rival-poach' && !hasBid;
  const expired = (rumor: TransferRumor) => rumor.playerId === 'player' && rumor.type === 'poach' &&
    !rumor.resolved && (!hasBid || live?.id !== rumor.id);
  if (!staleFlag && !staleForce && !session.transferRumors?.some(expired)) return session;
  const tagExpiry = { ...player.tagExpiry };
  delete tagExpiry['promote-eligible'];
  return {
    ...session,
    player: {
      ...player, tagExpiry, tags: (player.tags ?? []).filter((tag) => tag !== 'promote-eligible'),
      forceNextEvent: staleForce ? null : player.forceNextEvent,
    },
    transferRumors: session.transferRumors?.map((rumor) => expired(rumor) ? { ...rumor, resolved: true } : rumor),
  };
}
