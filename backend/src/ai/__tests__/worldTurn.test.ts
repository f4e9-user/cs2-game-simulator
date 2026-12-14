import { afterEach, describe, expect, it, vi } from 'vitest';
import { getEventById } from '../../data/events/index.js';
import { toPublicEvent } from '../../engine/events.js';
import { createSession, initPlayer } from '../../engine/gameEngine.js';
import { directorOptions } from '../../engine/worldDirector.js';
import app from '../../index.js';
import { SessionRepo } from '../../storage/d1.js';
import type { Env, GameSession } from '../../types.js';
import { generateEpilogue } from '../epilogue.js';
import { aiEventCacheKey, buildAiPickCandidates, directorKey, emptyAiEventCache, loadProposal, makeCachedAiEvent } from '../eventCache.js';
import { localWorldEvent, worldEventPrompt } from '../localWorldEvent.js';
import { makeAiService } from '../service.js';

const env = { AI_PROVIDER: 'qwen-local', LOCAL_QWEN_KEY: 'test-fixture' } as Env;
const scene = {
  title: '一次迟来的电话', scene: '你发现日历上还有没划掉的约定，犹豫要不要给朋友打个电话。',
  think: ['梳理经过', '你终于想起了原委。', '你对记忆有些怀疑。'],
  rest: ['留到明天', '你终于放松下来。', '你还是惦记这件事。'],
};

function player() {
  return initPlayer({ name: '阿岚', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '' });
}

const reply = (content: string) => Response.json({ choices: [{ message: { content } }] });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('local Qwen world turn', () => {
  it('commits a week before the model replies, stores only the selected identifiers and applies them to a later save', async () => {
    let saved = createSession(player(), 89);
    const kv = new Map<string, string>();
    const tasks: Promise<unknown>[] = [];
    const context = { waitUntil: (p: Promise<unknown>) => tasks.push(p) } as unknown as ExecutionContext;
    const bindings = { ...env, KV: {
      get: async (key: string, mode?: string) => {
        const raw = kv.get(key);
        return raw && mode === 'json' ? JSON.parse(raw) : raw ?? null;
      },
      put: async (key: string, raw: string) => { kv.set(key, raw); },
    } } as unknown as Env;
    vi.spyOn(SessionRepo.prototype, 'load').mockImplementation(async () => structuredClone(saved));
    vi.spyOn(SessionRepo.prototype, 'save').mockImplementation(async next => { saved = structuredClone(next); });
    vi.spyOn(SessionRepo.prototype, 'appendRound').mockResolvedValue(undefined);
    let finish!: (res: Response) => void;
    const deferred = new Promise<Response>(resolve => { finish = resolve; });
    const request = vi.fn(async (_url: string, _init: RequestInit) => deferred);
    vi.stubGlobal('fetch', request);
    const play = () => {
      saved.phase = 'event';
      saved.currentEvent = toPublicEvent(getEventById('life-family-call')!);
      return app.request('https://localhost/api/game/' + saved.id + '/choice', {
        method: 'POST', headers: { authorization: 'Bearer ' + saved.apiToken, 'content-type': 'application/json' },
        body: JSON.stringify({ choiceId: 'honest-talk' }),
      }, bindings, context);
    };
    expect((await play()).status).toBe(200);
    expect(saved.player.round).toBe(1);
    expect(request).toHaveBeenCalledTimes(1);
    const outbound = JSON.parse(String(request.mock.calls[0]![1].body));
    expect(outbound.model).toBe('qwen4-35b-a3b-1202');
    expect(outbound.messages[1].content).not.toContain(saved.apiToken);
    expect(outbound.messages[1].content).not.toContain(saved.id);
    const options = directorOptions(saved);
    const selected = options[0]!;
    expect(outbound.messages[1].content).toContain(selected.description);
    expect(kv.has(directorKey(saved.id, 1))).toBe(false);
    // An unrelated, newer player action must survive a slow completion.
    saved.player.stats.money = 333;
    const snapshot = structuredClone(saved);
    finish(reply(JSON.stringify({ ...scene, plan: 1, currentForm: 100, champion: 'fake' })));
    await Promise.all(tasks);
    expect(saved).toEqual(snapshot);
    const proposal = JSON.parse(kv.get(directorKey(saved.id, 1))!);
    expect(proposal).toEqual({ round: 1, clubId: selected.clubId, personId: selected.personId, kind: selected.kind });
    expect(await loadProposal(bindings.KV, saved.id, 5)).toBeUndefined();
    expect((await play()).status).toBe(200);
    expect(saved.player.director?.decisions[0]).toMatchObject({ source: 'qwen', round: 2, clubId: selected.clubId });
    expect(saved.player.stats.money).toBeGreaterThan(250);
    expect(JSON.parse(kv.get(aiEventCacheKey(saved.id))!).director).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('connects a verified memory to an event and retirement, ignoring raw choice text and unverified figures', async () => {
    const s: GameSession = createSession(player(), 203);
    const memory = '你兑现了和 阿柯 的约定，一起加练了配合。';
    s.player.director = { memories: [{ id: 'not-for-the-prompt', round: 2, kind: 'promise', personId: 'private-id', text: memory, milestone: 'kept' }], decisions: [] };
    s.player.life = { legacy: ['创办个人品牌'], memories: ['与阿柯完成录像课。'],
      goal: { id: 'mentor', season: 3, progress: 1, target: 4, description: '测试', complete: false } };
    const prompt = worldEventPrompt(s.player, [], []);
    expect(prompt).toContain(memory);
    expect(prompt).toContain('创办个人品牌');
    expect(prompt).toContain('薪火相传');
    expect(prompt).not.toMatch(/private-id|not-for-the-prompt/);
    const event = localWorldEvent(JSON.stringify({ ...scene, memory: 1 }), s.player)![0]!;
    expect(event.narrative).toContain(memory);
    const write = vi.fn(async (_input: string) => '退役后你整理了柜子，把旧队服叠好，装进一个空纸箱。天快亮的时候，你又回头看了一眼。几年后你打开纸箱，取出一本旧相册。你曾经拿到 45 场胜利。');
    const end = await generateEpilogue({ active: true, writeEpilogue: write }, s);
    expect(write.mock.calls[0]![0]).toContain(memory);
    expect(write.mock.calls[0]![0]).toContain('创办个人品牌');
    expect(end.source).toBe('local');
    expect(end.text).toContain('个人品牌');
    expect(end.text).not.toContain('45');
  });

  it.each(['你终于以 ２ 比 ０ 获胜。', '你打出十三比五的比分。', '你带队成功晋级。', '你连续九场胜利。'])(
    'rejects unsupported scores and achievements in every part of a story and a summary: %s', async fabricated => {
      const subject = player();
      expect(localWorldEvent(JSON.stringify({ ...scene, rest: [scene.rest[0], fabricated, scene.rest[2]] }), subject)).toBeNull();
      const response = vi.fn().mockResolvedValueOnce(reply(fabricated))
        .mockResolvedValueOnce(reply(JSON.stringify([{ author: '测试', authorType: 'fan', handle: '@fan', content: fabricated }])));
      vi.stubGlobal('fetch', response);
      const ai = makeAiService(env);
      expect(await ai.summarize(subject, [])).toContain('暂无已完成的比赛');
      expect(await ai.simulateSocialFeed(subject, [], [])).not.toContainEqual(expect.objectContaining({ content: fabricated }));
    });

  it.each([
    '逐条比对自由选手名单，筛选适合补入赵Dusk周边的位置人选',
    '联系经纪人签下新人',
    '你让教练更改训练计划。',
    '你通知队友去更衣室。',
    '你直接转账给经纪人。',
  ])('keeps an unsigned player out of managerial choices including old drafts: %s', label => {
    const p = player();
    expect(localWorldEvent(JSON.stringify({ ...scene, think: [label, ...scene.think.slice(1)] }), p)).toBeNull();
    const old = localWorldEvent(JSON.stringify(scene), p)![0]!;
    old.choices[0]!.label = label;
    const cache = { ...emptyAiEventCache(), entries: [makeCachedAiEvent(old, p)] };
    expect(buildAiPickCandidates(cache, p)).toHaveLength(0);
  });

  it('validates across stream boundaries before handing any text to the player', async () => {
    const chunks = ['你拿下了十', '三比五的胜利。'];
    const stream = chunks.map(content => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n').join('');
    vi.stubGlobal('fetch', async () => new Response(stream + 'data: [DONE]\n\n'));
    const ai = makeAiService(env);
    const output: string[] = [];
    const input = { player: player(), eventTitle: '日常', choiceLabel: '休息', success: true, baseNarrative: '你关上了电脑。' };
    for await (const part of ai.narrateStream(input)) output.push(part);
    expect(output).toEqual([input.baseNarrative]);
  });
});
