'use client';

import { contractRunway } from '../../../shared/economy';
import { formatMoney } from '@/lib/format';
import type { Player, TeamOffer, TournamentInstance } from '@/lib/types';
import { YOUTH_SALARY_PERCENT } from '../../../shared/clubSalary';
import { LADDER_BANDS, fameAfterLadderSigning } from '../../../shared/ladder';
import { CONTRACT_DISPUTE_WEEKS, contractDisputeCost, transferEntryStatus } from '../../../shared/teamTransfer';

import { amateurSample, TEAM_STATUS_LABELS, TIER_LABELS } from '@/lib/clubApplication';

const PRIZE_SPLIT: Record<string, number> = {
  youth: 85,
  'semi-pro': 70,
  pro: 60,
  top: 50,
};

const ARCHETYPE_LABELS: Record<string, string> = {
  'legacy-giant': '传统豪门',
  'capital-project': '新兴战队',
  'development-factory': '青训工厂',
  'regional-pride': '地区代表',
  'fallen-legacy': '没落豪门',
  'scrappy-underdog': '草根黑马',
};

interface Props {
  offer: TeamOffer;
  player: Player;
  activeTournamentInstance?: TournamentInstance | null;
  onAccept: () => void;
  onDecline: () => void;
  loading?: boolean;
  error?: string | null;
}

export function TeamOfferModal({ offer, player, activeTournamentInstance, onAccept, onDecline, loading, error }: Props) {
  const playerCut = PRIZE_SPLIT[offer.tier] ?? 50;
  const invitation = offer.ladderInvite;
  const scouted = offer.amateurInvite;
  const { fameLoss, stressGain } = contractDisputeCost(player);
  const tickets = Object.values(player.teamQualificationSlots ?? {}).reduce((sum, count) => sum + count, 0);
  const pending = player.pendingMatch;
  const registration = transferEntryStatus(pending, activeTournamentInstance);

  return (
    <div className="modal-backdrop">
      <div className="modal" style={{ maxWidth: 400, overflowWrap: 'anywhere' }} role="dialog" aria-modal="true" aria-label="战队邀请">

        {/* Header */}
        <div style={{ marginBottom: 20 }}>
          <div style={{
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            color: 'var(--accent)',
            marginBottom: 4,
          }}>
            {scouted ? '公开赛来信 · 一队带薪试训' : <>战队邀请{offer.teamStatus && ` · ${TEAM_STATUS_LABELS[offer.teamStatus]}席位`}</>}
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--fg)', lineHeight: 1.2 }}>
            {offer.clubName}
            <span style={{ color: 'var(--fg-2)', fontWeight: 400, fontSize: 14, marginLeft: 6 }}>
              [{offer.tag}]
            </span>
          </div>
        </div>

        {error && <p className="error" role="alert">{error}</p>}
        {scouted && <section style={{ fontSize: 13, lineHeight: 1.6, marginBottom: 16 }}>
          <b className="positive">{amateurSample(scouted)}</b>
          <p>你代表「{scouted.teamName}」出战 {scouted.tournamentName} 时引起了教练组的注意。看完比赛录像后，他们邀请你随一队带薪试训 8 周。首发位置还要靠表现争取。</p>
        </section>}
        {invitation && <p className="muted-text">
          天梯邀请 · {invitation.elo} Elo / {invitation.games} 场。分析师跟踪了你最近 {invitation.watched} 场高分局，
          教练组愿意给你一份带薪试训合同。签约后先随一队试训 8 周。
          {fameAfterLadderSigning(player, invitation.tier) > player.fame && `首次签约官宣后，名气将提高到 ${fameAfterLadderSigning(player, invitation.tier)}。`}
        </p>}

        {/* Stats */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 8,
          marginBottom: 16,
        }}>
          <div style={{
            background: 'var(--bg-2)',
            borderRadius: 8,
            padding: '10px 12px',
          }}>
            <div style={{ fontSize: 11, color: 'var(--fg-2)', marginBottom: 3 }}>档位</div>
            <span className="badge success" style={{ fontSize: 12 }}>
              {invitation ? LADDER_BANDS.find(b => b.tier === invitation.tier)?.label : TIER_LABELS[offer.tier] ?? offer.tier}
            </span>
          </div>
          <div style={{
            background: 'var(--bg-2)',
            borderRadius: 8,
            padding: '10px 12px',
          }}>
            <div style={{ fontSize: 11, color: 'var(--fg-2)', marginBottom: 3 }}>地区</div>
            <div style={{ fontSize: 13, color: 'var(--fg)', fontWeight: 500 }}>{offer.region}</div>
          </div>
          <div style={{
            background: 'var(--bg-2)',
            borderRadius: 8,
            padding: '10px 12px',
          }}>
            <div style={{ fontSize: 11, color: 'var(--fg-2)', marginBottom: 3 }}>{offer.tier === 'pro' || offer.tier === 'top' ? '保障底薪' : '合同月薪'}</div>
            <div style={{ fontSize: 13, color: 'var(--success)', fontWeight: 600 }}>
              +{formatMoney(offer.monthlySalary)} / 月
            </div>
            {offer.tier === 'youth' && offer.teamStatus && offer.teamStatus !== 'starter' && (
              <div style={{ fontSize: 11, color: 'var(--fg-2)', marginTop: 4 }}>
                {TEAM_STATUS_LABELS[offer.teamStatus]}按首发报价的 {YOUTH_SALARY_PERCENT[offer.teamStatus]}% 计薪，向下取整
              </div>
            )}
          </div>
          <div style={{
            background: 'var(--bg-2)',
            borderRadius: 8,
            padding: '10px 12px',
          }}>
            <div style={{ fontSize: 11, color: 'var(--fg-2)', marginBottom: 3 }}>奖金分成</div>
            <div style={{ fontSize: 13, color: 'var(--fg)', fontWeight: 500 }}>
              你得 <span style={{ color: 'var(--success)' }}>{playerCut}%</span>
            </div>
          </div>
        </div>

        <p className="muted-text">{contractRunway(player)}</p>
        {(offer.tier === 'pro' || offer.tier === 'top') && <p className="muted-text">
          加入后可在「战队」比较底薪、出场奖和 Major 冠军奖。本周不改选则沿用保障约。
        </p>}
        {(offer.clubArchetype || offer.seasonGoalPreview || offer.failureRisk) && (
          <div style={{
            background: 'var(--bg-2)',
            borderRadius: 8,
            padding: '10px 12px',
            marginBottom: 16,
          }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
              {offer.clubArchetype && (
                <span className="badge" style={{ fontSize: 12 }}>
                  {ARCHETYPE_LABELS[offer.clubArchetype] ?? offer.clubArchetype}
                </span>
              )}
              {typeof offer.heritage === 'number' && (
                <span className="badge" style={{ fontSize: 12 }}>底蕴 {offer.heritage}</span>
              )}
            </div>
            {offer.seasonGoalPreview && (
              <div style={{ fontSize: 13, color: 'var(--fg)', fontWeight: 500, marginBottom: 4 }}>
                {offer.seasonGoalPreview}
              </div>
            )}
            {offer.failureRisk && (
              <div style={{ fontSize: 12, color: 'var(--fg-2)', lineHeight: 1.45 }}>
                {offer.failureRisk}
              </div>
            )}
          </div>
        )}

        {player.amateur && <p style={{ color: 'var(--gold)', fontSize: 13 }}>
          签约后将离开业余队「{player.amateur.name}」，已交队费不退。
          {tickets > 0 && '原队的 ' + tickets + ' 张战队门票不会转入俱乐部，个人门票保留。'}
          {scouted && '婉拒后继续留队。'}
        </p>}
        {(player.team || pending) && (
          <div style={{
            display: 'grid', gap: 6, padding: '10px 12px', marginBottom: 16,
            background: 'var(--bg-2)', borderRadius: 8, fontSize: 13, lineHeight: 1.5,
          }}>
            {player.team && (
              <>
                <strong style={{ color: 'var(--warn)' }}>提前离开{player.team.name} · 合约纠纷持续 {CONTRACT_DISPUTE_WEEKS} 周</strong>
                <div>
                  声望 {fameLoss ? `-${fameLoss}（剩余 ${player.fame - fameLoss}）` : '不变'}
                  {' · '}压力 {stressGain ? `+${stressGain}（升至 ${player.stress + stressGain}）` : '不变'}
                </div>
                {tickets > 0 && <div>原队的 {tickets} 张战队门票不会转入新队。个人门票保留。</div>}
                {player.roleTransition && <div>原队的位置转型训练将中止。</div>}
              </>
            )}
            {pending && (
              <div>
                {pending.displayName ?? pending.name} · {registration === 'started'
                  ? '你已上场，签约后将退出本届赛事，已完成的比赛成绩保留。'
                  : registration === 'team'
                    ? '资格属于原队，签约后将取消本次报名。'
                    : `报名保留，你将代表${offer.clubName}参赛。`}
              </div>
            )}
          </div>
        )}

        {/* Actions */}
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="ghost-button"
            onClick={onDecline}
            disabled={loading}
            style={{ flex: 1 }}
          >
            {scouted ? '婉拒邀请' : '暂时拒绝'}
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={onAccept}
            disabled={loading}
            style={{ flex: 2 }}
          >
            {loading ? '处理中…' : scouted || invitation ? '签约并参加试训 →' : player.team ? '确认转会 →' : '确认加入 →'}
          </button>
        </div>
      </div>
    </div>
  );
}
