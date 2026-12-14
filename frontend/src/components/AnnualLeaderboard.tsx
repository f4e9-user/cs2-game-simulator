'use client';

import { calendarYear, dateLabel } from '../../../shared/calendar';
import { useState } from 'react';
import { ANNUAL_JUDGES, ANNUAL_MINIMUM as min } from '../../../shared/annualRanking';
import type { PublishedRanking } from '../../../shared/worldOverview';
import type { Following } from './WorldExplorer';
import styles from './WorldExplorer.module.css';

interface Props {
  rankings: PublishedRanking[];
  following: Following;
  season?: number;
}

function BallotGuide() {
  return (
    <details className={styles.guide}>
      <summary>评选规则与评委</summary>
      <p>
        每季结束后，赛场周刊评选年度个人 Top 20。入围至少需要参加 {min.events} 站赛事、打完 {min.matches}{' '}
        场系列赛，其中 {min.eliteMatches} 场为 S 级正赛或 Major。退赛不计，转会后合并当季成绩。
      </p>
      <p>
        个人 Rating、对手强度、关键场次、胜方 MVP
        和奖杯共同影响排名。数据接近时，评委的偏好可能改变顺位。表现出色的无冠选手也能入选。
      </p>
      <p>{ANNUAL_JUDGES.map((j) => j.name + '看重' + j.focus).join('，')}。</p>
      <p>这是游戏内的媒体评选。缺少逐场数据时，系统根据当时的阵容、场上表现和胜负估算 NPC 的 Rating。</p>
    </details>
  );
}

export function AnnualLeaderboard({ rankings, following, season }: Props) {
  const [year, setYear] = useState(season);
  const [query, setQuery] = useState('');
  const list = rankings.find((r) => r.season === year) ?? rankings[0];
  if (!list)
    return (
      <>
        <div className="panel-empty">还没有年度榜单。赛季结束、参赛样本足够后，赛场周刊会公布首份榜单。</div>
        <BallotGuide />
      </>
    );
  const d = list.debate;
  const needle = query.trim().toLowerCase();
  const rows = list.entries.filter((e) =>
    [e.name, ...e.clubs, e.id === 'player' ? '我' : ''].some((t) => t.toLowerCase().includes(needle)),
  );
  const mine = list.entries.find((e) => e.id === 'player');
  return (
    <>
      <div className={styles.tools}>
        <select
          aria-label="年度榜单赛季"
          value={list.season}
          onChange={(e) => {
            setYear(+e.target.value);
            setQuery('');
          }}
        >
          {rankings.map((r) => (
            <option value={r.season} key={r.season}>
              {calendarYear(r.season)} 年
            </option>
          ))}
        </select>
        <input
          type="search"
          placeholder="搜索选手或战队"
          aria-label="搜索年度选手或战队"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className={styles.eyebrow}>
        <span>
          赛场周刊 · {list.eligible} 人入围{mine && <span className={styles.award}> · 你排第 {mine.rank}</span>}
        </span>
        <BallotGuide />
      </div>
      {d && !needle && (
        <details className={styles.debate} key={list.season}>
          <summary>
            <span className={styles.award}>争议席位</span>　#{d.higher.rank} {d.higher.name} 和 #{d.lower.rank}{' '}
            {d.lower.name}，谁更出色？
          </summary>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>赛季数据</th>
                <th>{d.higher.name}</th>
                <th>{d.lower.name}</th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ['Rating', 'rating'],
                  ['强强对话', 'strongMatches'],
                  ['大赛场次', 'eliteMatches'],
                  ['全年冠军', 'titles'],
                  ['Major 冠军', 'majorTitles'],
                  ['胜方 MVP', 'mvps'],
                ] as const
              ).map(([label, k]) => (
                <tr key={k}>
                  <td>{label}</td>
                  {[d.higher, d.lower].map((e) => (
                    <td key={e.id}>{k === 'rating' ? e.rating.toFixed(2) : e[k]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {(list.discussion ?? [])
            .filter((p) => !p.id.endsWith(':lead'))
            .map((p) => (
              <div key={p.id} className={styles.comment}>
                <div className={styles.muted}>
                  {dateLabel(p.season, p.week, p.day)} · {p.role} · {p.author}
                </div>
                <p>{p.text}</p>
              </div>
            ))}
        </details>
      )}
      <div className={styles.ranking} key={'season-' + list.season}>
        {rows.map((entry) => {
          const watched = following.items.some((item) => item.id === entry.id);
          const delta = entry.previousRank === undefined ? null : entry.previousRank - entry.rank;
          return (
            <details key={entry.id} className={styles.team}>
              <summary className={styles.line}>
                <span className={styles.rank} data-podium={entry.rank <= 3}>
                  {entry.rank}
                </span>
                <div>
                  <strong>{entry.name}</strong>
                  {entry.id === 'player' && <span className={styles.award}> · 你</span>}
                  <span className={styles.movement} data-delta={Math.sign(delta ?? 0)}>
                    {delta === null
                      ? list.season > 1
                        ? '上季未上榜'
                        : ''
                      : delta === 0
                        ? '持平'
                        : (delta > 0 ? '↑' : '↓') + Math.abs(delta)}
                  </span>
                  <div className={styles.muted}>{entry.clubs.join(' → ')}</div>
                </div>
                <span className={styles.rating}>
                  <b>{entry.rating.toFixed(2)}</b>
                  <small>Rating</small>
                </span>
              </summary>
              <div className={styles.profile}>
                <div className={styles.award}>
                  {entry.titles ? '全年 ' + entry.titles + ' 冠' : '全年无冠'} · {entry.majorTitles} 座 Major ·{' '}
                  {entry.mvps} 次胜方 MVP
                </div>
                <p>
                  参加 {entry.events} 站赛事，共 {entry.matches} 场系列赛，{entry.highlights} 场获评焦点。
                </p>
                <p>
                  其中 {entry.strongMatches} 场对阵强队。S 级正赛和 Major 合计出场 {entry.eliteMatches} 次，夺冠{' '}
                  {entry.eliteTitles} 次。
                </p>
                <p>
                  评选得分 {entry.score.toFixed(2)}
                  {entry.estimated && ' · Rating 含模拟估算'}
                </p>
                {entry.id !== 'player' && (
                  <button
                    className="ghost-button"
                    type="button"
                    aria-pressed={watched}
                    onClick={() => following.toggle({ id: entry.id, name: entry.name })}
                  >
                    {watched ? '取消关注' : '关注选手'}
                  </button>
                )}
              </div>
            </details>
          );
        })}
      </div>
      {!rows.length && (
        <div className="panel-empty">
          本届榜单没有匹配的选手。
          <button className="ghost-button" type="button" onClick={() => setQuery('')}>
            清除搜索
          </button>
        </div>
      )}
    </>
  );
}
