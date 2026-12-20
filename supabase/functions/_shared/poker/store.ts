/**
 * Converts between a Table (table.ts) and the database rows the `poker` Edge Function loads and saves.
 * Pure, so it's tested with Vitest like the rest of the engine.
 *
 * Loading: `poker_load()` returns everything in one snapshot (see the online poker migration).
 * Saving: `poker_save()` writes only what changed, in one transaction, and only if the table's
 * version is still the one we loaded (so two simultaneous requests can't both apply).
 *
 * Real mode also writes to the game-night tables in the same transaction: each buy-in or top-up is a
 * `buy_ins` row, leaving sets `game_players.final_stack_pence`, and ending the session settles the game.
 */
import { settle, type Transfer } from '../settle.ts'
import { type NitRound, publicHand, type Seat, type SideGames, SIDE_GAME_STAKE, type Table, type TableHand } from './table.ts'

export type TableRow = {
  id: string
  mode: 'real' | 'casual'
  small_blind: number
  big_blind: number
  min_buy_in: number
  max_buy_in: number
  turn_seconds: number
  time_bank_seconds: number
  disconnect_grace_seconds: number
  status: 'open' | 'finished'
  closing: boolean
  host_player: string
  game_id: string | null
  button_player: string | null
  next_hand_at: string | null
  hand_count: number
  nit_game: boolean
  seven_two_game: boolean
  nit_stake: number
  seven_two_stake: number
  nit_round: NitRound | null
  version: number
}

export type SeatRow = {
  player_id: string
  seat_order: number
  stack: number
  status: Seat['status']
  timeouts: number
  time_bank_ms: number
  bought_in: number
  cashed_out: number
  sit_out_next_hand: boolean
  leave_after_hand: boolean
  leaving: boolean
  pending_top_up: number
  owes_big_blind: boolean
  auto_show: boolean
  hands_dealt: number
  hands_played: number
}

/** What poker_load returns */
export type Loaded = {
  table: TableRow
  seats: SeatRow[]
  /** player id → last heartbeat */
  presence: Record<string, string>
  /** The latest hand, with secrets. Only ever seen by the Edge Function */
  hand: TableHand | null
  now: string
}

export type HandRow = {
  id: string
  hand_no: number
  /** What everyone can see: no deck, no unshown hole cards */
  state: ReturnType<typeof publicHand>
  action_deadline: string | null
  finished: boolean
  /** The full hand, for online_hand_secrets */
  secret: TableHand
}

export type ActionRow = {
  hand_id: string
  seq: number
  player_id: string
  street: string
  action: string
  amount: number
}

/** Real mode: what to write to games / game_players / buy_ins (and settlements when the session ends) */
export type Money = {
  game_id: string
  /** Everyone whose seat changed. final_stack is what they've cashed out once they've left, else null */
  players: { player_id: string; final_stack: number | null }[]
  /** New money put on the table: a first buy-in, a re-sit or a top-up */
  buy_ins: { player_id: string; amount: number }[]
  /** Who pays whom: only on the save that ends a session where hands were played */
  transfers: Transfer[] | null
  /** The session ended without a hand being dealt (say someone sat down alone): cancel the game, save nothing */
  cancel: boolean
}

/** The arguments for poker_save */
export type Save = {
  p_table: Pick<
    TableRow,
    'id' | 'status' | 'closing' | 'button_player' | 'next_hand_at' | 'hand_count' | 'nit_game' | 'seven_two_game' | 'nit_stake' | 'seven_two_stake' | 'nit_round'
  >
  p_version: number
  p_seats: SeatRow[]
  p_hands: HandRow[]
  p_actions: ActionRow[]
  p_touch: string | null
  p_money: Money | null
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString())
const ms = (s: string | null) => (s === null ? null : Date.parse(s))

export function fromLoaded(l: Loaded): { table: Table; version: number; lastSeen: Record<string, number>; now: number } {
  const r = l.table
  const sideGames = {
    nit: r.nit_game,
    sevenTwo: r.seven_two_game,
    // tables saved before stakes could change have none
    nitStake: r.nit_stake ?? SIDE_GAME_STAKE,
    sevenTwoStake: r.seven_two_stake ?? SIDE_GAME_STAKE,
  }
  const table: Table = {
    id: r.id,
    settings: {
      mode: r.mode,
      smallBlind: r.small_blind,
      bigBlind: r.big_blind,
      minBuyIn: r.min_buy_in,
      maxBuyIn: r.max_buy_in,
      turnSeconds: r.turn_seconds,
      timeBankSeconds: r.time_bank_seconds,
      disconnectGraceSeconds: r.disconnect_grace_seconds,
    },
    status: r.status,
    closing: r.closing,
    hostPlayer: r.host_player,
    gameId: r.game_id,
    buttonPlayer: r.button_player,
    nextHandAt: ms(r.next_hand_at),
    handCount: r.hand_count,
    seats: l.seats.map(seatFromRow).sort((a, b) => a.order - b.order),
    // hands saved before cards could be shown after the hand have no `revealed`, or before mini games no
    // `side` or `games` (they play by what's on now), or before stakes could change no stakes (the old 50)
    hand: l.hand
      ? {
        ...l.hand,
        revealed: l.hand.revealed ?? {},
        side: l.hand.side ?? [],
        games: l.hand.games
          ? { nitStake: SIDE_GAME_STAKE, sevenTwoStake: SIDE_GAME_STAKE, ...(l.hand.games as Pick<SideGames, 'nit' | 'sevenTwo'> & Partial<SideGames>) }
          : { ...sideGames },
      }
      : null,
    sideGames,
    nitRound: r.nit_round,
  }
  const lastSeen = Object.fromEntries(Object.entries(l.presence).map(([id, at]) => [id, Date.parse(at)]))
  return { table, version: r.version, lastSeen, now: Date.parse(l.now) }
}

export function tableRow(t: Table, version = 0): TableRow {
  const s = t.settings
  return {
    id: t.id,
    mode: s.mode,
    small_blind: s.smallBlind,
    big_blind: s.bigBlind,
    min_buy_in: s.minBuyIn,
    max_buy_in: s.maxBuyIn,
    turn_seconds: s.turnSeconds,
    time_bank_seconds: s.timeBankSeconds,
    disconnect_grace_seconds: s.disconnectGraceSeconds,
    status: t.status,
    closing: t.closing,
    host_player: t.hostPlayer,
    game_id: t.gameId,
    button_player: t.buttonPlayer,
    next_hand_at: iso(t.nextHandAt),
    hand_count: t.handCount,
    nit_game: t.sideGames.nit,
    seven_two_game: t.sideGames.sevenTwo,
    nit_stake: t.sideGames.nitStake,
    seven_two_stake: t.sideGames.sevenTwoStake,
    nit_round: t.nitRound,
    version,
  }
}

function seatFromRow(r: SeatRow): Seat {
  return {
    playerId: r.player_id,
    order: r.seat_order,
    stack: r.stack,
    status: r.status,
    timeouts: r.timeouts,
    timeBankMs: r.time_bank_ms,
    boughtIn: r.bought_in,
    cashedOut: r.cashed_out,
    sitOutNextHand: r.sit_out_next_hand,
    leaveAfterHand: r.leave_after_hand,
    leaving: r.leaving,
    pendingTopUp: r.pending_top_up,
    owesBigBlind: r.owes_big_blind,
    autoShow: r.auto_show,
    handsDealt: r.hands_dealt,
    handsPlayed: r.hands_played,
  }
}

export function seatRow(s: Seat): SeatRow {
  return {
    player_id: s.playerId,
    seat_order: s.order,
    stack: s.stack,
    status: s.status,
    timeouts: s.timeouts,
    time_bank_ms: s.timeBankMs,
    bought_in: s.boughtIn,
    cashed_out: s.cashedOut,
    sit_out_next_hand: s.sitOutNextHand,
    leave_after_hand: s.leaveAfterHand,
    leaving: s.leaving,
    pending_top_up: s.pendingTopUp,
    owes_big_blind: s.owesBigBlind,
    auto_show: s.autoShow,
    hands_dealt: s.handsDealt,
    hands_played: s.handsPlayed,
  }
}

function handRow(h: TableHand): HandRow {
  return {
    id: h.id,
    hand_no: h.handNo,
    state: publicHand(h),
    action_deadline: h.finished ? null : iso(h.clock?.deadline ?? null),
    finished: h.finished,
    secret: h,
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * What poker_save needs to turn `before` into `after`: only changed seats, hands and new log entries.
 * Returns null if nothing changed (so a tick that does nothing writes nothing).
 * `touch` is the caller's player id: acting proves they're connected.
 */
export function toSave(before: Table, after: Table, version: number, touch: string | null): Save | null {
  const oldSeats = new Map(before.seats.map((s) => [s.playerId, s]))
  const seats = after.seats.filter((s) => !same(oldSeats.get(s.playerId), s)).map(seatRow)

  const hands: HandRow[] = []
  const actions: ActionRow[] = []
  const a = after.hand
  const b = before.hand
  if (a && !same(a, b)) {
    // a hand always ends with a pause before the next, so one call never finishes one hand and deals another
    if (b && b.id !== a.id && !b.finished) throw new Error('Tried to deal a new hand while the last one was unfinished')
    hands.push(handRow(a))
    const from = b?.id === a.id ? b.engine.log.length : 0
    a.engine.log.slice(from).forEach((entry, i) => {
      actions.push({
        hand_id: a.id,
        seq: from + i,
        player_id: entry.playerId,
        street: entry.street,
        action: entry.type,
        amount: entry.amount,
      })
    })
  }

  const row = tableRow(after)
  const tableFields: Save['p_table'] = {
    id: row.id,
    status: row.status,
    closing: row.closing,
    button_player: row.button_player,
    next_hand_at: row.next_hand_at,
    hand_count: row.hand_count,
    nit_game: row.nit_game,
    seven_two_game: row.seven_two_game,
    nit_stake: row.nit_stake,
    seven_two_stake: row.seven_two_stake,
    nit_round: row.nit_round,
  }
  const before_ = tableRow(before)
  const tableChanged = (Object.keys(tableFields) as (keyof typeof tableFields)[]).some((k) => !same(before_[k], tableFields[k]))
  if (!tableChanged && seats.length === 0 && hands.length === 0) return null

  return {
    p_table: tableFields,
    p_version: version,
    p_seats: seats,
    p_hands: hands,
    p_actions: actions,
    p_touch: touch,
    p_money: money(before, after, oldSeats),
  }
}

/** Real mode's buy-ins, final stacks and settle-up for this save. Null in casual mode or if no money moved */
function money(before: Table, after: Table, oldSeats: Map<string, Seat>): Money | null {
  if (!after.gameId) return null
  const changed = after.seats.filter((s) => !same(oldSeats.get(s.playerId), s))
  const buyIns = changed
    .map((s) => ({ player_id: s.playerId, amount: s.boughtIn - (oldSeats.get(s.playerId)?.boughtIn ?? 0) }))
    .filter((b) => b.amount > 0)
  const ended = before.status === 'open' && after.status === 'finished'
  if (!changed.length && !ended) return null
  // nothing was played, so there's nothing to settle or put in History
  const cancel = ended && after.handCount === 0
  return {
    game_id: after.gameId,
    players: changed.map((s) => ({ player_id: s.playerId, final_stack: s.status === 'left' ? s.cashedOut : null })),
    buy_ins: buyIns,
    // chips are conserved, so the nets always sum to zero (settle throws if they somehow don't)
    transfers: ended && !cancel ? settle(after.seats.map((s) => ({ playerId: s.playerId, net: s.cashedOut - s.boughtIn }))) : null,
    cancel,
  }
}
