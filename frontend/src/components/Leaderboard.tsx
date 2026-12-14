import { calendarYear } from '../../../shared/calendar';
import { useState } from 'react';
import type { LeaderboardTeam } from '@/lib/types';
import { FIRST_SEASON_YEAR, leagueHistoryFor } from '../../../shared/leagueHistory';
import { clubHeritageById } from '../../../shared/clubHeritage';
import { academyAffiliation, TIER_LABELS } from '@/lib/clubApplication';
import type { WorldClubProfile, WorldOverview } from '../../../shared/worldOverview';
import type { Following } from './WorldExplorer';
import { RivalryCard } from './LeagueArchive';
import styles from './WorldExplorer.module.css';

interface Props {
  teams: LeaderboardTeam[];
  world?: WorldOverview;
  following: Following;
}

function tierName(tier: WorldClubProfile['tier'], profile?: WorldClubProfile) {
  if (tier !== 'top') return TIER_LABELS[tier];
  return profile?.isLegacyGiant ? '传统豪门' : '世界强队';
}

export function Leaderboard({ teams, world, following }: Props) {
  const [limit, setLimit] = useState(10);
  const [query, setQuery] = useState('');
  const [onlyFollowing, setOnlyFollowing] = useState(false);
  const [season, setSeason] = useState(0);
  const seasons = [...new Set(Object.values(world?.clubs ?? {}).flatMap(club => club.seasons.map(row => row.season)))]
    .sort((a, b) => b - a);
  const search = query.trim().toLowerCase();
  const sorted = teams.flatMap(team => {
    if (team.kind === 'free-agent') return [];
    const profile = team.clubId ? world?.clubs[team.clubId] : undefined;
    const archive = profile?.seasons.find(row => row.season === season);
    if (season && !archive) return [];
    // A newly registered club may take the same league slot as a disbanded one.
    const orgId = profile?.orgId ?? team.clubId;
    const heritage = world?.historyEdition === 2 && profile?.orgId ? clubHeritageById[profile.orgId] : undefined;
    const savedId = 'team:' + orgId;
    const saved = !!profile && following.items.some(item => item.id === savedId);
    return [{ team, profile, archive, heritage, points: archive?.vrs ?? team.points, orgId, savedId, saved }];
  }).sort((a, b) => b.points - a.points);
  const matching = sorted.map((row, index) => ({ ...row, rank: index + 1 }))
    .filter(({ team, saved, heritage }) => (!onlyFollowing || saved) &&
      [team.name, team.tag, team.region, heritage?.origin ?? ''].some(text => text.toLowerCase().includes(search)));
  const rows = matching.slice(0, limit);
  const home = matching.find(row => row.team.isPlayer);
  if (home && !rows.includes(home)) rows.push(home);
  const former = world && onlyFollowing && !season ? following.items.filter(item =>
    item.id.startsWith('team:') && item.name.toLowerCase().includes(search) &&
    !sorted.some(row => row.savedId === item.id)) : [];

  return <>
    <div className={styles.tools}>
      {seasons.length > 0 && <select aria-label="排行赛季" value={season}
        onChange={e => { setSeason(Number(e.target.value)); setLimit(10); }}>
        <option value={0}>本季 VRS</option>
        {seasons.map(s => <option key={s} value={s}>{calendarYear(s)} 年末</option>)}
      </select>}
      <input type="search" placeholder={world?.historyEdition === 2 ? '战队、赛区或发源地' : '战队或赛区'} aria-label="搜索战队或赛区" value={query}
        onChange={e => { setQuery(e.target.value); setLimit(10); }}/>
      <button className="ghost-button" type="button" aria-pressed={onlyFollowing}
        onClick={() => { setOnlyFollowing(!onlyFollowing); setLimit(10); }}>只看关注</button>
    </div>
    <p className={styles.hint}>{season
      ? `${calendarYear(season)} 年末 VRS · 仅按目前仍在联赛的俱乐部重排。展开查看历季战绩和当前阵容。`
      : world ? 'VRS 排行 · 冠数按队史累计，含 Major。展开查看本季战绩、阵容与图池。' : 'VRS 排行 · 当前积分'}</p>
    <div className={styles.ranking}>
      {rows.map(({ team, rank, points, archive, profile, heritage, orgId, saved, savedId }) => {
        const tier = archive?.tier ?? profile?.tier;
        const affiliation = academyAffiliation(team.clubId, id => teams.find(t => t.clubId === id)?.name);
        const tierLabel = team.kind === 'amateur' ? '业余队' : tier && tierName(tier, profile);
        const honours = archive ?? profile?.lifetime ?? profile?.current;
        const rivals = world?.rivalries?.filter(r => r.rightId === orgId || (r.kind === 'club' && r.leftId === orgId)) ?? [];
        const summary = <>
          <span className={styles.rank} data-podium={!season && rank <= 3}>{rank}</span>
          <div><strong>{team.name}</strong>{team.isPlayer && !season ? ' · 你' : ''}
            <div className={styles.muted}>{team.kind === 'club' && team.tag && `${team.tag} · `}{team.region}{tierLabel ? ' · ' + tierLabel : ''}{saved ? ' · 已关注' : ''}</div>
          </div>
          {honours && <span className={styles.trophies}>
            {honours.titles} 冠
            {honours.majorTitles > 0 && <span className={styles.award}>Major × {honours.majorTitles}</span>}
          </span>}
          <b>{points}</b>
        </>;
        return profile ? <details key={savedId} className={styles.team}>
          <summary className={styles.line}>{summary}</summary>
          <div className={styles.profile}>
            <div className={styles.line}>
              <strong>战队档案</strong>
              <button type="button" className="ghost-button" aria-pressed={saved}
                onClick={() => following.toggle({ id: savedId, name: team.name })}>
                {saved ? '取消关注' : '关注战队'}
              </button>
            </div>
            {affiliation && <p>{affiliation}</p>}
            {heritage && <>
              <p>发源地 · {heritage.origin}</p>
              <p>{heritage.story}</p>
            </>}
            <ClubHistory edition={world?.historyEdition} profile={profile} currentVrs={team.points} selectedSeason={season}/>
            {rivals.length > 0 && <details className={styles.rivalries}>
              <summary>宿敌关系 · {rivals.length} 条</summary>
              <div className={styles.cards}>
                {rivals.map(r => <RivalryCard key={r.kind + r.leftId + ':' + r.rightId} record={r}/>)}
              </div>
            </details>}
          </div>
        </details> : <div key={team.clubId ?? team.name} className={styles.line}>{summary}</div>;
      })}
    </div>
    {former.map(item => {
      const closure = world?.league?.closures.find(c => 'team:' + c.orgId === item.id);
      return <article className={styles.player} key={item.id}>
        <div className={styles.line}>
          <div><strong>{item.name}</strong><p>{closure ? `${calendarYear(closure.season)} 年解散` : '已离开当前联赛'}</p></div>
          <button type="button" className="ghost-button" onClick={() => following.toggle(item)}>取消关注</button>
        </div>
      </article>;
    })}
    {!matching.length && !former.length && <div className="panel-empty">
      {onlyFollowing && !search ? '还没有符合条件的关注战队。展开战队可以添加关注。' : '没有匹配的战队'}
    </div>}
    {matching.length > limit && <button type="button" className="ghost-button" onClick={() => setLimit(limit + 10)}>查看更多战队</button>}
  </>;
}

function ClubHistory({ edition, profile, currentVrs, selectedSeason }: {
  edition: WorldOverview['historyEdition'];
  profile: WorldClubProfile;
  currentVrs: number;
  selectedSeason: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const seasons = profile.seasons.filter((row, index) => expanded || index < 3 || row.season === selectedSeason);
  const trophies = edition ? leagueHistoryFor(edition).historicalFinals.filter(f => f.clubId === profile.orgId) : [];
  const starters = profile.roster.filter(member => member.status === 'starter');
  const academy = profile.roster.filter(member => member.status === 'prospect');
  const trial = profile.roster.find(member => member.status === 'trial');
  return <>
    {profile.foundedSeason != null && profile.foundedSeason > 1 && <p>{calendarYear(profile.foundedSeason)} 年加入联赛</p>}
    {profile.lifetime && <p>队史 {profile.lifetime.titles} 冠 · 其中 Major {profile.lifetime.majorTitles} 冠</p>}
    {trophies.length > 0 && <details className={styles.finals}>
      <summary>往日荣誉 · {FIRST_SEASON_YEAR} 年前 {trophies.length} 冠</summary>
      {trophies.map(f => <p key={f.id}>{f.year} · {f.event}{f.regional && '（地区杯赛）'} · 击败 {f.opponentName} · {f.playerName} 领衔</p>)}
    </details>}
    <table className={styles.table}>
      <thead><tr><th>赛季</th><th>级别</th><th>VRS</th><th>战力</th><th>正赛冠军</th></tr></thead>
      <tbody>
        <tr><td>本季</td><td>{tierName(profile.tier, profile)}</td><td>{currentVrs}</td>
          <td>{profile.power.toFixed(1)}</td>
          <td>{profile.current ? <TitleCount {...profile.current}/> : '—'}</td></tr>
        {seasons.map(row => <tr key={row.season} data-selected={row.season === selectedSeason}>
          <td>{calendarYear(row.season)} 年</td><td>{tierName(row.tier, profile)}</td><td>{row.vrs}</td>
          <td>{row.power.toFixed(1)}</td><td><TitleCount {...row}/></td>
        </tr>)}
      </tbody>
    </table>
    {(expanded || seasons.length < profile.seasons.length) &&
      <button type="button" className="ghost-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? '收起往季' : `查看全部 ${profile.seasons.length} 季记录`}
      </button>}
    {profile.current && <p>本季已完成 {profile.current.events} 项赛事（含预选赛）</p>}
    {profile.latestMajorTitle && <p className={styles.award}>最近一次 Major 夺冠 · {profile.latestMajorTitle}</p>}
    {profile.mapProfile && <ClubMaps profile={profile.mapProfile}/>}
    {starters.length > 0 && <div className={styles.finals}>
      <strong>一队名单</strong>
      {starters.map(p => <p key={p.id} className={styles.line}>
        <span>{p.name} · {p.age} 岁 · {p.role}{p.region && <small className={styles.muted}> · {p.region}</small>}</span>
        {p.honours && <span className={styles.trophies}>{p.honours.titles} 冠
          {p.honours.majorTitles > 0 && <span className={styles.award}>Major × {p.honours.majorTitles}</span>}
        </span>}
      </p>)}
    </div>}
    {trial && <p>一队试训 · {trial.name}（{trial.age} 岁） · {trial.role}</p>}
    {academy.length > 0 && <p>青训 · {academy.map(p => `${p.name}（${p.age} 岁）`).join('、')}</p>}
    {profile.finals.length > 0 && <div className={styles.finals}>
      <strong>近期决赛</strong>
      {profile.finals.map((match, index) => <p key={index}>{match}</p>)}
    </div>}
  </>;
}

function ClubMaps({ profile }: { profile: NonNullable<WorldClubProfile['mapProfile']> }) {
  const { coach, proficiency } = profile;
  const maps = Object.entries(proficiency).sort((a, b) => b[1] - a[1]);
  return <>
    <p>现任教练 · {coach.name}（{coach.style}）</p>
    <p>擅长 {maps.slice(0, 2).map(([map]) => map).join('、')} · 短板 {maps.at(-1)?.[0]}</p>
    <details className={styles.rivalries}>
      <summary>查看当前图池和执教能力</summary>
      <p>赛前研究 {coach.preparation} · 临场调整 {coach.adaptation}</p>
      <p className={styles.muted}>研究能力影响选图和禁图，临场调整影响回合建议和后续地图。熟练度满分 100。</p>
      {maps.map(([name, rating]) => (
        <div className={styles.line} key={name}>
          <strong>{name}</strong>
          <meter aria-label={name + ' 熟练度'} min={0} max={100} value={rating}/>
          <span>{rating}</span>
        </div>
      ))}
    </details>
  </>;
}

function TitleCount({ titles, majorTitles }: { titles: number; majorTitles: number }) {
  return <>{titles}{majorTitles > 0 && <div>含 {majorTitles} Major</div>}</>;
}
