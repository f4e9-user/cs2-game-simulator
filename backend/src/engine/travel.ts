import { DEFAULT_HOUSING_CITY_ID } from '../data/housing.js';
import { amateurFee } from '../../../shared/amateur.js';
import type { AmateurTravel } from '../../../shared/amateurTravel.js';
import { getTournament, type Tournament } from '../data/tournaments.js';
import type { HousingCityId, Player } from '../types.js';

export type TravelRegionKey =
  | 'local'
  | 'apac'
  | 'europe'
  | 'north-america'
  | 'south-america'
  | 'mena'
  | 'oceania'
  | 'global';

export interface TournamentTravelContext {
  tournamentName: string;
  venueLabel: string;
  venueKey: TravelRegionKey;
  distance: 'same-region' | 'cross-region';
  hasCityVenue: boolean;
}

const LOCAL_HOUSING_REGION: Record<HousingCityId, TravelRegionKey> = {
  'local-city': 'local',
  'regional-hub': 'apac',
  'major-hub': 'apac',
  'low-cost-city': 'local',
};

const CITY_REGION_MAP: Record<string, TravelRegionKey> = {
  Cologne: 'europe',
  Katowice: 'europe',
  Rotterdam: 'europe',
  London: 'europe',
  Bucharest: 'europe',
  Helsinki: 'europe',
  Prague: 'europe',
  Lisbon: 'europe',
  Warsaw: 'europe',
  Stockholm: 'europe',
  Belgrade: 'europe',
  Krakow: 'europe',
  Sofia: 'europe',
  Brno: 'europe',
  Porto: 'europe',
  Atlanta: 'north-america',
  Dallas: 'north-america',
  Shanghai: 'apac',
  Shenzhen: 'apac',
  Chengdu: 'apac',
  Wuhan: 'apac',
  Hangzhou: 'apac',
  Busan: 'apac',
  Manila: 'apac',
  Taipei: 'apac',
  Osaka: 'apac',
  Singapore: 'apac',
  Kuala: 'apac',
  Melbourne: 'oceania',
  Abu: 'mena',
  Dubai: 'mena',
  Astana: 'apac',
  Rio: 'south-america',
};

export function normalizeTravelRegionKey(value?: string): TravelRegionKey {
  if (!value) return 'local';
  const lower = value.toLowerCase();
  if (value === '本地' || lower.includes('local')) return 'local';
  if (value === '亚太' || value === '中国' || value === '东南亚' || value === '蒙古' || lower.includes('asia') || lower.includes('east asia')) {
    return 'apac';
  }
  if (value === '欧洲' || value === 'CIS / 东欧' || lower.includes('europe') || lower.includes('cis')) return 'europe';
  if (value === '北美' || lower.includes('north america')) return 'north-america';
  if (value === '南美' || lower.includes('south america')) return 'south-america';
  if (value === '中东' || lower.includes('mena') || lower.includes('middle east')) return 'mena';
  if (value === '大洋洲' || lower.includes('oceania')) return 'oceania';
  return 'global';
}

function venueRegionKey(name?: string, region?: string): TravelRegionKey {
  if (!name) return normalizeTravelRegionKey(region);
  if (CITY_REGION_MAP[name]) return CITY_REGION_MAP[name]!;
  const cityPrefix = Object.keys(CITY_REGION_MAP).find((city) => name.includes(city));
  if (cityPrefix) return CITY_REGION_MAP[cityPrefix]!;
  return normalizeTravelRegionKey(region);
}

function homeRegionKey(player: Player): TravelRegionKey {
  if (player.team?.region) return normalizeTravelRegionKey(player.team.region);
  return LOCAL_HOUSING_REGION[player.housing?.cityId ?? DEFAULT_HOUSING_CITY_ID];
}

const CITY_NAMES: Record<string, string> = {
  Chengdu: '成都', Wuhan: '武汉', Hangzhou: '杭州', Busan: '釜山', Manila: '马尼拉', Taipei: '台北',
  Krakow: '克拉科夫', Sofia: '索非亚', Brno: '布尔诺', Porto: '波尔图', Melbourne: '墨尔本',
  Rotterdam: '鹿特丹', Dubai: '迪拜', Helsinki: '赫尔辛基', Prague: '布拉格', Lisbon: '里斯本',
  Warsaw: '华沙', Osaka: '大阪', 'Kuala Lumpur': '吉隆坡',
};

// Grassroots fixtures with a server region but no host city are played online.
// Higher-tier LAN events can be announced with only a region as their venue.
function onlineCup(t: Tournament): boolean {
  return !t.city && (t.tier === 'c' || t.tier === 'b' || t.tier === 'a');
}

/** Quote once before committing. The booking covers all five return journeys
 * and the first competition week. The organiser hosts the playoff week. */
export function amateurTravelQuote(p: Player, t: Tournament): AmateurTravel {
  const inHomeCity = !p.housing?.cityId || p.housing.cityId === 'local-city';
  const homeCity = inHomeCity ? p.lifeStory?.birthplace.split(' · ').at(-1) : undefined;
  const home = inHomeCity ? normalizeTravelRegionKey(p.originRegion) : homeRegionKey(p);
  return travelPlan(t, home, homeCity, amateurFee(t.tier));
}

// Clubs pay their own travel bill, including for fixtures with no human team.
// Never use the player's home or bill an amateur registration fee to a club.
export function clubTravelExpense(region: string | undefined, t: Tournament): number {
  return travelPlan(t, normalizeTravelRegionKey(region), undefined, 0).total;
}

function travelPlan(t: Tournament, home: TravelRegionKey, homeCity: string | undefined, entry: number): AmateurTravel {
  if (onlineCup(t)) {
    return { kind: 'online', destination: '线上', nights: 0, entry, transport: 0, lodging: 0, total: entry };
  }
  const destination = (t.city && CITY_NAMES[t.city]) || t.city || t.region || '赛事场馆';
  const venue = venueRegionKey(t.city, t.region);
  // An unspecified hometown never implies a long-haul trip.
  const cross = home !== 'local' && home !== 'global' && home !== venue;
  const kind = homeCity === destination ? 'local' : cross ? 'international' : 'regional';
  const transport = kind === 'local' ? 1 : kind === 'regional' ? 2 : 6;
  // Book from the evening before the opener to the end of its plan.
  const nights = kind === 'local' ? 0 : Math.max(1, 8 - (t.firstDay ?? 7));
  const lodging = nights; // Five budget beds at ¥200 per player per night.
  return { kind, destination, nights, entry, transport, lodging, total: entry + transport + lodging,
    ...(nights && t.bracket.length > 2 ? { playoffLodgingCovered: true } : {}) };
}

function buildTournamentTravelContext(player: Player, options?: { requireMatchWeek?: boolean }): TournamentTravelContext | null {
  const pendingMatch = player.pendingMatch;
  if (!pendingMatch) return null;
  if (
    options?.requireMatchWeek !== false &&
    (pendingMatch.resolveYear !== (player.year ?? 1) || pendingMatch.resolveWeek !== (player.week ?? 1))
  ) {
    return null;
  }
  const tournament = getTournament(pendingMatch.tournamentId);
  const quote = pendingMatch.amateurTravel;
  if (!tournament || (quote ? quote.kind === 'online' || quote.kind === 'local' : onlineCup(tournament))) return null;
  const venueKey = venueRegionKey(tournament.city, tournament.region);
  const homeKey = homeRegionKey(player);
  return {
    tournamentName: tournament.displayName,
    venueLabel: tournament.city ?? tournament.region ?? '异地赛场',
    venueKey,
    distance: (quote ? quote.kind === 'international' : venueKey !== homeKey) ? 'cross-region' : 'same-region',
    hasCityVenue: Boolean(tournament.city),
  };
}

export function tournamentTravelContext(player: Player): TournamentTravelContext | null {
  return buildTournamentTravelContext(player, { requireMatchWeek: true });
}

export function awayTournamentTravelContext(player: Player): TournamentTravelContext | null {
  const context = tournamentTravelContext(player);
  return context?.distance === 'cross-region' || player.pendingMatch?.amateurTravel?.kind === 'regional' ? context : null;
}

export function pendingAwayTournamentTravelContext(player: Player): TournamentTravelContext | null {
  const context = buildTournamentTravelContext(player, { requireMatchWeek: false });
  return context?.distance === 'cross-region' || player.pendingMatch?.amateurTravel?.kind === 'regional' ? context : null;
}

export function tournamentTravelEventTags(ctx: TournamentTravelContext): string[] {
  const tags = ['travel-away', `travel-venue-${ctx.venueKey}`];
  if (ctx.distance === 'same-region') tags.push('travel-regional');
  if (ctx.distance === 'cross-region') tags.push('travel-cross-region');
  if (ctx.hasCityVenue) tags.push('travel-city');
  if (ctx.hasCityVenue && ctx.distance === 'cross-region') tags.push('travel-city-hot');
  return tags;
}
