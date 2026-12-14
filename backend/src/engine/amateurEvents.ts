import { AMATEUR_WEEKLY, amateurLife, hasAmateurLineup, type AmateurSquad } from '../../../shared/amateur.js';
import { playerDate } from '../../../shared/calendar.js';
import { formatMoney } from '../../../shared/currency.js';
import { AMATEUR_EVENTS } from '../data/events/amateur.js';
import type { EventDef, Player, RoundPlan } from '../types.js';
import { adjustMemberPressure } from './amateurRoster.js';

// The engine can select the next prompt before it commits this choice.
// Check both the current plan and the squad's persistent story history.
export function amateurEventEligible(p: Player, id: string, plan?: RoundPlan): boolean {
  const a = p.amateur;
  if (!a || p.team || p.pendingMatch || p.pendingOffer || p.stage === 'retired' || p.restRounds > 0 ||
      a.notice || !hasAmateurLineup(p) || (a.lightPracticeUntil ?? 0) > p.round ||
      plan?.servedEventIds.some(key => key.startsWith('amateur-'))) return false;
  const memory = a.stories;
  if (memory && p.round < memory.nextRound) return false;
  // Keep the invitation open across a brief interruption. The team may
  // miss it by entering a tournament, and it never follows a player to a new squad.
  if (memory?.followUp && p.round <= (memory.untilRound ?? -1)) {
    return id === (memory.followUp === 'scrim' ? 'amateur-rematch' : 'amateur-open-night');
  }
  switch (id) {
    case 'amateur-scrim':
      return !memory && !a.matches && p.round - a.formedRound < 6;
    case 'amateur-replay': {
      // A replacement cannot remember comms from before joining. Older
      // saves may have no dated series, so only allow the original five.
      const latest = a.recentSeries?.at(-1);
      return a.matches > (memory?.reviewedMatches ?? 0) && (!latest || p.round - latest.round <= 5) &&
        a.members.every(m => m.joinedRound <= (latest?.round ?? a.formedRound));
    }
    case 'amateur-calendar':
      return a.members.some(m => amateurLife(m, a).schedule >= 40);
    case 'amateur-venue':
      return !a.backer && !memory?.venueUsed && a.funds <= AMATEUR_WEEKLY * 4;
    default:
      return false;
  }
}

export function personalizeAmateurEvent(p: Player, event: EventDef): EventDef {
  const a = p.amateur;
  if (!a?.members.length || !event.id.startsWith('amateur-')) return event;
  const speaker = event.id === 'amateur-calendar'
    ? a.members.reduce((x, y) => amateurLife(x, a).schedule >= amateurLife(y, a).schedule ? x : y)
    : a.members[(p.round + a.matches) % a.members.length]!;
  return { ...event, narrative: event.narrative.replace(/^队友/, speaker.name + ' ') };
}

export function applyAmateurEvent(before: Player, next: Player, id: string, choiceId: string, effects: string[]) {
  if (!id.startsWith('amateur-') || !amateurEventEligible(before, id)) return;
  const a = next.amateur;
  if (!a || next.team || a.id !== before.amateur?.id || (a.stories?.nextRound ?? 0) > before.round) return;
  const event = AMATEUR_EVENTS.find(e => e.id === id);
  const choice = event?.choices.find(c => c.id === choiceId);
  if (!event || !choice) return;
  const { cohesion = 0, schedule = 0, financial = 0, followUp, coverPractice } = choice.squad;
  const updated = adjustMemberPressure(a, financial, schedule);
  const stories: AmateurSquad['stories'] = {
    ...a.stories,
    nextRound: before.round + (followUp ? 1 : 3),
    followUp,
    untilRound: followUp ? before.round + 4 : undefined,
  };
  if (id === 'amateur-replay') stories.reviewedMatches = a.matches;
  if (id === 'amateur-venue') stories.venueUsed = true;
  // The weekly debit itself stays in settleAmateur. This one-time credit
  // can cover that debit even at zero, and never enters the personal wallet.
  if (coverPractice) updated.funds += AMATEUR_WEEKLY;
  updated.cohesion = Math.min(100, a.cohesion + cohesion);
  const changes: string[] = [];
  if (updated.cohesion > a.cohesion) changes.push('默契 +' + (updated.cohesion - a.cohesion));
  if (schedule) changes.push(schedule > 0 ? '队友时间更紧' : '队友腾出了时间');
  if (financial < 0) changes.push('队友经济压力下降');
  if (coverPractice) changes.push('网咖代付本周训练费 ' + formatMoney(AMATEUR_WEEKLY));
  const report = [choice.label, ...changes].join('，') + '。';
  const entry = playerDate(before) + ' · ' + event.title + ' · ' + report;
  next.amateur = { ...updated, stories, log: [entry, ...a.log].slice(0, 8) };
  if (changes.length) effects.push(a.name + ' · ' + changes.join('，') + '。');
}
