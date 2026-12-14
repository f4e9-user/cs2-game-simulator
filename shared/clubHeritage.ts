import { openingClub } from './clubNames.js';

// These are pre-career stories about the original clubs. Look them up by
// organisation ID so a successor in the same league slot gets a fresh start.
export const clubHeritageById: Record<string, { origin: string; story: string }> = {
  [openingClub('northlight').id]: {
    origin: '瑞典',
    story: '瑞典五人组捧起了 2013 年首届 Major 的奖杯，又在 2015 年连夺两届 Major。',
  },
  [openingClub('apex-gaming').id]: {
    origin: '波兰',
    story: '2014 年，五名波兰选手在家乡观众的欢呼声中捧起了白塔 Major 奖杯。',
  },
  [openingClub('starforge').id]: {
    origin: '瑞典',
    story: '连续两届 Major 屈居亚军后，这支瑞典老队终于在 2014 年莱茵 Major 赢下决赛。',
  },
  [openingClub('crown-line').id]: {
    origin: '法国',
    story: '2014 年冬夜 Major 决赛，法国五人组击败卫冕冠军，为法国赛区捧回第一座 Major 奖杯。',
  },
  [openingClub('summit-force').id]: {
    origin: '法国',
    story: '2015 年从莱茵 Major 决赛败北到山城 Major 登顶，这支法国队只用了几个月。',
  },
  [openingClub('brazillian-dawn').id]: {
    origin: '巴西',
    story: `2016 年为巴西拿下首座 Major 奖杯后，五名首发一起转投了 ${openingClub('neon-dynasty').name}。`,
  },
  [openingClub('neon-dynasty').id]: {
    origin: '巴西',
    story: `2016 年从${openingClub('brazillian-dawn').name}转来的五名选手换上新队服，又在莱茵 Major 捧了一次杯。`,
  },
  [openingClub('titan-corp').id]: {
    origin: '丹麦',
    story: '2017 年拿下首冠后，这支丹麦队从 2018 年王桥到 2019 年铁城连续三届赢下 Major。',
  },
  [openingClub('cis-tide').id]: {
    origin: '哈萨克斯坦',
    story: '这支以三名哈萨克斯坦选手为核心的俄语队，在 2017 年古都 Major 爆冷夺冠。',
  },
  [openingClub('meteor-prime').id]: {
    origin: '美国',
    story: '2018 年港湾 Major 决赛打到加时，五名美国选手为北美赢下了第一座 Major 奖杯。',
  },
  [openingClub('zenith-legacy').id]: {
    origin: '乌克兰',
    story: '2009 年在乌克兰组队，2021 年首次捧起 Major 奖杯。2023 年改组为欧洲国际阵容，次年再度夺冠。',
  },
  [openingClub('sovereign').id]: {
    origin: '美国',
    story: '这支扎根欧洲的国际队在 2022 年拿下钻城 Major，五名首发来自五个不同的国家。',
  },
  [openingClub('arctic-surge').id]: {
    origin: '俄罗斯',
    story: '2022 年，这支东欧队以独立名义出战海岸 Major，靠耐心的慢节奏打法一路夺冠。',
  },
  [openingClub('nova-titan').id]: {
    origin: '法国',
    story: '2023 年在家门口拿下花都 Major 后，这支欧洲国际队又包揽了 2025 年的两座 Major 奖杯。',
  },
  [openingClub('steppe-titan').id]: {
    origin: '俄罗斯',
    story: '2024 年浦江 Major 决赛，一名从青训升上来的少年带着这支东欧队夺得队史首座 Major 奖杯。',
  },
  [openingClub('dragon-corp').id]: {
    origin: '中国',
    story: `这支老牌劲旅在 2009 年拿下中国区冠军，2018 年打进 Major 十六强，2025 年又在海外邀请赛决赛击败 ${openingClub('titan-corp').name} 夺冠。`,
  },
  [openingClub('river-dragon').id]: {
    origin: '中国',
    story: `2019 年在地区杯决赛击败${openingClub('mars-esports').name}，2025 年又从星洲 Major 第一阶段一路打进第三阶段。`,
  },
  [openingClub('mars-esports').id]: {
    origin: '中国',
    story: `2024 年浦江 Major，主场观众见证他们在生死战中淘汰了三届冠军${openingClub('northlight').name}。`,
  },
  [openingClub('mongol-pride').id]: {
    origin: '蒙古',
    story: '2025 年星洲 Major 屈居亚军后，这支蒙古队又闯进国际邀请赛决赛，这次他们带走了奖杯。',
  },
  [openingClub('canopy').id]: {
    origin: '巴西',
    story: '三名巴西老队员和两名外援在 2025 年磨合出默契，为南美赛区捧回了国际杯赛的奖杯。',
  },
  [openingClub('gilded-kite').id]: {
    origin: '沙特阿拉伯',
    story: '这家沙特俱乐部在欧洲组建了跨国阵容，2025 年拿下了队史首个国际杯赛冠军。',
  },
  [openingClub('burrow').id]: {
    origin: '德国',
    story: '这家德国俱乐部从欧洲各地招募青训苗子，2025 年一队夺得国际杯赛冠军时，主力里就有自家青训出身的选手。',
  },
};
