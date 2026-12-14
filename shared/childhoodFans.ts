import { clubHeritageById } from './clubHeritage.js';
import { childhoodFinals, FIRST_SEASON_YEAR, historicalFinals, type ChildhoodFinal } from './leagueHistory.js';
import type { ChildhoodFavorite } from './lifeStory.js';

// Publicity when the protagonist is ten. A viral player can already be a
// household name before winning a Major. Never consult future results or talent.
const clips = new Map([
  ['club-zenith-legacy:starter-1', 7], // Zoryn
  ['club-titan-corp:starter-1', 5],
  ['club-nova-titan:starter-1', 3],
  ['club-sovereign:starter-1', 2],
  ['club-meteor-prime:starter-1', 1],
  ['club-neon-dynasty:starter-1', 1],
]);
const broadcastYear = FIRST_SEASON_YEAR - 6;
const broadcasts = childhoodFinals.map(final => {
  const majors = historicalFinals.filter(f => f.major && f.year <= broadcastYear &&
    (f.clubId === final.clubId || f.opponentId === final.clubId));
  const finals = majors.reduce((n, f) => n + (f.clubId === final.clubId ? 2 : 1), 0);
  return {
    final, idol: 1 + (clips.get(final.playerId) ?? 0),
    club: 1 + Math.min(6, finals) + (finals > 0 ? 1 : 0),
  };
});

function homeAudience(birthplace: string, final: ChildhoodFinal) {
  return birthplace.split(' · ')[0] === clubHeritageById[final.clubId]?.origin;
}

// Local coverage adds to a worldwide pool. Every broadcast remains available.
export function drawChildhoodFavorite(birthplace: string, roll: number, kind: 'idol' | 'club'): ChildhoodFavorite {
  const weights = broadcasts.map(b => b[kind] + (homeAudience(birthplace, b.final) ? (kind === 'club' ? 4 : 2) : 0));
  let ticket = roll * weights.reduce((sum, weight) => sum + weight, 0);
  for (const [i, weight] of weights.entries()) {
    ticket -= weight;
    if (ticket < 0) return { finalId: broadcasts[i]!.final.id, kind };
  }
  throw new RangeError('童年录像抽签超出范围');
}

export function replayDiscovery(birthplace: string, final: ChildhoodFinal, friend: string) {
  const [country, city] = birthplace.split(' · ');
  const location = city ? `在${city}上小学时，` : '';
  if (homeAudience(birthplace, final)) {
    return `${location}你常听同学聊起 ${final.clubName}。放学后，你和${friend}找来了 ${replayName(final)}的录像。`;
  }
  const commentary = country === '中国' ? '配有中文解说的' : '';
  return `${location}${friend}给你看了一段${commentary}比赛集锦。放学后，你们找到了 ${replayName(final)}的完整录像。`;
}

export function replayName(final: ChildhoodFinal) {
  const suffix = final.event.endsWith('决赛') ? '' : final.event.endsWith('Major') ? ' 决赛' : '决赛';
  return `${final.year} 年${final.event}${suffix}`;
}
