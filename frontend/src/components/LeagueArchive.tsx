'use client';

import { calendarYear, dateLabel } from '../../../shared/calendar';
import { useState, type ReactNode } from 'react';
import { TIER_LABELS } from '@/lib/clubApplication';
import { localizeMoney } from '@/lib/format';
import type { LeaderboardTeam } from '@/lib/types';
import type { RegionForm } from '../../../shared/clubBusiness';
import { FIRST_SEASON_YEAR, leagueHistoryFor } from '../../../shared/leagueHistory';
import { LEGEND } from '../../../shared/chronicle';
import type { MarketStoryKind } from '../../../shared/playerMarket';
import type { RivalryView, WorldOverview } from '../../../shared/worldOverview';
import type { Following } from './WorldExplorer';
import styles from './WorldExplorer.module.css';

const sections = ['宿敌', '赛区', '动态', '王朝', '传奇', '往届', '故事'] as const;
type Section = typeof sections[number];
type Props = { world: WorldOverview; teams: LeaderboardTeam[]; following: Following };

const storyLabels: Record<MarketStoryKind, string> = {
  departure: '主动离队', release: '离开一队', 'academy-rejection': '青训落选', dissolution: '战队解散',
  signing: '签约', breakthrough: '转会后爆发', injury: '伤病', 'injury-retirement': '因伤退役', retirement: '退役',
};

export function RivalryCard({ record: r, affiliation, opponent }: { record: RivalryView; affiliation?: string; opponent?: string }) {
  return <article className={styles.player}>
    <div className={styles.eyebrow}>
      <span>{{club: '战队之间', person: '选手与战队', duel: '选手之间'}[r.kind]}{r.involvingPlayer && ' · 与你有关'}</span>
      <span data-intensity={r.intensity}>{r.intensity}</span>
    </div>
    <div className={styles.duel}>
      <strong>{r.leftName}</strong>
      <b>{r.meetings ? `${r.leftWins} – ${r.rightWins}` : <small>未交手</small>}</b>
      <strong>{r.rightName}</strong>
    </div>
    {affiliation && <div className={styles.club}>{r.leftName} · {affiliation}</div>}
    {opponent && <div className={styles.club}>{r.rightName} · {opponent}</div>}
    <p className={styles.latest}>{calendarYear(r.since)} 年 · {r.origin}</p>
    {r.latest && r.latest !== r.origin && <p>{calendarYear(r.lastSeason)} 年 · {r.latest}</p>}
  </article>;
}

function Region({ region: r, rank }: { region: RegionForm; rank: number }) {
  return <details className={styles.team}>
    <summary className={styles.line}>
      <span className={styles.rank} data-podium={rank <= 3}>{rank}</span>
      <div>
        <strong>{r.region}</strong>{r.rising && <span className={styles.award}> · 崛起中</span>}
        <div className={styles.muted}>{r.clubs} 支队伍 · {r.titles} 冠{r.majorTitles > 0 && ` · ${r.majorTitles} Major`}</div>
      </div>
      <div className={styles.strength}>
        <b>{r.strength}</b>
        <span data-change={Math.sign(r.delta)}>{r.delta > 0 ? '+' : ''}{r.delta === 0 ? '持平' : r.delta}</span>
      </div>
    </summary>
    <div className={styles.profile}>
      <table className={styles.table}>
        <thead><tr><th>赛季</th><th>实力</th><th>冠军</th><th>Major</th></tr></thead>
        <tbody>{[...r.history].reverse().map(row => <tr key={row.season}>
          <td>{calendarYear(row.season)} 年</td><td>{row.strength}</td><td>{row.titles}</td><td>{row.majorTitles}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </details>;
}

function period(start: number, end: number) {
  return calendarYear(start) + (start === end ? '' : '–' + calendarYear(end)) + ' 年';
}

export function LeagueArchive(props: Props) {
  const [tab, setTab] = useState<Section>('宿敌');
  return <>
    <div className={styles.archiveTabs} role="group" aria-label="联赛档案分类">
      {sections.filter(s => s !== '往届' || props.world.historyEdition).map(section => <button key={section} type="button" aria-pressed={section === tab}
        onClick={() => setTab(section)}>{section}</button>)}
    </div>
    <ArchivePage {...props} tab={tab} key={tab}/>
  </>;
}

function ArchivePage({ tab, world, teams, following }: Props & { tab: Section }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [limit, setLimit] = useState(10);
  const search = query.trim().toLowerCase();
  const matches = (...terms: string[]) => terms.some(text => text.toLowerCase().includes(search));
  const watched = new Set(following.items.map(item => item.id));
  const reset = () => { setQuery(''); setFilter('all'); setLimit(10); };

  function list<T>(
    data: T[], render: (item: T, index: number) => ReactNode,
    hint: ReactNode, empty: string, placeholder: string, filters?: Record<string, string>, compact = false,
  ) {
    return <>
      <div className={styles.tools}>
        {filters && <select aria-label={tab + '筛选'} value={filter} onChange={e => { setFilter(e.target.value); setLimit(10); }}>
          {Object.entries(filters).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>}
        <input type="search" value={query} onChange={e => { setQuery(e.target.value); setLimit(10); }}
          aria-label={placeholder} placeholder={placeholder}/>
      </div>
      <div className={styles.hint}>{hint}</div>
      {data.length ? <div className={compact ? styles.ranking : styles.cards}>
        {data.slice(0, limit).map(render)}
      </div> : <div className="panel-empty">
        {search || (filter !== 'all' && filter !== 'closed') ? <>没有匹配的记录。<button type="button" className="ghost-button" onClick={reset}>清除筛选</button></> : empty}
      </div>}
      {data.length > limit && <button type="button" className="ghost-button" onClick={() => setLimit(limit + 10)}>
        查看更多（{limit} / {data.length}）</button>}
    </>;
  }

  if (tab === '宿敌') {
    const affiliations = new Map<string, string>();
    for (const team of teams) {
      if (!team.clubId) continue;
      for (const member of world.clubs[team.clubId]?.roster ?? []) affiliations.set(member.id, '现效力于 ' + team.name);
    }
    for (const player of world.market?.freeAgents ?? []) affiliations.set(player.id, '自由人');
    const own = teams.find(t=>t.isPlayer);
    if (own?.clubId) affiliations.set('player','现效力于 ' + own.name);
    const affiliation = (r: RivalryView) => r.kind !== 'club' ? affiliations.get(r.leftId) : undefined;
    const opponent = (r: RivalryView) => r.kind === 'duel' ? affiliations.get(r.rightId) : undefined;
    const data = (world.rivalries ?? []).filter(r =>
      (filter === 'all' || filter === r.kind || (filter === 'mine' && r.involvingPlayer) ||
        (filter === 'quiet' && r.intensity === '沉寂')) && matches(r.leftName, r.rightName, r.origin, r.latest, affiliation(r) ?? '', opponent(r) ?? ''));
    return list(data, r => <RivalryCard record={r} affiliation={affiliation(r)} opponent={opponent(r)} key={r.kind + r.leftId + ':' + r.rightId}/>,
      filter === 'duel' ? '转会后恩怨仍在。只有两人代表不同战队同时上场，才会计入交手战绩。' : '战队恩怨留在俱乐部，个人恩怨跟随选手。数字为结怨以来双方的胜场。',
      '还没有形成宿敌。关键比赛的胜负与选手的去留都可能留下故事。',
      '搜索战队、选手或赛事', { all: '全部关系', mine: '与我有关', club: '战队之间', person: '选手与战队', duel:'选手之间', quiet: '已沉寂' });
  }

  if (tab === '赛区') {
    if (!world.league?.regions.length && world.historyEdition === 2) {
      const { historicalFinals } = leagueHistoryFor(world.historyEdition);
      const groups = new Map<string, { names: string[]; majors: number; international: number; regional: number }>();
      for (const team of teams) {
        if (!team.clubId || team.kind !== 'club') continue;
        const orgId = world.clubs[team.clubId]?.orgId;
        if (!orgId) continue;
        const region = team.region === '本地' ? '中国' : team.region;
        const group = groups.get(region) ?? { names: [], majors: 0, international: 0, regional: 0 };
        group.names.push(team.name);
        for (const final of historicalFinals) {
          if (final.clubId !== orgId) continue;
          if (final.major) group.majors++;
          else if (final.regional) group.regional++;
          else group.international++;
        }
        groups.set(region, group);
      }
      const data = [...groups].sort(([, a], [, b]) => b.majors - a.majors || b.international - a.international)
        .filter(([region, group]) => matches(region, ...group.names));
      return list(data, ([region, group]) => <details className={styles.team} key={region}>
        <summary className={styles.line}>
          <div><strong>{region}</strong><div className={styles.muted}>{group.names.length} 支队伍</div></div>
          <span className={styles.trophies}>{group.majors} 座 Major
            <span className={styles.muted}>S 级 {group.international} 冠 · 地区 {group.regional} 冠</span>
          </span>
        </summary>
        <p className={styles.profile}>{group.names.join('、')}</p>
      </details>, '开季版图 · 按参赛赛区汇总 2013–2025 年收录的冠军。展开看球队，首季结束后更新赛区实力。',
      '暂时没有赛区记录。', '搜索赛区', undefined, true);
    }
    const data = [...(world.league?.regions ?? [])].sort((a,b) => b.strength - a.strength)
      .map((region, i) => ({ region, rank: i + 1 })).filter(row => matches(row.region.region));
    return list(data, ({ region, rank }) => <Region key={region.region} region={region} rank={rank}/>,
      world.league?.season ? `${calendarYear(world.league.season)} 年末 · 按赛区实力排名，展开看往季表现。` : '赛区实力在每个赛季结束时更新。',
      '首季结束后可以查看赛区实力和变化。', '搜索赛区', undefined, true);
  }

  if (tab === '动态') {
    const filters = { all: '联赛消息', closed: '解散与接替' };
    if (filter === 'closed') {
      const data = (world.league?.closures ?? []).filter(c => matches(c.name, c.region, c.successorName, c.successorRegion));
      return list(data, c => <article key={c.orgId} className={styles.player}>
        <div className={styles.eyebrow}>{calendarYear(c.season)} 年末 · {c.region} · {TIER_LABELS[c.tier]}</div>
        <strong>{c.name} 解散</strong>
        <p className={styles.latest}>{calendarYear(c.season + 1)} 年，{c.successorName} 接替席位。</p>
        <p>{c.successorRegion} · {TIER_LABELS[c.successorTier]}</p>
      </article>, '接替席位的俱乐部单独计算战绩和荣誉。', '尚无解散记录。', '搜索战队或赛区', filters);
    }
    const data = (world.league?.news ?? []).filter(item => matches(item.title, item.text))
      .sort((a, b) => b.season - a.season || b.week - a.week);
    return list(data, item => <article className={styles.player} key={item.id}>
      <div className={styles.eyebrow}>{dateLabel(item.season, item.week)}</div>
      <strong>{item.title}</strong>
      <p className={styles.latest}>{localizeMoney(item.text)}</p>
    </article>, '媒体爆料仅供参考，俱乐部决定以官方公告为准。', '暂时没有联赛消息。', '搜索战队或消息', filters);
  }

  if (tab === '往届') {
    if (!world.historyEdition) return null;
    const { historicalFinals, childhoodFinals } = leagueHistoryFor(world.historyEdition);
    const hasRegional = historicalFinals.some(f => f.regional);
    const labels = { major: 'Major', other: 'S 级正赛', regional: '地区杯赛' };
    const category = (f: typeof historicalFinals[number]) => f.major ? 'major' : f.regional ? 'regional' : 'other';
    const filters: Record<string, string> = { all: '全部往届决赛', major: labels.major, other: labels.other };
    if (hasRegional) filters.regional = labels.regional;
    const data = historicalFinals.filter(f =>
      (filter === 'all' || filter === category(f)) &&
      matches(String(f.year), f.event, f.clubName, f.opponentName, ...f.starters.map(s => s.name)));
    return list(data, f => <article key={f.id} className={styles.player}>
      <div className={styles.eyebrow}>
        <span>{f.year} · {f.event}</span>
        <span className={styles.award}>{labels[category(f)]}</span>
      </div>
      <strong>{f.clubName}</strong> 击败 {f.opponentName}
      <p className={styles.latest}>胜方焦点 · {f.playerName}</p>
      <p>冠军阵容 · {f.starters.map(s => s.name).join('、')}</p>
      {childhoodFinals.filter(replay => replay.id === f.id).map(replay => <p key={replay.id}>{replay.highlight}</p>)}
    </article>, <>2013–{FIRST_SEASON_YEAR - 1} 年决赛档案 · 只有当届冠军阵容中的选手获得个人荣誉。
      {hasRegional && '地区杯赛计入队史总冠军，单独列在 Major 和 S 级正赛之外。'}</>,
    '没有匹配的决赛。', '搜索年份、赛事、战队或选手', filters);
  }

  if (tab === '王朝') {
    const data = (world.dynasties ?? []).filter(d => matches(d.name, ...d.core));
    return list(data, d => <article key={d.orgId + ':' + d.start} className={styles.player}>
      <div className={styles.eyebrow}>
        <span>{period(d.start, d.end)}</span><span className={styles.award}>{d.label}</span>
      </div>
      <strong>{d.name}</strong>
      <p className={styles.latest}>Major {d.majors} 冠 · S 级正赛 {d.eliteTitles} 冠</p>
      {d.core.length > 0 && <p>核心阵容 · {d.core.join('、')}</p>}
    </article>, <details>
      <summary>怎样的战队可以建立王朝？</summary>
      连续三个赛季内赢下至少 5 座顶级正赛冠军，其中至少 2 座 Major。至少 3 名核心选手各自参加了 75% 以上的夺冠赛事，并在至少两个赛季共同夺冠。
    </details>, '还没有球队留下持续争冠的纪录。', '搜索战队或核心选手');
  }

  if (tab === '传奇') {
    const data = (world.legends ?? []).map((p,i) => ({ p, rank:i + 1 })).filter(({p}) =>
      (filter === 'all' || filter === p.status || (filter === 'watched' && watched.has(p.playerId))) && matches(p.name, ...p.clubs));
    return list(data, ({p, rank}) => <article key={p.playerId} className={styles.player}>
      <div className={styles.eyebrow}><span>#{rank} · {p.label} · {p.status}</span><span className={styles.award}>{p.score} 分</span></div>
      <strong>{p.name}</strong>{p.playerId === 'player' && ' · 你'}
      <p>{p.clubs.join('、')}</p>
      <p className={styles.latest}>Major {p.majors} 冠 · S 级正赛 {p.eliteTitles} 冠</p>
      <p>胜方焦点 {p.mvps} 次，含 Major {p.majorMvps} 次</p>
      <p>夺冠时期 · {period(p.firstSeason, p.lastSeason)}</p>
    </article>, <details>
      <summary>历史地位怎么评？</summary>
      每座 Major 冠军计 10 分，S 级正赛冠军计 3 分。每次胜方焦点计 3 分，Major 焦点再加 4 分。首次到末次夺冠每跨一季加 1 分，最多加 6 分。
      传奇需要跨季夺冠并达到 {LEGEND.score} 分。还须至少 {LEGEND.mvps} 次成为胜方焦点，其中至少 1 次来自 Major。没有 Major 焦点的选手需要累计 {LEGEND.withoutMajorMvp} 次胜方焦点。
    </details>, '顶级赛事结束后，获奖选手将陆续入榜。', '搜索选手或战队',
      { all:'全部选手', '现役':'现役', '自由人':'自由人', '离开赛场':'离开赛场', watched:'已关注' });
  }

  const data = (world.market?.stories ?? []).filter(s =>
    (filter === 'all' || filter === s.kind || (filter === 'watched' && watched.has(s.playerId)) ||
      (filter === 'injured' && ['injury', 'injury-retirement', 'retirement'].includes(s.kind))) && matches(s.playerName, s.clubName, s.text));
  return list(data, s => <article key={s.id} className={styles.player}>
    <div className={styles.eyebrow}><span>{calendarYear(s.season)} 年 · {s.clubName}</span><span className={styles.award}>{storyLabels[s.kind]}</span></div>
    <strong>{s.playerName}</strong>
    <p className={styles.latest}>{s.text}</p>
  </article>, '记录转会、青训与伤病带来的生涯转折。', '暂时没有人物故事。', '搜索选手或战队',
    { all:'人物故事', watched:'已关注', breakthrough:'转会后爆发', 'academy-rejection':'青训落选', departure:'主动离队', injured:'伤病与退役', signing:'签约' });
}
