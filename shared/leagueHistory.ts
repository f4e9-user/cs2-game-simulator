import { academyClubId, openingClub, openingClubById, type OpeningClubKey } from './clubNames.js';

/** The first playable season follows the last archived calendar year. */
export { FIRST_SEASON_YEAR } from './calendar.js';

export interface ChildhoodFinal {
  id: string;
  year: number;
  event: string;
  clubId: string;
  clubName: string;
  opponentName: string;
  playerId: string;
  playerName: string;
  academyId: string;
  academyName: string;
  highlight: string;
}

interface PlayerIdentity {
  id: string;
  name: string;
}

type Member = [name: string, age: number, joined: number, region?: string];

function team(key: OpeningClubKey, former: string[], ...members: Member[]) {
  const { id, name } = openingClub(key);
  return {
    id,
    name,
    former: former.map((name, i) => ({ id: id + ':alumni-' + (i + 1), name })),
    members: members.map(([name, age, joined, region], i) => ({
      id: id + ':starter-' + (i + 1),
      name,
      age,
      joined,
      region,
    })),
  };
}

// Only the players with recorded careers are fixed. Younger signings and
// academy intakes still differ between worlds. Former starters have distinct
// identities even when their old seat is occupied by a new opening player.
const original = {
  north: team('northlight', ['Veldt', 'Istral', 'Dewfall', 'Skaal', 'Yrke'], ['Lysken', 31, 2015]),
  apex: team(
    'apex-gaming',
    ['Helve', 'IrwinX', 'Iverly', 'Asten', 'Glean'],
    ['Serein', 28, 2022],
    ['Lumio', 23, 2023],
  ),
  star: team('starforge', ['Fortel', 'Yardo', 'Mavor', 'Rendel', 'Esker']),
  crown: team('crown-line', ['Karstic', 'Kepper', 'Draev', 'Windel', 'OldOak']),
  summit: team('summit-force', ['Mavell', 'Roonic', 'Firrel', 'Rovel', 'Murn']),
  dawn: team('brazillian-dawn', ['Guaro', 'Furico', 'Ravinho', 'TotemX', 'Sanlu'], ['Ramilho', 29, 2016]),
  neon: team(
    'neon-dynasty',
    ['Kairyu', 'Moonry', 'Toger', 'KylinQ', 'Fenko'],
    ['RindoX', 28, 2016, '亚太'],
    ['Moriha', 26, 2019, '亚太'],
    ['Tenryu', 23, 2021, '亚太'],
    ['Umeji', 20, 2024, '亚太'],
  ),
  titan: team(
    'titan-corp',
    ['HearthX', 'Lorvic', 'Baskel', 'Jorund', 'Pinelight'],
    ['KestrelV', 27, 2017],
    ['AldrinQ', 30, 2017],
    ['Norvell', 26, 2018],
    ['Ilyon', 23, 2022],
  ),
  tide: team(
    'cis-tide',
    ['Zorik', 'Druzh', 'Tovek', 'KapelX', 'Lekta'],
    ['Veynik', 29, 2017],
    ['Ostrox', 27, 2017],
  ),
  meteor: team(
    'meteor-prime',
    ['QuillN', 'Evern', 'GlazeK', 'Vastin', 'Ulren'],
    ['Orryn', 28, 2018],
    ['Fjordy', 26, 2018],
    ['Lockwell', 24, 2022],
    ['Daynine', 22, 2023],
  ),
  zenith: team(
    'zenith-legacy',
    ['初九', '十渡', '寻山', '风核', '长风客'],
    ['鹤鸣', 25, 2019, '中国'],
    ['浮光', 28, 2019, '中国'],
    ['小寒', 24, 2021, '中国'],
    ['星渡', 21, 2024, '中国'],
  ),
  reign: team(
    'sovereign',
    ['LucentV', 'QuavoN', 'Havron', 'Terlo', 'Pluver'],
    ['HollowayX', 26, 2019, '北美'],
    ['Kendry', 27, 2019, '北美'],
    ['TailwindQ', 23, 2022, '北美'],
    ['Yestin', 21, 2023, '北美'],
  ),
  arctic: team(
    'arctic-surge',
    ['Kipry', 'BarrowX', 'TellerJ', 'Snowke', 'Reevo'],
    ['Lowtide', 26, 2022, '北美'],
    ['Narwhale', 24, 2022, '北美'],
    ['GoldrushQ', 23, 2022, '北美'],
    ['Wexley', 19, 2025, '北美'],
  ),
  nova: team(
    'nova-titan',
    ['Sirrus', 'Thornby', 'Avenic', 'BerylX', 'Merril'],
    ['Veylor', 23, 2020],
    ['Albrin', 27, 2020],
    ['Skeld', 26, 2022],
    ['Hedren', 22, 2023],
    ['Rylix', 19, 2025],
  ),
  steppe: team(
    'steppe-titan',
    ['ErdenQ', 'BaatuX', 'AyalK', 'MergenV', 'GobiX'],
    ['Orkhii', 24, 2020, '蒙古'],
    ['Tavun', 25, 2020, '蒙古'],
    ['Khular', 24, 2023, '蒙古'],
    ['Khurai', 20, 2024, '蒙古'],
    ['UudamX', 19, 2024, '蒙古'],
  ),
};

// Existing careers keep their original starter IDs, names, medals and academy links.
// Only the changed entries are overridden in the second edition.
const revised = {
  ...original,
  zenith: team('zenith-legacy', ['Krylo', 'Viter', 'Dovek', 'Lisko', 'Zhur'],
    ['Zoryn', 25, 2019], ['Volnyk', 28, 2019], ['KlymX', 24, 2021],
    ['AlvikQ', 23, 2023, '欧洲'], ['Veskar', 22, 2024, '欧洲']),
  reign: team('sovereign', ['LindQ', 'QuavoN', 'Havron', 'Terlo', 'Pluver'],
    ['HollowayX', 26, 2019, '北美'], ['Kendry', 27, 2019], ['Sverik', 23, 2022], ['Yestin', 21, 2023]),
  arctic: team('arctic-surge', ['Kipry', 'Barin', 'Teler', 'Snezh', 'Revko'],
    ['Nizov', 26, 2022], ['Klyuch', 24, 2022], ['RudenX', 23, 2022], ['Kovalyn', 19, 2025]),
  steppe: team('steppe-titan', ['MorozX', 'Talas', 'ZorinV', 'Kamen', 'Borik'],
    ['Snegyr', 24, 2020], ['Vovyk', 25, 2020], ['Skvor', 24, 2023], ['Tishko', 20, 2024], ['IskraV', 19, 2024]),
  neon: team('neon-dynasty', ['Tucano', 'BrenoX', 'Prado', 'Lago', 'Ouro'],
    ['Luzito', 28, 2019], ['SavioQ', 26, 2019], ['Vento', 23, 2021], ['Brazin', 20, 2024]),
  steppeRising: team('mongol-pride', ['ErdenQ', 'BaatuX', 'AyalK', 'MergenV', 'GobiX'],
    ['Orkhii', 24, 2020], ['Tavun', 25, 2020], ['Khular', 24, 2023], ['Khurai', 20, 2024], ['UudamX', 19, 2024]),
  dragon: team('dragon-corp', ['老陆', '柯桥', '阿泉', '岩茶', '南星'],
    ['鹤鸣', 26, 2019], ['浮光', 28, 2020], ['小寒', 24, 2021], ['星渡', 21, 2024], ['潮生', 20, 2025]),
  river: team('river-dragon', ['桥西', '小林', '寻山', '风核', '长风客'],
    ['初九', 25, 2019], ['十渡', 26, 2019], ['白帆', 23, 2022], ['湛蓝', 20, 2023]),
  mars: team('mars-esports', ['锐角', '青松', '文竹', '火雨', '十月'], ['砾石', 26, 2020]),
  canopy: team('canopy', ['Ponto', 'LuaX', 'Flor', 'Brix', 'Jaja'],
    ['Oncinha', 26, 2019], ['Caju', 33, 2023], ['Valez', 25, 2020], ['Liekko', 26, 2025, '欧洲'], ['Yntyk', 21, 2025, 'CIS / 东欧']),
  burrow: team('burrow', ['Marlek', 'Skor', 'Helt', 'Venk', 'Filvi'],
    ['Jorni', 23, 2023], ['Halko', 23, 2021], ['Eiven', 25, 2025], ['Laskin', 20, 2023], ['Vexo', 22, 2022]),
  kite: team('gilded-kite', ['Basel', 'Qadar', 'Tamir', 'Dimko', 'Mahir'],
    ['Nivor', 28, 2025], ['Veldin', 25, 2025], ['KorinQ', 20, 2025, 'CIS / 东欧'], ['Dasko', 25, 2025], ['Mikkal', 24, 2025]),
  boreal: team('boreal-unit', ['Ervi', 'Elo', 'Laho', 'Sani', 'Korvi']),
  iron: team('iron-wolves', ['Kreis', 'Jarek', 'Tavin', 'Melo', 'Valek']),
  phantom: team('phantom-esports', ['Highsky', 'Brisk', 'Ripple', 'Dusk', 'Velox']),
};

type Club = keyof typeof revised;
interface HistoricalFinal extends Omit<ChildhoodFinal, 'academyId' | 'academyName' | 'highlight'> {
  opponentId: string;
  major: boolean;
  regional?: boolean;
  starters: PlayerIdentity[];
}

function buildArchive(legacy: boolean) {
  const teams = legacy ? { ...revised, ...original } : revised;
  const entries = Object.values(legacy ? original : revised);
  const openingLineups = new Map(entries.map(t => [t.id, t.members]));

  function final(year: number, event: string, winner: Club, runnerUp: Club, focus = 1, regional = false): HistoricalFinal {
    const club = teams[winner];
    const opponent = teams[runnerUp];
    // Both Brazilian titles in 2016 belong to the same five people under different banners.
    const lineup = !legacy && winner === 'neon' && year === 2016 ? teams.dawn : club;
    const starters = lineup.former.map((former, i) => {
      const member = lineup.members[i];
      return member && member.joined <= year ? { id: member.id, name: member.name } : former;
    });
    const star = starters[focus - 1]!;
    return {
      id: 'past-' + year + '-' + event,
      year,
      event,
      major: event.endsWith('Major'),
      ...(regional && { regional }),
      clubId: club.id,
      clubName: club.name,
      opponentId: opponent.id,
      opponentName: opponent.name,
      playerId: star.id,
      playerName: star.name,
      starters,
    };
  }

  // Major years and title distribution follow the 2013–25 roll of honours.
  // Other cups, matchups, names, lineups and individual honours are fictional.
  const historicalFinals: HistoricalFinal[] = [
    final(2013, '雪城 Major', 'north', 'star'),
    final(2014, '白塔 Major', 'apex', 'star'),
    final(2014, '莱茵 Major', 'star', 'north'),
    final(2014, '冬夜 Major', 'crown', 'star', 2),
    final(2015, '白塔 Major', 'north', 'star'),
    final(2015, '莱茵 Major', 'north', 'summit'),
    final(2015, '山城 Major', 'summit', 'zenith'),
    final(2016, '湖城 Major', 'dawn', 'zenith'),
    final(2016, '莱茵 Major', 'neon', legacy ? 'meteor' : 'phantom'),
    final(2017, '南湾 Major', 'titan', 'apex'),
    final(2017, '古都 Major', 'tide', 'dawn', 2),
    final(2017, '群峰大师赛', 'titan', 'tide', 2),
    final(2018, '港湾 Major', 'meteor', 'reign'),
    final(2018, '北海邀请赛', 'titan', 'north'),
    final(2018, '王桥 Major', 'titan', 'zenith'),
    final(2019, '白塔 Major', 'titan', legacy ? 'neon' : 'boreal', 3),
    final(2019, '海峡大师赛', 'neon', 'zenith'),
    final(2019, '铁城 Major', 'titan', legacy ? 'tide' : 'arctic'),
    final(2019, '洲际总决赛', 'reign', 'meteor'),
    ...(legacy ? [] : [final(2019, '姑苏地区杯', 'river', 'mars', 1, true)]),
    final(2020, '星港线上大师赛', 'zenith', 'neon'),
    final(2020, '欧陆线上杯', 'nova', 'titan'),
    ...(legacy ? [final(2020, '远东线上杯', 'steppe', 'zenith')] : [
      final(2020, '远东线上杯', 'steppeRising', 'river', 1, true),
      final(2020, '亚洲联赛总决赛', 'dragon', 'mars', 1, true),
      final(2020, '冰河杯', 'steppe', 'tide', 1, true),
    ]),
    final(2021, '海峡大师赛', 'neon', 'steppe', 2),
    final(2021, '北境 Major', 'zenith', legacy ? 'arctic' : 'iron'),
    final(2021, '洲际总决赛', 'zenith', 'titan', 3),
    final(2022, '钻城 Major', 'reign', 'zenith'),
    final(2022, '北海邀请赛', 'titan', 'reign', 4),
    final(2022, '海岸 Major', 'arctic', legacy ? 'apex' : 'boreal'),
    final(2022, '洲际总决赛', 'nova', 'titan'),
    final(2023, '花都 Major', 'nova', legacy ? 'star' : 'iron'),
    final(2023, '群峰大师赛', 'apex', 'north'),
    final(2023, '洲际总决赛', 'meteor', 'nova', 3),
    final(2024, '海门 Major', 'zenith', 'reign'),
    final(2024, '北海邀请赛', 'nova', 'zenith', 2),
    final(2024, '海峡大师赛', 'neon', 'steppe', 4),
    final(2024, '浦江 Major', 'steppe', 'reign', 5),
    final(2024, '洲际总决赛', 'reign', 'arctic', 3),
    final(2025, '群峰大师赛', 'arctic', 'meteor', 4),
    ...(legacy ? [
      final(2025, '星洲 Major', 'nova', 'steppe'),
      final(2025, '北海邀请赛', 'steppe', 'titan'),
    ] : [
      final(2025, '山城公开赛', 'burrow', 'kite'),
      final(2025, '多瑙河大师赛', 'kite', 'iron'),
      final(2025, '星洲 Major', 'nova', 'steppeRising'),
      final(2025, '白城邀请赛', 'dragon', 'titan'),
      final(2025, '北海邀请赛', 'steppeRising', 'kite'),
      final(2025, '锦城大师赛', 'canopy', 'nova'),
    ]),
    final(2025, '双城 Major', 'nova', 'reign'),
    final(2025, '洲际总决赛', 'nova', 'zenith', 5),
  ].reverse();

  // At ten the protagonist can watch a live final or an older recording.
  // Freeze IDs rather than list positions so saves survive catalogue sorting.
  const screenings: [number, Club, string][] = [
    [
      2019,
      'titan',
      '决胜图连丢五个赛点，暂停时 KestrelV 还在逗队友笑。下一个赛点，他赢下了一对一。',
    ],
    [
      2020,
      'zenith',
      `第二个加时，${teams.zenith.members[0]!.name} 一个人面对两名对手。解说刚说完「这分没了」，他就连拿两个人头，结束了比赛。`,
    ],
    [2020, 'nova', '开场介绍时，解说还念错了 17 岁新秀 Veylor 的名字。决赛结束时，直播间里刷满了他的 ID。'],
    [
      2019,
      'reign',
      'HollowayX 捧起奖杯时，镜头扫到台下。他爸爸穿着和他一样的队服，正举着手机拍他。',
    ],
    [
      2020,
      legacy ? 'steppe' : 'steppeRising',
      '赛后采访刚开始，隔壁房间就传来一阵欢呼。Orkhii 笑着解释，家里人看的直播比比赛慢了半分钟。',
    ],
    [
      2019,
      'neon',
      `合影前，${teams.neon.members[0]!.name} 忽然跑下了台。等他回来，身边多了个一直坐在台下的替补队员。`,
    ],
  ];

  if (!legacy) screenings.push(
    [2019, 'river', '苏州的比赛场地很小，前排观众伸手就能碰到选手。初九赢下最后一分，转身挨个跟他们击掌。'],
    [2020, 'dragon', '赛后，主持人放了一张十年前的观众席照片。鹤鸣一眼就认出了前排那个举着队旗的小孩，说那就是自己。'],
    [2020, 'steppe', '决胜图打到一半，Snegyr 在全场十个人里排倒数第一。比赛结束时，他的名字已经排到了最上面。'],
    [2018, 'meteor', '主场观众一遍遍喊着 Orryn 的名字。主持人把话筒递向看台，等了好一会儿才问出第一个问题。'],
  );

  const childhoodFinals: ChildhoodFinal[] = screenings.map(([year, key, highlight]) => {
    const { id, event, clubId, clubName, opponentName, playerId, playerName } = historicalFinals.find(
      (f) => f.year === year && f.clubId === teams[key].id && f.playerId === teams[key].members[0]!.id,
    )!;
    const academyId = academyClubId(clubId);
    const academy = academyId && openingClubById(academyId);
    if (!academy) throw new Error(`决赛主队缺少直属青训：${clubId}`);
    return {
      id,
      year,
      event,
      clubId,
      clubName,
      opponentName,
      playerId,
      playerName,
      academyId: academy.id,
      academyName: academy.name,
      highlight,
    };
  });

  return { openingLineups, historicalFinals, childhoodFinals };
}

export const HISTORY_EDITION = 2;
const active = buildArchive(false);
let previous: typeof active | undefined;
export function leagueHistoryFor(edition?: 1 | 2) {
  return edition === 1 ? (previous ??= buildArchive(true)) : active;
}
export const { openingLineups, historicalFinals, childhoodFinals } = active;
