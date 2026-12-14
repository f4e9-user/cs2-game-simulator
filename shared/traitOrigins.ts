import type { LifeStory } from './lifeStory.js';

interface TraitMatch {
  eligible: boolean;
  origin?: string;
}

const excluded: TraitMatch = { eligible: false };
const neutral: TraitMatch = { eligible: true };
const linked = (origin: string): TraitMatch => ({ eligible: true, origin });

// Only the resolved public childhood is relevant. Neither talent nor the
// difficulty setting should change the odds of drawing a personality trait.
export function childhoodTraitMatch(id: string, story?: LifeStory): TraitMatch {
  const chose = (choice: string) => story?.choiceIds?.includes(choice);
  // These traits describe specific memories, so they need a matching choice.
  switch (id) {
    case 'bilingual-link':
      return chose('speak') ? linked('14 岁 · 交流赛上，你用英语串联队友') : excluded;
    case 'replay-notebook':
      return chose('replay') ? linked('13 岁 · 第一次连败后，你逐段看完了录像') : excluded;
    case 'band-rhythm':
      return chose('乐器') ? linked('9 岁 · 在学校乐团里，你学会了听别人的节拍') : excluded;
    case 'community-host':
      return chose('host') ? linked('15 岁 · 暑假和朋友一起办了线上联赛') : excluded;
    case 'travel-fund':
      return chose('save') ? linked('15 岁 · 暑假帮家里做事，攒下了比赛路费') : excluded;
  }
  if (!story) return neutral;
  switch (id) {
    case 'hardship-kid':
      return story.family === '手头紧' ? linked('家庭经济 · 手头紧，花钱得精打细算') : excluded;
    case 'scene-kid':
      if (story.family !== '手头紧') return excluded;
      if (chose('practice')) return linked('14 岁 · 预算有限，你主动约强队打训练赛');
      return chose('ladder') ? linked('13 岁 · 手头紧，你靠天梯战绩争取练习机会') : excluded;
    case 'middle-class-family':
      return story.family === '工薪家庭' ? linked('家庭经济 · 家里有稳定的工资收入') : excluded;
    case 'upper-class-family':
      return story.family === '家境宽裕' ? linked('家庭经济 · 家境宽裕，设备和生活费有保障') : excluded;
    case 'tactical-mind':
      if (chose('captain')) return linked('14 岁 · 为社区赛组织排练，安排五人的分工');
      if (chose('study')) return linked('11 岁 · 上场前，你先记了一本比赛笔记');
      if (story.hobby === '棋类') return linked('9 岁 · 棋室里的对手常陪你推演败局');
      return story.education === '擅长数理' ? linked('10 岁 · 用图表分析练习记录') : neutral;
    case 'support-soul':
      if (chose('cheer')) return linked('6 岁 · 接力赛掉棒时，你先鼓励了队友');
      return story.teamwork >= 55 ? linked('少年时期 · 和伙伴反复磨合，练出了默契') : neutral;
    case 'streamer-charm':
      if (chose('cast')) return linked('14 岁 · 在社区赛上做现场解说');
      return chose('theatre') ? linked('5 岁 · 邀请邻居一起演木偶戏') : neutral;
    case 'iron-body':
      if (story.hobby === '足球') return linked('9 岁 · 每周跟着校队踢足球');
      return chose('weekend') ? linked('13 岁 · 和家人约好，平日多运动') : neutral;
    case 'ranked-warrior':
      return chose('ladder') ? linked('13 岁 · 用月底战绩换取更多上分时间') : excluded;
    case 'grinder':
      if (chose('camp')) return linked('15 岁 · 在训练营拿到第一份训练计划');
      if (story.hours >= 1400) return linked(`16 岁 · 累计练习 ${story.hours} 小时`);
      return chose('weekend') ? excluded : neutral;
    case 'addicted':
    case 'night-owl':
      return story.hours >= 1400 && chose('ladder') ? linked('13 岁 · 争取更多上分时间，练习越来越久') : excluded;
    case 'ice-cold':
      return chose('break') ? linked('13 岁 · 连败后，你和朋友出门散心，等心情平复再谈') : neutral;
    default:
      return neutral;
  }
}
