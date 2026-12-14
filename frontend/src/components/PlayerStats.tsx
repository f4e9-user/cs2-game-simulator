'use client';

import { roundDate } from '../../../shared/calendar';
import type { Player, Stage, Trait } from '@/lib/types';
import { STAGE_LABELS, departureStatus, formatMoney, formatTag } from '@/lib/format';

interface Props {
  player: Player;
  traits: Trait[];
}

const PROMOTION_PENDING_LABEL: Partial<Record<Stage, string>> = {
  youth: '青训考察',
  second: '合同邀约',
  pro: '职业邀约',
};

export function PlayerStats({ player, traits }: Props) {
  const playerTraits = player.traits
    .map((id) => traits.find((t) => t.id === id))
    .filter((t): t is Trait => Boolean(t));

  return (
    <div className="player-card">
      {/* Career stats */}
      <div className="career-badges">
        <span className="badge">
          参赛 {player.tournamentParticipations ?? 0}
        </span>
        <span
          className={`badge ${(player.tournamentChampionships ?? 0) > 0 ? 'success' : ''}`}
        >
          夺冠 {player.tournamentChampionships ?? 0}
        </span>
        <span className="badge">
          A/B/C/S {[
            player.tierChampionships?.a ?? 0,
            player.tierChampionships?.b ?? 0,
            player.tierChampionships?.c ?? 0,
            player.tierChampionships?.s ?? 0,
          ].join('/')}
        </span>
        {player.restRounds > 0 && (
          <span className="badge danger">休养 {player.restRounds}回</span>
        )}
        {player.stressMaxRounds > 0 && (
          <span className="badge danger">崩溃预警</span>
        )}
      </div>

      {/* Promotion */}
      {player.promotionPending ? (
        <div style={{ marginBottom: 6 }}>
          <span className="status-alert warn">
            {PROMOTION_PENDING_LABEL[player.promotionPending] ?? '晋级机会'} → {STAGE_LABELS[player.promotionPending]}
          </span>
        </div>
      ) : null}

      {/* Traits */}
      {playerTraits.length > 0 && (
        <div style={{ marginBottom: 4 }}>
          <div
            style={{
              fontSize: 9,
              textTransform: 'uppercase',
              letterSpacing: '0.08em',
              color: 'var(--fg-3)',
              marginBottom: 4,
            }}
          >
            特质
          </div>
          <div>
            {playerTraits.map((t) => (
              <span key={t.id} className="trait-chip" title={t.description}>
                {t.name}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Tags */}
      {player.tags.length > 0 && (
        <div>
          <div
            style={{
              fontSize: 9,
              textTransform: 'uppercase',
              letterSpacing: '0.08em',
              color: 'var(--fg-3)',
              marginBottom: 4,
            }}
          >
            标签
          </div>
          <div>
            {player.tags.map((tag) => (
              <span key={tag} className="trait-chip" title={tag}>
                #{formatTag(tag)}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Financial Overview */}
      {(() => {
        const activeLoan = player.loans?.find(
          (l) => !l.paid && !l.defaulted
        );
        const hasPawned = player.pawnedItemIds?.length > 0;
        const isBroke = player.consecutiveBrokeRounds > 0;
        if (!activeLoan && !hasPawned && !isBroke) return null;

        return (
          <div style={{ marginBottom: 4 }}>
            <div
              style={{
                fontSize: 9,
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
                color: 'var(--fg-3)',
                marginBottom: 4,
              }}
            >
              财务状况
            </div>
            <div>
              {activeLoan && (
                <>
                  <span className="badge danger">
                    负债 {formatMoney(Math.floor(activeLoan.remainingPrincipal * (1 + activeLoan.interestRate)))}
                  </span>
                  <span className="badge">
                    {player.round >= activeLoan.dueRound ? '逾期' : `${roundDate(activeLoan.dueRound, true, player)} 到期`}
                  </span>
                </>
              )}
              {hasPawned && (
                <span className="badge warn">
                  已典当 {player.pawnedItemIds.length}件
                </span>
              )}
              {isBroke && (
                <span className="badge danger">
                  连续破产 {player.consecutiveBrokeRounds} 周
                </span>
              )}
            </div>
          </div>
        );
      })()}

      {/* Bailout Cooldowns */}
      {(player.bailoutCooldown > 0 || player.teamBailoutCooldown > 0) && (
        <div style={{ marginBottom: 4 }}>
          <div
            style={{
              fontSize: 9,
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.08em',
              color: 'var(--fg-3)',
              marginBottom: 4,
            }}
          >
            救助冷却
          </div>
          <div>
            {player.bailoutCooldown > 0 && (
              <span className="badge">
                家庭救助 {roundDate(player.round + player.bailoutCooldown + 1, false, player)} 恢复
              </span>
            )}
            {player.teamBailoutCooldown > 0 && (
              <span className="badge">
                战队救助 {roundDate(player.round + player.teamBailoutCooldown + 1, false, player)} 恢复
              </span>
            )}
          </div>
        </div>
      )}

      {/* Salary Status */}
      {player.salaryTracker && player.team && (() => {
        const salary = player.salaryTracker;
        return (
          <div style={{ marginBottom: 4 }}>
            <div
              style={{
                fontSize: 9,
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
                color: 'var(--fg-3)',
                marginBottom: 4,
              }}
            >
              薪资状态
            </div>
            <div style={{ fontSize: 10, color: 'var(--fg-2)' }}>
              <div>下次发薪　{roundDate(salary.lastPayRound + salary.payCycle, true, player)}</div>
              <div>发薪周期　每 {salary.payCycle} 周</div>
              {salary.salaryRestoreRound != null && player.round < salary.salaryRestoreRound && (
                <div>临时降薪中，{roundDate(salary.salaryRestoreRound, true, player)} 恢复</div>
              )}
              {salary.originalMonthlySalary != null && player.team && salary.originalMonthlySalary !== player.team.monthlySalary && (
                <div>原薪资: {formatMoney(salary.originalMonthlySalary)}/月</div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Teammate Departure Warning */}
      {player.pendingDeparture && (() => {
        const pd = player.pendingDeparture;
        const pressure = pd.pressure ?? 0;
        const threshold = pd.pressureThreshold ?? 100;
        return (
          <div style={{ marginBottom: 4 }}>
            <div
              style={{
                fontSize: 9,
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
                color: 'var(--fg-3)',
                marginBottom: 4,
              }}
            >
              阵容变动
            </div>
            <div>
              {pd.revealed && (
                <span className="badge danger">
                  {pd.destTeamName} 挖角中
                </span>
              )}
              {!pd.revealed && pd.rumorShown && (
                <span className="badge warn">
                  离队传闻
                </span>
              )}
              <span className="badge">
                {departureStatus(player)}
              </span>
            </div>
            <div style={{ marginTop: 4, fontSize: 10, color: 'var(--fg-2)', lineHeight: 1.35 }}>
              <div>离队压力 {pressure}/{threshold}</div>
              {pd.reasonTags?.length ? <div>{pd.reasonTags.slice(0, 3).join(' · ')}</div> : null}
            </div>
          </div>
        );
      })()}

    </div>
  );
}
