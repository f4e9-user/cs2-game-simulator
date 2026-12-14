'use client';

import { useEffect, useMemo, useState } from 'react';
import { TournamentCenter } from './TournamentCenter';
import { calendarYear, dateLabel, playerDate, planDays, PLANS_PER_YEAR, shortDate } from '../../../shared/calendar';
import { canWithdrawTournament } from '../../../shared/tournamentWithdrawal';
import { groupRoundNames } from '../../../shared/matchDays';
import { api } from '@/lib/api';
import { formatMoney, STAGE_LABELS } from '@/lib/format';
import { AMATEUR_WEEKLY } from '../../../shared/amateur';
import { AmateurDialog, type SubmitAmateur } from './AmateurPanel';
import {
  addWeeks, ENTRY_SOURCE, INSTANCE_STATUS, qualificationLabel, scheduleTier,
  signupControl, signupTiming, tournamentFallback,
} from './scheduleCalendar';
import type { CareerInsight, Player, TournamentInstance, TournamentWithResult } from '@/lib/types';
import { AmateurEntryCost, PreMatchPreview, TournamentWithdrawal } from '@/components/MatchPanel';
import { useGameStore } from '@/store/gameStore';

type CalendarBlock = NonNullable<CareerInsight['calendarBlocks']>[number];

function teamAction(status: string) {
  switch (status) {
    case '需组建五人队': return '去组队';
    case '业余队经费不足': return '筹队费';
    case '阵容缺人': return '去补人';
    case '队友准备离队': return '处理离队';
  }
}

function fitsStage(block?: CalendarBlock) {
  // A squad with an earned berth may be outside the default career stages.
  return !!block && (block.tone === 'available' || !!teamAction(block.status));
}

function blockSort(a: CalendarBlock, b: CalendarBlock): number {
  const priority: Record<CalendarBlock['kind'], number> = {
    match: 0,
    commitment: 1,
    prep: 2,
    travel: 3,
    recovery: 4,
    opportunity: 5,
    empty: 9,
  };
  return priority[a.kind] - priority[b.kind] || a.title.localeCompare(b.title);
}

function qualificationLabels(player: Player): string[] {
  return [
    ...Object.entries(player.qualificationSlots ?? {}).filter(([, count]) => count > 0).map(([slot, count]) => `${qualificationLabel(slot)} ×${count}`),
    ...Object.entries(player.teamQualificationSlots ?? {}).filter(([, count]) => count > 0).map(([slot, count]) => `战队 ${qualificationLabel(slot)} ×${count}`),
  ];
}

export function ScheduleCalendarPanel({
  reportTarget,
  sessionId,
  player,
  insight,
  activeTournamentInstance,
  clubNamesById,
  busyTournamentId,
  onAmateur,
  onSignup,
  onWithdraw,
}: {
  sessionId: string;
  reportTarget?: {id:string;match?:string};
  player: Player;
  insight: CareerInsight | null;
  activeTournamentInstance?: TournamentInstance | null;
  clubNamesById?: Record<string, string>;
  busyTournamentId?: string | null;
  onAmateur: SubmitAmateur;
  onSignup?: (tournamentId: string) => void;
  onWithdraw?: () => void;
}) {
  const [showTeam, setShowTeam] = useState(false);
  const [scope, setScope] = useState<'stage' | 'all'>('stage');
  const [view, setView] = useState<'calendar' | 'list' | 'center'>(reportTarget ? 'center' : 'calendar');
  const [sheetId, setSheetId] = useState(reportTarget?.id);
  function showReport(id?:string) { setSheetId(id); setView('center'); }
  const [yearTournaments, setYearTournaments] = useState<TournamentWithResult[]>([]);
  const [catalogError, setCatalogError] = useState(false);
  const [reload, setReload] = useState(0);
  const [tournamentLoading, setTournamentLoading] = useState(false);
  const tournamentHistory = useGameStore((state) => state.tournamentHistory);
  const canWithdraw = useGameStore(state => canWithdrawTournament(player, activeTournamentInstance, state.history));
  const year = player.year ?? 1;
  const week = player.week ?? 1;
  const blocks = insight?.calendarBlocks ?? [];
  const qualifications = qualificationLabels(player);
  const currentStage = player.stage;
  const pendingId = player.pendingMatch?.tournamentId;
  const opportunities = blocks.filter((block) => block.kind === 'opportunity');
  const canAct = !!onSignup && !player.restRounds;
  const eventTitle = (id: string, season: number) => (
    (player.pendingMatch?.tournamentId === id ? player.pendingMatch.displayName ?? player.pendingMatch.name : undefined)
    ?? yearTournaments.find((tournament) => tournament.id === id)?.displayName
    ?? tournamentFallback(id, season)
  );
  const currentInstanceStage = (player.pendingMatch && activeTournamentInstance?.stages[player.pendingMatch.stageIndex])
    ?? activeTournamentInstance?.stages.find((stage) =>
    stage.matches.some((match) => match.playerMatch && !match.completed),
  ) ?? activeTournamentInstance?.stages.find((stage) => stage.matches.some((match) => !match.completed));
  const clubLabel = (clubId: string): string => activeTournamentInstance?.teams.find((team) => team.clubId === clubId)?.displayName
    ?? tournamentHistory.find((summary) => summary.playerTeamClubId === clubId)?.playerTeamName
    ?? clubNamesById?.[clubId]
    ?? (player.pendingMatch?.opponent?.clubId === clubId ? player.pendingMatch.opponent.name : undefined)
    ?? '待定战队';
  const currentPlayerMatch = currentInstanceStage?.matches.find((match) => match.playerMatch && !match.completed);
  const nextOpponentClubId = currentPlayerMatch && activeTournamentInstance?.playerTeamClubId
    ? currentPlayerMatch.teamAClubId === activeTournamentInstance.playerTeamClubId
      ? currentPlayerMatch.teamBClubId
      : currentPlayerMatch.teamAClubId
    : activeTournamentInstance?.playerPath?.find((path) => path.stageIndex === player.pendingMatch?.stageIndex)?.opponentClubId;
  const nextOpponentEntry = nextOpponentClubId
    ? activeTournamentInstance?.teams.find((team) => team.clubId === nextOpponentClubId)
    : undefined;
  const nextOpponentRoster = nextOpponentClubId
    ? activeTournamentInstance?.teamRosters?.[nextOpponentClubId] ?? []
    : [];
  const nextOpponentCore = [...nextOpponentRoster]
    .sort((a, b) => b.reputation - a.reputation || b.form - a.form || a.name.localeCompare(b.name))
    .slice(0, 3);
  const hasScoutedIntel = player.buffs?.some((buff) => buff.id === 'pre-match-intel') ||
    player.tags?.some((tag) => tag.includes('scout') || tag.includes('intel'));
  const publicOpponentIntel = nextOpponentClubId ? [
    `种子 #${nextOpponentEntry?.seed ?? '-'}`,
    `来源 ${nextOpponentEntry ? ENTRY_SOURCE[nextOpponentEntry.source] : '未知'}`,
    player.pendingMatch?.opponent?.clubId === nextOpponentClubId ? `VRS ${player.pendingMatch.opponent.vrsScore}` : null,
    player.pendingMatch?.opponent?.clubId === nextOpponentClubId ? `地区 ${player.pendingMatch.opponent.region}` : null,
  ].filter((item): item is string => Boolean(item)) : [];
  const estimatedOpponentIntel = nextOpponentCore.length > 0
    ? [
        `核心 ${nextOpponentCore.map((player) => `${player.name}/${player.role}`).join('、')}`,
        `状态 ${nextOpponentCore[0]!.form >= 8 ? '火热' : nextOpponentCore[0]!.form <= -4 ? '低迷' : '稳定'}`,
      ]
    : [];
  const scoutedOpponentIntel = hasScoutedIntel && nextOpponentRoster.length > 0
    ? [
        `角色分布 ${nextOpponentRoster.map((player) => player.role).join(' / ')}`,
        `平均年龄 ${Math.round(nextOpponentRoster.reduce((sum, player) => sum + player.age, 0) / nextOpponentRoster.length)}`,
      ]
    : [];

  useEffect(() => {
    let cancelled = false;
    setTournamentLoading(true);
    setCatalogError(false);
    api.listAllTournaments(sessionId)
      .then((allRes) => {
        if (!cancelled) setYearTournaments(allRes.tournaments);
      })
      .catch(() => {
        if (!cancelled) {
          setYearTournaments([]);
          setCatalogError(true);
        }
      })
      .finally(() => {
        if (!cancelled) setTournamentLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, year, week, player.day, player.amateur?.id, reload]);

  const visibleBlocks = blocks.filter((block) => (
    block.kind !== 'empty' &&
    (scope === 'all' || block.kind !== 'opportunity' || block.status !== '阶段不符')
  ));
  const announcements = yearTournaments.filter(t => t.change && (t.change.newWeek ?? t.change.originalWeek) >= week);
  const listTournaments = useMemo(() => {
    const tournaments = scope === 'stage'
      ? yearTournaments.filter((tournament) => tournament.stages.includes(currentStage)
        || tournament.id === pendingId
        || blocks.some((block) => block.tournamentId === tournament.id && fitsStage(block)))
      : yearTournaments;
    return [...tournaments].sort((a, b) => {
      const aWeek = Array.isArray(a.signupWeeks) ? a.signupWeeks[0] ?? a.change?.originalWeek ?? 1 : 1;
      const bWeek = Array.isArray(b.signupWeeks) ? b.signupWeeks[0] ?? b.change?.originalWeek ?? 1 : 1;
      return aWeek - bWeek || a.name.localeCompare(b.name);
    });
  }, [blocks, currentStage, pendingId, scope, yearTournaments]);
  // The engine includes empty weeks and ends the calendar at retirement.
  const weekCount = new Set(blocks.map((block) => `${block.year}:${block.week}`)).size || 12;
  const cells = Array.from({ length: weekCount }, (_, offset) => {
    const date = addWeeks(year, week, offset);
    const cellBlocks = visibleBlocks
      .filter((block) => block.year === date.year && block.week === date.week)
      .sort(blockSort);
    return { ...date, blocks: cellBlocks, isCurrent: offset === 0 };
  });

  const squad = player.team ? undefined : player.amateur;
  function signupCost(block?: CalendarBlock) {
    if (!squad || pendingId || block?.kind !== 'opportunity' || !block.amateurTravel || !fitsStage(block)) return null;
    const quote = block.amateurTravel;
    // Entering match week protects the roster. Budget for upkeep until then.
    const upkeepWeeks = (block.year - year) * PLANS_PER_YEAR + block.week - week + 1;
    const grant = squad.backer;
    const aid = grant ? Math.max(0, Math.min(upkeepWeeks, grant.untilRound - player.round)) * grant.weekly : 0;
    const missing = quote.total - squad.funds;
    const shortfall = missing + upkeepWeeks * AMATEUR_WEEKLY - aid;
    return <>
      <AmateurEntryCost quote={quote} />
      {shortfall > 0 && <div className="schedule-block-detail" style={{ color: 'var(--gold)' }}>
        {missing > 0 ? `报名还差 ${formatMoney(missing)}` : `首战前需补队费 ${formatMoney(shortfall)}`}
      </div>}
    </>;
  }

  function signupButton(block?: CalendarBlock, label?: string) {
    if (!block?.tournamentId || !onSignup || pendingId || block.kind !== 'opportunity') return null;
    const tournamentId = block.tournamentId;
    const manage = !player.team && teamAction(block.status);
    if (!label && !manage) return null;
    return (
      <button
        type="button"
        className="schedule-signup"
        disabled={!!busyTournamentId || !canAct}
        onClick={() => manage ? setShowTeam(true) : onSignup(tournamentId)}
      >
        {busyTournamentId === tournamentId ? '提交中…' : manage || label}
      </button>
    );
  }

  return (
    <section className="schedule-page">
      {showTeam && <AmateurDialog sessionId={sessionId} player={player} enabled={canAct}
        close={() => setShowTeam(false)}
        submit={async command => {
          await onAmateur(command);
          if (!['retain', 'release', 'recruit'].includes(command.action)) setShowTeam(false);
        }}/>}
      <div className="schedule-header">
        <div>
          <div className="schedule-title">{view === 'center' ? '赛事中心' : '赛事日历'}</div>
          <div className="schedule-subtitle">
            {view === 'calendar'
              ? `${playerDate(player)} 起 · 近期赛程`
              : view === 'center' ? '分组 · 对局 · 选手数据' : `${calendarYear(year)} 年赛事列表`}
          </div>
        </div>
        <div className="schedule-header-actions">
          <div className="schedule-view" role="group" aria-label="赛事视图">
            <button
              type="button"
              className={view === 'calendar' ? 'active' : ''}
              onClick={() => setView('calendar')}
            >
              日历
            </button>
            <button
              type="button"
              className={view === 'list' ? 'active' : ''}
              onClick={() => setView('list')}
            >
              列表
            </button>
            <button type="button" className={view === 'center' ? 'active' : ''} onClick={() => showReport()}>
              赛事中心
            </button>
          </div>
          {view !== 'center' && <><div className="schedule-scope"  role="group" aria-label="赛事显示范围">
            <button
              type="button"
              className={scope === 'stage' ? 'active' : ''}
              onClick={() => setScope('stage')}
            >
              我的阶段
            </button>
            <button
              type="button"
              className={scope === 'all' ? 'active' : ''}
              onClick={() => setScope('all')}
            >
              全部赛事
            </button>
          </div>
          <div className="schedule-qualifiers">
            {qualifications.length > 0 ? qualifications.map((item) => (
              <span key={item} className="schedule-qualifier">{item}</span>
            )) : <span className="schedule-qualifier muted">暂无资格票</span>}
          </div></>}
        </div>
      </div>
      {view === 'center' ? <TournamentCenter sessionId={sessionId} initialId={sheetId} initialMatch={sheetId === reportTarget?.id ? reportTarget?.match : undefined} /> : <>
      <div className="schedule-list-meta"  style={{ margin: '0 0 12px' }}>
        {squad && <b>{squad.name} · 队费 {formatMoney(squad.funds)}</b>}
        {squad && !!player.teamQualificationSlots?.['a-main'] &&
          <span>A 级正赛门票归本队，报名仍需达到声望和 VRS 要求。</span>}
        {pendingId && squad && !canWithdraw ? '五人阵容已锁定，打完本届赛事才能离队。'
          : pendingId && squad ? '已锁定五人阵容，打完或退赛后可离队。退赛或赛事取消时，已付费用退回队账。'
          : pendingId ? '已有赛程，参赛名额占用期间无法报名其他赛事。'
          : player.restRounds ? '休养期间无法报名，请恢复后再试。'
          : !onSignup ? '请在行动阶段报名。'
          : !player.team && !player.amateur ? '公开赛需要五人报名。可以直接组队，或去「战队」查看队长邀请。'
          : squad ? '报名或预报名时从队费扣除全队报名费和差旅费，锁定五人阵容。退赛或停办时全额退回队账。'
          : '报名截止日当天仍可报名。预报名会占用参赛名额，主办方取消比赛时自动退还资格票。'}
      </div>

      {view === 'calendar' && announcements.map(t => {
        const change = t.change!;
        return <div key={t.id} className="schedule-pre-match" role="status">
          <div className="schedule-pre-match-title">
            {change.newWeek ? '报名延期' : '本届取消'} · {t.displayName}
          </div>
          <div className="schedule-pre-match-meta">
            {change.reason}。原定 {shortDate(year, change.originalWeek, t.signupDay)} 开放报名
            {change.newWeek ? `，现改为 ${shortDate(year, change.newWeek, t.signupDay)}，预报名仍有效。` : '，本届不再举行。'}
          </div>
        </div>;
      })}

      {player.pendingMatch && (
        <div className="schedule-pre-match">
          <div className="schedule-pre-match-head">
            <div>
              <div className="schedule-pre-match-title">{player.pendingMatch.displayName ?? player.pendingMatch.name}</div>
              <div className="schedule-pre-match-meta">
                下一场 · {dateLabel(player.pendingMatch.resolveYear, player.pendingMatch.resolveWeek, player.pendingMatch.resolveDay)} · {player.pendingMatch.groupRound && player.pendingMatch.groupRound !== 'knockout' ? groupRoundNames[player.pendingMatch.groupRound] : currentInstanceStage?.name ?? `第 ${player.pendingMatch.stageIndex + 1} 阶段`}
              </div>
            </div>
            <span className="schedule-pre-match-status">
              {player.pendingMatch.resolveYear === year && player.pendingMatch.resolveWeek === week ? '比赛周' : '备赛中'}
            </span>
          </div>
          <PreMatchPreview player={player} pendingMatch={player.pendingMatch} title="赛前状态反馈" />
          {onWithdraw && (
            <TournamentWithdrawal key={pendingId} player={player} onWithdraw={onWithdraw} busy={!!busyTournamentId} />
          )}
        </div>
      )}

      {activeTournamentInstance && (
        <div className="schedule-pre-match">
          <div className="schedule-pre-match-head">
            <div>
              <div className="schedule-pre-match-title">赛事中心 · {eventTitle(activeTournamentInstance.tournamentId, activeTournamentInstance.season)}</div>
              <div className="schedule-pre-match-meta">
                {activeTournamentInstance.teams.length} 队 · {INSTANCE_STATUS[activeTournamentInstance.status]}
                {currentInstanceStage && ` · 当前${currentInstanceStage.name}`}
              </div>
            </div>
            <button type="button" className="btn-secondary" onClick={()=>showReport(activeTournamentInstance.tournamentId)}>查看对阵与图池 →</button>
          </div>
          <div className="schedule-list" style={{ marginTop: 10 }}>
            {nextOpponentClubId && (
              <div className="schedule-list-row open">
                <div>
                  <div className="schedule-list-title">下一场对手 · {clubLabel(nextOpponentClubId)}</div>
                  <div className="schedule-list-meta">
                    公开信息 · {publicOpponentIntel.join(' · ')}
                    {estimatedOpponentIntel.length > 0 && `｜推测分析 · ${estimatedOpponentIntel.join(' · ')}`}
                    {scoutedOpponentIntel.length > 0 && `｜已确认情报 · ${scoutedOpponentIntel.join(' · ')}`}
                  </div>
                </div>
                <span className="schedule-list-status allowed">对手情报</span>
              </div>
            )}
          </div>
        </div>
      )}

      {tournamentHistory.slice(0, 3).map((summary) => (
        <div className="schedule-pre-match" key={summary.id}>
          <div className="schedule-pre-match-title">
            赛事结果 · {summary.tournamentName ?? eventTitle(summary.tournamentId, summary.season)}
          </div>
          <div className="schedule-qualifiers" style={{ marginTop: 10 }}>
            {summary.playerFinalPlacement !== undefined && (
              <span className="schedule-qualifier">你的名次 · {summary.playerPlacementTied && '并列'}第 {summary.playerFinalPlacement} 名</span>
            )}
            {summary.championClubId && <span className="schedule-qualifier">冠军 {clubLabel(summary.championClubId)}</span>}
            {summary.runnerUpClubId && <span className="schedule-qualifier muted">亚军 {clubLabel(summary.runnerUpClubId)}</span>}
          </div>
          <button type="button" className="btn-secondary" style={{marginTop:8}} onClick={()=>showReport(summary.tournamentId)}>赛事战报 →</button>
          {(summary.playerMatches ?? []).map((match) => (
            <div className="schedule-list-meta" key={match.id} style={{ marginTop: 8 }}>
              {clubLabel(match.teamAClubId)} vs {clubLabel(match.teamBClubId)} · {match.score}
              {match.winnerClubId && ` · 胜 ${clubLabel(match.winnerClubId)}`}
            </div>
          ))}
        </div>
      ))}

      {view === 'calendar' ? (
        <div className="schedule-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 145px), 1fr))' }}>
          {cells.map((cell) => (
            <div
              key={`${cell.year}-${cell.week}`}
              className={`schedule-cell${cell.isCurrent ? ' current' : ''}`}
              aria-current={cell.isCurrent ? 'date' : undefined}
            >
              <div className="schedule-cell-head">
                <span>{shortDate(cell.year, cell.week)} – {shortDate(cell.year, cell.week, planDays(cell.year, cell.week))}</span>
                <span className="schedule-cell-meta">
                  {cell.isCurrent && <span className="schedule-current-badge">本周</span>}
                  {cell.year !== year && <span>{calendarYear(cell.year)} 年</span>}
                </span>
              </div>
              <div className="schedule-cell-body">
                {cell.blocks.length > 0 ? cell.blocks.map((block) => {
                  const control = signupControl(block, pendingId, canAct);
                  const tone = block.tone === 'available' && !control.label ? 'neutral' : block.tone;
                  const detail = block.kind === 'opportunity'
                    ? signupTiming(block.year, block.week, block.day, block.firstDay)
                    : block.kind === 'match' ? shortDate(block.year, block.week, block.day) : block.detail !== block.status ? block.detail : undefined;
                  return (
                    <div key={block.id} className={`schedule-block ${tone} ${block.kind}`}>
                      <div className="schedule-block-row" style={{ flexWrap: 'wrap' }}>
                        {block.tier && <span className="schedule-tier">{scheduleTier(block.tier)}</span>}
                        <span className="schedule-status">{control.status}</span>
                      </div>
                      <div className="schedule-block-title" title={block.title} style={{ overflowWrap: 'anywhere' }}>{block.shortTitle}</div>
                      {detail && <div className="schedule-block-detail">{detail}</div>}
                      {signupCost(block)}
                      {signupButton(block, control.label)}
                    </div>
                  );
                }) : (
                  <div className="schedule-block neutral empty">
                    <div className="schedule-block-title">空档</div>
                    <div className="schedule-block-detail">训练 / 恢复窗口</div>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="schedule-list">
          {tournamentLoading ? (
            <div className="schedule-list-empty">加载赛事中…</div>
          ) : catalogError ? (
            <div className="schedule-list-empty" role="alert">
              赛事列表加载失败。<button type="button" className="schedule-signup" onClick={() => setReload((n) => n + 1)}>重新加载</button>
            </div>
          ) : listTournaments.length > 0 ? listTournaments.map((tournament) => {
            const active = pendingId === tournament.id;
            const opportunity = opportunities.find((block) => block.tournamentId === tournament.id);
            const allowed = active || tournament.stages.includes(currentStage) || fitsStage(opportunity);
            const ended = !active && tournament.isEnded;
            const control = !ended && !active && opportunity
              ? signupControl(opportunity, pendingId, canAct) : undefined;
            const cancelled = tournament.change?.kind === 'cancelled';
            const signupWeeks = cancelled ? '原定 ' + shortDate(tournament.year, tournament.change!.originalWeek, tournament.signupDay) + ' 报名' : tournament.signupWeeks === 'always'
              ? '每周报名 · 两周后首战'
              : tournament.signupWeeks.map((w) => signupTiming(tournament.year, w, tournament.signupDay, tournament.firstDay)).join(' / ');
            const closed = tournament.signupWeeks !== 'always' && tournament.signupWeeks.every((w) => w < week);
            const status = cancelled ? '本届取消' : active ? '已报名' : ended ? '已结束' : control?.status
              ?? (closed ? '报名已截止' : !allowed ? '阶段不符' : '未到预报名期');
            return (
              <div key={tournament.id} className={`schedule-list-row${ended ? ' ended' : ''}${control?.label ? ' open' : ''}${allowed ? '' : ' locked'}`}>
                <div className="schedule-list-main">
                  <div className="schedule-list-top">
                    <span className="schedule-list-week">{signupWeeks}</span>
                    <span className={`schedule-tier tier-${tournament.tier}`}>{scheduleTier(tournament.progressionTier)}</span>
                  </div>
                  <div className="schedule-list-title">{tournament.displayName}</div>
                  {tournament.change && <div className="schedule-list-meta">
                    {cancelled ? '已取消' : `已延期 · 原定 ${shortDate(tournament.year, tournament.change.originalWeek, tournament.signupDay)} 报名`} · {tournament.change.reason}
                  </div>}
                  {ended && (
                    <div
                      className="schedule-list-result"
                      title={tournament.resultYear != null && tournament.resultWeek != null ? dateLabel(tournament.resultYear, tournament.resultWeek, 7) : undefined}
                    >
                      已结束 · 冠军：{tournament.championName ?? '未知'} · 亚军：{tournament.runnerUpName ?? '未知'}
                    </div>
                  )}
                  <div className="schedule-list-meta">
                    <span>{tournament.region ?? '全球'}</span>
                    <span>{tournament.stages.map((stage) => STAGE_LABELS[stage]).join(' / ')}</span>
                    {ended && tournament.resultYear != null && tournament.resultWeek != null && (
                      <span>{dateLabel(tournament.resultYear, tournament.resultWeek, 7)}</span>
                    )}
                  </div>
                  {control && signupCost(opportunity)}
                </div>
                <div className="schedule-list-side" style={{ maxWidth: '40%' }}>
                  <span className={`schedule-list-status ${ended ? 'ended' : active || control?.label ? 'open' : 'locked'}`}>
                    {status}
                  </span>
                  {control && signupButton(opportunity, control.label)}
                </div>
              </div>
            );
          }) : (
            <div className="schedule-list-empty">暂无赛事</div>
          )}
        </div>
      )}
      </>}
    </section>
  );
}
