'use client';

import { playerDate, roundDate } from '../../../shared/calendar';
import type { Player, Trait } from '@/lib/types';
import { STAGE_LABELS } from '@/lib/format';

interface Props {
  player: Player;
  traits: Trait[];
  intro: string | null;
  introLoading: boolean;
  onDismiss: () => void;
}

export function WelcomeCard({ player, traits, intro, introLoading, onDismiss }: Props) {
  const playerTraits = traits.filter((t) => player.traits.includes(t.id));
  const stageLabel = STAGE_LABELS[player.stage] ?? player.stage;
  const displayIntro = intro && intro.length > 0
    ? intro
    : `${player.name}，${stageLabel}。一切从这里开始。`;

  return (
    <div className="welcome-card">
      <div className="welcome-chapter">生涯起点</div>

      <div className="welcome-name">{player.name}</div>
      <div className="welcome-stage">{player.lifeStory && `${player.age} 岁 · ${player.lifeStory.birthplace} · `}{stageLabel} · {playerDate(player)}</div>

      <div className="welcome-traits">
        {playerTraits.map((t) => (
          <span key={t.id} className="welcome-trait-chip" title={t.description}>
            {t.name}
          </span>
        ))}
      </div>

      {player.lifeStory && (
        <p style={{ lineHeight: 1.7, fontSize: 13, color: 'var(--fg-1)' }}>
          {player.lifeStory.milestones.at(-1)?.description} 首场正式对阵后会收到成长反馈。即使还没参赛，{roundDate(4, true, player)} 也会收到第一份评估。
        </p>
      )}
      <div className="welcome-divider" />

      <div className="welcome-intro">
        {introLoading ? (
          <div className="welcome-loading-state">
            <svg className="welcome-loading-spinner" viewBox="0 0 36 36">
              <circle cx="18" cy="18" r="14" />
            </svg>
            <div className="welcome-loading-text">正在生成你的生涯开篇…</div>
            <div className="welcome-loading-sub">根据你的特质与出身背景定制叙事中</div>
          </div>
        ) : (
          displayIntro
        )}
      </div>

      <button
        type="button"
        className="primary-button welcome-start-btn"
        onClick={onDismiss}
      >
        {introLoading ? '跳过 →' : '出发 →'}
      </button>
    </div>
  );
}
