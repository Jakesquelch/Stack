import { Link } from 'react-router'
import { LiveGame } from '../components/LiveGame'
import { StartGame } from '../components/StartGame'
import { useLiveGame, usePlayerNames } from '../lib/api'
import { useLiveTable } from '../lib/online'

export function Game({ myPlayerId }: { myPlayerId: string }) {
  const live = useLiveGame()
  const nameOf = usePlayerNames([
    ...(live.data?.players.map((p) => p.player_id) ?? []),
    ...(live.data?.buyIns.map((b) => b.recorded_by) ?? []),
  ])

  if (live.isPending) return <p className="text-slate-400">Loading…</p>
  if (live.isError) return <p className="text-rose-400">Couldn't load the game. Pull down or reopen the app to retry.</p>
  return (
    <>
      {live.data ? <LiveGame game={live.data} nameOf={nameOf} /> : <StartGame myPlayerId={myPlayerId} />}
      <PlayOnline />
    </>
  )
}

/** The one way into online poker: a small button under the game */
function PlayOnline() {
  const { table } = useLiveTable()
  return (
    <Link to="/online" className="btn-secondary mt-8 w-full gap-2 text-sm">
      {table ? (
        <>
          <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
          Online table open
        </>
      ) : (
        'Play online'
      )}
    </Link>
  )
}
