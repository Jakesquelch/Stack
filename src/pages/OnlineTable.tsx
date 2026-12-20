import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { GOLD_BUTTON } from '../components/online/BuyInDialog'
import { Room, TableView } from '../components/online/TableView'
import { usePlayerNames } from '../lib/api'
import { pokerCommand, useChat, useHandHistory, useMiniGameHistory, useMyCards, useOpenTable, useServerClock, useTable, useTicker } from '../lib/online'

/** /online/table: finds the open table, then shows it full screen */
export function OnlineTablePage({ myPlayerId }: { myPlayerId: string }) {
  const open = useOpenTable()
  // keep showing a table after it finishes, for the results
  const [tableId, setTableId] = useState<string | null>(null)
  if (open.data && open.data.id !== tableId) setTableId(open.data.id)

  if (tableId) return <OnlineTable tableId={tableId} myPlayerId={myPlayerId} />
  return (
    <Room>
      <div className="flex h-full flex-col items-center justify-center gap-4 text-[#d1d5db]">
        {open.isPending ? (
          <p>Loading…</p>
        ) : open.isError ? (
          <p className="text-[#fca5a5]">Couldn't load the table.</p>
        ) : (
          <>
            <p className="text-[18px]">No table is open.</p>
            <Link to="/online" className={`${GOLD_BUTTON} flex items-center`}>
              Back to the lobby
            </Link>
          </>
        )}
      </div>
    </Room>
  )
}

function OnlineTable({ tableId, myPlayerId }: { tableId: string; myPlayerId: string }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { table, seats, hand } = useTable(tableId)
  const serverNow = useServerClock(tableId)
  const h = hand.data?.state ?? null
  const inHand = !!h?.players.some((p) => p.id === myPlayerId)
  const myCards = useMyCards(hand.data?.id, inHand)
  const chat = useChat(tableId)
  // watchers can chat too, so look up everyone who has
  const nameOf = usePlayerNames([...(seats.data ?? []).map((s) => s.player_id), ...chat.messages.map((m) => m.player_id)])
  const latestFinished = h ? (h.finished ? h.handNo : h.handNo > 1 ? h.handNo - 1 : null) : null
  const history = useHandHistory(tableId, latestFinished)
  const miniGames = useMiniGameHistory(tableId, latestFinished)

  const t = table.data
  const deadline = h && !h.finished ? (hand.data?.action_deadline ?? null) : t?.status === 'open' ? (t?.next_hand_at ?? null) : null
  useTicker(tableId, deadline, serverNow)

  if (table.isPending || seats.isPending || hand.isPending) {
    return (
      <Room>
        <p className="mt-80 text-center text-[#d1d5db]">Loading the table…</p>
      </Room>
    )
  }
  if (!t) {
    return (
      <Room>
        <p className="mt-80 text-center text-[#fca5a5]">Couldn't load the table.</p>
      </Room>
    )
  }

  return (
    <TableView
      table={t}
      seats={seats.data ?? []}
      hand={h}
      myPlayerId={myPlayerId}
      myCards={myCards.data ?? null}
      nameOf={nameOf}
      serverNow={serverNow}
      send={async (body) => {
        try {
          return await pokerCommand({ tableId, ...body })
        } finally {
          void queryClient.invalidateQueries({ queryKey: ['online', tableId] })
        }
      }}
      onBack={() => navigate('/')}
      history={history}
      miniGames={miniGames}
      chat={chat}
    />
  )
}
