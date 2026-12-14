import { describe, expect, it } from 'vitest';
import app from '../../index.js';
import { RULES_META } from '../../engine/constants.js';
import { generateTeamOffer, joinTeamFromOffer, renewalQuote } from '../../engine/club.js';
import { directorOptions } from '../../engine/worldDirector.js';
import { activateClubRuntime } from '../../engine/worldClubs.js';
import { buildYearTournaments } from '../../data/tournaments.js';
import { getEventById } from '../../data/events/index.js';
import { applyChoice, createSession, initPlayer } from '../../engine/gameEngine.js';
import { buildRoleDebug } from '../../engine/debugPayload.js';
import { buildSessionPayload } from '../../engine/insights/index.js';
import { checkTournamentPromotion } from '../../engine/stages.js';
import { toPublicEvent } from '../../engine/events.js';
import { FRAME_PREFIX } from '../../storage/sessionCodec.js';
import { SessionRepo } from '../../storage/d1.js';
import type { WeeklyChoiceResponse, WeeklySessionView } from '../../../../shared/types.js';
import { canWithdrawTournament, withdrawalPenalties } from '../../../../shared/tournamentWithdrawal.js';
import type { Env, GameSession, RoundResult } from '../../types.js';

class MemoryStatement {
  private values: unknown[] = [];

  constructor(
    private readonly sessions: Map<string, string>,
    private readonly query: string,
  ) {}

  bind(...values: unknown[]): MemoryStatement {
    this.values = values;
    return this;
  }

  async run(): Promise<object> {
    if (this.query.includes('INSERT INTO sessions')) {
      this.sessions.set(String(this.values[0]), String(this.values[6]));
    } else if (this.query.includes('UPDATE sessions')) {
      const [header, , , id, , expected] = this.values.map(String);
      const previous = this.sessions.get(id!);
      if (!previous?.startsWith(expected!)) return { meta: { changes: 0 } };
      this.sessions.set(id!, header + previous.slice(expected!.length - 1));
      return { meta: { changes: 1 } };
    }
    return {};
  }

  async first<T>(): Promise<T | null> {
    if (this.query.includes('SELECT data FROM sessions WHERE id = ?')) {
      const id = this.values[0];
      const session = typeof id === 'string' ? this.sessions.get(id) : undefined;
      if (!session) return null;
      const justHeader = this.query.includes('SELECT CASE') && session.startsWith(FRAME_PREFIX);
      return { data: justHeader ? session.slice(0, session.indexOf('\n')) : session } as T;
    }
    return null;
  }

  async all<T>(): Promise<{ results: T[] }> {
    return { results: [] };
  }
}

function makeEnv(): Env {
  const sessions = new Map<string, string>();
  return {
    DB: {
      prepare(query: string) {
        return new MemoryStatement(sessions, query);
      },
    } as unknown as D1Database,
    KV: {
      get: async () => null,
      put: async () => undefined,
      delete: async () => undefined,
      list: async () => ({ keys: [], list_complete: true, cursor: undefined }),
    } as unknown as KVNamespace,
    AI_PROVIDER: 'none',
  } as Env;
}

function makeExecutionContext(): ExecutionContext {
  return {
    waitUntil: () => undefined,
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext;
}

describe('game routes', () => {
  it('returns backend role profile metadata without money stats', async () => {
    const res = await app.request('https://localhost/api/game/meta/role-profiles');
    const body = await res.json() as {
      roleProfiles?: Array<{
        role: string;
        primaryStats: string[];
        secondaryStats: string[];
        eventThemes: string[];
      }>;
      error?: string;
    };

    expect(res.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.roleProfiles).toHaveLength(5);
    expect(body.roleProfiles?.map((profile) => profile.role).sort()).toEqual([
      'AWPer',
      'Entry',
      'IGL',
      'Lurker',
      'Support',
    ]);
    expect(body.roleProfiles?.flatMap((profile) => [
      ...profile.primaryStats,
      ...profile.secondaryStats,
    ])).not.toContain('money');
  });

  it('returns centralized game rules metadata', async () => {
    const res = await app.request('https://localhost/api/game/meta/rules');
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual(RULES_META);
  });

  describe('life story and development', () => {
    const base = 'https://localhost/api/game';
    const post = (body: unknown, token?: string) => ({
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    const start = (env: Env, lifeStory: unknown = { mode: 'career', roll: 8 }) =>
      app.request(`${base}/start`, post({
        name: '南风', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], lifeStory,
      }), env, makeExecutionContext());
    const expectPrivateTalent = (payload: unknown) => {
      expect(JSON.stringify(payload)).not.toMatch(/"(?:talent|ceilings|peakAge)":/);
    };

    it('checks the token and week before a career decision or routine and keeps public opinion private', async () => {
      const env = makeEnv();
      const opened = await (await start(env)).json() as GameSession & { sessionId:string };
      const url = base + '/' + opened.sessionId;
      const repo = new SessionRepo(env.DB);
      const saved = (await repo.load(opened.sessionId))!;
      saved.sentiment = 18;
      await repo.save(saved);
      const send = (endpoint: string, body: unknown, token = opened.apiToken) =>
        app.request(url + '/' + endpoint,post(body,token),env,makeExecutionContext());
      const command = {domain:'life',command:{type:'goal',id:'prove',round:0}};
      expect((await send('career',command,'bad-token')).status).toBe(401);
      expect((await send('career',{...command,command:{...command.command,round:1}})).status).toBe(409);
      expect((await send('action?view=weekly',{actionId:'action-fitness',round:1})).status).toBe(409);
      expect((await send('replay-last-week-actions',{round:1})).status).toBe(409);
      const chosen=await send('career',command);
      expect(chosen.status).toBe(200);
      expect(await chosen.json()).toMatchObject({player:{life:{goal:{id:'prove',season:1}}}});
      expect((await send('career',command)).status).toBe(400);
      expect((await send('action?view=weekly',{actionId:'action-fitness',round:0})).status).toBe(200);
      expect((await repo.load(saved.id))?.sentiment).toBe(18);
      for(const suffix of ['', '?view=weekly']) {
        const response=await app.request(url+suffix,{},env);
        expect(await response.json()).not.toHaveProperty('sentiment');
      }
    });

    it('authenticates the world view and previews a public roster without advancing the save', async () => {
      const env = makeEnv();
      const opened = await (await start(env)).json() as GameSession & { sessionId: string };
      const url = base + '/' + opened.sessionId;
      const repo = new SessionRepo(env.DB);
      const saved = await repo.load(opened.sessionId);
      const view = (token: string) => app.request(url + '?view=world', {
        headers: { authorization: 'Bearer ' + token },
      }, env);
      expect((await view('bad-token')).status).toBe(401);
      const response = await view(opened.apiToken);
      expect(response.status).toBe(200);
      const body = await response.json() as import('../../../../shared/worldOverview.js').WorldOverview;
      expect(body.watchlist).toHaveLength(8);
      expect(body.clubs['club-starforge']?.roster).toHaveLength(7);
      expectPrivateTalent(body);
      expect(JSON.stringify(body)).not.toMatch(/"(?:stats|apiToken|player|history|growthSpent|sentiment)":/);
      expect(await repo.load(opened.sessionId)).toEqual(saved);
      const weekly = await app.request(url + '?view=weekly', {}, env);
      expect(await weekly.json()).not.toHaveProperty('clubs');
    });

    it('returns only released league posts, distinct from the model feed and private yearly records', async () => {
      const env = makeEnv();
      const repo = new SessionRepo(env.DB);
      const opened = await (await start(env)).json() as GameSession & {sessionId: string};
      const saved = (await repo.load(opened.sessionId))!;
      const posts = [{id:'mic', kind:'interview' as const, role:'职业选手' as const, author:'新秀',
        season:1, week:1, text:'今晚和队友吃饭。'}];
      saved.worldClubs!.media = { posts };
      saved.worldClubs!.annualRanking = { season:1, records:{}, played:['private-draw-id'], history:[] };
      await repo.save(saved);
      const url = base + '/' + opened.sessionId;
      const media = (token:string) => app.request(url + '?view=media', {
        headers:{authorization:'Bearer ' + token},
      }, env);
      expect((await media('invalid')).status).toBe(401);
      expect(await (await media(opened.apiToken)).json()).toEqual({posts});
      expect(await (await media(opened.apiToken)).json()).toEqual({posts});
      expect((await (await app.request(url,{},env)).text())).not.toMatch(/private-draw-id|今晚和队友吃饭/);
      expect(await repo.load(saved.id)).toEqual(saved);
    });

    it('keeps private club accounts and unresolved owner plans out of every player view and old offers', async () => {
      const env = makeEnv();
      const repo = new SessionRepo(env.DB);
      const opened = (await (await start(env)).json()) as GameSession & { sessionId: string };
      const url = base + '/' + opened.sessionId;
      const saved = (await repo.load(opened.sessionId))!;
      const own = 'club-meteor-prime';
      const other = 'club-titan-corp';
      saved.player.stage = 'pro';
      saved.player = joinTeamFromOffer(saved, saved.player, generateTeamOffer(own, saved), {
        contractDispute: false,
      });
      const s = activateClubRuntime(saved, other, 'test');
      const pool = s.worldClubs!;
      for (const club of Object.values(pool.runtimeByClubId)) {
        Object.assign(club.business!, { season: 1, transferBudget: 7654321, reason: '内部财报专用字段' });
      }
      pool.league = {
        season: 1,
        regions: [],
        ownerReview: { season: 2, orgId: other, clubId: other },
        closures: [
          {
            season: 1,
            clubId: 'seat',
            orgId: 'former',
            name: '旧队',
            tier: 'pro',
            region: '欧洲',
            balance: -4567891,
            successorId: 'new',
            successorName: '新队',
            successorTier: 'semi-pro',
            successorRegion: '欧洲',
          },
        ],
      };
      s.player.pendingOffer = Object.assign(generateTeamOffer(other, s), { capital: 1234567 });
      const legacy = {
        id: 'business:2:0',
        eventId: 'business:2:0',
        type: 'broadcast' as const,
        title: '联赛动态',
        narrative: '旧队 公布新赛季预算。老板注资 7654321 元救急。',
        createdAt: '2026-12-14',
      };
      s.weeklyNews = [legacy];
      const quote = renewalQuote(s);
      await repo.save(s);
      const visible = (body: unknown) => {
        expect(JSON.stringify(body)).not.toMatch(
          /"(?:business|ownerCapital|ownerReview|transferBudget|payroll|budget|capital|deficitYears)":|7654321|4567891|1234567|内部财报专用字段/,
        );
      };
      visible(buildSessionPayload(s, { player: s.player, weeklyNews: s.weeklyNews, worldClubs: s.worldClubs }));
      visible(directorOptions(s));
      const auth = { headers: { authorization: 'Bearer ' + s.apiToken } };
      for (const path of ['', '?view=weekly', '?view=play', '?view=world', '/clubs', '/social-feed']) {
        const response = await app.request(url + path, auth, env, makeExecutionContext());
        expect(response.status).toBe(200);
        const data = (await response.json()) as GameSession & { league?: { closures: { name: string }[] } };
        visible(data);
        if (path === '?view=world') expect(data.league?.closures[0]?.name).toBe('旧队');
        if (!path || path === '?view=weekly') {
          expect(data.player.management?.renewalEstimate).toBe(quote);
          expect(data.player.pendingOffer?.monthlySalary).toBe(s.player.pendingOffer.monthlySalary);
          expect(data.weeklyNews?.[0]?.narrative).toContain('追加了投入');
        }
      }
      visible(await (await app.request(base + '/meta/clubs', {}, env)).json());
      const debug = await app.request('https://localhost/api/debug/sessions/' + s.id, {}, env);
      expect(debug.status).toBe(200);
      visible(await debug.json());
      const reread = (await repo.load(s.id))!;
      expect(reread.worldClubs!.runtimeByClubId[other]!.business!.transferBudget).toBe(7654321);
      expect(reread.worldClubs!.league?.ownerReview).toEqual(pool.league.ownerReview);
      expect(reread.player.management?.budget).toBeDefined();
      expect(reread.weeklyNews![0]).toEqual(legacy);
      const end = await app.request(url + '/end-career', post({}, s.apiToken), env);
      expect(end.status).toBe(200);
      visible(await end.json());
    });

    it('keeps current club announcements visible during busy transfer weeks, including after a compact action', async () => {
      const env = makeEnv();
      const repo = new SessionRepo(env.DB);
      const s = createSession(
        initPlayer({ name: '林长', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '' }),
        42,
      );
      const clubId = 'club-meteor-prime';
      s.player.stage = 'pro';
      s.player = joinTeamFromOffer(s, s.player, generateTeamOffer(clubId, s), { contractDispute: false });
      const id = 'club-news:1:' + clubId + ':rumour';
      s.weeklyNews = Array.from({ length: 130 }, (_, i) => ({
        id: String(i),
        eventId: String(i),
        title: '联赛消息',
        narrative: '动态',
        type: 'broadcast' as const,
        createdAt: '2026-12-14',
      }));
      s.weeklyNews.splice(120, 0, {
        id,
        eventId: id,
        title: '媒体爆料｜出资方考虑撤资',
        narrative: '俱乐部暂未回应。',
        type: 'broadcast',
        createdAt: '2026-12-14',
        source: { kind: 'broadcast', year: s.player.year, week: s.player.week, clubId },
      });
      await repo.save(s);
      const url = base + '/' + s.id;
      const action = await app.request(
        url + '/action?view=weekly',
        post({ actionId: 'action-rest-day', round: s.player.round }, s.apiToken),
        env,
      );
      expect(action.status).toBe(200);
      const result = (await action.json()) as { player: GameSession['player'] };
      expect(result.player.management).not.toHaveProperty('budget');
      expect(result.player.management?.renewalEstimate).toBeGreaterThan(0);
      const news = (await (await app.request(url + '?view=weekly', {}, env)).json()) as WeeklySessionView;
      expect(news.weeklyNews).toHaveLength(8);
      expect(news.weeklyNewsTotal).toBe(131);
      expect(news.weeklyNews?.at(-1)?.eventId).toBe(id);
      const raw = await repo.load(s.id);
      expect(raw!.weeklyNews).toEqual(s.weeklyNews);
      expect(raw!.player.management?.budget).toBeDefined();
    });

    it('persists the hidden roll but omits it from new, full, weekly, debug and retired views', async () => {
      const env = makeEnv();
      const res = await start(env);
      expect(res.status).toBe(200);
      const started = await res.json() as GameSession & { sessionId: string };
      expectPrivateTalent(started);
      expect(started.player).toMatchObject({
        age: 16, lifeStory: { mode: 'career', path: 'quick' },
        development: { passion: started.player.lifeStory!.passion, careerMatches: 0 },
      });
      const repo = new SessionRepo(env.DB);
      const saved = await repo.load(started.sessionId);
      expect(saved?.talent).toMatchObject({
        ceilings: { agility: expect.any(Number) }, peakAge: expect.any(Number),
      });
      const debug = buildSessionPayload(saved!, {
        includeDebugFields: true,
        debugRole: buildRoleDebug(saved!.player, saved!.history),
      });
      expect(debug.debugRole).toBeDefined();
      expectPrivateTalent(debug);
      const url = `${base}/${started.sessionId}`;
      for (const suffix of ['', '?view=weekly']) {
        const view = await app.request(url + suffix, {}, env);
        expect(view.status).toBe(200);
        const body = await view.json() as WeeklySessionView;
        expect(body.player.lifeStory).toEqual(started.player.lifeStory);
        expect(body.player.development).toEqual(started.player.development);
        expectPrivateTalent(body);
      }
      const end = await app.request(`${url}/end-career`, post({}, started.apiToken), env);
      expect(end.status).toBe(200);
      expectPrivateTalent(await end.json());
      const summary = await app.request(`${url}/summary`, {
        headers: { authorization: `Bearer ${started.apiToken}` },
      }, env, makeExecutionContext());
      expect(summary.status).toBe(200);
      expectPrivateTalent(await summary.json());
      expect((await repo.load(started.sessionId))?.talent).toEqual(saved!.talent);
    });

    it('rejects client-supplied potential and incomplete childhood choices', async () => {
      const env = makeEnv();
      for (const lifeStory of [
        { mode: 'career', ceilings: { agility: 20 } },
        { mode: 'realistic', path: 'play', answers: [] },
      ]) {
        expect((await start(env, lifeStory)).status).toBe(400);
      }
    });

    it('requires authorization and a valid command before spending action points on a drill', async () => {
      const env = makeEnv();
      const started = await (await start(env)).json() as GameSession & { sessionId: string };
      const repo = new SessionRepo(env.DB);
      const saved = await repo.load(started.sessionId);
      const drill = { type: 'drill', skill: 'calling' };
      const send = (command: unknown, token?: string) =>
        app.request(`${base}/${started.sessionId}/development`, post(command, token), env);
      expect((await send(drill)).status).toBe(401);
      expect((await send(drill, 'invalid')).status).toBe(401);
      for (const command of [
        { type: 'drill', skill: '__proto__' },
        { type: 'hire', role: 'constructor' },
        { type: 'plan', season: 0, plan: 'balance' },
        { type: 'reroll' },
      ]) {
        expect((await send(command, started.apiToken)).status).toBe(400);
      }
      expect((await repo.load(started.sessionId))?.player).toEqual(saved!.player);
      const res = await send(drill, started.apiToken);
      expect(res.status).toBe(200);
      const body = await res.json() as Pick<GameSession, 'player'>;
      expectPrivateTalent(body);
      expect(body.player.actionPoints).toBe(started.player.actionPoints - 30);
      expect(body.player.development?.form.calling).toBeGreaterThan(0);
      expect((await send(drill, started.apiToken)).status).toBe(400);
      const reloaded = await repo.load(started.sessionId);
      expect(reloaded?.player.development).toEqual(body.player.development);
      expect(reloaded?.player.actionPoints).toBe(body.player.actionPoints);
      expect(reloaded?.talent).toEqual(saved!.talent);
    });

    it('authenticates both finance routes and rejects malformed trades without changing cash', async () => {
      const env = makeEnv();
      const s = await (await start(env)).json() as GameSession;
      const repo = new SessionRepo(env.DB);
      const initial = (await repo.load(s.id))!.player;
      const buy = { type: 'buy', round: 0, amount: 2, stockPercent: 50 };
      for (const [path, body] of [['investment', buy], ['economy', { action: 'stream', round: 0 }]] as const) {
        for (const token of [undefined, 'wrong']) {
          expect((await app.request(`${base}/${s.id}/${path}`, post(body, token), env)).status).toBe(401);
        }
      }
      for (const command of [{ ...buy, amount: -1 }, { ...buy, stockPercent: 120 }, { ...buy, round: 1 }]) {
        expect((await app.request(`${base}/${s.id}/investment`, post(command, s.apiToken), env)).status).toBe(400);
      }
      expect((await repo.load(s.id))!.player).toEqual(initial);
    });

    it('books trades and streams in a legacy save, settles the week once and credits a full sale', async () => {
      const env = makeEnv();
      const repo = new SessionRepo(env.DB);
      const s = createSession(initPlayer({
        name: '旧档收支', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
      }), 9017);
      Object.assign(s.player, { fame: 0, actionPoints: 100, year: 4, week: 1, round: 144 });
      s.player.stats.money = 100;
      delete s.player.economy;
      delete s.player.investment;
      await repo.save(s);
      const send = (path: string, body: unknown) =>
        app.request(`${base}/${s.id}/${path}`, post(body, s.apiToken), env, makeExecutionContext());
      const getPlayer = async (path: string, body: unknown) => {
        const response = await send(path, body);
        const payload = await response.json() as Pick<GameSession, 'player'>;
        expect(response.status).toBe(200);
        expectPrivateTalent(payload);
        return payload.player;
      };
      const round = s.player.round;
      const buy = { round, type: 'buy', amount: 40, stockPercent: 50 };
      const bought = await getPlayer('investment', buy);
      expect(bought.investment).toMatchObject({ round, stockYuan: 20_000, fundYuan: 20_000, costYuan: 40_000 });
      expect(bought.stats.money).toBe(60);
      expect(bought.economy?.pending?.investment).toBe(-40);
      expect((await send('investment', buy)).status).toBe(400);
      const stream = { round, action: 'stream' };
      const streamed = await getPlayer('economy', stream);
      expect(streamed.actionPoints).toBe(70);
      expect(streamed.stats.money).toBe(62);
      expect(streamed.fame).toBe(0);
      expect(streamed.economy).toMatchObject({ heat: 4, pending: { investment: -40, media: 2 }, broadcasts: 1 });
      expect((await send('economy', stream)).status).toBe(400);
      const active = (await repo.load(s.id))!;
      expect(active.player).toEqual(streamed);
      await repo.save({ ...active, phase: 'event', currentEvent: toPublicEvent(getEventById('routine-standard')!) });
      const next = await getPlayer('choice?view=weekly', { choiceId: 'rest-day' });
      expect(next.round).toBe(round + 1);
      expect(next.investment?.quotes).toHaveLength(2);
      expect(next.investment?.round).toBe(round + 1);
      expect(next.economy?.accounts).toHaveLength(1);
      expect(next.economy?.accounts[0]).toMatchObject({
        round: round + 1, opening: 100, closing: next.stats.money, media: 2, investment: -40,
      });
      expect(next.economy?.pending).toBeUndefined();
      expect((await send('economy', { ...stream, round: next.round })).status).toBe(400);
      expect((await send('investment', buy)).status).toBe(400);
      const cash = Math.round((next.investment!.stockYuan + next.investment!.fundYuan) / 1000);
      const exit = { type: 'sell', percent: 100, round: next.round };
      const sold = await getPlayer('investment', exit);
      expect(sold.stats.money).toBe(next.stats.money + cash);
      expect(sold.investment).toMatchObject({ stockYuan: 0, fundYuan: 0, costYuan: 0, realizedYuan: (cash - 40) * 1000 });
      expect(sold.economy?.pending?.investment).toBe(cash);
      expect((await send('investment', exit)).status).toBe(400);
      expect((await repo.load(s.id))!.player).toEqual(sold);
    });
  });

  it('returns all tournaments for the current year', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Tournament List Tester',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string };

    const sessionRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const session = await sessionRes.json() as GameSession;
    const year = session.player.year ?? 1;
    const currentWeek = 13;
    const tournament = buildYearTournaments(year)[0]!;
    const endedSession: GameSession = {
      ...session,
      player: {
        ...session.player,
        week: currentWeek,
      },
      worldClubs: {
        season: session.worldClubs?.season ?? year,
        activeClubIds: session.worldClubs?.activeClubIds ?? [],
        relevantClubIds: session.worldClubs?.relevantClubIds ?? [],
        staticClubIds: session.worldClubs?.staticClubIds ?? [],
        runtimeByClubId: session.worldClubs?.runtimeByClubId ?? {},
        processedTickKeysByClubId: session.worldClubs?.processedTickKeysByClubId ?? {},
        seasonSummaries: session.worldClubs?.seasonSummaries,
        tournamentSnapshots: [{
          id: 'snapshot-test',
          tournamentId: tournament.id,
          tournamentName: tournament.displayName,
          tier: tournament.tier,
          year,
          signupWeek: 1,
          resultYear: year,
          resultWeek: 2,
          round: 99,
          participants: [],
          championClubId: 'club-cyber-academy',
          runnerUpClubId: 'club-apex-gaming',
          finalScore: '2-1',
          createdAt: new Date(0).toISOString(),
        }],
      },
    };
    await env.DB.prepare(
      'INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(endedSession.id, endedSession.player.name, endedSession.player.stage, endedSession.player.round, endedSession.status, endedSession.ending ?? null, JSON.stringify(endedSession), endedSession.createdAt, endedSession.updatedAt)
      .run();

    const res = await app.request(`https://localhost/api/game/${started.sessionId}/tournaments/all`, {}, env);
    const body = await res.json() as {
      year?: number;
      week?: number;
      playerStage?: string;
      tournaments?: Array<{ id: string; isEnded?: boolean; championName?: string | null; runnerUpName?: string | null }>;
      error?: string;
    };

    expect(res.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.year).toBe(year);
    expect(body.week).toBe(currentWeek);
    expect(body.tournaments).toHaveLength(buildYearTournaments(year).length);
    expect(body.tournaments?.[0]).toMatchObject({
      isEnded: true,
      championName: '龙腾电竞青训',
      runnerUpName: 'Apex Gaming',
    });
  });

  it('derives opening experience from traits when starting with client stats', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Scene Kid Starter',
        traitIds: ['scene-kid', 'aim-god', 'tactical-mind'],
        stats: {
          intelligence: 5,
          agility: 6,
          mentality: 4,
          constitution: 3,
          experience: 0,
          money: 0,
        },
      }),
    }, env);
    const body = await startRes.json() as { player?: GameSession['player']; error?: string };

    expect(startRes.status, JSON.stringify(body)).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.player?.stats.experience).toBe(1);
  });

  it('replays last-week routine actions through the game route and persists partial success', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Routine Route Tester',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string };
    const sessionRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const session = await sessionRes.json() as GameSession;
    const seeded: GameSession = {
      ...session,
      player: {
        ...session.player,
        actionPoints: 40,
        lastWeekRoutineActions: ['action-meditation', 'action-fitness'],
        currentWeekRoutineActions: [],
      },
    };
    await env.DB.prepare(
      'INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(seeded.id, seeded.player.name, seeded.player.stage, seeded.player.round, seeded.status, seeded.ending ?? null, JSON.stringify(seeded), seeded.createdAt, seeded.updatedAt)
      .run();

    const res = await app.request(`https://localhost/api/game/${started.sessionId}/replay-last-week-actions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${session.apiToken}`,
      },
    }, env);
    const body = await res.json() as {
      player?: GameSession['player'];
      replayResults?: Array<{ actionId: string }>;
      replayStopped?: { index: number; actionId: string; reason: string } | null;
      error?: string;
    };

    expect(res.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.replayResults?.map((result) => result.actionId)).toEqual(['action-meditation']);
    expect(body.replayStopped).toEqual({
      index: 1,
      actionId: 'action-fitness',
      reason: '行动力不足',
    });
    expect(body.player?.currentWeekRoutineActions).toEqual(['action-meditation']);

    const saved = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const savedBody = await saved.json() as GameSession;
    expect(savedBody.player.currentWeekRoutineActions).toEqual(['action-meditation']);
  });

  it('persists queued events and weekly news when ending the action phase', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Queue Route Tester',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string; apiToken: string };
    const sessionRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const session = await sessionRes.json() as GameSession;
    const seeded: GameSession = {
      ...session,
      phase: 'action',
      weeklyNews: [
        {
          id: 'seed-news',
          eventId: 'seed-news',
          type: 'broadcast',
          title: '种子新闻',
          narrative: '种子新闻内容',
          createdAt: '2026-01-02T00:00:00.000Z',
        },
      ],
      player: {
        ...session.player,
        round: 12,
        week: 12,
        tags: ['club-origin-mismatch', 'club-exception-strength', 'major-broadcast'],
        pendingApplication: {
          clubId: 'club-cyber-academy',
          clubName: '赛博学院',
          appliedRound: 10,
          responseRound: 12,
        },
      },
    };
    await env.DB.prepare(
      'INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(seeded.id, seeded.player.name, seeded.player.stage, seeded.player.round, seeded.status, seeded.ending ?? null, JSON.stringify(seeded), seeded.createdAt, seeded.updatedAt)
      .run();

    const res = await app.request(`https://localhost/api/game/${started.sessionId}/end-action-phase`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${started.apiToken}`,
      },
    }, env);
    const raw = await res.text();
    const body = JSON.parse(raw) as GameSession & { error?: string };

    expect(res.status, raw).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.currentEvent?.id).toBe('chain-club-response');
    expect(body.queuedEvents ?? []).toHaveLength(0);
    expect(body.weeklyNews?.map((item) => item.eventId)).toContain('seed-news');

    const saved = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const savedBody = await saved.json() as GameSession;
    expect(savedBody.queuedEvents ?? []).toHaveLength(0);
    expect(savedBody.weeklyNews?.map((item) => item.eventId)).toContain('seed-news');
  });

  it('ends a career in place and exposes the final summary afterwards', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Summary Route Tester',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string; apiToken: string };
    const sessionRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const session = await sessionRes.json() as GameSession;
    const history: RoundResult[] = [
      {
        round: 1,
        eventId: 'round-1',
        eventType: 'daily',
        eventTitle: '首周磨合',
        choiceId: 'choice-1',
        choiceLabel: '稳住节奏',
        success: true,
        roll: 18,
        dc: 10,
        narrative: '你稳住了开局。',
        statChanges: {},
        newStats: session.player.stats,
        stageBefore: 'rookie',
        stageAfter: 'rookie',
        tagsAdded: [],
        tagsRemoved: [],
        passiveEffects: [],
        qualificationChanges: [],
        createdAt: '2026-01-01T00:00:00.000Z',
      } as unknown as RoundResult,
      {
        round: 2,
        eventId: 'round-2',
        eventType: 'daily',
        eventTitle: '继续推进',
        choiceId: 'choice-2',
        choiceLabel: '继续冲',
        success: false,
        roll: 6,
        dc: 12,
        narrative: '你在后半程吃到了一次失败。',
        statChanges: {},
        newStats: session.player.stats,
        stageBefore: 'rookie',
        stageAfter: 'rookie',
        tagsAdded: [],
        tagsRemoved: [],
        passiveEffects: [],
        qualificationChanges: [],
        createdAt: '2026-01-02T00:00:00.000Z',
      } as unknown as RoundResult,
    ];
    const seeded: GameSession = {
      ...session,
      phase: 'event',
      currentEvent: {
        id: 'seed-event',
        type: 'daily',
        title: '暂存事件',
        narrative: '临时事件',
        choices: [],
      } as unknown as NonNullable<GameSession['currentEvent']>,
      queuedEvents: [
        {
          id: 'seed-queued-event',
          type: 'daily',
          title: '队列事件',
          narrative: '队列中的事件',
          choices: [],
        } as unknown as NonNullable<GameSession['currentEvent']>,
      ],
      history,
      player: {
        ...session.player,
        stage: 'pro',
        round: 22,
        tournamentChampionships: 2,
        championshipSeries: { pgl: 1, blast: 0, major: 0 },
        pendingMatch: {
          tournamentId: 't1',
          tier: 's',
          name: '预留赛事',
          resolveYear: 1,
          resolveWeek: 1,
          stageIndex: 0,
        },
        pendingApplication: {
          clubId: 'club-x',
          clubName: '测试战队',
          appliedRound: 20,
          responseRound: 22,
        },
        pendingOffer: {
          clubId: 'club-y',
          clubName: '另一个战队',
          tag: 'TY',
          region: 'EU',
          tier: 'pro',
        } as GameSession['player']['pendingOffer'],
      },
    };
    await env.DB.prepare(
      'INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(seeded.id, seeded.player.name, seeded.player.stage, seeded.player.round, seeded.status, seeded.ending ?? null, JSON.stringify(seeded), seeded.createdAt, seeded.updatedAt)
      .run();

    const endRes = await app.request(`https://localhost/api/game/${started.sessionId}/end-career`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${started.apiToken}`,
      },
    }, env);
    const endBody = await endRes.json() as GameSession & { error?: string };

    expect(endRes.status).toBe(200);
    expect(endBody.error).toBeUndefined();
    expect(endBody.status).toBe('ended');
    expect(endBody.ending).toBe('voluntary_retirement');
    expect(endBody.player.stage).toBe('retired');
    expect(endBody.currentEvent).toBeNull();
    expect(endBody.queuedEvents ?? []).toHaveLength(0);
    expect(endBody.player.pendingMatch).toBeNull();
    expect(endBody.player.pendingApplication).toBeNull();
    expect(endBody.player.pendingOffer).toBeNull();

    const saved = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const savedBody = await saved.json() as GameSession;
    expect(savedBody.status).toBe('ended');
    expect(savedBody.ending).toBe('voluntary_retirement');
    expect(savedBody.player.stage).toBe('retired');

    const summaryRes = await app.request(`https://localhost/api/game/${started.sessionId}/summary`, {
      headers: {
        authorization: `Bearer ${started.apiToken}`,
      },
    }, env);
    const summaryBody = await summaryRes.json() as {
      summary?: string; ending?: string; error?: string;
      epilogue?: { source: string; text: string };
    };

    expect(summaryRes.status).toBe(200);
    expect(summaryBody.error).toBeUndefined();
    expect(summaryBody.ending).toBe('voluntary_retirement');
    expect(summaryBody.summary).toContain('完成了 22 回合生涯');
    expect(summaryBody.summary).toContain('主动结束职业生涯');
    expect(summaryBody.summary).not.toContain('voluntary_retirement');
    expect(summaryBody.epilogue?.source).toBe('local');
    expect(summaryBody.epilogue?.text.trim().length).toBeGreaterThan(0);

    const refreshedSummary = await app.request(`https://localhost/api/game/${started.sessionId}/summary`, {
      headers: { authorization: `Bearer ${started.apiToken}` },
    }, env);
    expect(await refreshedSummary.json()).toEqual(summaryBody);
  });

  it('creates bank loans with the requested repayment duration', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Loan Route Tester',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string; apiToken: string };
    const sessionRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const session = await sessionRes.json() as GameSession;
    const seeded: GameSession = {
      ...session,
      player: {
        ...session.player,
        stage: 'youth',
        round: 10,
        creditScore: 80,
        loans: [],
      },
    };
    await env.DB.prepare(
      'INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(seeded.id, seeded.player.name, seeded.player.stage, seeded.player.round, seeded.status, seeded.ending ?? null, JSON.stringify(seeded), seeded.createdAt, seeded.updatedAt)
      .run();

    const res = await app.request(`https://localhost/api/game/${started.sessionId}/loan`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${started.apiToken}`,
      },
      body: JSON.stringify({ amount: 40, durationRounds: 8 }),
    }, env);
    const body = await res.json() as { loan?: GameSession['player']['loans'][number]; error?: string };

    expect(res.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.loan).toMatchObject({
      principal: 40,
      durationRounds: 8,
      interestRate: 0.18,
      issuedRound: 10,
      dueRound: 18,
    });
  });

  it('lets qualified pro teams sign up for A-tier tournaments without qualification tickets', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'A Tier Signup Tester',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string; apiToken: string };
    const sessionRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const session = await sessionRes.json() as GameSession;
    const seeded: GameSession = {
      ...session,
      player: {
        ...session.player,
        stage: 'pro',
        year: 1,
        week: 11,
        fame: 40,
        team: {
          clubId: 'club-dragon-corp',
          name: '龙腾电竞',
          tag: 'DRG',
          region: 'CN',
          tier: 'pro',
          monthlySalary: 65,
          joinedRound: session.player.round,
        },
        qualificationSlots: {},
        teamQualificationSlots: {},
      },
      leaderboard: [{ name: '龙腾电竞', tag: 'DRG', region: 'CN', points: 20, isPlayer: true }],
    };
    await env.DB.prepare(
      'INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(seeded.id, seeded.player.name, seeded.player.stage, seeded.player.round, seeded.status, seeded.ending ?? null, JSON.stringify(seeded), seeded.createdAt, seeded.updatedAt)
      .run();

    const res = await app.request(`https://localhost/api/game/${started.sessionId}/signup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${started.apiToken}`,
      },
      body: JSON.stringify({ tournamentId: 'y1-a-01' }),
    }, env);
    const body = await res.json() as {
      player?: GameSession['player'];
      activeTournamentInstance?: GameSession['activeTournamentInstance'];
      error?: string;
    };

    expect(res.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.player?.pendingMatch?.tournamentId).toBe('y1-a-01');
    expect(body.player?.pendingMatch?.tournamentInstanceId).toBe('y1-a-01:1');
    expect(body.activeTournamentInstance?.playerTeamClubId).toBe('club-dragon-corp');
    expect(body.player?.pendingMatch?.qualificationSlotUsed).toBeUndefined();
  });

  it('lets higher-tier teams sign up for B-tier tournaments without qualification tickets', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'B Tier Signup Tester',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string; apiToken: string };
    const sessionRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const session = await sessionRes.json() as GameSession;
    const seeded: GameSession = {
      ...session,
      player: {
        ...session.player,
        stage: 'second',
        year: 1,
        week: 12,
        fame: 12,
        team: {
          clubId: 'dragon-raiders',
          name: '龙腾电竞',
          tag: 'DRG',
          region: 'CN',
          tier: 'semi-pro',
          monthlySalary: 28,
          joinedRound: session.player.round,
        },
        qualificationSlots: {},
        teamQualificationSlots: {},
      },
      leaderboard: [{ name: '龙腾电竞', tag: 'DRG', region: 'CN', points: 8, isPlayer: true }],
    };
    await env.DB.prepare(
      'INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(seeded.id, seeded.player.name, seeded.player.stage, seeded.player.round, seeded.status, seeded.ending ?? null, JSON.stringify(seeded), seeded.createdAt, seeded.updatedAt)
      .run();

    const res = await app.request(`https://localhost/api/game/${started.sessionId}/signup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${started.apiToken}`,
      },
      body: JSON.stringify({ tournamentId: 'y1-b-main-01' }),
    }, env);
    const body = await res.json() as { player?: GameSession['player']; error?: string };

    expect(res.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.player?.pendingMatch?.tournamentId).toBe('y1-b-main-01');
    expect(body.player?.pendingMatch?.qualificationSlotUsed).toBeUndefined();
  });

  it('lets rookie players use A-open tickets to bypass stage requirements when signing up', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'A Open Signup Tester',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string; apiToken: string };
    const sessionRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const session = await sessionRes.json() as GameSession;
    const seeded: GameSession = {
      ...session,
      player: {
        ...session.player,
        stage: 'rookie',
        year: 1,
        week: 4,
        fame: 10,
        team: {
          clubId: 'dragon-raiders',
          name: '龙腾电竞',
          tag: 'DRG',
          region: 'CN',
          tier: 'semi-pro',
          monthlySalary: 28,
          joinedRound: session.player.round,
        },
        qualificationSlots: { 'a-open': 1 },
        teamQualificationSlots: {},
      },
      leaderboard: [{ name: '龙腾电竞', tag: 'DRG', region: 'CN', points: 4, isPlayer: true }],
    };
    await env.DB.prepare(
      'INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(seeded.id, seeded.player.name, seeded.player.stage, seeded.player.round, seeded.status, seeded.ending ?? null, JSON.stringify(seeded), seeded.createdAt, seeded.updatedAt)
      .run();

    const res = await app.request(`https://localhost/api/game/${started.sessionId}/signup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${started.apiToken}`,
      },
      body: JSON.stringify({ tournamentId: 'y1-a-open-01' }),
    }, env);
    const body = await res.json() as { player?: GameSession['player']; error?: string };

    expect(res.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.player?.pendingMatch?.tournamentId).toBe('y1-a-open-01');
    expect(body.player?.pendingMatch?.qualificationSlotUsed).toBe('a-open');
  });

  it('allows future preregistration and keeps the middle weeks as normal action weeks', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Future Signup Tester',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string; apiToken: string };
    const sessionRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const session = await sessionRes.json() as GameSession;
    const seeded: GameSession = {
      ...session,
      player: {
        ...session.player,
        stage: 'pro',
        year: 1,
        week: 6,
        fame: 40,
        team: {
          clubId: 'dragon-raiders',
          name: '龙腾电竞',
          tag: 'DRG',
          region: 'CN',
          tier: 'pro',
          monthlySalary: 65,
          joinedRound: session.player.round,
        },
        qualificationSlots: {},
        teamQualificationSlots: {},
      },
      leaderboard: [{ name: '龙腾电竞', tag: 'DRG', region: 'CN', points: 20, isPlayer: true }],
    };
    await env.DB.prepare(
      'INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(seeded.id, seeded.player.name, seeded.player.stage, seeded.player.round, seeded.status, seeded.ending ?? null, JSON.stringify(seeded), seeded.createdAt, seeded.updatedAt)
      .run();

    const res = await app.request(`https://localhost/api/game/${started.sessionId}/signup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${started.apiToken}`,
      },
      body: JSON.stringify({ tournamentId: 'y1-s-main-02' }),
    }, env);
    const body = await res.json() as { player?: GameSession['player']; error?: string };

    expect(res.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.player?.pendingMatch?.tournamentId).toBe('y1-s-main-02');
    expect(body.player?.pendingMatch?.resolveWeek).toBe(14);

    const updatedRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {
      headers: { authorization: `Bearer ${started.apiToken}` },
    }, env);
    const updated = await updatedRes.json() as GameSession & { careerInsight?: import('../../engine/insights/types.js').CareerInsight };
    expect(updated.player.tournamentContext?.phase).toBe('signup');
    expect(updated.careerInsight?.calendarBlocks).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'commitment', week: 7, status: '等待比赛' }),
      expect.objectContaining({ kind: 'commitment', week: 13, status: '备赛周' }),
      expect.objectContaining({ kind: 'match', week: 14, status: '比赛周' }),
    ]));
  });

  it('returns housing metadata and lets action-phase players switch housing', async () => {
    const env = makeEnv();
    const metaRes = await app.request('https://localhost/api/game/meta/housing');
    const meta = await metaRes.json() as {
      tiers?: Array<{ id: string; weeklyCost: number; moveCost: number }>;
      homeFacilities?: Array<{ id: string; upgradeCost: number }>;
      cityProfiles?: Array<{ id: string; costMultiplier: number }>;
      weeklyLivingExpense?: number;
      error?: string;
    };

    expect(metaRes.status).toBe(200);
    expect(meta.error).toBeUndefined();
    expect(meta.weeklyLivingExpense).toBe(1);
    expect(meta.tiers?.map((tier) => tier.id)).toEqual([
      'shared-housing',
      'basic-rental',
      'standard-apartment',
      'high-end-apartment',
      'owned-home',
    ]);
    expect(meta.homeFacilities?.map((facility) => facility.id)).toEqual([
      'training-room',
      'review-room',
      'rest-room',
    ]);
    expect(meta.cityProfiles?.map((city) => city.id)).toEqual([
      'local-city',
      'regional-hub',
      'major-hub',
      'low-cost-city',
    ]);

    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Housing Route Tester',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string; apiToken: string };

    const res = await app.request(`https://localhost/api/game/${started.sessionId}/housing`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${started.apiToken}`,
      },
      body: JSON.stringify({ tierId: 'basic-rental' }),
    }, env);
    const body = await res.json() as { player?: GameSession['player']; message?: string; error?: string };

    expect(res.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.message).toContain('搬家成本 -¥6,000');
    expect(body.player?.housing?.tier).toBe('basic-rental');
    expect(body.player?.stats.money).toBe(14);
  });

  it('upgrades owned-home facilities through the housing API', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Home Facility Tester',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string; apiToken: string };
    const sessionRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const session = await sessionRes.json() as GameSession;
    const seeded: GameSession = {
      ...session,
      player: {
        ...session.player,
        stats: { ...session.player.stats, money: 50 },
        housing: {
          tier: 'owned-home',
          movedAtRound: 0,
        },
      },
    };
    await env.DB.prepare(
      'INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(seeded.id, seeded.player.name, seeded.player.stage, seeded.player.round, seeded.status, seeded.ending ?? null, JSON.stringify(seeded), seeded.createdAt, seeded.updatedAt)
      .run();

    const res = await app.request(`https://localhost/api/game/${started.sessionId}/home-facility`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${started.apiToken}`,
      },
      body: JSON.stringify({ facilityId: 'training-room' }),
    }, env);
    const body = await res.json() as { player?: GameSession['player']; message?: string; error?: string };

    expect(res.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.message).toContain('训练室');
    expect(body.player?.stats.money).toBe(38);
    expect(body.player?.housing?.assets?.facilities.trainingRoom).toBe(1);
  });

  it('runs owned-home asset actions through the housing API', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Home Asset Tester',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string; apiToken: string };
    const sessionRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const session = await sessionRes.json() as GameSession;
    const seeded: GameSession = {
      ...session,
      player: {
        ...session.player,
        stats: { ...session.player.stats, money: 50 },
        housing: {
          tier: 'owned-home',
          movedAtRound: 0,
          cityId: 'regional-hub',
        },
      },
    };
    await env.DB.prepare(
      'INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(seeded.id, seeded.player.name, seeded.player.stage, seeded.player.round, seeded.status, seeded.ending ?? null, JSON.stringify(seeded), seeded.createdAt, seeded.updatedAt)
      .run();

    const res = await app.request(`https://localhost/api/game/${started.sessionId}/home-asset`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${started.apiToken}`,
      },
      body: JSON.stringify({ actionId: 'rent-out' }),
    }, env);
    const body = await res.json() as { player?: GameSession['player']; message?: string; error?: string };

    expect(res.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.message).toContain('出租');
    expect(body.player?.housing?.assets?.rentalActive).toBe(true);
  });

  it('keeps normal session responses free of debug-only payload fields while debug details include them', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Role Debugger',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string; apiToken: string };

    await app.request(`https://localhost/api/debug/${started.sessionId}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${started.apiToken}`,
      },
      body: JSON.stringify({
        roleTransition: {
          targetRole: 'IGL',
          startedRound: 7,
          resolveRound: 10,
        },
      }),
    }, env);

    const sessionRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const body = await sessionRes.json() as Record<string, unknown>;

    expect(sessionRes.status).toBe(200);
    expect(body).toHaveProperty('careerInsight');
    expect(body).not.toHaveProperty('debugTeamIdentity');
    expect(body).not.toHaveProperty('debugRole');

    const debugSessionRes = await app.request(`https://localhost/api/debug/sessions/${started.sessionId}`, {}, env);
    const debugBody = await debugSessionRes.json() as Record<string, unknown>;

    expect(debugSessionRes.status).toBe(200);
    expect(debugBody).toHaveProperty('careerInsight');
    expect(debugBody).toHaveProperty('debugTeamIdentity');
    expect(debugBody).toHaveProperty('debugRole');
  });

  it('allows trait rolling before a session exists', async () => {
    const res = await app.request('https://localhost/api/game/roll-traits', { method: 'POST' });
    const body = await res.json() as { traits?: unknown[]; error?: string };

    expect(res.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.traits).toHaveLength(3);
  });

  it('uses materialized rival display identity in world club social posts', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Social Rival',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string; apiToken: string };

    const initialRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const initial = await initialRes.json() as GameSession;
    initial.player.rivals = [{ name:'EchoForce',tag:'ECF',region:'EU' }];
    const withRivalRuntime = activateClubRuntime(initial, 'club-rival-semi', 'test');
    const rival = withRivalRuntime.player.rivals[0]!;
    const runtime = withRivalRuntime.worldClubs!.runtimeByClubId['club-rival-semi']!;
    const seeded: GameSession = {
      ...withRivalRuntime,
      worldClubs: {
        ...withRivalRuntime.worldClubs!,
        runtimeByClubId: {
          ...withRivalRuntime.worldClubs!.runtimeByClubId,
          'club-rival-semi': {
            ...runtime,
            activeStorylines: ['dark-horse-run'],
            updatedRound: withRivalRuntime.player.round,
          },
        },
      },
    };
    await env.DB.prepare(
      'INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(seeded.id, seeded.player.name, seeded.player.stage, seeded.player.round, seeded.status, seeded.ending ?? null, JSON.stringify(seeded), seeded.createdAt, seeded.updatedAt)
      .run();

    const feedRes = await app.request(`https://localhost/api/game/${started.sessionId}/social-feed`, {
      headers: { authorization: `Bearer ${started.apiToken}` },
    }, env, makeExecutionContext());
    const body = await feedRes.json() as { posts?: Array<{ author: string; handle: string; content: string }> };
    const rivalPost = body.posts?.find((post) => post.content.includes(rival.name));

    expect(feedRes.status).toBe(200);
    expect(rivalPost).toBeDefined();
    expect(rivalPost?.author).toBe(`${rival.tag} Watch`);
    expect(rivalPost?.handle).toBe(`@${rival.tag.toLowerCase()}_watch`);
    expect(rivalPost?.author).not.toContain('???');
    expect(rivalPost?.handle).not.toContain('???');
  });

  it('keeps world news out of social feed copy', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Feed Separation Tester',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string; apiToken: string };

    const initialRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const initial = await initialRes.json() as GameSession;
    const seeded: GameSession = {
      ...initial,
      weeklyNews: [{
        id: 'news-1',
        eventId: 'world-tournament-result:test',
        type: 'broadcast',
        title: 'Y1 W12 BLAST Bounty Season 1 开赛',
        narrative: 'BLAST Bounty Season 1 开赛，签表和首轮对阵已经出炉。',
        createdAt: new Date(0).toISOString(),
      }],
    };
    await env.DB.prepare(
      'INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(seeded.id, seeded.player.name, seeded.player.stage, seeded.player.round, seeded.status, seeded.ending ?? null, JSON.stringify(seeded), seeded.createdAt, seeded.updatedAt)
      .run();

    const feedRes = await app.request(`https://localhost/api/game/${started.sessionId}/social-feed`, {
      headers: { authorization: `Bearer ${started.apiToken}` },
    }, env, makeExecutionContext());
    const body = await feedRes.json() as { posts?: Array<{ content: string }> };

    expect(feedRes.status).toBe(200);
    expect(body.posts?.some((post) => post.content.includes('BLAST Bounty Season 1 开赛'))).toBe(false);
  });

  it('updates core stats through the local debug endpoint', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Debug Tester',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string };

    const debugRes = await app.request(`https://localhost/api/debug/${started.sessionId}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        stats: {
          intelligence: 11,
          agility: 12,
          experience: 13,
          mentality: 14,
          constitution: 15,
        },
      }),
    }, env);
    const body = await debugRes.json() as { player?: GameSession['player']; error?: string };

    expect(debugRes.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.player?.stats).toMatchObject({
      intelligence: 11,
      agility: 12,
      experience: 13,
      mentality: 14,
      constitution: 15,
    });
    expect(body.player?.stats.money).toBe(20);
  });

  it('updates the player team and roster through the local debug endpoint', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Team Debugger',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string };

    const debugRes = await app.request(`https://localhost/api/debug/${started.sessionId}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        playerTeam: {
          clubId: 'club-debug-unit',
          name: '调试战队',
          tag: 'DBG',
          region: 'CN',
          tier: 'semi-pro',
          monthlySalary: 42,
          joinedRound: 8,
          teamStatus: 'starter',
          joinMode: 'fill-vacancy',
          joinReason: 'debug-only',
        },
        playerRoster: [{
          id: 'tm-debug-1',
          name: 'Alpha',
          role: 'IGL',
          personality: 'supportive',
          growthSpent: 2,
          chemistry: 73,
          visibleIdentity: 'caller',
          identitySinceRound: 8,
          stats: {
            agility: 10,
            intelligence: 11,
            mentality: 12,
            experience: 13,
          },
          traits: ['igl', 'tactical'],
        }],
      }),
    }, env);
    const body = await debugRes.json() as { player?: GameSession['player']; error?: string; leaderboard?: GameSession['leaderboard'] };

    expect(debugRes.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.player?.team).toMatchObject({
      clubId: 'club-debug-unit',
      name: '调试战队',
      tag: 'DBG',
      region: 'CN',
      tier: 'semi-pro',
      monthlySalary: 42,
      joinedRound: 8,
      teamStatus: 'starter',
      joinMode: 'fill-vacancy',
      joinReason: 'debug-only',
    });
    expect(body.player?.roster).toHaveLength(1);
    expect(body.player?.roster?.[0]).toMatchObject({
      id: 'tm-debug-1',
      name: 'Alpha',
      role: 'IGL',
      personality: 'supportive',
      chemistry: 73,
      visibleIdentity: 'caller',
    });
    expect(body.leaderboard?.find((row) => row.isPlayer)?.clubId).toBe('club-debug-unit');
  });

  it('refreshes leaderboard VRS after debug updates the player club VRS', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'VRS Debugger',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string };

    const initialRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const initial = await initialRes.json() as GameSession;
    const clubId = 'club-cyber-academy';
    const team = {
      clubId,
      name: '赛博学院',
      tag: 'CYA',
      region: 'CN',
      tier: 'youth' as const,
      monthlySalary: 12,
      joinedRound: initial.player.round,
    };
    await app.request(`https://localhost/api/debug/${started.sessionId}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        stage: 'youth',
        teamTier: 'youth',
        teamMonthlySalary: 12,
      }),
    }, env);

    const seeded: GameSession = {
      ...initial,
      player: {
        ...initial.player,
        stage: 'youth',
        team,
      },
      leaderboard: [],
    };
    await env.DB.prepare(
      'INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(seeded.id, seeded.player.name, seeded.player.stage, seeded.player.round, seeded.status, seeded.ending ?? null, JSON.stringify(seeded), seeded.createdAt, seeded.updatedAt)
      .run();

    const debugRes = await app.request(`https://localhost/api/debug/${started.sessionId}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ teamVrsScore: 33 }),
    }, env);
    const body = await debugRes.json() as { leaderboard?: GameSession['leaderboard']; error?: string };

    expect(debugRes.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.leaderboard?.find((row) => row.isPlayer)?.points).toBe(33);
  });

  it('starts team onboarding event immediately after accepting a team offer', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Offer Tester',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string };
    const sessionRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const session = await sessionRes.json() as GameSession;
    const seeded: GameSession = {
      ...session,
      player: {
        ...session.player,
        pendingOffer: {
          clubId: 'club-cyber-academy',
          clubName: '赛博学院',
          tag: 'CYA',
          region: '亚太',
          tier: 'youth',
          monthlySalary: 12,
        },
      },
    };
    await env.DB.prepare(
      'INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(seeded.id, seeded.player.name, seeded.player.stage, seeded.player.round, seeded.status, seeded.ending ?? null, JSON.stringify(seeded), seeded.createdAt, seeded.updatedAt)
      .run();

    const res = await app.request(`https://localhost/api/game/${started.sessionId}/team-response`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${session.apiToken}`,
      },
      body: JSON.stringify({ accept: true }),
    }, env);
    const body = await res.json() as {
      player?: GameSession['player'];
      phase?: GameSession['phase'];
      currentEvent?: GameSession['currentEvent'];
      activeEventSequence?: GameSession['activeEventSequence'];
      error?: string;
    };

    expect(res.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.player?.team).toBeTruthy();
    expect(body.phase).toBe('event');
    expect(body.currentEvent?.id).toBe('chain-team-joined');
    expect(body.activeEventSequence?.type).toBe('team-onboarding');
  });

  it('starts promotion onboarding when accepting a higher-tier team offer from an existing team', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Promotion Tester',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string };
    const sessionRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const session = await sessionRes.json() as GameSession;
    const seeded: GameSession = {
      ...session,
      player: {
        ...session.player,
        stage: 'youth',
        everHadTeam: true,
        team: {
          clubId: 'club-cyber-academy',
          name: '赛博学院',
          tag: 'CYA',
          region: '亚太',
          tier: 'youth',
          monthlySalary: 12,
          joinedRound: session.player.round - 10,
        },
        pendingOffer: {
          clubId: 'club-titan-corp',
          clubName: 'Red Orbit',
          tag: 'RDO',
          region: '欧洲',
          tier: 'semi-pro',
          monthlySalary: 25,
        },
      },
    };
    await env.DB.prepare(
      'INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(seeded.id, seeded.player.name, seeded.player.stage, seeded.player.round, seeded.status, seeded.ending ?? null, JSON.stringify(seeded), seeded.createdAt, seeded.updatedAt)
      .run();

    const res = await app.request(`https://localhost/api/game/${started.sessionId}/team-response`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${session.apiToken}`,
      },
      body: JSON.stringify({ accept: true }),
    }, env);
    const body = await res.json() as GameSession & { error?: string };

    expect(res.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.currentEvent?.id).toBe('chain-team-promotion-onboarding');
    expect(body.activeEventSequence?.context).toMatchObject({ onboardingKind: 'promotion' });
  });

  it('starts transfer onboarding when accepting another team offer without a tier promotion', async () => {
    const env = makeEnv();
    const startRes = await app.request('https://localhost/api/game/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Transfer Tester',
        traitIds: ['aim-god', 'tactical-mind', 'ice-cold'],
      }),
    }, env);
    const started = await startRes.json() as { sessionId: string };
    const sessionRes = await app.request(`https://localhost/api/game/${started.sessionId}`, {}, env);
    const session = await sessionRes.json() as GameSession;
    const seeded: GameSession = {
      ...session,
      player: {
        ...session.player,
        stage: 'second',
        everHadTeam: true,
        team: {
          clubId: 'club-titan-corp',
          name: 'Red Orbit',
          tag: 'RDO',
          region: '欧洲',
          tier: 'semi-pro',
          monthlySalary: 25,
          joinedRound: session.player.round - 12,
        },
        pendingOffer: {
          clubId: 'club-neon-dynasty',
          clubName: 'Neon Dynasty',
          tag: 'NEO',
          region: '亚太',
          tier: 'semi-pro',
          monthlySalary: 26,
        },
      },
    };
    await env.DB.prepare(
      'INSERT INTO sessions (id, name, stage, round, status, ending, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(seeded.id, seeded.player.name, seeded.player.stage, seeded.player.round, seeded.status, seeded.ending ?? null, JSON.stringify(seeded), seeded.createdAt, seeded.updatedAt)
      .run();

    const res = await app.request(`https://localhost/api/game/${started.sessionId}/team-response`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${session.apiToken}`,
      },
      body: JSON.stringify({ accept: true }),
    }, env);
    const body = await res.json() as GameSession & { error?: string };

    expect(res.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.currentEvent?.id).toBe('chain-team-transfer-onboarding');
    expect(body.activeEventSequence?.context).toMatchObject({ onboardingKind: 'transfer' });
  });
});

describe('weekly session views', () => {
  function fixture() {
    const env = makeEnv();
    const repo = new SessionRepo(env.DB);
    const session = createSession(initPlayer({
      name: '周视图', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
    }), 7412);
    const currentEvent = toPublicEvent(getEventById('routine-standard')!);
    const { result } = applyChoice({ ...session, phase: 'event', currentEvent }, 'structured-training', 20);
    session.player.round = 144;
    session.player.year = 4;
    session.player.week = 1;
    session.player.lastWeekRoutineActions = ['action-meditation'];
    session.history = Array.from({ length: 144 }, (_, i) => ({
      ...result, round: i + 1, playedRound: i + 1, narrative: '历史记录'.repeat(100),
    }));
    session.weeklyNews = Array.from({ length: 60 }, (_, i) => ({
      id: 'news-' + i, eventId: 'broadcast-' + i, type: 'broadcast', title: '旧新闻',
      narrative: '赛况', createdAt: new Date(0).toISOString(),
    }));
    session.tournamentHistory = [{ id: 'rookie-open', tournamentId: 'y1-c-02', season: 1 }];
    const url = 'https://localhost/api/game/' + session.id;
    async function request<T>(suffix: string, body?: object) {
      const response = await app.request(url + suffix, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + session.apiToken },
        body: body ? JSON.stringify(body) : undefined,
      }, env, makeExecutionContext());
      const text = await response.text();
      expect(response.status, text.slice(0, 200)).toBe(200);
      return JSON.parse(text) as T;
    }
    return { repo, session, currentEvent, request, env, url };
  }

  function expectWeekly(view: WeeklySessionView, full: GameSession) {
    for (const largeField of ['history', 'worldClubs', 'transferHistory', 'transferRumors', 'apiToken']) {
      expect(view).not.toHaveProperty(largeField);
    }
    expect(view.weeklyNewsTotal).toBe(full.weeklyNews?.length);
    expect(view.weeklyNews).toEqual(full.weeklyNews?.slice(-8));
    expect(view.careerInsight?.generatedAtRound).toBe(full.player.round);
    expect(view.leaderboard).toEqual(full.leaderboard);
    expect(view.activeTournamentInstance).toEqual(full.activeTournamentInstance ?? null);
    expect(view.tournamentHistory?.[0]?.tournamentName).toBe('Community Open Hangzhou 2026');
    expect(view.currentEvent).toEqual(full.currentEvent);
    expect(view.activeEventSequence ?? null).toEqual(full.activeEventSequence ?? null);
    expect(view.roundPlan).toEqual(full.roundPlan);
    expect(JSON.stringify(view).length).toBeLessThan(JSON.stringify(full).length / 4);
  }

  it('authenticates the action header and refuses to overwrite a more recent action', async () => {
    const { repo, session, request, env, url } = fixture();
    await repo.save(session);
    for (const path of ['/action', '/replay-last-week-actions']) {
      const rejected = await app.request(url + path + '?view=weekly', {
        method: 'POST',
        headers: { authorization: 'Bearer invalid', 'content-type': 'application/json' },
        body: JSON.stringify({ actionId: 'action-rest-day' }),
      }, env, makeExecutionContext());
      expect(rejected.status).toBe(401);
    }
    const stale = await repo.loadForAction(session.id);
    if (!stale || !('head' in stale)) throw new Error('expected a split action frame');
    expect(stale.head.player.actionPoints).toBe(session.player.actionPoints);
    const response = await request<{ player: GameSession['player'] }>('/action?view=weekly', { actionId: 'action-rest-day' });
    expect(response.player.actionPoints).toBeLessThan(session.player.actionPoints);
    expect(await repo.saveAction(stale, session.player, session.updatedAt)).toBe(false);
    expect((await repo.load(session.id))?.player.actionPoints).toBe(response.player.actionPoints);
  });

  it('resumes play with the current promotion gate and only the most recent choice', async () => {
    const { repo, session, request } = fixture();
    await repo.save(session);
    const play = await request<GameSession>('?view=play');
    expect(play.id).toBe(session.id);
    expect(play.apiToken).toBe(session.apiToken);
    expect(play.history).toEqual(session.history.slice(-1));
    expect(play).toHaveProperty('promotion', checkTournamentPromotion(play.player));
    expect(play).not.toHaveProperty('talent');
    expect(play).not.toHaveProperty('worldClubs');
  });

  it('keeps complete reads and stored news intact across actions, replay, and the start of an event', async () => {
    const { repo, session, request } = fixture();
    await repo.save(session);
    const full = await request<GameSession>('');
    expect(full.history).toHaveLength(144);
    expect(full.weeklyNews).toHaveLength(60);
    expect(full.worldClubs).toBeDefined();
    expectWeekly(await request<WeeklySessionView>('?view=weekly'), full);

    const action = await request<{ actionResult: { actionId: string } }>('/action?view=weekly', { actionId: 'action-rest-day' });
    expect(action.actionResult.actionId).toBe('action-rest-day');
    const replay = await request<{ replayResults: { actionId: string }[] }>('/replay-last-week-actions?view=weekly', {});
    expect(replay.replayResults[0]?.actionId).toBe('action-meditation');
    for (const receipt of [action, replay]) {
      expect(receipt).toHaveProperty('player');
      expect(receipt).not.toHaveProperty('history');
      expect(receipt).not.toHaveProperty('weeklyNews');
      expect(receipt).not.toHaveProperty('worldClubs');
    }
    const event = await request<WeeklySessionView>('/end-action-phase?view=weekly', {});
    const saved = await request<GameSession>('');
    expectWeekly(event, saved);
    expect(event.phase).toBe('event');
    expect(saved.history).toHaveLength(144);
    expect(saved.weeklyNews?.slice(0, 60)).toEqual(session.weeklyNews);
  });

  it('sends only the latest decision during play but all history on the final decision', async () => {
    const { repo, session, request, currentEvent } = fixture();
    await repo.save({ ...session, phase: 'event', currentEvent });
    const response = await request<WeeklyChoiceResponse>('/choice?view=weekly', { choiceId: 'structured-training' });
    const saved = await request<GameSession>('');
    expectWeekly(response, saved);
    expect(saved.history).toHaveLength(145);
    expect(saved.history.at(-1)).toEqual(response.result);
    expect(response).toHaveProperty('promotion');

    await repo.save({
      ...session, phase: 'event', currentEvent,
      player: {
        ...session.player, round: 575, year: 12, week: 48,
        stage: 'pro', everHadTeam: true,
        team: { clubId: 'club-rival-top', name: 'EchoForce', tag: 'ECF', region: 'NA', tier: 'top', joinedRound: 148, monthlySalary: 141 },
        teamCareer: { longestTeamRounds: 427, longestTeamName: 'EchoForce' },
      },
    });
    const ending = await request<GameSession>('/choice?view=weekly', { choiceId: 'structured-training' });
    expect(ending.status).toBe('ended');
    expect(ending.history).toHaveLength(145);
    const reloaded = await request<GameSession>('?view=weekly');
    expect(reloaded.history).toEqual(ending.history);
    expect(ending.player.teamCareer?.longestTeamRounds).toBe(428);
    expect(ending.player.teamCareer).toEqual(reloaded.player.teamCareer);
    expect(ending.player.careerPeaks).toEqual(reloaded.player.careerPeaks);
  });

  it('returns complete onboarding and updated team state after accepting an offer', async () => {
    const { repo, session, request } = fixture();
    session.player.pendingOffer = {
      clubId: 'club-cyber-academy', clubName: '赛博学院', tag: 'CYA', region: '亚太', tier: 'youth', monthlySalary: 12,
    };
    await repo.save(session);
    const response = await request<WeeklySessionView>('/team-response?view=weekly', { accept: true });
    expectWeekly(response, await request<GameSession>(''));
    expect(response.player.team?.clubId).toBe('club-cyber-academy');
    expect(response.activeEventSequence?.type).toBe('team-onboarding');
    expect(response.currentEvent?.id).toBe('chain-team-joined');
  });
});

describe('last playable tournament signup', () => {
  async function setup(week: number) {
    const env = makeEnv();
    const repo = new SessionRepo(env.DB);
    const session = createSession({
      ...initPlayer({ name: '赛历边界', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '' }),
      year: 12, legacySeasons: 11, week, round: 528 + week - 1, stage: 'pro', fame: 80,
      team: {
        clubId: 'club-neon-dynasty', name: 'Neon Dynasty', tag: 'NDY', region: '亚太',
        tier: 'top', monthlySalary: 100, joinedRound: 1, teamStatus: 'starter',
      },
      teamQualificationSlots: { 'pgl-main': 1 },
    }, 915);
    session.leaderboard = [{ name: 'Neon Dynasty', tag: 'NDY', region: '亚太', points: 60, isPlayer: true }];
    await repo.save(session);
    const url = 'https://localhost/api/game/' + session.id;
    const signup = (tournamentId: string) => app.request(url + '/signup', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + session.apiToken },
      body: JSON.stringify({ tournamentId }),
    }, env);
    return { env, repo, session, signup, url };
  }

  it.each([
    [37, 'y12-major-02'], [47, 'y12-s-main-10'], [48, 'y12-major-02'], [48, 'y13-b-01'],
  ] as const)('rejects late registration in W%i for %s without spending a ticket', async (week, id) => {
    const { env, repo, session, signup, url } = await setup(week);
    const response = await signup(id);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('首战在退役后') });
    const stored = await repo.load(session.id);
    expect(stored?.player.teamQualificationSlots).toEqual({ 'pgl-main': 1 });
    expect(stored?.player.pendingMatch).toBeNull();
    expect(stored?.activeTournamentInstance).toBeFalsy();
    if (week >= 47) {
      const open = await app.request(url + '/tournaments', {}, env);
      expect(await open.json()).toMatchObject({ open: [] });
    }
  });

  it.each([35, 46])('accepts week %i signup for a first match in Y12 W48', async (week) => {
    const { signup } = await setup(week);
    const response = await signup('y12-s-main-09');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      player: { pendingMatch: { tournamentId: 'y12-s-main-09', resolveYear: 12, resolveWeek: 48 } },
    });
  });
});

describe('pre-match withdrawal', () => {
  function fixture() {
    const env = makeEnv();
    const repo = new SessionRepo(env.DB);
    const session = createSession(initPlayer({
      name: '退赛测试', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
    }), 1049);
    session.player.pendingMatch = {
      tournamentId: 'y1-a-open-01', tier: 'a', name: 'Open', resolveYear: 1, resolveWeek: 7, stageIndex: 0,
      qualificationSlotUsed: 'a-open', qualificationSlotExpiresAt: { year: 1, week: 10 },
    };
    const withdraw = () => app.request('https://localhost/api/game/' + session.id + '/withdraw', {
      method: 'POST', headers: { authorization: 'Bearer ' + session.apiToken },
    }, env);
    return { session, repo, withdraw };
  }

  it.each([
    { money: 12, cost: 3 }, { money: 1, cost: 1 }, { money: 0, cost: 0 },
  ])('previews and deducts only actual penalties at $money K, refunding a valid entry just once', async ({ money, cost }) => {
    const { session, repo, withdraw } = fixture();
    session.player.stage = 'second';
    session.player.stress = 96;
    session.player.fame = 2;
    session.player.stats.money = money;
    await repo.save(session);
    const preview = withdrawalPenalties(session.player);
    const response = await withdraw();
    expect(response.status).toBe(200);
    const body = await response.json() as { penalties: string[]; player: GameSession['player'] };
    expect(body.player.pendingMatch).toBeNull();
    expect(body.player.stats.money).toBe(money - cost);
    expect(body.player.stress).toBe(100);
    expect(body.player.fame).toBe(0);
    expect(preview.labels).toEqual(['压力 +4', '名气 -2', ...(cost ? ['资金 -' + cost + 'K'] : [])]);
    expect(body.penalties.slice(1)).toEqual(preview.labels);
    expect((await withdraw()).status).toBe(400);
    expect((await repo.load(session.id))?.player.qualificationSlots['a-open']).toBe(1);
  });

  it.each(['match-week', 'next-stage', 'double-elimination', 'legacy-result', 'legacy-stage'] as const)(
    'blocks withdrawing and reclaiming entry at %s', async (scenario) => {
      const { session, repo, withdraw } = fixture();
      const pending = session.player.pendingMatch!;
      if (scenario === 'match-week') session.player.week = pending.resolveWeek;
      if (scenario === 'next-stage') pending.participationRecorded = true;
      if (scenario === 'double-elimination') pending.stageLosses = 1;
      if (scenario === 'legacy-stage') pending.stageIndex = 1;
      if (scenario === 'legacy-result') session.history = [{ eventId: 'tournament-y1-a-open-01--0' } as RoundResult];
      await repo.save(session);
      expect(canWithdrawTournament(session.player, session.activeTournamentInstance, session.history)).toBe(false);
      const restored = (await repo.load(session.id))!;
      expect(restored.player.pendingMatch).toMatchObject(pending);
      expect(restored.player.amateur?.members).toHaveLength(4);
      expect(canWithdrawTournament(restored.player, restored.activeTournamentInstance, restored.history)).toBe(false);
      expect((await withdraw()).status).toBe(400);
      const saved = await repo.load(session.id);
      expect(saved?.player.pendingMatch).toEqual(restored.player.pendingMatch);
      expect(saved?.player.qualificationSlots['a-open']).toBeUndefined();
    },
  );

  it('allows an unplayed direct entry with a bye in the next calendar year', () => {
    const { session } = fixture();
    session.player.week = 48;
    session.player.pendingMatch = {
      tournamentId: 'y2-major-01', tier: 'major', name: 'Major', resolveYear: 2, resolveWeek: 1,
      stageIndex: 1, participationRecorded: false,
    };
    expect(canWithdrawTournament(session.player)).toBe(true);
  });
});

describe('daily navigation', () => {
  it('persists a single day without replenishing AP, and rejects stale or match-plan clicks', async () => {
    const env = makeEnv();
    const repo = new SessionRepo(env.DB);
    const s = createSession(initPlayer({
      name: '日程', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
    }), 720);
    s.player.actionPoints = 40;
    await repo.save(s);
    const advance = (day: number) => app.request('https://localhost/api/game/' + s.id + '/day?view=weekly', {
      method: 'POST', headers: { authorization: 'Bearer ' + s.apiToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({round: 0, day}),
    }, env);
    const first = await advance(1);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ player: { day: 2, round: 0, actionPoints: 40 } });
    expect((await advance(1)).status).toBe(409);
    const stored = (await repo.load(s.id))!;
    expect(stored.player.day).toBe(2);
    stored.player.pendingMatch = { tournamentId: 'y1-c-01', name: 'Test', tier: 'c', stageIndex: 0,
      resolveYear: 1, resolveWeek: 1, resolveDay: 3 };
    await repo.save(stored);
    expect((await advance(2)).status).toBe(409);
  });
});

describe('amateur registrations', () => {
  it('prices travel on the server, protects a B ticket when short and releases the roster only after refund', async () => {
    const env = makeEnv();
    const repo = new SessionRepo(env.DB);
    const s = createSession(initPlayer({
      name: '旅费', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '', originRegion: '中国',
    }), 2367);
    const { addAmateurSquad } = await import('../../engine/__tests__/amateurFixture.js');
    const a = addAmateurSquad(s);
    s.player.qualificationSlots = { 'b-seed': 1 };
    a.funds = 5;
    await repo.save(s);
    const post = (path: string) => app.request('https://localhost/api/game/' + s.id + '/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + s.apiToken },
      body: JSON.stringify({ tournamentId: 'y1-b-02', amateurTravel: { total: 0 }, amateurFeePaid: 1 }),
    }, env);
    expect((await post('signup')).status).toBe(400);
    const short = (await repo.load(s.id))!;
    expect(short.player.qualificationSlots?.['b-seed']).toBe(1);
    expect(short.player.pendingMatch).toBeNull();
    short.player.amateur!.funds = 10;
    await repo.save(short);
    expect((await post('signup')).status).toBe(200);
    const booked = (await repo.load(s.id))!;
    expect(booked.player.pendingMatch?.amateurTravel).toMatchObject({
      kind: 'regional', entry: 2, nights: 2, lodging: 2, transport: 2, total: 6,
    });
    expect(booked.player.amateur?.funds).toBe(4);
    expect(booked.player.stats.money).toBe(s.player.stats.money);
    const leaving = booked.player.amateur!.members[0]!;
    booked.player.amateur!.notice = { id: 'queued', reason: 'work', dueRound: 0, chance: 0,
      memberId: leaving.id, message: '打完就上班', leaving: true };
    await repo.save(booked);
    expect((await post('withdraw')).status).toBe(200);
    const after = (await repo.load(s.id))!;
    expect(after.player.amateur?.funds).toBe(10);
    expect(after.player.amateur?.members).toHaveLength(3);
    expect(after.player.amateur?.vacancy?.memberId).toBe(leaving.id);
    expect(after.player.qualificationSlots?.['b-seed']).toBe(1);
    expect(after.leaderboard?.find(row => row.isPlayer)?.players).not.toContain(leaving.name);
    expect((await post('withdraw')).status).toBe(400);
  });

  it('requires a team, books a named five, freezes it and refunds the team on withdrawal', async () => {
    const env = makeEnv();
    const repo = new SessionRepo(env.DB);
    const s = createSession(initPlayer({
      name: '组队测试', traitIds: ['aim-god', 'tactical-mind', 'ice-cold'], backgroundId: '',
    }), 457);
    const { amateurBoard } = await import('../../../../shared/amateur.js');
    await repo.save(s);
    const post = (path: string, data: object) => app.request('https://localhost/api/game/' + s.id + '/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + s.apiToken },
      body: JSON.stringify(data),
    }, env, makeExecutionContext());
    const entry = { tournamentId: 'y1-c-01' };
    const denied = await post('signup', entry);
    expect(denied.status).toBe(400);
    expect(await denied.text()).toContain('五人队');
    const members = amateurBoard(s.id, s.player).candidates.slice(1, 5);
    const create = { round: s.player.round, action: 'create', role: 'IGL', memberIds: members.map(m => m.id), name: '河岸五人组' };
    expect((await post('amateur', create)).status).toBe(200);
    expect((await post('amateur', create)).status).toBe(400);
    const res = await post('signup', entry);
    expect(res.status, (await res.text()).slice(0, 160)).toBe(200);
    const booked = (await repo.load(s.id))!;
    expect(booked.player.amateur).toMatchObject({name: create.name, funds: 9});
    expect(booked.player.stats.money).toBe(s.player.stats.money - 2);
    expect(booked.player.actionPoints).toBe(s.player.actionPoints - 15);
    expect(booked.player.pendingMatch?.amateurFeePaid).toBe(1);
    expect(booked.activeTournamentInstance?.playerTeamClubId).toBe(booked.player.amateur!.id);
    expect(booked.activeTournamentInstance?.registeredTeammates?.map(m => m.name).sort()).toEqual(members.map(m => m.name).sort());
    const leave = { round: create.round, action: 'leave', squadId: booked.player.amateur!.id };
    expect((await post('amateur', leave)).status).toBe(400);
    expect((await post('signup', entry)).status).toBe(400);
    expect((await post('withdraw', {})).status).toBe(200);
    const withdrawn = (await repo.load(s.id))!;
    expect(withdrawn.player.amateur?.funds).toBe(10);
    expect(withdrawn.player.pendingMatch).toBeNull();
    expect((await post('withdraw', {})).status).toBe(400);
    expect((await post('amateur', leave)).status).toBe(200);
    expect((await repo.load(s.id))!.player.amateur).toBeUndefined();
    expect((await post('amateur', create)).status).toBe(400);
  });
});
