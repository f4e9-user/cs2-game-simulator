import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveLifeStory } from '../../../../shared/lifeStory.js';
import { startDevelopment } from '../../engine/development.js';
import { initPlayer } from '../../engine/player.js';
import { rollTalent } from '../../engine/talent.js';
import type { Env, RoundResult } from '../../types.js';
import { generateEpilogue } from '../epilogue.js';
import { makeAiService } from '../service.js';

const offline = makeAiService({ AI_PROVIDER: 'none' } as Env);
const generated = '离队那天，你在车站收到一张老照片。身边那把椅子一直空着，椅背上挂着一件旧校服。\n\n三年后，校门口那间照相馆还在。你又推门进去，请师傅把褪了色的照片洗了两份，给老朋友捎去一张。';

function fixture(ending = 'voluntary_retirement') {
  const player = initPlayer({
    name: '测试选手', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
  });
  return {
    id: 'a-private-session-id', apiToken: 'a-private-api-token', ending,
    player, history: [] as RoundResult[], talent: { ceilings: { agility: 19.831 } },
  };
}

function history(stage: 'map' | 'final', success = true): RoundResult {
  return {
    eventTitle: '城市公开赛 · 半决赛', eventType: 'match', seriesStepKind: stage,
    choiceLabel: '一条未过滤的自定义选择', success,
  } as RoundResult;
}

function cache() {
  const store = new Map<string, string>();
  return {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    put: vi.fn(async (key: string, text: string) => { store.set(key, text); }),
  } as unknown as KVNamespace;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('retirement epilogue', () => {
  it('handles a legacy zero-round retirement and a new character with a childhood friend', async () => {
    const session = fixture();
    const legacy = await generateEpilogue(offline, session);
    expect(legacy.source).toBe('local');
    expect(legacy.text).toContain('第一场正式比赛之前');
    expect(legacy.text).not.toMatch(/冠军|潜力|夺冠|undefined|NaN/);
    session.player.lifeStory = resolveLifeStory({ mode: 'career' }, 543);
    const story = await generateEpilogue(offline, session);
    expect(story.text).toContain(session.player.lifeStory.friend);
    expect(story.text).toContain('桌游说明书');
    expect(await generateEpilogue(offline, session)).toEqual(story);
  });

  it('responds differently to a school plan, low passion and a veteran who switched roles', async () => {
    const session = fixture('loyal-veteran');
    session.history = [history('final')];
    const story = { ...resolveLifeStory({ mode: 'career' }, 456), education: '喜欢写作', hobby: '足球' };
    session.player = startDevelopment(session.player, story, rollTalent('career', () => 0.25));
    session.player.tournamentChampionships = 9;
    session.player.teamCareer = { longestTeamName: 'EchoForce', longestTeamRounds: 428 };
    session.player.development!.passion = 81;
    session.player.development!.reviews.push({
      season: 1, week: 48, kind: 'annual', title: '年终回顾', observation: '未进入首发',
      advice: '留一些时间给学业', passion: 81, decision: 'balance',
    });
    const balanced = await generateEpilogue(offline, session);
    expect(balanced.text).toContain('人物专栏');
    expect(balanced.text).toContain('踢球');
    session.player.development!.plan = 'reinvent';
    const coaching = await generateEpilogue(offline, session);
    expect(coaching.text).toContain('教练席');
    expect(coaching.text).toContain('9 次夺冠');
    expect(coaching.text).toContain('EchoForce');
    expect(coaching.text).not.toContain('Major');
    session.player.development!.passion = 15;
    expect(await generateEpilogue(offline, session)).toEqual(balanced);
  });

  it.each([
    ['banned_for_cheating', '外挂'],
    ['banned_for_match_fixing', '假赛'],
    ['family_crisis_career_ended', '账单'],
    ['injury_ended_career', '因伤'],
    ['stress_breakdown', '提醒'],
  ])('respects the cause of %s over a coaching career', async (ending, detail) => {
    const session = fixture(ending);
    session.player.activeRole = 'IGL';
    session.history = [history('final')];
    const result = await generateEpilogue(offline, session);
    expect(result.text).toContain(detail);
    expect(result.text).not.toMatch(/复出|重返|教练席|未定义|undefined/);
  });

  it('projects public memories, counts the completed series once and reuses one checked cache entry', async () => {
    const session = fixture();
    session.player.lifeStory = resolveLifeStory({ mode: 'prodigy' }, 42);
    session.history = [history('map'), history('map'), history('final'), history('final', false)];
    const ai = { active: true, writeEpilogue: vi.fn(async (_prompt: string) => generated) };
    const kv = cache();
    const original = structuredClone(session);
    const first = await generateEpilogue(ai, session, kv);
    expect(first).toEqual({ text: generated, source: 'ai' });
    expect(await generateEpilogue(ai, session, kv)).toEqual(first);
    expect(ai.writeEpilogue).toHaveBeenCalledTimes(1);
    expect(kv.put).toHaveBeenCalledTimes(1);
    const prompt = ai.writeEpilogue.mock.calls[0]![0];
    expect(prompt).toContain(session.player.lifeStory.friend);
    expect(JSON.parse(prompt).career).toMatchObject({ matches: 2, wins: 1, lastFixture: '城市公开赛' });
    expect(prompt).not.toMatch(/talent|prodigy|ceiling|19\.831|未过滤|a-private/);
    expect(session).toEqual(original);
  });

  it.each(['你又重返赛场了。', '你成了青训教练。', '后来你拿下了 Major 冠军。', '你的潜力上限为 95。', 'ceiling 20'])(
    'rejects incompatible generated or cached material including %s', async (forbidden) => {
      const session = fixture('banned_for_cheating');
      const invalid = generated + forbidden;
      const kv = { get: async () => invalid, put: vi.fn() } as unknown as KVNamespace;
      const result = await generateEpilogue({ active: true, writeEpilogue: async () => invalid }, session, kv);
      expect(result.source).toBe('local');
      expect(result.text).toContain('永久禁赛');
      expect(kv.put).not.toHaveBeenCalled();
    },
  );

  it('falls back on model and cache failures and lets the career page finish after a timeout', async () => {
    const kv = { get: async () => { throw new Error('unavailable'); } } as unknown as KVNamespace;
    const unavailable = { active: true, writeEpilogue: async () => { throw new Error('offline'); } };
    expect((await generateEpilogue(unavailable, fixture(), kv)).source).toBe('local');
    vi.useFakeTimers();
    const hanging = { active: true, writeEpilogue: () => new Promise<null>(() => {}) };
    const pending = generateEpilogue(hanging, fixture());
    await vi.advanceTimersByTimeAsync(10_010);
    expect((await pending).source).toBe('local');
  });

  it.each(['openai', 'anthropic'])('dispatches through the configured %s adapter and preserves the factual fallback', async (provider) => {
    const fetchMock = vi.fn(async () => Response.json(provider === 'openai'
      ? { choices: [{ message: { content: generated } }] }
      : { content: [{ type: 'text', text: generated }] }));
    vi.stubGlobal('fetch', fetchMock);
    const service = makeAiService({
      AI_PROVIDER: provider, ANTHROPIC_API_KEY: 'test-only', OPENAI_API_KEY: 'test-only',
    } as Env);
    const session = fixture();
    expect((await generateEpilogue(service, session)).source).toBe('ai');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValueOnce(new Response('temporary error', { status: 503 }));
    expect((await generateEpilogue(service, session)).source).toBe('local');
    fetchMock.mockResolvedValueOnce(new Response('temporary error', { status: 503 }));
    expect(await service.summarize(session.player, [], session.ending)).toContain('暂无已完成的比赛');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
