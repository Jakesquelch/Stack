import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { STANDARD_SETTINGS } from '../../supabase/functions/_shared/poker/table.ts'
import { usePlayerNames } from '../lib/api'
import { chipFormatter, pokerCommand, stakes, useOpenTable } from '../lib/online'
import { must, supabase } from '../lib/supabase'

const MODES = [
  { id: 'real', label: 'Real money' },
  { id: 'casual', label: 'Casual' },
] as const

/** /online: join the open table, or open one */
export function OnlineLobby() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const open = useOpenTable()
  const table = open.data

  const seats = useQuery({
    queryKey: ['online', table?.id, 'lobby-seats'],
    enabled: !!table,
    queryFn: async () =>
      must(await supabase.from('online_seats').select('player_id, status').eq('table_id', table!.id).neq('status', 'left')),
  })
  const nameOf = usePlayerNames([table?.host_player ?? null, ...(seats.data ?? []).map((s) => s.player_id)])

  const [mode, setMode] = useState<'real' | 'casual'>('real')
  const create = useMutation({
    mutationFn: () => pokerCommand<{ tableId: string }>({ type: 'create', mode }),
    onSuccess: () => navigate('/online/table'),
    // if someone else just opened one, this shows it
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['online', 'open'] }),
  })

  const standard = { mode, small_blind: STANDARD_SETTINGS.smallBlind, big_blind: STANDARD_SETTINGS.bigBlind }
  const chips = chipFormatter(mode)

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Play online</h1>
        <Link to="/" className="text-sm text-slate-400">
          Back
        </Link>
      </div>

      {open.isPending ? (
        <p className="text-slate-400">Loading…</p>
      ) : open.isError ? (
        <p className="text-rose-400">Couldn't check for a table. Pull down or reopen the app to retry.</p>
      ) : table ? (
        <section className="card flex flex-col gap-4 p-5">
          <div>
            <h2 className="text-lg font-semibold">Table open</h2>
            <p className="text-slate-400">
              {stakes(table)} · {table.mode === 'casual' ? 'casual chips' : 'real money'} · opened by {nameOf(table.host_player)}
            </p>
          </div>
          <p className="text-slate-300">
            {seats.data?.length
              ? `Playing: ${seats.data.map((s) => nameOf(s.player_id)).join(', ')}`
              : 'Nobody has sat down yet.'}
          </p>
          <Link to="/online/table" className="btn-primary">
            Go to the table
          </Link>
        </section>
      ) : (
        <section className="card flex flex-col gap-4 p-5">
          <div>
            <h2 className="text-lg font-semibold">No table open</h2>
            <p className="text-slate-400">Open one and everyone in the crew can join from their own laptop or phone.</p>
          </div>
          <div role="radiogroup" aria-label="Mode" className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-900 p-1">
            {MODES.map((m) => (
              <button
                key={m.id}
                role="radio"
                aria-checked={mode === m.id}
                className={`min-h-10 rounded-xl font-semibold transition ${mode === m.id ? 'bg-slate-700 text-slate-100' : 'text-slate-400'}`}
                onClick={() => setMode(m.id)}
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className="-mt-2 text-sm text-slate-400">
            {mode === 'real'
              ? 'Chips are pence. Settle up at the end like game night, and it counts on the online leaderboard.'
              : 'Play chips. Nothing owed and nothing saved.'}
          </p>
          <dl className="grid grid-cols-2 gap-y-1 text-sm">
            <dt className="text-slate-400">Blinds</dt>
            <dd>{stakes(standard)}</dd>
            <dt className="text-slate-400">Buy-in</dt>
            <dd>
              {chips(STANDARD_SETTINGS.minBuyIn)}–{chips(STANDARD_SETTINGS.maxBuyIn)}
            </dd>
            <dt className="text-slate-400">Turn clock</dt>
            <dd>
              {STANDARD_SETTINGS.turnSeconds}s + {STANDARD_SETTINGS.timeBankSeconds}s time bank
            </dd>
          </dl>
          <button className="btn-primary" disabled={create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? 'Opening…' : 'Create table'}
          </button>
          {import.meta.env.DEV && (
            <Link to="/online/demo" className="text-xs text-slate-400 underline">
              Try the demo table (dev only)
            </Link>
          )}
        </section>
      )}
    </div>
  )
}
