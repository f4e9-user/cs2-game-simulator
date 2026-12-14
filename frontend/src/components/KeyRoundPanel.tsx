import type { RoundPreview } from '../../../shared/roundCalls';
import styles from './KeyRoundPanel.module.css';

interface Props {
  preview: RoundPreview;
  disabled?: boolean;
  onPick: (choiceId: string) => void;
}

export function KeyRoundPanel({ preview, disabled, onPick }: Props) {
  return (
    <section className={styles.panel} aria-label="关键回合决策">
      <div className={styles.board}>
        <div className={styles.meta}>
          <strong>{preview.mapName}</strong>
          <span>第 {preview.round} 回合 · 临场决策</span>
        </div>
        <div className={styles.score}>
          <span title={preview.teamName}>{preview.teamName}</span>
          <b>{preview.teamScore}</b>
          <small>:</small>
          <b>{preview.enemyScore}</b>
          <span title={preview.opponentName}>{preview.opponentName}</span>
        </div>
        <p>{preview.scenario}</p>
        <div className={styles.coach}>
          <strong>{preview.byTeammate && '队友 '}{preview.coachName}</strong>
          <span>{preview.advice}</span>
        </div>
      </div>
      <div className={styles.options}>
        {preview.choices.map(choice => {
          const suggested = preview.recommendation === choice.label;
          return (
            <button
              type="button"
              key={choice.id}
              className={suggested ? styles.suggested : undefined}
              disabled={disabled}
              onClick={() => onPick(choice.id)}
            >
              <strong>{choice.label}{suggested && <small>推荐</small>}</strong>
              <span>{choice.detail}</span>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        className={styles.quick}
        disabled={disabled}
        onClick={() => onPick(preview.quickId)}
      >
        {preview.byTeammate ? '听队友建议' : '委托指挥'}，快速打完本图 →
      </button>
    </section>
  );
}
