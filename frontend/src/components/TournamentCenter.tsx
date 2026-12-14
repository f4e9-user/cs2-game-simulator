'use client';

import { calendarYear } from '../../../shared/calendar';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useGameStore } from '@/store/gameStore';
import { groupRoundNames, matchDateLabel } from '../../../shared/matchDays';
import type { TournamentInstanceMatch as Match } from '../../../shared/game';
import type { ReportLine, TournamentBrowser, TournamentReport as Sheet } from '../../../shared/tournamentReport';
import styles from './TournamentCenter.module.css';

type Team = Sheet['teams'][number];
const name = (sheet: Sheet, id: string) => sheet.teams.find((t) => t.clubId === id)?.name ?? id;
const matchesOf = (sheet: Sheet) => sheet.stages.flatMap((stage) => stage.matches);

export function TournamentCenter({
  sessionId,
  initialId,
  initialMatch,
}: {
  sessionId: string;
  initialId?: string;
  initialMatch?: string;
}) {
  const token = useGameStore((s) => s.apiToken) ?? undefined;
  const [data, setData] = useState<TournamentBrowser>();
  const [sheet, setSheet] = useState<Sheet>();
  const [id, setId] = useState(initialId ?? '');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [season, setSeason] = useState(0);
  const [mine, setMine] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api
      .getEvents(sessionId, token, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setData(result);
        const first = result.entries.find((e) => e.id === initialId) ?? result.entries[0];
        if (first) {
          setId(first.id);
          setSeason(first.season);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('赛事列表加载失败');
      });
    return () => controller.abort();
  }, [sessionId, token, initialId, retry]);
  useEffect(() => {
    if (!data || !id) return;
    setError('');
    if (data.active?.id === id) {
      setSheet(data.active);
      return;
    }
    const controller = new AbortController();
    setSheet(undefined);
    api
      .getEventSheet(sessionId, id, token, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setSheet(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('暂时无法读取这届赛事的战报');
      });
    return () => controller.abort();
  }, [sessionId, id, data, token]);
  const entries = data?.entries ?? [];
  const options = entries.filter((e) => (!season || e.season === season) && (!mine || e.mine));
  function filter(year: number, own: boolean) {
    setSeason(year);
    setMine(own);
    setError('');
    setId(entries.find((e) => (!year || e.season === year) && (!own || e.mine))?.id ?? '');
  }
  return (
    <div className={styles.center}>
      {!!entries.length && (
        <>
          <div className={styles.row}>
            <select aria-label="选择赛季" value={season} onChange={(e) => filter(Number(e.target.value), mine)}>
              <option value={0}>所有赛季</option>
              {[...new Set(entries.map((e) => e.season))]
                .sort((a, b) => b - a)
                .map((y) => (
                  <option key={y} value={y}>
                    {calendarYear(y)} 年
                  </option>
                ))}
            </select>
            <button type="button" aria-pressed={mine} onClick={() => filter(season, !mine)}>
              只看我参加的
            </button>
          </div>
          {!!options.length && (
            <select
              className={styles.catalog}
              aria-label="选择赛事"
              value={id}
              onChange={(e) => setId(e.target.value)}
            >
              {options.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.status !== 'completed' ? '进行中 · ' : ''}
                  {e.mine ? '★ ' : ''}{calendarYear(e.season)} 年 · {e.title}
                </option>
              ))}
            </select>
          )}
          {initialId && !entries.some((e) => e.id === initialId) && (
            <p className={styles.meta}>旧赛果未保留逐图战报，以下为有记录的赛事。</p>
          )}
        </>
      )}
      {error ? (
        <div role="alert">
          {error}{' '}
          <button
            onClick={() => {
              setError('');
              setRetry((n) => n + 1);
            }}
          >
            重试
          </button>
        </div>
      ) : !data ? (
        <p>正在整理比赛记录…</p>
      ) : !options.length ? (
        <p className={styles.meta}>
          这里还没有比赛记录。报名或等待一届世界赛事结束后，可在此查看对阵、图池和选手表现。
        </p>
      ) : sheet?.id === id ? (
        <EventDetails key={id} sheet={sheet} initialMatch={initialId === id ? initialMatch : undefined} />
      ) : (
        <p>正在读取赛事战报…</p>
      )}
    </div>
  );
}

function TeamDetail({ team }: { team: Team }) {
  const profile = team.mapProfile;
  return (
    <div className={styles.team}>
      <b>{team.name}</b>
      <p>{team.members.map((p) => p.name).join(' / ') || '暂无报名名单'}</p>
      {profile && (
        <>
          <p>
            {profile.coach.byTeammate ? '队友' : '教练'} {profile.coach.name} · {profile.coach.style}
          </p>
          <p className={styles.meta}>
            赛前研究 {profile.coach.preparation}　临场调整 {profile.coach.adaptation}
          </p>
          {Object.entries(profile.proficiency)
            .sort((a, b) => b[1] - a[1])
            .map(([map, value]) => (
              <div className={styles.bar} key={map}>
                <span>{map}</span>
                <meter min={0} max={100} value={value} />
                {value}
              </div>
            ))}
        </>
      )}
    </div>
  );
}

function Groups({ sheet, inspect }: { sheet: Sheet; inspect: (group: string) => void }) {
  const matches = matchesOf(sheet).filter((m) => m.groupRound && m.completed);
  const groups = sheet.format ? [...new Set(sheet.teams.map((t) => t.groupId!))].sort() : [''];
  return (
    <>
      <p className={styles.meta}>
        {sheet.format
          ? '每组四队，先取两胜出线，两败出局。点队名看阵容、备战情况和地图熟练度。'
          : '点队名看报名阵容、备战情况和地图熟练度。'}
      </p>
      <div className={styles.groups}>
        {groups.map((group) => {
          const rows = sheet.teams
            .filter((t) => !group || t.groupId === group)
            .map((team) => {
              const games = matches.filter((m) => m.teamAClubId === team.clubId || m.teamBClubId === team.clubId);
              const wins = games.filter((m) => m.winnerClubId === team.clubId).length;
              const losses = games.length - wins;
              const exit = games.some((m) => m.score === '退赛' && m.winnerClubId !== team.clubId);
              return { team, wins, losses, exit };
            })
            .sort((a, b) => b.wins - a.wins || a.losses - b.losses || a.team.seed - b.team.seed);
          return (
            <div key={group} className={styles.box}>
              <div className={styles.heading}>
                <strong>{group ? group + ' 组' : '参赛队伍'}</strong>
                {group && (
                  <button type="button" onClick={() => inspect(group)}>
                    本组对阵 →
                  </button>
                )}
              </div>
              {rows.map(({ team, wins, losses, exit }) => (
                <details key={team.clubId} className={styles.item}>
                  <summary className={styles.standing} data-own={team.clubId === sheet.playerTeamClubId}>
                    <span>#{team.seed}</span>
                    <b>{team.name}</b>
                    {group ? (
                      <>
                        <b>
                          {wins}–{losses}
                        </b>
                        <span data-through={wins === 2}>
                          {exit ? '退赛' : wins === 2 ? '出线' : losses >= 2 ? '淘汰' : '待定'}
                        </span>
                      </>
                    ) : (
                      <span>{team.finalPlacement ? '#' + team.finalPlacement : '阵容'}</span>
                    )}
                  </summary>
                  <TeamDetail team={team} />
                </details>
              ))}
            </div>
          );
        })}
      </div>
    </>
  );
}

function Statistics({ sheet, match }: { sheet: Sheet; match?: Match }) {
  const [query, setQuery] = useState('');
  const rows = useMemo(() => {
    const games = new Map(matchesOf(sheet).map((m) => [m.id, m]));
    const players = new Map<string, ReportLine & { wins: number; games: number; highlights: number }>();
    for (const line of sheet.lines) {
      if (match && line.matchId !== match.id) continue;
      const key = line.clubId + ':' + line.playerId;
      const game = games.get(line.matchId);
      const old = players.get(key);
      const sum = (key: 'kills' | 'deaths' | 'assists') =>
        line[key] === undefined ? undefined : (old?.[key] ?? 0) + line[key]!;
      players.set(key, {
        ...line,
        rating: line.rating + (old?.rating ?? 0),
        games: (old?.games ?? 0) + 1,
        wins: (old?.wins ?? 0) + Number(game?.winnerClubId === line.clubId),
        highlights: (old?.highlights ?? 0) + Number(!!game?.standoutPlayerIds?.includes(line.playerId)),
        kills: sum('kills'),
        deaths: sum('deaths'),
        assists: sum('assists'),
      });
    }
    return [...players.values()].sort((a, b) => b.rating / b.games - a.rating / a.games || b.games - a.games);
  }, [sheet, match]);
  if (!rows.length) return <p className={styles.meta}>赛后会在这里显示选手表现。退赛不计入数据。</p>;
  const shown = rows.filter((row) =>
    (row.name + ' ' + name(sheet, row.clubId)).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <>
      {!match && (
        <div className={styles.row}>
          <input
            aria-label="搜索选手或战队"
            placeholder="搜索选手或战队"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <span>{shown.length} 位选手</span>
        </div>
      )}
      <p className={styles.meta}>按系列赛平均 Rating 排序。≈ 为模拟估算，K/D/A 仅显示实际记录。</p>
      <table className={styles.stats}>
        <thead>
          <tr>
            <th>选手 / 队伍</th>
            <th>{match ? '结果' : '胜–负'}</th>
            <th>亮眼</th>
            <th>Rating</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.clubId + r.playerId} data-own={r.playerId === 'player'}>
              <td>
                <b>{r.name}</b>
                <small>{name(sheet, r.clubId)}</small>
                {r.kills !== undefined && (
                  <small>
                    K/D/A　{r.kills}/{r.deaths}/{r.assists}
                  </small>
                )}
              </td>
              <td>{match ? (r.wins ? '胜' : '负') : `${r.wins}–${r.games - r.wins}`}</td>
              <td>{r.highlights}</td>
              <td>
                <b>
                  {r.kills === undefined ? '≈ ' : ''}
                  {(r.rating / r.games).toFixed(2)}
                </b>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function GameDetails({ sheet, m }: { sheet: Sheet; m: Match }) {
  const teams = [m.teamAClubId, m.teamBClubId].map((id) => sheet.teams.find((t) => t.clubId === id)!);
  const veto = m.veto;
  return (
    <div className={styles.body}>
      {m.score === '退赛' ? (
        <p>本场退赛，没有地图比分。</p>
      ) : (
        <>
          {!!veto && (
            <>
              <div className={styles.meta}>按对阵左右顺序 · 地图熟练度 / 回合比分</div>
              {veto.maps.map((map, i) => {
                const played = m.maps?.[i];
                return (
                  <div className={styles.map} key={map}>
                    <span>{teams[0]?.mapProfile?.proficiency[map] ?? '—'}</span>
                    <b>{map}</b>
                    <span>{teams[1]?.mapProfile?.proficiency[map] ?? '—'}</span>
                    <strong>
                      {played ? played.scoreA + ' : ' + played.scoreB : m.completed ? '未打' : '待赛'}
                    </strong>
                  </div>
                );
              })}
              <details>
                <summary>查看禁选顺序与双方备战情况</summary>
                {veto.steps.map((step, i) => (
                  <p key={step.mapName}>
                    {i + 1}. {step.clubId && name(sheet, step.clubId)}{' '}
                    {{ ban: '禁用', pick: '选择', decider: '剩余图' }[step.action]} {step.mapName}
                  </p>
                ))}
                <div className={styles.groups}>
                  {teams.map((t) => t && <TeamDetail key={t.clubId} team={t} />)}
                </div>
              </details>
            </>
          )}
          {!veto &&
            m.maps?.map((map, i) => (
              <p key={i}>
                {map.mapName}　{map.scoreA}:{map.scoreB}
              </p>
            ))}
          {m.roundCalls?.map((c) => (
            <p key={c.mapName} className={styles.call}>
              <b>
                {c.mapName} · 第 {c.round} 回合 · {c.teamScore}:{c.enemyScore}
              </b>
              <br />
              {c.manual ? '你的选择' : '自动执行'}「{c.choice}」 ·{' '}
              {c.followed ? '采纳建议' : (c.byTeammate ? '队友' : '教练') + '建议「' + c.recommendation + '」'} · {c.roundWon ? '得分' : '失分'}
            </p>
          ))}
          {m.completed && <Statistics sheet={sheet} match={m} />}
        </>
      )}
    </div>
  );
}

function Fixture({ sheet, m, index, expanded }: { sheet: Sheet; m: Match; index: number; expanded: boolean }) {
  const [open, setOpen] = useState(expanded);
  return (
    <details className={styles.item} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <div className={styles.meta}>
          {m.playerMatch ? '★ ' : ''}
          {sheet.starts && matchDateLabel(m, sheet, index) + ' · '}
          {m.groupRound && m.groupId + ' 组 ' + groupRoundNames[m.groupRound] + ' · '}
          {m.seriesType.toUpperCase()}
        </div>
        <div className={styles.pair}>
          <b data-through={m.winnerClubId === m.teamAClubId}>{name(sheet, m.teamAClubId)}</b>
          <strong>{m.score ?? 'VS'}</strong>
          <b data-through={m.winnerClubId === m.teamBClubId}>{name(sheet, m.teamBClubId)}</b>
        </div>
      </summary>
      {open && <GameDetails sheet={sheet} m={m} />}
    </details>
  );
}

function EventDetails({ sheet, initialMatch }: { sheet: Sheet; initialMatch?: string }) {
  const target = initialMatch && matchesOf(sheet).some((m) => m.id === initialMatch) ? initialMatch : undefined;
  const [tab, setTab] = useState<'teams' | 'fixtures' | 'stats'>(sheet.format && !target ? 'teams' : 'fixtures');
  const [filter, setFilter] = useState(target ? 'selected' : '');
  const groups = [...new Set(sheet.teams.flatMap((t) => (t.groupId ? [t.groupId] : [])))].sort();
  const next = matchesOf(sheet).find((m) => m.playerMatch && !m.completed);
  const awards = sheet.awards;
  return (
    <>
      <div className={styles.box}>
        <div className={styles.meta}>
          {sheet.teams.length} 队 · {sheet.format ? groups.length + ' 组双败 / 单败淘汰' : '阶段赛'} ·{' '}
          {sheet.status === 'completed' ? '已结束' : '进行中'}
        </div>
        {awards && <h3>冠军　{name(sheet, awards.championClubId)}</h3>}
        {awards && (
          <p>
            MVP　{awards.winnerMvp.playerName} · {awards.winnerMvp.rating.toFixed(2)}
          </p>
        )}
        {next && (
          <>
            <h3>
              {next.maps?.length ? '进行中' : '下一场'}　{name(sheet, next.teamAClubId)} {next.score ?? 'vs'}{' '}
              {name(sheet, next.teamBClubId)}
            </h3>
            <p>
              {next.seriesType.toUpperCase()} · {next.veto?.maps.join(' / ')}
            </p>
          </>
        )}
        <div className={styles.meta}>{sheet.stages.map((s) => s.name).join(' → ')}</div>
      </div>
      <div className={styles.tabs} role="group" aria-label="战报内容">
        <button aria-pressed={tab === 'teams'} onClick={() => setTab('teams')}>
          {sheet.format ? '分组详情' : '参赛队伍'}
        </button>
        <button
          aria-pressed={tab === 'fixtures'}
          onClick={() => {
            setTab('fixtures');
            setFilter('');
          }}
        >
          阶段与对局
        </button>
        <button aria-pressed={tab === 'stats'} onClick={() => setTab('stats')}>
          选手数据
        </button>
      </div>
      {tab === 'teams' ? (
        <Groups
          sheet={sheet}
          inspect={(group) => {
            setFilter('group-' + group);
            setTab('fixtures');
          }}
        />
      ) : tab === 'stats' ? (
        <Statistics sheet={sheet} />
      ) : (
        <>
          <select aria-label="筛选对局" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">全部对局</option>
            {target && <option value="selected">报道中的对局</option>}
            {sheet.mine && <option value="mine">我的对局</option>}
            {sheet.stages.map((s, i) => (
              <option key={s.id} value={String(i)}>
                {s.name}
              </option>
            ))}
            {sheet.format &&
              groups.map((g) => (
                <option key={g} value={'group-' + g}>
                  {g} 组
                </option>
              ))}
          </select>
          <div className={styles.meta}>点对局查看每图比分、禁选和选手表现。比分按左右队伍排列。</div>
          {sheet.stages.map((stage, i) => {
            const matches = stage.matches.filter(
              (m) =>
                !filter ||
                (filter === 'selected' && m.id === target) ||
                filter === String(i) ||
                (filter === 'mine' && m.playerMatch) ||
                filter === 'group-' + m.groupId,
            );
            if (!matches.length && filter && filter !== String(i)) return null;
            return (
              <div className={styles.box} key={stage.id}>
                <div className={styles.heading}>
                  <b>{stage.name}</b>
                  <span>{matches.filter((m) => m.completed).length} 场结束</span>
                </div>
                {matches.map((m) => (
                  <Fixture expanded={m.id === target} key={m.id} m={m} sheet={sheet} index={i} />
                ))}
                {!matches.length && <p className={styles.meta}>等待上一阶段结束后确定对阵</p>}
              </div>
            );
          })}
        </>
      )}
    </>
  );
}
