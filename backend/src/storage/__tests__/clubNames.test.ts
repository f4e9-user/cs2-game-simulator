import { describe, expect, it } from 'vitest';
import { createSession, initPlayer } from '../../engine/gameEngine.js';
import { activateClubRuntime, tickWorldClubRuntimes } from '../../engine/worldClubs.js';
import { buildWorldOverview } from '../../engine/worldNews.js';
import { resolveLifeStory } from '../../../../shared/lifeStory.js';
import { childhoodFinals, leagueHistoryFor } from '../../../../shared/leagueHistory.js';
import { SessionRepo } from '../d1.js';
import { encodeSession } from '../sessionCodec.js';
import { refreshClubNames, refreshPlayerClubNames } from '../clubNames.js';

function playerFixture(name = '云雀') {
  return initPlayer({ name, traitIds: ['aim-god', 'ice-cold', 'tactical-mind'], backgroundId: '' });
}

describe('club names in a saved career', () => {
  it('upgrades an independent academy and repairs a relegated first team without losing players or terms', () => {
    const id = 'club-golden-grain';
    const parentId = 'club-zenith-legacy';
    const s = activateClubRuntime(activateClubRuntime(createSession(playerFixture(), 19), parentId, 'test'), id, 'test');
    const pool = s.worldClubs!;
    pool.clubNamesVersion = 3;
    const academy = pool.runtimeByClubId[id]!;
    academy.tier = 'top';
    const parent = pool.runtimeByClubId[parentId]!;
    parent.tier = 'youth';
    const roster = structuredClone(academy.fullRoster);
    s.player.team = {
      name: '金穗青训', clubId: id, tag: 'GRN', region: 'CIS / 东欧', tier: 'top', joinedRound: 5, monthlySalary: 60,
    };
    refreshClubNames(s);
    expect(s.player.team).toMatchObject({
      name: '天生赢家青训', tag: 'B2WJ', tier: 'semi-pro', monthlySalary: 60, joinedRound: 5,
    });
    expect(parent.tier).toBe('semi-pro');
    expect(academy.tier).toBe('semi-pro');
    expect(academy.fullRoster).toEqual(roster);
    expect(academy.qualificationState.eligibleTiers).toEqual(['b', 'a']);
  });

  it('keeps the original idol and links the current academy when upgrading an old two-Major club', () => {
    const id = 'club-zenith-legacy';
    const player = playerFixture();
    const final = leagueHistoryFor(1).childhoodFinals.find((f) => f.clubId === id)!;
    expect(final).toMatchObject({ clubName: '天生赢家', playerName: '鹤鸣', academyName: '天生赢家青训' });
    const replay = childhoodFinals.find((f) => f.clubId === id)!;
    expect(replay).toMatchObject({ clubName: '天生赢家', playerName: 'Zoryn', academyName: '天生赢家青训' });
    player.lifeStory = resolveLifeStory({ mode: 'career', roll: 1, fandom: { finalId: replay.id, kind: 'club' } }, 0);
    const initial = createSession(player, 864);
    initial.worldClubs!.historyEdition = 1;
    initial.worldClubs!.clubNamesVersion = 1;
    Object.assign(initial.player.lifeStory!.fandom!, final, { clubName: '天顶传承', academyId: 'club-cyber-academy', academyName: '赛博学院' });
    const s = activateClubRuntime(initial, id, 'test');
    const row = s.leaderboard.find((t) => t.clubId === id)!;
    Object.assign(row, { name: '天顶传承', tag: 'ZLG', region: '中国' });
    refreshClubNames(s);
    expect(row).toMatchObject({ name: '天生赢家', tag: 'B2W', region: 'CIS / 东欧' });
    expect(s.worldClubs).toMatchObject({ historyEdition: 1, clubNamesVersion: 4 });
    expect(s.player.lifeStory!.fandom).toMatchObject(final);
    expect(buildWorldOverview(s).clubs[id]).toMatchObject({
      tier: 'top', isLegacyGiant: true, lifetime: { majorTitles: 2, titles: 4 },
      roster: expect.arrayContaining([expect.objectContaining({ id: final.playerId, name: '鹤鸣' })]),
    });
  });

  it('refreshes v2 team regions on both read paths without rewriting player origins or custom tags', () => {
    const id = 'club-zenith-legacy';
    const initial = createSession(playerFixture(), 865);
    initial.worldClubs!.historyEdition = 1;
    const s = activateClubRuntime(initial, id, 'test');
    const pool = s.worldClubs!;
    pool.clubNamesVersion = 2;
    const team = { clubId: id, name: '天生赢家', tag: 'B2W', region: '中国' };
    const opponent = { clubId: 'club-dragon-corp', name: '龙腾电竞', tag: 'DRG', region: '亚太' };
    const club = pool.runtimeByClubId[id]!;
    Object.assign(club, { displayName: team.name, displayTag: team.tag, displayRegion: team.region });
    club.fullRoster[0]!.region = '中国';
    const roster = structuredClone(club.fullRoster);
    for (const entry of [team, opponent]) {
      Object.assign(s.leaderboard.find((row) => row.clubId === entry.clubId)!, entry);
    }
    s.player.team = { ...team, orgId: id, tier: 'top', monthlySalary: 79, joinedRound: 1 };
    s.player.pendingMatch = {
      tournamentId: 'cup', name: '小组赛', tier: 'a', resolveYear: 1, resolveWeek: 2, stageIndex: 0,
      opponent: { ...opponent, tier: 'pro', vrsScore: 75, power: 12, form: 0 },
    };
    s.player.rivals = [{ ...opponent, tag: 'LTX' }];
    s.player.pendingOffer = {
      clubId: opponent.clubId, clubName: opponent.name, tag: opponent.tag, region: opponent.region,
      tier: 'pro', monthlySalary: 60,
    };
    const header = structuredClone(s.player);
    refreshPlayerClubNames(header);
    refreshClubNames(s);
    expect(s.player).toEqual(header);
    expect(header.team).toMatchObject({ region: 'CIS / 东欧', monthlySalary: 79 });
    expect(header.pendingMatch!.opponent).toMatchObject({ ...opponent, region: '中国' });
    expect(header.rivals).toEqual([{ ...opponent, region: '中国', tag: 'LTX' }]);
    expect(header.pendingOffer).toMatchObject({ region: '中国', monthlySalary: 60 });
    expect(s.leaderboard.find((row) => row.clubId === id)?.region).toBe('CIS / 东欧');
    expect(s.leaderboard.find((row) => row.clubId === opponent.clubId)?.region).toBe('中国');
    expect(club.displayRegion).toBe('CIS / 东欧');
    expect(club.fullRoster).toEqual(roster);
  });

  it('leaves successor clubs, custom names and unrelated legacy rivals alone', () => {
    const id = 'club-zenith-legacy';
    const s = activateClubRuntime(createSession(playerFixture(), 866), id, 'test');
    const pool = s.worldClubs!;
    pool.clubNamesVersion = 2;
    const club = pool.runtimeByClubId[id]!;
    const team = { clubId: id, name: '天生赢家', tag: 'NEW', region: '北美' };
    club.business!.orgId = id + '@2';
    Object.assign(club, { displayName: team.name, displayTag: team.tag, displayRegion: team.region });
    const row = s.leaderboard.find((entry) => entry.clubId === id)!;
    Object.assign(row, team);
    s.player.team = { ...team, orgId: club.business!.orgId, tier: 'pro', monthlySalary: 50, joinedRound: 49 };
    s.player.rivals = [
      { clubId: 'club-dragon-corp', name: '北岸', tag: 'NS', region: '北美' },
      { clubId: 'club-rival-top', name: '天生赢家', tag: 'B2W', region: '中国' },
      { name: '天顶传承', tag: 'ZLG', region: '中国' },
    ];
    const before = structuredClone(s.player);
    refreshPlayerClubNames(s.player);
    refreshClubNames(s);
    expect(s.player).toEqual(before);
    expect(row).toMatchObject(team);
    expect(club.displayRegion).toBe(team.region);
  });

  it('updates the name and tag on both previous Chinese club listings', () => {
    for (const tag of ['JDG', 'JLN']) {
      const s = createSession(playerFixture(), 868);
      s.worldClubs!.clubNamesVersion = 2;
      const club = s.leaderboard.find(row => row.clubId === 'club-river-dragon')!;
      Object.assign(club, { name: '江龙战队', tag });
      refreshClubNames(s);
      expect(club).toMatchObject({ name: '林境', tag: 'LNS', region: '中国' });
    }
  });

  it('adds only missing expansion slots once without reseeding the active competition', () => {
    const s = createSession(playerFixture(), 867);
    const pool = s.worldClubs!;
    pool.clubNamesVersion = 2;
    pool.season = 6;
    pool.activeClubIds = ['club-zenith-legacy', 'club-canopy'];
    pool.relevantClubIds = ['club-golden-grain'];
    pool.staticClubIds = ['club-dragon-corp', 'club-burrow'];
    s.activeTournamentInstance = {
      id: 'mid-season', season: 6, tournamentId: 'y6-major-01', status: 'in-progress', stages: [],
      teams: [
        { clubId: 'club-dragon-corp', displayName: '龙腾电竞', seed: 1, source: 'vrs' },
        { clubId: 'club-zenith-legacy', displayName: '天生赢家', seed: 2, source: 'vrs' },
      ],
    };
    const draw = structuredClone(s.activeTournamentInstance);
    refreshClubNames(s);
    refreshClubNames(s);
    expect(pool.season).toBe(6);
    expect(pool.activeClubIds).toEqual(['club-zenith-legacy', 'club-canopy']);
    expect(pool.relevantClubIds).toEqual(['club-golden-grain']);
    expect(pool.staticClubIds).toEqual([
      'club-dragon-corp', 'club-burrow', 'club-frost-academy', 'club-quays-academy', 'club-rio-academy', 'club-gilded-kite',
      'club-silver-wolves', 'club-first-light',
    ]);
    expect(s.activeTournamentInstance).toEqual(draw);
  });

  it('updates live labels by identity without moving titles, changing handles or rewriting published news', async () => {
    const id = 'club-titan-corp';
    const player = playerFixture('Titan Corp');
    player.lifeStory = resolveLifeStory(
      {
        mode: 'career',
        roll: 1,
        fandom: {
          finalId: childhoodFinals.find((f) => f.clubId === id)!.id,
          kind: 'club',
        },
      },
      0,
    );
    player.lifeStory.fandom!.clubName = 'Titan Corp';
    const s = activateClubRuntime(createSession(player, 863), id, 'test');
    const pool = s.worldClubs!;
    delete pool.clubNamesVersion;
    pool.historyEdition = 1;
    const missing = new Set(['club-golden-grain', 'club-frost-academy', 'club-quays-academy',
      'club-rio-academy', 'club-canopy', 'club-burrow', 'club-gilded-kite']);
    pool.staticClubIds = pool.staticClubIds.filter((key) => !missing.has(key));
    pool.relevantClubIds = pool.relevantClubIds.filter((key) => !missing.has(key));
    s.leaderboard = s.leaderboard.filter((row) => !missing.has(row.clubId!));
    const club = pool.runtimeByClubId[id]!;
    const star = club.fullRoster[0]!;
    club.displayName = 'Titan Corp';
    club.displayTag = 'TTN';
    s.player.team = {
      clubId: id,
      orgId: id,
      name: 'Titan Corp',
      tag: 'TTN',
      tier: 'top',
      region: '欧洲',
      monthlySalary: 100,
      joinedRound: 1,
    };
    s.player.pendingOffer = {
      clubId: 'club-nova-titan',
      clubName: '新星泰坦',
      tag: 'NVT',
      region: '欧洲',
      tier: 'top',
      monthlySalary: 99,
    };
    Object.assign(s.leaderboard.find((t) => t.clubId === id)!, { name: 'Titan Corp', tag: 'TTN' });
    s.activeTournamentInstance = {
      id: 'opening',
      season: 1,
      tournamentId: 'y1-major-01',
      status: 'in-progress',
      stages: [],
      teams: [{ clubId: 'club-steppe-titan', displayName: '草原泰坦', seed: 1, source: 'vrs' }],
    };
    pool.chronicle = {
      titles: [
        {
          id: 'y1-major-01',
          orgId: id,
          name: 'Titan Corp',
          starters: [{ id: star.id, name: star.name }],
          season: 1,
          major: true,
        },
      ],
      rivalries: [],
      recentIds: [],
    };
    // A full archive page exercises both the compact action header and a
    // regular read of the same career, including immutable archived prose.
    s.weeklyNews = Array.from({ length: 128 }, (_, i) => ({
      id: 'old-' + i,
      eventId: 'old-' + i,
      title: '旧闻',
      narrative: 'Titan Corp 夺冠',
      type: 'broadcast',
      createdAt: s.createdAt,
    }));
    const data = await encodeSession(s);
    const repo = new SessionRepo({
      prepare: (sql: string) => ({
        bind: () => ({ first: async () => ({ data: sql.includes('SELECT CASE') ? data.split('\n')[0] : data }) }),
      }),
    } as unknown as D1Database);
    const loaded = (await repo.load(s.id))!;
    const action = await repo.loadForAction(s.id);
    expect(action && 'head' in action && action.head.player.team).toEqual(loaded.player.team);
    expect(loaded.player.name).toBe('Titan Corp');
    expect(loaded.player.team).toMatchObject({ clubId: id, name: 'Red Orbit', tag: 'RDO', monthlySalary: 100 });
    expect(loaded.player.lifeStory!.fandom?.clubName).toBe('Red Orbit');
    expect(loaded.player.pendingOffer).toMatchObject({ clubName: 'Hexwing', tag: 'HXW', monthlySalary: 99 });
    expect(loaded.leaderboard.find((t) => t.clubId === id)).toMatchObject({ name: 'Red Orbit', tag: 'RDO' });
    expect(loaded.activeTournamentInstance!.teams[0]!.displayName).toBe('苍鳞');
    expect(loaded.weeklyNews).toEqual(s.weeklyNews);
    expect(loaded.worldClubs!.runtimeByClubId[id]!.fullRoster).toEqual(club.fullRoster);
    const legend = buildWorldOverview(loaded).legends!.find((p) => p.playerId === star.id)!;
    expect(legend.clubs).toEqual(['Red Orbit']);
    expect(legend.majors).toBe(5);
    const live = tickWorldClubRuntimes(loaded, 4).worldClubs!;
    for (const key of missing) {
      expect(live.runtimeByClubId[key]?.fullRoster).toHaveLength(5);
      expect(live.runtimeByClubId[key]?.academy).toHaveLength(2);
    }
  });
});
