import type { ClubTier } from './game.js';

// A team's competitive tier is separate from the player's career stage.
export const CLUB_TIER_LABELS = {
  youth: '青训', 'semi-pro': '三线', pro: '二线', top: '一线',
} as const satisfies Record<ClubTier, string>;

export const CLUB_NAMES_VERSION = 4;

// Permanent keys keep saves, historic lineups and generated player IDs stable.
// Use this same directory for the opening league and childhood broadcasts.
const identities = {
  'silver-wolves': ['银狼电竞', 'SLW'],
  'first-light': ['启明电竞', 'FST'],
  'rising-force': ['崛起之力', 'RF'],
  'iron-wolves': ['黑砧', 'ANV'],
  'pacific-storm': ['太平洋风暴', 'PS'],
  'apex-gaming': ['Apex Gaming', 'APX'],
  'phantom-esports': ['Phantom Esports', 'PHT'],
  'dragon-corp': ['龙腾电竞', 'DRG'],
  'titan-corp': ['Red Orbit', 'RDO'],
  'neon-dynasty': ['Neon Dynasty', 'NDY'],
  'sovereign': ['Sovereign', 'SVR'],
  'summit-force': ['峰力战队', 'SUM'],
  'boreal-unit': ['北境小队', 'BRL'],
  'mountain-guard': ['山岗守卫', 'MTG'],
  'steppe-brothers': ['五骑', '5R'],
  'china-lights': ['华光电竞', 'CLT'],
  'oceanic-core': ['南十字', 'SCX'],
  'sea-reach': ['远洋之触', 'SRT'],
  'south-surge': ['南潮战队', 'SUG'],
  'cis-echo': ['回声战队', 'ECO'],
  'desert-squad': ['沙漠小队', 'DST'],
  'mars-esports': ['火星电竞', 'MRS'],
  'northlight': ['北灯战队', 'NLT'],
  'sandstorm': ['沙暴电竞', 'SND'],
  'ocean-elite': ['海洋精英', 'OEL'],
  'mongol-pride': ['戈壁隼', 'GBF'],
  'eastwave': ['东波电竞', 'EWT'],
  'brazillian-dawn': ['巴西黎明', 'BRD'],
  'cis-tide': ['东欧潮汐', 'CST'],
  'nova-titan': ['Hexwing', 'HXW'],
  'zenith-legacy': ['天生赢家', 'B2W'],
  'meteor-prime': ['Skyfold', 'SKF'],
  'steppe-titan': ['苍鳞', 'AZS'],
  'oasis-guard': ['绿洲守卫', 'OAS'],
  'arctic-surge': ['极地浪潮', 'ARC'],
  'crown-line': ['王冠线', 'CWL'],
  'starforge': ['星锻战队', 'SFG'],
  'river-dragon': ['林境', 'LNS'],
  'canopy': ['Mata Alta', 'MTA'],
  'burrow': ['Burrow', 'BRW'],
  'gilded-kite': ['Gilded Kite', 'GKT'],
} as const;

// The slot, not its current division, identifies a junior roster. Replacing
// the senior organisation also replaces its academy in the same two slots.
const academies = {
  'local-wolves': 'silver-wolves',
  'school-team': 'first-light',
  'cyber-academy': 'dragon-corp',
  'regional-youth': 'river-dragon',
  'aurora-academy': 'titan-corp',
  'rift-academy': 'meteor-prime',
  'mongol-academy': 'mongol-pride',
  'sea-academy': 'eastwave',
  'morning-fox': 'nova-titan',
  'golden-grain': 'zenith-legacy',
  'frost-academy': 'steppe-titan',
  'quays-academy': 'sovereign',
  'rio-academy': 'neon-dynasty',
} as const satisfies Record<string, keyof typeof identities>;

export type OpeningClubKey = keyof typeof identities | keyof typeof academies;

const parents = new Map(Object.entries(academies).map(([junior, parent]) => ['club-' + junior, 'club-' + parent]));
const juniors = new Map([...parents].map(([junior, parent]) => [parent, junior]));

export const academyParentId = (clubId: string) => parents.get(clubId);
export const academyClubId = (clubId: string) => juniors.get(clubId);

export function academyIdentity(name: string, tag: string) {
  return { name: name + (/[a-z0-9]$/i.test(name) ? ' 青训' : '青训'), tag: tag + 'J' };
}

export function openingClub(key: OpeningClubKey) {
  const id = 'club-' + key;
  if (Object.hasOwn(academies, key)) {
    const parent = academies[key as keyof typeof academies];
    const [name, tag] = identities[parent];
    return { id, ...academyIdentity(name, tag) };
  }
  const [name, tag] = identities[key as keyof typeof identities];
  return { id, name, tag };
}

export function openingClubById(id: string) {
  if (!id.startsWith('club-')) return;
  const key = id.slice(5);
  if (Object.hasOwn(identities, key) || Object.hasOwn(academies, key)) return openingClub(key as OpeningClubKey);
}
