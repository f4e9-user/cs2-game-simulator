'use client';

import { useState } from 'react';
import type { Player, RulesMeta } from '@/lib/types';
import { readPlan, storePlan } from '@/lib/trainingPlanStorage';
import { availableActions, describeStep, planBlock, trainingPresets } from '@/lib/trainingPlan';
import styles from './TrainingPlan.module.css';

interface Props {
  sessionId: string;
  player: Player;
  limits: RulesMeta['insightRisk'];
  enabled: boolean;
  progress?: string;
  replay: boolean;
  run: (steps: string[]) => void;
  stop: () => void;
  close: () => void;
}

export function TrainingPlan({ sessionId, player, enabled, limits, run, progress, stop, close, replay }: Props) {
  const [saved, setSaved] = useState(() => readPlan(sessionId));
  const [steps, setSteps] = useState(() => replay ? player.lastWeekRoutineActions ?? [] :
    saved.length ? saved : trainingPresets[0]!.steps);
  const [notice, setNotice] = useState('');
  const options = availableActions(player);
  const total = steps.reduce((sum, id) => sum + (describeStep(id)?.apCost ?? 0), 0);
  const includesTeam = steps.some(id => !id.startsWith('action-'));
  // The server handles an entire mixed team replay in one call. Check the
  // whole queue up front as there is no opportunity to pause between steps.
  const preflight = (includesTeam ? steps : steps.slice(0, 1))
    .map(id => planBlock(player, id, limits)).find(Boolean);
  const blocked = !steps.length ? '先选择一项行动' : steps.some(id => !describeStep(id)) ? '有行动已失效'
    : total > player.actionPoints ? '行动点不足' : preflight;
  const change = (next: string[]) => {
    setSteps(next);
    setNotice('');
  };
  return <section className={styles.planner} aria-label="本周训练计划">
    <div className={styles.row}>
      <strong>{replay ? '重复上周' : '自动训练计划'}</strong>
      <button className={styles.link} type="button" onClick={close} disabled={!!progress}>收起</button>
    </div>
    {!replay && <div className={styles.presets}>
      {trainingPresets.map(p => <button key={p.label} type="button" disabled={!!progress}
        aria-pressed={steps.join() === p.steps.join()} onClick={() => change(p.steps)}>{p.label}</button>)}
      {saved.length > 0 && <button type="button" disabled={!!progress} onClick={() => change(saved)}>我的计划</button>}
    </div>}
    <ol>
      {steps.map((id, index) => <li key={index}>
        <span>{index + 1}</span>
        {replay ? <b>{describeStep(id)?.label ?? '已失效'}</b> :
          <select disabled={!!progress} value={id} aria-label={'第 ' + (index + 1) + ' 项行动'}
            onChange={e => change(steps.map((step, i) => i === index ? e.target.value : step))}>
            {!options.some(o => o.id === id) && <option value={id} disabled>阶段未解锁</option>}
            {options.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>}
        <span>{describeStep(id)?.apCost ?? '—'} AP</span>
        {!replay && <button type="button" className={styles.link} aria-label={'删除第 ' + (index + 1) + ' 项'}
          disabled={!!progress} onClick={() => change(steps.filter((_, i) => i !== index))}>×</button>}
      </li>)}
    </ol>
    {!replay && <div className={styles.row}>
      <button type="button" className={styles.link} disabled={!!progress || steps.length >= 6}
        onClick={() => change([...steps, 'action-meditation'])}>＋ 添加行动</button>
      <button type="button" className={styles.link} disabled={!!progress || !steps.length}
        onClick={() => {
          if (storePlan(sessionId, steps)) {
            setSaved(steps);
            setNotice('已保存到这台设备');
          } else setNotice('浏览器未允许本地保存');
        }}>保存计划</button>
    </div>}
    {notice && <span role="status">{notice}</span>}
    <p>共 {total} AP · {includesTeam ? '含团队行动，整组提交。' : '逐项执行，遇到风险暂停。'}只安排本周，事件由你选择。</p>
    {progress ? <div className={styles.row}>
      <b role="status">{progress}</b>
      {!includesTeam && <button type="button" className="ghost-button" onClick={stop}>本项后停止</button>}
    </div> : <button type="button" disabled={!!blocked || !enabled}
      className="primary-button" onClick={() => run(steps)}>{blocked || '执行本周计划'}</button>}
  </section>;
}
