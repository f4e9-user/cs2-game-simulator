'use client';

import { roundDate } from '../../../shared/calendar';
import { useState } from 'react';
import { isProfessional, managementView, MANAGEMENT_ACTIONS, type ContractKind,
  type ContractTerms, type ManagementCommand, type MemberReport } from '../../../shared/management';
import { formatMoney } from '@/lib/format';
import { TEAM_STATUS_LABELS } from '@/lib/clubApplication';
import type { CareerControls } from './CareerLife';
import styles from './CareerPanels.module.css';

const benchOptions = ['scrim', 'watch', 'train', 'vacation', 'tryout'] as const;
const personalOptions = ['talk', 'duo', 'recommend'] as const;

export function MemberRating({ report }: { report?: MemberReport }) {
  if (!report) return null;
  return <div className={styles.rating}>
    <b>{report.rating == null ? '尚无正式记录' : 'Rating ' + report.rating.toFixed(2) + ' · ' + report.played + ' 场'}</b>
    <span>{report.played >= 3 && '评估 ' + report.score + ' · '}{report.verdict}</span>
  </div>;
}

export function TeamInteraction({ controls, teammateId, reason }: {
  controls: CareerControls; teammateId?: string; reason: string;
}) {
  const { player, enabled, send } = controls;
  const [selection, select] = useState<Exclude<ManagementCommand['type'], 'contract'>>(teammateId ? 'talk' : 'scrim');
  const options = teammateId ? personalOptions : benchOptions;
  const action = MANAGEMENT_ACTIONS[selection];
  const trial = selection === 'tryout';
  const block = reason || (!teammateId && player.pendingMatch ? '已报名赛事' :
    trial && (player.pendingApplication || player.pendingOffer) ? '已有申请或邀请' :
    trial && player.tags.includes('transfer-ban') ? '转会限制期' :
    action.ap > player.actionPoints ? '行动点不足' : '');
  const apply = () => {
    if (block || !enabled) return;
    const round = player.round;
    if (selection === 'talk' || selection === 'duo' || selection === 'recommend') {
      if (teammateId) void send({ domain: 'management', command: { type: selection, round, teammateId } });
    } else if (!teammateId) void send({ domain: 'management', command: { type: selection, round } });
  };
  return <div className={styles.interaction}>
    <div className={styles.row}>
      <select aria-label={teammateId ? '与队友互动' : '轮换期间安排'} value={selection}
        onChange={e => select(e.target.value as typeof selection)}>
        {options.map(key => <option key={key} value={key}>{MANAGEMENT_ACTIONS[key].label} · {MANAGEMENT_ACTIONS[key].ap} AP</option>)}
      </select>
      <button className="ghost-button" type="button" disabled={!enabled || !!block} onClick={apply}>
        {block || '确认安排'}
      </button>
    </div>
    <p>{action.detail}</p>
  </div>;
}

function Terms({ terms }: { terms: ContractTerms }) {
  return <span className={styles.terms}>
    <b>{terms.label} · 底薪 {formatMoney(terms.monthlySalary)} / 月</b>
    {(terms.appearance > 0 || terms.majorBonus > 0) && <span>
      出场 {formatMoney(terms.appearance)} / 场 · Major 冠军 {formatMoney(terms.majorBonus)}
    </span>}
    <small>{terms.detail}</small>
  </span>;
}

export function TeamOffice({ controls, office }: {
  controls: CareerControls; office: ReturnType<typeof managementView>;
}) {
  const { player, enabled, send } = controls;
  const { rotation, contract, rating, sample, forecast, offers, reports, log, reason } = office;
  const [selected, setSelected] = useState<ContractKind>();
  const quote = offers.find(c => c.kind === selected);
  const promise = player.director?.promise;
  const team = player.team;
  if (!team) return null;
  return <div className={styles.group}>
    <section className={styles.block}>
      <div className={styles.row}>
        <h3>{rotation ? '轮换复评' : TEAM_STATUS_LABELS[team.teamStatus ?? 'starter'] + ' · 管理层评价'}</h3>
        <span>队内信任 {player.teamTrust ?? 50} / 100</span>
      </div>
      <MemberRating report={reports.find(r => r.id === 'player')}/>
      {team.teamStatus === 'trial' && team.scoutedTrial && team.teamStatusUntilRound && <p className={styles.highlight}>
        {team.teamStatusUntilRound > player.round ? roundDate(team.teamStatusUntilRound, true, player) + ' 试训复评' : '等待赛程或休养结束后复评'}
        {team.scoutedTrial.matches > 0 && ' · ' + team.scoutedTrial.matches + ' 场 · 平均 Rating ' +
          (team.scoutedTrial.ratingSum / team.scoutedTrial.matches).toFixed(2)}
        <br/>教练会看正式赛表现和队内信任。没赶上比赛也可以靠磨合争取首发。表现持续低迷且信任不足，俱乐部可能在复评时解约。
      </p>}
      {log[0] && <p role="status">{log[0]}</p>}
      {rotation && <>
        <p>{roundDate(rotation.untilRound, true, player)} 复评 · 训练赛 {rotation.scrims} / 2。也可以照常安排日常训练。</p>
        <TeamInteraction controls={controls} reason={reason} />
      </>}
      {promise?.clubId === team.clubId && <p className={styles.highlight}>
        与 {promise.personName} 的约定 · 截止 {roundDate(promise.dueRound, true, player)}<br/>{promise.text}
      </p>}
      <details>
        <summary>如何评估首发与轮换</summary>
        <p>看本队过去 48 周内最近 12 场正式对阵。出场满 3 场后，管理层结合 Rating、信任与队友默契打分。指挥和辅助还会考虑胜率，核心约要求更高。</p>
        <p>队友的 Rating 根据当场比分、位置能力与默契模拟。连续未达成赛季目标 {office.missedGoals} 次。队友的近期表现和你的举荐也会影响阵容。</p>
        {log.slice(1).map((note, index) => <p key={index}>{note}</p>)}
      </details>
    </section>
    {contract && <details className={styles.block} open={offers.length > 0}>
      <summary>{offers.length > 0 ? '本周可选合同条款' : contract.label + ' · ' + roundDate(contract.expiresRound, true, player) + ' 到期'}</summary>
      {offers.length ? <>
        <p>跳过则沿用{contract.label}。确认后，本次合同期内不能改选。</p>
        {offers.map(terms => <button type="button" className={styles.quote} key={terms.kind}
          aria-pressed={terms.kind === selected} onClick={() => setSelected(terms.kind)}>
          <Terms terms={terms}/>
        </button>)}
        {quote && <button type="button" className="primary-button" disabled={!enabled}
          onClick={() => void send({ domain: 'management', command: { type: 'contract', round: player.round, kind: quote.kind } })}>
          确认签订{quote.label}
        </button>}
      </> : <Terms terms={contract}/>}
      {isProfessional(player) && <>
        <p>每 12 周最多奖励 5 场。本期已计 {office.bonusCount} 场，本合同累计奖励 {formatMoney(office.bonusPaid)}。</p>
        <p>续约底薪估计 {formatMoney(forecast)} / 月。{rating == null ? '尚无正式对阵记录。' :
          '近 ' + sample + ' 场加权 Rating ' + rating.toFixed(2) + '。'}过去 96 周内的正式比赛中，最近 48 周占双倍权重。</p>
      </>}
    </details>}
  </div>;
}
