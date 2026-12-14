'use client';

import { dateLabel, shortDate } from '../../../shared/calendar';

import { useState } from 'react';
import { eventDate } from '@/lib/careerReview';
import { LeagueFeed } from './LeagueFeed';
import worldStyles from './WorldExplorer.module.css';
import { SeasonGoalCard } from './CareerInsightPanel';
import type { CareerInsight, Player, RoundResult, SocialPost, Trait, WeeklyNewsItem } from '@/lib/types';
import { computeDerivedStats, DERIVED_LABELS, EVENT_TYPE_LABELS, STAGE_LABELS, departureStatus, formatTag, localizeMoney } from '@/lib/format';

function groupTags(tags: string[]) {
  const buckets = {
    status: [] as string[],
    risk: [] as string[],
    cooldown: [] as string[],
    other: [] as string[],
  };

  for (const tag of tags) {
    if (tag.includes('cd') || tag.includes('cooldown')) buckets.cooldown.push(tag);
    else if (
      tag.includes('risk') ||
      tag.includes('injury') ||
      tag.includes('broke') ||
      tag.includes('stress') ||
      tag.includes('losing') ||
      tag.includes('conflict')
    ) buckets.risk.push(tag);
    else if (
      tag.includes('team') ||
      tag.includes('champion') ||
      tag.includes('fame') ||
      tag.includes('agent') ||
      tag.includes('scouted') ||
      tag.includes('has-') ||
      tag.includes('major') ||
      tag.includes('tournament')
    ) buckets.status.push(tag);
    else buckets.other.push(tag);
  }

  return buckets;
}

function TagChip({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'gold' | 'red' | 'faint' | 'brand' | 'green' }) {
  return <span className={`profile-chip ${tone}`}>{label}</span>;
}

const stabilizingFactors = new Set(['关键赛事夺冠', '关键赛事深轮', '近期状态火热', '赛事表现暂时稳住阵容']);

function PendingDepartureAlert({ player }: { player: Player }) {
  const departure = player.pendingDeparture;
  if (!departure) return null;

  const target = (player.roster ?? []).find((tm) => tm.id === departure.slotId);
  const pressure = departure.pressure ?? 0;
  const threshold = departure.pressureThreshold ?? 100;
  const isRevealed = Boolean(departure.revealed && target);
  const title = `${isRevealed ? target!.name + ' 离队风险' : '队内离队传闻'} · ${departureStatus(player)}`;
  const context = isRevealed
    ? departure.retentionAttempted
      ? `已尝试挽留 ${target!.name}，留意后续消息。`
      : `${target!.name} 正在考虑 ${departure.destTeamName} 的邀请，可在团队管理中查看挽留条件。`
    : departure.rumorShown
      ? '队内已经出现转会传闻，但还没有明确是谁在接触外部队伍。等待相关事件确认后，才会开放具名挽留。'
      : '内部风险升高，转会传闻尚未浮出水面。';

  return (
    <div className="profile-alert danger">
      <div className="profile-alert-title">{title}</div>
      <div className="profile-hint">离队压力 {pressure}/{threshold}</div>
      <div className="profile-hint subtle">{context}</div>
      {departure.reasonTags?.length ? (
        <div className="profile-chip-group">
          {departure.reasonTags.map((tag) => (
            <TagChip key={tag} label={tag} tone={stabilizingFactors.has(tag) ? 'green' : 'red'} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function CareerCalendarCard({
  player,
  insight,
}: {
  player: Player;
  insight: CareerInsight | null;
}) {
  const slots = [
    ...(Object.entries(player.qualificationSlots ?? {}).filter(([, count]) => count > 0).map(([slot, count]) => `${slot} ×${count}`)),
    ...(player.teamQualificationSlotBatches ?? []).flatMap((batch) => batch.count > 0 ? [`${batch.slot} ×${batch.count}`] : []),
  ];
  const opportunities = insight?.opportunities ?? [];
  const visible = opportunities.slice(0, 6);

  return (
    <section className="panel-shell">
      <div className="panel-shell-head">
        <span className="panel-shell-title">赛事日历</span>
        <span className="panel-shell-subtitle">近期赛程</span>
      </div>
      {slots.length > 0 && (
        <div className="panel-shell-band">
          {slots.slice(0, 4).map((slot) => (
            <TagChip key={slot} label={slot} tone="gold" />
          ))}
        </div>
      )}
      <div className="calendar-list">
        {visible.length > 0 ? visible.map((item) => (
          <div key={item.id} className="calendar-row">
            <span className="calendar-week">{shortDate(item.year ?? player.year, item.week, item.day)}</span>
            <span className={`calendar-tier tier-${item.tier}`}>{item.tier}</span>
            <span className="calendar-name">{item.name}</span>
            <span className={`calendar-action ${item.available === false ? 'locked' : 'open'}`}>
              {item.status ?? (item.available === false ? '无法报名' : '可报名')}
            </span>
          </div>
        )) : (
          <div className="panel-empty">暂无可见赛程</div>
        )}
      </div>
    </section>
  );
}

export function EventActivityPanel({
  history,
}: {
  history: RoundResult[];
}) {
  const rows = [...history].reverse().slice(0, 10);

  return (
    <section className="event-activity-grid">
      <div className="event-focus">
        <div className="panel-shell-head tight">
          <span className="panel-shell-title">赛程时间线</span>
          <span className="panel-shell-subtitle">我的动态</span>
        </div>
        <div className="timeline-list">
          {rows.length > 0 ? rows.map((r) => (
            <div key={`${r.round}-${r.eventId}`} className="timeline-row">
              <div className="timeline-top">
                <span className="timeline-round">{eventDate(r)}</span>
                <span className={`timeline-result ${r.success ? 'up' : 'down'}`}>{r.success ? '胜' : '负'}</span>
                <span className="timeline-title">{r.eventTitle}</span>
              </div>
              <div className="timeline-desc">→ {r.choiceLabel}</div>
              <div className="timeline-narrative">{localizeMoney(r.narrative)}</div>
            </div>
          )) : <div className="panel-empty">还没有记录</div>}
        </div>
      </div>
    </section>
  );
}

const NEWS_SOURCES: Record<NonNullable<WeeklyNewsItem['source']>['kind'], string> = {
  'world-tournament': '赛事报道',
  'world-club-season': '俱乐部赛季',
  'world-transfer': '转会市场',
  broadcast: '赛事广播',
};

function newsSource(item: WeeklyNewsItem, expanded = false) {
  if (item.eventId?.startsWith('annual-top:')) return '年度评选';
  if (item.eventId?.startsWith('calendar:')) {
    if (item.eventId.endsWith(':2')) return '媒体爆料';
    if (item.eventId.endsWith(':4')) return '主办方公告';
    return '赛程追踪';
  }
  if (item.eventId?.startsWith('club-news:')) {
    const source = item.title.split('｜', 1)[0];
    if (source === '官方公告' || source === '媒体爆料') return expanded ? source : '俱乐部动态';
    return '联赛动态';
  }
  return item.source ? NEWS_SOURCES[item.source.kind] : expanded ? '新闻' : EVENT_TYPE_LABELS[item.type];
}

export function WorldNewsPanel({
  sessionId,token,round,day,openRanking,openReport,
  weeklyNews,
  weeklyNewsTotal,
  socialPosts,
  socialLoading,
}: {
  sessionId: string;
  token?: string;
  round: number;
  day?: number;
  openRanking: (season: number) => void;
  openReport: (id: string, match?:string) => void;
  weeklyNews?: WeeklyNewsItem[];
  weeklyNewsTotal?: number;
  socialPosts?: SocialPost[];
  socialLoading?: boolean;
}) {
  const [expandedNewsId, setExpandedNewsId] = useState<string | null>(null);
  const newsRows = (weeklyNews ?? []).slice(-8).reverse();

  return (
    <section className={`event-activity-grid ${worldStyles.feed}`}>
      <div className="event-focus">
        <div className="panel-shell-head tight">
          <span className="panel-shell-title">世界新闻</span>
          <button type="button" className={worldStyles.skipFeed} onClick={e=>{
            e.currentTarget.closest('section')?.querySelector<HTMLSelectElement>('.event-feed select')?.focus();
            e.currentTarget.closest('section')?.querySelector('.event-feed')?.scrollIntoView({block:'start'});
          }}>社区动态 ↓</button>
          <span className="panel-shell-subtitle">
            {weeklyNews?.length ? `最新 ${newsRows.length}/${weeklyNewsTotal ?? weeklyNews.length}` : '外部赛况'}
          </span>
        </div>
        <div className="feed-scroll">
          {newsRows.length > 0 ? (
            newsRows.map((item) => (
              <button
                key={item.id}
                type="button"
                className="feed-card feed-card-button"
                aria-expanded={expandedNewsId === item.id}
                onClick={() => item.eventId?.startsWith('annual-top:')
                  ? openRanking(Number(item.eventId.split(':')[1]))
                  : setExpandedNewsId((current) => current === item.id ? null : item.id)}
              >
                <div className="feed-card-head">
                  <span className="feed-author">{item.title}</span>
                  <span className="feed-role news">{newsSource(item)}</span>
                </div>
                <div className="feed-card-body">{localizeMoney(item.narrative)}</div>
                {item.eventId?.startsWith('annual-top:') && <div className={worldStyles.jump}>查看榜单与讨论 →</div>}
                {expandedNewsId === item.id ? (
                  <div className="news-detail">
                    <div className="news-detail-line">
                      <span className="news-detail-label">来源</span>
                      <span>{newsSource(item, true)}</span>
                    </div>
                    {item.source?.year && item.source?.week ? (
                      <div className="news-detail-line">
                        <span className="news-detail-label">时间</span>
                        <span>{dateLabel(item.source.year, item.source.week, item.source.day)}</span>
                      </div>
                    ) : null}
                    {item.report?.kind === 'world-tournament' ? (
                      <>
                        <div className="news-detail-line">
                          <span className="news-detail-label">阶段</span>
                          <span>{item.report.stage ?? '未知'}</span>
                        </div>
                        <div className="news-detail-line">
                          <span className="news-detail-label">比分</span>
                          <span>{item.report.scoreline ?? '未披露'}</span>
                        </div>
                        <div className="news-detail-line">
                          <span className="news-detail-label">胜方</span>
                          <span>{item.report.champion ?? '未知'}</span>
                        </div>
                        <div className="news-detail-line">
                          <span className="news-detail-label">负方</span>
                          <span>{item.report.runnerUp ?? '未知'}</span>
                        </div>
                        {item.report.darkHorse ? (
                          <div className="news-detail-line">
                            <span className="news-detail-label">黑马</span>
                            <span>{item.report.darkHorse}</span>
                          </div>
                        ) : null}
                        {item.report.participants?.length ? (
                          <div className="news-detail-participants">
                            {item.report.participants.slice(0, 6).map((participant) => (
                              <div key={`${item.id}-${participant.clubId}`} className="news-detail-participant">
                                <span>{participant.seed}号种子 · {participant.clubName}</span>
                                <span className="news-detail-muted">
                                  VRS {participant.vrsScore} · 强度 {participant.power.toFixed(1)} · {participant.form >= 0 ? '+' : ''}{participant.form}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                ) : null}
              </button>
            ))
          ) : (
            <div className="panel-empty">暂无世界新闻</div>
          )}
        </div>
      </div>

      <LeagueFeed sessionId={sessionId} token={token} round={round} day={day} socialPosts={socialPosts}
        socialLoading={socialLoading} openRanking={openRanking} openReport={openReport}/>
    </section>
  );
}

export function PlayerProfilePanel({
  player,
  traits,
  insight,
}: {
  player: Player;
  traits: Trait[];
  insight: CareerInsight | null;
}) {
  const playerTraits = player.traits
    .map((id) => traits.find((t) => t.id === id))
    .filter((t): t is Trait => Boolean(t));
  const abilities = computeDerivedStats(player.stats);
  const grouped = groupTags(player.tags.filter((tag) =>
    tag !== 'club-rejected-notify' || (!player.team && !player.pendingApplication && !player.pendingOffer)));
  const milestone = insight?.milestones?.[0] ?? null;
  const pendingDeparture = player.pendingDeparture?.rumorShown || player.pendingDeparture?.revealed;
  const risks = insight?.risks.filter((risk) => risk.id !== 'loss-streak' && risk.id !== 'low-ap') ?? [];

  return (
    <section className="profile-panel">
      <div className="profile-card">
        <div className="profile-card-head"><span className="profile-card-title">当前能力</span></div>
        <div className="profile-abilities">
          {(Object.keys(abilities) as (keyof typeof abilities)[]).map(key => <div key={key}>
            <span>{DERIVED_LABELS[key]}</span><strong>{abilities[key]}</strong>
            <div className="hud-stat-bar"><div className="hud-stat-bar-fill high" style={{ width: abilities[key] + '%' }}/></div>
          </div>)}
        </div>
      </div>
      <div className="profile-card">
        <div className="profile-card-head">
          <span className="profile-card-title">生涯战绩</span>
          <span className="profile-card-subtitle">{STAGE_LABELS[player.stage]}</span>
        </div>
        <div className="profile-metrics">
          <div className="profile-metric"><span>参赛</span><strong>{player.tournamentParticipations ?? 0}</strong></div>
          <div className="profile-metric gold"><span>夺冠</span><strong>{player.tournamentChampionships ?? 0}</strong></div>
          <div className="profile-metric"><span>A/B/C/S</span><strong>{[
            player.tierChampionships?.a ?? 0,
            player.tierChampionships?.b ?? 0,
            player.tierChampionships?.c ?? 0,
            player.tierChampionships?.s ?? 0,
          ].join('/')}</strong></div>
        </div>
      </div>

      <div className="profile-card">
        <div className="profile-card-head">
          <span className="profile-card-title">特质与标签</span>
        </div>
        {playerTraits.length > 0 && (
          <div className="profile-chip-group">
            {playerTraits.slice(0, 6).map((trait) => (
              <TagChip key={trait.id} label={trait.name} />
            ))}
          </div>
        )}
        <div className="profile-chip-group">
          {grouped.status.slice(0, 4).map((tag) => <TagChip key={tag} label={formatTag(tag)} tone="gold" />)}
          {grouped.risk.slice(0, 3).map((tag) => <TagChip key={tag} label={formatTag(tag)} tone="red" />)}
          {grouped.cooldown.slice(0, 3).map((tag) => <TagChip key={tag} label={formatTag(tag)} tone="faint" />)}
          {grouped.other.slice(0, 4).map((tag) => <TagChip key={tag} label={formatTag(tag)} />)}
        </div>
      </div>

      <SeasonGoalCard goal={insight?.seasonGoal} />

      {milestone && (
        <div className="profile-card">
          <div className="profile-card-head">
            <span className="profile-card-title">下一目标</span>
            <span className="profile-card-subtitle">{milestone.status === 'ready' ? '已满足' : '推进中'}</span>
          </div>
          <div className="profile-copy">{milestone.title}</div>
          <div className="profile-hint">{milestone.progressText}</div>
          {milestone.nextStep && <div className="profile-hint subtle">{milestone.nextStep}</div>}
        </div>
      )}

      <div className="profile-card">
        <div className="profile-card-head">
          <span className="profile-card-title">风险预警</span>
        </div>
        {!pendingDeparture && player.consecutiveLosses < 2 && !risks.length && (
          <div className="profile-hint">暂无风险提示</div>
        )}
        {risks.map((risk) => (
          <div className={`profile-alert ${risk.severity}`} key={risk.id}>
            <div className="profile-alert-title">{risk.title}</div>
            <div className="profile-hint">{risk.reason}</div>
            <div className="profile-hint subtle">{risk.suggestedMitigation}</div>
          </div>
        ))}
        {pendingDeparture && <PendingDepartureAlert player={player} />}
        {player.consecutiveLosses >= 2 && (
          <div className="profile-alert danger">
            <div className="profile-alert-title">连续失利警告</div>
            <div className="profile-hint">已连续失利 {player.consecutiveLosses} 场</div>
          </div>
        )}
      </div>
    </section>
  );
}
