import type {
  BusinessBulletin,
  ClubBusiness,
  ClubClosure,
  LeagueBusiness,
  OwnerReview,
  RegionForm,
} from '../../../shared/clubBusiness.js';
import { formatMoney } from '../../../shared/currency.js';
import { academyClubId, academyIdentity, academyParentId } from '../../../shared/clubNames.js';
import { clubCapital } from '../data/clubIdentity.js';
import { CLUBS, getClub } from '../data/clubs.js';
import type { Club, ClubRuntimeState, ClubTier, GameSession, WorldPlayer } from '../types.js';
import { seasonStart } from '../../../shared/calendar.js';
import { fillAcademy } from './npcDevelopment.js';
import { makeRng } from './resolver.js';
import { clampNumber, hashString } from './utils.js';
import { createClubRuntimeState } from './worldClubs.js';

export const businessWage: Record<ClubTier, number> = { youth: 12, 'semi-pro': 28, pro: 58, top: 105 };
const circuit: Record<ClubTier, number> = { youth: -8, 'semi-pro': -3, pro: 4, top: 10 };

export function organizationId(club: ClubRuntimeState): string {
  return club.business?.orgId ?? club.clubId;
}

export function initialBusiness(club: Club): ClubBusiness {
  const parent = academyParentId(club.id);
  const ownerCapital = clubCapital(parent ? getClub(parent)! : club);
  const monthly = businessWage[club.tier];
  return {
    orgId: club.id,
    foundedSeason: 1,
    season: 0,
    ownerCapital,
    balance: Math.round(monthly * (12 + ownerCapital * 0.24)),
    revenue: 0,
    payroll: 0,
    expenses: 0,
    investment: 0,
    transferBudget: Math.round(monthly * (3 + ownerCapital * 0.08)),
    deficitYears: 0,
    status: 'stable',
    regionStrength: 50,
    reason: '本季由出资方提供启动资金。',
  };
}

// Training partners, scrim access and support staff. No change to a player's
// innate attributes. A single great tournament cannot buy a permanent edge.
export function businessPower(club: ClubRuntimeState): number {
  const b = club.business;
  if (!b) return 0;
  const resources = { distressed: -0.65, cutting: -0.25, expanding: 0.25, stable: 0 };
  return resources[b.status] + Math.max(-0.45, Math.min(0.45, (b.regionStrength - 50) * 0.018));
}

export function regionEntryBonus(club: ClubRuntimeState): number {
  return Math.max(-0.6, Math.min(0.6, ((club.business?.regionStrength ?? 50) - 50) * 0.024));
}

function clubRegion(club: ClubRuntimeState): string {
  const area = club.displayRegion ?? getClub(club.clubId)!.region;
  return area === '本地' ? '中国' : area;
}

function clubName(club: ClubRuntimeState): string {
  return club.displayName ?? getClub(club.clubId)!.name;
}

function bulletin(
  club: ClubRuntimeState,
  season: number,
  kind: Exclude<BusinessBulletin['kind'], 'region'>,
  title: string,
  text: string,
): BusinessBulletin {
  const orgId = organizationId(club);
  const source = kind === 'rumour' ? '媒体爆料' : '官方公告';
  return {
    id: `club-news:${season}:${orgId}:${kind}`,
    kind,
    clubId: club.clubId,
    orgId,
    title: `${source}｜${title}`,
    text,
  };
}

// One potential change of backing across the league, not one roll per club.
// The seed and the draw order are independent of who the player represents.
function reviewCandidate(session: GameSession): OwnerReview | undefined {
  const pool = session.worldClubs!;
  const season = pool.season;
  const rng = makeRng(hashString(`${session.id}:owner-review:${season}`));
  if (rng() >= 0.78) return;
  const eligible = Object.values(pool.runtimeByClubId)
    .flatMap((club) => {
      const books = club.business;
      const record = club.seasonRecord;
      const definition = getClub(club.clubId);
      if (!books || !definition || definition.isRival || record?.majorTitles || academyParentId(club.clubId)) return [];
      if (books.lastOwnerChangeSeason && season - books.lastOwnerChangeSeason < 3) return [];
      const strained = books.status === 'distressed' || books.status === 'cutting';
      if (!strained && (!record || record.events < 3 || record.titles)) return [];
      const weight =
        1 + (strained ? 3 : 0) + (club.currentForm < -10 ? 2 : 0) + (books.ownerCapital < 45 ? 1 : 0);
      return [{ clubId: club.clubId, orgId: books.orgId, weight }];
    })
    .sort((a, b) => a.orgId.localeCompare(b.orgId));
  let ticket = rng() * eligible.reduce((sum, item) => sum + item.weight, 0);
  for (const { clubId, orgId, weight } of eligible) {
    ticket -= weight;
    if (ticket < 0) return { season, clubId, orgId };
  }
}

/** Call before the weekly tick's early return. Persist the returned league
 * alongside the news item so a save/reload cannot reroll or repeat the leak. */
export function previewClubBusiness(
  session: GameSession,
  tickRound: number,
): {
  league: LeagueBusiness | undefined;
  bulletins: BusinessBulletin[];
} {
  const pool = session.worldClubs;
  const league = pool?.league;
  const quiet = { league, bulletins: [] };
  if (!pool || league?.ownerReview?.season === pool.season || (league && league.season >= pool.season))
    return quiet;
  const remaining = seasonStart(pool.season + 1, session.player) - tickRound;
  if (remaining > 9 || remaining < 4) return quiet;
  const rng = makeRng(hashString(`${session.id}:owner-press:${pool.season}`));
  if (remaining > 6 + Math.floor(rng() * 4)) return quiet;
  const review = reviewCandidate(session);
  if (!review) return quiet;
  const bulletins: BusinessBulletin[] = [];
  if (rng() < 0.65) {
    review.rumourRound = tickRound;
    const club = pool.runtimeByClubId[review.clubId]!;
    const name = clubName(club);
    const context =
      club.seasonRecord && club.seasonRecord.events >= 6 && !club.seasonRecord.titles
        ? `${name} 本季至今未能捧杯。`
        : '';
    bulletins.push(
      bulletin(
        club,
        pool.season,
        'rumour',
        `${name} 的出资方考虑撤资`,
        `${context}据媒体报道，${name} 的主要出资方正在重新评估合作，可能削减投入或退出。俱乐部暂未回应。`,
      ),
    );
  }
  return {
    league: { season: 0, regions: [], closures: [], ...league, ownerReview: review },
    bulletins,
  };
}

type FundingCut = 'withdraw' | 'reduce';

function fundingDecision(
  session: GameSession,
  club: ClubRuntimeState,
  season: number,
): FundingCut | undefined {
  const record = club.seasonRecord;
  const b = club.business;
  if (!b || record?.majorTitles) return;
  const rng = makeRng(hashString(`${session.id}:owner-vote:${b.orgId}:${season}`));
  const risk =
    0.6 +
    (b.deficitYears ? 0.22 : 0) +
    (club.currentForm < -10 ? 0.14 : 0) -
    (record?.titles ? 0.33 : 0) -
    b.ownerCapital / 500;
  if (rng() >= risk) return;
  return rng() < (b.deficitYears ? 0.55 : 0.25) ? 'withdraw' : 'reduce';
}

// Use per-club, schedule-adjusted outcomes. A large region cannot improve
// merely by fielding more clubs, and an isolated upset has a bounded effect.
function seasonRegions(clubs: ClubRuntimeState[], season: number, league?: LeagueBusiness): RegionForm[] {
  const areas = new Map<string, ClubRuntimeState[]>();
  for (const club of clubs) {
    const area = clubRegion(club);
    const group = areas.get(area) ?? [];
    group.push(club);
    areas.set(area, group);
  }
  return [...areas.entries()]
    .map(([region, members]) => {
      const prior = league?.regions.find((r) => r.region === region);
      const baseline = prior?.strength ?? 50;
      let titles = 0;
      let majorTitles = 0;
      let level = 0;
      let played = 0;
      for (const club of members) {
        const record = club.seasonRecord;
        if (!record?.events) continue;
        played++;
        titles += record.titles;
        majorTitles += record.majorTitles;
        const performance = Math.min(
          16,
          (club.seasonPoints * 1.8 + record.titles * 30) / Math.max(4, record.events),
        );
        level += circuit[club.tier] + performance - 6;
      }
      const target = 50 + (1.6 * level) / Math.max(1, played) + Math.min(12, 8 * majorTitles);
      const delta = played ? clampNumber((target - baseline) * 0.38, -7, 7) : 0;
      const strength = baseline + delta;
      const entry = { season, strength, titles, majorTitles };
      const history = [...(prior?.history ?? []), entry].slice(-8);
      const gain = strength - (history.at(-3)?.strength ?? strength);
      return {
        region,
        ...entry,
        clubs: members.length,
        delta,
        history,
        rising: gain >= 6 && delta > 0 && titles > 0,
      };
    })
    .sort((a, b) => b.strength - a.strength || a.region.localeCompare(b.region));
}

// A player's contract occupies one of the five starter seats. Include the four
// actual teammates, not the unused fifth NPC in the world roster.
function yearlyPayroll(session: GameSession, club: ClubRuntimeState, season: number) {
  const seats = club.fullRoster.filter((p) => p.status === 'starter');
  const player = session.player;
  const managed = player.team?.clubId === club.clubId;
  const teamIds = new Set(player.roster?.map((p) => p.id));
  const starters = managed
    ? [...seats].sort((a, b) => Number(teamIds.has(b.id)) - Number(teamIds.has(a.id))).slice(0, 4)
    : seats;
  const typical = businessWage[club.tier];
  const wages = starters.reduce((sum, p) => sum + (p.market?.salary ?? typical), 0);
  // Mid-season paid trials only accrue wages after the player arrives.
  const start = seasonStart(season, player);
  const end = seasonStart(season + 1, player);
  const trial = club.paidTrial;
  const trialWage = trial ? (trial.market?.salary ?? 0) * Math.max(0, end - Math.max(start, trial.joinedRound)) / (end - start) : 0;
  return Math.round((wages + trialWage + (managed ? player.team!.monthlySalary : 0)) * 12);
}

function closeAccounts(
  session: GameSession,
  club: ClubRuntimeState,
  season: number,
  region: RegionForm,
  cut?: FundingCut,
): ClubBusiness {
  const previous = club.business ?? initialBusiness({ ...getClub(club.clubId)!, tier: club.tier });
  // A departing backer cannot claw back cash already on the books. Remaining
  // partners have less commercial reach, and there is no injection this year.
  const ownerCapital = cut
    ? Math.max(5, Math.round(previous.ownerCapital * (cut === 'withdraw' ? 0.4 : 0.75)))
    : previous.ownerCapital;
  const owner = ownerCapital / 100;
  const rng = makeRng(hashString(`${session.id}:accounts:${previous.orgId}:${season}`));
  const standard = businessWage[club.tier] * 60;
  const payroll = yearlyPayroll(session, club, season);
  // Existing contracts remain payable on relegation. Sponsors cover part of
  // the first year's shortfall; long contracts are still a financial risk.
  const bridge =
    club.lastTierChange?.season === season - 1 && club.lastTierChange.direction === 'relegation'
      ? Math.max(0, payroll - standard) * 0.45
      : 0;
  const record = club.seasonRecord;
  const trophies = record?.titles ?? 0;
  const major = record?.majorTitles ?? 0;
  const exposure = Math.min(0.22, club.seasonPoints / (Math.max(6, record?.events ?? 0) * 40));
  const sponsorLost = rng() < (0.08 + (club.currentForm < -15 ? 0.08 : 0)) * (1 - owner * 0.5);
  const sponsor =
    1.02 +
    owner * 0.18 +
    (region.strength - 50) / 250 +
    Math.min(0.12, (record?.events ?? 0) * 0.01) +
    rng() * 0.16 -
    (sponsorLost ? 0.34 : 0);
  const prizeShare = exposure + Math.min(0.28, trophies * 0.075) + major * 0.3;
  const revenue = Math.round(standard * (sponsor + prizeShare) + bridge);
  const infrastructure = Math.max(0, previous.balance - standard * 0.75) * 0.5;
  const operating = previous.status === 'cutting' || previous.status === 'distressed' ? 0.23 : 0.32;
  const expenses = payroll + Math.round(standard * operating + infrastructure) + (previous.pendingTravel ?? 0);
  const projected = previous.balance + revenue - expenses;
  const needsCapital = projected < standard * 0.12;
  const support = Math.max(0, owner * 0.8 + (trophies ? 0.18 : 0.08) - previous.deficitYears * 0.13);
  const rescue = !cut && needsCapital && rng() < support;
  const expansion =
    !cut &&
    !needsCapital &&
    projected < standard * 0.78 &&
    (trophies > 0 || club.currentForm > 12) &&
    rng() < 0.32 * owner;
  const investment = Math.round(
    standard * (rescue ? 0.16 + 0.32 * owner : expansion ? 0.12 + 0.12 * owner : 0),
  );
  const balance = projected + investment;
  const deficitYears = balance < 0 ? previous.deficitYears + 1 : 0;
  const status =
    balance < 0
      ? 'distressed'
      : cut || balance < standard * 0.18
        ? 'cutting'
        : expansion || (balance > standard * 0.65 && trophies > 0)
          ? 'expanding'
          : 'stable';
  const share = { distressed: 0, cutting: 0.05, stable: 0.13, expanding: 0.2 }[status];
  const transferBudget = Math.max(0, Math.round(Math.min(balance * 0.45, standard * share)));
  const cause = sponsorLost
    ? '主赞助商退出，'
    : payroll > standard * 1.2
      ? '现有合同的薪资开支偏高，'
      : major
        ? 'Major 夺冠带来奖金和商业收入，'
        : '';
  const backing = cut
    ? cut === 'withdraw'
      ? '主要出资方退出，'
      : '主要出资方削减投入，'
    : rescue
      ? `老板注资 ${formatMoney(investment)} 救急，`
      : expansion
        ? `老板追加投资 ${formatMoney(investment)}，`
        : '';
  const decision = {
    distressed:
      deficitYears === 1 ? '本季资金不足，暂停付费引援。' : `连续 ${deficitYears} 季资不抵债，暂停付费引援。`,
    cutting: '削减引援开支，优先保住主力。',
    expanding: '增加转会预算，争取补强。',
    stable: '保留常规引援预算。',
  }[status];
  return {
    ...previous,
    season,
    ownerCapital,
    ...(cut ? { lastOwnerChangeSeason: season } : {}),
    balance,
    revenue,
    payroll,
    pendingTravel: 0,
    expenses,
    investment,
    status,
    transferBudget,
    deficitYears,
    regionStrength: region.strength,
    reason: cause + backing + decision,
  };
}

const prefixes = ['远岸', '高塔', '夜航', '长风', '晨曦', '金穗', '逐浪', '北陆', '星环', '南港'];
const suffixes = ['竞技', '先锋', '电竞', '联盟', '新星', '雷霆', '之翼', '俱乐部', '之光', '猎手'];

function successor(
  session: GameSession,
  old: ClubRuntimeState,
  entry: RegionForm,
  season: number,
  tickRound: number,
  names: Set<string>,
  parent?: ClubRuntimeState,
) {
  const id = old.clubId;
  const orgId = `${id}@${season}`;
  const rng = makeRng(hashString(`${session.id}:successor:${orgId}`));
  const count = prefixes.length * suffixes.length;
  let index = Math.floor(rng() * count);
  const nextName = () =>
    prefixes[index % prefixes.length]! + suffixes[Math.floor(index / prefixes.length) % suffixes.length]!;
  const limit = index + count;
  while (names.has(nextName()) && index < limit) index++;
  const academy = parent && academyIdentity(parent.displayName!, parent.displayTag!);
  const name = academy?.name ?? (index === limit ? nextName() + season : nextName());
  names.add(name);
  const tier = parent ? 'youth' : old.tier === 'top' ? 'pro' : 'semi-pro';
  const definition: Club = {
    ...getClub(id)!,
    name,
    tier,
    region: entry.region,
    tag: academy?.tag ?? `N${index + 1}`,
    capital: 30 + Math.floor(rng() * 50),
    heritage: 15,
    clubArchetype: 'regional-pride',
  };
  const next = createClubRuntimeState(session, id, definition);
  const fullRoster = next.fullRoster.map((p, i) => ({
    ...p,
    id: `${orgId}:starter-${i + 1}`,
    joinedRound: tickRound,
  }));
  const business = {
    ...initialBusiness(definition),
    ...(parent?.business && { ownerCapital: parent.business.ownerCapital }),
    orgId,
    foundedSeason: season,
    regionStrength: entry.strength,
  };
  return fillAcademy(
    {
      ...next,
      displayName: name,
      displayTag: definition.tag,
      displayRegion: entry.region,
      business,
      fullRoster,
      playerIds: fullRoster.map((p) => p.id),
      updatedRound: tickRound,
    },
    session.id,
    season,
  );
}

export interface BusinessSettlement {
  runtimeByClubId: Record<string, ClubRuntimeState>;
  league: LeagueBusiness;
  closedIds: string[];
  released: WorldPlayer[];
  headlines: string[];
  bulletins: BusinessBulletin[];
}

export function settleClubBusiness(session: GameSession, tickRound: number): BusinessSettlement {
  const pool = session.worldClubs!;
  const season = pool.season;
  const runtimeByClubId = { ...pool.runtimeByClubId };
  const prior = pool.league;
  const empty = { runtimeByClubId, closedIds: [], released: [], headlines: [], bulletins: [] };
  if (prior && prior.season >= season) return { ...empty, league: prior };
  const clubs = Object.values(runtimeByClubId)
    .filter((c) => {
      const definition = getClub(c.clubId);
      return definition && !definition.isRival;
    })
    .sort((a, b) => a.clubId.localeCompare(b.clubId));
  const regions = seasonRegions(clubs, season, prior);
  const byName = new Map(regions.map((r) => [r.region, r]));
  const closures = [...(prior?.closures ?? [])];
  const names = new Set([
    ...CLUBS.map((c) => c.name),
    ...closures.flatMap((c) => [c.name, c.successorName]),
    ...clubs.flatMap((c) => (c.displayName ? [c.displayName] : [])),
  ]);
  const released: WorldPlayer[] = [];
  const closedIds: string[] = [];
  const bulletins: BusinessBulletin[] = [];
  // Old saves and fast-forward callers can miss the press window. Only a
  // confirmed change warrants an announcement if there was no public rumour.
  const review = prior?.ownerReview?.season === season ? prior.ownerReview : reviewCandidate(session);
  let statement: BusinessBulletin | undefined;
  const investments: ClubRuntimeState[] = [];
  const pending = session.activeTournamentInstance;
  const protectedIds = new Set(
    pending && pending.status !== 'completed' ? pending.teams.map((t) => t.clubId) : [],
  );
  // Keep an accepted registration or a still-open negotiation attached to
  // the same organisation. Insolvency is re-evaluated next year.
  if (session.player.pendingApplication) protectedIds.add(session.player.pendingApplication.clubId);
  if (session.player.pendingOffer) protectedIds.add(session.player.pendingOffer.clubId);
  const playing =
    session.player.pendingMatch ||
    (pending && pending.status !== 'completed') ||
    (session.activeEventSequence?.status === 'active' &&
      session.activeEventSequence.type === 'tournament-series');
  if (playing && session.player.team) protectedIds.add(session.player.team.clubId);
  for (const club of clubs) {
    // Each squad has its own payroll and transfer ledger, but an academy
    // does not have a separate owner who can sell its league slot.
    if (academyParentId(club.clubId)) continue;
    const juniorId = academyClubId(club.clubId);
    const junior = juniorId ? runtimeByClubId[juniorId] : undefined;
    const region = byName.get(clubRegion(club))!;
    const reviewed = review?.clubId === club.clubId && review.orgId === organizationId(club);
    const cut = reviewed ? fundingDecision(session, club, season) : undefined;
    const business = closeAccounts(session, club, season, region, cut);
    const updated = { ...club, business };
    runtimeByClubId[club.clubId] = updated;
    if (junior) {
      const books = junior.business ?? initialBusiness(getClub(junior.clubId)!);
      const funded = { ...junior, business: { ...books, ownerCapital: business.ownerCapital } };
      const accounts = closeAccounts(session, funded, season, region);
      // A financially distressed parent cannot fund new junior transfers.
      if (business.status === 'distressed') accounts.transferBudget = 0;
      runtimeByClubId[junior.clubId] = { ...junior, business: accounts };
    }
    if (business.investment > 0) investments.push(updated);
    const name = clubName(club);
    if (reviewed && (cut || review.rumourRound !== undefined)) {
      const change = cut === 'withdraw' ? '退出合作' : '减少投入';
      const response = review.rumourRound === undefined ? '宣布' : '回应此前的撤资传闻，确认';
      const achievement = club.seasonRecord?.majorTitles ? '夺得 Major 冠军后，' : '';
      statement = cut
        ? bulletin(
            club,
            season,
            'confirmed',
            `${name} 确认主要出资方将${change}`,
            `${name} ${response}主要出资方将从本赛季起${change}。俱乐部将重新评估引援计划。`,
          )
        : bulletin(
            club,
            season,
            'denied',
            `${name} 澄清撤资传闻`,
            `${achievement}${name} 回应此前的撤资传闻，确认主要出资方将按原计划继续支持战队。`,
          );
    }
    if (
      business.deficitYears < 2 ||
      business.balance > -12 * businessWage[club.tier] ||
      club.seasonRecord?.majorTitles ||
      protectedIds.has(club.clubId) ||
      (juniorId && protectedIds.has(juniorId))
    )
      continue;
    // Solvent leagues can accept an expansion bid. Keep each region represented
    // and cap replacement churn so a bad sponsorship year never erases the draw.
    if (closedIds.length >= 2) continue;
    const rising = regions.find((r) => r.rising && r.region !== region.region);
    const entry = region.clubs > (junior ? 3 : 2) && rising ? rising : region;
    const replacement = successor(session, club, entry, season + 1, tickRound, names);
    const closure: ClubClosure = {
      season,
      clubId: club.clubId,
      orgId: business.orgId,
      name,
      region: region.region,
      tier: club.tier,
      balance: business.balance,
      successorId: organizationId(replacement),
      successorName: replacement.displayName!,
      successorRegion: entry.region,
      successorTier: replacement.tier,
    };
    runtimeByClubId[club.clubId] = replacement;
    closedIds.push(club.clubId);
    released.push(...club.fullRoster, ...(club.academy ?? []));
    if (club.paidTrial) released.push(club.paidTrial);
    if (junior) {
      const nextJunior = successor(session, junior, entry, season + 1, tickRound, names, replacement);
      runtimeByClubId[junior.clubId] = nextJunior;
      released.push(...junior.fullRoster, ...(junior.academy ?? []));
      closedIds.push(junior.clubId);
      closures.unshift({
        ...closure, clubId: junior.clubId, orgId: organizationId(junior), name: clubName(junior), tier: junior.tier,
        balance: junior.business?.balance ?? 0, successorId: organizationId(nextJunior),
        successorName: nextJunior.displayName!, successorTier: nextJunior.tier,
      });
    }
    closures.unshift(closure);
    // A closure supersedes a statement about next season's recruitment.
    if (reviewed) statement = undefined;
    const response =
      cut === 'withdraw'
        ? '确认主要出资方退出，'
        : cut === 'reduce'
          ? '确认主要出资方削减投入，'
          : reviewed && review.rumourRound !== undefined
            ? '否认此前的撤资传闻，但'
            : '';
    bulletins.push(
      bulletin(
        club,
        season,
        'closure',
        `${name} 宣布破产解散`,
        `${name} ${response}宣布破产解散。${junior ? clubName(junior) + ' 随一队解散，选手恢复自由身。' : ''}${entry.region}的${closure.successorName}${junior ? ' 将组建一队和直属青训队' : '组建新阵容'}，获得新赛季参赛席位。`,
      ),
    );
  }
  if (statement) bulletins.push(statement);
  // Occasionally announce a rescue or an expansion by a title-winning club.
  // Routine contributions and any failed bailouts stay private.
  if (!bulletins.length && makeRng(hashString(`${session.id}:investment-news:${season}`))() < 0.6) {
    const capital = investments
      .filter(
        ({ business: b, seasonRecord }) =>
          b &&
          b.balance >= 0 &&
          (b.balance < b.investment || (b.status === 'expanding' && seasonRecord?.titles)),
      )
      .sort((a, b) => b.business!.investment - a.business!.investment)[0];
    if (capital) {
      const name = clubName(capital);
      bulletins.push(
        bulletin(
          capital,
          season,
          'investment',
          `${name} 宣布获得追加投资`,
          `${name} 发布公告，确认出资方已向俱乐部追加投资，支持战队备战新赛季。`,
        ),
      );
    }
  }
  const rising = regions.find(
    (r) => r.rising && !prior?.regions.some((p) => p.region === r.region && p.rising),
  );
  if (rising) {
    bulletins.push({
      id: `club-news:${season}:region:${rising.region}`,
      kind: 'region',
      title: `${rising.region}赛区崛起`,
      text: `${rising.region}战队上季拿下正赛冠军，延续了近几个赛季的上升势头。`,
    });
  }
  return {
    runtimeByClubId,
    league: { season, regions, closures: closures.slice(0, 48) },
    closedIds,
    released,
    bulletins,
    headlines: bulletins.map((item) => item.text),
  };
}
