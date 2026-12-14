import type { Player, TeammateRole } from './game.js';
import { economyOf } from './economy.js';
import { formatMoney } from './currency.js';

export const GOALS = {
  best: {
    label: '世界之巅',
    target: 1,
    description: '以首发身份带队登上 VRS 榜首，至少为球队打赢一场 A 级或更高赛事。',
  },
  major: { label: 'Major 冠军', target: 1, description: '亲自赢下 Major 决赛。关键场次背负额外期待。' },
  loyal: { label: '一人一城', target: 48, description: '连续为当前俱乐部效力满一季，续约不打断计时。' },
  wealth: {
    label: '财务自由',
    target: 1000,
    description: '现金与投资市值扣除债务后达到 1,000 万元。进度单位为万元。',
  },
  prove: { label: '证明自己', target: 3, description: '在三场正式比赛中打出至少 1.10 的 Rating。' },
  mentor: { label: '薪火相传', target: 4, description: '为队中经验最少的队友做四次赛后指导，每周至多一次。' },
  last: { label: '最后一舞', target: 1, description: '争取再赢一场正式比赛。本季结束后退役，无论是否获胜。' },
} as const;
export type GoalId = keyof typeof GOALS;

// Keep the benchmark agreed at the start, including across promotion.
export function proofGoal(stage: Player['stage']) {
  const minimumRating = stage === 'rookie' ? 0.85 : stage === 'youth' ? 0.95 : stage === 'second' ? 1.05 : 1.1;
  const target = stage === 'rookie' ? 1 : stage === 'youth' ? 2 : 3;
  return {
    target,
    minimumRating,
    description: `在 ${target} 场正式比赛中打出至少 ${minimumRating.toFixed(2)} 的 Rating。本季内升队不会提高要求。`,
  };
}

export type LifeCommand = { type: 'goal' | 'project' | 'press' | 'role'; id: string; round: number };
export interface LifeOption {
  command: LifeCommand;
  group: LifeCommand['type'];
  label: string;
  detail: string;
  cost: number;
  ap: number;
  disabled?: string;
  confirm?: string;
}
export interface CareerLife {
  goal?: {
    id: GoalId;
    season: number;
    progress: number;
    target: number;
    description: string;
    complete: boolean;
    clubId?: string;
    teammateId?: string;
    strongWin?: boolean;
    minimumRating?: number;
  };
  memories: string[];
  legacy: string[];
  spotlight?: { title: string; story: string; kind: string; until: number };
  pressNote?: string;
  notice?: string;
  scar?: { title: string; detail: string };
  lastPress?: number;
  responseUntil?: number;
  lastProject?: number;
  lastMentor?: number;
  base?: boolean;
  familyHome?: boolean;
  overseasUntil?: number;
  staffUntil?: number;
  rehabUntil?: number;
  brandStart?: number;
  youthSeason?: number;
  service?: { clubId: string; weeks: number };
}
export function leastExperienced(p: Player) {
  return p.roster?.length
    ? p.roster.reduce((a, b) => (a.stats.experience <= b.stats.experience ? a : b))
    : undefined;
}
const roles: Record<TeammateRole, string> = {
  Entry: '突破手',
  IGL: '指挥',
  Support: '辅助',
  Lurker: '自由人',
  AWPer: '狙击手',
};

// The server rebuilds this menu from the save. Costs, effect sizes and eligible
// teammates are never accepted from the browser.
export function lifeMenu(p: Player): LifeOption[] {
  const life = p.life;
  const options: LifeOption[] = [];
  const busy = p.pendingMatch || p.restRounds > 0;
  function add(
    group: LifeOption['group'],
    id: string,
    label: string,
    detail: string,
    cost = 0,
    ap = 0,
    confirm?: string,
  ) {
    const unavailable = group === 'project' && id !== 'guide' && life?.lastProject === p.round;
    const disabled = unavailable
      ? '本周已安排项目'
      : busy && (ap || group === 'role' || (group === 'project' && id !== 'rehab'))
        ? '比赛或休养结束后可用'
        : p.actionPoints < ap
          ? '行动点不足'
          : p.stats.money < cost
            ? '现金不足'
            : undefined;
    options.push({
      command: { type: group, id, round: p.round },
      group,
      label,
      detail,
      cost,
      ap,
      confirm,
      disabled,
    });
  }
  if (life?.spotlight && life.spotlight.until > p.round) {
    add('press', 'offline', '暂时下线', '压力 −10，热度 −6。');
    const ranking = life.spotlight.kind === 'ranking';
    add('press', 'speak', '回应质疑', (ranking ? '接受年度排名采访' : '说明训练安排') + '，改善风评，热度 +4，压力 +4。', 0, 15);
    add(
      'press',
      'prove',
      '让成绩说话',
      '接下来 8 周内的首场正式赛决定舆论走向。取胜可以缓解压力，失利会引来更多追问。',
    );
    add('press', 'pass', '不回应', '让话题自然过去。');
  }
  if (p.team && !p.activeRole && !p.roleTransition && p.roster?.length) {
    for (const role of Object.keys(roles) as TeammateRole[]) {
      if (!p.roster.some((t) => t.role === role))
        add('role', role, '补位 · ' + roles[role], '承担队内空缺位置，开始积累位置经验。');
    }
  }
  if (life?.goal?.season !== p.year) {
    for (const id of Object.keys(GOALS) as GoalId[]) {
      if (
        ((id === 'loyal' || id === 'best') && !p.team) ||
        (id === 'mentor' && !p.roster?.length) ||
        (id === 'major' && p.stage !== 'pro') ||
        (id === 'last' && (!p.development || p.age < 26))
      )
        continue;
      add(
        'goal',
        id,
        GOALS[id].label,
        id === 'prove' ? proofGoal(p.stage).description : GOALS[id].description,
        0,
        0,
        id === 'last' ? '确定本季结束就退役吗？这个决定无法撤回，即使没有赢下告别战。' : undefined,
      );
    }
  }
  const goal = life?.goal;
  if (goal?.season === p.year && goal.id === 'mentor' && !goal.complete && life?.lastMentor !== p.round) {
    const mate =
      p.roster?.find((t) => t.id === goal.teammateId) ?? (p.roster?.length ? leastExperienced(p) : undefined);
    if (mate)
      add('project', 'guide', '指导 ' + mate.name, '一起看录像，增加默契。完成四次后，队友将获得经验。', 0, 20);
  }
  if (p.stage !== 'pro' && p.stats.money < 150 && !life?.scar) return options;
  if (p.team && !p.pendingDeparture && !p.pendingApplication && (p.team.tier === 'pro' || p.team.tier === 'top')) {
    const months = Math.ceil(
      Math.max(0, (p.management?.contract?.expiresRound ?? p.team.joinedRound + 48) - p.round) / 4,
    );
    const price = Math.min(
      3000,
      Math.max(300, (p.salaryTracker?.originalMonthlySalary ?? p.team.monthlySalary) * months),
    );
    if (months)
      add(
        'project',
        'buyout',
        '自费解约',
        '支付剩余合同的买断费，成为自由选手，放弃队伍资格与未结奖金。',
        price,
        0,
        '确定支付 ' + formatMoney(price) + ' 离开' + p.team.name + '吗？不会自动获得新合同。',
      );
  }
  if (p.development && (life?.overseasUntil ?? 0) <= p.round && (p.economy?.campUntil ?? 0) <= p.round)
    add('project', 'overseas', '海外驻训', '接下来 12 周每周外语 +2，参加强赛后额外练习临场指挥。', 350);
  if (!life?.base) add('project', 'base', '私人训练基地', '终身可用。有日常训练的周末，额外缓解 3 点疲劳。', 2400);
  if (p.development && (life?.staffUntil ?? 0) <= p.round)
    add('project', 'team', '私人分析团队', '服务 48 周。每场正式比赛后，团队协作和大赛心态专项各 +2。', 960);
  if ((life?.rehabUntil ?? 0) <= p.round && (p.restRounds || p.volatile.fatigue >= 40 || life?.scar))
    add('project', 'rehab', '长期身心康复', '12 周内每周疲劳 −5，化解大赛阴影。遵守原有伤休期。', 180);
  if (!life?.familyHome)
    add('project', 'home', '为家人置业', '给家人一处永久住所，每四周压力 −5。家人自住，无法转卖或出租。', 1600);
  if (life?.brandStart === undefined && (p.fame >= 40 || economyOf(p).heat >= 35))
    add(
      'project',
      'brand',
      '创办个人品牌',
      '经营 48 周，每 12 周按热度与风评结算一次，单次收入 0 到 32 万元，可能亏损。',
      800,
    );
  if (life?.youthSeason !== p.year && p.roster?.length)
    add(
      'project',
      'youth',
      '青训基金',
      '资助队内经验最少的 ' + leastExperienced(p)!.name + ' 参加训练营，增加经验和默契，每季一次。',
      600,
    );
  return options;
}
