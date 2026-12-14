import { calendarYear } from '../../../shared/calendar.js';
import { archivedTitles } from './leagueHistory.js';
import type { CareerMemory, WorldDecision, WorldDirectorState } from '../../../shared/worldDirector.js';
import { isFinishedMatch } from '../ai/summary.js';
import { clubArchetype } from '../data/clubIdentity.js';
import { getClub } from '../data/clubs.js';
import { getTournament } from '../data/tournaments.js';
import type { ClubRuntimeState, GameSession, RoundResult, WorldPlayer } from '../types.js';
import { roundPoint } from '../../../shared/calendar.js';
import { fillAcademy } from './npcDevelopment.js';
import { hashString } from './utils.js';
import { clubForSeason, previewClubRuntime } from './worldClubs.js';

// The only information that can cross from a model call into settlement.
// No prose, amounts, scores or arbitrary paths into the save.
export type DirectorProposal = Pick<WorldDecision, 'round' | 'kind' | 'clubId' | 'personId'>;
export interface DirectorOption extends DirectorProposal {
  description: string;
}

export const directorWindow = (round: number) => 1 + 4 * Math.floor((round - 1) / 4);
const LIMIT = 16;

function clubOptions(world: GameSession, clubId: string, round: number) {
  const definition = getClub(clubId);
  const { player } = world;
  const previous = player.director?.decisions ?? [];
  if (!definition || definition.isRival || clubId === player.team?.clubId ||
      previous.some(d => d.clubId === clubId && round - d.round < 12)) return [];
  let club = previewClubRuntime(world, clubId);
  const name = club.displayName ?? definition.name;
  const options: DirectorOption[] = [];
  const add = (kind: DirectorProposal['kind'], description: string, person?: WorldPlayer) => {
    options.push({ round, kind, clubId, personId: person?.id, description: name + ' · ' + description });
  };
  const losing = club.recentResults.slice(0, 3).filter(r => r.result === 'early-exit' || r.result === 'loss').length;
  if ((club.currentForm <= -10 || losing >= 2) && (club.rebuildPressure ?? 0) < 80) {
    add('rebuild', '近期状态低迷，提前物色下个转会窗的补强人选');
  }
  const starters = club.fullRoster.filter(p => p.clubId === clubId && p.status === 'starter');
  if (!starters.some(p => p.id === club.rebuildCorePlayerId)) {
    const leader = starters.sort((a, b) => b.reputation - a.reputation)[0];
    if (leader) add('core', `围绕现有主力 ${leader.name}（${leader.age} 岁，${leader.role}）规划阵容`, leader);
  }
  if (clubArchetype(clubForSeason(definition, world)) === 'development-factory') {
    club = club.academy ? club : fillAcademy(club, world.id, player.year);
    for (const prospect of club.academy ?? []) {
      if (prospect.clubId !== clubId || prospect.status !== 'prospect' || prospect.age > 20 ||
          previous.some(d => d.personId === prospect.id)) continue;
      add('academy', `邀请青训生 ${prospect.name}（${prospect.age} 岁，${prospect.role}）随一队试训。${prospect.scoutingNote ?? ''}`, prospect);
    }
  }
  return options;
}

// Early saves may have no materialized runtimes yet. Preview from the same
// world seed, then materialize only the chosen NPC club at settlement.
export function directorOptions(world: GameSession, round = directorWindow(world.player.round)): DirectorOption[] {
  const pool = world.worldClubs;
  if (!pool || round < 1 || world.player.director?.decisions.some(d => d.round >= round)) return [];
  // A distant academy can make the shortlist before the player turns pro.
  const ids = [...new Set([...pool.activeClubIds, ...pool.relevantClubIds, ...pool.staticClubIds])];
  const options = ids.flatMap(id => clubOptions(world, id, round));
  const key = (o: DirectorOption) => hashString(`${world.id}:${round}:${o.kind}:${o.clubId}:${o.personId}`);
  options.sort((a, b) => key(a) - key(b));
  // Preserve different strategies even when most clubs have similar needs.
  const seen = new Set<string>();
  const unique = options.filter(o => !seen.has(o.kind) && seen.add(o.kind));
  return [...new Set([...unique, ...options])].slice(0, 6).map(option => {
    // Facts for the shortlisted club only. The saved proposal still contains
    // just IDs and an action, so a model cannot write ranks or awards.
    const { clubId, personId } = option;
    const club = previewClubRuntime(world, clubId);
    const orgId = club.business?.orgId ?? clubId;
    const form = (pool.seasonSummaries ?? []).slice(0, 3).reverse().flatMap(summary => {
      const row = summary.clubTable?.find(entry => (entry.orgId ?? entry.clubId) === orgId);
      return row ? [`${calendarYear(summary.season)}年 ${row.vrs}分/${row.titles}冠`] : [];
    });
    const major = pool.majorHistory?.find(event => event.championClubId === clubId && event.season >= (club.business?.foundedSeason ?? 1));
    const individual = personId && pool.majorHistory?.find(event => event.winnerMvp?.playerId === personId);
    const coverage = world.weeklyNews?.slice(-96).reverse().find(item => item.source?.clubId === clubId &&
      item.eventId?.startsWith('club-news:') && item.eventId.includes(':' + orgId + ':'));
    const rival = pool.chronicle?.rivalries.find(link => link.kind === 'club' &&
      (link.leftId === orgId || link.rightId === orgId) && link.lastSeason >= pool.season - 1 &&
      !pool.league?.closures.some(old => old.orgId === link.leftId || old.orgId === link.rightId));
    const market = pool.market?.stories.find(story => story.orgId === orgId && story.season === pool.season);
    const pastMajors = archivedTitles(pool).filter(t => t.major && t.orgId === orgId).length;
    const facts = [
      coverage?.title,
      rival ? `近期对手${rival.leftId === orgId ? rival.rightName : rival.leftName}，双方已交手${rival.leftWins + rival.rightWins}次` : '',
      market?.text,
      form.length ? '往季VRS ' + form.join('→') : '',
      pastMajors ? `2026 年前曾获 ${pastMajors} 座 Major` : '',
      major ? `${calendarYear(major.season)}年赢得Major` : '',
      individual ? `该选手${calendarYear(individual.season)}年曾获Major胜方MVP` : '',
      club.seasonRecord?.events ? `本季${club.seasonRecord.events}站，${club.seasonRecord.titles}冠` : '',
    ].filter(Boolean);
    return facts.length ? { ...option, description: option.description + '（' + facts.join('，') + '）' } : option;
  });
}

function enact(world: GameSession, plan: DirectorProposal, source: WorldDecision['source']): WorldDecision {
  const { player, worldClubs: pool } = world;
  const { clubId, kind, personId } = plan;
  let club: ClubRuntimeState = previewClubRuntime(world, clubId);
  const clubName = club.displayName ?? getClub(clubId)!.name;
  let title: string, text: string;
  if (kind === 'core') {
    const core = club.fullRoster.find(p => p.id === personId)!;
    club = { ...club, rebuildCorePlayerId: core.id };
    title = `${clubName} 确定建队核心`;
    text = `${clubName} 准备围绕 ${core.name} 组建下赛季阵容。其他位置的选手开始重新考虑去留。`;
  } else if (kind === 'rebuild') {
    club = { ...club, rebuildPressure: Math.min(80, (club.rebuildPressure ?? 0) + 8) };
    title = `${clubName} 启动补强评估`;
    text = `近期表现令管理层担忧。${clubName} 开始评估阵容缺口，下个转会窗将更积极地寻找合适人选。`;
  } else {
    club = club.academy ? club : fillAcademy(club, world.id, player.year);
    const trainee = club.academy!.find(p => p.id === personId)!;
    title = `${clubName} 邀请青训选手跟队`;
    text = `${trainee.age} 岁的 ${trainee.name} 将随 ${clubName} 一队试训 ${trainee.role} 位置。能否提拔还要看转会窗的阵容需求。`;
  }
  world.worldClubs = { ...pool!, runtimeByClubId: { ...pool!.runtimeByClubId, [clubId]: club } };
  return { id: 'director:' + plan.round, round: player.round, kind, source, clubId, clubName, personId, title, text };
}

function settleClub(world: GameSession, proposal?: DirectorProposal) {
  const { player } = world;
  const round = directorWindow(player.round);
  if (round === player.round || (!proposal && player.round % 4 !== 0)) return;
  const options = directorOptions(world, round);
  if (!options.length) return;
  // Recompute the shortlist from the live save. A transfer, retirement or
  // recovery can invalidate even a timely, originally valid suggestion.
  const selected = proposal?.round === round && options.find(o =>
    o.kind === proposal.kind && o.clubId === proposal.clubId && o.personId === proposal.personId);
  if (selected) return enact(world, selected, 'qwen');
  if (player.round % 4 === 0) return enact(world, options[0]!, 'local');
}

function rememberMatch(state: WorldDirectorState, world: GameSession, match: RoundResult) {
  const round = match.playedRound ?? match.round;
  const team = match.teamSnapshot;
  const opponent = match.opponentSnapshot;
  const fixture = /^tournament-(.+)--(\d+)$/.exec(match.eventId) ?? /^tourney-injury-(.+)-(\d+)$/.exec(match.eventId);
  const tournament = fixture && getTournament(fixture[1]!);
  const archive = world.tournamentHistory?.find(t => t.tournamentId === tournament?.id);
  const title = match.success && tournament && Number(fixture![2]) + 1 === tournament.bracket.length &&
    archive?.playerTeamClubId && archive.playerTeamClubId === archive.championClubId &&
    (!team || archive.playerTeamClubId === team.clubId);
  const debut = !state.memories.some(m => m.kind === 'match');
  const milestone = title ? 'title' : debut ? 'debut' : tournament?.tier === 'major' ? 'major' : undefined;
  const who = team ? `你代表${team.name}` : '你';
  const against = opponent ? `对阵${opponent.name}` : '';
  const outcome = match.success ? '获胜' : '落败';
  const score = match.seriesScore;
  const line = score && score.player !== score.opponent && (score.player > score.opponent) === match.success
    ? `${score.player} 比 ${score.opponent}` : '';
  state.memories.unshift({
    id: `match:${round}:${match.eventId}`, kind: 'match', round,
    milestone, clubId: opponent?.clubId,
    text: `${debut ? '首次出场，' : ''}${who}在「${match.eventTitle}」${against}，${line}${outcome}${title ? '并夺冠' : ''}。`,
  });
}

function practiced({ player }: GameSession, personId: string) {
  const record = player.weeklyTeamActions?.['practice:' + personId];
  return record?.year === player.year && record.week === player.week && record.count > 0;
}

function settlePromise(before: GameSession, world: GameSession, state: WorldDirectorState, result: RoundResult, week: RoundResult[]) {
  const { player } = world;
  const { round } = player;
  const active = state.promise;
  if (active) {
    const { clubId, personId, personName } = active;
    const kept = before.player.team?.clubId === clubId && practiced(before, personId);
    const left = player.team?.clubId !== clubId || !player.roster?.some(tm => tm.id === personId);
    if (!kept && !left && round < active.dueRound) return;
    const milestone = kept ? 'kept' : left ? 'cancelled' : 'missed';
    const text = kept ? `你兑现了和 ${personName} 的约定，一起加练了配合。`
      : left ? `你和 ${personName} 已不在同一阵容，之前约好的加练取消了。`
      : `约好的日子过去了，你没能和 ${personName} 一起加练。`;
    state.memories.unshift({ id: 'promise-end:' + active.round, round, kind: 'promise', personId, clubId, text, milestone });
    const delta = kept ? 2 : left ? 0 : -1;
    const trust = Math.min(100, Math.max(0, player.teamTrust + delta));
    const change = left ? 0 : trust - player.teamTrust;
    if (change) player.teamTrust = trust;
    result.passiveEffects.push(text + (change ? ` 队伍信任 ${change > 0 ? '+' : ''}${change}` : ''));
    delete state.promise;
    return;
  }
  const invite = week.find(r => r.eventId.startsWith('ai-world-') && r.choiceId.startsWith('practice:'));
  if (!invite || !player.team || player.team.clubId !== invite.teamSnapshot?.clubId) return;
  const personId = invite.choiceId.slice('practice:'.length);
  const tm = player.roster?.find(member => member.id === personId);
  if (!tm) return;
  const text = `在团队行动中选择「加练」，和 ${tm.name} 一起练习一次。`;
  const clubId = player.team.clubId;
  state.promise = { round, dueRound: round + 4, personId, personName: tm.name, clubId, text };
  state.memories.unshift({ id: 'promise:' + round, round, kind: 'promise', personId, clubId,
    text: `你答应 ${tm.name} 用接下来的四周找时间一起加练。` });
  result.passiveEffects.push('接下来四周内，' + text);
}

function trimMemories(memories: CareerMemory[]) {
  if (memories.length <= LIMIT) return memories;
  const keep = new Set<CareerMemory>();
  for (const milestone of ['debut', 'title', 'major', 'kept']) {
    const item = memories.find(m => m.milestone === milestone);
    if (item) keep.add(item);
  }
  for (const kind of ['life', 'person']) {
    const item = memories.find(m => m.kind === kind);
    if (item) keep.add(item);
  }
  for (const item of memories) {
    if (keep.size === LIMIT) break;
    keep.add(item);
  }
  return memories.filter(m => keep.has(m));
}

/** Called only at the weekly commit. Never mutates an earlier save or a frozen bracket. */
export function settleDirector(before: GameSession, world: GameSession, result: RoundResult, proposal?: DirectorProposal): void {
  const { player } = world;
  const { round } = player;
  if (round <= before.player.round || player.director?.settledRound === round) return;
  const previous = player.director;
  const state: WorldDirectorState = { ...previous, settledRound: round, memories: [...(previous?.memories ?? [])], decisions: previous?.decisions ?? [] };
  if (!previous) {
    if (player.lifeStory) {
      state.memories.push({ id: 'friend', round: 0, kind: 'life', text: `你在${player.lifeStory.birthplace}长大，儿时好友是${player.lifeStory.friend}。` });
    }
    // Backfill an old career once, without replaying effects or making
    // decisions for weeks that had already been committed.
    const prior = world.history.filter(r => (r.playedRound ?? r.round) < round && isFinishedMatch(r) && r.matchStats);
    const debut = prior[0];
    if (debut) {
      for (const match of new Set([debut, ...prior.slice(-3)])) rememberMatch(state, world, match);
    }
  }
  const week = world.history.slice(-32).filter(r => (r.playedRound ?? r.round) === round);
  const match = week.find(r => isFinishedMatch(r) && r.matchStats);
  if (match) rememberMatch(state, world, match);
  const oldTeam = before.player.team;
  if (oldTeam && oldTeam.clubId === player.team?.clubId) {
    const mgmt = player.management;
    if (mgmt?.contract?.kind === 'commercial' && mgmt.lastBusiness === before.player.round &&
        mgmt.lastBusiness !== before.player.management?.lastBusiness) {
      state.memories.unshift({ id: 'contract:' + round, round, kind: 'life', clubId: oldTeam.clubId,
        text: `你在${oldTeam.name}履行了商业合同，完成了约好的品牌活动或直播。` });
    }
    for (const tm of before.player.roster ?? []) {
      if (practiced(before, tm.id) && state.promise?.personId !== tm.id &&
          !state.memories.some(m => m.id === 'practice:' + tm.id)) {
        state.memories.unshift({ id: 'practice:' + tm.id, kind: 'person', round, personId: tm.id,
          clubId: oldTeam.clubId, text: `在${oldTeam.name}效力时，你曾和 ${tm.name} 一起留下来加练。` });
      }
      if (before.player.management?.recommendation?.round === before.player.round &&
          before.player.management.recommendation.id === tm.id) {
        state.memories.unshift({ id: `backed:${round}:${tm.id}`, kind: 'person', round, personId: tm.id,
          clubId: oldTeam.clubId, text: `在${oldTeam.name}，你曾向教练举荐队友 ${tm.name}。` });
      }
      if (player.roster?.some(member => member.id === tm.id)) continue;
      const retired = world.weeklyNews?.slice(-16).some(n => n.eventId === `teammate-retired:${player.year}:${tm.id}`);
      state.memories.unshift({ id: `left:${round}:${tm.id}`, kind: 'person', round, personId: tm.id,
        clubId: oldTeam.clubId, text: `在${oldTeam.name}和你一起训练的 ${tm.name} ${retired ? '宣布退役' : '离开了这套阵容'}。` });
    }
  }
  settlePromise(before, world, state, result, week);
  state.memories = trimMemories(state.memories);
  const decision = settleClub(world, proposal);
  if (decision) {
    state.decisions = [decision, ...state.decisions].slice(0, LIMIT);
    world.weeklyNews = [...(world.weeklyNews ?? []), {
      id: decision.id, eventId: decision.id, type: 'broadcast', title: decision.title, narrative: decision.text,
      createdAt: result.createdAt, source: { kind: 'broadcast', clubId: decision.clubId, resultId: decision.id,
        ...roundPoint(round, player) },
    }];
  }
  player.director = state;
}
