'use client';

import { localizeMoney, formatMoney, STAT_LABELS } from '@/lib/format';
import { useEffect, useRef, useState } from 'react';
import { formatTeamEffect, getMarketNeedLabel } from '@/lib/clubApplication';
import { api } from '@/lib/api';
import { trainingGrowth } from '@/lib/trainingGrowth';
import { useGameStore } from '@/store/gameStore';
import type { ActionResult, Player, RulesMeta, TeamActionResult, Teammate } from '@/lib/types';

import { ACTIONS, ACTION_STAGE_REQUIREMENTS, CATEGORY_LABELS, RECOVERY_ACTION_IDS,
  TEAM_TRAINING_FOCUS_OPTIONS, planBlock, stageIndex, type ActionMeta } from '@/lib/trainingPlan';
import { TrainingPlan } from './TrainingPlan';
import { LADDER_BANDS, LADDER_BATCH, LADDER_START, ladderStatus } from '../../../shared/ladder';
import { buildInjuryAlertFromEffects } from './InjuryAlertModal';
import styles from './TrainingPlan.module.css';

const TEAM_PRACTICE_WEEKLY_TOTAL_LIMIT = 1;

interface Props {
  sessionId: string;
  limits: RulesMeta['insightRisk'];
  mode: ActionMeta['category'] | 'team';
  setMode: (mode: ActionMeta['category'] | 'team') => void;
  player: Player;
  enabled: boolean; // false = 事件决策前，不可用
  actionPointMax: number;
  growthCap: RulesMeta['growthCap'];
  injuryRisk: RulesMeta['injuryRisk'];
  onPlayerUpdate: (p: Player, deferRefresh?: boolean) => void;
  onBusy?: (busy: boolean) => void;
  onActionResult?: (result: ActionResult, moneyChange: number) => void;
  onTeamActionResult?: (result: TeamActionResult) => void;
  disabledReason?: string;
}

function ApBar({ ap, max }: { ap: number; max: number }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (ap / max) * 100)) : 0;
  return (
    <div className="ap-bar">
      <div className="ap-track" aria-hidden="true">
        <div className="ap-fill" style={{ width: `${pct}%` }} />
      </div>
      <span className="ap-label">{ap} AP</span>
    </div>
  );
}

function forcedRestRiskReason(player: Player, actionId: string, injuryRisk: RulesMeta['injuryRisk']): string | null {
  if (RECOVERY_ACTION_IDS.has(actionId)) return null;
  if (!player.tags.includes('injury-limited')) return null;

  const fatigue = player.volatile?.fatigue ?? 0;
  const constitution = player.stats.constitution ?? 0;
  const reasons: string[] = [];
  if (fatigue >= injuryRisk.forcedRestFatigueThreshold) reasons.push('疲劳过高');
  if (constitution <= injuryRisk.lowConstitutionThreshold) reasons.push('体质过低');
  if (reasons.length === 0) return null;
  return reasons.join('；');
}

function ActionForcedRestConfirmModal({
  action,
  reason,
  onConfirm,
  onCancel,
}: {
  action: ActionMeta;
  reason: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
        <div
          style={{
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            color: 'var(--danger)',
            marginBottom: 4,
          }}
        >
          伤病风险
        </div>
        <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--fg)', marginBottom: 12 }}>
          确认执行 {action.label}
        </div>

        <div
          style={{
            fontSize: 13,
            color: 'var(--danger)',
            background: 'rgba(255, 94, 94, 0.08)',
            padding: '8px 10px',
            borderRadius: 6,
            marginBottom: 14,
            lineHeight: 1.55,
          }}
        >
          当前已经是伤病受限状态。继续进行这项非恢复行动后，会立即进入强制休养。
          <br />
          原因：{reason}
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="ghost-button" onClick={onCancel} style={{ flex: 1 }}>
            取消
          </button>
          <button type="button" className="primary-button" onClick={onConfirm} style={{ flex: 1 }}>
            仍然执行
          </button>
        </div>
      </div>
    </div>
  );
}

function LadderPanel({ player }: { player: Player }) {
  const r = player.ladder;
  const recent = r?.recent ?? [];
  const wins = recent.filter(Boolean).length;
  return <div className={styles.ladder}>
    <details>
      <summary>
        个人天梯 · <strong>{r?.elo ?? LADDER_START} Elo</strong>
        {r && <span className={r.lastChange > 0 ? styles.gain : styles.loss}> {r.lastChange > 0 ? '+' : ''}{r.lastChange}</span>}
        <span> · {r?.games ?? 0} 场</span>
      </summary>
      {r && <p>最高 {r.peak} 分 · 总胜率 {Math.round(100 * r.wins / r.games)}% · 近 {recent.length} 场 {wins} 胜 {recent.length - wins} 负</p>}
      <p>每次打 {LADDER_BATCH} 场。赢强敌加分更多，输给弱队扣分更多。个人训练有效也可能输掉比赛。</p>
      <div className={styles.bands}>
        {LADDER_BANDS.map(b => <div key={b.tier}>
          <b>{b.label}</b>
          <span>{b.elo} 分</span>
          <span>{b.games} 场</span>
        </div>)}
      </div>
      <p>同时达到分数和场次，分析师才会开始考察。教练还会看近期胜率、个人能力和队内空缺。一线队很少直接招募新人。</p>
    </details>
    <p aria-live="polite">{ladderStatus(player)}</p>
  </div>;
}

export function ActionResultCard({ result, moneyChange }: { result: ActionResult; moneyChange?: number }) {
  const statusClass = result.success ? 'ok' : 'fail';
  return (
    <div className={`action-result-mini ${statusClass}`}>
      <span className={`badge ${result.success ? 'success' : 'danger'}`} style={{ fontSize: 10 }}>
        {result.actionLabel} · {result.actionId === 'action-ranked-grind'
          ? result.success ? '训练有效' : '练习不顺'
          : result.success ? '成功' : '失败'}
      </span>
      <span style={{ fontSize: 11, color: 'var(--fg-2)', marginLeft: 6 }}>
        {result.roll} vs {result.dc}
      </span>
      <div style={{ fontSize: 11, color: 'var(--fg)', marginTop: 3 }}>
        {localizeMoney(result.narrative)}
      </div>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
        {result.comboTriggeredLabels?.map((label) => (
          <span key={`triggered-${label}`} className="chip chip-up">
            连锁 {label}
          </span>
        ))}
        {result.comboAddedLabels?.map((label) => (
          <span key={`added-${label}`} className="chip">
            开启 {label}
          </span>
        ))}
        {result.fatigueChange !== 0 && (
          <span className={`chip ${result.fatigueChange < 0 ? 'chip-up' : 'chip-down'}`}>
            疲劳 {result.fatigueChange > 0 ? '+' : ''}{result.fatigueChange}
          </span>
        )}
        {result.feelChange !== 0 && (
          <span className={`chip ${result.feelChange > 0 ? 'chip-up' : 'chip-down'}`}>
            手感 {result.feelChange > 0 ? '+' : ''}{result.feelChange}
          </span>
        )}
        {!!result.tiltChange && (
          <span className={`chip ${result.tiltChange < 0 ? 'chip-up' : 'chip-down'}`}>
            心态波动 {result.tiltChange > 0 ? '+' : ''}{result.tiltChange}
          </span>
        )}
        {result.stressChange !== 0 && (
          <span className={`chip ${result.stressChange < 0 ? 'chip-up' : 'chip-down'}`}>
            压力 {result.stressChange > 0 ? '+' : ''}{result.stressChange}
          </span>
        )}
        {result.growthKey && result.growthAmount && (
          <span className="chip chip-up">
            {STAT_LABELS[result.growthKey]} +{result.growthAmount.toFixed(result.growthAmount < 0.01 ? 3 : 2)}
          </span>
        )}
        {moneyChange !== undefined && moneyChange !== 0 && (
          <span className={`chip ${moneyChange > 0 ? 'chip-up' : 'chip-down'}`}>
            金钱 {moneyChange > 0 ? '+' : ''}{formatMoney(moneyChange)}
          </span>
        )}
      </div>
    </div>
  );
}


export function ActionPanel({ sessionId, player, enabled, actionPointMax, growthCap, injuryRisk, limits, mode, setMode, onPlayerUpdate, onBusy, onActionResult, onTeamActionResult, disabledReason }: Props) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forcedRestConfirm, setForcedRestConfirm] = useState<{ action: ActionMeta; reason: string } | null>(null);
  const [planner, setPlanner] = useState<'plan' | 'replay'>();
  const [progress, setProgress] = useState('');
  const [notice, setNotice] = useState('');
  const [receipt, setReceipt] = useState<{ result: ActionResult; moneyChange: number }>();
  const stopped = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; stopped.current = true; };
  }, []);
  const [showPracticePanel, setShowPracticePanel] = useState(false);
  const [teamActionResult, setTeamActionResult] = useState<TeamActionResult | null>(null);
  const apiToken = useGameStore((s) => s.apiToken);

  const ap = player.actionPoints ?? 0;
  const growth = player.development
    ? { label: '各项独立成长', describe: (_id: string, fallback: string) => fallback }
    : trainingGrowth(player.growthSpent, growthCap);
  const activeComboIds = new Set((player.roundCombos ?? []).map((combo) => combo.id));
  const isResting = (player.restRounds ?? 0) > 0;

  const isTournamentWeek =
    player.pendingMatch !== null &&
    player.pendingMatch.resolveYear === player.year &&
    player.pendingMatch.resolveWeek === player.week;

  const doAction = async (actionId: string) => {
    setForcedRestConfirm(null);
    onBusy?.(true);
    setBusyId(actionId);
    setNotice('');
    setError(null);
    const prevMoney = player.stats.money;
    try {
      const res = await api.submitAction(sessionId, actionId, apiToken ?? undefined, player.round);
      const moneyChange = res.actionResult.newStats.money - prevMoney;
      setReceipt({ result: res.actionResult, moneyChange });
      onActionResult?.(res.actionResult, moneyChange);
      onPlayerUpdate(res.player);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setProgress('');
      setBusyId(null);
      onBusy?.(false);
    }
  };

  const replayLastWeekActions = async () => {
    setForcedRestConfirm(null);
    onBusy?.(true);
    setBusyId('replay-last-week');
    setNotice('');
    setProgress('正在重复上周…');
    setError(null);
    let previousMoney = player.stats.money;
    try {
      const res = await api.replayLastWeekActions(sessionId, apiToken ?? undefined, player.round);
      for (const actionResult of res.replayResults) {
        const moneyChange = actionResult.newStats.money - previousMoney;
        previousMoney = actionResult.newStats.money;
        setReceipt({ result: actionResult, moneyChange });
        onActionResult?.(actionResult, moneyChange);
      }
      if (res.replayTeamResults?.length) {
        res.replayTeamResults.forEach((result) => onTeamActionResult?.(result));
        setTeamActionResult(res.replayTeamResults[res.replayTeamResults.length - 1]!);
      }
      onPlayerUpdate(res.player);
      setPlanner(undefined);
      if (!res.replayStopped) setNotice('上周安排已完成。');
      if (res.replayStopped) {
        setError(`重复上周行动已停止：第 ${res.replayStopped.index + 1} 个行动失败（${res.replayStopped.reason}）`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setProgress('');
      setBusyId(null);
      onBusy?.(false);
    }
  };

  const runPlan = async (steps: string[]) => {
    if (!enabled || busyId || !steps.length) return;
    // A mixed replay includes team actions with their original weekly caps.
    if (steps.some(id => !id.startsWith('action-'))) return replayLastWeekActions();
    stopped.current = false;
    onBusy?.(true);
    setBusyId('plan');
    setError(null);
    setNotice('');
    let next = player;
    let completed = 0;
    let reason = '';
    try {
      for (const id of steps) {
        if (!mounted.current) return;
        reason = stopped.current ? '已按你的要求停止' : planBlock(next, id, limits);
        if (reason) break;
        setProgress('正在执行 ' + (completed + 1) + ' / ' + steps.length);
        const res = await api.submitAction(sessionId, id, apiToken ?? undefined, player.round);
        if (!mounted.current) return;
        const moneyChange = res.player.stats.money - next.stats.money;
        next = res.player;
        completed++;
        setReceipt({ result: res.actionResult, moneyChange });
        onActionResult?.(res.actionResult, moneyChange);
        onPlayerUpdate(next, true);
        if (next.round !== player.round || res.phase !== 'action' || res.currentEvent) {
          reason = '本周状态已变化';
          break;
        }
        if (buildInjuryAlertFromEffects(res.actionResult.statusEffects)) {
          reason = '出现伤病风险';
          break;
        }
      }
      if (!mounted.current) return;
      if (completed) onPlayerUpdate(next);
      setNotice('已执行 ' + completed + ' / ' + steps.length + ' 项' + (reason ? ' · ' + reason : ''));
      setPlanner(undefined);
    } catch (e) {
      // The request layer has re-read the save. Never overwrite that snapshot
      // with an earlier local step, even if its receipt was lost on the wire.
      setError('计划已停止，已确认 ' + completed + ' 项。' + (e instanceof Error ? e.message : String(e)));
      setPlanner(undefined);
    } finally {
      if (mounted.current) {
        setProgress('');
        setBusyId(null);
      }
      if (useGameStore.getState().sessionId === sessionId) onBusy?.(false);
    }
  };

  const requestAction = (action: ActionMeta) => {
    const riskReason = forcedRestRiskReason(player, action.id, injuryRisk);
    if (riskReason) {
      setForcedRestConfirm({ action, reason: riskReason });
      return;
    }
    void doAction(action.id);
  };

  const panelDisabledReason = !enabled
    ? (disabledReason ?? '先完成本回合事件决策')
    : isTournamentWeek
    ? '赛事比赛周 — 行动力冻结'
    : isResting
    ? '休养期间不能进行日常行动'
    : null;
  const lastWeekActionCount = player.lastWeekRoutineActions?.length ?? 0;
  const replayDisabledReason = panelDisabledReason
    ?? (lastWeekActionCount === 0 ? '上周没有可重复的行动' : null);
  const canReplay = replayDisabledReason === null && busyId === null;
  const hasTeam = Boolean(player.team);
  const weeklyTeamActions = player.weeklyTeamActions ?? {};
  const currentYear = player.year ?? 1;
  const currentWeek = player.week ?? 1;
  const teamActionCount = (actionId: string) => {
    const record = weeklyTeamActions[actionId];
    return record && record.year === currentYear && record.week === currentWeek ? record.count : 0;
  };
  const canShowRetain = Boolean(
    player.pendingDeparture?.revealed &&
    player.team &&
    player.roster?.some((tm) => tm.id === player.pendingDeparture?.slotId),
  );
  const roster = player.roster ?? [];
  const practiceTotal = Object.entries(weeklyTeamActions)
    .filter(([key, record]) => key.startsWith('practice:') && record.year === currentYear && record.week === currentWeek)
    .reduce((sum, [, record]) => sum + record.count, 0);
  const canRetain = Boolean(
    enabled &&
    !panelDisabledReason &&
    !busyId &&
    player.pendingDeparture?.revealed &&
    player.round < player.pendingDeparture.departureRound &&
    !player.pendingDeparture.retentionAttempted &&
    ap >= 35,
  );
  const canInfluenceStrategy =
    player.visibleTeamIdentity === 'caller' ||
    player.visibleTeamIdentity === 'star' ||
    player.visibleTeamIdentity === 'star-caller';

  const practiceDisabledReason = (teammateId: string): string | null => {
    if (!enabled || panelDisabledReason) {
      return panelDisabledReason || '先完成本回合事件决策';
    }
    if (!player.team) return '当前没有战队';
    if (ap < 55) return 'AP 不足';
    const practiceKey = `practice:${teammateId}`;
    if (practiceTotal >= TEAM_PRACTICE_WEEKLY_TOTAL_LIMIT) return `本周加练次数已满（${TEAM_PRACTICE_WEEKLY_TOTAL_LIMIT} 次）`;
    if (teamActionCount(practiceKey) >= 1) return '本周已经和这名队友加练过';
    return null;
  };

  const renderPracticeRow = (tm: Teammate) => {
    const lockedReason = practiceDisabledReason(tm.id);
    const canDo = lockedReason === null && busyId === null;
    return (
      <div key={tm.id} className="action-item">
        <button
          type="button"
          className="action-btn"
          disabled={!canDo || busyId === `practice:${tm.id}`}
          onClick={() => void runTeamAction(`practice:${tm.id}`, () => api.teamPractice(sessionId, tm.id, apiToken ?? undefined))}
          title={lockedReason ?? undefined}
        >
          <div className="action-btn-body">
            <div className="action-btn-label">和 {tm.name} 加练</div>
            <div className="action-btn-desc">
              {getMarketNeedLabel(tm.role)} · 均值 {Math.round(((tm.stats.agility + tm.stats.intelligence + tm.stats.mentality + tm.stats.experience) / 4) * 10) / 10} · 默契 {tm.chemistry ?? 50}
            </div>
          </div>
          <span className="ap-cost-badge">-55 AP</span>
        </button>
      </div>
    );
  };

  const runTeamAction = async (
    actionId: string,
    fn: () => Promise<{ player: Player; result: TeamActionResult }>,
  ) => {
    onBusy?.(true);
    setBusyId(actionId);
    setNotice('');
    setError(null);
    try {
      const res = await fn();
      setTeamActionResult(res.result);
      onTeamActionResult?.(res.result);
      onPlayerUpdate(res.player);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setProgress('');
      setBusyId(null);
      onBusy?.(false);
    }
  };

  const category = mode === 'team' ? 'growth' : mode;
  const group = ACTIONS.filter(a => a.category === category);
  return (
    <div className="action-panel">
      <div className="action-panel-header">
        <strong>本周行动</strong>
        <ApBar ap={isTournamentWeek || isResting ? 0 : ap} max={actionPointMax} />
      </div>
      {!planner && <div className="action-mode" role="group" aria-label="行动类型">
        {(['growth', 'recovery', 'income'] as const).map(key =>
          <button key={key} type="button" aria-pressed={mode === key} onClick={() => setMode(key)}>{CATEGORY_LABELS[key]}</button>)}
        {hasTeam && <button type="button" aria-pressed={mode === 'team'} onClick={() => setMode('team')}>团队</button>}
      </div>}
      {!planner && <div className={styles.toolbar}>
        <button type="button" className="ghost-button" disabled={!!panelDisabledReason}
          onClick={() => { setPlanner('plan'); setNotice(''); setError(null); }}>自动计划</button>
        {lastWeekActionCount > 0 && <button type="button" className="ghost-button" disabled={!canReplay}
          onClick={() => { setPlanner('replay'); setNotice(''); setError(null); }}
          title={replayDisabledReason ?? '预览上周行动'}>↻ 重复上周</button>}
      </div>}
      {panelDisabledReason && !busyId && <div className="action-panel-hint">{panelDisabledReason}</div>}
      {error && <div className={styles.feedback} role="alert">{error}</div>}
      {notice && <div className={styles.feedback} role="status">{notice}</div>}
      {planner ? <TrainingPlan replay={planner === 'replay'} sessionId={sessionId} player={player}
        run={runPlan} limits={limits} progress={progress} stop={() => { stopped.current = true; setProgress('完成当前项后停止'); }}
        close={() => setPlanner(undefined)} enabled={enabled}/>
      : !hasTeam || mode !== 'team' ? (
        <div className={`action-list ${panelDisabledReason ? 'panel-disabled' : ''}`}>
          <div className="action-group">
            {category === 'growth' && <LadderPanel player={player} />}
            {category === 'growth' && !player.development && <div className="action-group-title">{growth.label}</div>}
            {group.map((a) => {
              const requiredStage = ACTION_STAGE_REQUIREMENTS[a.id];
              const isStageLocked = !!requiredStage && stageIndex(player.stage) < stageIndex(requiredStage);
              let actionDisabledReason: string | null = null;
              if (!enabled || panelDisabledReason) {
                actionDisabledReason = panelDisabledReason || '先完成本回合事件决策';
              } else if (ap < a.apCost) {
                actionDisabledReason = 'AP 不足';
              } else if (isStageLocked) {
                actionDisabledReason = `需达到 ${requiredStage === 'youth' ? '青训' : requiredStage} 阶段`;
              }
              const canDo = actionDisabledReason === null && busyId === null;
              const availableCombos = (a.comboConsumes ?? []).filter((combo) => activeComboIds.has(combo.id));
              const comboTitle = availableCombos.length > 0
                ? availableCombos.map((combo) => `${combo.label}：${growth.describe(combo.id, combo.summary)}`).join('\n')
                : undefined;
              return (
                <div key={a.id} className="action-item">
                  <button
                    type="button"
                    className="action-btn"
                    disabled={!canDo || busyId === a.id}
                    onClick={() => requestAction(a)}
                    title={actionDisabledReason || undefined}
                  >
                    <div className="action-btn-body">
                      <div className="action-btn-label">{a.label}</div>
                      <div className="action-btn-desc">{!panelDisabledReason && actionDisabledReason ? actionDisabledReason : growth.describe(a.id, a.description)}</div>
                    </div>
                    <div className="action-btn-side">
                      {availableCombos.length > 0 && (
                        <span className="combo-count-badge" title={comboTitle}>连锁 ×{availableCombos.length}</span>
                      )}
                      <span className="ap-cost-badge">-{a.apCost} AP</span>
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
          {(player.roundCombos?.length ?? 0) > 0 && !panelDisabledReason && (
            <div className="action-panel-hint">可用连锁 · {player.roundCombos.map(combo => combo.label).join(' / ')}</div>
          )}
          {receipt && <div role="status"><ActionResultCard {...receipt}/></div>}
        </div>
      ) : (
        <div className={`action-list ${panelDisabledReason ? 'panel-disabled' : ''}`}>
          <div className="action-group">
            <div className="action-group-title">团队管理</div>
            <div className="action-item">
              <button
                type="button"
                className="action-btn"
                disabled={Boolean(panelDisabledReason) || roster.length === 0}
                onClick={() => setShowPracticePanel((value) => !value)}
                title={
                  panelDisabledReason
                    ?? (roster.length === 0
                      ? '当前没有可加练的队友'
                      : undefined)
                }
              >
                <div className="action-btn-body">
                  <div className="action-btn-label">{showPracticePanel ? '收起加练' : '加练'}</div>
                  <div className="action-btn-desc">选择一名队友进行加练。</div>
                </div>
                <span className="ap-cost-badge">-55 AP</span>
              </button>
            </div>
            {showPracticePanel && (
              <div className="action-group-subpanel">
                <div className="action-group-subtitle">队友加练</div>
                {roster.length > 0 ? (
                  roster.map((tm) => renderPracticeRow(tm))
                ) : (
                  <div className="panel-empty">当前没有可加练的队友</div>
                )}
              </div>
            )}
            {[
              {
                id: 'team-meeting',
                label: teamActionCount('team-meeting') >= 1 ? '会议已开' : '战术会议',
                description: '统一战术语言，提升队内执行。',
                apCost: 30,
                disabledReason: teamActionCount('team-meeting') >= 1 ? '本周会议已开' : null,
                run: () => api.teamMeeting(sessionId, apiToken ?? undefined),
              },
              {
                id: 'locker-room-talk',
                label: teamActionCount('locker-room-talk') >= 1 ? '已安抚' : '安抚更衣室',
                description: '缓和队内紧张，压低冲突风险。',
                apCost: 25,
                disabledReason: teamActionCount('locker-room-talk') >= 1
                  ? '本周已安抚'
                  : (!player.tags.includes('locker-tension') && (player.teamTrust ?? 50) >= 30)
                    ? '当前更衣室不需要额外安抚'
                    : null,
                run: () => api.lockerRoomTalk(sessionId, apiToken ?? undefined),
              },
              ...(canShowRetain ? [{
                id: 'retain-core-teammate',
                label: `挽留 ${player.roster?.find((tm) => tm.id === player.pendingDeparture?.slotId)?.name ?? '核心队友'}`,
                description: '处理离队风险，争取保住关键队友。',
                apCost: 35,
                disabledReason: canRetain ? null : '当前不能挽留',
                run: () => api.retainCoreTeammate(sessionId, apiToken ?? undefined),
              }] : []),
              ...TEAM_TRAINING_FOCUS_OPTIONS.map((option) => ({
                id: `team-training-focus:${option.id}`,
                label: option.label,
                description: '调整本周团队训练重点。',
                apCost: 20,
                disabledReason: canInfluenceStrategy ? null : '需要队内话语权',
                run: () => api.teamTrainingFocus(sessionId, option.id, apiToken ?? undefined),
              })),
            ].map((a) => {
              const lockedReason = panelDisabledReason
                ?? (ap < a.apCost ? 'AP 不足' : a.disabledReason);
              const canDo = lockedReason === null && busyId === null;
              return (
                <div key={a.id} className="action-item">
                  <button
                    type="button"
                    className="action-btn"
                    disabled={!canDo || busyId === a.id}
                    onClick={() => void runTeamAction(a.id, a.run)}
                    title={lockedReason ?? undefined}
                  >
                    <div className="action-btn-body">
                      <div className="action-btn-label">{a.label}</div>
                      <div className="action-btn-desc">{!panelDisabledReason && lockedReason ? lockedReason : a.description}</div>
                    </div>
                    <span className="ap-cost-badge">-{a.apCost} AP</span>
                  </button>
                </div>
              );
            })}
          </div>
          {teamActionResult && (
            <div className="action-result-box">
              <div className={teamActionResult.success ? 'positive' : 'negative'}>
                {teamActionResult.label} · {teamActionResult.success ? '成功' : '失败'} ({teamActionResult.roll}/{teamActionResult.dc})
              </div>
              <div className="muted-text">{localizeMoney(teamActionResult.narrative)}</div>
              <div className="chip-row">
                {teamActionResult.comboTriggeredLabels?.map((label) => (
                  <span key={`triggered-${label}`} className="chip chip-pos">触发连锁：{label}</span>
                ))}
                {teamActionResult.comboAddedLabels?.map((label) => (
                  <span key={`added-${label}`} className="chip chip-neu">形成连锁：{label}</span>
                ))}
                {teamActionResult.effects.map((effect) => (
                  <span key={effect} className="chip chip-neu">{localizeMoney(formatTeamEffect(effect))}</span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {forcedRestConfirm && (
        <ActionForcedRestConfirmModal
          action={forcedRestConfirm.action}
          reason={forcedRestConfirm.reason}
          onCancel={() => setForcedRestConfirm(null)}
          onConfirm={() => void doAction(forcedRestConfirm.action.id)}
        />
      )}
    </div>
  );
}
