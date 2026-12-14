import { formatMoney, localizeMoney } from '@/lib/format';
import { useEffect } from 'react';
import { formatTeamEffect } from '@/lib/clubApplication';
import { TypewriterText } from '@/components/TypewriterText';
import type { ActionResult, MatchStats, RoundResult, StatKey, TeamActionResult } from '@/lib/types';
import type { RoundCall } from '../../../shared/roundCalls';
import roundStyles from './KeyRoundPanel.module.css';
import {
  PASSIVE_EFFECT_LABELS,
  STAGE_LABELS,
  describeFeelChange,
  describeTiltChange,
  describeFatigueChange,
  describeStressChange,
  describeFameChange,
  describeStatChange,
  describeBuffAdded,
  formatTag,
} from '@/lib/format';

type PassiveEffectTone = 'positive' | 'negative' | 'neutral';

const NEGATIVE_PASSIVE_EFFECT_IDS = new Set([
  'broke-mentality-drain',
  'stress-from-anxiety',
  'stress-from-failure',
  'stress-from-broke',
  'stress-pegged-1',
  'injury-triggered',
  'physical-collapse-rest',
  'critical-failure-penalty',
]);

const POSITIVE_PASSIVE_EFFECT_IDS = new Set([
  'stress-decay-mentality',
  'fatigue-mult-reduced',
  'stress-mult-reduced',
  'stress-eased',
  'career-time-experience',
  'rest-completed',
  'critical-success-bonus',
]);

export function passiveEffectTone(raw: string): PassiveEffectTone {
  if (/^(?:第 \d+ |\d{4} 年)赛季结算/.test(raw)) return /部分完成|未达成/.test(raw) ? 'negative' : 'positive';
  if (NEGATIVE_PASSIVE_EFFECT_IDS.has(raw)) return 'negative';
  if (POSITIVE_PASSIVE_EFFECT_IDS.has(raw)) return 'positive';

  const text = PASSIVE_EFFECT_LABELS[raw] ?? raw;
  if (
    /违约|强制休养|伤病|崩溃|见底|失败|惩罚|危机|禁赛|下调|支出|还款|维护|压力\s*(?:\+|上升)|疲劳\s*(?:\+|上升)|心态\s*-|手感\s*-|名气\s*-|信用值\s*-|信任\s*-|默契\s*-|-\d+K|放大了/.test(
      text,
    )
  ) {
    return 'negative';
  }

  if (
    /入账|收入|结清|恢复|成长|经验|大成功|天选|解除|缓解|下降|降低了|手感\s*\+|压力\s*-|疲劳\s*-|信任\s*\+|默契\s*\+|信用值\s*\+|\+\d+K/.test(
      text,
    )
  ) {
    return 'positive';
  }

  return 'neutral';
}

export interface SettlementActionResult {
  result: ActionResult;
  moneyChange: number;
}

export interface SettlementShopResult {
  itemId: string;
  itemName: string;
  shopNarrative?: string;
  shopNarrativePositive?: boolean;
  shopBuffLabelsAdded?: string[];
  shopBuffLabelsRemoved?: string[];
  shopTagsAdded?: string[];
  shopTagsRemoved?: string[];
}

interface Props {
  result: RoundResult;
  streamingNarrative?: string | null;
  isNarrating?: boolean;
  settlementLoading?: boolean;
  actionResults?: SettlementActionResult[];
  teamResults?: TeamActionResult[];
  shopResults?: SettlementShopResult[];
  shopNarratives?: Record<string, string>;
  onEnterNextRound?: () => void;
  hideNextRound?: boolean;
}

export function ResultMeta({ result }: { result: RoundResult }) {
  const { success, resultTier: tier, matchStats } = result;
  const isReply = result.eventId === 'chain-club-youth-score';
  const label = isReply ? (success ? '收到邀请' : '未通过')
    : matchStats ? (success ? '胜' : '败')
    : tier === 'critical_success' ? '大成功'
    : tier === 'critical_failure' ? '大失败'
    : success ? '成功' : '失败';
  return (
    <div className="result-meta">
      <span className={`result-badge ${tier ?? (success ? 'success' : 'failure')}`}>{label}</span>
      {matchStats ? (
        <span className="result-roll">Rating {matchStats.rating.toFixed(2)} · 难度 {result.dc}</span>
      ) : !isReply && result.naturalRoll !== 0 && (
        <span className="result-roll">
          骰点 <strong>{result.naturalRoll ?? '?'}</strong> · 总分 {result.roll} / 难度 {result.dc}
          {tier === 'critical_failure' && ' · 掷出 1，直接失败'}
          {tier === 'critical_success' && ' · 掷出 20，直接成功'}
        </span>
      )}
      <span style={{ fontSize: 12, color: 'var(--fg-2)' }}>{result.choiceLabel}</span>
    </div>
  );
}

function RoundDelta({ call }: { call: RoundCall }) {
  const after = `${call.teamScore + Number(call.roundWon)}:${call.enemyScore + Number(!call.roundWon)}`;
  return <div className={roundStyles.delta}>
    <span>第 {call.round} 回合 · {call.choice}</span>
    <b data-won={call.roundWon}>{call.teamScore}:{call.enemyScore} → {after}</b>
    <span>{!call.manual && !call.byTeammate ? `由${call.coachName}指挥` : call.followed
      ? `采纳${call.coachName}的建议` : `${call.coachName}建议${call.recommendation}`}</span>
  </div>;
}

export function MatchReview({ result }: { result: RoundResult }) {
  if (result.roundCall) return <RoundDelta call={result.roundCall}/>;
  if (!result.seriesMaps?.length) return null;
  return <div className="series-map-list" aria-label="逐图复盘">
    {result.seriesMaps.map(map => (
      <div key={map.mapNumber}>
        <div className="series-map-row">
          <span className="series-map-name">第 {map.mapNumber} 图 · {map.mapName}</span>
          <span className="series-map-score">{map.teamScore}:{map.enemyScore}</span>
        </div>
        {map.roundCall && <RoundDelta call={map.roundCall}/>}
      </div>
    ))}
  </div>;
}

export function ResultPanel({
  result,
  streamingNarrative,
  isNarrating,
  settlementLoading,
  actionResults = [],
  teamResults = [],
  shopResults = [],
  shopNarratives = {},
  onEnterNextRound,
  hideNextRound = false,
}: Props) {
  const deltas = Object.entries(result.statChanges) as [StatKey, number][];
  const stageChanged = result.stageBefore !== result.stageAfter;
  const passives = Array.from(new Set((result.passiveEffects ?? []).map(localizeMoney)));
  const qualificationChanges = result.qualificationChanges ?? [];
  const buffsAdded = result.buffsAdded ?? [];
  const tagsAdded = result.tagsAdded ?? [];
  const tagsRemoved = result.tagsRemoved ?? [];
  const stressChange = result.stressChange ?? 0;
  const fameChange = result.fameChange ?? 0;
  const feelChange = result.feelChange ?? 0;
  const tiltChange = result.tiltChange ?? 0;
  const fatigueChange = result.fatigueChange ?? 0;
  const ok = result.success;
  const tier = result.resultTier;
  const isCrit = tier === 'critical_success' || tier === 'critical_failure';
  const isSeriesMap = result.sequenceType === 'tournament-series' && result.seriesStepKind === 'map' && Boolean(result.matchStats);
  const isSeriesBreak = result.sequenceType === 'tournament-series' && result.seriesStepKind === 'break';
  const isSeriesFinal = result.sequenceType === 'tournament-series' && result.seriesStepKind === 'final';
  // Missing AI copy is normal in template mode. Only actual requests can block settlement.
  const loadingActive = Boolean(settlementLoading);

  useEffect(() => {
    if (loadingActive || !onEnterNextRound || hideNextRound) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      onEnterNextRound();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hideNextRound, loadingActive, onEnterNextRound]);

  const hasChips =
    deltas.length > 0 ||
    stageChanged ||
    buffsAdded.length > 0 ||
    tagsAdded.length > 0 ||
    tagsRemoved.length > 0 ||
    stressChange !== 0 ||
    fameChange !== 0 ||
    feelChange !== 0 ||
    tiltChange !== 0 ||
    fatigueChange !== 0;

  return (
    <div className={`result-panel settlement-result-panel ${ok ? 'ok' : 'fail'}${isCrit ? ' crit' : ''}`}>
      {loadingActive && (
        <div className="settlement-loading-overlay" aria-live="polite" aria-busy="true">
          <div className="settlement-loading-spinner" />
          <div className="settlement-loading-text">正在记录这次经历…</div>
          <div className="settlement-loading-subtext">根据你的选择和特质生成专属叙事中</div>
          {shopResults.length > 0 && (
            <div className="settlement-loading-subtext">正在润色商店购买叙事…</div>
          )}
        </div>
      )}

      <ResultMeta result={result} />

      {result.seriesScore ? (
        <SeriesScoreCard
          score={result.seriesScore}
          won={ok}
          kind={isSeriesFinal ? 'final' : isSeriesBreak ? 'break' : isSeriesMap ? 'map' : 'series'}
          label={result.seriesMapIndex && result.seriesMapCount
            ? `Map ${result.seriesMapIndex}/${result.seriesMapCount}${result.seriesMapName ? ` · ${result.seriesMapName}` : ''}`
            : undefined}
        />
      ) : result.matchStats ? (
        <MatchStatsCard stats={result.matchStats} won={ok} />
      ) : null}

      {isSeriesMap && result.matchStats && (
        <MatchStatsCard
          stats={result.matchStats}
          won={ok}
          label={result.seriesMapName && result.seriesMapIndex && result.seriesMapCount
            ? `Map ${result.seriesMapIndex}/${result.seriesMapCount} · ${result.seriesMapName}`
            : undefined}
        />
      )}

      <MatchReview result={result} />
      <div className="result-narrative">
        {isNarrating && !streamingNarrative ? (
          <span>{localizeMoney(result.narrative)}</span>
        ) : streamingNarrative != null ? (
          streamingNarrative
        ) : (
          <TypewriterText text={localizeMoney(result.narrative)} />
        )}
      </div>

      {passives.length > 0 && (
        <div style={{ marginBottom: 6 }}>
          {passives.map((p) => (
            <div key={p} className={`passive-effect-line passive-effect-line--${passiveEffectTone(p)}`}>
              · {PASSIVE_EFFECT_LABELS[p] ?? p}
            </div>
          ))}
        </div>
      )}

      {qualificationChanges.length > 0 && <QualificationResultCard changes={qualificationChanges} />}

      {hasChips && (
        <div className="chips-row">
          {stageChanged && (
            <span className="chip chip-up">
              {STAGE_LABELS[result.stageBefore]} → {STAGE_LABELS[result.stageAfter]}
            </span>
          )}
          {feelChange !== 0 && (
            <span className={`chip ${feelChange > 0 ? 'chip-up' : 'chip-down'}`}>
              {describeFeelChange(feelChange)}
            </span>
          )}
          {tiltChange !== 0 && (
            <span className={`chip ${tiltChange > 0 ? 'chip-down' : 'chip-up'}`}>
              {describeTiltChange(tiltChange)}
            </span>
          )}
          {fatigueChange !== 0 && (
            <span className={`chip ${fatigueChange > 0 ? 'chip-down' : 'chip-up'}`}>
              {describeFatigueChange(fatigueChange)}
            </span>
          )}
          {stressChange !== 0 && (
            <span className={`chip ${stressChange > 0 ? 'chip-down' : 'chip-up'}`}>
              {describeStressChange(stressChange)}
            </span>
          )}
          {fameChange !== 0 && (
            <span className={`chip ${fameChange >= 0 ? 'chip-up' : 'chip-down'}`}>
              {describeFameChange(fameChange)}
            </span>
          )}
          {deltas.map(([k, v]) => (
            <span key={k} className={`chip ${v >= 0 ? 'chip-up' : 'chip-down'}`}>
              {describeStatChange(k, v)}
            </span>
          ))}
          {buffsAdded.map((b) => (
            <span key={b.id} className="chip chip-buff">
              {describeBuffAdded(b)}
            </span>
          ))}
          {tagsAdded.map((tag) => (
            <span key={`tag-add-${tag}`} className="chip chip-up" title={tag}>
              标签 +{formatTag(tag)}
            </span>
          ))}
          {tagsRemoved.map((tag) => (
            <span key={`tag-rm-${tag}`} className="chip chip-down" title={tag}>
              标签 -{formatTag(tag)}
            </span>
          ))}
        </div>
      )}

      {(actionResults.length > 0 || teamResults.length > 0 || shopResults.length > 0) && (
        <details className="settlement-section">
          <summary>本周行动与购买 · {actionResults.length + teamResults.length + shopResults.length} 项</summary>

          {actionResults.length > 0 && (
            <>
              {(shopResults.length > 0 || teamResults.length > 0) && (
                <div className="settlement-subsection-title">日常行动</div>
              )}
              <div className="settlement-section-list">
                {actionResults.map((entry, idx) => (
                  <div key={`${entry.result.actionId}-${idx}`} className="settlement-action-row">
                    <div className="settlement-row-head">
                      <span className={`badge ${entry.result.success ? 'success' : 'danger'}`}>
                        {entry.result.actionLabel}
                      </span>
                      <span className="settlement-row-meta">
                        {entry.result.naturalRoll === 1 ? '骰点 1 · 直接失败'
                          : entry.result.naturalRoll === 20 ? '骰点 20 · 直接成功'
                          : `${entry.result.success ? '成功' : '失败'} · 总分 ${entry.result.roll} / 难度 ${entry.result.dc}`}
                      </span>
                    </div>
                    <div className="settlement-row-narrative">{localizeMoney(entry.result.narrative)}</div>
                    <div className="chips-row">
                      {entry.result.feelChange !== 0 && (
                        <span className={`chip ${entry.result.feelChange > 0 ? 'chip-up' : 'chip-down'}`}>
                          {describeFeelChange(entry.result.feelChange)}
                        </span>
                      )}
                      {!!entry.result.tiltChange && (
                        <span className={`chip ${entry.result.tiltChange > 0 ? 'chip-down' : 'chip-up'}`}>
                          {describeTiltChange(entry.result.tiltChange)}
                        </span>
                      )}
                      {entry.result.fatigueChange !== 0 && (
                        <span className={`chip ${entry.result.fatigueChange > 0 ? 'chip-down' : 'chip-up'}`}>
                          {describeFatigueChange(entry.result.fatigueChange)}
                        </span>
                      )}
                      {entry.result.stressChange !== 0 && (
                        <span className={`chip ${entry.result.stressChange > 0 ? 'chip-down' : 'chip-up'}`}>
                          {describeStressChange(entry.result.stressChange)}
                        </span>
                      )}
                      {entry.moneyChange !== 0 && (
                        <span className={`chip ${entry.moneyChange > 0 ? 'chip-up' : 'chip-down'}`}>
                          金钱 {entry.moneyChange > 0 ? '+' : ''}{formatMoney(entry.moneyChange)}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {teamResults.length > 0 && (
            <>
              <div className="settlement-subsection-title">团队管理</div>
              {teamResults.map((entry, index) => (
                <div className="settlement-action-row" key={`${entry.actionId}-${index}`}>
                  <span className={`badge ${entry.success ? 'success' : 'danger'}`}>
                    {entry.label} · {entry.success ? '成功' : '失败'}
                  </span>
                  <div className="settlement-row-narrative">{entry.narrative}</div>
                  <div className="chips-row">
                    {entry.effects.map((effect) => <span key={effect} className="chip chip-neu">{formatTeamEffect(effect)}</span>)}
                  </div>
                </div>
              ))}
            </>
          )}

          {shopResults.length > 0 && (
            <>
              {(actionResults.length > 0 || teamResults.length > 0) && (
                <div className="settlement-subsection-title">商店行动</div>
              )}
              <div className="settlement-section-list">
                {shopResults.map((shop, idx) => {
                  const narrative = shopNarratives[shop.itemId] ?? shop.shopNarrative ?? '购买结果已记录。';
                  return (
                    <div key={`${shop.itemId}-${idx}`} className="settlement-shop-row">
                      <div className="settlement-row-head">
                        <span className="badge accent">{shop.itemName}</span>
                        <span className="settlement-row-meta">
                          {shop.shopNarrativePositive === false ? '波折' : '顺利'}
                        </span>
                      </div>
                      <div className="settlement-row-narrative">{narrative}</div>
                      <div className="chips-row">
                        {shop.shopBuffLabelsAdded?.map((label) => (
                          <span key={`add-${label}`} className="chip chip-up">Buff +{label}</span>
                        ))}
                        {shop.shopBuffLabelsRemoved?.map((label) => (
                          <span key={`rm-${label}`} className="chip chip-down">Buff -{label}</span>
                        ))}
                        {shop.shopTagsAdded?.map((label) => (
                          <span key={`tag-add-${label}`} className="chip chip-up" title={label}>标签 +{formatTag(label)}</span>
                        ))}
                        {shop.shopTagsRemoved?.map((label) => (
                          <span key={`tag-rm-${label}`} className="chip chip-down" title={label}>标签 -{formatTag(label)}</span>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </details>
      )}

      {!loadingActive && onEnterNextRound && !hideNextRound && (
        <div className="settlement-footer">
          <button type="button" className="primary-button" onClick={onEnterNextRound}>
            继续生涯 →
          </button>
        </div>
      )}
    </div>
  );
}

function QualificationResultCard({ changes }: { changes: string[] }) {
  const title = changes.length > 1 ? '资格变动' : '资格获得';

  return (
    <div className="qualification-result-card">
      <div className="qualification-result-tag">资格更新</div>
      <div className="qualification-result-title">{title}</div>
      <div className="qualification-result-list">
        {changes.map((change) => (
          <div key={change} className="qualification-result-line">
            {change}
          </div>
        ))}
      </div>
    </div>
  );
}

function ratingColor(rating: number): string {
  if (rating >= 1.4) return 'var(--success)';
  if (rating >= 1.1) return '#7ec8e3';
  if (rating >= 0.9) return 'var(--fg-1)';
  return 'var(--danger)';
}

function MatchStatsCard({ stats, won, label }: { stats: MatchStats; won: boolean; label?: string }) {
  const { kills, deaths, assists, headshotRate, rating, teamScore, enemyScore } = stats;
  const kd = (kills / deaths).toFixed(2);
  const hsrPct = Math.round(headshotRate * 100);

  return (
    <div className="match-stats-card">
      {label && <div className="match-stats-head">{label}</div>}
      <div className="match-score-row">
        <span className={`match-score-team ${won ? 'won' : 'lost'}`}>{teamScore}</span>
        <span className="match-score-sep">:</span>
        <span className={`match-score-enemy ${won ? 'lost' : 'won'}`}>{enemyScore}</span>
      </div>

      <div className="match-stats-grid">
        <div className="match-stat-cell">
          <div className="match-stat-value">{kills} / {deaths} / {assists}</div>
          <div className="match-stat-label">K / D / A</div>
        </div>
        <div className="match-stat-cell">
          <div className="match-stat-value">{kd}</div>
          <div className="match-stat-label">K/D</div>
        </div>
        <div className="match-stat-cell">
          <div className="match-stat-value">{hsrPct}%</div>
          <div className="match-stat-label">HS%</div>
        </div>
        <div className="match-stat-cell">
          <div className="match-stat-value" style={{ color: ratingColor(rating) }}>
            {rating.toFixed(2)}
          </div>
          <div className="match-stat-label">Rating</div>
        </div>
      </div>
    </div>
  );
}

function SeriesScoreCard({
  score,
  won,
  kind,
  label,
}: {
  score: { player: number; opponent: number };
  won: boolean;
  kind?: 'map' | 'break' | 'final' | 'series';
  label?: string;
}) {
  return (
    <div className="series-score-strip">
      <div className="series-score-head">
        <span className="series-score-label">
          {kind === 'break' ? '中场休息' : kind === 'final' ? '系列赛结算' : '系列赛比分'}
        </span>
        {label && <span className="series-score-map">{label}</span>}
      </div>
      <div className="series-score-value">
        <span className={`series-score-team ${won ? 'won' : 'lost'}`}>{score.player}</span>
        <span className="series-score-sep">-</span>
        <span className={`series-score-team ${won ? 'lost' : 'won'}`}>{score.opponent}</span>
      </div>
    </div>
  );
}
