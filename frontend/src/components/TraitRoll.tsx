import type { StatKey, Trait } from '@/lib/types';
import { STAT_LABELS, formatDelta, formatMoney, formatTag } from '@/lib/format';
import type { LifeStory } from '../../../shared/lifeStory';
import { childhoodTraitMatch } from '../../../shared/traitOrigins';

interface Props {
  traits: Trait[];
  story: LifeStory;
  rerollsLeft: number;
  onReroll: () => void;
  rolling: boolean;
  disabled: boolean;
}

export function TraitRoll({ traits, story, rerollsLeft, onReroll, rolling, disabled }: Props) {
  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 10,
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <div className="stat-desc">
          修改家庭经济或童年选择后，需要重新抽取特质、分配属性。
        </div>
        <button
          type="button"
          className="ghost-button"
          disabled={rerollsLeft <= 0 || rolling || disabled}
          onClick={onReroll}
        >
          {rolling ? '抽取中…' : `重抽（剩余 ${rerollsLeft}）`}
        </button>
      </div>
      <div className="grid grid-3">
        {traits.map((t) => {
          const mods = Object.entries(t.modifiers) as [StatKey, number][];
          const { origin } = childhoodTraitMatch(t.id, story);
          return (
            <div
              key={t.id}
              className="selectable selected"
              style={{ cursor: 'default' }}
            >
              <div className="title">{t.name}</div>
              <div className="stat-desc">{origin ?? '个人倾向 · 随机抽取'}</div>
              <div className="desc">{t.description}</div>
              {mods.length > 0 && (
                <div
                  style={{
                    marginTop: 8,
                    display: 'flex',
                    gap: 6,
                    flexWrap: 'wrap',
                  }}
                >
                  {mods.map(([k, v]) => (
                    <span
                      key={k}
                      className={`delta-chip ${v >= 0 ? 'up' : 'down'}`}
                    >
                      {STAT_LABELS[k]} {formatDelta(v)}
                    </span>
                  ))}
                </div>
              )}
              {typeof t.openingMoney === 'number' && (
                <div style={{ marginTop: 8 }}>
                  <span className="delta-chip up">含童年收支，开局资金 {formatMoney(t.openingMoney + story.startMoneyDelta)}</span>
                </div>
              )}
              <div style={{ marginTop: 6 }}>
                {t.tags.map((tag) => (
                  <span key={tag} className="trait-chip" title={tag}>
                    #{formatTag(tag)}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
