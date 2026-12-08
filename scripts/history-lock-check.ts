/**
 * Checks the rules from 20261203000000_lock_finished_games.sql: a crew member can still run a game night
 * the normal way, but can't change or delete a finished game by calling the API directly.
 * Run it against the DEV project only:
 *
 *   POKER_PASSPHRASE='three random words' node --experimental-strip-types --env-file=.env.local scripts/history-lock-check.ts
 *
 * The passphrase is only read from the environment, never saved. Plays a short game night with the
 * "Test Alice" and "Test Bob" players (override with POKER_PLAYER_A / POKER_PLAYER_B), so it needs no
 * in-person game to be live. Leaves one anonymous member, one cancelled game and one finished game behind
 * (the admin can delete that one from its page).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = process.env.VITE_SUPABASE_URL
const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY
const passphrase = process.env.POKER_PASSPHRASE
const nameA = process.env.POKER_PLAYER_A ?? 'Test Alice'
const nameB = process.env.POKER_PLAYER_B ?? 'Test Bob'
if (!url || !key) throw new Error('Run with --env-file=.env.local')
if (!passphrase) throw new Error('Set POKER_PASSPHRASE')

let failures = 0
function check(ok: boolean, what: string) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${what}`)
  if (!ok) failures++
}

const db: SupabaseClient = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
const { error: authError } = await db.auth.signInAnonymously()
if (authError) throw authError
const joined = await db.rpc('join_crew', { passphrase })
if (joined.data !== true) throw new Error('join_crew said no: the passphrase is wrong')

const players = await db.from('players').select('id, name').in('name', [nameA, nameB])
const idOf = (name: string) => players.data?.find((p) => p.name === name)?.id
const a = idOf(nameA)
const b = idOf(nameB)
if (!a || !b) throw new Error(`Need players called ${nameA} and ${nameB}`)

const live = await db.from('games').select('id').eq('status', 'live').eq('kind', 'in_person').maybeSingle()
if (live.data) throw new Error('An in-person game is live on dev: finish or cancel it first')

console.log('A game night, the normal way')
const started = await db.rpc('start_game', { default_buy_in_pence: 2000, player_ids: [a, b] })
check(!started.error, `start a game ${started.error?.message ?? ''}`)
const gameId = started.data as string

const rebuy = await db.from('buy_ins').insert({ game_id: gameId, player_id: a, amount_pence: 1000 }).select('id').single()
check(!rebuy.error, `add a rebuy ${rebuy.error?.message ?? ''}`)
const fixed = await db.from('buy_ins').update({ amount_pence: 500 }).eq('id', rebuy.data!.id).select()
check(fixed.data?.length === 1, `fix a rebuy's amount ${fixed.error?.message ?? ''}`)
const undone = await db.from('buy_ins').delete().eq('id', rebuy.data!.id).select()
check(undone.data?.length === 1, `delete a rebuy ${undone.error?.message ?? ''}`)
const cashed = await db.from('game_players').update({ final_stack_pence: 1500 }).eq('game_id', gameId).eq('player_id', a).select()
check(cashed.data?.length === 1, `cash someone out ${cashed.error?.message ?? ''}`)
// the Final stacks screen upserts every stack
const stacks = await db.from('game_players').upsert([
  { game_id: gameId, player_id: a, final_stack_pence: 1500 },
  { game_id: gameId, player_id: b, final_stack_pence: 2500 },
])
check(!stacks.error, `save final stacks ${stacks.error?.message ?? ''}`)
const finished = await db.rpc('finish_game', { game_id: gameId, transfers: [{ from: a, to: b, amount: 500 }] })
check(!finished.error, `settle ${finished.error?.message ?? ''}`)

const other = await db.rpc('start_game', { default_buy_in_pence: 2000, player_ids: [a, b] })
const cancelled = await db.from('games').update({ status: 'cancelled' }).eq('id', other.data as string).select()
check(cancelled.data?.length === 1, `cancel a live game ${cancelled.error?.message ?? ''}`)

console.log('Changing the finished game directly')
const changed = (r: { data: unknown[] | null }) => (r.data?.length ?? 0) > 0
const buyIn = await db.from('buy_ins').select('id').eq('game_id', gameId).limit(1).single()

check(!changed(await db.from('games').update({ status: 'live' }).eq('id', gameId).select()), 'games: reopen refused')
check(!changed(await db.from('games').update({ default_buy_in_pence: 1 }).eq('id', gameId).select()), 'games: change buy-in refused')
check(!changed(await db.from('game_players').update({ final_stack_pence: 9999 }).eq('game_id', gameId).select()), 'game_players: change stack refused')
check(!changed(await db.from('buy_ins').update({ amount_pence: 1 }).eq('id', buyIn.data!.id).select()), 'buy_ins: change refused')
check(!changed(await db.from('buy_ins').delete().eq('game_id', gameId).select()), 'buy_ins: delete refused')
check(!!(await db.from('buy_ins').insert({ game_id: gameId, player_id: a, amount_pence: 100 })).error, 'buy_ins: add refused')
check(!changed(await db.from('settlements').update({ amount_pence: 1 }).eq('game_id', gameId).select()), 'settlements: change refused')
check(!changed(await db.from('settlements').delete().eq('game_id', gameId).select()), 'settlements: delete refused')
check(!!(await db.from('settlements').insert({ game_id: gameId, from_player: b, to_player: a, amount_pence: 100 })).error, 'settlements: add refused')
check(!!(await db.rpc('remove_game', { game_id: gameId })).error, 'remove_game: refused (not the admin)')
// deletes last (they cascade), so the checks above all had rows to try on
check(!changed(await db.from('game_players').delete().eq('game_id', gameId).select()), 'game_players: delete refused')
check(!changed(await db.from('games').delete().eq('id', gameId).select()), 'games: delete refused')

const after = await db.from('games').select('status, game_players(final_stack_pence), settlements(amount_pence)').eq('id', gameId).single()
const buyIns = await db.from('buy_ins').select('amount_pence').eq('game_id', gameId)
check(
  after.data?.status === 'finished' &&
    after.data.game_players.map((p) => p.final_stack_pence).sort().join() === '1500,2500' &&
    buyIns.data?.length === 2 &&
    after.data.settlements.length === 1 &&
    after.data.settlements[0].amount_pence === 500,
  'the finished game is exactly as it was settled',
)

console.log(failures === 0 ? '\nAll history checks passed' : `\n${failures} check(s) FAILED`)
process.exit(failures === 0 ? 0 : 1)
