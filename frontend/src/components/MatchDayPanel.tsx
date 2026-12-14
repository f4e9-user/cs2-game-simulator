'use client';

import type { GameEventPublic, PendingMatch } from '../../../shared/game';
import { dateLabel, weekday, shortDate } from '../../../shared/calendar';
import { groupRoundNames } from '../../../shared/matchDays';
import styles from './TournamentCenter.module.css';

export function MatchDayPanel({
  travel,
  pending,
  stageName,
  disabled,
  advance,
  openSchedule,
}: {
  travel: NonNullable<GameEventPublic['travel']>;
  pending: PendingMatch;
  stageName?: string;
  disabled: boolean;
  advance: (step: 'day' | 'match') => void;
  openSchedule: () => void;
}) {
  const gap = travel.to - travel.from;
  const playoff = pending.groupRound === 'knockout';
  const stage = playoff
    ? ({ 1: '十六强', 3: '八强赛', 5: '半决赛', 7: '决赛' } as Record<number, string>)[travel.to]
    : pending.groupRound
      ? groupRoundNames[pending.groupRound]
      : (stageName ?? '比赛日');
  return (
    <section className={styles.center} aria-label="比赛周日程">
      <div className={styles.box}>
        <div className={styles.meta}>
          {dateLabel(pending.resolveYear, pending.resolveWeek, travel.from)} · {weekday(pending.resolveYear, pending.resolveWeek, travel.from)} · {pending.displayName ?? pending.name}
        </div>
        <h3>
          {shortDate(pending.resolveYear, pending.resolveWeek, travel.to)} · {weekday(pending.resolveYear, pending.resolveWeek, travel.to)} · {stage}　对阵 {pending.opponent?.name ?? '待定'}
        </h3>
        <div className={styles.week}>
          {Array.from({length: 7}, (_, i) => (
            <div key={i} data-today={i + 1 === travel.from} data-game={i + 1 === travel.to}>
              {weekday(pending.resolveYear, pending.resolveWeek, i + 1)}
              <b>
                {i + 1 === travel.from
                  ? '今天'
                  : i + 1 === travel.to
                    ? '比赛'
                    : i + 1 > travel.from && i + 1 < travel.to
                      ? '休整'
                      : '·'}
              </b>
            </div>
          ))}
        </div>
        <p className={styles.meta}>
          距开赛还有 {gap} 天。每晚恢复 3 点疲劳。快进在开赛前停下，训练和收支仍按周结算。
        </p>
        <div className={styles.row}>
          <button type="button" className="btn-primary" disabled={disabled} onClick={() => advance('match')}>
            快进到比赛日
          </button>
          {gap > 1 && (
            <button type="button" disabled={disabled} onClick={() => advance('day')}>
              推进一天
            </button>
          )}
          <button type="button" disabled={disabled} onClick={openSchedule}>
            查看赛程
          </button>
        </div>
      </div>
    </section>
  );
}
