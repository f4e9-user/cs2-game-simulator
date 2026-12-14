'use client';

import { calendarYear, roundDate } from '../../../shared/calendar';
import { useState } from 'react';
import { GOALS, lifeMenu, type LifeOption } from '../../../shared/careerLife';
import { childhoodWish, wishStatus, type Fandom } from '../../../shared/lifeStory';
import type { CareerCommand } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import type { Player } from '@/lib/types';
import styles from './CareerPanels.module.css';

export interface CareerControls {
  player: Player;
  enabled: boolean;
  send: (body: CareerCommand) => Promise<boolean>;
}

function Options({ controls, options }: { controls: CareerControls; options: LifeOption[] }) {
  const [selected, select] = useState('');
  const [confirming, confirm] = useState('');
  const current = options.find(o => o.command.id === selected) ?? options[0];
  if (!current) return null;
  const { command, label, detail, disabled, cost, ap } = current;
  const key = JSON.stringify(command);
  const warning = current.confirm || (cost ? '确定支付 ' + formatMoney(cost) + ' 吗？'
    : current.group === 'goal' ? '本季只能选一次，确定把「' + label + '」设为目标吗？' : '');
  const apply = async () => {
    if (warning && confirming !== key) {
      confirm(key);
      return;
    }
    confirm('');
    await controls.send({ domain: 'life', command });
  };
  return <div className={styles.item}>
    {options.length > 1 ? <select aria-label={{ goal: '选择人生目标', project: '选择事业项目', press: '选择回应方式', role: '选择补位' }[current.group]}
      value={command.id} onChange={e => { select(e.target.value); confirm(''); }}>
      {options.map(o => <option key={o.command.id} value={o.command.id}>
        {o.label}{o.cost ? ' · ' + formatMoney(o.cost) : ''}{o.ap ? ' · ' + o.ap + ' AP' : ''}
      </option>)}
    </select> : <strong>{label}</strong>}
    <p>{detail}</p>
    {confirming === key && <p className={styles.warning}>{warning}</p>}
    <div className={styles.row}>
      <span>{[ap && ap + ' AP', cost && formatMoney(cost)].filter(Boolean).join(' · ') || (current.group === 'goal' ? '本季有效' : '无需行动点')}</span>
      <div>
        {confirming === key && <button className="ghost-button" type="button" onClick={() => confirm('')}>取消</button>}{' '}
        <button className={confirming === key ? 'primary-button' : 'ghost-button'} type="button"
          disabled={!controls.enabled || !!disabled} onClick={() => void apply()}>
          {disabled || (confirming === key ? '确认' : current.group === 'goal' ? '设为目标' : label)}
        </button>
      </div>
    </div>
  </div>;
}

export function PressDecision({ controls }: { controls: CareerControls }) {
  const { player } = controls;
  const life = player.life;
  const spotlight = life?.spotlight;
  if (!spotlight || spotlight.until <= player.round) return null;
  return <section className={styles.block + ' ' + styles.attention}>
    <div className={styles.row}>
      <h3>{spotlight.title}</h3>
      <span>请在 {roundDate(spotlight.until, true, player)} 前回应</span>
    </div>
    <p>{spotlight.story}</p>
    <Options options={lifeMenu(player).filter(o => o.group === 'press')} controls={controls}/>
  </section>;
}

export function RoleChoice({ controls }: { controls: CareerControls }) {
  const options = lifeMenu(controls.player).filter(o => o.group === 'role');
  return options.length ? <section className={styles.block}>
    <h3>队内位置空缺</h3>
    <Options options={options} controls={controls}/>
  </section> : null;
}

function wishHint(fan: Fandom, player: Player) {
  if (fan.progress.some(p => ['debut', 'teammate', 'closed', 'retired', 'leftPro'].includes(p.moment))) {
    return fan.progress.at(-1)?.description;
  }
  if (fan.kind === 'idol') {
    if (player.roster?.some(t => t.id === fan.playerId)) return '你们已经同队。一起报名并完成一场正式比赛就能圆梦。';
    if (fan.idolClub === null) return `${fan.playerName} 目前是自由选手，留意转会窗口的签约消息。`;
    return `${fan.playerName} 目前效力于 ${fan.idolClub?.clubName ?? fan.clubName}。偶像转会后，心愿会跟着选手走。`;
  }
  if ((player.team?.orgId ?? player.team?.clubId) === fan.clubId) return '你已加入主队。代表球队完成一场正式比赛就能圆梦。';
  if (fan.progress.some(p => p.moment === 'academyDebut')) return '你已拿到青训推荐。主队面试加成 +1，仍受总加成上限和招募门槛限制。';
  if (fan.progress.some(p => p.moment === 'academyClosed')) return '直属青训已解散。达到招募门槛后，仍可直接申请主队。';
  return `可在转会市场查找直属青训「${fan.academyName}」。代表这支青训队完成正赛可获主队面试推荐，也可以直接申请主队。`;
}

export function LifeGoal({ controls }: { controls: CareerControls }) {
  const { player } = controls;
  const fan = player.lifeStory?.fandom;
  const life = player.life;
  const goal = life?.goal;
  const active = goal?.season === player.year;
  const options = lifeMenu(player);
  return <div className={styles.group}>
    <section className={styles.block}>
      <div className={styles.row}>
        <h3>人生目标{active && ' · ' + GOALS[goal.id].label}</h3>
        <span>{active ? goal.complete ? '已达成' : goal.progress + ' / ' + goal.target : calendarYear(player.year) + ' 年'}</span>
      </div>
      {active ? <>
        <p>{goal.description}</p>
        <progress aria-label="目标进度" max={goal.target} value={Math.min(goal.target, Math.max(0, goal.progress))}/>
        <Options controls={controls} options={options.filter(o => o.command.id === 'guide')}/>
      </> : <>
        {goal && <p>上一季 · {GOALS[goal.id].label}　{goal.complete ? '已达成' : goal.progress + ' / ' + goal.target}</p>}
        <Options controls={controls} options={options.filter(o => o.group === 'goal')}/>
      </>}
    </section>
    {fan && <section className={styles.block}>
      <div className={styles.row}>
        <h3>童年心愿</h3>
        <span>{wishStatus(fan)}</span>
      </div>
      <p className={styles.highlight}>{childhoodWish(fan)}</p>
      <p>{wishHint(fan, player)}</p>
    </section>}
    {life?.scar && <section className={styles.block + ' ' + styles.attention}>
      <h3>{life.scar.title}</h3><p>{life.scar.detail}</p>
    </section>}
  </div>;
}

export function Projects({ controls }: { controls: CareerControls }) {
  const { player } = controls;
  const life = player.life;
  const options = lifeMenu(player).filter(o => o.group === 'project' && o.command.id !== 'guide')
    .sort((a, b) => Number(a.command.id === 'buyout') - Number(b.command.id === 'buyout') ||
      Number(!!a.disabled) - Number(!!b.disabled));
  const active = [
    life?.base && '私人训练基地',
    life?.familyHome && '家人住房',
    ...([['海外驻训', life?.overseasUntil], ['私人分析团队', life?.staffUntil], ['长期身心康复', life?.rehabUntil],
      ['个人品牌', life?.brandStart != null ? life.brandStart + 48 : undefined]] as const)
      .map(([name, until]) => until && until > player.round ? name + ' · 至 ' + roundDate(until, true, player) : ''),
  ].filter(Boolean);
  return <section className={styles.block}>
    <div className={styles.row}><h3>事业与家庭</h3><span>可用现金 {formatMoney(player.stats.money)}</span></div>
    {active.length > 0 && <p className={styles.highlight}>{active.join('　/　')}</p>}
    {life?.notice && <p role="status">{life.notice}</p>}
    {options.length ? <Options options={options} controls={controls}/> :
      <p>{!active.length ? '成为职业选手或现金达到 ' + formatMoney(150) + ' 后，可以考虑长期项目。' : '暂时没有其他可安排的项目。'}</p>}
  </section>;
}

export function CareerMemories({ player, includeLegacy = true }: { player: Player; includeLegacy?: boolean }) {
  const memories = player.director?.memories ?? [];
  const personal = [...(includeLegacy ? player.life?.legacy ?? [] : []), ...(player.life?.memories ?? [])];
  const text = [...new Set(personal)];
  if (!memories.length && !text.length && !player.life?.pressNote) return null;
  return <details className={styles.block}>
    <summary>生涯记忆 · 重要比赛、约定与人生选择</summary>
    {player.life?.pressNote && <p>{player.life.pressNote}</p>}
    {memories.map(m => <div key={m.id} className={styles.item}>
      <span className={styles.comment}>{m.round === 0 ? '儿时' :
        roundDate(m.round, false, player)}</span>
      <div>{m.text}</div>
    </div>)}
    {text.map(note => <div key={note} className={styles.item}>{note}</div>)}
  </details>;
}

export function WorldDecisions({ player }: { player: Player }) {
  const rows = player.director?.decisions ?? [];
  if (!rows.length) return null;
  return <details className={styles.block}>
    <summary>俱乐部动向 · {rows[0]!.title}</summary>
    {rows.map(row => <div key={row.id} className={styles.item}>
      <div className={styles.row}>
        <b>{row.title}</b>
        <span>{row.source === 'qwen' ? 'AI 决策' : '模拟决策'}</span>
      </div>
      <p>{row.text}</p>
    </div>)}
  </details>;
}
