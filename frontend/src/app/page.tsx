'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { previewLifeStory, type LifeStoryInput } from '../../../shared/lifeStory';
import { api } from '@/lib/api';
import type { RulesMeta, Stats, Trait } from '@/lib/types';
import { LifeStorySetup, newChildhood } from '@/components/LifeStorySetup';
import { TraitRoll } from '@/components/TraitRoll';
import { StatAllocatorModal } from '@/components/StatAllocatorModal';
import { openingStatValue } from '@/lib/openingStats';
import { formatMoney, STAT_LABELS } from '@/lib/format';

const MAX_REROLLS = 1;
const DEFAULT_OPENING_MONEY = 20;

function openingMoneyForTraits(traits: Trait[] | null): number {
  return traits?.find((trait) => typeof trait.openingMoney === 'number')?.openingMoney
    ?? DEFAULT_OPENING_MONEY;
}

export default function NewGamePage() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [lifeStory, setLifeStory] = useState<LifeStoryInput | null>(null);
  const preview = lifeStory && previewLifeStory(lifeStory, 0);
  const ready = preview && !preview.scene;

  const [rolledTraits, setRolledTraits] = useState<Trait[] | null>(null);
  const [rerollsLeft, setRerollsLeft] = useState(MAX_REROLLS);
  const [rolling, setRolling] = useState(false);
  const rollGeneration = useRef(0);
  const [rulesMeta, setRulesMeta] = useState<RulesMeta | null>(null);

  const [allocOpen, setAllocOpen] = useState(false);
  const [chosenStats, setChosenStats] = useState<Stats | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLifeStory(newChildhood('career', 'quick'));
    api.getRulesMeta()
      .then((rules) => {
        if (!cancelled) setRulesMeta(rules);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const changeChildhood = (next: LifeStoryInput) => {
    if (loading) return;
    const updated = previewLifeStory(next, 0).story;
    // A mode change or a new favourite club alone does not grant a free roll.
    if (updated.family !== preview?.story.family ||
        updated.choiceIds?.join('|') !== preview?.story.choiceIds?.join('|')) {
      rollGeneration.current += 1;
      setRolling(false);
      setRolledTraits(null);
      setRerollsLeft(MAX_REROLLS);
      setChosenStats(null);
      setAllocOpen(false);
      setError(null);
    }
    setLifeStory(next);
  };

  const doRoll = async (isReroll: boolean) => {
    if (!lifeStory || !ready || rolling || loading || (isReroll && !rerollsLeft)) return;
    const generation = ++rollGeneration.current;
    setRolling(true);
    setError(null);
    try {
      const res = await api.rollTraits(lifeStory);
      if (generation !== rollGeneration.current) return;
      setRolledTraits(res.traits);
      // Trait set changes the allocator's floor; invalidate any prior allocation.
      setChosenStats(null);
      if (isReroll) setRerollsLeft((n) => Math.max(0, n - 1));
    } catch (e) {
      if (generation === rollGeneration.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (generation === rollGeneration.current) setRolling(false);
    }
  };

  const canStart =
    ready && rolledTraits !== null && chosenStats !== null && !rolling && !loading;

  const start = async () => {
    if (!rolledTraits || !chosenStats || !lifeStory || !ready || rolling || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.startGame({
        name,
        traitIds: rolledTraits.map((t) => t.id),
        backgroundId: '',
        lifeStory,
        stats: chosenStats,
      });
      router.push(`/game/${res.sessionId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setLoading(false);
    }
  };

  return (
    <div>
      <div className="hero">
        <h1>CS2 电竞选手人生模拟器</h1>
        <p>先写下童年，再从 16 岁开始你的第一个赛季。</p>
      </div>

      <div className="panel">
        <div className="panel-title">选手名片</div>
        <input
          type="text"
          aria-label="选手 ID"
          value={name}
          maxLength={16}
          placeholder="输入选手 ID（例如：nex / zyr0o）"
          onChange={(e) => setName(e.target.value)}
        />
      </div>

      {lifeStory && preview && (
        <LifeStorySetup input={lifeStory} preview={preview} onChange={changeChildhood} />
      )}

      {ready && (
        <>
          <div className="panel">
            <div className="panel-title">成长特质</div>
            {rolledTraits ? (
              <TraitRoll
                traits={rolledTraits}
                story={preview.story}
                rerollsLeft={rerollsLeft}
                onReroll={() => doRoll(true)}
                rolling={rolling}
                disabled={loading}
              />
            ) : (
              <div>
                <div className="stat-desc" style={{ marginBottom: 10 }}>
                  3 项特质中，至少 1 项来自家庭或童年选择。其余两项也更容易抽中与你的经历相关的特质。可以重抽 1 次。
                </div>
                <button
                  type="button"
                  className="primary-button"
                  disabled={rolling}
                  onClick={() => doRoll(false)}
                >
                  {rolling ? '抽取中…' : '抽取 3 个特质'}
                </button>
              </div>
            )}
          </div>

          <div className="panel">
            <div className="panel-title">
              属性分配（底线之上再分 {rulesMeta?.pointPool ?? '...'} 点）
            </div>
            <p className="stat-desc">童年经历的额外收益在确认分配后计入，不占用属性点。</p>
            {!rolledTraits ? (
              <div className="stat-desc">请先抽取特质。</div>
            ) : chosenStats && rulesMeta ? (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 6,
                  alignItems: 'center',
                }}
              >
                {(['intelligence', 'agility', 'experience', 'mentality', 'constitution'] as const).map((key) => (
                  <span className="delta-chip up" key={key}>
                    {STAT_LABELS[key]} {Math.min(rulesMeta.statMax, openingStatValue(chosenStats, rolledTraits, key, rulesMeta.statMax) + (preview.story.statBonus[key] ?? 0))}
                  </span>
                ))}
                <span className="delta-chip up">开局资金 {formatMoney(openingMoneyForTraits(rolledTraits) + preview.story.startMoneyDelta)}</span>
                <button
                  type="button"
                  className="ghost-button"
                  disabled={rolling || loading}
                  onClick={() => setAllocOpen(true)}
                  style={{ marginLeft: 8 }}
                >
                  重新分配
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="primary-button"
                onClick={() => setAllocOpen(true)}
                disabled={!rulesMeta || rolling || loading}
              >
                打开分配面板
              </button>
            )}
          </div>

          {error && <div className="error">错误：{error}</div>}

          <div style={{ marginTop: 12 }}>
            <button
              className="primary-button"
              disabled={!canStart}
              onClick={start}
            >
              {loading ? '创建中…' : '开始生涯'}
            </button>
          </div>

          {rulesMeta && (
            <StatAllocatorModal
              open={allocOpen}
              initialStats={chosenStats}
              traits={rolledTraits ?? []}
              rules={rulesMeta}
              onCancel={() => setAllocOpen(false)}
              onConfirm={(s) => {
                setChosenStats(s);
                setAllocOpen(false);
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
