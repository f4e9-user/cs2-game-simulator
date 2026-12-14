'use client';

import { formatMoney } from '@/lib/format';
import { Fragment, useRef, useState } from 'react';
import {
  backgroundOptions, childhoodScenes, childhoodSummary, childhoodWish, randomChildhood, replayMemory, replayScene,
  type ChildhoodFavorite, type LifeBackground, type LifePath, type LifeStory, type LifeStoryInput, type TalentMode, type previewLifeStory,
} from '../../../shared/lifeStory';
import { childhoodFinals } from '../../../shared/leagueHistory';
import { clubHeritageById } from '../../../shared/clubHeritage';
import { STAT_LABELS } from '@/lib/format';
import styles from './LifeStorySetup.module.css';

const modes: [TalentMode, string, string][] = [
  ['realistic', '真实人生', '从普通新人中随机抽取。认真训练，也可能止步业余。'],
  ['career', '职业梦想', '你有希望打职业，还得靠比赛表现争取第一份合同。'],
  ['prodigy', '天才少年', '你有出众的天赋。如何兑现它，取决于训练和选择。'],
];
const paths: [LifePath, string][] = [['quick', '快速开局'], ['custom', '自定义开局'], ['play', '人生序章']];
const homeLabels: [keyof LifeBackground, string][] = [
  ['birthplace', '出生地'], ['family', '家庭经济'], ['parenting', '家庭教育观'], ['father', '父亲职业'], ['mother', '母亲职业'],
];
const skillOrder = ['intelligence', 'agility', 'experience', 'mentality', 'constitution'] as const;
// The replay uses the existing fandom field and has no skill bonus or answer ID.
const replayAfter = childhoodScenes.findIndex(scene => scene.age === replayScene.age) + 1;
const sceneCount = childhoodScenes.length + 1;

export function newChildhood(mode: TalentMode, path: LifePath): LifeStoryInput {
  const roll = crypto.getRandomValues(new Uint32Array(1))[0]!;
  return { mode, path, roll };
}

interface Props {
  input: LifeStoryInput;
  preview: ReturnType<typeof previewLifeStory>;
  onChange: (next: LifeStoryInput) => void;
}

function FinalReplay({ favorite, choose, story }: {
  story: LifeStory;
  favorite: ChildhoodFavorite;
  choose: (value: ChildhoodFavorite) => void;
}) {
  const final = childhoodFinals.find(f => f.id === favorite.finalId)!;
  const { intro, result, wish } = replayMemory(story, final, favorite.kind);
  return <div className={styles.replay}>
    {story.path !== 'play' && <strong>{replayScene.age} 岁 · {replayScene.title}</strong>}
    <div className={styles.fields}>
      <label>你和{story.friend}看了谁的比赛？
        <select value={final.id} onChange={e => choose({ ...favorite, finalId: e.target.value })}>
          {childhoodFinals.map(f => (
            <option key={f.id} value={f.id}>
              {[f.playerName, f.clubName, clubHeritageById[f.clubId]?.origin].filter(Boolean).join(' · ')}
            </option>
          ))}
        </select>
      </label>
      <label>看完比赛，你最想做什么？
        <select value={favorite.kind} onChange={e => choose({ ...favorite, kind: e.target.value as ChildhoodFavorite['kind'] })}>
          <option value="idol">想和 {final.playerName} 做队友</option>
          <option value="club">想代表 {final.clubName} 出场</option>
          <option value="none">只想再看几场比赛</option>
        </select>
      </label>
    </div>
    <div aria-live="polite">
      <p>{intro}</p>
      <p>{final.highlight}{result}</p>
      <p>{wish}</p>
    </div>
  </div>;
}

function ChildhoodSummary({ story }: { story: LifeStory }) {
  return (
    <div className={styles.summary}>
      <div className={styles.heading}>
        <strong>16 岁 · {story.birthplace}</strong>
        <span>{story.firstCsAge} 岁开始玩 CS · {story.hours.toLocaleString('zh-CN')} 小时</span>
      </div>
      <p>{childhoodSummary(story)}</p>
      {story.fandom && <p>童年心愿 · {childhoodWish(story.fandom)}</p>}
      <div className={styles.facts}>
        <span>家庭支持 <b>{story.support >= 65 ? '支持追梦' : story.support >= 40 ? '愿意商量' : '仍有顾虑'}</b></span>
        <span>对 CS 的热爱 <b>{story.passion >= 65 ? '满腔热情' : story.passion >= 40 ? '认真尝试' : '仍在探索'}</b></span>
        <span>英语 <b>{story.english >= 50 ? '可以交流' : '基础'}</b></span>
        <span>团队配合 <b>{story.teamwork >= 55 ? '熟练' : '初学'}</b></span>
      </div>
      <div className={styles.rewards} aria-label="童年经历带来的开局变化">
        {skillOrder.map((key) => (story.statBonus[key] ?? 0) > 0 && (
          <span className="delta-chip up" key={key}>{STAT_LABELS[key]} +{story.statBonus[key]}</span>
        ))}
        {story.startMoneyDelta !== 0 && (
          <span className={`delta-chip ${story.startMoneyDelta > 0 ? 'up' : 'down'}`}>资金 {story.startMoneyDelta > 0 ? '+' : ''}{formatMoney(story.startMoneyDelta)}</span>
        )}
      </div>
      <details className={styles.history}>
        <summary>回看成长经历 · {story.milestones.length} 段</summary>
        {story.milestones.map((memory) => (
          <div key={memory.title}>
            <span>{memory.age === 0 ? '出生' : `${memory.age} 岁`}</span>
            <div><strong>{memory.title}</strong><p>{memory.description}</p></div>
          </div>
        ))}
      </details>
    </div>
  );
}

export function LifeStorySetup({ input, preview, onChange }: Props) {
  const drafts = useRef<Partial<Record<LifePath, LifeStoryInput>>>({});
  const sceneTop = useRef<HTMLDivElement>(null);
  const [watchingReplay, setWatchingReplay] = useState(false);
  const { mode, path = 'quick', roll = 0 } = input;
  const random = randomChildhood(roll);
  const home = input.background ?? random.background;
  const { scene, story } = preview;
  const decisions = input.answers ?? [];
  const playing = path === 'play' && input.answers !== undefined;
  const watching = playing && decisions.length === replayAfter && watchingReplay;
  const step = decisions.length + (decisions.length >= replayAfter && !watching ? 1 : 0);
  const last = story.milestones.at(watching ? -2 : -1)!;
  const current = watching ? replayScene : scene;
  const replay = <FinalReplay story={story} favorite={preview.favorite} choose={fandom => onChange({ ...input, fandom })} />;

  function switchPath(next: LifePath) {
    if (path === next) return;
    drafts.current[path] = input;
    const draft = drafts.current[next];
    onChange(draft ? { ...draft, mode } : {
      mode, path: next, roll, fandom: input.fandom, ...(next === 'quick' ? {} : { background: home }),
    });
  }

  function play(answers?: string[], watch = false) {
    setWatchingReplay(watch);
    onChange({ ...input, answers });
    requestAnimationFrame(() => {
      const top = sceneTop.current;
      if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView({ block: 'start' });
      top?.focus({ preventScroll: true });
    });
  }

  function back() {
    if (decisions.length === replayAfter && !watching) play(decisions, true);
    else play(decisions.length ? decisions.slice(0, -1) : undefined);
  }

  return (
    <section className={`panel ${styles.setup}`} aria-label="人生起点">
      <div className="panel-title">生涯模式</div>
      <div className={styles.modes}>
        {modes.map(([id, name, desc]) => (
          <button type="button" key={id} aria-pressed={mode === id} onClick={() => onChange({ ...input, mode: id })}>
            <strong>{name}</strong>
            <span>{desc}</span>
          </button>
        ))}
      </div>
      <p className={styles.help}>潜力始终隐藏。教练会根据训练和比赛表现给出建议。出生地影响招募机会，不决定天赋。</p>
      <div className={styles.paths} role="group" aria-label="开局方式">
        {paths.map(([id, name]) => (
          <button type="button" key={id} aria-pressed={path === id} onClick={() => switchPath(id)}>{name}</button>
        ))}
      </div>
      <div ref={sceneTop} tabIndex={-1} className={styles.content}>
        {!playing && (
          <div className={styles.heading}>
            <span>{path === 'quick' ? '随机生成童年，直接从 16 岁开始。'
              : path === 'custom' ? '设定家庭和求学经历。未改动的选择沿用这次随机结果。'
                : `随机或亲自设定家庭，再走过 ${sceneCount} 幕童年经历。`}</span>
            <button type="button" className="ghost-button" onClick={() => onChange(newChildhood(mode, path))}>
              {path === 'play' ? '随机家庭' : '重新随机'}
            </button>
          </div>
        )}
        {!playing && path !== 'quick' && (
          <div className={styles.fields}>
            {homeLabels.map(([key, title]) => (
              <label key={key}>{title}
                <select value={home[key]} onChange={(event) => onChange({ ...input, background: { ...home, [key]: event.target.value } })}>
                  {backgroundOptions[key].map((item) => <option key={item}>{item}</option>)}
                </select>
              </label>
            ))}
          </div>
        )}
        {path === 'custom' && (
          <div className={styles.fields}>
            {childhoodScenes.map((event, index) => (
              <Fragment key={event.title}>
                <label>{event.age} 岁 · {event.question}
                  <select value={(input.answers ?? random.answers)[index]} onChange={(e) => {
                    const answers = [...(input.answers ?? random.answers)];
                    answers[index] = e.target.value;
                    onChange({ ...input, answers });
                  }}>
                    {event.choices.map((choice) => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
                  </select>
                </label>
                {index + 1 === replayAfter && replay}
              </Fragment>
            ))}
          </div>
        )}
        {path === 'quick' && replay}
        {path === 'play' && !playing && (
          <button type="button" className="primary-button" onClick={() => play([])}>开始人生序章</button>
        )}
        {playing && scene && current && (
          <div className={styles.scene}>
            <div className={styles.heading}>
              <strong>{current.age} 岁 · {current.title}</strong>
              <span>第 {step + 1} / {sceneCount} 幕</span>
            </div>
            <progress aria-label="已完成童年选择" value={step} max={sceneCount} />
            {(watching || decisions.length !== replayAfter) && <div className={styles.memory} aria-live="polite">
              <span>{last.age === 0 ? '出生' : `${last.age} 岁`}</span> {last.description}
            </div>}
            {watching ? <>
              {replay}
              <button type="button" className="primary-button" onClick={() => play(decisions)}>继续到 {scene.age} 岁</button>
            </> : <>
              <p>{scene.prompt(story)}</p>
              <strong>{scene.question}</strong>
              {scene.choices.map((choice, index) => (
                <button type="button" key={choice.id} className="choice-card" onClick={() => play([...decisions, choice.id], decisions.length + 1 === replayAfter)}>
                  <span>{index + 1}</span>{choice.label}
                </button>
              ))}
            </>}
          </div>
        )}
        {!scene && (
          <>
            {playing && <p className={styles.memory} aria-live="polite">{last.description}</p>}
            <ChildhoodSummary story={story} />
          </>
        )}
        {playing && (
          <div className={styles.footer}>
            <button type="button" className="ghost-button" onClick={back}>
              {decisions.length ? '上一步' : '调整家庭'}
            </button>
            {!scene && <span>序章完成。接下来抽取特质、分配属性。</span>}
          </div>
        )}
      </div>
    </section>
  );
}
