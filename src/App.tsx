import { Navigate, Route, Routes, useLocation } from 'react-router'
import { VersionNote } from './components/VersionNote'
import { BottomNav } from './components/BottomNav'
import { useMe } from './lib/api'
import { friendlyError } from './lib/supabase'
import { Game } from './pages/Game'
import { GameDetail } from './pages/GameDetail'
import { History } from './pages/History'
import { Join } from './pages/Join'
import { Leaderboard } from './pages/Leaderboard'
import { OnlineDemo } from './pages/OnlineDemo'
import { OnlineLobby } from './pages/OnlineLobby'
import { OnlineTablePage } from './pages/OnlineTable'
import { Regulars } from './pages/Regulars'

export default function App() {
  const me = useMe()
  const location = useLocation()

  if (me.isPending) {
    return <div className="flex min-h-dvh items-center justify-center text-slate-500">Loading…</div>
  }
  if (me.isError) {
    return (
      <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4">
        <p className="text-rose-400">{friendlyError(me.error)}</p>
        <button className="btn-secondary" onClick={() => me.refetch()}>
          Try again
        </button>
      </div>
    )
  }

  const { isMember, playerId, userId, isAdmin } = me.data
  if (!isMember || !playerId) return <Join isMember={isMember} userId={userId} />

  // the online table is full screen: no bottom nav, no phone-width column
  if (location.pathname === '/online/table') return <OnlineTablePage myPlayerId={playerId} />
  // the demo table plays against bots in the browser, for working on the look and feel (dev only)
  if (import.meta.env.DEV && location.pathname === '/online/demo') return <OnlineDemo myPlayerId={playerId} />

  return (
    <>
      <main className="mx-auto max-w-md px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[calc(6rem+env(safe-area-inset-bottom))]">
        <Routes>
          <Route path="/" element={<Game myPlayerId={playerId} />} />
          <Route path="/online" element={<OnlineLobby />} />
          <Route path="/history" element={<History />} />
          <Route path="/history/:id" element={<GameDetail isAdmin={isAdmin} />} />
          <Route path="/leaderboard" element={<Leaderboard myPlayerId={playerId} isAdmin={isAdmin} />} />
          {isAdmin && <Route path="/leaderboard/regulars" element={<Regulars />} />}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <VersionNote className="mt-10" />
      </main>
      <BottomNav />
    </>
  )
}
