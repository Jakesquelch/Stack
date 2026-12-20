/**
 * The `poker` Edge Function: the only thing that changes an online table.
 *
 * POST { type: 'create', mode? }                      → opens a table (one at a time). Real mode starts a game too
 * POST { type: <command>, tableId, ...command fields } → see Command in _shared/poker/table.ts
 *
 * 1. Finds the caller's player from their JWT (they must be a crew member who has picked their name).
 * 2. Loads the table with poker_load (service role: includes the deck and hole cards).
 * 3. Runs the command through the pure table/engine code, which rejects anything illegal.
 * 4. Saves with poker_save, which only applies if nobody else saved first. If someone did,
 *    reload and try again (an `act` carries the hand number and log length it was made against,
 *    so a retried action can never land on a different turn).
 *
 * Responses: { ok: true, serverNow, nextDeadline } or { error: { code, message } }.
 */
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { PokerError } from '../_shared/poker/engine.ts'
import { fromLoaded, type Loaded, tableRow, toSave } from '../_shared/poker/store.ts'
import {
  apply, type Command, DEFAULT_BUY_IN, newTable, nextDeadline, STANDARD_SETTINGS, TableError,
} from '../_shared/poker/table.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const MAX_ATTEMPTS = 4

const COMMANDS = new Set([
  'sit', 'top_up', 'act', 'tick', 'sit_out', 'leave_after_hand', 'back', 'leave', 'end_session', 'show',
  'side_games', 'auto_show', 'start',
])

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

class HttpError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json(405, { error: { code: 'bad_method', message: 'POST only' } })

  try {
    const playerId = await callerPlayer(req)
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object' || typeof body.type !== 'string') {
      throw new HttpError(400, 'bad_request', 'Expected a JSON body with a type')
    }
    const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } })

    if (body.type === 'create') return json(200, await create(admin, playerId, body))
    if (!COMMANDS.has(body.type)) throw new HttpError(400, 'bad_request', `Unknown command ${body.type}`)
    if (typeof body.tableId !== 'string') throw new HttpError(400, 'bad_request', 'tableId is required')
    const { tableId, ...command } = body
    if (command.type === 'act' && !['fold', 'check', 'call', 'bet'].includes(command.action?.type)) {
      // 'timeout' is the server's own: players can't send it
      throw new HttpError(400, 'bad_request', 'action must be fold, check, call or bet')
    }
    return json(200, await run(admin, tableId, playerId, command as Command))
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { error: { code: e.code, message: e.message } })
    if (e instanceof TableError || e instanceof PokerError) {
      return json(e.code === 'state_changed' ? 409 : 400, { error: { code: e.code, message: e.message } })
    }
    console.error(e)
    return json(500, { error: { code: 'server_error', message: 'Something went wrong' } })
  }
})

/** The caller's player id. They must have entered the passphrase and picked their name */
async function callerPlayer(req: Request): Promise<string> {
  const auth = req.headers.get('Authorization')
  if (!auth) throw new HttpError(401, 'not_signed_in', 'Not signed in')
  const asCaller = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  })
  const { data: user, error: userError } = await asCaller.auth.getUser(auth.replace(/^Bearer /, ''))
  if (userError || !user.user) throw new HttpError(401, 'not_signed_in', 'Not signed in')
  // members' RLS only shows the caller their own row
  const { data, error } = await asCaller.from('members').select('player_id').eq('user_id', user.user.id).maybeSingle()
  if (error) throw error
  if (!data) throw new HttpError(403, 'not_member', 'Enter the crew passphrase first')
  if (!data.player_id) throw new HttpError(403, 'no_player', 'Pick your name first')
  return data.player_id
}

async function create(admin: SupabaseClient, playerId: string, body: { mode?: string }) {
  const mode = body.mode ?? 'casual'
  if (mode !== 'casual' && mode !== 'real') throw new HttpError(400, 'bad_request', `Unknown mode ${mode}`)

  // real mode: buy-ins, final stacks and settle-up go to a games row of its own
  const gameId = mode === 'real' ? crypto.randomUUID() : null
  const table = newTable(crypto.randomUUID(), playerId, { mode, ...STANDARD_SETTINGS }, gameId)
  const insert = () => admin.rpc('poker_create', { p_table: tableRow(table), p_default_buy_in: DEFAULT_BUY_IN })
  let { error } = await insert()
  // a table nobody ever sat down at isn't live: close it and open this one instead
  if (error?.code === '23505' && (await closeIfEmpty(admin, playerId))) ({ error } = await insert())
  if (error?.code === '23505') throw new HttpError(409, 'table_open', "There's already a table open")
  if (error) throw error
  return { ok: true, tableId: table.id, serverNow: new Date().toISOString() }
}

/**
 * Ends the open table if nobody has ever sat down at it (a real-money one is cancelled, saving nothing).
 * No retry: if anything changed meanwhile, someone may have just sat down, so it's left alone.
 */
async function closeIfEmpty(admin: SupabaseClient, playerId: string): Promise<boolean> {
  const { data, error } = await admin.rpc('poker_load', { p_table_id: null })
  if (error) throw error
  if (!data) return true // closed meanwhile
  const loaded = fromLoaded(data as Loaded)
  if (loaded.table.status !== 'open' || loaded.table.seats.length > 0) return false
  const after = apply(loaded.table, playerId, { type: 'end_session' }, {
    now: loaded.now,
    lastSeen: loaded.lastSeen,
    newId: () => crypto.randomUUID(),
  })
  const save = toSave(loaded.table, after, loaded.version, playerId)
  if (!save) return false
  const { error: saveError } = await admin.rpc('poker_save', save)
  if (saveError?.message?.includes('state_changed')) return false
  if (saveError) throw saveError
  return true
}

async function run(admin: SupabaseClient, tableId: string, playerId: string, command: Command) {
  for (let attempt = 1; ; attempt++) {
    const { data, error } = await admin.rpc('poker_load', { p_table_id: tableId })
    if (error) throw error
    if (!data) throw new HttpError(404, 'no_table', 'No such table')
    const loaded = fromLoaded(data as Loaded)

    // the caller is here right now, whatever their last heartbeat says
    const lastSeen = { ...loaded.lastSeen, [playerId]: loaded.now }
    const after = apply(loaded.table, playerId, command, {
      now: loaded.now,
      lastSeen,
      newId: () => crypto.randomUUID(),
    })

    const save = toSave(loaded.table, after, loaded.version, command.type === 'tick' ? null : playerId)
    if (save) {
      const { error: saveError } = await admin.rpc('poker_save', save)
      if (saveError?.message?.includes('state_changed')) {
        if (attempt < MAX_ATTEMPTS) continue
        throw new HttpError(409, 'state_changed', 'The table is busy: try again')
      }
      if (saveError) throw saveError
    }
    const deadline = nextDeadline(after)
    return {
      ok: true,
      serverNow: new Date(loaded.now).toISOString(),
      nextDeadline: deadline === null ? null : new Date(deadline).toISOString(),
    }
  }
}
