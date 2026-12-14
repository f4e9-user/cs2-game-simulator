import type { GameSession } from '../types.js';

// V2 is still a single atomic D1 row. JSON strings cannot contain literal
// newlines, so SQLite can access the current player without touching the world
// and the history. Old plain JSON and whole-session gzip saves remain readable.
const GZIP_PREFIX = 'session-gzip-v1:';
export const FRAME_PREFIX = 'session-parts-v2:';
const BODY_GZIP_PREFIX = 'body-gzip-v1:';
const MAX_FRAME_BYTES = 1_800_000;
const SPLIT_AT = 512_000;
const PAGE_SIZE = 128;
const encoder = new TextEncoder();

export type ActionHead = Omit<GameSession, 'history' | 'weeklyNews' | 'worldClubs' | 'leaderboard'
  | 'activeTournamentInstance' | 'tournamentHistory' | 'transferHistory' | 'transferRumors'>;
type Archive = Required<Pick<GameSession, 'history' | 'weeklyNews'>>;
type Body = Omit<GameSession, keyof ActionHead>;

async function pack(json: string): Promise<string> {
  const stream = new Response(json).body!.pipeThrough(new CompressionStream('gzip'));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = '';
  for (let i = 0; i < compressed.length; i += 8192) {
    binary += String.fromCharCode(...compressed.subarray(i, i + 8192));
  }
  return btoa(binary);
}

async function unpack<T>(data: string): Promise<T> {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const stream = new Response(bytes).body!.pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).json<T>();
}

// Only immutable history/news records are shared. Every lookup uses the exact
// bytes just read from D1, never a session id, round, or timestamp. Players,
// mutable lists, world state and unsealed records are fresh for every request.
type Page = { records: Archive; data: string; bytes: number };
const pages = new Map<string, Page>();
const origins = new WeakMap<object, Page>();
let cachedBytes = 0;
const MAX_CACHE_BYTES = 10_000_000;

function freezeRecord(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  for (const item of Object.values(value)) freezeRecord(item);
  Object.freeze(value);
}

function remember(data: string, records: Archive, bytes = encoder.encode(JSON.stringify(records)).length): Page {
  const present = pages.get(data);
  if (present) return present;
  if (!Array.isArray(records.history) || !Array.isArray(records.weeklyNews)) throw new Error('Invalid archive');
  const first = records.history[0] ?? records.weeklyNews[0];
  if (!first) throw new Error('Empty archive');
  const page = { data, records, bytes };
  freezeRecord(records);
  origins.set(first, page);
  // Keep the last few careers at most. Cold workers reconstruct all pages from
  // the row itself. The limit is based on uncompressed JSON, not gzip size.
  pages.set(data, page);
  cachedBytes += bytes;
  while (cachedBytes > MAX_CACHE_BYTES) {
    const oldest = pages.values().next().value!;
    pages.delete(oldest.data);
    cachedBytes -= oldest.bytes;
  }
  return page;
}

function samePrefix<T>(items: T[], offset: number, prefix: T[]) {
  return prefix.every((item, i) => items[i + offset] === item);
}

export async function encodeSession(session: GameSession): Promise<string> {
  const { history, weeklyNews, worldClubs, leaderboard, activeTournamentInstance,
    tournamentHistory, transferHistory, transferRumors, ...head } = session;
  const news = weeklyNews ?? [];
  if (history.length + news.length < PAGE_SIZE) {
    const json = JSON.stringify(session);
    if (json.length < SPLIT_AT / 3 || encoder.encode(json).length < SPLIT_AT) return json;
  }
  const blocks: string[] = [];
  let i = 0, j = 0;
  // Reuse sealed prefixes across array spreads, but never if an entry was
  // removed, replaced or reordered. A new choice appends to the small tail.
  for (;;) {
    const first = history[i] ?? news[j];
    const page = first && origins.get(first);
    if (!page || !samePrefix(history, i, page.records.history) || !samePrefix(news, j, page.records.weeklyNews)) break;
    blocks.push(page.data);
    i += page.records.history.length;
    j += page.records.weeklyNews.length;
  }
  let recent = history.slice(i);
  let bulletins = weeklyNews?.slice(j);
  if (recent.length + (bulletins?.length ?? 0) >= PAGE_SIZE) {
    const json = JSON.stringify({ history: recent, weeklyNews: bulletins ?? [] });
    const data = await pack(json);
    // Never freeze the active engine's result objects.
    if (!pages.has(data)) remember(data, JSON.parse(json) as Archive, encoder.encode(json).length);
    blocks.push(data);
    recent = [];
    if (bulletins) bulletins = [];
  }
  const body: Body = { history: recent, weeklyNews: bulletins, worldClubs, leaderboard,
    activeTournamentInstance, tournamentHistory, transferHistory, transferRumors };
  const first = FRAME_PREFIX + JSON.stringify(head);
  const second = JSON.stringify(body);
  const framed = [first, second, ...blocks].join('\n');
  if (encoder.encode(framed).length <= MAX_FRAME_BYTES) return framed;
  // A long-running world can fill a row even with compressed history. Keep
  // the action header directly addressable and reuse the sealed pages. Only
  // re-compress the mutable body on writes that actually change the world.
  const compact = [first, BODY_GZIP_PREFIX + await pack(second), ...blocks].join('\n');
  if (encoder.encode(compact).length <= MAX_FRAME_BYTES) return compact;
  return GZIP_PREFIX + await pack(JSON.stringify(session));
}

export async function decodeSession(data: string): Promise<GameSession> {
  if (data.startsWith(GZIP_PREFIX)) return unpack<GameSession>(data.slice(GZIP_PREFIX.length));
  if (!data.startsWith(FRAME_PREFIX)) return JSON.parse(data) as GameSession;
  const [first, second, ...blocks] = data.split('\n');
  const head = JSON.parse(first!.slice(FRAME_PREFIX.length)) as ActionHead;
  const body = second!.startsWith(BODY_GZIP_PREFIX)
    ? await unpack<Body>(second!.slice(BODY_GZIP_PREFIX.length))
    : JSON.parse(second!) as Body;
  const history: Archive['history'] = [];
  const news: Archive['weeklyNews'] = [];
  for (const block of blocks) {
    const { records } = pages.get(block) ?? remember(block, await unpack<Archive>(block));
    for (const item of records.history) history.push(item);
    for (const item of records.weeklyNews) news.push(item);
  }
  return {
    ...head, ...body, history: history.concat(body.history),
    ...(body.weeklyNews && { weeklyNews: news.concat(body.weeklyNews) }),
  };
}
