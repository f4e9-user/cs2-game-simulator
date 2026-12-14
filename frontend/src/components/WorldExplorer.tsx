'use client';

import { calendarYear } from '../../../shared/calendar';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import type { PublicFreeAgent } from '../../../shared/playerMarket';
import type { LeaderboardTeam } from '@/lib/types';
import type { WorldOverview, WorldRosterMember } from '../../../shared/worldOverview';
import { Leaderboard } from './Leaderboard';
import { LeagueArchive } from './LeagueArchive';
import { AnnualLeaderboard } from './AnnualLeaderboard';
import styles from './WorldExplorer.module.css';

interface Props {
  sessionId: string;
  token?: string;
  day?: number;
  mode: 'ranking' | 'scouting' | 'archive';
  teams: LeaderboardTeam[];
  initialAnnualSeason?: number;
}

type Saved = { id: string; name: string };
export type Following = { items: Saved[]; toggle: (entry: Saved) => void };

function loadSaved(key: string): Saved[] {
  try {
    const items: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(items)
      ? items.filter(item => typeof item?.id === 'string' && typeof item?.name === 'string')
      : [];
  } catch {
    return [];
  }
}

export function WorldExplorer({ sessionId, token, day, mode, teams, initialAnnualSeason }: Props) {
  const [annual, setAnnual] = useState(initialAnnualSeason !== undefined);
  const key = 'world-follow-' + sessionId;
  const [items, setItems] = useState(() => loadSaved(key));
  const [localError, setLocalError] = useState(false);
  const [world, setWorld] = useState<WorldOverview>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    api.getWorldOverview(sessionId, token, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return;
        if (data.clubs && Array.isArray(data.watchlist)) setWorld(data);
        else setError(true);
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [sessionId, token, day, attempt]);

  function toggle(entry: Saved) {
    const next = items.some(item => item.id === entry.id)
      ? items.filter(item => item.id !== entry.id) : [...items, entry];
    setItems(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setLocalError(false);
    } catch {
      setLocalError(true);
    }
  }

  return <section className={styles.explorer}>
    {error && <div role="alert" className={styles.status}>
      暂时无法载入联赛信息。
      <button type="button" className="ghost-button" onClick={() => setAttempt(attempt + 1)}>重试</button>
    </div>}
    {localError && <p role="status">此浏览器无法保存关注名单，离开世界页后可能丢失。</p>}
    {mode === 'ranking' && <div className={styles.rankSwitch} role="group" aria-label="排行榜类型">
      <button type="button" aria-pressed={!annual} onClick={()=>setAnnual(false)}>战队排名</button>
      <button type="button" aria-pressed={annual} onClick={()=>setAnnual(true)}>年度 Top 20</button>
    </div>}
    {mode === 'ranking' && !annual
      ? <Leaderboard teams={teams} world={world} following={{ items, toggle }}/>
      : !world ? !error && <div className="panel-empty" role="status">正在载入联赛信息…</div>
        : mode === 'ranking' ? <AnnualLeaderboard rankings={world.annualRankings ?? []} season={initialAnnualSeason} following={{items,toggle}} />
        : mode === 'archive'
          ? <LeagueArchive world={world} teams={teams} following={{ items, toggle }}/>
          : <Scouting world={world} teams={teams} following={{ items, toggle }}/>}
  </section>;
}

const STATUS: Record<WorldRosterMember['status'], string> = {
  prospect: '青训', starter: '首发', bench: '替补', trial: '试训', 'free-agent': '自由人',
};


interface Entry {
  member: WorldRosterMember;
  club: string;
  tag: string;
  agent?: PublicFreeAgent;
}

const positions = { IGL: '指挥', AWPer: '狙击手', Entry: '突破手', Support: '辅助', Lurker: '潜伏位' };
const ambitions = { 争冠: '想冲击冠军', 薪资: '追求高薪', 首发: '争取首发', 忠诚: '希望长期效力' };

function Scouting({ world, teams, following }: Pick<Props, 'teams'> & { world: WorldOverview; following: Following }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('starters');
  const [sort, setSort] = useState('recent');
  const [limit, setLimit] = useState(10);
  const selected = new Set(following.items.map(item => item.id));
  const players: Entry[] = teams.flatMap(team => {
    const profile = team.clubId && world.clubs[team.clubId];
    return profile ? profile.roster.map(member => ({ club: team.name, tag: team.tag, member })) : [];
  });
  // Keep the same follow key during a period without a contract.
  for (const agent of world.market?.freeAgents ?? []) {
    players.push({ member: { ...agent, status: 'free-agent' }, agent, club: agent.formerClub, tag: agent.region });
  }

  const search = query.trim().toLowerCase();
  const market = filter === 'market';
  const visible = players.filter(({ club, tag, member, agent }) => {
    if (filter === 'starters' && member.status !== 'starter') return false;
    if (filter === 'followed' && !selected.has(member.id)) return false;
    if (market && !agent) return false;
    if (filter === 'major' && !member.majorSpotlights) return false;
    if (filter === 'academy' && member.status !== 'prospect') return false;
    if (filter === 'young' && (member.age > 20 || member.status !== 'starter')) return false;
    if (filter === 'scouts' && !world.watchlist.includes(member.id)) return false;
    return [member.name, club, tag, member.role, positions[member.role]].some(text => text.toLowerCase().includes(search));
  });
  if (filter === 'scouts') {
    visible.sort((a, b) => world.watchlist.indexOf(a.member.id) - world.watchlist.indexOf(b.member.id));
  } else if (market) {
    visible.sort((a,b) => sort === 'age' ? a.member.age - b.member.age :
      sort === 'salary' ? b.agent!.askingSalary - a.agent!.askingSalary :
        b.agent!.sinceSeason - a.agent!.sinceSeason);
  }
  const missing = filter === 'followed' ? following.items.filter(item =>
    !item.id.startsWith('team:') && !players.some(p => p.member.id === item.id) &&
    item.name.toLowerCase().includes(search)) : [];

  return <>
    <div className={styles.tools}>
      <select aria-label="选手名单" value={filter} onChange={e => { setFilter(e.target.value); setLimit(10); }}>
        <option value="starters">一队首发</option>
        <option value="scouts">球探推荐 · 青训</option>
        <option value="market">自由市场</option>
        <option value="academy">青训名单</option>
        <option value="young">20 岁及以下首发</option>
        <option value="major">Major 焦点选手</option>
        <option value="all">全部选手</option>
        <option value="followed">我关注的选手</option>
      </select>
      {market && <select value={sort} aria-label="自由人排序" onChange={e => { setSort(e.target.value); setLimit(10); }}>
        <option value="recent">最近离队</option><option value="salary">要价从高到低</option><option value="age">年龄从小到大</option>
      </select>}
      <input type="search" aria-label="搜索选手、位置或战队" placeholder="搜索选手、位置或战队" value={query}
        onChange={e => { setQuery(e.target.value); setLimit(10); if (filter === 'scouts' || filter === 'starters') setFilter('all'); }}/>
    </div>
    <p className={styles.hint}>{calendarYear(world.season)} 年 · {filter === 'scouts'
      ? '球探根据近期表现选出青训新秀，名单每季更新。'
      : market ? `${visible.length} 名自由人 · 要价为期望月薪。`
        : `${visible.length} 名选手 · 关注名单保存在本机。`}</p>
    <div className={styles.cards}>
      {visible.slice(0, limit).map(entry => <PlayerCard key={entry.member.id} entry={entry} world={world} following={following}/>)}
      {missing.map(item => {
        const legend = world.legends?.find(p => p.playerId === item.id);
        const latest = world.market?.stories.find(s => s.playerId === item.id);
        return <article key={item.id} className={styles.player}>
          <div className={styles.line}>
            <div><strong>{item.name}</strong><p>{legend?.status ?? '已不在当前公开名单中。'}</p></div>
            <button type="button" className="ghost-button" onClick={() => following.toggle(item)}>取消关注</button>
          </div>
          {latest && <p>{calendarYear(latest.season)} 年 · {latest.text}</p>}
        </article>;
      })}
    </div>
    {!visible.length && !missing.length && <div className="panel-empty">
      {search ? '没有匹配的选手' : filter === 'followed' ? '关注选手后，可以在这里查看他们的新东家和近况。'
        : market ? '目前没有待签约的自由人。' : '暂无相关选手记录'}
    </div>}
    {visible.length > limit && <button type="button" className="ghost-button" onClick={() => setLimit(limit + 10)}>查看更多选手</button>}
  </>;
}

function PlayerCard({ entry, world, following }: { entry: Entry; world: WorldOverview; following: Following }) {
  const { member, club, agent } = entry;
  const active = following.items.some(item => item.id === member.id);
  const academy = member.status === 'prospect';
  const contract = member.contract;
  const injury = agent?.injury ?? contract?.injury;
  const stories = world.market?.stories.filter(s => s.playerId === member.id) ?? [];
  const rivalries = world.rivalries?.filter(r => r.kind === 'person' && r.leftId === member.id ||
    r.kind === 'duel' && (r.leftId === member.id || r.rightId === member.id)) ?? [];
  const rankings = (world.annualRankings ?? []).flatMap(list => {
    const entry = list.entries.find(e => e.id === member.id);
    return entry ? [`${calendarYear(list.season)} 年 · 年度第 ${entry.rank} 名 · Rating ${entry.rating.toFixed(2)}`] : [];
  });
  const latest = member.milestones?.[0];
  const displayHistory = (member.milestones?.length ?? 0) > 1 || (!academy && member.scoutingNote) ||
    stories.length > 0 || rivalries.length > 0 || rankings.length > 0;
  return <article className={styles.player}>
    <div className={styles.line}>
      <div>
        <strong>{member.name}</strong> · {member.age} 岁 · {member.role}
        <div className={styles.club}>{agent ? `自由人 · 原队 ${club}` : `${club} · ${STATUS[member.status]}`}</div>
        {member.honours && <div className={styles.award}>
          生涯 {member.honours.titles} 冠{member.honours.majorTitles > 0 && ` · 含 ${member.honours.majorTitles} 座 Major`}
        </div>}
        {!!member.majorSpotlights && <span className={styles.award}>Major 胜方焦点 × {member.majorSpotlights}</span>}
      </div>
      <button type="button" className="ghost-button" aria-pressed={active}
        aria-label={`${active ? '取消关注' : '关注'} ${member.name}`}
        onClick={() => following.toggle({ id: member.id, name: member.name })}>
        {active ? '已关注' : '关注'}
      </button>
    </div>
    {agent && <>
      <p className={styles.latest}>{ambitions[agent.ambition]} · 要价 {formatMoney(agent.askingSalary)}/月</p>
      <p>{calendarYear(agent.sinceSeason)} 年 · {agent.reason}</p>
    </>}
    {contract && <>
      <p className={styles.latest}>{ambitions[contract.ambition]} · 月薪 {formatMoney(contract.salary)}</p>
      <p>合同至 {calendarYear(contract.untilSeason)} 年底{contract.askingSalary !== contract.salary && ` · 期望月薪 ${formatMoney(contract.askingSalary)}`}</p>
    </>}
    {injury && <p className={styles.award}>{injury}</p>}
    {academy && member.scoutingNote && <p>{member.scoutingNote}</p>}
    {latest && <p className={styles.latest}>{latest}</p>}
    {displayHistory && <details><summary>选手履历</summary>
      {rankings.map(line=><p key={line} className={styles.award}>{line}</p>)}
      {member.milestones?.slice(1).map((line, i) => <p key={i}>{line}</p>)}
      {stories.map(s => <p key={s.id}>{calendarYear(s.season)} 年 · {s.text}</p>)}
      {rivalries.map(r => <p key={r.kind + r.leftId + r.rightId}>与{r.leftId === member.id ? r.rightName : r.leftName}的过往 · {r.origin}</p>)}
      {!academy && member.scoutingNote && <p>青训时期的球探记录 · {member.scoutingNote}</p>}
    </details>}
  </article>;
}
