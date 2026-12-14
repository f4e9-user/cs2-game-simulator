'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { EndingPanel } from '@/components/EndingPanel';
import { api } from '@/lib/api';
import { formatEnding } from '@/lib/format';
import type { GameSession, Trait } from '@/lib/types';
import styles from './epilogue.module.css';

type Epilogue = NonNullable<Awaited<ReturnType<typeof api.getSummary>>['epilogue']>;

export default function GameSummaryPage() {
  const params = useParams<{ sessionId: string }>();
  const sessionId = params.sessionId;
  const tokenKey = `api-token-${sessionId}`;

  const [session, setSession] = useState<GameSession | null>(null);
  const [traits, setTraits] = useState<Trait[]>([]);
  const [summary, setSummary] = useState<string | null>(null);
  const [epilogue, setEpilogue] = useState<Epilogue | null>(null);
  const [ending, setEnding] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSession(null);
    setSummary(null);
    setEpilogue(null);
    setTraits([]);
    setLoading(true);
    setSummaryLoading(true);
    setError(null);
    setSummaryError(null);

    const token = sessionStorage.getItem(tokenKey) ?? undefined;
    // Trait descriptions are optional. A metadata outage must not hide a career.
    api.listTraits().then((res) => {
      if (!cancelled) setTraits(res.traits);
    }).catch(() => {});
    api.getSession(sessionId, token)
      .then(async (sessionRes) => {
        if (cancelled) return;
        setSession(sessionRes);
        setEnding(sessionRes.ending ?? null);
        if (sessionRes.status !== 'ended') return;

        const summaryToken = sessionRes.apiToken || token;
        if (!summaryToken) {
          setSummaryError('无法加载生涯小结。');
          return;
        }

        try {
          const summaryRes = await api.getSummary(sessionId, summaryToken);
          if (cancelled) return;
          setSummary(summaryRes.summary?.trim() || null);
          setEpilogue(summaryRes.epilogue?.text.trim() ? summaryRes.epilogue : null);
          setEnding(summaryRes.ending ?? sessionRes.ending ?? null);
        } catch {
          if (!cancelled) {
            setSummaryError('暂时无法生成生涯小结，完整履历见下方。');
          }
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : String(e));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
          setSummaryLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId, tokenKey]);

  if (loading && !session) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: 'var(--bg)', color: 'var(--fg-2)' }}>
        正在加载结算页…
      </div>
    );
  }

  if (error || !session) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: 'var(--bg)' }}>
        <div style={{ textAlign: 'center', color: 'var(--fg-2)' }}>
          <div style={{ marginBottom: 12 }}>{error ?? '找不到这个生涯记录'}</div>
          <Link href="/" className="primary-button">
            返回首页
          </Link>
        </div>
      </div>
    );
  }

  if (session.status !== 'ended') {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: 'var(--bg)' }}>
        <div style={{ textAlign: 'center' }}>
          <p>你的职业生涯仍在进行中，退役后可查看总结。</p>
          <Link href={`/game/${sessionId}`} className="primary-button">继续游戏</Link>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', padding: 16 }}>
      <div style={{ maxWidth: 1180, margin: '0 auto', display: 'grid', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start' }}>
          <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            <div style={{ fontSize: 12, color: 'var(--fg-3)', marginBottom: 6 }}>游戏结算</div>
            <h1 style={{ margin: 0, fontSize: 'clamp(20px, 6vw, 26px)', lineHeight: 1.2 }}>{session.player.name}的生涯总结</h1>
            <div style={{ marginTop: 8, color: 'var(--fg-2)', fontSize: 13 }}>
              {formatEnding(ending)}
            </div>
          </div>
          <Link href="/" className="ghost-button" style={{ whiteSpace: 'nowrap' }}>
            返回首页
          </Link>
        </div>

        <section className="panel-shell" style={{ marginBottom: 0 }} aria-live="polite">
          <div className="panel-shell-head">
            <span className="panel-shell-title">生涯小结</span>
            <span className="panel-shell-subtitle">
              {summaryLoading ? '生成中…' : summary ? '已生成' : '未生成'}
            </span>
          </div>
          {summary ? (
            <div style={{ fontSize: 14, lineHeight: 1.8, color: 'var(--fg)' }}>{summary}</div>
          ) : (
            <div style={{ fontSize: 13, color: 'var(--fg-2)' }}>
              {summaryLoading ? '正在整理比赛记录，续写退役后的故事…' : summaryError ?? '本次未生成小结，完整履历见下方。'}
            </div>
          )}
        </section>

        {epilogue && (
          <section className={styles.chapter} aria-labelledby="epilogue-title">
            <header className={styles.heading}>
              <h2 id="epilogue-title">退役后日谈</h2>
              <span className={styles.source}>{epilogue.source === 'ai' ? 'AI 模拟' : '本地模拟'}</span>
            </header>
            <div className={styles.story}>
              {epilogue.text.trim().split(/\n+/).map((line, index) => (
                <p key={index}>{line.trim()}</p>
              ))}
              <div className={styles.note}>根据本次生涯经历虚构，战绩已定格在退役当天。</div>
            </div>
          </section>
        )}

        <section style={{ display: 'grid', gap: 10 }}>
          <EndingPanel player={session.player} traits={traits} ending={ending ?? undefined} history={session.history} />
        </section>
      </div>
    </div>
  );
}
