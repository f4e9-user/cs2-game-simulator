'use client';

import { dateLabel } from '../../../shared/calendar';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { SocialPost } from '@/lib/types';
import type { MediaPost } from '../../../shared/leagueMedia';
import styles from './WorldExplorer.module.css';

const kinds = {
  result: '赛事快讯',
  interview: '赛后采访',
  official: '官号互动',
  player: '选手动态',
  rumour: '场外传闻',
  decision: '关键回合',
  calendar: '赛程变动',
  ranking: '年度评选',
};
const roles: Record<SocialPost['authorType'], string> = {
  teammate: '队友',
  club: '俱乐部',
  rival: '对手',
  media: '媒体',
  star: '明星选手',
  industry: '业内人士',
  fan: '粉丝',
};

interface Props {
  sessionId: string;
  token?: string;
  round: number;
  day?: number;
  socialPosts?: SocialPost[];
  socialLoading?: boolean;
  openRanking: (season: number) => void;
  openReport: (id: string, match?:string) => void;
}

function MediaCard({
  post,
  timeline,
  openRanking, openReport,
}: {
  post: MediaPost;
  timeline: Map<string, MediaPost>;
  openRanking: Props['openRanking'];
  openReport: Props['openReport'];
}) {
  const original = post.replyTo && timeline.get(post.replyTo);
  const context = original && original.replyTo && timeline.get(original.replyTo);
  return (
    <article className="feed-card">
      <div className="feed-card-head">
        <span className="feed-author">
          {post.author}
          {post.kind === 'ranking' && ' · ' + post.role}
        </span>
        <span className="feed-handle">
          {dateLabel(post.season, post.week, post.day)}
        </span>
        <span className={styles.kind} data-kind={post.kind}>
          {kinds[post.kind]}
        </span>
      </div>
      <div className="feed-card-body">{post.text}</div>
      {original && (
        <details className={styles.original}>
          <summary>
            {post.kind === 'interview' ? '查看赛果' : '查看原帖'} · {original.author}
          </summary>
          {context && (
            <p>
              {context.author}　{context.text}
            </p>
          )}
          <p>
            {original.author}　{original.text}
          </p>
        </details>
      )}
      {post.tournamentId && ['decision', 'result', 'interview'].includes(post.kind) && (
        <button type="button" className={styles.jump} onClick={() => openReport(post.tournamentId!, post.matchId)}>
          {post.matchId ? '查看这场对局' : '查看赛事战报'} →
        </button>
      )}
      {(post.rankingSeason || post.id.startsWith('ballot:')) && (
        <button
          className={styles.jump}
          type="button"
          onClick={() => openRanking(post.rankingSeason ?? post.season - 1)}
        >
          查看年度榜单 →
        </button>
      )}
    </article>
  );
}

export function LeagueFeed({ sessionId, token, round, day, socialPosts = [], socialLoading, openRanking, openReport }: Props) {
  const [posts, setPosts] = useState<MediaPost[]>([]);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(14);
  const [attempt, retry] = useState(0);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    setLoading(true);
    api
      .getLeagueFeed(sessionId, token, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setPosts(res.posts ?? []);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [sessionId, token, round, day, attempt]);

  const timeline = new Map(posts.map((p) => [p.id, p]));
  const search = query.trim().toLowerCase();
  const match = (...texts: string[]) => !search || texts.some((t) => t.toLowerCase().includes(search));
  const articles = posts
    .filter((p) => {
      const parent = p.replyTo ? timeline.get(p.replyTo) : undefined;
      return (
        (filter === 'all' || p.kind === filter) &&
        match(p.author, p.text, p.role, parent?.author ?? '', parent?.text ?? '')
      );
    })
    .map((post) => <MediaCard post={post} key={post.id} timeline={timeline} openRanking={openRanking} openReport={openReport} />);
  const social =
    filter === 'all' || filter === 'social'
      ? socialPosts
          .filter((p) => match(p.author, p.content, p.handle))
          .map((post, i) => (
            <article key={post.handle + post.authorType + i} className="feed-card">
              <div className="feed-card-head">
                <span className="feed-author">{post.author}</span>
                <span className="feed-handle">{post.handle}</span>
                <span className={'feed-role ' + post.authorType}>{roles[post.authorType]}</span>
              </div>
              <div className="feed-card-body">{post.content}</div>
            </article>
          ))
      : [];
  // Always keep the career's personal replies within reach on a busy finals week.
  const rows = [...articles.slice(0, 5), ...social.slice(0, 3), ...articles.slice(5), ...social.slice(3)];
  const busy = (filter !== 'social' && loading) || ((filter === 'all' || filter === 'social') && socialLoading);
  return (
    <div className="event-feed">
      <div className="panel-shell-head tight">
        <span className="panel-shell-title">社区动态</span>
        <span className="panel-shell-subtitle">选手 · 战队 · 看台</span>
      </div>
      <div className={styles.tools}>
        <select
          value={filter}
          aria-label="动态类型"
          onChange={(e) => {
            setFilter(e.target.value);
            setLimit(14);
          }}
        >
          <option value="all">全部动态</option>
          {Object.entries(kinds).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
          <option value="social">身边讨论</option>
        </select>
        <input
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setLimit(14);
          }}
          aria-label="搜索社区动态"
          placeholder="搜索选手、战队"
        />
      </div>
      <div className="feed-scroll" key={filter + query}>
        {error && filter !== 'social' && (
          <button className="ghost-button" onClick={() => retry(attempt + 1)}>
            加载联赛动态失败，重试
          </button>
        )}
        {rows.slice(0, limit)}
        {rows.length > limit && (
          <button type="button" className="ghost-button" onClick={() => setLimit(limit + 20)}>
            更多动态
          </button>
        )}
        {!rows.length && !error && (
          <div className="panel-empty">{busy ? '加载中…' : search ? '没有匹配的动态。' : '暂时没有新动态。'}</div>
        )}
      </div>
    </div>
  );
}
