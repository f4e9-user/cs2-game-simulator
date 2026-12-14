import { AMATEUR_WEEKLY } from '../../../../shared/amateur.js';
import { formatMoney } from '../../../../shared/currency.js';
import type { ChoiceDef, EventDef, StateDelta } from '../../types.js';

interface SquadEffect {
  cohesion?: number;
  schedule?: number;
  financial?: number;
  coverPractice?: boolean;
  followUp?: 'scrim' | 'venue';
}

interface AmateurEvent extends EventDef {
  choices: (ChoiceDef & { squad: SquadEffect })[];
}

// These are decisions about how to spend a shared evening. Honour the
// arrangement itself without rolling for a critical failure or a stat gain.
function option(id: string, label: string, description: string, narrative: string,
  stateDelta: StateDelta, squad: SquadEffect): AmateurEvent['choices'][number] {
  const outcome = { narrative, stateDelta };
  return { id, label, description, check: { automatic: true, primary: 'mentality', dc: 0 },
    success: outcome, failure: outcome, squad };
}

function story(id: string, weight: number, title: string, narrative: string, ...choices: AmateurEvent['choices']): AmateurEvent {
  return { id, type: 'life', stages: ['rookie', 'youth', 'second', 'pro'], difficulty: 0, weight, title, narrative, choices };
}

export const AMATEUR_EVENTS = [
  story('amateur-scrim', 9, '今晚有人约练',
    '队友转来一条约练消息。“他们平时只跟熟人打，今天正好有队放了鸽子。九点开，还来得及。”',
    option('play', '接下今晚的训练赛', '多磨合一晚，大家都要晚点休息。对方可能再来约练。',
      '第一张图结束，大家才发现同一个位置有三种叫法。你们一起改完了标注。对面队长留了联系方式。',
      { fatigue: 8 }, { cohesion: 4, schedule: 6, followUp: 'scrim' }),
    option('notes', '各自录一段报点示范', '你负责整理，队友可以按自己的时间完成。',
      '你把四份录音拼在一起。群里先是一串笑声，接着大家逐个认领了叫法不一致的地方。',
      { fatigue: 4 }, { cohesion: 1, schedule: -4 })),
  story('amateur-rematch', 38, '上次的对手又来了',
    '队友把上次约练的聊天记录顶了上来。对方队长说，今晚可以再打一张，也可以两队一起看上次的录像。',
    option('return', '再练一张', '检验默契，队友需要再腾出一个晚上。',
      '有人刚报出位置，其他人就都听懂了。打完一看，语音记录里一句“你说哪儿”都没有。',
      { fatigue: 9, feel: 0.5 }, { cohesion: 5, schedule: 7 }),
    option('compare', '一起看录像', '请两边各派一人，你来记笔记，队友照常休息。',
      '听完对面的语音，你才知道有两处停顿让他们猜到了你们的计划。你在录像上留下两行批注。',
      { fatigue: 5 }, { cohesion: 2, schedule: -5 })),
  story('amateur-replay', 12, '录像停在同一秒',
    '队友发来上场比赛的录像。“这里我听到两个人同时喊话。你当时听的是谁？”群里很快出现了三个版本。',
    option('together', '五个人对一遍语音', '花一晚统一临场分工，队友需要重排时间。',
      '每个人都放了一遍自己的录音。问题出在两句重叠的话上。你们约定了出现分歧时听谁的。',
      { fatigue: 8 }, { cohesion: 5, schedule: 6 }),
    option('clip', '自己剪好片段发到群里', '你多花些时间，其他人有空再看。',
      '你把五条语音轨分开，加了字幕。睡前，最后一个队友也回复了“看懂了”。',
      { fatigue: 11 }, { cohesion: 2, schedule: -6 })),
  story('amateur-calendar', 13, '群里的空白格',
    '队友把能合练的时间填进了共享表。你从周一翻到周日，只有一晚五个人都有空。大家都在等你排时间。',
    option('short', '那晚只练一个小时', '给每个人留点余地，本次不额外增加默契。',
      '计时器一响，大家就下了线。有人赶上了末班车，还有人终于能早点睡了。',
      { stress: -3, fatigue: -4 }, { schedule: -15 }),
    option('prepare', '你先准备好每人的任务', '你提前录好示范，用剩下的时间集中磨合。',
      '你把准备工作挪到了白天。晚上五个人一到齐就能开始，练完还有时间在群里聊两句。',
      { fatigue: 9 }, { cohesion: 3, schedule: -6 })),
  story('amateur-venue', 13, '网咖的五个连座',
    '队友联系上了附近的网咖。店里周末办新人赛，正缺人整理报名表和布置场地。你去帮半天忙，店主就替全队出这一周的训练费。',
    option('help', '周末去店里搭把手', '用半天时间抵掉本周训练费 ' + formatMoney(AMATEUR_WEEKLY) + '，之后店主可能再联系你。',
      '你核完名单，贴好最后一张桌号。店主在训练费收据上盖了已付章，给你们留了五个连座。',
      { fatigue: 12 }, { coverPractice: true, followUp: 'venue' }),
    option('rest', '把周末留给自己', '照常支付训练费，你能多休息半天。',
      '你婉拒了店主，关掉闹钟。下午起床后，训练群里已经有人发了今晚的集合时间。',
      { fatigue: -8 }, {})),
  story('amateur-open-night', 38, '店赛结束以后',
    '队友发来网咖店主的语音。上次新人赛有几个人想学怎么组队。店里愿意请你们吃晚饭，问你们能不能来聊一小时。',
    option('visit', '约全队去店里聊聊', '多占用一晚，队友能省下一顿饭钱。没有额外出场费。',
      '大家聊起第一次找队友时闹的笑话。临走前，几个新人已经在白板上写下了各自能来的时间。',
      { fatigue: 5, stress: -2 }, { cohesion: 2, schedule: 5, financial: -5 }),
    option('write', '你写一份组队清单', '你自己整理经验，队友不用再跑一趟。',
      '你发去一张空白的排班表，还在最上面写了一句“先说清每个人能出多少队费”。',
      { fatigue: 4 }, { schedule: -5 })),
];
