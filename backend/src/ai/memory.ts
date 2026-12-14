import type { Player } from '../types.js';
import { GOALS } from '../../../shared/careerLife.js';
import { childhoodWish, replayName, wishStatus } from '../../../shared/lifeStory.js';

// Project public facts, never arbitrary choice text, roster profiles or save
// identifiers. Keep older milestones alongside recent memories.
export function callbackMemories(p: Player) {
  const memories = p.director?.memories ?? [];
  const memory = [
    memories.find(m => m.kind === 'promise' && m.milestone),
    memories.find(m => m.kind === 'person'),
    memories.find(m => m.milestone === 'title' || m.milestone === 'major'),
    memories.find(m => m.milestone === 'debut'),
    ...memories.slice(0, 2),
  ];
  return [...new Set(memory)].flatMap(m => m ? [m.text] : []);
}

export function careerContext(p: Player) {
  const goal = p.life?.goal;
  const fan = p.lifeStory?.fandom;
  return {
    儿时好友: p.lifeStory?.friend,
    童年心愿: fan ? {
      起点: `10 岁观看 ${replayName(fan)}录像`,
      出生地: p.lifeStory?.birthplace,
      当时效力: fan.kind === 'idol' ? `${fan.playerName} · ${fan.clubName}` : undefined,
      愿望: childhoodWish(fan),
      进度: wishStatus(fan, p.stage === 'retired'),
      最近经历: fan.progress.at(-1)?.description,
    } : undefined,
    旧事: callbackMemories(p).map((text, i) => [i + 1, text]),
    仍待履行: p.director?.promise?.text,
    赛季愿望: goal ? { 目标: GOALS[goal.id].label, 赛季: goal.season, 已达成: goal.complete } : undefined,
    生活经历: p.life?.memories.slice(0, 2),
    长期投入: p.life?.legacy,
    当前关注: p.life?.spotlight && p.life.spotlight.until > p.round ? p.life.spotlight.story : undefined,
    公开回应: p.life?.pressNote,
    近期俱乐部动向: p.director?.decisions.slice(0, 2).map(d => d.text),
  };
}
