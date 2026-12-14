import { childhoodFinals, type ChildhoodFinal } from './leagueHistory.js';
import { drawChildhoodFavorite, replayDiscovery } from './childhoodFans.js';

// Only public childhood choices live here. The opening roll never determines talent.
export type TalentMode = 'realistic' | 'career' | 'prodigy';
export type LifePath = 'quick' | 'custom' | 'play';
type StartingSkill = 'agility' | 'intelligence' | 'mentality' | 'constitution' | 'experience';

const places = [
  ['本地小镇', '本地'], ['中国 · 成都', '中国'], ['中国 · 上海', '中国'], ['中国 · 西安', '中国'],
  ['蒙古 · 乌兰巴托', '蒙古'], ['马来西亚 · 吉隆坡', '东南亚'], ['韩国 · 首尔', '亚太'],
  ['丹麦 · 哥本哈根', '欧洲'], ['法国 · 里昂', '欧洲'], ['波兰 · 华沙', '欧洲'],
  ['哈萨克斯坦 · 阿拉木图', 'CIS / 东欧'], ['美国 · 西雅图', '北美'], ['巴西 · 圣保罗', '南美'],
  ['约旦 · 安曼', '中东'], ['澳大利亚 · 悉尼', '大洋洲'], ['乌克兰 · 基辅', 'CIS / 东欧'],
] as const;
const jobs = ['工厂技工', '教师', '社区医生', '工程师', '店主', '餐饮店员', '自由职业者', '全职照顾家庭'];
const friends = ['小满', '冬青', '阿洛', '小池', '橙子', '小五', '星星', '小北'];

export const backgroundOptions = {
  birthplace: places.map(([city]) => city),
  family: ['手头紧', '工薪家庭', '家境宽裕'],
  father: jobs,
  mother: jobs,
  parenting: ['看重成绩', '约定好就放手', '鼓励多尝试'],
};
export type LifeBackground = Record<keyof typeof backgroundOptions, string>;

export interface ChildhoodFavorite {
  finalId: string;
  kind: 'idol' | 'club' | 'none';
}

export type FanMoment =
  | 'academy' | 'academyDebut' | 'rejected' | 'joined' | 'debut' | 'opponent' | 'teammate'
  | 'rebuild' | 'academyClosed' | 'closed' | 'retired' | 'leftPro';

export interface Fandom extends ChildhoodFinal {
  kind: 'idol' | 'club';
  /** The old final always keeps its original lineup. Null means a free agent. */
  idolClub?: { clubId: string; clubName: string } | null;
  academyPromoted?: boolean;
  progress: { moment: FanMoment; year: number; week: number; day?: number; description: string }[];
}

export { replayName } from './childhoodFans.js';

export const replayScene = { age: 10, title: '放学后的决赛录像' };

export function replayMemory(story: Pick<LifeStory, 'birthplace' | 'friend'>, final: ChildhoodFinal, kind: ChildhoodFavorite['kind']) {
  const intro = replayDiscovery(story.birthplace, final, story.friend);
  const result = `${final.clubName} 击败 ${final.opponentName}，拿到了冠军。`;
  const wish = kind === 'idol'
    ? `你把 ${final.playerName} 的名字写在了笔记本上，想着有一天能和他做队友。`
    : kind === 'club'
      ? `从那天起，你就盼着先进入 ${final.academyName}，再升上一队，代表 ${final.clubName} 出场。`
      : '你们把最精彩的几个回合又看了一遍。';
  return { intro, result, wish };
}

export function childhoodWish(fan: Fandom) {
  return fan.kind === 'idol'
    ? `和 ${fan.playerName} 并肩打一场正式比赛`
    : `穿上 ${fan.clubName} 的队服打正赛`;
}

export function wishStatus(fan: Fandom, ended = false) {
  const reached = (moment: FanMoment) => fan.progress.some(p => p.moment === moment);
  if (reached('debut') || reached('teammate')) return '已圆梦';
  if (reached('retired')) return '偶像已退役';
  if (reached('leftPro')) return '偶像已告别职业赛场';
  if (reached('closed')) return '主队已解散';
  if (ended) return '留在心里的愿望';
  if (reached('joined')) return fan.kind === 'club' ? '签过主队，尚未出场' : '已同队，尚未同场';
  if (reached('academyDebut')) return '已获青训教练推荐';
  if (reached('academy')) return '已加入直属青训';
  if (reached('opponent')) return '已在赛场相遇';
  return '追梦中';
}

export interface LifeStoryInput {
  mode: TalentMode;
  path?: LifePath;
  roll?: number;
  background?: LifeBackground;
  answers?: string[];
  fandom?: ChildhoodFavorite;
}

export interface LifeStory {
  mode: TalentMode;
  path: LifePath;
  /** Ordered scene answers, absent on older careers. */
  choiceIds?: string[];
  fandom?: Fandom;
  originRegion: string;
  birthplace: string;
  family: string;
  parents: string;
  parenting: string;
  education: string;
  hobby: string;
  friend: string;
  firstCsAge: number;
  hours: number;
  support: number;
  passion: number;
  english: number;
  teamwork: number;
  milestones: { age: number; title: string; description: string }[];
  startMoneyDelta: number;
  statBonus: Partial<Record<StartingSkill, number>>;
}

function parentJob(parent: string, job: string) {
  return job === '全职照顾家庭' ? `${parent}在家照顾你` : `${parent}是${job}`;
}

function familyMemory(story: LifeStory) {
  const family = story.family === '工薪家庭' ? '你在一个工薪家庭长大' : story.family === '手头紧' ? '家里手头有点紧' : '你家境宽裕';
  const parenting = story.parenting === '约定好就放手'
    ? '只要遵守约定，家里人就让你自己做主'
    : story.parenting === '看重成绩' ? '家里人很看重你的学习成绩' : '家里人鼓励你多试试新鲜事';
  return `${family}。${story.parents}。${parenting}。`;
}

export function childhoodSummary(story: LifeStory) {
  const hobby = story.hobby === '足球' ? '踢足球' : story.hobby === '棋类' ? '下棋' : '在乐团排练';
  return `${familyMemory(story)}你${story.education}，课后喜欢${hobby}，最常一起玩的朋友叫${story.friend}。`;
}

type Changes = Partial<Pick<LifeStory, 'support' | 'passion' | 'english' | 'teamwork' | 'hours' | 'startMoneyDelta'>>;
interface Answer {
  id: string;
  label: string;
  memory: string | ((s: LifeStory) => string);
  practice: StartingSkill;
  change: Changes;
}
interface Scene {
  age: number;
  title: string;
  question: string;
  prompt: (s: LifeStory) => string;
  choices: Answer[];
}

function answer(id: string, label: string, memory: Answer['memory'], practice: StartingSkill, change: Changes): Answer {
  return { id, label, memory, practice, change };
}

// The client only chooses an option from the current scene.
// Each prompt and consequence is evaluated against the story so far.
export const childhoodScenes: Scene[] = [
  {
    age: 5, title: '下雨的周末',
    question: '下雨天在家玩什么？',
    prompt: () => '外面下了一上午的雨，家里人把小桌子收拾出来给你玩。',
    choices: [
      answer('puzzle', '拼一幅拼图', '你先把四个角都找了出来，午饭前就拼好了整条边。', 'intelligence', { support: 3 }),
      answer('theatre', '邀请邻居一起演木偶戏', '第一次张罗大家排练，你记住了每个人的台词。', 'mentality', { teamwork: 8 }),
      answer('ball', '把弹珠弹进纸杯里', '你把纸杯横放在桌子另一头，试了十几次，终于弹进去一颗。', 'agility', { passion: 3 }),
    ],
  },
  {
    age: 6, title: '接力赛的最后一棒',
    question: '接力赛上，队友掉棒了怎么办？',
    prompt: () => '运动会接力赛，你跑最后一棒。眼看就要交棒，前一棒的同学手一滑，接力棒掉在了地上。',
    choices: [
      answer('run', '接过棒，拼命往前追', '冲过终点时，你只差前面那个同学半步。你头一次嫌跑道太短。', 'constitution', { passion: 5 }),
      answer('cheer', '先喊一声「别急，我等你！」', '同学捡起棒，稳稳地交到你手上。跑完后，你们一起去给隔壁班的朋友加油。', 'mentality', { teamwork: 9 }),
      answer('retry', '赛后约队友一起练交接棒', '放学后，你俩在操场上来回跑，直到连续十次都没掉棒。', 'agility', { teamwork: 5, support: 2 }),
    ],
  },
  {
    age: 8, title: '新同学带来的桌游',
    question: '桌游说明全是英文，怎么办？',
    prompt: (s) => `新同学${s.friend}带来一盒桌游。你们把棋子摆了一桌，翻开说明书才发现，里面有好多不认识的英文单词。`,
    choices: [
      answer('translate', '和新同学一起查词典', (s) => `你和${s.friend}一人查词，一人抄规则。第二天，大家照着你们写的那张纸玩完了第一局。`, 'intelligence', { english: 17 }),
      answer('test', '照着插图先玩一局', (s) => `玩到一半，你和${s.friend}才发现棋盘摆反了。你俩笑了半天，又从头玩了一局。`, 'mentality', { teamwork: 9, passion: 2 }),
      answer('ask', '带回家，请家人一起看', (s) => `周五晚上，家里人陪你们把规则读了一遍。从那以后，${s.friend}常来你家玩桌游。`, 'intelligence', { support: 8, english: 5 }),
    ],
  },
  {
    age: 9, title: '课后的社团活动',
    question: '放学后想参加哪个社团？',
    prompt: () => '足球队、棋社和乐团都在周三下午活动，你只能报一个。',
    choices: [
      answer('足球', '跟着校队踢足球', '你在边路来回奔跑，渐渐学会观察队友的跑位。', 'constitution', { teamwork: 9 }),
      answer('棋类', '去棋社学下棋', '每次输棋，学长都会把棋子摆回去，问你刚才那步还能怎么走。', 'intelligence', { passion: 4 }),
      answer('乐器', '加入学校乐团', '刚进乐团时，你只顾着看自己的谱子。几次合练后，你跟着鼓点也能找准节拍了。', 'agility', { teamwork: 6 }),
    ],
  },
  {
    age: 10, title: '期末的课堂展示',
    question: '怎么向全班介绍你的爱好？',
    prompt: (s) => `期末展示的主题是「我的课余生活」。你想讲讲这一年在${s.hobby === '足球' ? '足球队' : s.hobby === '棋类' ? '棋社' : '乐团'}的经历。`,
    choices: [
      answer('偏爱外语', '录一段英语介绍', '为了录好那一分钟的英语介绍，你对着镜子练了好几个晚上。', 'mentality', { english: 24, support: 3 }),
      answer('擅长数理', '把练习记录画成图表', '你把每周的练习时间画成了柱状图。全班一眼就看出哪一周放了假。', 'intelligence', { support: 7 }),
      answer('喜欢写作', '写下和伙伴一起练习的趣事', '你把第一次练习时闹的笑话写进了作文。读到一半，你自己先笑了。', 'mentality', { teamwork: 7, support: 4 }),
    ],
  },
  {
    age: 11, title: '朋友约你玩 CS',
    question: '你想什么时候开始玩 CS？',
    prompt: (s) => `这一年，你和${s.friend}看了不少 CS 比赛。这周五放学，${s.friend}问你「周末咱俩也打一局？」`,
    choices: [
      answer('start', '11 岁，这周末就一起玩', (s) => `你和${s.friend}第一局就迷了路。还没打完，你们已经约好了明天接着玩。`, 'agility', { passion: 12 }),
      answer('study', '12 岁，先看一年比赛', '你一边看比赛一边记笔记，攒了整整一本。12 岁第一次玩 CS 时，地图上的地名你已经能叫出大半。', 'intelligence', { passion: 5, english: 6 }),
      answer('wait', '13 岁，先把时间留给社团', (s) => `接下来的两年，你把周末留给了社团活动。直到 13 岁，你才和${s.friend}打了第一局 CS。`, 'constitution', { support: 6, passion: -6 }),
    ],
  },
  {
    age: 13, title: '和家人商量游戏时间',
    question: '怎么和家人约定游戏时间？',
    prompt: (s) => `你${s.firstCsAge === 13 ? '刚开始玩 CS' : s.firstCsAge === 12 ? '玩 CS 已经一年了' : '玩 CS 已经两年了'}。晚饭时，家里人问你打算怎么安排学习和游戏时间。`,
    choices: [
      answer('calendar', '每天写完作业，按时间表练习', '你和家人把时间表贴在冰箱上。只要按时下线，第二天就不用再开口问能不能玩。', 'mentality', { support: 14, passion: 4, hours: 120 }),
      answer('weekend', '平时去运动，只在周末玩', (s) => `周一到周五放学后，你都去操场跑步。每到周六，${s.friend}准时上线等你。`, 'constitution', { support: 8, passion: -7, teamwork: 5 }),
      answer('ladder', '每天多练一会儿，月底看排名', '家里人答应先试一个月。后来每次吃晚饭，他们都要问一句「今天排名涨了吗？」', 'agility', { support: -9, passion: 10, hours: 240 }),
    ],
  },
  {
    age: 13, title: '第一次连败',
    question: '和朋友连输一下午，怎么办？',
    prompt: (s) => `你和${s.friend}连输了一个下午。最后一局，两个人都没说再见就下线了。`,
    choices: [
      answer('talk', '打个电话把话说开', (s) => `${s.friend}说，最后几局你俩一直在抢着指挥。你们约好下次轮着来。`, 'mentality', { teamwork: 12, passion: 3 }),
      answer('replay', '看录像，找找输在哪儿', (s) => s.education === '擅长数理' ? '你像做期末展示那样列了张表，发现同一个错竟然犯了五次。' : '你把最可惜的三个回合记了下来，第二天和朋友一起看了回放。', 'intelligence', { passion: 8, hours: 80 }),
      answer('break', '约朋友出去走走，明天再聊', '你俩绕着小区走了两圈，聊了一路学校里的趣事，谁也没提比分。', 'constitution', { support: 5, passion: -5, teamwork: 4 }),
    ],
  },
  {
    age: 14, title: '第一场社区赛',
    question: '社区赛快到了，你想做什么？',
    prompt: (s) => s.teamwork >= 55 ? '朋友们组队报了社区赛，想让你当队长。主办方也在招学生解说。' : '朋友们刚刚组队报了社区赛，第一次训练都还没约。主办方也在招学生解说。',
    choices: [
      answer('captain', '当队长，安排训练和分工', '你收齐了每个人的课表，好不容易才凑出一个五个人都有空的晚上。', 'intelligence', { teamwork: 12, hours: 70 }),
      answer('practice', '约一支更强的队伍打训练赛', '训练赛输得很惨。散场前，对面的队长主动问你们下周还打不打。', 'experience', { passion: 7, hours: 150 }),
      answer('cast', '报名当现场解说', '开场时，你紧张得把队名念反了。到了决胜局，你已经能跟搭档一唱一和了。', 'mentality', { english: 8, passion: -8 }),
    ],
  },
  {
    age: 14, title: '第一次国际交流赛',
    question: '怎么和国外的队友沟通？',
    prompt: (s) => s.english >= 55 ? '交流赛还有十分钟开始。你能听懂国外队友在说什么，队长请你帮忙转达。' : '交流赛还有十分钟开始。国外队友的英语说得很快，你只听懂了几个词。',
    choices: [
      answer('speak', '试着用英语帮队友传话', '刚开始每句话你都得先在心里过一遍。到下半场，有些话已经能脱口而出了。', 'experience', { english: 16, teamwork: 5 }),
      answer('simple', '在地图上做标记', '你在地图上标了个点，队友也回了一个。很快大家就都用上了这招。', 'intelligence', { teamwork: 9 }),
      answer('sub', '先当替补，听队友怎么说', '你听了一整场队内语音，把常用短句抄了下来。', 'mentality', { english: 11, passion: -4 }),
    ],
  },
  {
    age: 15, title: '暑假计划',
    question: '暑假这两个月怎么过？',
    prompt: (s) => s.family === '手头紧' ? '家里最近手头紧。要是去训练营，你就得动用自己攒下的零用钱。' : '家里给了你一笔暑期零用钱，刚好够报一期训练营。',
    choices: [
      answer('camp', '参加短期训练营', '你带回第一份训练计划，也用掉了一部分积蓄。', 'experience', { passion: 8, hours: 180, startMoneyDelta: -1 }),
      answer('save', '帮家里做事，攒下零用钱', '你把攒下的钱留给未来的比赛路费。', 'constitution', { support: 9, passion: -5, startMoneyDelta: 2 }),
      answer('host', '和朋友办一场线上联赛', '整理对阵名单时，你才知道一场小比赛需要多少人。', 'mentality', { teamwork: 10, passion: 4, hours: 55 }),
    ],
  },
  {
    age: 15, title: '校队选拔和考前复习',
    question: '选拔赛撞上复习课，怎么选？',
    prompt: (s) => s.support >= 60 ? '学校的选拔赛撞上了考前复习。家人把选择权交给了你，希望你给出安排。' : '校队选拔和复习课撞在了一起。家人希望你先把成绩稳住，报名今晚截止。',
    choices: [
      answer('attend', '调整复习计划，亲自去选拔', (s) => s.support >= 60 ? '家人陪你去了学校。教练建议你参加更多正式比赛。' : '选拔让你见识了真正的竞争，回家后还得重新争取家人的信任。', 'experience', { passion: 9, hours: 90, support: -6 }),
      answer('defer', '考完再报名下一次选拔', '你错过了一次机会，换来了家人对下一次尝试的支持。', 'mentality', { support: 13, passion: -9 }),
      answer('discuss', '请教练和家人一起商量', '教练允许你先交比赛录像，考后再接受评价。', 'intelligence', { support: 7, teamwork: 4, passion: 3 }),
    ],
  },
  {
    age: 16, title: '十六岁的生日',
    question: '接下来想怎么打 CS？',
    prompt: (s) => `生日这天，${s.friend}又带来了八岁那年你们一起玩的桌游。收棋子时，你们聊起了${s.passion >= 60 ? '打职业的打算' : '毕业后的计划'}。`,
    choices: [
      answer('pro', '我想认真冲一次职业', '你列出了赛季目标，准备从一场场公开赛打起。', 'agility', { passion: 16, hours: 100 }),
      answer('team', '先找几个能长期一起打的队友', (s) => `你和${s.friend}当晚就发了条招募帖，想找三个周末能一起训练的队友。`, 'experience', { passion: 5, teamwork: 10 }),
      answer('both', '兼顾学业，有空就去打比赛', '你对照着课表，在日历上圈出了几场周末的比赛。', 'constitution', { passion: -13, support: 9 }),
    ],
  },
];

function select<T>(list: readonly T[], rng: () => number): T {
  return list[Math.floor(rng() * list.length)]!;
}

export function randomChildhood(seed: number, birthplace?: string) {
  let state = seed >>> 0;
  const rng = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const background: LifeBackground = {
    birthplace: select(backgroundOptions.birthplace, rng),
    family: select(backgroundOptions.family, rng),
    father: select(jobs, rng),
    mother: select(jobs, rng),
    parenting: select(backgroundOptions.parenting, rng),
  };
  const friend = select(friends, rng);
  const answers = childhoodScenes.map((scene) => select(scene.choices, rng).id);
  const fandom = drawChildhoodFavorite(birthplace ?? background.birthplace, rng(), rng() < 0.5 ? 'idol' : 'club');
  return { background, friend, answers, fandom };
}

function checkKeys(value: object, keys: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((key) => !keys.includes(key))) {
    throw new Error('人生序章包含无效字段');
  }
}

const bound = (value: number) => Math.min(100, Math.max(0, value));

/** Rebuild every effect, including interim feedback, from the ordered decisions. */
export function previewLifeStory(input: LifeStoryInput, seed: number) {
  checkKeys(input, ['mode', 'path', 'roll', 'background', 'answers', 'fandom']);
  const { mode, path = 'quick', roll = seed, background, answers } = input;
  if (!['realistic', 'career', 'prodigy'].includes(mode) || !['quick', 'custom', 'play'].includes(path)) {
    throw new Error('请选择有效的生涯模式和开局方式');
  }
  if (input.roll !== undefined && (!Number.isInteger(roll) || roll < 0 || roll > 0xffffffff)) {
    throw new Error('人生序章随机编号无效');
  }
  if (path === 'quick' && (background !== undefined || answers !== undefined)) throw new Error('快速开局请使用随机经历');
  if (background !== undefined) {
    const keys = Object.keys(backgroundOptions) as (keyof LifeBackground)[];
    checkKeys(background, keys);
    if (keys.some((key) => !backgroundOptions[key].some((option) => option === background[key]))) throw new Error('请选择有效的家庭背景');
  }
  if (answers !== undefined && (!Array.isArray(answers) || answers.length > childhoodScenes.length)) throw new Error('童年经历数量无效');
  const random = randomChildhood(roll, background?.birthplace);
  const favorite = input.fandom === undefined ? random.fandom : input.fandom;
  checkKeys(favorite, ['finalId', 'kind']);
  const final = childhoodFinals.find(f => f.id === favorite.finalId);
  if (!final || !['idol', 'club', 'none'].includes(favorite.kind)) throw new Error('请选择有效的童年决赛和心愿');
  const home = background ?? random.background;
  const story: LifeStory = {
    mode, path,
    originRegion: places.find(([name]) => name === home.birthplace)![1],
    birthplace: home.birthplace, family: home.family, parenting: home.parenting,
    parents: `${parentJob('父亲', home.father)}，${parentJob('母亲', home.mother)}`,
    education: '', hobby: '', firstCsAge: 0, friend: random.friend,
    hours: 0, support: home.parenting === '看重成绩' ? 30 : home.parenting === '鼓励多尝试' ? 65 : 48,
    passion: 38, teamwork: 24, english: 22, milestones: [],
    startMoneyDelta: home.family === '手头紧' ? -3 : home.family === '家境宽裕' ? 3 : 0,
    statBonus: {},
  };
  story.milestones.push({ age: 0, title: home.birthplace, description: `你出生在${home.birthplace.split(' · ').at(-1)}。${familyMemory(story)}` });
  const decisions = answers ?? (path === 'play' ? [] : random.answers);
  story.choiceIds = [...decisions];
  for (let i = 0; i < decisions.length; i++) {
    const scene = childhoodScenes[i]!;
    const choice = scene.choices.find((option) => option.id === decisions[i]);
    if (!choice) throw new Error(`${scene.age} 岁的选择无效`);
    const description = typeof choice.memory === 'function' ? choice.memory(story) : choice.memory;
    story.milestones.push({ age: scene.age, title: scene.title, description });
    if (scene.age === 9) story.hobby = choice.id;
    if (scene.age === replayScene.age) {
      story.education = choice.id;
      const { intro, result, wish } = replayMemory(story, final, favorite.kind);
      story.milestones.push({ ...replayScene, description: `${intro}${final.highlight}${result}${wish}` });
      if (favorite.kind !== 'none') {
        story.fandom = { ...final, kind: favorite.kind, progress: [] };
      }
    }
    if (scene.age === 11) {
      story.firstCsAge = choice.id === 'start' ? 11 : choice.id === 'study' ? 12 : 13;
      story.hours = (16 - story.firstCsAge) * 240;
    }
    for (const key of Object.keys(choice.change) as (keyof Changes)[]) {
      const next = story[key] + choice.change[key]!;
      story[key] = key === 'hours' || key === 'startMoneyDelta' ? next : bound(next);
    }
    story.statBonus[choice.practice] = Math.round((story.statBonus[choice.practice] ?? 0) * 10 + 1) / 10;
  }
  return { story, scene: childhoodScenes[decisions.length], favorite };
}

export function resolveLifeStory(input: LifeStoryInput, seed: number): LifeStory {
  const { story, scene } = previewLifeStory(input, seed);
  if (scene) throw new Error('请完成全部童年选择后再开始生涯');
  return story;
}
