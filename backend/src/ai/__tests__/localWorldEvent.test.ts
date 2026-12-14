import { afterEach, describe, expect, it, vi } from 'vitest';
import { initPlayer } from '../../engine/player.js';
import type { Env } from '../../types.js';
import { localWorldEvent } from '../localWorldEvent.js';
import { makeAiService } from '../service.js';

const player = initPlayer({
  name: '小林',
  traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
  backgroundId: '',
});
const story = {
  title: '一段没看懂的录像',
  scene: '你和朋友看完上周的比赛录像，谁也没弄懂最后一次配合。',
  think: ['再看一遍', '你终于找到了遗漏的细节。', '你翻来覆去也没理出头绪。'],
  rest: ['去散步', '你回来时已经不纠结了。', '你还是放不下那个问题。'],
  resourceDelta: { money: 999 },
};

afterEach(() => vi.unstubAllGlobals());

describe('local world narration', () => {
  it('does not send a local key to a configured URL or follow a redirect', async () => {
    const request = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({
        choices: [{ message: { content: JSON.stringify(story) } }],
      }),
    );
    vi.stubGlobal('fetch', request);
    const ai = makeAiService({
      AI_PROVIDER: 'qwen-local',
      AI_BASE_URL: 'https://unused.invalid',
      LOCAL_QWEN_KEY: 'fixture',
    } as Env);
    const events = await ai.generateEvents(player, []);
    expect(request).toHaveBeenCalledTimes(1);
    const [url, init] = request.mock.calls[0]!;
    expect(url).toBe('http://192.168.8.3:4000/v1/chat/completions');
    expect(init.redirect).toBe('manual');
    expect(JSON.parse(String(init.body)).model).toBe('qwen4-35b-a3b-1202');
    expect(events?.[0]?.choices).toHaveLength(2);
    expect(JSON.stringify(events)).not.toContain('999');
  });

  it('stays offline without the local key and discards malformed or fabricated results', () => {
    expect(makeAiService({ AI_PROVIDER: 'qwen-local', OPENAI_API_KEY: 'fixture' } as Env).active).toBe(false);
    expect(localWorldEvent('not JSON', player)).toBeNull();
    expect(localWorldEvent(JSON.stringify({ ...story, title: '刚刚夺冠' }), player)).toBeNull();
    expect(localWorldEvent(JSON.stringify({ ...story, rest: [] }), player)).toBeNull();
  });
});

it('removes model field labels and keeps sponsor commentary out of a replay', () => {
  const data = { ...story, think: ['回看细节', '顺利时的结果：你终于理解了队友的意思。', '你还是没找到问题。'] };
  expect(localWorldEvent(JSON.stringify(data), player)?.[0]?.choices[0]?.success.narrative).toBe(
    '你终于理解了队友的意思。',
  );
  expect(
    localWorldEvent(JSON.stringify({ ...data, scene: '你回看决赛中一位队员使用不同品牌时的换装节奏。' }), player),
  ).toBeNull();
});

it('rotates life choices without allowing four straight requests to review a recording', () => {
  const family = {
    title: '家里的晚饭',
    scene: '你发现家人还在等你的回电。',
    think: ['给家人打电话', '聊完你感觉踏实多了。', '说到一半你又担心起来。'],
    rest: ['先歇一下', '你终于松了口气。', '没回电话让你有点在意。'],
  };
  const outcomes = [1, 5, 9, 13].map(
    (round) => localWorldEvent(JSON.stringify(family), { ...player, round })![0]!.choices[0]!,
  );
  expect(outcomes.map((c) => c.id)).toEqual(['analyze', 'connect', 'walk', 'routine']);
  expect(outcomes[1]!.success.stateDelta).toMatchObject({ stress: -7 });
  expect(localWorldEvent(JSON.stringify(story), { ...player, round: 5 })).toBeNull();
});
