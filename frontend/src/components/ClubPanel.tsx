'use client';

import { calendarYear, roundDate } from '../../../shared/calendar';
import { formatMoney } from '@/lib/format';
import { managementView } from '../../../shared/management';
import { AmateurPanel, type SubmitAmateur } from './AmateurPanel';
import { TeamInteraction, TeamOffice, MemberRating } from './TeamOffice';
import { RoleChoice, type CareerControls } from './CareerLife';
import styles from './CareerPanels.module.css';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { formatTag } from '@/lib/format';
import {
  academyAffiliation,
  applicationBlockReason,
  filterClubMarket,
  getMarketNeedLabel,
  getMarketStatus,
  marketHint,
  marketOptions,
  matchesMarketNeed,
  pendingApplicationText,
  TIER_LABELS,
  TEAM_STATUS_LABELS,
  type MarketEntry,
  type MarketSort,
  type MarketStatus,
} from '@/lib/clubApplication';
import { useGameStore } from '@/store/gameStore';
import type { ClubApplicationSummary, ClubStoryline, ClubTier, Player, Teammate } from '@/lib/types';

const TEAM_IDENTITY_LABELS: Record<string, string> = {
  caller: '队内指挥',
  star: '核心火力',
  veteran: '老资历',
  rookie: '新人',
  glue: '稳定器',
  problem: '冲突风险',
  'star-caller': '明星指挥',
};

const JOIN_MODE_LABELS: Record<string, string> = {
  'replace-starter': '竞争首发',
  'fill-vacancy': '补位首发',
  'trial-sixth': '第六人试训',
  rotation: '轮换补强',
};

const STORYLINE_LABELS: Record<ClubStoryline, { label: string; detail: string }> = {
  'core-rebuild': {
    label: '核心重建',
    detail: '战队正在围绕新的核心选手调整阵容。',
  },
  'veteran-decline': {
    label: '老将状态下滑',
    detail: '队内老将状态下滑，其他队员需要承担更多责任。',
  },
  'dark-horse-run': {
    label: '黑马冲刺',
    detail: '这支队伍近期状态和结果明显走高，可能正在进入超预期的上升期。',
  },
  'system-clicking': {
    label: '体系咬合',
    detail: '战术执行和队员之间的协作开始顺起来，整体配合比单点实力更稳定。',
  },
  'star-breakout': {
    label: '明星爆发',
    detail: '队内核心选手进入高光期，个人发挥可能直接抬高整队上限。',
  },
  'chemistry-crisis': {
    label: '化学危机',
    detail: '更衣室或协作出现明显裂缝，队伍短期波动会比较大。',
  },
  'fallen-giant': {
    label: '陨落豪门',
    detail: '纸面实力很强，但近期结果远低于预期，可能正在经历重建或动荡。',
  },
  'promoted-after-breakout-season': {
    label: '爆发后晋级',
    detail: '队伍靠上一阶段的惊艳表现拿到更高舞台机会，后续验证压力会很大。',
  },
};

function childhoodLink(player: Player, club: Pick<ClubApplicationSummary, 'id' | 'tier' | 'name'>) {
  const fan = player.lifeStory?.fandom;
  if (!fan || fan.progress.some(p => p.moment === 'closed')) return '';
  if (fan.kind === 'idol') {
    const team = fan.idolClub === undefined ? fan : fan.idolClub;
    return team?.clubId === club.id && team.clubName === club.name ? `童年偶像 ${fan.playerName} 所在队` : '';
  }
  if (club.id === fan.clubId && club.name === fan.clubName) {
    return fan.progress.some(p => p.moment === 'academyDebut') ? '童年主队 · 青训推荐 +1' : '童年主队';
  }
  if (club.id === fan.academyId && club.name === fan.academyName) return `童年主队的直属青训`;
  return '';
}

function trustLabel(trust: number): { text: string; tone: 'good' | 'mid' | 'warn' | 'danger' } {
  if (trust >= 65) return { text: '高度信任', tone: 'good' };
  if (trust >= 30) return { text: '正常', tone: 'mid' };
  if (trust >= 15) return { text: '关系紧张', tone: 'warn' };
  return { text: '危机', tone: 'danger' };
}

function statAvg(tm: Pick<Teammate, 'stats'>): number {
  const s = tm.stats;
  return Math.round(((s.agility + s.intelligence + s.mentality + s.experience) / 4) * 10) / 10;
}

function deriveTeamChemistry(roster: Teammate[], teamTrust: number): number {
  if (roster.length === 0) return 0;
  const avgTeammateChemistry = roster.reduce((sum, tm) => sum + (tm.chemistry ?? 50), 0) / roster.length;
  const weighted = avgTeammateChemistry * 0.75 + teamTrust * 0.25;
  const trustPenalty = teamTrust < 25 ? 10 : 0;
  return Math.max(0, Math.min(100, Math.round(weighted - trustPenalty)));
}

function explainSynergy(player: Player): { bonus: number; factors: Array<{ id: string; label: string; value: number }> } {
  const roster = player.roster ?? [];
  if (roster.length === 0) return { bonus: 0, factors: [] };
  const playerTags = player.traits.flatMap((id) => {
    switch (id) {
      case 'aim-god': return ['aimer', 'mechanical'];
      case 'tactical-mind': return ['igl', 'tactical'];
      case 'ice-cold': return ['clutch', 'steady'];
      case 'grinder': return ['grinder', 'steady'];
      case 'streamer-charm': return ['streamer', 'media'];
      case 'support-soul': return ['support', 'steady'];
      case 'bilingual-link': return ['support', 'tactical'];
      case 'replay-notebook': return ['tactical', 'grinder'];
      case 'band-rhythm': return ['mechanical', 'support'];
      case 'community-host': return ['igl', 'media'];
      case 'travel-fund': return ['streetwise', 'steady'];
      case 'scapegoat': return ['support', 'selfless'];
      case 'awper-instinct': return ['awper', 'mechanical'];
      case 'scene-kid': return ['streetwise', 'grinder'];
      case 'fragile-star': return ['mechanical', 'media', 'fragile'];
      case 'ranked-warrior': return ['solo', 'mechanical'];
      case 'gambler': return ['risky', 'gambler'];
      case 'hothead': return ['aggressive', 'volatile'];
      case 'arrogant': return ['solo', 'ego'];
      case 'introvert': return ['shy', 'anti-media'];
      default: return [];
    }
  });
  const allTraits = new Set(playerTags);
  for (const tm of roster) {
    for (const tag of tm.traits) allTraits.add(tag);
  }
  const traitCounts: Record<string, number> = {};
  for (const tag of allTraits) {
    let count = playerTags.filter((t) => t === tag).length;
    for (const tm of roster) count += tm.traits.filter((t) => t === tag).length;
    traitCounts[tag] = count;
  }
  const factors: Array<{ id: string; label: string; value: number }> = [];
  if (roster.some((tm) => tm.role === 'IGL') && allTraits.has('tactical')) factors.push({ id: 'igl-tactical', label: 'IGL + 战术特质', value: 2 });
  if (roster.some((tm) => tm.role === 'AWPer') && allTraits.has('aimer')) factors.push({ id: 'awper-aimer', label: 'AWP 位 + 火力特质', value: 1 });
  if ((traitCounts.support ?? 0) >= 2) factors.push({ id: 'support-stack', label: '多名支援型特质', value: 1 });
  if (playerTags.includes('igl') && (traitCounts.support ?? 0) >= 1) factors.push({ id: 'player-igl-support', label: '玩家指挥与支援配合', value: 1 });
  if ((traitCounts.ego ?? 0) >= 2) factors.push({ id: 'ego-clash', label: '多个 ego 特质冲突', value: -2 });
  if ((traitCounts.solo ?? 0) >= 3) factors.push({ id: 'solo-stack', label: '单打倾向过多', value: -1 });
  return { bonus: factors.reduce((sum, factor) => sum + factor.value, 0), factors };
}

function getMarketStatusLabel(status: MarketStatus): string {
  return status === 'hot' ? '火热' : status === 'cold' ? '低迷' : '稳定';
}

interface Props {
  onAmateur: SubmitAmateur;
  openSchedule: () => void;
  sessionId: string;
  controls: CareerControls;
  onBusy: (busy: boolean) => void;
  player: Player;
  enabled: boolean;
  onPlayerUpdate: (p: Player) => void;
}

export function ClubPanel({ sessionId, player, enabled, onPlayerUpdate, controls, onBusy, onAmateur, openSchedule }: Props) {
  const apiToken = useGameStore((s) => s.apiToken);
  const leaderboard = useGameStore((s) => s.leaderboard);
  const teammateHistory = useGameStore((s) => s.careerInsight?.teammateHistory);
  const [clubs, setClubs] = useState<ClubApplicationSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmApplication, setConfirmApplication] = useState<string>();
  const [tab, setTab] = useState<'squad' | 'market'>('squad');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<MarketSort>('recommended');
  const [tiers, setTiers] = useState<ClubTier[]>([]);
  const [regions, setRegions] = useState<string[]>([]);
  const [statuses, setStatuses] = useState<MarketStatus[]>([]);
  const [needs, setNeeds] = useState<string[]>([]);

  useEffect(() => {
    if (tab !== 'market') return;
    let cancelled = false;
    api.listSessionClubs(sessionId)
      .catch(() => api.listClubs())
      .then((res) => { if (!cancelled) setClubs(res.clubs); })
      .catch(() => { if (!cancelled) setError('战队列表加载失败，请稍后重试'); });
    return () => { cancelled = true; };
  }, [sessionId, player.round, tab]);

  const office = managementView(player);
  const marketName = (id: string) => clubs.find(c => c.id === id)?.name;
  const affiliation = academyAffiliation(player.team?.clubId, id => leaderboard.find(t => t.clubId === id)?.name ?? marketName(id));

  const isResting = (player.restRounds ?? 0) > 0;
  const hasPendingMatch = !!player.pendingMatch;
  const pendingMessage = pendingApplicationText(player);
  const synergy = explainSynergy(player);
  const voiceStatus = player.team ? trustLabel(player.teamTrust ?? 50) : null;

  const toggleMulti = <T,>(value: T, current: T[], setCurrent: (next: T[]) => void) => {
    setCurrent(current.includes(value) ? current.filter((item) => item !== value) : [...current, value]);
  };

  const apply = async (clubId: string) => {
    if (!enabled || loading) return;
    setConfirmApplication(undefined);
    onBusy(true);
    setLoading(true);
    setError(null);
    try {
      const res = await api.applyClub(sessionId, clubId, apiToken ?? undefined);
      onPlayerUpdate(res.player);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
      onBusy(false);
    }
  };

  const leaveTeam = async () => {
    if (!enabled || loading) return;
    onBusy(true);
    setLoading(true);
    setError(null);
    try {
      const res = await api.leaveTeam(sessionId, apiToken ?? undefined);
      setConfirmLeave(false);
      onPlayerUpdate(res.player);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
      onBusy(false);
    }
  };

  const options = useMemo(() => marketOptions(clubs, player.team?.clubId), [clubs, player.team?.clubId]);
  const marketClubs = useMemo(() => filterClubMarket(
    options.listed, player, { search, sort, tiers, regions, statuses, needs },
  ), [options, player, search, sort, tiers, regions, statuses, needs]);

  const renderPlayerCard = () => (
    <div className="roster-card highlight player-card">
      <div className="roster-card-top">
        <span className="roster-role-badge brand">本人</span>
        <span className="roster-card-name">{player.name}</span>
        <span className="roster-card-meta">
          {getMarketNeedLabel(player.activeRole ?? player.preferredRole ?? '位置待定')} · AP {player.actionPoints ?? 0}
        </span>
      </div>
      <div className="roster-card-traits">
        {player.team ? `${player.team.name} [${player.team.tag}]` : '自由身'} · {player.visibleTeamIdentity ? (TEAM_IDENTITY_LABELS[player.visibleTeamIdentity] ?? player.visibleTeamIdentity) : '身份未定'}
      </div>
      <div className="roster-card-bottom">
        <span className="profile-chip gold">当前玩家</span>
        <span className="profile-chip faint">资金 {formatMoney(player.stats.money)}</span>
      </div>
    </div>
  );

  const renderTeammateCard = (tm: Teammate) => {
    const history = teammateHistory?.[tm.id];
    const recent = (player.management?.matches ?? []).filter(
      row => row.round > player.round - 48 && Number.isFinite(row.ratings[tm.id]),
    ).slice(-3).reverse();
    return (
      <div key={tm.id} className="roster-card">
        <div className="roster-card-top">
          <span className="roster-role-badge">{getMarketNeedLabel(tm.role)}</span>
          <span className="roster-card-name">{tm.name}</span>
          <span className="roster-card-meta">均值 {statAvg(tm)} · 默契 {tm.chemistry ?? 50}</span>
        </div>
        {history && <div className="roster-card-traits">
          {history.age} 岁 · {history.titles ? `生涯 ${history.titles} 冠` : '尚未夺冠'}
          {history.majorTitles > 0 && ` · 含 ${history.majorTitles} 座 Major`}
        </div>}
        <MemberRating report={office.reports.find(row => row.id === tm.id)}/>
        <details className={styles.extra}>
          <summary>互动与档案</summary>
          {recent.length > 0 && <p className={styles.comment}>最近出场　{recent.map(row =>
            (row.won ? '胜 ' : '负 ') + row.ratings[tm.id]!.toFixed(2)).join('　/　')}</p>}
          <TeamInteraction controls={controls} teammateId={tm.id} reason={office.reason}/>
          <div className="roster-card-traits">{tm.traits.map(formatTag).join(' / ')}</div>
          <div className="roster-card-bottom">
          {tm.visibleIdentity ? (
            <span className="profile-chip faint">{TEAM_IDENTITY_LABELS[tm.visibleIdentity] ?? tm.visibleIdentity}</span>
          ) : (
            <span className="profile-chip faint">身份未定</span>
          )}
          </div>
          {(player.director?.memories ?? []).filter(m => m.personId === tm.id).map(m =>
            <p className={styles.comment} key={m.id}>{m.text}</p>)}
        </details>
      </div>
    );
  };

  const renderMarketCard = (entry: MarketEntry) => {
    const { club, recommended, applied } = entry;
    const fanLink = childhoodLink(player, club);
    const affiliation = academyAffiliation(club.id, marketName);
    const blocked = applicationBlockReason(player, entry, enabled);
    const confirm = player.amateurScout && !blocked && confirmApplication === club.id;
    const status = getMarketStatus(club.runtimeSummary);
    const needsList = club.runtimeSummary?.needs ?? [];
    const stories = club.runtimeSummary?.storylines ?? [];
    return (
      <div key={club.id} className={`market-card${recommended ? ' recommended' : ''}`}>
        <div className="market-card-head">
          <div>
            <div className="market-card-title">{club.name} <span className="market-card-tag">[{club.tag}]</span></div>
            <div className="market-card-meta">
              <span className={`market-tier tier-${club.tier}`}>{TIER_LABELS[club.tier] ?? club.tier}</span>
              <span className="market-region">{club.region}</span>
              {affiliation && <span className="market-region">{affiliation}</span>}
              <span className="market-salary">
                基础月薪 {formatMoney(club.salaryRange[0])}{club.salaryRange[1] !== club.salaryRange[0] && `–${formatMoney(club.salaryRange[1])}`}
              </span>
            </div>
          </div>
          <div className="market-card-rank">{applied ? '已投递' : recommended ? '推荐' : entry.application.eligible ? '候选' : '未达标'}</div>
        </div>
        <div className="market-card-body">
          <div className="market-card-row">
            <span className={`market-status ${status}`}>{getMarketStatusLabel(status)}</span>
            {club.runtimeSummary && <span className="market-hint-text">{marketHint(club.runtimeSummary)}</span>}
          </div>
          <div className="chip-row">
            {fanLink && <span className="profile-chip gold">{fanLink}</span>}
            {needsList.map((need) => (
              <span key={`${club.id}-need-${need}`} className={`profile-chip ${matchesMarketNeed(player, need) ? 'green' : 'faint'}`}>
                招募 {getMarketNeedLabel(need)}
              </span>
            ))}
            {stories.map((storyline) => {
              const story = STORYLINE_LABELS[storyline];
              if (!story) return null;
              return (
                <span key={`${club.id}-story-${storyline}`} className="profile-chip gold" title={story.detail}>
                  {story.label}
                </span>
              );
            })}
          </div>
        </div>
        {confirm && <div className="market-hint warn" role="alert">
          投递简历会结束 {player.amateurScout?.name} 对你的公开赛考察。
        </div>}
        <div className="market-card-foot">
          {confirm ? <button className="ghost-button market-apply-button" type="button"
            onClick={() => setConfirmApplication(undefined)}>继续等消息</button> : <div className="market-card-note">
            {club.requiredFame ? `声望要求 ${club.requiredFame}` : '无声望要求'}
          </div>}
          <button
            type="button"
            className="ghost-button market-apply-button"
            disabled={loading || !!blocked}
            onClick={() => player.amateurScout && !confirm ? setConfirmApplication(club.id) : apply(club.id)}
          >
            {blocked ?? (confirm ? '确认投递 -25 AP' : '发简历 -25 AP')}
          </button>
        </div>
      </div>
    );
  };

  const fanNotice = player.lifeStory?.fandom?.progress.at(-1);
  const renderSquad = () => (
    <div className="club-section">
      {player.team ? (
        <>
          <div className="team-banner">
            <div className="team-banner-main">
              <div className="team-banner-title">
                {player.team.name} <span className="team-banner-tag">[{player.team.tag}]</span>
              </div>
              <div className="team-banner-subtitle">
                {TIER_LABELS[player.team.tier] ?? player.team.tier} · {player.team.region} · {roundDate(player.team.joinedRound + 1, false, player)} 加入
                {affiliation && <div>{affiliation}</div>}
              </div>
            </div>
            <div className="team-banner-income-box">
              <div className="team-banner-salary">+{formatMoney(player.team.monthlySalary)}/月</div>
              <div className="team-banner-pay-cycle">
                {player.salaryTracker
                  ? `下次发薪 ${roundDate(player.salaryTracker.lastPayRound + player.salaryTracker.payCycle, true, player)}`
                  : '暂无固定发薪周期'}
              </div>
            </div>
          </div>

          {fanNotice?.year === player.year && fanNotice.week === player.week && (
            <p className={styles.comment}>童年心愿 · {fanNotice.description}</p>
          )}
          <TeamOffice key={player.team.clubId} controls={controls} office={office}/>
          <RoleChoice controls={controls}/>
          {player.team.lastTierChange && (
            <div className={`team-tier-change ${player.team.lastTierChange.direction}`}>
              <div className="team-tier-change-main">
                <span className="team-tier-change-label">本赛季升降级结果</span>
                <strong>{player.team.lastTierChange.summary}</strong>
              </div>
              <div className="team-tier-change-meta">
                {calendarYear(player.team.lastTierChange.season)} 年 · {TIER_LABELS[player.team.lastTierChange.fromTier] ?? player.team.lastTierChange.fromTier}
                {' → '}
                {TIER_LABELS[player.team.lastTierChange.toTier] ?? player.team.lastTierChange.toTier}
                {' · '}合同、参赛路径和战队资格已按新层级重算
              </div>
            </div>
          )}

          <details className={styles.extra}>
          <summary>阵容协同、队内定位与入队记录</summary>
          <div className="team-info-grid">
            <div className="team-info-row"><span>战队信任度</span><strong>{player.teamTrust ?? 50}/100 · {trustLabel(player.teamTrust ?? 50).text}</strong></div>
            <div className="team-info-row"><span>队内定位</span><strong>{player.visibleTeamIdentity ? TEAM_IDENTITY_LABELS[player.visibleTeamIdentity] ?? player.visibleTeamIdentity : '身份未定'}</strong></div>
            <div className="team-info-row"><span>入队方式</span><strong>{JOIN_MODE_LABELS[player.team.joinMode ?? ''] ?? '常规补强'}</strong></div>
            <div className="team-info-row"><span>当前席位</span><strong>{TEAM_STATUS_LABELS[player.team.teamStatus ?? 'starter']}</strong></div>
            <div className="team-info-row"><span>队伍默契</span><strong>{player.roster ? `${deriveTeamChemistry(player.roster, player.teamTrust ?? 50)} / 100` : '无阵容'}</strong></div>
            <div className="team-info-row"><span>阵容协同</span><strong className={synergy.bonus > 0 ? 'positive' : synergy.bonus < 0 ? 'negative' : ''}>{synergy.bonus > 0 ? '+' : ''}{synergy.bonus}</strong></div>
            <div className="team-info-row"><span>队内话语权</span><strong>{voiceStatus?.text ?? '未集中'}</strong></div>
          </div>

          {player.team.joinReason && <div className="team-note">{player.team.joinReason}</div>}
          {player.team.roleOverlap && player.team.roleOverlap.length > 0 && (
            <div className="chip-row">
              {player.team.roleOverlap.slice(0, 2).map((overlap, index) => (
                <span key={`${overlap.kind}-${overlap.value}-${overlap.teammateId ?? index}`} className="profile-chip faint">
                  重叠：{getMarketNeedLabel(overlap.value)}{overlap.teammateName ? ` / ${overlap.teammateName}` : ''}
                </span>
              ))}
            </div>
          )}

          {renderPlayerCard()}
          </details>
          <div className="section-block">
            <div className="section-block-title">队友近况</div>
            <p className={styles.comment}>{office.reason || '每周可安排一次谈心、双排、举荐或轮换活动。'}</p>
            <div className="roster-card-list">
              {(player.roster ?? []).map((tm) => renderTeammateCard(tm))}
            </div>
          </div>

          {confirmLeave ? (
            <div className="leave-box">
              <div className="muted-text">确认离队？声望 -5，赛事进行中无法离队。</div>
              <div className="button-row">
                <button type="button" className="ghost-button danger-text" onClick={leaveTeam} disabled={!enabled || loading || hasPendingMatch}>确认离队</button>
                <button type="button" className="ghost-button" onClick={() => setConfirmLeave(false)} disabled={loading}>取消</button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="ghost-button danger-text"
              onClick={() => setConfirmLeave(true)}
              disabled={!enabled || isResting || hasPendingMatch}
            >
              {isResting ? '休养中无法离队' : hasPendingMatch ? '赛事中无法离队' : '申请离队'}
            </button>
          )}
        </>
      ) : (
        <AmateurPanel key={player.round} sessionId={sessionId} player={player} enabled={enabled}
          submit={onAmateur} openSchedule={openSchedule} />
      )}
    </div>
  );

  const renderMarket = () => (
    <div className="market-page">
      <div className="market-toolbar">
        <input
          type="text"
          className="market-search"
          placeholder="搜索队名 / 缩写 / 地区 / 需求"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select className="market-sort" value={sort} onChange={(e) => setSort(e.target.value as MarketSort)}>
          <option value="recommended">推荐优先</option>
          <option value="salary-desc">薪资 ↓</option>
          <option value="salary-asc">薪资 ↑</option>
          <option value="tier-desc">等级 ↓</option>
        </select>
      </div>

      <details className={styles.extra}>
        <summary>按级别、地区、状态和位置筛选 · {marketClubs.length} 支战队</summary>
      <div className="filter-group">
        {(['youth', 'semi-pro', 'pro', 'top'] as const).map((tier) => (
          <button key={tier} type="button" className={`filter-chip ${tiers.includes(tier) ? 'active' : ''}`} onClick={() => toggleMulti(tier, tiers, setTiers)}>
            {TIER_LABELS[tier]}
          </button>
        ))}
      </div>
      <div className="filter-group">
        {options.regions.map((region) => (
          <button key={region} type="button" className={`filter-chip ${regions.includes(region) ? 'active' : ''}`} onClick={() => toggleMulti(region, regions, setRegions)}>
            {region}
          </button>
        ))}
      </div>
      <div className="filter-group">
        {(['hot', 'stable', 'cold'] as const).map((status) => (
          <button key={status} type="button" className={`filter-chip ${statuses.includes(status) ? 'active' : ''}`} onClick={() => toggleMulti(status, statuses, setStatuses)}>
            {getMarketStatusLabel(status)}
          </button>
        ))}
      </div>
      <div className="filter-group">
        {options.needs.map((need) => (
          <button key={need} type="button" className={`filter-chip ${needs.includes(need) ? 'active' : ''}`} onClick={() => toggleMulti(need, needs, setNeeds)}>
            {getMarketNeedLabel(need)}
          </button>
        ))}
      </div>

      </details>
      {player.amateurScout && !pendingMessage && !player.pendingOffer && <div className="market-hint warn">
        {player.amateurScout.name} 正在复看你的公开赛录像。现在投递简历会结束这次考察。
      </div>}
      {player.stage === 'rookie' && !pendingMessage && !player.team && !player.pendingOffer && !player.amateurScout && (
        <div className="market-hint good">
          新人可花 25 AP 申请俱乐部青训。打出亮眼的公开赛表现，或只靠天梯稳定冲高分，也有机会获邀参加一队带薪试训。
          试训和轮换的月薪以正式报价为准。
        </div>
      )}

      <div className="market-section">
        <div className="market-section-title">转会市场</div>
        <div className="market-list">
          {marketClubs.length > 0 ? marketClubs.map(renderMarketCard) : <div className="panel-empty">没有符合当前条件的战队</div>}
        </div>
      </div>
    </div>
  );

  return (
    <div className="club-panel">
      <div className="club-tabs">
        <button type="button" className={`club-tab ${tab === 'squad' ? 'active' : ''}`} onClick={() => setTab('squad')}>
          {player.team ? `本队 [${player.team.tag}]` : '业余队'}
        </button>
        <button type="button" className={`club-tab ${tab === 'market' ? 'active' : ''}`} onClick={() => setTab('market')}>
          转会市场
        </button>
      </div>

      {pendingMessage && <div className="market-hint good" role="status">{pendingMessage}</div>}
      {tab === 'squad' ? renderSquad() : renderMarket()}

      {error && <div className="panel-error">{error}</div>}
    </div>
  );
}
