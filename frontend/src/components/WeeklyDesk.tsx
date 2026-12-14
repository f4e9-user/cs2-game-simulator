'use client';

import type { CareerInsight, Player } from '@/lib/types';
import { AMATEUR_WEEKLY, AMATEUR_REASONS, amateurBoard } from '../../../shared/amateur';
import { formatMoney, localizeMoney } from '@/lib/format';
import { offerLockedByEntry, pendingApplicationText, TEAM_STATUS_LABELS } from '@/lib/clubApplication';
import { managementView } from '../../../shared/management';
import { GOALS } from '../../../shared/careerLife';
import { dateAt, dateLabel, planDays, playerDate, roundDate, shortDate, weekday } from '../../../shared/calendar';
import { ladderStatus } from '../../../shared/ladder';
import { signupTiming } from './scheduleCalendar';
import { DevelopmentNotice } from './DevelopmentPanel';
import { PressDecision, type CareerControls } from './CareerLife';
import type { ActionMeta } from '@/lib/trainingPlan';
import styles from './WeeklyDesk.module.css';

export type ActionMode = ActionMeta['category'] | 'team';
export type DeskTab = 'event' | 'team' | 'shop' | 'schedule' | 'development' | 'news';
interface Props {
  sessionId: string;
  controls: CareerControls;
  insight: CareerInsight | null;
  open: (tab: DeskTab) => void;
  actions: (mode: ActionMode) => void;
  advance: () => void;
  advanceOne: () => void;
  news?: string;
}

function priority(p: Player, insight: CareerInsight | null, open: Props['open'], actions: Props['actions'], sessionId: string) {
  const office = managementView(p);
  const promise = p.director?.promise;
  const risk = insight?.risks.find(r => r.severity !== 'info');
  const team = () => open('team');
  const recovery = () => actions('recovery');
  const deadline = p.pendingFamilyCrisis;
  const matchWeek = p.pendingMatch?.resolveYear === p.year && p.pendingMatch.resolveWeek === p.week;
  if (deadline) return { title: '家中急需用钱', detail: '距付款还有 ' + Math.max(0, deadline.deadlineRound - p.round) + ' 周，查看资金和贷款。', go: () => open('shop') };
  if (office.offers.length) return { title: '确认合同条款', detail: '比较底薪和奖金。本周不改选，将沿用' + office.contract?.label + '。', go: team };
  if (matchWeek) return { title: '准备出战', detail: '查看抽签、对手与赛前状态，进入赛事后再做选择。', go: () => open('schedule') };
  const notice = p.amateur?.notice;
  if (notice && !notice.leaving) {
    const member = p.amateur?.members.find(m => m.id === notice.memberId);
    return { title: (member?.name ?? '队友') + ' 想离队 · ' + AMATEUR_REASONS[notice.reason],
      detail: roundDate(notice.dueRound, true, p) + ' 前答复。去战队查看留言，决定是否挽留。', go: team };
  }
  if (p.amateur?.vacancy) return {
    title: p.amateur.name + ' · 还差一人', detail: p.amateur.vacancy.name + ' 已离队。去战队补齐阵容，队费还剩 ' + formatMoney(p.amateur.funds) + '。', go: team,
  };
  if (p.amateur && !p.amateur.backer && p.amateur.funds <= AMATEUR_WEEKLY * 2) return {
    title: p.amateur.name + ' · 队费告急', detail: '只剩 ' + formatMoney(p.amateur.funds) + '。尽快补款或找资助，避免被迫退赛、解散。', go: team,
  };
  if (p.restRounds > 0) return { title: '还需休养 ' + p.restRounds + ' 周', detail: '查看个人状态和长期康复计划。', go: () => open('shop') };
  if (office.rotation) return { title: '轮换中 · ' + Math.max(0, office.rotation.untilRound - p.round) + ' 周后复评',
    detail: '训练赛 ' + office.rotation.scrims + '/2，也可观赛、自由训练、度假或试训。', go: team };
  if (promise && p.team?.clubId === promise.clubId) return {
    title: '与 ' + promise.personName + ' 的约定',
    detail: '还剩 ' + Math.max(0, promise.dueRound - p.round) + ' 周，在团队行动中和对方加练一次。',
    go: () => actions('team'),
  };
  if (p.pendingDeparture?.revealed && !p.pendingDeparture.retentionAttempted) return { title: '队友可能离队', detail: '在团队行动中尝试挽留，预留 35 AP。', go: () => actions('team') };
  if (p.management?.reviewPending || (p.management?.watchSince != null && p.team)) return {
    title: '管理层正在考察阵容', detail: p.management.reviewPending ?? '赛季目标未达成，查看队员表现与首发评估。', go: team,
  };
  if (risk) return {
    title: risk.title, detail: localizeMoney(risk.suggestedMitigation || risk.reason),
    go: risk.id === 'low-money' ? () => actions('income') : risk.id === 'low-team-trust' ? team : recovery,
  };
  const application = pendingApplicationText(p);
  if (application) return { title: '等待战队回复', detail: application, go: team };
  if (p.amateur) return {
    title: p.amateur.name + ' · ' + p.amateur.wins + ' 胜', detail: '队费 ' + formatMoney(p.amateur.funds) + ' · ' + (p.amateur.backer ? p.amateur.backer.name + ' 正在资助' : '查看队伍开销与资助条件。'), go: team,
  };
  if (p.amateurScout) return {
    title: '保持训练节奏', detail: '离开原队后，球探仍会复看你的比赛。可以照常训练，等消息期间不用重新组队。', go: () => actions('growth'),
  };
  const invite = !p.team && amateurBoard(sessionId, p).invite;
  if (invite && p.amateurLeftRound !== p.round) return {
    title: invite.name + ' 发来组队邀请', detail: '还差一名 ' + invite.role + '。看看这四位队友，也可以自己组队。', go: team,
  };
  if (!p.team && p.stage === 'rookie' && p.ladder) return { title: `个人天梯 · ${p.ladder.elo} 分`, detail: ladderStatus(p), go: () => actions('growth') };
  if (!p.team && p.stage === 'rookie') return { title: '组队或申请青训', detail: '组五人队参加公开赛，或在转会市场投递青训简历。', go: team };
  const goal = p.life?.goal;
  if (goal?.season === p.year) return { title: GOALS[goal.id].label, detail: goal.complete ? '本季目标已达成' : goal.description, go: () => open('development') };
  if (p.team && insight?.seasonGoal) return { title: insight.seasonGoal.label, detail: insight.seasonGoal.headline, go: team };
  return { title: '选择本季目标', detail: '看看这一季想为自己争取什么。', go: () => open('development') };
}

export function WeeklyDesk({ sessionId, controls, insight, open, actions, advance, advanceOne, news }: Props) {
  const { player: p, enabled } = controls;
  const { pendingOffer, amateurScout: scout } = p;
  const match = p.pendingMatch;
  const matchWeek = match?.resolveYear === p.year && match.resolveWeek === p.week;
  const next = insight?.calendarBlocks.find(b => b.kind === 'opportunity' && (b.action === 'preregister' || b.action === 'signup' || b.status === '需组建五人队'));
  const focus = priority(p, insight, open, actions, sessionId);
  const urgent = !!(p.amateur?.vacancy || p.amateur?.notice) || insight?.risks.some(r => r.severity === 'danger') ||
    !!(p.amateur && !p.amateur.backer && p.amateur.funds <= AMATEUR_WEEKLY * 2);
  const needRest = p.volatile.fatigue >= 70 || p.stress >= 65 || p.tags.some(t => t.startsWith('injury-'));
  const resting = p.restRounds > 0;
  const canAct = !resting && !matchWeek && p.actionPoints >= 15;
  const first = p.round === 0 && !p.currentWeekRoutineActions?.length;
  const day = p.day ?? 1;
  const end = planDays(p.year, p.week);
  const title = matchWeek ? '准备比赛' : resting ? '把身体养好' : !canAct ? '本周安排就绪'
    : p.management?.rotation ? '为重返首发做准备' : needRest ? '先留些时间恢复' : '这周怎么安排？';
  const explanation = matchWeek ? resting ? '有伤在身，进入赛事后选择应对方式。' : '日常行动暂停，进入赛事决定临场策略。'
    : resting ? '训练暂停。进入本周事件，选择恢复方式。'
    : !canAct ? '剩余行动点不足以继续日常训练，可以进入本周事件。'
    : p.management?.rotation ? '打开战队安排训练赛、观赛或度假。日常训练也照常开放。'
    : needRest ? '疲劳或压力偏高，安排休息或冥想，降低训练风险。'
    : first ? '先试一次打天梯，再做系统训练。每项行动会消耗行动点（AP），剩余点数不带到下周。'
    : '可以自由训练、恢复或兼职。进入事件后，本周剩余行动点会清零。';
  const goal = p.life?.goal;
  const spotlight = p.life?.spotlight;
  const seat = p.team ? p.team.tag + ' · ' + TEAM_STATUS_LABELS[p.team.teamStatus ?? 'starter'] : p.amateur ? p.amateur.name + ' · 业余队' : '自由选手';
  const guidance = insight?.recommendations?.[0];
  return <div className={styles.desk}>
    <section className={styles.focus}>
      <div className={styles.kicker}>
        <span>{playerDate(p)} · {weekday(p.year, p.week, day)}</span>
        <span>{seat}</span>
      </div>
      <h2>{title}</h2>
      <p>{explanation}</p>
      <ol className={styles.days} aria-label="本次计划的日期" style={{ gridTemplateColumns: `repeat(${end},minmax(0,1fr))` }}>
        {Array.from({length: end}, (_, i) => {
          const d = i + 1;
          const fixture = matchWeek && match.resolveDay === d;
          const signup = insight?.calendarBlocks.some(b => b.year === p.year && b.week === p.week && b.kind === 'opportunity' && b.day === d && b.tone === 'available');
          return <li key={d} aria-current={d === day ? 'date' : undefined} data-past={d < day}
            title={dateLabel(p.year, p.week, d)}>
            <span>{weekday(p.year, p.week, d)}</span>
            <b>{dateAt(p.year,p.week,d).getUTCDate()}</b>
            <small>{fixture ? '比赛' : signup ? '报名' : d > 7 ? '休赛' : d === day ? '今天' : ''}</small>
          </li>;
        })}
      </ol>
      <div className={styles.buttons}>
        {canAct && <button type="button" className="ghost-button mob-only" disabled={!enabled}
          onClick={() => actions(needRest ? 'recovery' : 'growth')}>安排行动 · {p.actionPoints} AP</button>}
        {!matchWeek && day < end && <button className="ghost-button" type="button" disabled={!enabled} onClick={advanceOne}>推进一天</button>}
        <button className="primary-button" type="button" disabled={!enabled} onClick={advance}>
          {matchWeek ? '前往比赛' : day < end ? '快进至 ' + shortDate(p.year, p.week, end) : '处理今天的事件'} →
        </button>
      </div>
    </section>
    {spotlight && spotlight.until > p.round && <PressDecision controls={controls}/>}
    {pendingOffer && (offerLockedByEntry(p) || (resting && pendingOffer.amateurInvite)) &&
      <button type="button" className={styles.row} onClick={() => open('team')}>
        <span>{pendingOffer.amateurInvite ? '带薪试训' : '签约邀请'}</span>
        <b>{pendingOffer.clubName} 给你发来邀请，{match ? '打完本届比赛' : '休养结束'}后再答复。</b><span>→</span>
      </button>}
    {!pendingOffer && scout && <button type="button" className={styles.row} onClick={() => open('team')}>
      <span>球探私信</span><b>{scout.name} 正在复看你的公开赛录像。查看考察进展</b><span>→</span>
    </button>}
    <div className={styles.links}>
      <button type="button" onClick={() => open('schedule')}>
        <span>近期比赛　→</span>
        <b>{match?.displayName ?? match?.name ?? next?.title ?? '查看赛程'}</b>
        <small>{match ? dateLabel(match.resolveYear, match.resolveWeek, match.resolveDay) +
          (match.opponent ? '　对阵 ' + match.opponent.name : ' · 已报名') :
          next ? next.status + ' · ' + signupTiming(next.year, next.week, next.day, next.firstDay) : '查看参赛资格、报名时间和对手'}</small>
        {match?.rivalry && <small className={styles.rivalry}>{match.rivalry}</small>}
      </button>
      <button type="button" onClick={focus.go} disabled={!enabled} data-urgent={urgent}>
        <span>本周重点　→</span>
        <b>{focus.title}</b>
        <small>{focus.detail}</small>
      </button>
    </div>
    {!!p.life?.pressNote && !spotlight && <button type="button" className={styles.row} onClick={() => open('news')}>
      <span>舆论</span><b>{p.life.pressNote}</b><span>→</span>
    </button>}
    <DevelopmentNotice player={p} open={() => open('development')}/>
    {(p.round > 0 || p.team || !!goal) && focus.title !== '选择本季目标' &&
      (!goal || focus.title !== GOALS[goal.id].label) && <button className={styles.row} type="button" onClick={() => open('development')}>
      <span>人生目标</span>
      <b>{goal?.season === p.year ? GOALS[goal.id].label + '　' + (goal.complete ? '已达成' : goal.progress + ' / ' + goal.target) : '为自己选一个赛季目标'}</b>
      <span>→</span>
    </button>}
    {news && <button className={styles.row} type="button" onClick={() => open('news')}>
      <span>赛场动态</span><b>{news}</b><span>→</span>
    </button>}
    {guidance && <details className={styles.advice}>
      <summary>查看本周建议</summary>
      <b>{guidance.title}</b>
      <p>{localizeMoney(guidance.reason)} {localizeMoney(guidance.expectedBenefit)}</p>
      {guidance.tradeoff && <p>{localizeMoney(guidance.tradeoff)}</p>}
    </details>}
  </div>;
}
