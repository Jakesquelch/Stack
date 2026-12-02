import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { type GameKind, useLeaderboard, useRegulars, useResults } from '../lib/api'
import { awards, type Awards as AwardsData, type GameBuyIn } from '../lib/awards'
import { formatNet, formatPence } from '../lib/money'
import { addMonths, formatMonth, monthOf, standings, type ResultGame, type Standing } from '../lib/monthly'

// gold, silver, bronze badges for the top 3
const MEDALS = ['bg-amber-400', 'bg-slate-300', 'bg-[#c2773a]']

const TABS = [
  { id: 'allTime', label: 'All-time' },
  { id: 'monthly', label: 'Monthly' },
] as const
type Tab = (typeof TABS)[number]['id']

const KINDS = [
  { id: 'in_person', label: 'In person' },
  { id: 'online', label: 'Online' },
] as const

/**
 * All-time or one month's profit/loss, with a few awards on top. Tap a row for buy-ins, rebuys and total bought in.
 * Online games have their own leaderboard behind an In person / Online switch, which appears once there are any.
 */
export function Leaderboard({ myPlayerId, isAdmin }: { myPlayerId: string; isAdmin: boolean }) {
  // fetched side by side, and the page waits for them all so it appears all at once
  const leaderboard = useLeaderboard()
  const inPerson = useResults('in_person')
  const online = useResults('online')
  const regulars = useRegulars()
  const [kind, setKind] = useState<GameKind>('in_person')
  const [tab, setTab] = useState<Tab>('allTime')
  const loading = leaderboard.isPending || inPerson.isPending || online.isPending || regulars.isPending

  const hasOnline = !!online.data?.games.length
  const shown: GameKind = hasOnline ? kind : 'in_person'
  const results = shown === 'online' ? online : inPerson

  // in person comes from the leaderboard view; online is worked out from its games, with the same regulars
  const onlineRows = useMemo(() => {
    if (!online.data) return undefined
    const regular = new Set(regulars.data?.filter((p) => p.is_regular).map((p) => p.id))
    return standings(online.data.games, online.data.buyIns).map((r) => ({ ...r, isRegular: regular.has(r.id) }))
  }, [online.data, regulars.data])
  const rows = shown === 'online' ? onlineRows : leaderboard.data
  const rowsFailed = shown === 'online' ? online.isError : leaderboard.isError

  // results only add awards to the all-time tab: if they fail, still show the leaderboard
  const allTimeAwards = useMemo(() => results.data && awards(results.data.games, results.data.buyIns), [results.data])

  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Leaderboard</h1>
        {isAdmin && (
          <Link
            to="/leaderboard/regulars"
            aria-label="Choose regulars"
            className="-mr-2 flex h-11 w-11 items-center justify-center text-slate-400"
          >
            <svg {...ICON} className="h-5 w-5">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
            </svg>
          </Link>
        )}
      </header>

      {loading && <p className="text-slate-400">Loading…</p>}

      {!loading && hasOnline && (
        <div role="tablist" aria-label="Where the games were played" className="flex gap-2">
          {KINDS.map((k) => (
            <button
              key={k.id}
              role="tab"
              aria-selected={shown === k.id}
              className={`min-h-9 rounded-full border px-4 text-sm font-semibold transition ${shown === k.id ? 'border-slate-500 bg-slate-800 text-slate-100' : 'border-slate-800 text-slate-400'}`}
              onClick={() => setKind(k.id)}
            >
              {k.label}
            </button>
          ))}
        </div>
      )}

      {!loading && rowsFailed && <p className="text-rose-400">Couldn't load the leaderboard.</p>}
      {!loading && rows?.length === 0 && <p className="text-slate-400">No finished games yet.</p>}

      {!loading && !!rows?.length && (
        <>
          <div role="tablist" aria-label="Leaderboard period" className="card grid grid-cols-2 gap-1 p-1">
            {TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                className={`min-h-10 rounded-xl font-semibold transition ${tab === t.id ? 'bg-slate-700 text-slate-100' : 'text-slate-400'}`}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'allTime' && (
            <>
              {allTimeAwards && <Awards awards={allTimeAwards} nameOf={(id) => rows.find((r) => r.id === id)?.name ?? '…'} />}
              <AllTime key={shown} rows={rows} myPlayerId={myPlayerId} />
            </>
          )}

          {tab === 'monthly' &&
            (results.data ? (
              <Monthly key={shown} games={results.data.games} buyIns={results.data.buyIns} myPlayerId={myPlayerId} />
            ) : (
              <p className="text-rose-400">Couldn't load the monthly leaderboard.</p>
            ))}
        </>
      )}
    </div>
  )
}

/** Regulars only, ranked among themselves. "Show all players" ranks everyone together. */
function AllTime({ rows, myPlayerId }: { rows: (Standing & { isRegular: boolean })[]; myPlayerId: string }) {
  const [showAll, setShowAll] = useState(false)
  const regulars = rows.filter((r) => r.isRegular)
  const occasional = rows.length - regulars.length
  // nobody marked as a regular yet: just show everyone
  const everyone = showAll || regulars.length === 0

  return (
    <>
      <Standings rows={everyone ? rows : regulars} myPlayerId={myPlayerId} />
      {occasional > 0 && regulars.length > 0 && (
        <button className="min-h-11 text-sm font-semibold text-slate-400" onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show regulars only' : `Show all players (${occasional} more)`}
        </button>
      )}
    </>
  )
}

/** One month at a time, starting on this month. The arrows go back as far as the first game. */
function Monthly({ games, buyIns, myPlayerId }: { games: ResultGame[]; buyIns: GameBuyIn[]; myPlayerId: string }) {
  const [thisMonth] = useState(() => monthOf(new Date().toISOString()))
  const [month, setMonth] = useState(thisMonth)

  const firstMonth = games.reduce((first, g) => (monthOf(g.started_at) < first ? monthOf(g.started_at) : first), thisMonth)
  const monthGames = useMemo(() => games.filter((g) => monthOf(g.started_at) === month), [games, month])
  const rows = useMemo(() => standings(monthGames, buyIns), [monthGames, buyIns])
  const monthAwards = useMemo(() => awards(monthGames, buyIns), [monthGames, buyIns])

  return (
    <>
      <div className="flex items-center gap-2">
        <button
          className="btn-secondary w-12 px-0 text-xl"
          aria-label="Previous month"
          disabled={month <= firstMonth}
          onClick={() => setMonth(addMonths(month, -1))}
        >
          ‹
        </button>
        <h2 className="flex-1 text-center font-semibold">{formatMonth(month)}</h2>
        <button
          className="btn-secondary w-12 px-0 text-xl"
          aria-label="Next month"
          disabled={month >= thisMonth}
          onClick={() => setMonth(addMonths(month, 1))}
        >
          ›
        </button>
      </div>

      {rows.length === 0 ? (
        <p className="text-slate-400">No games in {formatMonth(month)}.</p>
      ) : (
        <>
          <Awards awards={monthAwards} nameOf={(id) => rows.find((r) => r.id === id)?.name ?? '…'} />
          <Standings rows={rows} myPlayerId={myPlayerId} />
        </>
      )}
    </>
  )
}

/** The ranked list. Tap a row for buy-ins, rebuys and total bought in. */
function Standings({ rows, myPlayerId }: { rows: Standing[]; myPlayerId: string }) {
  const [open, setOpen] = useState<string | null>(null)

  return (
    <ul className="card divide-y divide-slate-800 overflow-hidden">
      {rows.map((r, i) => {
        const mine = r.id === myPlayerId
        const expanded = open === r.id
        return (
          <li key={r.id} className={mine ? 'bg-emerald-500/10' : ''}>
            <button
              className="flex w-full items-center gap-3 px-4 py-3 text-left tabular-nums"
              aria-expanded={expanded}
              onClick={() => setOpen(expanded ? null : r.id)}
            >
              {i < 3 ? (
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-extrabold text-slate-900 ${MEDALS[i]}`}
                >
                  {i + 1}
                </span>
              ) : (
                <span className="w-7 shrink-0 text-center text-slate-400">{i + 1}</span>
              )}
              <span className={`min-w-0 flex-1 truncate font-semibold ${mine ? 'text-emerald-300' : ''}`}>
                {r.name}
                {mine && <span className="text-xs font-medium"> (you)</span>}
              </span>
              <span className="flex flex-col items-end">
                <span
                  className={`font-bold ${r.net > 0 ? 'text-emerald-400' : r.net < 0 ? 'text-rose-400' : ''}`}
                >
                  {formatNet(r.net)}
                </span>
                <span className="text-xs text-slate-400">
                  {r.games} game{r.games === 1 ? '' : 's'}
                </span>
              </span>
            </button>
            {expanded && (
              <dl className="grid grid-cols-3 gap-2 px-4 pb-3 pl-14 text-sm tabular-nums">
                <div>
                  <dt className="text-xs text-slate-400">Buy-ins</dt>
                  <dd>{r.buyIns}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-400">Rebuys</dt>
                  <dd>{r.rebuys}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-400">Total in</dt>
                  <dd>{formatPence(r.totalIn)}</dd>
                </div>
              </dl>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** Biggest night, most rebuys and worst night. An award only shows once someone has earned it. */
function Awards({ awards, nameOf }: { awards: AwardsData; nameOf: (id: string) => string }) {
  const { biggestNight, mostRebuys, worstNight } = awards

  if (!biggestNight && !mostRebuys && !worstNight) return null

  return (
    <section aria-label="Awards" className="grid grid-cols-3 gap-2 tabular-nums">
      {biggestNight && (
        <Award
          label="Biggest night"
          name={nameOf(biggestNight.playerId)}
          value={<span className="text-emerald-400">{formatNet(biggestNight.net)}</span>}
          icon={
            <svg {...ICON} className="h-[18px] w-[18px] text-emerald-400">
              <path d="M3 17l6-6 4 4 8-8M15 7h6v6" />
            </svg>
          }
        />
      )}
      {mostRebuys && (
        <Award
          label="Most rebuys"
          name={nameOf(mostRebuys.playerId)}
          value={<span className="text-slate-300">{mostRebuys.rebuys} rebuy{mostRebuys.rebuys === 1 ? '' : 's'}</span>}
          icon={
            <svg {...ICON} className="h-[18px] w-[18px] text-amber-400">
              <path d="M21 12a9 9 0 1 1-3-6.7M21 3v6h-6" />
            </svg>
          }
        />
      )}
      {worstNight && (
        <Award
          label="Worst night"
          name={nameOf(worstNight.playerId)}
          value={<span className="text-rose-400">{formatNet(worstNight.net)}</span>}
          icon={
            <svg {...ICON} className="h-[18px] w-[18px] text-rose-400">
              <path d="M3 7l6 6 4-4 8 8M15 17h6v-6" />
            </svg>
          }
        />
      )}
    </section>
  )
}

const ICON = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const

function Award({ label, name, value, icon }: { label: string; name: string; value: ReactNode; icon: ReactNode }) {
  return (
    <div className="card flex min-w-0 flex-col gap-0.5 px-3 py-2.5">
      {icon}
      <div className="mt-0.5 text-xs text-slate-400">{label}</div>
      <div className="truncate font-semibold">{name}</div>
      <div className="text-sm font-semibold">{value}</div>
    </div>
  )
}
