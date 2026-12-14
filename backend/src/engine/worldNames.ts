import type { Club } from '../types.js';
import { hashString } from './utils.js';

// Short in-game handles. Use the recruiting region only when creating a player.
// A later move or a club rebrand must not rewrite an existing identity.
function pool(starts: string, endings: string) {
  const left = starts.split(' ');
  const right = endings.split(' ');
  return { left, right, size: left.length * right.length };
}

const chinese = pool(
  '小 阿 大 南 北 初 青 白 长 竹 云 星 夏 晚 安 林 秋 见 清 江 岩 东 天 书 月',
  '野 川 舟 禾 远 宁 渡 风 山 雨 言 枫 阳 桥 鹿 森 岚 城 岛 鲸 尘 海 石 茶 迟',
);
const europe = pool(
  'V F R L T N Z M S H K D J Br Kr St Tr Fr Dr Fl Bl Sk Cl Gr Pr',
  'ano aro elio ilo inko enzo anik iksen oris evin iro ylke arik eiko eren osen aven orin enik axel ian esk ael eon ekko olf enno asko',
);
const americas = pool(
  'Sky Side Low High Wild Quick Cold Blue Red Sun Ghost Iron Ash Fire Wolf Moon Swift Day Snow Rain Sea West North Star Night',
  'line shift trail fall peak burn frost light rush hop wing drift break tide fox rock path dash echo walk glow hawk drop lane ride',
);
const southAmerica = pool(
  'Gui Fer Mar Leo Dani Thi Ca Teo Vi Mau Jo Rafa Fran Lu Nico',
  'zin zera xito lino zinho ko li to ra nho nico ki tto zito ka',
);
const pacific = pool(
  'Kai Rin So Ha Yuu Ra Ko Na Shi Ren A Ki Chi Wei Tae Jun Rei Jin Min Sa Nao Sho Lan Kyo Ken',
  'ji ro mi su sen ku ka rin to ra chi ya rei ko sei zen yu ri ta ne ru ki no te mei',
);
const steppe = pool('Alt Er Tem Batu Khur Teng Tul Sukh Bil Gan Bat Or Mon Nur Dor', 'ai ul un en khi gan shin ba at ar ee od an khan in');
const eastEurope = pool('Vlad Kol Mikh Ser Lev Mir Vad Pav Den Nik Rom Dim Rus Kir Vit', 'ik ko in ov sk ych an iy ex en uha ka iz yan o');
const middleEast = pool('Z N R H F K D S M T B J L Am Y', 'aid ade ir ian im alil ali ari ad az em an ayan abi air');

function regionalPool(region: string) {
  switch (region) {
    case '中国': case '本地': return chinese;
    case '北美': case '大洋洲': case 'NA': return americas;
    case '南美': case 'SA': return southAmerica;
    case '亚太': case '东南亚': case 'APAC': return pacific;
    case '蒙古': return steppe;
    case 'CIS / 东欧': case 'CIS': return eastEurope;
    case '中东': return middleEast;
    default: return europe;
  }
}

function nickname(names: ReturnType<typeof pool>, index: number): string {
  return names.left[index % names.left.length]! + names.right[Math.floor(index / names.left.length)]!;
}

export function starterName(club: Club, slot: number, rng: () => number): string {
  // The original generator consumed three draws in one branch and two in
  // the other. Preserve that sequence for age, skill and all later recruits.
  const branch = rng();
  const first = rng();
  const second = branch < 0.55 ? rng() : branch;
  const names = regionalPool(club.region);
  const roll = hashString(`${club.id}:${first}:${second}`);
  // Disjoint subsets for the five original starters prevent local collisions.
  const index = (roll % Math.floor(names.size / 5)) * 5 + (hashString(club.id) + slot) % 5;
  const name = nickname(names, index);
  return club.isRival ? `${club.tag}_${name}` : name;
}

export function academyName(region: string, rng: () => number, teammates: readonly { name: string }[]): string {
  const names = regionalPool(region);
  const start = hashString(`${rng()}:${rng()}`) % names.size;
  // Resolve collisions without consuming an extra draft roll.
  let offset = 0;
  while (offset < names.size) {
    const name = nickname(names, (start + offset) % names.size);
    if (!teammates.some(member => member.name === name)) return name;
    offset++;
  }
  return nickname(names, start);
}
