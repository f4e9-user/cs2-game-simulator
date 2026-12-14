'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { api, onSaveFailure, type CareerCommand } from '@/lib/api';
import { offerLockedByEntry } from '@/lib/clubApplication';
import { WeeklyDesk, type ActionMode, type DeskTab } from '@/components/WeeklyDesk';
import { CareerMemories, LifeGoal, WorldDecisions } from '@/components/CareerLife';
import { careerEndDate } from '@/lib/careerReview';
import { readWeeklyRecap, writeWeeklyRecap } from '@/lib/weeklyRecap';
import { DevelopmentPanel } from '@/components/DevelopmentPanel';
import { WelcomeCard } from '@/components/WelcomeCard';
import { EventCard } from '@/components/EventCard';
import { dateLabel, playerDate, weekday } from '../../../../../shared/calendar';
import type { AmateurCommand } from '../../../../../shared/amateur';
import { MatchDayPanel } from '@/components/MatchDayPanel';
import { KeyRoundPanel } from '@/components/KeyRoundPanel';
import { ChoiceList } from '@/components/ChoiceList';
import { MatchReview, ResultMeta, ResultPanel } from '@/components/ResultPanel';
import { EndingPanel } from '@/components/EndingPanel';
import { ActionPanel } from '@/components/ActionPanel';
import { FinancePanel } from '@/components/FinancePanel';

import { ShopPanel } from '@/components/ShopPanel';
import { WorldExplorer } from '@/components/WorldExplorer';
import worldStyles from '@/components/WorldExplorer.module.css';
import { HudTopBar } from '@/components/HudTopBar';
import { ScheduleCalendarPanel } from '@/components/ScheduleCalendarPanel';
import TransitionOverlay from '@/components/TransitionOverlay';
import { ClubPanel } from '@/components/ClubPanel';
import { TeamOfferModal } from '@/components/TeamOfferModal';
import { LoanModal } from '@/components/LoanModal';
import { InjuryAlertModal, buildInjuryAlertFromEffects, type InjuryAlert } from '@/components/InjuryAlertModal';
import {
  PlayerProfilePanel,
  WorldNewsPanel,
} from '@/components/GameLayoutPanels';
import { useGameStore } from '@/store/gameStore';
import type { ActionResult, Player, RoundResult, RulesMeta, SocialPost, TeamActionResult, Trait } from '@/lib/types';
import type { SettlementActionResult, SettlementShopResult } from '@/components/ResultPanel';

function ResultSummaryBar({ result }: { result: RoundResult }) {
  const isSeries = result.sequenceType === 'tournament-series' && Boolean(result.seriesScore);
  const isBreak = result.seriesStepKind === 'break';
  const isMapStep = result.seriesStepKind === 'map' && Boolean(result.matchStats);
  const seriesScoreText = result.seriesScore ? `${result.seriesScore.player}-${result.seriesScore.opponent}` : null;
  const mapScoreText = result.matchStats ? `${result.matchStats.teamScore}:${result.matchStats.enemyScore}` : null;
  const seriesLabel = result.seriesMapIndex && result.seriesMapCount
    ? `Map ${result.seriesMapIndex}/${result.seriesMapCount}`
    : null;
  const seriesMapHead = seriesLabel && result.seriesMapName ? `${seriesLabel} · ${result.seriesMapName}` : seriesLabel;
  return (
    <div className="settlement-result-panel result-summary-panel" style={{ marginBottom: 10 }}>
      <ResultMeta result={result} />
      <div className="result-narrative">{result.narrative}</div>
      {isSeries && seriesScoreText && (
        <div className="series-score-strip">
          <div className="series-score-head">
            <span className="series-score-label">
              {isBreak ? '中场休息' : result.seriesStepKind === 'final' ? '系列赛结算' : isMapStep && seriesMapHead ? seriesMapHead : '系列赛比分'}
            </span>
            {!isMapStep && seriesLabel && <span className="series-score-map">{seriesLabel}</span>}
          </div>
          <div className="series-score-value">
            <span className="series-score-team">{isMapStep && mapScoreText ? mapScoreText : seriesScoreText}</span>
          </div>
          {isMapStep && seriesScoreText && (
            <div className="series-score-foot">系列赛 {seriesScoreText}</div>
          )}
          {isBreak && seriesLabel && seriesScoreText && (
            <div className="series-score-foot">
              {seriesLabel} 后当前总比分 {seriesScoreText}
            </div>
          )}
        </div>
      )}
      <MatchReview result={result} />
    </div>
  );
}

export default function GamePage() {
  const params = useParams<{ sessionId: string }>();
  const router = useRouter();
  const sessionId = params.sessionId;

  const {
    player,
    apiToken,
    currentEvent,
    queuedEvents,
    weeklyNews,
    weeklyNewsTotal,
    roundPlan,
    activeEventSequence,
    history,
    status,
    ending,
    lastResult,
    promotion,
    careerInsight,
    leaderboard,
    activeTournamentInstance,
    pendingOffer,
    aiActive,
    loading,
    transitioning,
    error,
    hydrateFromSession,
    syncWeeklySession,
    applyChoiceResponse,
    setPlayer,
    setAiActive,
    setTransitioning,
    setActiveTournamentInstance,
    setLoading,
    setError,
    clearLastResult,
  } = useGameStore();

  const [traits, setTraits] = useState<Trait[]>([]);
  const [rulesMeta, setRulesMeta] = useState<RulesMeta | null>(null);
  const [shaking, setShaking] = useState(false);
  const [showNewGameModal, setShowNewGameModal] = useState(false);
  const [mobileTab, setMobileTab] = useState<'left' | 'center' | 'right'>('center');
  const [reportTarget, setReportTarget] = useState<{id:string;match?:string}>();
  const [centerTab, setCenterTab] = useState<DeskTab>('event');
  const [actionMode, setActionMode] = useState<ActionMode>('growth');
  const [needsResync, setNeedsResync] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [details, setDetails] = useState(false);
  const [annualSeason,setAnnualSeason] = useState<number>();
  const [worldView,setWorldView] = useState<'feed'|'ranking'|'scouting'|'archive'>('feed');
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const prevStress = useRef(0);
  const actionPane = useRef<HTMLElement>(null);
  const eventPane = useRef<HTMLElement>(null);
  const tabPane = useRef<HTMLDivElement>(null);
  const [socialPosts, setSocialPosts] = useState<SocialPost[]>([]);
  const [socialLoading, setSocialLoading] = useState(false);
  const [showLoan, setShowLoan] = useState(false);
  const [endingCareer, setEndingCareer] = useState(false);
  const [phase, setPhase] = useState<'action' | 'event' | 'settlement'>('action');
  const [teamResults, setTeamResults] = useState<TeamActionResult[]>([]);
  const [actionResults, setActionResults] = useState<SettlementActionResult[]>([]);
  const [shopResults, setShopResults] = useState<SettlementShopResult[]>([]);
  const [shopNarratives, setShopNarratives] = useState<Record<string, string>>({});
  const [recapSession, setRecapSession] = useState<string | null>(null);
  const [settlementLoading, setSettlementLoading] = useState(false);
  const [choiceSubmitting, setChoiceSubmitting] = useState(false);
  const [injuryAlert, setInjuryAlert] = useState<InjuryAlert | null>(null);
  const [signupBusyId, setSignupBusyId] = useState<string | null>(null);

  const [streamingNarrative, setStreamingNarrative] = useState<string | null>(null);
  const [isNarrating, setIsNarrating] = useState(false);
  const narrateCtxRef = useRef<{ cancelled: boolean } | null>(null);
  const sessionRefreshSeqRef = useRef(0);

  const storageKey = `intro-seen-${sessionId}`;
  const [welcomeDismissed, setWelcomeDismissed] = useState(() =>
    typeof window !== 'undefined' && sessionStorage.getItem(storageKey) === '1'
  );
  const [preloadedIntro, setPreloadedIntro] = useState<string | null>(null);
  const [introLoading, setIntroLoading] = useState(!welcomeDismissed);
  const apiTokenStorageKey = `api-token-${sessionId}`;
  const clubNamesById = useMemo(() => {
    const entries = leaderboard
      .filter((team) => team.clubId)
      .map((team) => [team.clubId!, `${team.name} (${team.tag})`] as const);
    if (player?.team?.clubId) {
      entries.push([player.team.clubId, `${player.team.name} (${player.team.tag})`]);
    }
    return Object.fromEntries(entries);
  }, [leaderboard, player?.team]);

  const dismissWelcome = () => {
    sessionStorage.setItem(storageKey, '1');
    setWelcomeDismissed(true);
  };

  useEffect(() => {
    if (apiToken) {
      sessionStorage.setItem(apiTokenStorageKey, apiToken);
    }
  }, [apiToken, apiTokenStorageKey]);

  const refreshSessionSnapshot = useCallback(async () => {
    const seq = ++sessionRefreshSeqRef.current;
    try {
      const session = await api.getWeeklySession(sessionId, apiToken ?? undefined);
      if (sessionRefreshSeqRef.current !== seq) return false;
      syncWeeklySession(session);
      setPhase(session.phase ?? 'action');
      return true;
    } catch (e) {
      if (sessionRefreshSeqRef.current === seq) {
        setError(e instanceof Error ? e.message : String(e));
      }
      return false;
    }
  }, [sessionId, apiToken, setError, syncWeeklySession]);

  // Hold navigation during a write so a second request cannot end the week
  // with an older player snapshot. A pending refresh also becomes obsolete.
  const handleBusy = useCallback((busy: boolean) => {
    if (busy) ++sessionRefreshSeqRef.current;
    setLoading(busy);
  }, [setLoading]);

  const handlePlayerUpdate = useCallback((updatedPlayer: Player, deferRefresh = false) => {
    const seq = ++sessionRefreshSeqRef.current;
    setPlayer(updatedPlayer);
    clearTimeout(refreshTimer.current);
    if (deferRefresh) return;
    refreshTimer.current = setTimeout(() => {
      if (sessionRefreshSeqRef.current === seq) void refreshSessionSnapshot();
    }, 450);
  }, [refreshSessionSnapshot, setPlayer]);

  const recoverSave = useCallback(async () => {
    const seq = ++sessionRefreshSeqRef.current;
    clearTimeout(refreshTimer.current);
    setRecovering(true);
    try {
      // Play includes the last receipt. If a choice committed before the
      // connection dropped, keep its result visible without replaying it.
      const session = await api.getPlaySession(sessionId, apiToken ?? undefined);
      if (seq !== sessionRefreshSeqRef.current) return false;
      const current = useGameStore.getState();
      const latest = session.history.at(-1);
      const advanced = !!current.player && current.player.round !== session.player.round;
      const newResult = latest && latest.createdAt !== current.history.at(-1)?.createdAt;
      if (session.status === 'ended') hydrateFromSession(session);
      else if (latest && newResult) {
        const { history: _tail, ...snapshot } = session;
        applyChoiceResponse({ ...snapshot, result: latest });
      } else syncWeeklySession(session);
      setPhase(session.status !== 'ended' && advanced && latest && !session.currentEvent
        ? 'settlement' : session.phase ?? 'action');
      if (advanced || newResult || session.currentEvent) {
        setCenterTab('event');
        setMobileTab('center');
      }
      setNeedsResync(false);
      return true;
    } catch {
      if (seq === sessionRefreshSeqRef.current) setNeedsResync(true);
      return false;
    } finally {
      if (seq === sessionRefreshSeqRef.current) setRecovering(false);
    }
  }, [sessionId, apiToken, applyChoiceResponse, hydrateFromSession, syncWeeklySession]);

  useEffect(() => onSaveFailure(sessionId, recoverSave), [sessionId, recoverSave]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    // 先并行取 session / traits / rules / health，session 返回后才有真实的 apiToken
    Promise.all([api.getPlaySession(sessionId), api.listTraits(), api.getRulesMeta(), api.getHealth().catch(() => null)])
      .then(([session, t, rules, health]) => {
        if (cancelled) return;
        hydrateFromSession(session);
        setTraits(t.traits);
        setRulesMeta(rules);
        if (health) setAiActive(health.ai.active);
        const recap = readWeeklyRecap(sessionId, session.player.round);
        const latest = session.history.at(-1);
        const settling = session.status === 'active' && !session.currentEvent &&
          !!recap?.settlementAt && latest?.createdAt === recap.settlementAt;
        const sameWeek = session.currentEvent && latest?.playedRound === session.player.round + 1;
        setPhase(settling ? 'settlement' : session.phase ?? 'action');
        setTeamResults(recap?.teamResults ?? []);
        setActionResults(recap?.actionResults ?? []);
        setShopResults(recap?.shopResults ?? []);
        setShopNarratives(recap?.shopNarratives ?? {});
        setRecapSession(sessionId);
        setSettlementLoading(false);
        setStreamingNarrative(null);
        setIsNarrating(false);
        setChoiceSubmitting(false);
        setInjuryAlert(null);
        if (!sameWeek && !settling) clearLastResult();

        // 用 session.apiToken 触发 intro（fire-and-forget，不阻塞主流程）
        if (!welcomeDismissed && !session.history.length && session.status === 'active') {
          api.getIntro(sessionId, session.apiToken)
            .then((introRes) => { if (!cancelled) setPreloadedIntro(introRes.intro); })
            .catch(() => {})
            .finally(() => { if (!cancelled) setIntroLoading(false); });
        } else {
          setIntroLoading(false);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(String(e.message ?? e));
          setIntroLoading(false);
        }
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
      clearTimeout(refreshTimer.current);
      ++sessionRefreshSeqRef.current;
      if (narrateCtxRef.current) narrateCtxRef.current.cancelled = true;
    };
  }, [sessionId, hydrateFromSession, setLoading, setError, setAiActive, clearLastResult]);

  useEffect(() => {
    if (!player || recapSession !== sessionId) return;
    const settlementAt = phase === 'settlement' ? lastResult?.createdAt : undefined;
    const hasReceipts = teamResults.length || actionResults.length || shopResults.length;
    writeWeeklyRecap(sessionId, status === 'active' && (settlementAt || hasReceipts) ? {
      round: player.round, settlementAt, teamResults, actionResults, shopResults, shopNarratives,
    } : null);
  }, [recapSession, sessionId, player?.round, phase, lastResult?.createdAt, status,
    teamResults, actionResults, shopResults, shopNarratives]);

  useEffect(() => {
    if (phase === 'action') {
      actionPane.current?.scrollTo(0, 0);
      setActionMode(player && (player.volatile.fatigue >= 70 || player.stress >= 65) ? 'recovery' : 'growth');
    }
  }, [phase, player?.round]);

  useEffect(() => {
    eventPane.current?.scrollTo(0, 0);
    tabPane.current?.scrollTo(0, 0);
  }, [centerTab, phase, currentEvent?.id]);

  // 新事件到来时自动切回事件标签
  useEffect(() => {
    if (currentEvent || status === 'ended') {
      setCenterTab('event');
      setMobileTab('center');
    }
  }, [currentEvent?.id, status]);

  // 刷新社区动态：5 回合后才开始出现，之后每回合结束刷新一次
  useEffect(() => {
    if (!player || centerTab !== 'news' || worldView !== 'feed' || player.round < 1) return;
    let cancelled = false;
    setSocialLoading(true);
    api.getSocialFeed(sessionId, apiToken ?? undefined)
      .then((res) => { if (!cancelled) setSocialPosts(res.posts); })
      .catch(() => { /* 静默失败，保留上一次结果 */ })
      .finally(() => { if (!cancelled) setSocialLoading(false); });
    return () => { cancelled = true; };
  // player.round 是回合计数器，每回合结束时 +1，用它作唯一触发条件
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, player?.round,player?.day,centerTab,worldView]);

  // 压力首次达到 100 时触发震动动画
  useEffect(() => {
    if (!player) return;
    const cur = player.stress ?? 0;
    if (cur >= 100 && prevStress.current < 100) {
      setShaking(true);
      const t = setTimeout(() => setShaking(false), 700);
      prevStress.current = cur;
      return () => clearTimeout(t);
    }
    prevStress.current = cur;
  }, [player?.stress]);

  const isActionPhase = phase === 'action';

  const advanceDay = async (step: 'day' | 'match') => {
    if (!currentEvent?.travel || loading || choiceSubmitting || needsResync || recovering) return;
    ++sessionRefreshSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const next = await api.matchDay(sessionId, currentEvent.travel.key, step, apiToken ?? undefined);
      syncWeeklySession(next);
      setPhase(next.phase);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      await refreshSessionSnapshot();
    } finally {
      setLoading(false);
    }
  };

  const handleEndActionPhase = async (oneDay = false) => {
    if (loading || transitioning || choiceSubmitting || !player || needsResync || recovering) return;
    dismissWelcome();
    ++sessionRefreshSeqRef.current;
    setError(null);
    setLoading(true);
    setTransitioning(!oneDay);
    try {
      const res = oneDay
        ? await api.advanceDay(sessionId, player.round, player.day ?? 1, apiToken ?? undefined)
        : await api.endActionPhase(sessionId, apiToken ?? undefined);
      syncWeeklySession(res);
      setPhase(res.phase);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setTransitioning(false);
      setLoading(false);
    }
  };

  const clearSettlementState = () => {
    if (narrateCtxRef.current) narrateCtxRef.current.cancelled = true;
    setTeamResults([]);
    setActionResults([]);
    setShopResults([]);
    setShopNarratives({});
    setStreamingNarrative(null);
    setSettlementLoading(false);
    setIsNarrating(false);
    setChoiceSubmitting(false);
    setInjuryAlert(null);
    clearLastResult();
  };

  const handleAdvanceRound = async () => {
    if (loading || transitioning || choiceSubmitting || settlementLoading || !player) return;

    if (phase === 'settlement') {
      // The committed choice already includes next week's authoritative view.
      setError(null);
      setPhase('action');
      clearSettlementState();
      setCenterTab('event');
      setMobileTab('center');
      return;
    }

    await handleEndActionPhase();
  };

  const handleScheduleSignup = async (tournamentId: string) => {
    if (loading || signupBusyId || !player || !isActionPhase || needsResync || recovering) return;
    ++sessionRefreshSeqRef.current;
    setSignupBusyId(tournamentId);
    setLoading(true);
    setError(null);
    try {
      const res = await api.signup(sessionId, tournamentId, apiToken ?? undefined);
      setPlayer(res.player);
      setActiveTournamentInstance(res.activeTournamentInstance ?? null);
      await refreshSessionSnapshot();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSignupBusyId(null);
      setLoading(false);
    }
  };

  const handleScheduleWithdraw = async () => {
    if (loading || signupBusyId || !isActionPhase || !player?.pendingMatch) return;
    ++sessionRefreshSeqRef.current;
    setSignupBusyId(player.pendingMatch.tournamentId);
    setLoading(true);
    setError(null);
    try {
      const res = await api.withdraw(sessionId, apiToken ?? undefined);
      setPlayer(res.player);
      setActiveTournamentInstance(null);
      await refreshSessionSnapshot();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSignupBusyId(null);
      setLoading(false);
    }
  };

  const handleActionResult = (result: ActionResult, moneyChange: number) => {
    setActionResults((prev) => [...prev, { result, moneyChange }]);
    const alert = buildInjuryAlertFromEffects(result.statusEffects);
    if (alert) setInjuryAlert(alert);
  };

  const submitAmateur = async (command: AmateurCommand) => {
    if (!isActionPhase || status !== 'active' || loading || needsResync || recovering ||
        !player || command.round !== player.round) throw new Error('请回到本周计划后再操作。');
    handleBusy(true);
    setError(null);
    try {
      const next = await api.amateur(sessionId, command, apiToken ?? undefined);
      syncWeeklySession(next);
      setPhase(next.phase);
    } finally {
      handleBusy(false);
    }
  };

  const submitCareer = async (body: CareerCommand) => {
    if (!isActionPhase || status !== 'active' || loading || needsResync || recovering ||
        !player || body.command.round !== player.round) return false;
    handleBusy(true);
    setError(null);
    try {
      const response = await api.career(sessionId, body, apiToken ?? undefined);
      syncWeeklySession(response);
      setPhase(response.phase);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      handleBusy(false);
    }
  };

  const respondToOffer = async (accept: boolean) => {
    if (!isActionPhase || !player || loading || recovering || needsResync) return;
    handleBusy(true);
    try {
      const res = await api.respondOffer(sessionId, accept, apiToken ?? undefined);
      syncWeeklySession(res);
      setPhase(res.phase);
      if ((accept && res.player.team) || (!accept && pendingOffer?.amateurInvite)) {
        setCenterTab('team');
        setMobileTab('center');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      handleBusy(false);
    }
  };

  const handleShopResult = (result: SettlementShopResult) => {
    setShopResults((prev) => [...prev, result]);
  };

  const handleEnterNextRound = () => {
    void handleAdvanceRound();
  };

  const handleEndCareer = async () => {
    if (endingCareer || loading || transitioning || choiceSubmitting || !player || needsResync || recovering) return;
    setEndingCareer(true);
    setError(null);
    try {
      await api.endCareer(sessionId, apiToken ?? undefined);
      writeWeeklyRecap(sessionId, null);
      setShowNewGameModal(false);
      router.push(`/game/${sessionId}/summary`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setEndingCareer(false);
    }
  };

  const pickChoice = async (choiceId: string, customAction?: string) => {
    if (loading || choiceSubmitting || needsResync || recovering) return;

    ++sessionRefreshSeqRef.current;
    // Cancel any in-flight narrative stream from a previous choice
    if (narrateCtxRef.current) narrateCtxRef.current.cancelled = true;
    setStreamingNarrative(null);
    setIsNarrating(false);

    setLoading(true);
    setChoiceSubmitting(true);
    setError(null);
    try {
      const res = await api.submitChoice(sessionId, choiceId, customAction, apiToken ?? undefined);
      applyChoiceResponse(res);
      const injuryNotice = buildInjuryAlertFromEffects(res.result.passiveEffects);
      if (injuryNotice) setInjuryAlert(injuryNotice);

      const hasNextSequenceEvent = res.phase === 'event' && !!res.currentEvent;
      setPhase(hasNextSequenceEvent ? 'event' : 'settlement');
      if (hasNextSequenceEvent) {
        setStreamingNarrative(null);
        setIsNarrating(false);
        setSettlementLoading(false);
        return;
      }

      const settlementTasks: Promise<unknown>[] = [];
      const ctx = { cancelled:false };
      narrateCtxRef.current = ctx;

      // Kick off narrative streaming in parallel.
      if (aiActive && apiToken && res.result.eventId !== 'chain-club-youth-score') {
        setIsNarrating(true);
        const streamTask = api.narrateStream(
          sessionId,
          {
            baseNarrative: res.result.narrative,
            eventTitle: res.result.eventTitle,
            choiceLabel: res.result.choiceLabel,
            success: res.result.success,
            customAction,
            matchStats: res.result.matchStats ?? undefined,
          },
          apiToken,
          (chunk) => {
            if (!ctx.cancelled) setStreamingNarrative((prev) => (prev ?? '') + chunk);
          },
        ).finally(() => {
          if (!ctx.cancelled) setIsNarrating(false);
        });
        settlementTasks.push(streamTask);
      }

      const shopSnapshot = [...shopResults];
      if (shopSnapshot.length > 0 && aiActive && apiToken) {
        for (const shop of shopSnapshot) {
          const task = api
            .narrateShop(
              sessionId,
              {
                itemName: shop.itemName,
                baseNarrative: shop.shopNarrative ?? '',
                positive: shop.shopNarrativePositive,
              },
              apiToken,
            )
            .then((r) => {
              if (!ctx.cancelled) {
                setShopNarratives((prev) => ({ ...prev, [shop.itemId]: r.narrative }));
              }
            })
            .catch(() => {
              if (!ctx.cancelled) {
                setShopNarratives((prev) => ({
                  ...prev,
                  [shop.itemId]: shop.shopNarrative ?? '购买结果已记录。',
                }));
              }
            });
          settlementTasks.push(task);
        }
      }

      // Prose is optional. Readers can move on while it streams.
      void Promise.allSettled(settlementTasks);
      setSettlementLoading(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSettlementLoading(false);
    } finally {
      setLoading(false);
      setChoiceSubmitting(false);
    }
  };

  if ((!player || !rulesMeta) && loading) {
    return (
      <div
        style={{
          position: 'fixed',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--bg)',
          fontSize: 13,
          color: 'var(--fg-2)',
        }}
      >
        载入中…
      </div>
    );
  }

  if (!player || !rulesMeta) {
    return (
      <div
        style={{
          position: 'fixed',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--bg)',
        }}
      >
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 13, color: 'var(--fg-2)', marginBottom: 12 }}>
            {!player ? '找不到这个会话' : '规则配置未加载'}
          </div>
          <Link href="/" className="ghost-button">
            回到首页
          </Link>
        </div>
      </div>
    );
  }

  const ended = status === 'ended';
  const matchToday = player.pendingMatch?.resolveYear===player.year && player.pendingMatch.resolveWeek===player.week;
  const isCritical = (player.stress ?? 0) >= 100;
  const isResting = (player.restRounds ?? 0) > 0;
  const controls = {
    player, send: submitCareer,
    enabled: !ended && isActionPhase && !loading && !recovering && !needsResync && !transitioning && !settlementLoading,
  };
  const showWelcome = !welcomeDismissed && !history.length && !ended && !currentEvent;
  const openTab = (tab: DeskTab) => {
    setReportTarget(undefined);
    if (tab === 'news') setWorldView('feed');
    setCenterTab(tab);
    setMobileTab('center');
  };
  const advanceButtonLabel = phase === 'action'
    ? (matchToday ? '前往比赛' : '快进到事件')
    : phase === 'event' ? '等待事件选择' : '进入下一周';
  const actionLockedReason = loading ? '正在保存本周安排…' : isResting
    ? '休养期间不能进行日常行动、商店购买或队伍管理'
    : phase === 'settlement'
      ? '结算中，暂不可操作'
      : '先完成本回合事件决策';

  return (
    <div className={`hud-root${isCritical ? ' stress-critical' : ''}${shaking ? ' stress-shaking' : ''}`} data-ended={ended} data-simple={!details && !ended}>
      {/* 压力临界红框警告 */}
      {isCritical && <div className="stress-critical-overlay" />}
      {(transitioning || choiceSubmitting) && (
        <TransitionOverlay
          visible
          title={choiceSubmitting ? '正在结算本周选择' : '正在切换回合'}
          subtitle={choiceSubmitting ? '请稍候，系统正在处理你的选择' : '请稍候，回合正在切换'}
        />
      )}
      {endingCareer && (
        <TransitionOverlay
          visible
          title="正在整理生涯结算..."
          subtitle="请稍候，系统正在生成正式结算页"
        />
      )}

      {needsResync && <div className="modal-backdrop recovery-overlay">
        <section className="modal" role="alertdialog" aria-modal="true" aria-label="核对存档">
          <h2>需要重新连接</h2>
          <p>未收到提交结果。为避免重复扣费或消耗行动点，请先读取最新存档。</p>
          <button type="button" className="primary-button" disabled={recovering} onClick={() => void recoverSave()}>
            {recovering ? '正在读取…' : '重新读取存档'}
          </button>
        </section>
      </div>}

      {/* Top bar */}
      <HudTopBar player={player} leaderboard={leaderboard}
        endDate={ended ? careerEndDate(player, ending ?? undefined, history.at(-1)) : undefined} />

      {/* Main body */}
      <div className="hud-body" aria-hidden={needsResync || undefined} data-tab={ended || showWelcome ? 'center' : mobileTab} data-intro={showWelcome}>
        {/* Left: tournaments + actions */}
        {!ended && !showWelcome && (
            <aside ref={actionPane} className="hud-left">
              {isActionPhase && !isResting && !matchToday ? <ActionPanel
                key={sessionId + ':' + player.round}
                limits={rulesMeta.insightRisk}
                mode={actionMode}
                setMode={setActionMode}
                sessionId={sessionId}
                player={player}
                enabled={controls.enabled && !isResting}
                actionPointMax={rulesMeta.actionPointMax}
                growthCap={rulesMeta.growthCap}
                injuryRisk={rulesMeta.injuryRisk}
                onPlayerUpdate={handlePlayerUpdate}
                onBusy={handleBusy}
                onActionResult={handleActionResult}
                onTeamActionResult={(entry) => setTeamResults((prev) => [...prev, entry])}
                disabledReason={actionLockedReason}
              /> : <section className="week-progress">
                <div className="week-title">{playerDate(player)} · {weekday(player.year, player.week, player.day)}</div>
                <h3>{phase === 'settlement' ? '本周结算' : phase === 'event' ? '处理本周事件' : matchToday ? '比赛周' : '休养中'}</h3>
                <p>{phase === 'settlement' ? '本周安排已经保存，准备好就进入下一周。'
                  : phase === 'event' ? '完成事件后，下周可重新安排行动。'
                  : matchToday ? '本周暂停日常行动，进入赛事后选择策略。' : '伤病恢复期间暂停训练。'}</p>
                {(actionResults.length + teamResults.length + shopResults.length > 0) && <span>已记录 {actionResults.length + teamResults.length + shopResults.length} 项安排</span>}
              </section>}
              <div className="round-advance-sticky" data-duplicate={isActionPhase && centerTab==='event'}>
                <button
                  type="button"
                  className="primary-button round-advance-button"
                  disabled={loading || transitioning || choiceSubmitting || settlementLoading || phase === 'event'}
                  onClick={handleAdvanceRound}
                  title={phase === 'event' ? '等待事件结算后进入下一回合' : undefined}
                >
                  {advanceButtonLabel} →
                </button>
              </div>
            </aside>
        )}

        {/* Center: tab bar + tab content */}
        <main ref={eventPane} className="hud-center">
          {ended ? (
            <div className="center-tab-pane">
              <EndingPanel player={player} traits={traits} ending={ending ?? undefined} history={history} />
            </div>
          ) : showWelcome ? (
            <WelcomeCard
              player={player}
              traits={traits}
              intro={preloadedIntro}
              introLoading={introLoading}
              onDismiss={dismissWelcome}
            />
          ) : (
            <>
              {/* 标签栏 */}
              <div className="center-tabs">
                {(['event', 'schedule', 'development', 'team', 'shop', 'news'] as const).map((tab) => {
                  const labels: Record<string, string> = {
                    event: '本周', development: '成长', news: '世界', schedule: '赛程', shop: '财务', team: '战队',
                  };
                  const hasDot = tab === 'event' && centerTab !== 'event' && (!!currentEvent || phase === 'settlement');
                  return (
                    <button
                      key={tab}
                      type="button"
                      className={`center-tab${centerTab === tab ? ' active' : ''}`}
                      aria-pressed={centerTab === tab}
                      onClick={() => openTab(tab)}
                    >
                      {labels[tab]}
                      {hasDot && <span className="center-tab-dot" />}
                    </button>
                  );
                })}
              </div>

              {/* 标签内容 */}
              <div ref={tabPane} className="center-tab-pane">
                {error && <div className="error" role="alert">错误：{error}</div>}
                {centerTab === 'development' && (
                  <>
                    <LifeGoal controls={controls}/>
                    <CareerMemories player={player}/>
                    <DevelopmentPanel player={player} sessionId={sessionId} token={apiToken ?? undefined}
                      enabled={controls.enabled} setLoading={handleBusy} onUpdate={handlePlayerUpdate} />
                  </>
                )}
                {centerTab === 'event' && (
                  <>
                    {lastResult && currentEvent && (
                      <ResultSummaryBar result={lastResult} />
                    )}
                    {lastResult && !currentEvent && (
                      <ResultPanel
                        result={lastResult}
                        streamingNarrative={streamingNarrative}
                        isNarrating={isNarrating}
                        settlementLoading={settlementLoading}
                        actionResults={actionResults}
                        teamResults={teamResults}
                        shopResults={shopResults}
                        shopNarratives={shopNarratives}
                        onEnterNextRound={handleEnterNextRound}
                        hideNextRound
                      />
                    )}
                    {phase === 'settlement' && lastResult && (
                      <button type="button" className="primary-button mob-only"
                        style={{ marginTop: 12, width: '100%' }}
                        disabled={loading || transitioning || settlementLoading || choiceSubmitting}
                        onClick={handleAdvanceRound}>
                        进入下一周 →
                      </button>
                    )}
                    {phase === 'action' ? (
                      <WeeklyDesk sessionId={sessionId} controls={controls} insight={careerInsight} open={openTab}
                        news={weeklyNews.at(-1)?.title} advance={handleAdvanceRound} advanceOne={() => handleEndActionPhase(true)}
                        actions={mode => {
                          if (!isActionPhase || isResting || matchToday) {
                            openTab(matchToday ? 'schedule' : 'shop');
                            return;
                          }
                          setActionMode(mode);
                          actionPane.current?.scrollTo(0, 0);
                          setMobileTab('left');
                        }}/>
                    ) : phase === 'settlement' ? (
                      lastResult ? null : <div style={{ fontSize: 13, color: 'var(--fg-3)' }}>结算中…</div>
                    ) : phase === 'event' && currentEvent?.travel && player.pendingMatch ? (
                      <MatchDayPanel travel={currentEvent.travel} pending={player.pendingMatch} disabled={loading || choiceSubmitting}
                        stageName={activeTournamentInstance?.stages[player.pendingMatch.stageIndex]?.name}
                        advance={advanceDay} openSchedule={() => openTab('schedule')} />
                    ) : phase === 'event' && currentEvent ? (
                      <>
                        {roundPlan && (
                          <div style={{ marginBottom: 10, padding: '8px 10px', border: '1px solid var(--line)', background: 'var(--panel-2)', borderRadius: 8 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', fontSize: 11, color: 'var(--fg-2)' }}>
                              <span>本周事件</span>
                              <span>{roundPlan.servedCount}/{roundPlan.targetCount}</span>
                            </div>
                            <div style={{ marginTop: 6, height: 4, borderRadius: 999, background: 'var(--line)', overflow: 'hidden' }}>
                              <div
                                style={{
                                  width: `${Math.min(100, (roundPlan.servedCount / Math.max(1, roundPlan.targetCount)) * 100)}%`,
                                  height: '100%',
                                  background: 'var(--accent)',
                                }}
                              />
                            </div>
                          </div>
                        )}
                        {matchToday && player.pendingMatch?.resolveDay && <div className="schedule-list-meta" style={{marginBottom:6}}>
                          {dateLabel(player.year, player.week, player.pendingMatch.resolveDay)} · 对阵 {player.pendingMatch.opponent?.name ?? '待定'}
                        </div>}
                        <EventCard event={currentEvent} sequence={activeEventSequence} />
                        {queuedEvents.length > 0 && (
                          <div style={{ marginTop: 8, fontSize: 11, color: 'var(--fg-3)' }}>
                            本周剩余事件 {queuedEvents.length} 条
                          </div>
                        )}
                        <div style={{ marginTop: 8, marginBottom: 4, fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--fg-3)' }}>
                          选择行动
                        </div>
                        {currentEvent.roundPreview
                          ? <KeyRoundPanel preview={currentEvent.roundPreview} disabled={loading || choiceSubmitting} onPick={pickChoice} />
                          : <ChoiceList choices={currentEvent.choices} disabled={loading || choiceSubmitting} aiActive={aiActive} onPick={pickChoice} />}
                      </>
                    ) : (
                      <div style={{ fontSize: 13, color: 'var(--fg-3)' }}>等待下一回合…</div>
                    )}
                    </>
                  )}

                {centerTab === 'news' && (
                  <>
                  <div className={`world-switch ${worldStyles.switch}`} role="group" aria-label="世界">
                    <button type="button" className="ghost-button" aria-pressed={worldView==='feed'} onClick={()=>setWorldView('feed')}>新闻与讨论</button>
                    <button type="button" className="ghost-button" aria-pressed={worldView==='ranking'} onClick={()=>{setAnnualSeason(undefined);setWorldView('ranking');}}>排行榜</button>
                    <button type="button" className="ghost-button" aria-pressed={worldView==='scouting'} onClick={()=>setWorldView('scouting')}>选手追踪</button>
                    <button type="button" className="ghost-button" aria-pressed={worldView==='archive'} onClick={()=>setWorldView('archive')}>联赛档案</button>
                  </div>
                  {worldView==='feed' && <WorldDecisions player={player}/>}
                  {worldView!=='feed' ? <WorldExplorer key={sessionId + ':' + player.round}
                    sessionId={sessionId} token={apiToken ?? undefined} mode={worldView} day={player.day} teams={leaderboard} initialAnnualSeason={annualSeason} /> : <WorldNewsPanel
                    sessionId={sessionId} token={apiToken ?? undefined} round={player.round} day={player.day}
                    openReport={(id,match)=>{openTab('schedule');setReportTarget({id,match});}}
                    openRanking={year=>{setAnnualSeason(year);setWorldView('ranking');tabPane.current?.scrollTo(0,0);}}
                    weeklyNews={weeklyNews}
                    weeklyNewsTotal={weeklyNewsTotal}
                    socialPosts={socialPosts}
                    socialLoading={socialLoading}
                  />}
                  </>
                )}

                {centerTab === 'shop' && (
                  <FinancePanel controls={controls} player={player} sessionId={sessionId} token={apiToken ?? undefined}
                    update={handlePlayerUpdate} busy={handleBusy} loan={()=>setShowLoan(true)}
                    disabled={!controls.enabled}>
                  <ShopPanel
                    sessionId={sessionId}
                    player={player}
                    onPlayerUpdate={handlePlayerUpdate}
                    onBusy={handleBusy}
                    onRequestLoan={() => setShowLoan(true)}
                    onShopResult={handleShopResult}
                    enabled={controls.enabled && !isResting}
                    disabledReason={actionLockedReason}
                  />
                  </FinancePanel>
                )}

                {centerTab === 'schedule' && (
                  <ScheduleCalendarPanel
                    reportTarget={reportTarget}
                    sessionId={sessionId}
                    player={player}
                    insight={careerInsight}
                    activeTournamentInstance={activeTournamentInstance}
                    clubNamesById={clubNamesById}
                    busyTournamentId={signupBusyId}
                    onAmateur={submitAmateur}
                    onSignup={controls.enabled && !isResting ? handleScheduleSignup : undefined}
                    onWithdraw={controls.enabled ? handleScheduleWithdraw : undefined}
                  />
                )}

                {centerTab === 'team' && (
                  <>
                  <ClubPanel
                      key={player.team?.clubId ?? 'market'}
                      onAmateur={submitAmateur}
                      openSchedule={() => openTab('schedule')}
                      controls={controls}
                      onBusy={handleBusy}
                      sessionId={sessionId}
                      player={player}
                      enabled={controls.enabled && !isResting}
                      onPlayerUpdate={handlePlayerUpdate}
                    />
                  </>
                )}


              </div>
            </>
          )}
        </main>

        {/* Right: player info + feed */}
        {!ended && !showWelcome && (
          <aside className="hud-right">
            <PlayerProfilePanel player={player} traits={traits} insight={careerInsight} />
          </aside>
        )}
      </div>

      {/* Mobile tab navigation */}
      {!ended && !showWelcome && <nav className="mob-nav">
        <button
          type="button"
          className={`mob-tab${mobileTab === 'left' ? ' active' : ''}`}
          disabled={!isActionPhase || isResting || matchToday}
          onClick={() => setMobileTab('left')}
        >
          {isActionPhase && !matchToday && !isResting && player.actionPoints >= 15 && mobileTab !== 'left' && (
            <span className="mob-tab-badge" />
          )}
          <svg className="mob-tab-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2 4 14h7l-1 8 10-13h-7z"/></svg>
          <span className="mob-tab-label">行动</span>
        </button>
        <button
          type="button"
          className={`mob-tab${mobileTab === 'center' ? ' active' : ''}`}
          onClick={() => openTab('event')}
        >
          <svg className="mob-tab-icon" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18M7 15h4"/>
          </svg>
          <span className="mob-tab-label">本周</span>
        </button>
        <button
          type="button"
          className={`mob-tab${mobileTab === 'right' ? ' active' : ''}`}
          onClick={() => setMobileTab('right')}
        >
          <svg className="mob-tab-icon" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="7" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>
          </svg>
          <span className="mob-tab-label">选手</span>
        </button>
      </nav>}

      {/* Wait until the server allows a response so the modal cannot block recovery. */}
      {pendingOffer && !offerLockedByEntry(player) && isActionPhase && !isResting && !ended && !needsResync && !recovering && (
        <TeamOfferModal
          offer={pendingOffer}
          player={player}
          activeTournamentInstance={activeTournamentInstance}
          onAccept={() => void respondToOffer(true)}
          onDecline={() => void respondToOffer(false)}
          error={error}
          loading={loading}
        />
      )}

      <LoanModal
        open={showLoan}
        enabled={controls.enabled}
        onBusy={handleBusy}
        onClose={() => setShowLoan(false)}
        sessionId={sessionId}
        player={player}
        onPlayerUpdate={handlePlayerUpdate}
      />

      <InjuryAlertModal
        alert={injuryAlert}
        onClose={() => setInjuryAlert(null)}
      />

      {/* New-game confirm modal */}
      {showNewGameModal && (
        <div className="modal-backdrop" onClick={() => !endingCareer && setShowNewGameModal(false)}>
            <div role="dialog" aria-modal="true" aria-label="结束当前生涯" className="modal new-game-modal" onClick={(e) => e.stopPropagation()}>
              <div className="new-game-modal-warn">
                确认结束 {player.name} 的职业生涯？
              </div>
              <div className="new-game-modal-summary">
                截至 {playerDate(player)}，你参加了 {player.tournamentParticipations ?? 0} 次赛事，获得 {player.tournamentChampionships ?? 0} 次冠军。
                确认后将生成生涯总结，无法再继续这个存档。
              </div>
              {error && (
                <div className="error" style={{ marginTop: 10 }}>
                  错误：{error}
                </div>
              )}
            <div className="new-game-modal-actions">
              <button
                type="button"
                className="ghost-button"
                onClick={() => setShowNewGameModal(false)}
                disabled={endingCareer}
              >
                取消
              </button>
              <button
                type="button"
                className="primary-button"
                onClick={() => {
                  void handleEndCareer();
                }}
                disabled={endingCareer}
              >
                确认，结束当前生涯
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom bar */}
      <footer className="hud-bottom" data-has-notice={!!(loading || isResting || player.stressMaxRounds > 0 || mobileTab === 'right' || ended)}>
        {!ended && !showWelcome && <button type="button" className="ghost-button profile-toggle" aria-pressed={details} onClick={()=>setDetails(v=>!v)}>{details?'收起选手详情':'选手详情'}</button>}
        {ended ? (
          <Link className="ghost-button" href={`/game/${sessionId}/summary`}>查看生涯总结</Link>
        ) : (
          <button type="button" className="ghost-button retire-button" data-visible={details || mobileTab==="right"} style={{ marginLeft: 'auto', fontSize: 11, padding: '3px 10px' }}
            disabled={loading || transitioning || recovering}
            onClick={() => setShowNewGameModal(true)}>
            结束当前生涯
          </button>
        )}
        {!ended && player.restRounds > 0 && (
          <span className="status-alert danger">
            休养中 {player.restRounds}回合
          </span>
        )}
        {player.stressMaxRounds > 0 && (
          <span className="status-alert danger">
            压力临界 {player.stressMaxRounds} 回合
          </span>
        )}
        {loading && (
          <span style={{ fontSize: 11, color: 'var(--fg-3)', marginLeft: 'auto' }}>
            处理中…
          </span>
        )}
        {settlementLoading && !loading && (
          <span style={{ fontSize: 11, color: 'var(--fg-3)', marginLeft: 'auto' }}>
            结算中…
          </span>
        )}
      </footer>
    </div>
  );
}
