import type { Fandom, FanMoment } from '../../../shared/lifeStory.js';
import type { GameSession, Player, RoundResult, WorldClubPool } from '../types.js';
import { isFinishedMatch } from '../ai/summary.js';
import { getClub } from '../data/clubs.js';
import { retiresThisSeason } from './npcDevelopment.js';
import { registeredTeammatesFor } from './tournamentInstance.js';

function originalClub(pool: WorldClubPool | undefined, id: string) {
  const org = pool?.runtimeByClubId[id]?.business?.orgId;
  return org ? org === id : !pool?.league?.closures.some(c => c.orgId === id);
}

function remember(fan: Fandom, date: Player, moment: FanMoment, description: string): Fandom {
  if (fan.progress.some(p => p.moment === moment)) return fan;
  const played = ['academyDebut', 'debut', 'opponent', 'teammate'].includes(moment);
  const day = (played && date.pendingMatch?.resolveDay) || date.day;
  return { ...fan, progress: [...fan.progress, { moment, year: date.year, week: date.week, day, description }] };
}

function save(player: Player, fan: Fandom): Player {
  if (!player.lifeStory || player.lifeStory.fandom === fan) return player;
  return { ...player, lifeStory: { ...player.lifeStory, fandom: fan } };
}

function archived(fan: Fandom) {
  return fan.progress.some(p => p.moment === 'closed' || p.moment === 'retired' || p.moment === 'leftPro');
}

// Signing and playing are separate. A bench contract never fulfils the wish.
export function recordFanSigning(player: Player, pool?: WorldClubPool): Player {
  const fan = player.lifeStory?.fandom;
  const team = player.team;
  if (!fan || !team || archived(fan)) return player;
  if (fan.kind === 'idol') {
    if (!player.roster?.some(t => t.id === fan.playerId)) return player;
    return save(player, remember(fan, player, 'joined',
      `在 ${team.name} 的队内名单上，你的名字第一次和 ${fan.playerName} 排在一起。还差一次正式比赛。`));
  }
  const org = team.orgId ?? team.clubId;
  if (!originalClub(pool, fan.clubId)) return player;
  if (org === fan.clubId) {
    return save(player, remember(fan, player, 'joined',
      `你签下了 ${fan.clubName} 的合同。小时候在屏幕上见过的队徽，今天印在了你的队服上。`));
  }
  if (org === fan.academyId && originalClub(pool, fan.academyId)) {
    return save(player, remember(fan, player, 'academy',
      `你加入了 ${fan.academyName}。代表青训队打完一场正赛，教练就会向一队推荐你。`));
  }
  return player;
}

function recordAppearance(before: GameSession, result: RoundResult, fan: Fandom) {
  const player = before.player;
  const pending = player.pendingMatch;
  const draw = before.activeTournamentInstance;
  if (!pending || !draw || pending.tournamentId !== draw.tournamentId ||
    (pending.tournamentInstanceId && pending.tournamentInstanceId !== draw.id) ||
    !isFinishedMatch(result) || !result.matchStats) return fan;
  const opponent = pending.opponent?.clubId;
  const event = pending.displayName ?? pending.name;
  if (fan.kind === 'idol') {
    const city = player.lifeStory?.birthplace.split(' · ')[1];
    const memory = city ? `十岁那年，你在${city}隔着屏幕看他比赛` : '十岁那年，你隔着屏幕看他比赛';
    if (registeredTeammatesFor(draw, player).some(p => p.id === fan.playerId)) {
      return remember(fan, player, 'teammate',
        `${event}，你和 ${fan.playerName} 共同出场。${memory}，今天听见了他的队内语音。`);
    }
    const opposed = opponent && draw.teamRosters?.[opponent]?.some(p =>
      p.id === fan.playerId && p.clubId === opponent && p.status === 'starter');
    return opposed ? remember(fan, player, 'opponent',
      `${event}，你第一次站在 ${fan.playerName} 的对面。${result.success ? '这一次，你赢了自己的偶像。' : '回看这场比赛时，你也出现在了偶像的录像里。'}`) : fan;
  }
  if (!originalClub(before.worldClubs, fan.clubId)) return fan;
  if (draw.playerTeamClubId === fan.clubId && (player.team?.orgId ?? player.team?.clubId) === fan.clubId) {
    return remember(fan, player, 'debut',
      `${event}，你第一次代表 ${fan.clubName} 出场。赛后，你把录像链接发给了十岁时陪你看决赛的${player.lifeStory!.friend}。`);
  }
  if (draw.playerTeamClubId === fan.academyId && player.team &&
    (player.team.orgId ?? player.team.clubId) === fan.academyId && originalClub(before.worldClubs, fan.academyId)) {
    fan = remember(fan, player, 'academyDebut',
      `你代表 ${fan.academyName} 打完了${event}的比赛。青训教练愿意在你申请 ${fan.clubName} 时为你推荐，面试加成 +1，仍需达到招募门槛。`);
  }
  if (opponent === fan.clubId) {
    fan = remember(fan, player, 'opponent', `${event}，你第一次作为对手迎战从小支持的 ${fan.clubName}。`);
  }
  return fan;
}

function followIdol(before: GameSession, after: GameSession, fan: Fandom): Fandom {
  const pool = after.worldClubs;
  if (!pool) return fan;
  const current = fan.idolClub === undefined ? fan : fan.idolClub;
  const id = fan.playerId;
  if (current && pool.runtimeByClubId[current.clubId]?.fullRoster.some(p => p.id === id)) return fan;
  if (pool.market?.freeAgents.some(p => p.player.id === id)) return current === null ? fan : { ...fan, idolClub: null };
  const found = Object.values(pool.runtimeByClubId).find(c => c.fullRoster.some(p => p.id === id));
  if (found) {
    const clubName = found.displayName ?? getClub(found.clubId)?.name;
    if (clubName) return { ...fan, idolClub: { clubId: found.clubId, clubName } };
    return fan;
  }

  // A transfer or a missing slot is not proof of retirement. Normal veteran
  // retirements precede the market window and need not have a news item.
  const notice = pool.market?.stories.find(s => s.playerId === id &&
    (s.kind === 'retirement' || s.kind === 'injury-retirement'));
  const prior = before.worldClubs;
  const last = current && prior?.runtimeByClubId[current.clubId]?.fullRoster.find(p => p.id === id);
  const agedOut = last && prior && pool.season > prior.season &&
    retiresThisSeason({ ...last, age: last.age + 1 }, before.id);
  if (!notice && !agedOut) return fan;
  const priorFreeAgent = prior?.market?.freeAgents.find(p => p.player.id === id);
  const amateur = notice?.kind === 'retirement' && priorFreeAgent && priorFreeAgent.player.age < 31;
  const met = fan.progress.some(p => p.moment === 'teammate');
  const reason = notice?.text ?? `${fan.playerName} 宣布退役。`;
  return remember({ ...fan, idolClub: null }, after.player, amateur ? 'leftPro' : 'retired',
    reason + (met ? '你又翻出了当年一起出场的录像。' : '没等到并肩比赛的那一天，你仍然珍藏着十岁时看的那场决赛。'));
}

function followClub(before: GameSession, after: GameSession, fan: Fandom, rejected?: string): Fandom {
  const pool = after.worldClubs;
  if (!pool) return fan;
  if (!originalClub(pool, fan.clubId)) {
    return remember(fan, after.player, 'closed',
      `${fan.clubName} 已宣布解散。接手联赛席位的俱乐部有了新队徽，你仍然收着老队的那段录像。`);
  }
  const partner = originalClub(pool, fan.academyId);
  const tier = pool.runtimeByClubId[fan.academyId]?.tier;
  if (tier && (tier !== 'youth') !== !!fan.academyPromoted) fan = { ...fan, academyPromoted: tier !== 'youth' };
  if (!partner) {
    fan = remember(fan, after.player, 'academyClosed',
      `${fan.academyName} 已解散。${fan.clubName} 仍在参赛，你还可以通过转会市场申请加入。`);
  }
  if (rejected === fan.clubId || (partner && rejected === fan.academyId)) {
    fan = remember(fan, before.player, 'rejected',
      `你把 ${rejected === fan.clubId ? fan.clubName : fan.academyName} 的回信读了两遍。没能入选，还有机会在别的队伍打出成绩。`);
  }
  const former = before.worldClubs?.runtimeByClubId[fan.clubId];
  const now = pool.runtimeByClubId[fan.clubId];
  if (former && now && former !== now && !fan.progress.some(p => p.moment === 'rebuild')) {
    const lost = former.fullRoster.filter(old => old.status === 'starter' &&
      !now.fullRoster.some(p => p.id === old.id && p.status === 'starter'));
    if (lost.length >= 2) {
      fan = remember(fan, after.player, 'rebuild',
        `${fan.clubName} 的首发一口气换了 ${lost.length} 人，${lost[0]!.name} 和 ${lost[1]!.name} 都不在新首发名单里。队徽还是那一个。`);
    }
  }
  return fan;
}

// Called on every choice, including a second fixture in the same week.
export function settleFandom(before: GameSession, after: GameSession, result: RoundResult, rejected?: string): Player {
  const original = before.player.lifeStory?.fandom;
  if (!original || archived(original)) return after.player;
  const player = recordFanSigning(after.player, after.worldClubs);
  const fan = player.lifeStory?.fandom;
  if (!fan) return player;
  const match = recordAppearance(before, result, fan);
  const next = fan.kind === 'idol' ? followIdol(before, after, match) : followClub(before, after, match, rejected);
  if (next.kind === 'idol' && next.idolClub !== fan.idolClub && !archived(next)) {
    if (next.idolClub) result.passiveEffects.push(`童年心愿 · ${fan.playerName} 转会至 ${next.idolClub.clubName}，你把这支队伍记进了关注名单。`);
    else result.passiveEffects.push(`童年心愿 · ${fan.playerName} 进入了自由市场。你开始留意下一份签约公告。`);
  }
  for (const entry of next.progress.slice(original.progress.length)) {
    result.passiveEffects.push(`童年心愿 · ${entry.description}`);
  }
  return save(player, next);
}
