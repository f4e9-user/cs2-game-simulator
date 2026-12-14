'use client';

import { useEffect, useRef, useState } from 'react';
import type { Player, TeammateRole, WorldPlayer } from '@/lib/types';
import { amateurRoleLabel as roleLabel, amateurSample } from '@/lib/clubApplication';
import { useGameStore } from '@/store/gameStore';
import { formatMoney } from '@/lib/format';
import {
  AMATEUR_AP, AMATEUR_BACKERS, AMATEUR_DUES, AMATEUR_ROLES, AMATEUR_WEEKLY,
  AMATEUR_REASONS, AMATEUR_RECRUIT_AP, AMATEUR_RELIEF, AMATEUR_TALK_AP,
  amateurBlock, amateurBoard, amateurLife, amateurRecruits, contributors, type AmateurCommand, type AmateurSquad,
} from '../../../shared/amateur';
import { roundDate } from '../../../shared/calendar';
import { canWithdrawTournament } from '../../../shared/tournamentWithdrawal';
import styles from './AmateurPanel.module.css';

export type SubmitAmateur = (command: AmateurCommand) => Promise<void>;

interface PanelProps {
  sessionId: string;
  player: Player;
  enabled: boolean;
  submit: SubmitAmateur;
  openSchedule?: () => void;
}

function ScoutContact({ player, canWithdraw }: { player: Player; canWithdraw: boolean }) {
  const { amateurScout: scout, pendingOffer: offer, amateurScoutNote: note } = player;
  if (offer) {
    const trial = offer.amateurInvite;
    if (!player.pendingMatch && !player.restRounds) return null;
    return <section className={styles.card} aria-label="我的入队邀请">
      <b className={styles.paid}>{offer.clubName} · {trial ? '邀请你带薪试训' : '入队邀请'}</b>
      {trial && <>
        <p>考察表现 · {amateurSample(trial)}</p>
        <small>随一队试训 8 周 · 月薪 {formatMoney(offer.monthlySalary)} · 需竞争首发</small>
      </>}
      <p>{player.pendingMatch
        ? '报名阵容已锁定。打完本届比赛' + (canWithdraw ? '或退赛' : '') + '后再答复邀请。'
        : '休养结束后再答复邀请。'}</p>
    </section>;
  }
  if (!scout) return note && <p role="status">{note}</p>;
  return <section className={styles.card} aria-label="我的公开赛考察">
    <div className={styles.line}>
      <b className={styles.paid}>{scout.name} · 球探私信</b>
      <small>{player.restRounds > 0 ? '休养结束后再等回复' : scout.reviewRound > player.round
        ? '预计 ' + roundDate(scout.reviewRound + 1, false, player) + ' 有消息' : '等待教练组反馈'}</small>
    </div>
    <p>考察表现 · {amateurSample(scout)}</p>
    <p>你在 {scout.tournamentName} 引起了关注。分析师正在复看你代表「{scout.teamName}」参赛的录像。{scout.squadId !== player.amateur?.id && '离开原队不影响考察。'}不用额外报名。</p>
    <small className={styles.warning}>现在投递入队简历会结束这次考察。</small>
  </section>;
}

function Member({ member, team }: { member: WorldPlayer; team?: AmateurSquad }) {
  const life = amateurLife(member, team);
  const student = life.occupation === 'study';
  const warning = life.financial >= 50 ? '手头紧' : life.schedule >= 53 ? student ? '课业紧张' : '排班吃紧' : undefined;
  const s = member.stats;
  return <span className={styles.member}>
    <b>{member.name} · {member.age} 岁</b>
    <span className={styles.life}>{student ? '在读' : '在职'}{warning && <span className={styles.warning}> · {warning}</span>}</span>
    <small>
      <span>枪法 {s.agility}</span><span>战术 {s.intelligence}</span>
      <span>心态 {s.mentality}</span><span>经验 {s.experience}</span>
    </small>
  </span>;
}

function Roster({ player, team }: { player: Player; team: Pick<AmateurSquad, 'role' | 'members'> }) {
  return <div className={styles.roster}>
    <div><span>{roleLabel(team.role)}</span><b>{player.name}（你）</b></div>
    {team.members.map(m => <div key={m.id}><span>{roleLabel(m.role)}</span><Member member={m} team={player.amateur}/></div>)}
  </div>;
}

function Formation({ sessionId, player, enabled, submit }: PanelProps) {
  const { invite, candidates } = amateurBoard(sessionId, player);
  const [showInvite, setShowInvite] = useState(!!invite);
  const [name, setName] = useState('');
  const [role, setRole] = useState<TeammateRole>(player.preferredRole ?? player.activeRole ?? 'Entry');
  const [picks, setPicks] = useState<Partial<Record<TeammateRole, string>>>({});
  const otherRoles = AMATEUR_ROLES.filter(r => r !== role);
  const byRole = (r: TeammateRole) => candidates.filter(m => m.role === r);
  const picked = (r: TeammateRole) => picks[r] ?? byRole(r)[0]!.id;
  const offer = showInvite ? invite : undefined;
  const reason = amateurBlock(player, offer ? 'join' : 'create');
  const ready = enabled && !reason && (!!offer || name.trim().length >= 2);

  return <>
    {player.amateurNote && <p className={styles.warning}>{player.amateurNote}</p>}
    <div className={styles.line}>
      <h3>凑齐五人参加公开赛</h3>
      {invite && <div className={styles.choices} role="group" aria-label="组队方式">
        <button type="button" aria-pressed={!!offer} onClick={() => setShowInvite(true)}>队长邀请</button>
        <button type="button" aria-pressed={!offer} onClick={() => setShowInvite(false)}>自己组队</button>
      </div>}
    </div>
    {!invite && <p>现在就能自己组队。打满 5 局天梯或参加过正式赛事后，也会收到四人队的邀请。</p>}
    {offer ? <>
      <div className={styles.card}>
        <div className={styles.line}><b>{offer.name}</b><small>{roundDate(offer.untilRound, true, player)} 截止</small></div>
        <p>{offer.message.replace(' ' + offer.role, ' ' + roleLabel(offer.role))}</p>
      </div>
      <Roster team={offer} player={player}/>
    </> : <>
      <div className={styles.fields}>
        <label>队名<input value={name} onChange={e => setName(e.target.value)} maxLength={16} placeholder="输入 2–16 个字符" autoComplete="off"/></label>
        <label>我的位置<select value={role} onChange={e => setRole(e.target.value as TeammateRole)}>
          {AMATEUR_ROLES.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
        </select></label>
      </div>
      <b>每个位置选一人</b>
      {otherRoles.map(r => <div key={r} className={styles.pick}>
        <span>{roleLabel(r)}</span>
        <div className={styles.choices} role="group" aria-label={roleLabel(r)}>
          {byRole(r).map(m => <button key={m.id} type="button" aria-pressed={m.id === picked(r)}
            onClick={() => setPicks({ ...picks, [r]: m.id })}><Member member={m}/></button>)}
        </div>
      </div>)}
    </>}
    <div className={styles.card}>
      <b>每人出 {formatMoney(AMATEUR_DUES)}，共筹 {formatMoney(AMATEUR_DUES * 5)}</b>
      <p>每周开销 {formatMoney(AMATEUR_WEEKLY)}。报名费和线下赛差旅另算。没有资助，钱用完就可能散队。奖金五人平分，直接进个人账户。</p>
      <div className={styles.line}>
        <span className={styles.warning}>{reason || (!enabled ? '请在行动阶段组队' : '个人余额 ' + formatMoney(player.stats.money))}</span>
        <button type="button" className="primary-button" disabled={!ready}
          onClick={() => submit(offer ? { round: player.round, action: 'join', inviteId: offer.id }
            : { round: player.round, action: 'create', role, name: name.trim(), memberIds: otherRoles.map(picked) })}>
          {offer ? '接受邀请' : '组建业余队'} · {AMATEUR_AP} AP
        </button>
      </div>
    </div>
  </>;
}

function RosterDecision({ player, team, enabled, submit }: PanelProps & { team: AmateurSquad }) {
  const [chosen, choose] = useState('');
  const base = { round: player.round, squadId: team.id };
  const { vacancy, notice } = team;
  const tickets = Object.values(player.teamQualificationSlots ?? {}).reduce((n, count) => n + count, 0);
  if (vacancy) {
    const recruits = amateurRecruits(player);
    const selected = recruits.find(m => m.id === chosen);
    const blocked = amateurBlock(player, 'recruit');
    return <section className={styles.decision} aria-label="招募队友">
      <div className={styles.line}><b>招募{roleLabel(vacancy.role)}</b><small>阵容 4 / 5</small></div>
      <p>{vacancy.name} {vacancy.destination ? '已去' + vacancy.destination + '试训' : '已离队'}。补齐阵容才能报名，队伍积分和剩余队费保留。</p>
      <div className={styles.choices} role="group" aria-label="补位候选人">
        {recruits.map(m => <button type="button" key={m.id} aria-pressed={chosen === m.id} onClick={() => choose(m.id)}>
          <Member member={m}/>
        </button>)}
      </div>
      <div className={styles.line}>
        <small>{blocked ?? '新人不用补交创队费。'}</small>
        <button className="primary-button" type="button" disabled={!enabled || !selected || !!blocked}
          onClick={() => submit({ ...base, action: 'recruit', memberId: chosen })}>
          {selected ? '邀请 ' + selected.name + ' 入队' : '选择一名队友'} · {AMATEUR_RECRUIT_AP} AP
        </button>
      </div>
    </section>;
  }
  const member = team.members.find(m => m.id === notice?.memberId);
  if (!notice || !member) return null;
  const retainBlock = amateurBlock(player, 'retain');
  const releaseBlock = amateurBlock(player, 'release');
  const approach = {
    family: '留下后从队费补助 ' + formatMoney(AMATEUR_RELIEF) + (team.contributed ? '。' : '，免交追加队费。'),
    study: '两周内减少晚训，暂停每周的默契增长。',
    work: '三周内改到周末训练，暂停每周的默契增长。',
    poach: '和他谈谈下一站的计划，争取他放弃试训。',
  }[notice.reason];
  const send = (action: 'retain' | 'release') => submit({ ...base, action, noticeId: notice.id });
  return <section className={styles.decision} aria-label="队友离队意向">
    <div className={styles.line}>
      <b>{member.name} · {AMATEUR_REASONS[notice.reason]}</b>
      <small>{notice.leaving ? '赛后离开' : roundDate(notice.dueRound, true, player) + ' 前答复'}</small>
    </div>
    {notice.leaving ? <p>{member.name} 已决定离开，{notice.offer ? '将前往' + notice.offer.name + '试训，' : ''}仍会打完已报名的赛事。</p> : <>
      <p>“{notice.message}”</p>
      <p>{approach}预计有 {notice.chance}% 的机会留下他。</p>
      <small>不答复将视为同意离队。{player.pendingMatch ? '阵容已锁定，离队在本届结束或退赛后生效。' : '处理后才能报名。'}</small>
      {tickets > 0 && <small className={styles.warning}>换人后，原阵容的 {tickets} 张战队资格票将失效。</small>}
      {retainBlock && <small className={styles.warning}>{retainBlock}</small>}
      <div className={styles.line}>
        <button className="ghost-button" type="button" disabled={!enabled || !!releaseBlock} onClick={() => send('release')}>
          {notice.offer ? '支持他去试训' : '同意离队'}
        </button>
        <button className="primary-button" type="button" disabled={!enabled || !!retainBlock} onClick={() => send('retain')}>
          尝试挽留 · {AMATEUR_TALK_AP} AP
        </button>
      </div>
    </>}
  </section>;
}

function Team({ player, team, enabled, submit, openSchedule, sessionId, canWithdraw }: PanelProps & { team: AmateurSquad; canWithdraw: boolean }) {
  const [leaving, setLeaving] = useState(false);
  const send = (action: 'leave' | 'owner' | 'sponsor' | 'contribute') => submit({ action, round: player.round, squadId: team.id });
  const leaveBlock = player.pendingMatch && !canWithdraw ? '阵容已锁定，打完本届赛事才能离队' : amateurBlock(player, 'leave');
  const topUpBlock = amateurBlock(player, 'contribute');
  const runway = Math.floor(team.funds / AMATEUR_WEEKLY);
  const log = team.notice && !team.notice.leaving && team.log[0]?.includes(team.notice.message)
    ? team.log.slice(1) : team.log;
  return <>
    <div className={styles.line}>
      <div><h3>{team.name}</h3><p>{team.matches} 场 · {team.wins} 胜 · {team.titles} 冠　默契 {team.cohesion}/100</p></div>
      {openSchedule && <button type="button" className="primary-button" onClick={openSchedule}>查看赛程 →</button>}
    </div>
    <RosterDecision player={player} team={team} enabled={enabled} submit={submit} sessionId={sessionId}/>
    {!!team.lightPracticeUntil && team.lightPracticeUntil > player.round && <small>
      已减少合练，到 {roundDate(team.lightPracticeUntil, true, player)} 为止暂停每周默契增长。
    </small>}
    <div className={styles.card}>
      <div className={styles.line}><b>队费 {formatMoney(team.funds)}</b><small>每周支出 {formatMoney(AMATEUR_WEEKLY)} · 报名与差旅另计</small></div>
      {team.backer ? <p className={styles.paid}>
        {team.backer.kind === 'owner' ? '投资人' : '赞助商'} {team.backer.name} 每周提供 {formatMoney(team.backer.weekly)}，至 {roundDate(team.backer.untilRound, true, player)}。
      </p> : <p className={runway <= 2 ? styles.warning : undefined}>
        {runway <= 0 ? '队费已耗尽！尽快补款或找资助，否则可能退赛、解散。' : '不算参赛支出，还能维持 ' + runway + ' 周。队费见底会有解散风险。'}
      </p>}
      <div className={styles.line}>
        <small>{topUpBlock ?? '限一次 · ' + contributors(team) + ' 人各出 ' + formatMoney(1) + '，会增加队友经济压力'}</small>
        <button className="ghost-button" type="button" disabled={!enabled || !!topUpBlock} onClick={() => send('contribute')}>凑队费 +{formatMoney(contributors(team))}</button>
      </div>
    </div>
    {log.length > 0 && <div className={styles.card}>
      <b>队内动态</b><p role="status">{log[0]}</p>
      {log.length > 1 && <details><summary>更早记录</summary>{log.slice(1).map((note, i) => <p key={i}>{note}</p>)}</details>}
    </div>}
    {!team.backer && <>
      <b>寻找资助</b>
      <div className={styles.funding}>
        {(['sponsor', 'owner'] as const).map(kind => {
          const terms = AMATEUR_BACKERS[kind];
          const reason = amateurBlock(player, kind);
          return <div className={styles.card} key={kind}>
            <b>首笔 {formatMoney(terms.upfront)}</b>
            <small>另付 {formatMoney(terms.weekly)}/周，共 {terms.duration} 周</small>
            <p>{reason ?? '达到接洽条件，失败后需等两周。'}</p>
            <button type="button" className="ghost-button" disabled={!enabled || !!reason} onClick={() => send(kind)}>
              {kind === 'sponsor' ? '申请赞助' : '找老板投资'} · {AMATEUR_AP} AP
            </button>
          </div>;
        })}
      </div>
    </>}
    <Roster player={player} team={team}/>
    <p>从 A 级公开预选拿到的正赛门票归这支队。原班人马满足声望和 VRS 要求后，就能报正赛。</p>
    <div className={styles.line}>
      <span className={leaveBlock || leaving ? styles.warning : undefined}>
        {leaveBlock ?? (leaving ? '队费不退，战队门票不带走。下周才能重新组队。' : '报名后将锁定阵容。')}
      </span>
      {leaving && <button type="button" className="ghost-button" onClick={() => setLeaving(false)}>取消</button>}
      <button className="ghost-button danger-text" type="button" disabled={!enabled || !!leaveBlock}
        onClick={() => leaving ? send('leave') : setLeaving(true)}>{leaving ? '确认离队' : '离开业余队'}</button>
    </div>
  </>;
}

export function AmateurPanel(props: PanelProps) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const canWithdraw = useGameStore(state => canWithdrawTournament(props.player, state.activeTournamentInstance, state.history));
  const submit: SubmitAmateur = async command => {
    if (busy) return;
    setError('');
    setBusy(true);
    try { await props.submit(command); }
    catch (e) { setError(e instanceof Error ? e.message : '操作失败，请重试。'); }
    finally { setBusy(false); }
  };
  const common = { ...props, submit, enabled: props.enabled && !busy };
  return <section className={styles.panel} aria-busy={busy}>
    <ScoutContact player={props.player} canWithdraw={canWithdraw}/>
    {props.player.amateur ? <Team {...common} team={props.player.amateur} canWithdraw={canWithdraw}/> : <Formation {...common}/>}
    {error && <p role="alert" className={styles.warning}>{error}</p>}
    <small>业余队没有底薪。公开赛表现出色，你和队友都有机会收到职业队的带薪试训邀请。签约后离队，队费不退。</small>
  </section>;
}

export function AmateurDialog({ close, ...props }: PanelProps & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog className={styles.dialog} ref={dialog} aria-label="业余队" onCancel={close}>
    <div className={styles.line}><b>业余队</b><button className="ghost-button" type="button" onClick={close}>返回赛程</button></div>
    <AmateurPanel {...props}/>
  </dialog>;
}
