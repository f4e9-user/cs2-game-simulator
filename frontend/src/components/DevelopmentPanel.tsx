'use client';

import { calendarYear, dateLabel, planDays, roundDate, seasonStart } from '../../../shared/calendar';
import { contractRunway } from '../../../shared/economy';
import { childhoodSummary, childhoodWish, replayName, wishStatus } from '../../../shared/lifeStory';
import { formatMoney } from '@/lib/format';
import { useState } from 'react';
import { api } from '@/lib/api';
import type { Player } from '@/lib/types';
import { PLANS, SPECIALTIES, STAFF, type CareerPlan, type DevelopmentCommand, type DevelopmentReview, type Specialty, type StaffRole } from '../../../shared/development';
import styles from './DevelopmentPanel.module.css';

function passionLabel(passion: number) {
  return passion >= 65 ? '满腔热情' : passion >= 40 ? '认真尝试' : '仍在探索';
}

function Report({ review }: { review: DevelopmentReview }) {
  return <article className={styles.report}>
    <div className={styles.eyebrow}>{dateLabel(review.season, review.week, planDays(review.season, review.week))}　·　{passionLabel(review.passion)}</div>
    <h3>{review.title}</h3>
    <p>{review.observation}</p>
    <p className={styles.advice}>{review.advice}</p>
    {review.decision && <strong>下一季选择了「{PLANS[review.decision].name}」</strong>}
  </article>;
}

export function LifeArchive({ player, includeLatest = true }: { player: Player; includeLatest?: boolean }) {
  const story = player.lifeStory;
  const d = player.development;
  if (!story || !d) return null;
  const notes = (includeLatest ? d.reviews : d.reviews.slice(0, -1)).slice().reverse();
  const fan = story.fandom;
  return <div className={styles.archive}>
    {fan && <details>
      <summary>童年心愿 · {fan.kind === 'idol' ? fan.playerName : fan.clubName} · {wishStatus(fan, includeLatest)}</summary>
      <p>10 岁 · 看完 {replayName(fan)}录像，你想{childhoodWish(fan)}。</p>
      {fan.progress.map(({ moment, year, week, day, description }) => <div className={styles.memory} key={moment}>
        <span>{dateLabel(year, week, day)}</span><div>{description}</div>
      </div>)}
    </details>}
    {!!notes.length && <details>
      <summary>成长记录 · {notes.length} 次反馈</summary>
      {notes.map(review => <Report key={review.season + '-' + review.week} review={review} />)}
    </details>}
    <details>
      <summary>来时的路 · {story.birthplace}</summary>
      <p>{childhoodSummary(story)}</p>
      {story.milestones.map(m => <div className={styles.memory} key={m.age + m.title}>
        <span>{m.age === 0 ? '出生' : m.age + ' 岁'}</span><div><b>{m.title}</b><p>{m.description}</p></div>
      </div>)}
      {d.memories.map(m => <p key={m}>{m}</p>)}
    </details>
  </div>;
}

export function DevelopmentNotice({ player, open }: { player: Player; open: () => void }) {
  const note = player.development?.reviews.at(-1);
  if (!note) return null;
  const elapsed = player.round - (seasonStart(note.season, player) + note.week);
  if (elapsed >= (note.kind === 'annual' ? 4 : 2) || note.decision) return null;
  return <button type="button" className={styles.notice} onClick={open}>
    <b>{note.title}　→</b><span>{note.advice}</span>
  </button>;
}

interface Props {
  player: Player;
  sessionId: string;
  token?: string;
  enabled: boolean;
  setLoading: (busy: boolean) => void;
  onUpdate: (p: Player) => void;
}
export function DevelopmentPanel({ player, sessionId, token, enabled, setLoading, onUpdate }: Props) {
  const [feedback, setFeedback] = useState('');
  const [role, setRole] = useState<StaffRole>('coach');
  const [term, setTerm] = useState<4|12|48>(4);
  const weeks = player.stage === 'pro' ? term : 4;
  const d = player.development;
  const story = player.lifeStory;
  if (!d || !story) return null;
  const latest = d.reviews.at(-1);
  const annual = d.reviews.find(r => r.season === player.year - 1 && r.kind === 'annual');
  const matchWeek = player.pendingMatch?.resolveYear === player.year && player.pendingMatch.resolveWeek === player.week;
  const drillLocked = player.restRounds > 0 ? '休养中' : matchWeek ? '本周有正式比赛'
    : d.lastDrill === player.round ? '本周已加练' : player.actionPoints < 30 ? '行动点不足' : '';
  const selected = STAFF[role];
  const contractCost = selected.cost * (weeks / 4);
  const staff = [d.staff,d.assistant].filter((s):s is NonNullable<typeof s> => !!s);
  const hired = staff.some(s=>s.role===role);
  const act = async (command: DevelopmentCommand) => {
    if (!enabled) return;
    setLoading(true);
    setFeedback('');
    try {
      const response = await api.develop(sessionId, command, token);
      onUpdate(response.player);
      setFeedback(command.type === 'drill' ? `${SPECIALTIES[command.skill].name}加练完成，疲劳 +8。`
        : command.type === 'plan' ? '本季计划已确定。' : `已签约${weeks === 4 ? '四' : weeks}周，期满后不自动续费。`);
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : '操作未完成，请稍后再试。');
    } finally {
      setLoading(false);
    }
  };
  return <div className={styles.root}>
    <header>
      <div className={styles.eyebrow}>{player.age} 岁　/　{story.birthplace}　/　{player.team?.name ?? player.amateur?.name ?? '自由人'}</div>
      <h2>成长档案</h2>
      <div className={styles.facts}>
        <span>热爱 <b>{passionLabel(d.passion)}</b></span>
        <span>正式对阵 <b>{d.careerMatches} 场</b></span>
        <span>Major <b>{d.majorMatches} 场</b></span>
        <span>外语 <b>{d.english >= 75 ? '流利' : d.english >= 50 ? '可以交流' : '基础'}</b></span>
      </div>
      {player.age >= 29 && <p>预计还能打 {Math.max(1, d.lastSeason - player.year + 1)} 季，具体取决于上场次数、身体状态和热爱。</p>}
    </header>
    {latest ? <Report review={latest} /> : <div className={styles.report}>
      <h3>第一次评估</h3>
      <p>先试试两种不同的基础训练，找机会参加公开赛。首场正式对阵后会收到反馈。即使还没参赛，{roundDate(4, true, player)} 也会收到第一份评估。</p>
      <p className={styles.advice}>成长速度因人而异。疲劳和压力过高时，先休息再练会更有效。</p>
    </div>}
    {annual && !annual.decision && <section>
      <h3>{calendarYear(player.year)} 年，给自己定个方向</h3>
      <p>本季只能确定一次。也可以暂时不选，照常比赛。</p>
      <div className={styles.options}>
        {(Object.keys(PLANS) as CareerPlan[]).map(plan => <button type="button" key={plan} disabled={!enabled}
          onClick={() => act({ type: 'plan', plan, season: annual.season })}>
          <b>{PLANS[plan].name}</b><span>{PLANS[plan].detail}</span>
        </button>)}
      </div>
    </section>}
    {d.plan && <p>本季计划 · {PLANS[d.plan].name}　{PLANS[d.plan].detail}</p>}
    <section>
      <div className={styles.row}><h3>专项加练</h3><strong>{drillLocked || `剩余 ${player.actionPoints} AP`}</strong></div>
      <p>每周一次，消耗 30 AP、增加 8 点疲劳。实战也能积累熟练度，每四周自然回落 1 点。</p>
      <div className={styles.grid}>
        {(Object.keys(SPECIALTIES) as Specialty[]).map(skill => <button type="button" key={skill}
          aria-label={'加练' + SPECIALTIES[skill].name} disabled={!enabled || !!drillLocked || d.form[skill] >= 100}
          onClick={() => act({ type: 'drill', skill })}>
          <div className={styles.row}><b>{SPECIALTIES[skill].name}</b><strong>{d.form[skill]} / 100</strong></div>
          <div className={styles.track}><i style={{ width: d.form[skill] + '%' }} /></div>
          <span>{SPECIALTIES[skill].detail}</span>
        </button>)}
      </div>
    </section>
    <section>
      <h3>个人团队</h3>
      {annual && !d.plan && <p>{contractRunway(player)}</p>}
      {(player.economy?.campUntil ?? 0) > player.round && <p>跨赛区集训至 {roundDate(player.economy!.campUntil!, true, player)} · 基础训练收益 +12% · 每周外语 +1</p>}
      {staff.map(s=><p key={s.role}>{STAFF[s.role].name} · 聘期至 {roundDate(s.untilRound, true, player)}　{STAFF[s.role].detail}</p>)}
      {staff.length < (player.stage==='pro'?2:1) && <>
        {player.stage === 'pro' && <label>合同期限　
          <select value={term} onChange={e=>setTerm(Number(e.target.value) as 4|12|48)}>
            <option value={4}>4 周</option><option value={12}>12 周</option><option value={48}>48 周</option>
          </select>
          <p>按四周单价预付，期满不自动扣款。退役前未用完的服务不退费。</p>
        </label>}
        <div className={styles.hire}>
          <select aria-label="选择团队成员" value={role} onChange={e => setRole(e.target.value as StaffRole)}>
            {(Object.keys(STAFF) as StaffRole[]).map(key => <option key={key} value={key} disabled={staff.some(s=>s.role===key)}>{STAFF[key].name} · {formatMoney(STAFF[key].cost)}</option>)}
          </select>
          <button type="button" className="ghost-button" disabled={!enabled || hired || player.stats.money < contractCost}
            onClick={() => act({ type: 'hire', role, weeks })}>{hired ? '已聘用' : player.stats.money < contractCost ? '资金不足' : `签约 ${weeks} 周 · ${formatMoney(contractCost)}`}</button>
        </div>
        <p>{selected.detail} 职业阶段可聘请两个不同岗位，期满不自动续费。</p>
      </>}
    </section>
    <LifeArchive player={player} includeLatest={false} />
    {!enabled && <p>行动阶段可以安排培养计划。</p>}
    {feedback && <div className={styles.feedback} role="status">{feedback}</div>}
  </div>;
}
