/**
 * Privacy check for online poker (docs/online-plan.md §5, "Must-have test").
 * Signs in two anonymous crew members, A and B, sits them at a casual table, then tries every route
 * A has to B's hole cards or the deck. Run it against the DEV project only:
 *
 *   POKER_PASSPHRASE='three random words' node --experimental-strip-types --env-file=.env.local scripts/poker-privacy-check.ts
 *
 * The passphrase is only read from the environment, never saved. Uses the "Test Alice" and "Test Bob"
 * players (override with POKER_PLAYER_A / POKER_PLAYER_B). Needs no table to be open; ends the session
 * it opens. Leaves two anonymous members and one finished casual table behind in the database.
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

const fresh = () => createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })

async function member(name: string): Promise<{ db: SupabaseClient; playerId: string }> {
  const db = fresh()
  const { data: auth, error } = await db.auth.signInAnonymously()
  if (error) throw error
  const joined = await db.rpc('join_crew', { passphrase })
  if (joined.error) throw new Error(`join_crew failed: ${joined.error.message}`)
  if (joined.data !== true) throw new Error('join_crew said no: the passphrase is wrong')
  const player = await db.from('players').select('id').eq('name', name).single()
  if (player.error) throw new Error(`No player called ${name}`)
  const picked = await db.from('members').update({ player_id: player.data.id }).eq('user_id', auth.user!.id)
  if (picked.error) throw picked.error
  return { db, playerId: player.data.id }
}

async function poker(db: SupabaseClient, body: Record<string, unknown>) {
  const { data, error } = await db.functions.invoke('poker', { body })
  if (error) {
    const detail = await error.context?.json?.().catch(() => null)
    throw new Error(`poker ${body.type}: ${JSON.stringify(detail ?? error.message)}`)
  }
  return data
}

const a = await member(nameA)
const b = await member(nameB)
const outsider = fresh()
await outsider.auth.signInAnonymously() // signed in, but never entered the passphrase

console.log('Opening a casual table and sitting A and B down')
const { tableId } = await poker(a.db, { type: 'create', mode: 'casual' })
check((await poker(a.db, { type: 'create', mode: 'real' }).catch((e) => String(e))).includes('table_open'), 'only one table at a time')

// A watches Realtime from before the hand is dealt
const seen: string[] = []
const channel = a.db
  .channel('privacy-check')
  .on('postgres_changes', { event: '*', schema: 'public', table: 'online_hands' }, (p) => seen.push(JSON.stringify(p)))
  .on('postgres_changes', { event: '*', schema: 'public', table: 'online_seats' }, (p) => seen.push(JSON.stringify(p)))
  .on('postgres_changes', { event: '*', schema: 'public', table: 'online_tables' }, (p) => seen.push(JSON.stringify(p)))
await new Promise<void>((resolve) => channel.subscribe((s) => s === 'SUBSCRIBED' && resolve()))
await new Promise((r) => setTimeout(r, 3000)) // change feeds start a moment after SUBSCRIBED

await poker(a.db, { type: 'sit', tableId, buyIn: 2000 })
await poker(b.db, { type: 'sit', tableId, buyIn: 2000 })

const hand = await a.db.from('online_hands').select('id, hand_no, state').eq('table_id', tableId).single()
if (hand.error) throw hand.error
const handId = hand.data.id

const cardsA = (await a.db.rpc('my_hole_cards', { hand_id: handId })).data as string[] | null
const cardsB = (await b.db.rpc('my_hole_cards', { hand_id: handId })).data as string[] | null
console.log('Own cards')
check(cardsA?.length === 2, 'A can read their own two cards')
check(cardsB?.length === 2, 'B can read their own two cards')
check(!cardsB!.some((c) => cardsA!.includes(c)), "A's and B's cards are different")

// B acts so there's Realtime traffic, then give it a moment to arrive
const state = hand.data.state as { handNo: number; log: unknown[]; players: { id: string }[]; toAct: number }
const actor = state.players[state.toAct].id === a.playerId ? a : b
await poker(actor.db, { type: 'act', tableId, handNo: state.handNo, seq: state.log.length, action: { type: 'call' } })
await new Promise((r) => setTimeout(r, 3000))

const leaksB = (text: string) => cardsB!.some((c) => text.includes(`"${c}"`))

console.log("Routes from A to B's cards")
// only this table: hands from earlier sessions hold cards shown at showdown, which can match B's by chance
const routes: [string, PromiseLike<{ data: unknown; error: unknown }>][] = [
  ['online_hands', a.db.from('online_hands').select('*').eq('table_id', tableId)],
  ['online_actions', a.db.from('online_actions').select('*').eq('hand_id', handId)],
  ['online_seats', a.db.from('online_seats').select('*').eq('table_id', tableId)],
  ['online_tables', a.db.from('online_tables').select('*').eq('id', tableId)],
]
for (const [name, query] of routes) {
  const { data, error } = await query
  check(!error && !leaksB(JSON.stringify(data)), `${name}: readable, without B's cards`)
}
const secrets = await a.db.from('online_hand_secrets').select('*')
check(!!secrets.error || (secrets.data ?? []).length === 0, 'online_hand_secrets: nothing comes back')
const presence = await a.db.from('online_presence').select('*')
check(!!presence.error || (presence.data ?? []).length === 0, 'online_presence: nothing comes back')
const load = await a.db.rpc('poker_load', { p_table_id: tableId })
check(!!load.error, 'poker_load: refused')
const save = await a.db.rpc('poker_save', { p_table: {}, p_version: 0, p_seats: [], p_hands: [], p_actions: [], p_touch: null })
check(!!save.error, 'poker_save: refused')
const created = await a.db.rpc('poker_create', { p_table: {}, p_default_buy_in: 2000 })
check(!!created.error, 'poker_create: refused')
const other = await a.db.rpc('my_hole_cards', { hand_id: crypto.randomUUID() })
check(!other.error && (other.data === null || (other.data as string[]).length === 0), 'my_hole_cards with another hand id: nothing')
check(seen.length > 0, `Realtime: A received ${seen.length} updates`)
check(!seen.some(leaksB), "Realtime: none of them hold B's cards")

console.log('Someone without the passphrase')
for (const table of ['online_tables', 'online_seats', 'online_hands', 'online_actions']) {
  const { data } = await outsider.from(table).select('*')
  check((data ?? []).length === 0, `${table}: nothing`)
}
const outsiderCards = await outsider.rpc('my_hole_cards', { hand_id: handId })
check(!!outsiderCards.error || !outsiderCards.data || (outsiderCards.data as string[]).length === 0, 'my_hole_cards: nothing')
const outsiderPoker = await outsider.functions.invoke('poker', { body: { type: 'tick', tableId } })
check(!!outsiderPoker.error, 'poker function: refused')

/** Folds the latest hand until it's over (or the table has closed) */
async function foldOut() {
  for (let i = 0; i < 6; i++) {
    const t = await a.db.from('online_tables').select('status').eq('id', tableId).single()
    if (t.data?.status === 'finished') return
    const h = await a.db.from('online_hands').select('state').eq('table_id', tableId).order('hand_no', { ascending: false }).limit(1).single()
    const s = h.data!.state as typeof state & { finished: boolean }
    if (s.finished || s.toAct === null) return
    const who = s.players[s.toAct].id === a.playerId ? a : b
    await poker(who.db, { type: 'act', tableId, handNo: s.handNo, seq: s.log.length, action: { type: 'fold' } })
  }
}

console.log('Showing cards after the hand')
const early = await poker(b.db, { type: 'show', tableId, cards: [0] }).catch((e) => String(e))
check(String(early).includes('no_hand'), 'showing during the hand: refused')
await foldOut() // nobody reaches a showdown, so no cards are turned over by the rules
await poker(b.db, { type: 'show', tableId, cards: [1] })
const afterShow = JSON.stringify((await a.db.from('online_hands').select('state').eq('id', handId).single()).data)
check(afterShow.includes(`"${cardsB![1]}"`), "B shows their second card: A sees it")
check(!afterShow.includes(`"${cardsB![0]}"`), "B's other card stays hidden")
check(!cardsA!.some((c) => afterShow.includes(`"${c}"`)), "A's cards (not shown) stay hidden")

console.log('Cleaning up')
await poker(a.db, { type: 'end_session', tableId })
// end_session waits for any hand in progress: fold it out
await foldOut()
const final = await a.db.from('online_tables').select('status').eq('id', tableId).single()
check(final.data?.status === 'finished', 'table closed')
await a.db.removeAllChannels()

console.log(failures === 0 ? '\nAll privacy checks passed' : `\n${failures} check(s) FAILED`)
process.exit(failures === 0 ? 0 : 1)
