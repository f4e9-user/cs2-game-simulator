import type { AmateurInvitation, AmateurScout, AmateurSquad } from '../../../shared/amateur.js';
import { ladderRestricted } from '../../../shared/ladder.js';
import type { GameSession, Player, RoundResult, TeamOffer, TransferRecord } from '../types.js';
import { applyPublicity } from './economy.js';
import { appendMedia } from './leagueMedia.js';
import { TRANSFER_HISTORY_LIMIT } from './transferWindow.js';
import { registeredClubs, trialOpening } from './amateurScouting.js';
import { generateTeamOffer, sameMacroRegion } from './club.js';
import { roleStrength } from './playerMarket.js';
import { makeRng } from './resolver.js';
import { hashString, nowIso } from './utils.js';
import { activateClubRuntime, deriveRosterNeed } from './worldClubs.js';

const canTravel = (p: Player) => p.originRegion === '本地' || (p.development?.english ?? 0) >= 50;
const ratingAllowance = (role: AmateurSquad['role']) => role === 'Support' || role === 'IGL' ? 0.05 : 0;

// A single extraordinary series may earn a look. Only repeat performances
// against stronger opponents qualify a newcomer for a second-tier trial.
function shortlist(s: GameSession, a: AmateurSquad, tournamentName: string): AmateurScout | undefined {
  const p = s.player;
  const sample = a.recentSeries;
  if (!sample?.length) return;
  const matches = sample.length;
  const rating = Math.round(100 * sample.reduce((sum, game) => sum + game.rating, 0) / matches) / 100;
  const last = sample[matches - 1]!;
  const adjusted = rating + ratingAllowance(a.role);
  const wins = sample.filter(r => r.won).length;
  if (last.rating + ratingAllowance(a.role) < 1.00 ||
      adjusted < (matches === 1 ? last.won ? 1.30 : 1.40 : wins ? 1.09 : 1.22)) return;
  const proven = matches >= 3 && adjusted >= 1.17 && wins >= 2 && sample.some(r => r.tier !== 'c');
  const { agility, intelligence, mentality } = p.stats;
  const primary = a.role === 'IGL' || a.role === 'Lurker' ? intelligence : a.role === 'Support' ? mentality : agility;
  const ability = primary * .5 + (agility + intelligence + mentality) / 6;
  const key = [s.id, a.id, a.matches, 'demo'].join(':');
  const rng = makeRng(hashString(key));
  const reach = (matches === 1 ? .36 : .54) + (adjusted - 1.10) * 1.1 + (last.tier === 'c' ? 0 : .12);
  if (rng() >= Math.min(.97, reach)) return;

  let best = -Infinity;
  let scout: AmateurScout | undefined;
  for (const id of registeredClubs(s)) {
    if (id === a.notice?.offer?.clubId) continue;
    const target = trialOpening(s, p.originRegion, a.role, id, canTravel(p));
    if (!target) continue;
    const { club, buyer, orgId, starter } = target;
    const tier = club.tier;
    if (tier !== 'semi-pro' && !(tier === 'pro' && proven)) continue;
    if (buyer.business && buyer.business.balance < club.salaryRange[0] * 2) continue;
    const local = sameMacroRegion(p.originRegion, club.region);
    if (!local && p.originRegion !== '本地' && !proven && last.tier === 'c') continue;
    const gap = roleStrength(starter) - ability - Math.min(2, (adjusted - 1) * 5);
    if (gap > (tier === 'pro' ? 2 : 3.5)) continue;
    const needed = deriveRosterNeed(buyer).neededRoles.includes(a.role);
    const score = (club.region === p.originRegion ? 3 : local ? 2 : 0) + (needed ? 2 : 0) +
      (tier === 'pro' ? 4 : 0) + Math.max(0, -buyer.currentForm / 20) + rng() * 2 - gap;
    if (score <= best) continue;
    best = score;
    scout = { clubId: id, orgId, tier, name: club.name, matches, rating, role: a.role, squadId: a.id,
      teamName: a.name, tournamentName, startRound: p.round, reviewRound: p.round + 1 };
  }
  return scout;
}

// A club name and league slot can survive an ownership change. Neither one
// transfers a private contact or a previously quoted trial to the successor.
export function validTrialOffer(s: GameSession, offer: TeamOffer) {
  const invite = offer.amateurInvite;
  if (!s.worldClubs || !invite || !registeredClubs(s).has(offer.clubId)) return false;
  const target = trialOpening(s, s.player.originRegion, invite.role, offer.clubId, canTravel(s.player));
  return !!target && target.orgId === invite.orgId && target.club.name === offer.clubName &&
    target.club.tier === invite.tier && (!target.buyer.business || target.buyer.business.balance >= offer.monthlySalary * 2);
}

function review(s: GameSession, scout: AmateurScout) {
  const p = s.player;
  const { clubId, name, startRound, reviewRound: _, ...amateurInvite } = scout;
  const rng = makeRng(hashString([s.id, scout.squadId, clubId, startRound, 'review'].join(':')));
  const team = s.worldClubs?.runtimeByClubId[clubId];
  if (!team) return name + ' 的补强计划有变，这次考察结束了。';
  const offer: TeamOffer = { ...generateTeamOffer(clubId, s, rng), teamStatus: 'trial',
    teamStatusUntilRound: p.round + 8, joinMode: 'trial-sixth', amateurInvite };
  if (offer.clubName !== name || !validTrialOffer(s, offer)) return name + ' 的试训名额有变，本次考察结束。';
  const fit = deriveRosterNeed(team).neededRoles.includes(scout.role);
  const chance = (scout.matches === 1 ? .28 : .52) + (scout.rating + ratingAllowance(scout.role) - 1.1) * .8 +
    (fit ? .17 : 0) + (team.currentForm < -10 ? .08 : 0) - (scout.tier === 'pro' ? .13 : 0);
  if (rng() >= Math.min(.92, chance)) return name + ' 的教练看完了录像，' +
    (scout.matches === 1 ? '希望先看到你在更多场次里的发挥。' : '这次没有给你试训名额。接下来的比赛仍有机会。');
  p.pendingOffer = offer;
  return name + ' 的教练组看过你在' + scout.teamName + '的比赛，发来了一队带薪试训邀请。';
}

export function settlePlayerScouting(before: GameSession, s: GameSession, result: Pick<RoundResult, 'matchStats' | 'passiveEffects'>) {
  const p = s.player;
  if (p.round <= before.player.round || !s.worldClubs || s.status !== 'active') return;
  if (p.team || p.stage === 'retired' || p.pendingApplication || p.pendingOffer || ladderRestricted(p) ||
      before.player.pendingApplication || before.player.pendingOffer) {
    p.amateurScout = undefined;
    return;
  }
  if (p.amateurScout) {
    if (p.round < p.amateurScout.reviewRound || p.restRounds > 0) return;
    const response = review(s, p.amateurScout);
    p.amateurScout = undefined;
    p.amateurScoutAfter = p.round + 3;
    p.amateurScoutNote = p.pendingOffer ? undefined : response;
    result.passiveEffects.push(response);
    return;
  }
  if ((p.amateurScoutAfter ?? 0) > p.round) return;
  p.amateurScoutNote = undefined;
  const a = p.amateur;
  const booking = before.player.pendingMatch;
  // The team can fold at the same settlement. Capture the played series
  // before upkeep, then keep the invitation attached to the person.
  if (!a || !booking || !result.matchStats || p.pendingMatch || a.id !== before.player.amateur?.id ||
      a.matches <= before.player.amateur.matches || a.recentSeries?.at(-1)?.round !== before.player.round) return;
  const scout = shortlist(s, a, booking.displayName ?? booking.name);
  if (!scout) return;
  s.worldClubs = activateClubRuntime(s, scout.clubId, 'amateur-scout').worldClubs;
  p.amateurScout = scout;
  result.passiveEffects.push(scout.name + ' 的分析师看了你在 ' + scout.tournamentName + ' 的表现，正在复看你打 ' +
    scout.role + ' 的比赛录像。近 ' + scout.matches + ' 场 Rating ' + scout.rating.toFixed(2) + '。');
}

export function announceOpenSigning(s: GameSession, p: Player, invite: AmateurInvitation): Player {
  const team = p.team!;
  const id = 'amateur-signing:' + team.clubId + ':' + p.round;
  const summary = p.name + ' 代表' + invite.teamName + '出战 ' + invite.tournamentName +
    ' 时引起关注，现已签约' + team.name + '，参加一队带薪试训。';
  const record: TransferRecord = { id, season: p.year, type: 'poach', playerId: 'player',
    fromClubId: invite.squadId, toClubId: team.clubId, summary };
  s.transferHistory = [record, ...(s.transferHistory ?? [])].slice(0, TRANSFER_HISTORY_LIMIT);
  const day = p.day ?? 1;
  s.weeklyNews = [...(s.weeklyNews ?? []), {
    id, eventId: 'world-transfer:' + id, type: 'broadcast', createdAt: nowIso(),
    title: team.name + ' 官宣 · ' + p.name + ' 随一队试训', narrative: summary,
    source: { kind: 'world-transfer', year: p.year, week: p.week, day, clubId: team.clubId },
  }];
  if (s.worldClubs) {
    const common = { season: p.year, week: p.week, day, playerId: 'player', clubId: team.clubId };
    const stillThere = s.player.amateur?.id === invite.squadId;
    s.worldClubs = { ...s.worldClubs, media: appendMedia(s.worldClubs.media, [
      { ...common, id, kind: 'official', role: '俱乐部', author: team.name,
        text: '欢迎 ' + p.name + ' 来一队试训！我们从 ' + invite.tournamentName + ' 开始关注这位 ' + invite.role + '。' },
      { ...common, id: id + ':reply', replyTo: id, kind: 'player',
        role: stillThere ? '业余选手' : '粉丝', author: stillThere ? s.player.amateur!.members[0]!.name : '公开赛观众',
        text: stillThere ? '从一起凑队费到被一队看上，我们几个以后也能在直播里给你加油了。'
          : '还记得那届公开赛，看过他的比赛，期待首秀。' },
    ]) };
  }
  return s.player.everHadTeam ? p : applyPublicity(p, 3);
}
