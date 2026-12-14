import type { MapProfile } from '../../../shared/mapPool.js';
import type { RoundCall, RoundPreview } from '../../../shared/roundCalls.js';
import type { Player } from '../types.js';
import { amateurCaller } from './mapPool.js';
import { makeRng } from './resolver.js';
import { hashString } from './utils.js';

export interface MapRoundContext {
  key: string;
  mapName: string;
  advantage: number;
  coach?: MapProfile['coach'];
}

const calls = [
  { key: 'reset', label: '申请暂停', detail: '缓解连败和疲劳带来的压力，但也会打断连胜节奏。' },
  { key: 'tempo', label: '主动提速', detail: '手感好时更有利。赢下这分能带动后两局，失手则容易连丢。' },
  { key: 'sync', label: '统一节奏', detail: '先让队友同步信息，这分更考验配合，随后两局更稳。' },
] as const;

function situation(team: number, enemy: number, streak: number): string {
  const recent = streak <= -2 ? `对手连拿 ${-streak} 分`
    : streak >= 2 ? `我们连拿 ${streak} 分`
    : streak > 0 ? '我们刚拿下上一分' : '上一分被对手拿下';
  const pressure = enemy === 12 ? '再丢一分就会输掉这张图。'
    : team === 12 ? '我们已经拿到图点。'
    : team === enemy ? '双方回到同一起跑线。'
    : team < enemy ? `我们还落后 ${enemy - team} 分。` : `我们暂时领先 ${team - enemy} 分。`;
  return `${recent}，${pressure}`;
}

/**
 * Replay only the prefix for the public event. The chosen call never seeds the
 * random stream. Refreshing the page or changing a call preserves all past rounds.
 */
export function prepareKeyRound(player: Player, map: MapRoundContext, winProb: number) {
  const rng = makeRng(hashString(`${map.key}:rounds`));
  // MR12 amplifies per-round skill roughly fourfold around an even matchup.
  const base = 0.5 + 0.058 * Math.log(winProb / (1 - winProb));
  const stopAt = 14 + Math.floor(rng() * 10);
  let team = 0;
  let enemy = 0;
  let streak = 0;
  // Even a 13:0 map has a decision before the last round.
  while (team + enemy < stopAt && team < 12 && enemy < 12) {
    if (rng() < base) {
      team++;
      streak = Math.max(streak, 0) + 1;
    } else {
      enemy++;
      streak = Math.min(streak, 0) - 1;
    }
  }

  const { fatigue, feel, tilt } = player.volatile;
  const tired = fatigue >= 65 || tilt >= 2;
  const squad = player.team ? undefined : player.amateur;
  const role = squad?.role ?? player.activeRole;
  const cohesion = squad?.cohesion ?? player.teamTrust ?? 50;
  const coordinated = role === 'IGL' || role === 'Support' || cohesion >= 70;
  const coach = map.coach ?? (squad && amateurCaller(squad.members, squad.cohesion));
  const adaptation = (coach?.adaptation ?? 45) / 100;
  const impact = {
    reset: (streak <= -2 ? 0.11 : streak >= 2 ? -0.10 : -0.01) + (tired ? 0.06 : 0) + (adaptation - 0.5) * 0.08,
    tempo: (streak >= 2 ? 0.10 : streak <= -2 ? -0.05 : 0.02) + feel * 0.035 - (tired ? 0.09 : 0),
    sync: (coordinated ? 0.035 : -0.025) - (cohesion < 35 ? 0.05 : 0),
  };
  // An experienced coach reads the same evidence with less error. Advice is
  // independent of the future rolls and can still be wrong.
  const adviceRng = makeRng(hashString(`${map.key}:advice`));
  const estimates = calls.map(call => ({
    call, value: impact[call.key] + (call.key === 'sync' ? 0.06 : 0) + (adviceRng() - 0.5) * (1 - adaptation) * 0.35,
  }));
  const suggested = estimates.reduce((best, entry) => entry.value > best.value ? entry : best).call;
  const advice = suggested.key === 'reset'
    ? tired ? '先缓口气，别带着疲劳硬拼。' : '停下来重新对一下思路，别被对面带着走。'
    : suggested.key === 'tempo'
      ? feel > 0 ? '你手感不错，带大家提一次速。' : '换个速度，试试能不能抢回主动。'
      : '先把信息讲清楚，后面几分一起打。';

  const situationBefore = {
    mapName: map.mapName,
    round: team + enemy + 1,
    teamScore: team,
    enemyScore: enemy,
    scenario: situation(team, enemy, streak),
    coachName: coach?.name ?? '队内讨论',
    ...(coach?.byTeammate ? { byTeammate: true } : {}),
    recommendation: suggested.label,
  };
  const token = hashString(`${map.key}:${team}:${enemy}:call`).toString(36);
  const idFor = (action: string) => `match-call:${token}:${action}`;
  const preview: RoundPreview = {
    ...situationBefore,
    teamName: player.team?.tag || squad?.name || '我方',
    opponentName: player.pendingMatch?.opponent?.tag || player.pendingMatch?.opponent?.name || '对手',
    advice,
    choices: calls.map(({ key, label, detail }) => ({ id: idFor(key), label, detail })),
    quickId: idFor('auto'),
  };

  function resolve(id: string): RoundCall {
    const manual = id !== 'match-play' && id !== preview.quickId;
    const selected = manual ? calls.find(call => idFor(call.key) === id) : suggested;
    if (!selected) throw new Error('本图的决策选项已失效，请刷新比赛页面。');

    // Limit any one call's impact on very one-sided matches. Resolve the
    // pivotal round first, then carry momentum for at most two rounds.
    const finishRng = makeRng(hashString(`${map.key}:finish`));
    const weight = Math.min(1, 0.5 + Math.min(winProb, 1 - winProb) * 2);
    const roundWon = finishRng() < base + impact[selected.key] * weight;
    const carry = selected.key === 'tempo' ? (roundWon ? 0.095 : -0.095)
      : selected.key === 'sync' ? 0.03 : 0;
    let finalTeamScore = team + Number(roundWon);
    let finalEnemyScore = enemy + Number(!roundWon);
    let goal = 13;
    let remaining = 2;
    while (finalTeamScore < goal && finalEnemyScore < goal) {
      // 12:12, 15:15, ... start another two three-round halves.
      if (finalTeamScore === goal - 1 && finalEnemyScore === goal - 1) goal += 3;
      const chance = base + (remaining-- > 0 ? carry * weight : 0);
      if (finishRng() < chance) finalTeamScore++;
      else finalEnemyScore++;
    }
    return {
      ...situationBefore, manual, roundWon, choice: selected.label, followed: selected === suggested,
      mapWon: finalTeamScore > finalEnemyScore, finalTeamScore, finalEnemyScore,
    };
  }
  return { preview, resolve };
}
