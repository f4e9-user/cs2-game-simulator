'use client';

import { calendarYear, dateAt, dateLabel, planDays, roundDate } from '../../../shared/calendar';
import { RetirementBalance } from './FinancePanel';
import { formatMoney } from '@/lib/format';
import { LifeArchive } from './DevelopmentPanel';
import { CareerMemories } from './CareerLife';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { TIER_LABELS as CLUB_TIERS } from '@/lib/clubApplication';
import type { Player, RoundResult, Trait } from '@/lib/types';
import { formatEnding, STAGE_LABELS, STAT_LABELS, formatTag } from '@/lib/format';
import { buildCareerReview, careerEndDate, careerHistory } from '@/lib/careerReview';

const TIER_LABELS: Record<string, string> = {
  c: 'C 级赛事',
  b: 'B 级赛事',
  a: 'A 级赛事',
  s: 'S 级赛事',
  's-qualifier': 'S 级预选',
  's-main': 'S 级正赛',
  's-class': 'S 级联赛',
  major: 'Major',
};

const CHAMPIONSHIP_TIER_ORDER = [
  'c',
  'b',
  'a',
  's',
];

const S_SERIES_LABELS: Record<string, string> = {
  pgl: 'PGL',
  blast: 'BLAST',
  major: 'Major',
};

const S_SERIES_ORDER = ['pgl', 'blast', 'major'];

const CORE_STATS = [
  'intelligence',
  'agility',
  'experience',
  'mentality',
  'constitution',
] as const;

interface Props {
  player: Player;
  traits: Trait[];
  ending?: string;
  history?: RoundResult[];
}

export function EndingPanel({ player, traits, ending, history }: Props) {
  const [historyScope, setHistoryScope] = useState('recent');
  const timeline = useMemo(() => careerHistory(history ?? []), [history]);
  const seasons = [...new Set(timeline.map((entry) => entry.year))];
  const visible = historyScope === 'recent' ? timeline.slice(0, 8)
    : historyScope === 'all' ? timeline : timeline.filter((entry) => entry.year === Number(historyScope));
  const playerTraits = player.traits
    .map((id) => traits.find((t) => t.id === id))
    .filter((t): t is Trait => Boolean(t));

  const visibleTags = player.tags.filter((tag) => !tag.endsWith('-cd'));

  const { year, week } = careerEndDate(player, ending, history?.at(-1));
  const day = !ending || ending === 'voluntary_retirement' ? player.day : planDays(year, week);
  const careerDays = 1 + (dateAt(year, week, day).getTime() - dateAt(1, 1).getTime()) / 86_400_000;

  const isLegend = ending === 'legend';
  const isChampion = ending === 'champion';
  const careerReview = buildCareerReview(player, ending, history);

  return (
    <div className="ending-panel-rich">
      {/* Header */}
      <div className="ending-rich-header">
        <div className="ending-rich-label">生涯结束</div>
        <div className={`ending-rich-result${isLegend ? ' legend' : isChampion ? ' champion' : ''}`}>
          {formatEnding(ending)}
        </div>
      </div>

      <div className="ending-section">
        <div className="ending-section-title">职业履历评价</div>
        <div className="ending-rich-result" style={{ fontSize: 16, marginTop: 8 }}>
          {careerReview.title}
        </div>
        <div style={{ marginTop: 8, fontSize: 12, color: 'var(--fg-2)', lineHeight: 1.6 }}>
          {careerReview.summary}
        </div>
        <div className="ending-tags-list" style={{ marginTop: 10 }}>
          {careerReview.chips.map((chip) => (
            <span key={chip.label} className={`ending-tag-chip ${chip.tone}`}>
              {chip.label}
            </span>
          ))}
        </div>
      </div>

      {!!player.life?.legacy?.length && <section className="ending-section">
        <h3 className="ending-section-title">留下的印记</h3>
        <div className="ending-tags-list">
          {player.life.legacy.map(item => <span key={item} className="ending-tag-chip gold">{item}</span>)}
        </div>
      </section>}
      <CareerMemories player={player} includeLegacy={false}/>

      {/* Career timeline */}
      <div className="ending-section">
        <div className="ending-section-title">生涯轨迹</div>
        <div className="ending-timeline-row">
          <div className="ending-timeline-cell">
            <div className="ending-tl-val">{dateLabel(year, week, day)}</div>
            <div className="ending-tl-label">结束时间</div>
          </div>
          <div className="ending-timeline-sep" />
          <div className="ending-timeline-cell">
            <div className="ending-tl-val">{careerDays.toLocaleString('zh-CN')}</div>
            <div className="ending-tl-label">生涯天数</div>
          </div>
          <div className="ending-timeline-sep" />
          <div className="ending-timeline-cell">
            <div className="ending-tl-val">{careerReview.highestStage ? STAGE_LABELS[careerReview.highestStage] : '暂无记录'}</div>
            <div className="ending-tl-label">最高阶段</div>
          </div>
        </div>
      </div>

      {timeline.length > 0 && (
        <div className="ending-section">
          <div className="ending-section-title" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <span>事件历史 · {visible.length} / {timeline.length} 条</span>
            {timeline.length > 8 && (
              <select aria-label="筛选生涯事件" className="ghost-button" value={historyScope} onChange={(event) => setHistoryScope(event.target.value)}>
                <option value="recent">最近 8 条</option>
                {seasons.map((season) => <option key={season} value={season}>{calendarYear(season)} 年</option>)}
                <option value="all">全部事件</option>
              </select>
            )}
          </div>
          <div className="timeline-list" key={historyScope} style={{ maxHeight: '60vh' }}>
            {visible.map(({ result: r, number, year, week }) => (
              <div key={number} className="timeline-row">
                <div className="timeline-top">
                  <span className="timeline-round">{dateLabel(year, week, r.playedDate?.day ?? r.matchDay)} · #{number}</span>
                  <span className={`timeline-result ${r.success ? 'up' : 'down'}`}>
                    {r.choiceId === 'forfeit-injury' ? '退赛' : r.eventType === 'match' ? (r.success ? '胜' : '负') : (r.success ? '成功' : '失败')}
                  </span>
                  <span className="timeline-title">{r.eventTitle}</span>
                </div>
                <div className="timeline-desc">→ {r.choiceLabel}</div>
                <div className="timeline-narrative">{r.narrative}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {player.development && <div className="ending-section"><LifeArchive player={player} /></div>}

      {/* Resources */}
      <div className="ending-section">
        <div className="ending-section-title">关键数值</div>
        {(player.economy || player.investment) && <RetirementBalance player={player} />}
        <div className="ending-resources-row">
          <div className="ending-resource-cell">
            <div className="ending-resource-val fame">{player.fame ?? 0}</div>
            <div className="ending-resource-label">竞技声望</div>
          </div>
          <div className="ending-resource-cell">
            <div className="ending-resource-val money">
              {formatMoney(player.stats.money)}
            </div>
            <div className="ending-resource-label">资金</div>
          </div>
          <div className={`ending-resource-cell`}>
            <div className={`ending-resource-val stress${player.stress >= 80 ? ' danger' : player.stress >= 50 ? ' warn' : ''}`}>
              {player.stress ?? 0}
            </div>
            <div className="ending-resource-label">压力</div>
          </div>
        </div>
      </div>

      {/* Core stats */}
      <div className="ending-section">
        <div className="ending-section-title">{player.development ? "生涯结束时的能力" : "隐藏五维"}</div>
        <div className="ending-stats-list">
          {CORE_STATS.map((key) => {
            const val = player.stats[key] ?? 0;
            const pct = Math.min(100, (val / 20) * 100);
            const colorClass = pct >= 60 ? 'high' : pct >= 35 ? 'mid' : 'low';
            return (
              <div key={key} className="ending-stat-row">
                <div className="ending-stat-label">{STAT_LABELS[key]}</div>
                <div className="ending-stat-bar-wrap">
                  <div className="ending-stat-bar">
                    <div
                      className={`ending-stat-bar-fill ${colorClass}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
                <div className="ending-stat-val">{val.toFixed(1)}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Team history */}
      {player.team ? (
        <div className="ending-section">
          <div className="ending-section-title">战队历史</div>
          <div className="ending-team-summary">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--fg)' }}>
                  {player.team.name} [{player.team.tag}]
                </span>
                <span className="badge success" style={{ fontSize: 10 }}>
                  {CLUB_TIERS[player.team.tier]}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 12, fontSize: 11, color: 'var(--fg-2)' }}>
                <span>{player.team.region}</span>
                <span>{roundDate(player.team.joinedRound + 1, false, player)} 加入</span>
                <span>{player.round > player.team.joinedRound ? `效力 ${player.round - player.team.joinedRound} 周` : '效力不足一周'}</span>
              </div>
              {!!player.teamCareer?.longestTeamRounds && (
                <div style={{ fontSize: 11, color: 'var(--fg-2)' }}>
                  最长效力 {player.teamCareer.longestTeamName} {player.teamCareer.longestTeamRounds} 周
                </div>
              )}
              {(player.contractRenewals ?? 0) > 0 && (
                <div style={{ fontSize: 11, color: 'var(--fg-2)', marginTop: 2 }}>
                  续约 {player.contractRenewals} 次
                </div>
              )}
            </div>
          </div>
        </div>
      ) : player.everHadTeam || player.teamCareer?.longestTeamRounds ? (
        <div className="ending-section">
          <div className="ending-section-title">战队历史</div>
          <div style={{ fontSize: 12, color: 'var(--fg-2)' }}>
            曾签约俱乐部，退役时{player.amateur ? '效力于业余队「' + player.amateur.name + '」' : '未签约'}
            {!!player.teamCareer?.longestTeamRounds && (
              <div>最长效力 {player.teamCareer.longestTeamName} {player.teamCareer.longestTeamRounds} 周</div>
            )}
          </div>
        </div>
      ) : (
        <div className="ending-section">
          <div className="ending-section-title">战队历史</div>
          <div style={{ fontSize: 12, color: 'var(--fg-2)' }}>
            未签约俱乐部{player.amateur ? ' · ' + player.amateur.name + '（业余队）' : player.tournamentParticipations ? ' · 随业余队出赛' : ''}
          </div>
        </div>
      )}

      {/* Tournament history */}
      <div className="ending-section">
        <div className="ending-section-title">赛事生涯</div>
        <div className="ending-tourney-summary">
          <span className="ending-tourney-stat">
            参赛 <strong>{player.tournamentParticipations ?? 0}</strong> 次
          </span>
          <span className="ending-tourney-sep">·</span>
          <span className={`ending-tourney-stat${(player.tournamentChampionships ?? 0) > 0 ? ' gold' : ''}`}>
            夺冠 <strong>{player.tournamentChampionships ?? 0}</strong> 次
          </span>
        </div>
        <div className="ending-champ-list">
          {CHAMPIONSHIP_TIER_ORDER.map((tier) => (
            <span key={tier} className="ending-champ-chip">
              {TIER_LABELS[tier]}冠军 ×{player.tierChampionships?.[tier] ?? 0}
            </span>
          ))}
        </div>
        <div className="ending-champ-list">
          {S_SERIES_ORDER.map((series) => (
            <span key={series} className="ending-champ-chip">
              {S_SERIES_LABELS[series]} 冠军 ×{player.championshipSeries?.[series] ?? 0}
            </span>
          ))}
        </div>
      </div>

      {/* Traits */}
      {playerTraits.length > 0 && (
        <div className="ending-section">
          <div className="ending-section-title">开局特质</div>
          <div className="ending-traits-list">
            {playerTraits.map((t) => (
              <div key={t.id} className="ending-trait-item">
                <div className="ending-trait-name">{t.name}</div>
                <div className="ending-trait-desc">{t.description}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tags */}
      {visibleTags.length > 0 && (
        <div className="ending-section">
          <div className="ending-section-title">生涯标签</div>
          <div className="ending-tags-list">
            {visibleTags.map((tag) => (
              <span key={tag} className="ending-tag-chip" title={tag}>#{formatTag(tag)}</span>
            ))}
          </div>
        </div>
      )}

      {/* Restart */}
      <div className="ending-footer">
        <Link href="/" className="primary-button">
          再来一次
        </Link>
      </div>
    </div>
  );
}
