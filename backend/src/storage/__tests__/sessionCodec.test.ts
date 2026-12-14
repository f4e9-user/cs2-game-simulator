import { describe, expect, it } from 'vitest';
import { getEventById } from '../../data/events/index.js';
import { applyChoice, createSession, initPlayer } from '../../engine/gameEngine.js';
import { toPublicEvent } from '../../engine/events.js';
import { decodeSession, encodeSession, FRAME_PREFIX } from '../sessionCodec.js';
import { SessionRepo } from '../d1.js';

function fixture() {
  const session = createSession(initPlayer({
    name: '高原 🌲', traitIds: ['tactical-mind', 'scapegoat', 'support-soul'], backgroundId: '',
  }), 520);
  const currentEvent = toPublicEvent(getEventById('routine-standard')!);
  const { result } = applyChoice({ ...session, phase: 'event', currentEvent }, 'structured-training', 20);
  session.history = Array.from({ length: 145 }, (_, i) => ({
    ...result, round: i + 1, playedRound: i + 1, narrative: '第 ' + i + ' 周\n回顾 🍀',
  }));
  session.weeklyNews = Array.from({ length: 160 }, (_, i) => ({
    id: 'n-' + i, eventId: 'news-' + i, type: 'broadcast', title: '赛季播报',
    narrative: '第 ' + i + ' 周\n赛况', createdAt: result.createdAt,
  }));
  return session;
}

async function gzipV1(json: string) {
  const zipped = new Response(json).body!.pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(zipped).arrayBuffer());
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return 'session-gzip-v1:' + btoa(binary);
}

describe('session archive', () => {
  it('reads legacy gzip and framed pages even without an in-memory copy', async () => {
    const source = fixture();
    const expected = JSON.parse(JSON.stringify(source));
    const legacy = await gzipV1(JSON.stringify(source));
    expect(await decodeSession(legacy)).toEqual(expected);
    const parts = (await encodeSession(source)).split('\n');
    expect(parts[0]?.startsWith(FRAME_PREFIX)).toBe(true);
    // Build a new cold block independent of the encoder's warm cache.
    expected.history[0].narrative = '来自另一台服务器';
    const records = { history: expected.history, weeklyNews: expected.weeklyNews };
    parts[2] = (await gzipV1(JSON.stringify(records))).slice('session-gzip-v1:'.length);
    expect(await decodeSession(parts.join('\n'))).toEqual(expected);
  });

  it('reuses only matching immutable prefixes and supports replacement, appending and truncation', async () => {
    const original = fixture();
    const encoded = await encodeSession(original);
    const session = await decodeSession(encoded);
    const independent = await decodeSession(encoded);
    expect(session.player).not.toBe(independent.player);
    expect(session.worldClubs).not.toBe(independent.worldClubs);
    expect(session.history).not.toBe(independent.history);
    expect(Object.isFrozen(session.history[0]?.passiveEffects)).toBe(true);
    expect(Object.isFrozen(original.history[0])).toBe(false);
    session.history.push({ ...session.history[0]!, eventId: 'extra' });
    session.weeklyNews!.push({ ...session.weeklyNews![0]!, id: 'extra' });
    const appended = await encodeSession(session);
    expect(appended.split('\n')[2]).toBe(encoded.split('\n')[2]);
    expect(await decodeSession(appended)).toEqual(session);
    expect(independent.history).toHaveLength(145);
    session.history[1] = { ...session.history[1]!, narrative: '替换一条' };
    session.weeklyNews!.splice(2, 5);
    const replaced = await encodeSession(session);
    expect(replaced.split('\n')[2]).not.toBe(encoded.split('\n')[2]);
    expect(await decodeSession(replaced)).toEqual(session);
    expect(await decodeSession(encoded)).toEqual(independent);
  });

  it('keeps ordering across multiple pages and a final unsealed tail', async () => {
    const current = await decodeSession(await encodeSession(fixture()));
    current.history.push(...current.history.map((item) => ({ ...item, eventId: item.eventId + '-copy' })));
    const second = await encodeSession(current);
    expect(second.split('\n')).toHaveLength(4);
    const fromDisk = await decodeSession(second);
    fromDisk.weeklyNews!.push({ ...fromDisk.weeklyNews![0]!, id: 'last' });
    const next = await encodeSession(fromDisk);
    expect(next.split('\n').slice(2)).toEqual(second.split('\n').slice(2));
    expect(await decodeSession(next)).toEqual(fromDisk);
  });

  it('keeps the action header and immutable pages when the world outgrows the plain row', async () => {
    const session = fixture();
    session.worldClubs!.processedTickKeysByClubId.test = ['完整赛季'.repeat(160000)];
    const previous = await gzipV1(JSON.stringify(session));
    const data = await encodeSession(await decodeSession(previous));
    const [head, body, page] = data.split('\n');
    expect(head?.startsWith(FRAME_PREFIX)).toBe(true);
    expect(JSON.parse(head!.slice(FRAME_PREFIX.length)).player.name).toEqual(session.player.name);
    expect(body?.startsWith('body-gzip-v1:')).toBe(true);
    expect(new TextEncoder().encode(data).length).toBeLessThan(1_800_000);
    const copy = await decodeSession(data);
    expect(copy).toEqual(JSON.parse(JSON.stringify(session)));
    copy.player.stress += 1;
    copy.weeklyNews!.push({...copy.weeklyNews![0]!,id:'extra'});
    const next = await encodeSession(copy);
    expect(next.split('\n')[2]).toEqual(page);
    expect(await decodeSession(next)).toEqual(copy);
  });

  it('never serves a stale archive or player on a corrupt row', async () => {
    const session = fixture();
    let data = await encodeSession(session);
    const repo = new SessionRepo({ prepare: () => ({
      bind: () => ({ first: async () => ({ data }) }),
    }) } as unknown as D1Database);
    expect((await repo.load(session.id))?.history).toHaveLength(145);
    data = data.split('\n').slice(0, 2).join('\n') + '\n!invalid!';
    expect(await repo.load(session.id)).toBeNull();
  });
});
