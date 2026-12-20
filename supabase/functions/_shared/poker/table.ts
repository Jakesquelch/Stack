/**
 * An online table: seats, the button, sitting out, top-ups, turn clocks and dealing hand after hand.
 * Wraps the single-hand engine in engine.ts.
 *
 * Pure functions with no I/O, like the engine. The Edge Function loads a Table, calls apply(), and saves
 * the result. Times are epoch milliseconds; the caller passes `now` so tests control the clock.
 * All amounts are integer chips (pence in real mode).
 *
 * Rules (see docs/online-plan.md §2 and §6):
 * - Seat order is the order around the table. A newcomer sits directly to the right of the button.
 * - The first hand waits for someone seated to press Start (so players can wait for the rest to sit down),
 *   once 2+ active seats have chips. From then on a hand is dealt whenever 2+ of them are there.
 * - A hand is dealt to every active seat with chips.
 * - Turn clock, then the player's time bank (if connected) or a one-off grace period (if disconnected),
 *   then an automatic check/fold. Two timeouts in a row, or any timeout while disconnected, sits you out.
 * - Anyone not dealt into a hand owes a big blind, posted live when they're next dealt in.
 * - Leaving mid-hand folds you when your turn comes; you're cashed out when the hand ends (even if you'd
 *   already folded: an uncalled bet can still come back to you).
 * - Once a hand ends, anyone dealt into it can show one or both of their cards, until the next hand is dealt.
 *   Anyone with "always show my cards" on has theirs turned over for them.
 *
 * Mini games (side games), switched on and off by anyone seated. Each pays its own stake a player
 * (SIDE_GAME_STAKE unless changed), also set by anyone seated.
 * A hand plays by the mini games (and 7-2 stake) that were on when it was dealt: changing them mid-hand counts
 * from the next hand, so nobody can dodge (or claim) a payout once they've seen their cards.
 * - 7-2 game: win a pot outright (not a split) holding 7-2 (suited or offsuit) and everyone else dealt in pays you.
 *   The cards are turned over for you, as proof.
 * - Nit game (dice): a round starts with the players dealt the next hand, and one dice fewer than there
 *   are of them. Winning a pot outright (not a split) without a dice takes one. When only one player is
 *   left without a dice, they've lost: they pay everyone else in the round, and the next hand starts a new
 *   round. Players who leave the table drop out of the round (with their dice). Players who sit down
 *   mid-round join the next. Switching it off once a dice has been won doesn't throw the round away: it's
 *   played to the end (the loser still pays), then the game switches off. Switching it back on before then
 *   carries on as normal. A round pays the stake set when it started: changing it counts from the next round,
 *   so nobody can cut what they owe once they're the last without a dice.
 * - If a payer is short, they pay what they have and the rest is added to their buy-in, as if they'd
 *   topped up to pay it. So chips still add up and the settle-up stays right.
 */
import { type Card, type RandomInt, secureRandomInt, shuffledDeck } from './cards.ts'
import { act, type Action, type HandState, legalActions, MAX_PLAYERS, potTotal, publicView, startHand } from './engine.ts'

export type Mode = 'real' | 'casual'

export type TableSettings = {
  mode: Mode
  smallBlind: number
  bigBlind: number
  minBuyIn: number
  maxBuyIn: number
  turnSeconds: number
  timeBankSeconds: number
  disconnectGraceSeconds: number
}

/** The one built-in profile: "Standard" */
export const STANDARD_SETTINGS: Omit<TableSettings, 'mode'> = {
  smallBlind: 10,
  bigBlind: 20,
  minBuyIn: 1500,
  maxBuyIn: 3000,
  turnSeconds: 30,
  timeBankSeconds: 60,
  disconnectGraceSeconds: 60,
}

/** Where the buy-in slider starts (£20 in real mode) */
export const DEFAULT_BUY_IN = 2000

/** No heartbeat for this long = disconnected */
export const STALE_AFTER_MS = 20_000
/** Pause after a hand ends so everyone can see the result */
export const NEXT_HAND_DELAY_MS = 7_000
/** Extra pause for a showdown (hands are turned over before the pot moves) */
export const SHOWDOWN_EXTRA_MS = 2_500
/** Extra pause per street dealt in an all-in run-out (the app reveals them one at a time) */
export const RUNOUT_STREET_MS = 1_800
/** Extra pause after a hand that pays out a mini game, so everyone can read who pays whom */
export const SIDE_GAME_EXTRA_MS = 3_000
/** What each player pays in a mini game unless the table changes it: 50p in real mode, 50 chips in casual */
export const SIDE_GAME_STAKE = 50
/** The stakes the app offers for a mini game */
export const SIDE_GAME_STAKES = [25, 50, 75]
/** The most a mini game can be set to pay */
export const MAX_SIDE_GAME_STAKE = 500
/** Timeouts in a row (while connected) before you're sat out */
export const TIMEOUTS_TO_SIT_OUT = 2

export type SeatStatus = 'active' | 'sitting_out' | 'left'

export type Seat = {
  playerId: string
  /** Position around the table, clockwise. Gaps are fine; left seats keep theirs so the button can move past them */
  order: number
  /** Chips behind. While dealt into a hand this is what's not yet bet */
  stack: number
  status: SeatStatus
  /** Timeouts in a row */
  timeouts: number
  timeBankMs: number
  /** Total bought in this session (first buy-in, re-sits and top-ups) */
  boughtIn: number
  /** Total taken away when leaving (or at the end of the session). Put back if they sit down again */
  cashedOut: number
  /** Asked to sit out while dealt in: sits out once the hand ends */
  sitOutNextHand: boolean
  leaveAfterHand: boolean
  /** Left mid-hand: folds on their turn, cashed out when the hand ends */
  leaving: boolean
  /** Top-up made during a hand, added when it ends */
  pendingTopUp: number
  /** Missed a hand (sitting out, or away after leaving with chips): posts a live big blind when next dealt in */
  owesBigBlind: boolean
  /** "Always show my cards": turned over at the end of every hand they're dealt into */
  autoShow: boolean
  /** Hands dealt into this session */
  handsDealt: number
  /** Hands they put money in by choice (called, bet or raised: blinds don't count) */
  handsPlayed: number
}

/** Which mini games are on, and what each pays a player */
export type SideGames = { nit: boolean; sevenTwo: boolean; nitStake: number; sevenTwoStake: number }

/**
 * The nit game in progress: who's in this round, and who has won a dice (in the order they won them).
 * `stake`: what the loser pays each player, fixed when the round started (rounds from before stakes could
 * change have none: SIDE_GAME_STAKE).
 * `last`: switched off mid-round, so the game switches off when this round ends
 */
export type NitRound = { players: string[]; dice: string[]; stake?: number; last?: boolean }

/** One player paying another in a mini game. `short` of it couldn't come from their stack (added to their buy-in) */
export type Payment = { from: string; to: string; amount: number; short: number }

/** What the mini games did at the end of a hand, in order */
export type SideEvent =
  /** Won a dice in the nit game */
  | { type: 'dice'; playerId: string }
  /** Won a pot outright with 7-2 (suited or offsuit): everyone else dealt in pays them */
  | { type: 'seven_two'; winner: string; cards: Card[]; payments: Payment[] }
  /** The last player without a dice pays everyone else in the round. `players` and `dice` are the round as it ended */
  | { type: 'nit_lost'; loser: string; players: string[]; dice: string[]; payments: Payment[] }

export type ClockPhase = 'turn' | 'bank' | 'grace'

export type Clock = {
  playerId: string
  /** Engine log length when the turn began, so each turn gets a fresh clock */
  seq: number
  phase: ClockPhase
  /** When the normal turn clock ran (or runs) out */
  turnEndsAt: number
  /** When the player is timed out unless the phase moves on */
  deadline: number
}

export type TableHand = {
  id: string
  handNo: number
  engine: HandState
  clock: Clock | null
  /** Players who've had their disconnect grace this hand (one each) */
  graceUsed: string[]
  finished: boolean
  /** Cards players chose to show after the hand: player id → which of their hole cards (0 and/or 1) */
  revealed: Record<string, number[]>
  /** What the mini games did when the hand ended */
  side: SideEvent[]
  /** The mini games this hand plays by: the ones on when it was dealt */
  games: SideGames
}

export type Table = {
  id: string
  settings: TableSettings
  status: 'open' | 'finished'
  /** End session was pressed during a hand: finish when it ends */
  closing: boolean
  hostPlayer: string
  /** Real mode: the games row its buy-ins, final stacks and settle-up go to. Null in casual mode */
  gameId: string | null
  buttonPlayer: string | null
  /** No new hand before this time (the pause after a hand) */
  nextHandAt: number | null
  handCount: number
  seats: Seat[]
  hand: TableHand | null
  sideGames: SideGames
  /** The nit game's current round. Null between rounds (one starts with the next hand) or with it off */
  nitRound: NitRound | null
}

export type Context = {
  now: number
  /** Last heartbeat per player (epoch ms) */
  lastSeen: Record<string, number>
  newId: () => string
  randomInt?: RandomInt
}

/** What a player can ask for. Engine actions also need the hand number and log length they saw */
export type Command =
  /**
   * New money to sit down with. Back this session after leaving with chips: you carry on with those,
   * plus this (0 or more, up to the max buy-in in total)
   */
  | { type: 'sit'; buyIn: number }
  | { type: 'top_up'; amount: number }
  | { type: 'act'; action: Exclude<Action, { type: 'timeout' }>; handNo: number; seq: number }
  | { type: 'tick' }
  /** Sit out until you come back (`back`). Dealt in: once the hand ends. Off cancels that */
  | { type: 'sit_out'; on: boolean }
  | { type: 'leave_after_hand'; on: boolean }
  | { type: 'back' }
  | { type: 'leave' }
  | { type: 'end_session' }
  /** Deal the first hand. After that, hands are dealt one after another without it */
  | { type: 'start' }
  /** After the hand: turn over some of your cards (0 = first, 1 = second) */
  | { type: 'show'; cards: number[] }
  /** Turn mini games on or off, or change what they pay (leave one out to keep it as it is) */
  | { type: 'side_games'; nit?: boolean; sevenTwo?: boolean; nitStake?: number; sevenTwoStake?: number }
  /** "Always show my cards" */
  | { type: 'auto_show'; on: boolean }

export type TableErrorCode =
  | 'table_closed'
  | 'already_seated'
  | 'not_seated'
  | 'table_full'
  | 'bad_buy_in'
  | 'bad_amount'
  | 'top_up_too_big'
  | 'no_hand'
  | 'state_changed'
  | 'no_chips'
  | 'not_enough_players'
  | 'bad_command'

export class TableError extends Error {
  code: TableErrorCode
  constructor(code: TableErrorCode, message: string) {
    super(message)
    this.code = code
    this.name = 'TableError'
  }
}

// ---------------------------------------------------------------- creating

export function newTable(id: string, hostPlayer: string, settings: TableSettings, gameId: string | null = null): Table {
  const s = settings
  if ((s.mode === 'real') !== (gameId !== null)) throw new TableError('bad_command', 'Real-money tables (and only those) need a game')
  const ints = [s.smallBlind, s.bigBlind, s.minBuyIn, s.maxBuyIn, s.turnSeconds, s.timeBankSeconds, s.disconnectGraceSeconds]
  if (!ints.every((n) => Number.isSafeInteger(n) && n >= 0)) throw new TableError('bad_command', 'Settings must be whole numbers')
  if (s.smallBlind <= 0 || s.bigBlind < s.smallBlind) throw new TableError('bad_command', 'Bad blinds')
  if (s.minBuyIn < s.bigBlind || s.maxBuyIn < s.minBuyIn) throw new TableError('bad_command', 'Bad buy-in range')
  if (s.turnSeconds < 5) throw new TableError('bad_command', 'Turn clock too short')
  return {
    id,
    settings: { ...s },
    status: 'open',
    closing: false,
    hostPlayer,
    gameId,
    buttonPlayer: null,
    nextHandAt: null,
    handCount: 0,
    seats: [],
    hand: null,
    sideGames: { nit: false, sevenTwo: false, nitStake: SIDE_GAME_STAKE, sevenTwoStake: SIDE_GAME_STAKE },
    nitRound: null,
  }
}

// ---------------------------------------------------------------- applying a command

/**
 * Runs any overdue timers, then the command, then moves the table along (auto-folds, ends hands, deals).
 * Returns a new Table; the one passed in isn't changed. Throws TableError or PokerError if not allowed.
 */
export function apply(previous: Table, playerId: string, command: Command, ctx: Context): Table {
  const t: Table = structuredClone(previous)
  if (t.status === 'finished') {
    if (command.type === 'tick') return t
    throw new TableError('table_closed', 'This table has closed')
  }

  progress(t, ctx)
  run(t, playerId, command, ctx)
  progress(t, ctx)
  checkChips(t)
  return t
}

function run(t: Table, playerId: string, c: Command, ctx: Context) {
  switch (c.type) {
    case 'tick':
      return
    case 'sit':
      return sit(t, playerId, c.buyIn)
    case 'show':
      return show(t, playerId, c.cards)
    case 'end_session':
      if (t.status !== 'open') return
      if (inProgress(t)) t.closing = true
      else close(t)
      return
  }

  const seat = mySeat(t, playerId)
  switch (c.type) {
    case 'start':
      // pressed twice at once, or the game's already going
      if (t.handCount > 0) return
      if (!deal(t, ctx)) throw new TableError('not_enough_players', 'Needs 2 players with chips to start')
      return

    case 'top_up': {
      if (!Number.isSafeInteger(c.amount) || c.amount <= 0) throw new TableError('bad_amount', 'Top up must be a whole amount above 0')
      const room = t.settings.maxBuyIn - seat.stack - seat.pendingTopUp - chipsInPot(t, playerId)
      if (c.amount > room) throw new TableError('top_up_too_big', `You can top up by at most ${Math.max(room, 0)}`)
      if (inHand(t, playerId)) seat.pendingTopUp += c.amount
      else seat.stack += c.amount
      seat.boughtIn += c.amount
      return
    }

    case 'act': {
      const h = t.hand
      if (!h || h.finished) throw new TableError('no_hand', 'No hand in progress')
      if (h.handNo !== c.handNo || h.engine.log.length !== c.seq) throw new TableError('state_changed', 'The table moved on: try again')
      const clock = h.clock
      h.engine = act(h.engine, playerId, c.action)
      if (clock?.playerId === playerId && clock.phase === 'bank') {
        seat.timeBankMs = Math.max(0, seat.timeBankMs - Math.max(0, ctx.now - clock.turnEndsAt))
      }
      seat.timeouts = 0
      syncStacks(t)
      return
    }

    case 'sit_out':
      if (c.on && !dealtIn(t, playerId)) {
        seat.status = 'sitting_out'
        seat.sitOutNextHand = false
      } else {
        seat.sitOutNextHand = c.on
      }
      return

    case 'leave_after_hand':
      if (c.on && !inHand(t, playerId)) cashOut(seat)
      else seat.leaveAfterHand = c.on
      return

    case 'back':
      if (seat.stack === 0 && seat.pendingTopUp === 0) throw new TableError('no_chips', 'Top up first')
      seat.status = 'active'
      seat.timeouts = 0
      seat.sitOutNextHand = false
      return

    case 'leave':
      if (inHand(t, playerId)) seat.leaving = true
      else cashOut(seat)
      return

    case 'side_games':
      for (const v of [c.nit, c.sevenTwo]) {
        if (v !== undefined && typeof v !== 'boolean') throw new TableError('bad_command', 'Mini games are on or off')
      }
      for (const v of [c.nitStake, c.sevenTwoStake]) {
        if (v !== undefined && !(Number.isSafeInteger(v) && v > 0 && v <= MAX_SIDE_GAME_STAKE)) {
          throw new TableError('bad_amount', `A mini game pays a whole amount from 1 to ${MAX_SIDE_GAME_STAKE}`)
        }
      }
      // from the next hand (7-2) or the next round (nit): see the rules at the top
      if (c.nitStake !== undefined) t.sideGames.nitStake = c.nitStake
      if (c.sevenTwoStake !== undefined) t.sideGames.sevenTwoStake = c.sevenTwoStake
      if (c.nit !== undefined) {
        const round = t.nitRound
        if (c.nit) {
          // on: a round starts with the next hand (or, switched off mid-round, it carries on as normal)
          t.sideGames.nit = true
          if (round) delete round.last
        } else if (round && round.dice.length > 0) {
          // dice have been won: play the round out, then switch off
          round.last = true
        } else {
          t.sideGames.nit = false
          t.nitRound = null
        }
      }
      if (c.sevenTwo !== undefined) t.sideGames.sevenTwo = c.sevenTwo
      return

    case 'auto_show': {
      if (typeof c.on !== 'boolean') throw new TableError('bad_command', 'Always show is on or off')
      seat.autoShow = c.on
      // switched on just after a hand you were in: show those cards too
      const h = t.hand
      if (c.on && h?.finished && h.engine.players.some((p) => p.id === playerId)) h.revealed[playerId] = [0, 1]
      return
    }

    default:
      throw new TableError('bad_command', `Unknown command ${(c as { type: string }).type}`)
  }
}

function sit(t: Table, playerId: string, buyIn: number) {
  if (t.closing) throw new TableError('table_closed', 'This table is closing')
  const existing = t.seats.find((s) => s.playerId === playerId)
  if (existing && existing.status !== 'left') throw new TableError('already_seated', "You're already sitting down")
  if (seated(t).length >= MAX_PLAYERS) throw new TableError('table_full', `The table is full (${MAX_PLAYERS} players)`)
  const { minBuyIn, maxBuyIn } = t.settings
  // left earlier this session with chips: carry on with them, so leaving and coming back isn't a rebuy
  const returning = existing?.cashedOut ?? 0
  if (returning > 0) {
    const most = Math.max(0, maxBuyIn - returning)
    if (!Number.isSafeInteger(buyIn) || buyIn < 0 || buyIn > most) {
      throw new TableError('bad_buy_in', `Add between 0 and ${most}`)
    }
  } else if (!Number.isSafeInteger(buyIn) || buyIn < minBuyIn || buyIn > maxBuyIn) {
    throw new TableError('bad_buy_in', `Buy in for between ${minBuyIn} and ${maxBuyIn}`)
  }

  // directly to the right of the button (just before it clockwise), or at the end if no hand has been dealt
  const button = t.seats.find((s) => s.playerId === t.buttonPlayer)
  let order: number
  if (button) {
    order = button.order
    for (const s of t.seats) if (s.order >= order && s !== existing) s.order++
  } else {
    order = t.seats.reduce((max, s) => Math.max(max, s.order + 1), 0)
  }

  const seat: Seat = existing ?? {
    playerId,
    order,
    stack: 0,
    status: 'active',
    timeouts: 0,
    timeBankMs: t.settings.timeBankSeconds * 1000,
    boughtIn: 0,
    cashedOut: 0,
    sitOutNextHand: false,
    leaveAfterHand: false,
    leaving: false,
    pendingTopUp: 0,
    owesBigBlind: false,
    autoShow: false,
    handsDealt: 0,
    handsPlayed: 0,
  }
  // a returning player keeps their time bank (it lasts the whole session), and still owes the big blind
  // for hands missed since leaving with chips, as if they'd sat out
  Object.assign(seat, { order, stack: returning + buyIn, status: 'active', timeouts: 0, owesBigBlind: returning > 0 && seat.owesBigBlind })
  seat.cashedOut -= returning
  seat.boughtIn += buyIn
  if (!existing) t.seats.push(seat)
}

/**
 * Shows some of your cards once the hand is over. Needs no seat: you may have left as the hand ended.
 * Showing a card that's already face up (shown before, or at showdown) does nothing.
 */
function show(t: Table, playerId: string, cards: number[]) {
  if (!Array.isArray(cards) || !cards.length || !cards.every((i) => i === 0 || i === 1)) {
    throw new TableError('bad_command', 'Pick which cards to show (0 and/or 1)')
  }
  const h = t.hand
  if (!h || !h.engine.players.some((p) => p.id === playerId)) throw new TableError('no_hand', "You weren't in the last hand")
  if (!h.finished) throw new TableError('no_hand', 'You can show your cards once the hand is over')
  const shown = new Set<number>([...(h.revealed[playerId] ?? []), ...cards])
  h.revealed[playerId] = [0, 1].filter((i) => shown.has(i))
}

// ---------------------------------------------------------------- moving the table along

/** Auto-acts for absent players, runs out clocks, ends hands and deals new ones, until it has to wait */
function progress(t: Table, ctx: Context) {
  for (let guard = 0; guard < 10_000; guard++) {
    const h = t.hand
    if (h && !h.finished) {
      const e = h.engine
      if (e.phase === 'complete') {
        endHand(t, ctx)
        continue
      }
      const actor = e.players[e.toAct!].id
      const seat = seatOf(t, actor)
      if (seat.leaving) {
        engineAct(t, actor, { type: 'fold' })
        continue
      }
      if (seat.status === 'sitting_out') {
        engineAct(t, actor, { type: 'timeout' })
        continue
      }
      if (!h.clock || h.clock.playerId !== actor || h.clock.seq !== e.log.length) {
        const turnEndsAt = ctx.now + t.settings.turnSeconds * 1000
        h.clock = { playerId: actor, seq: e.log.length, phase: 'turn', turnEndsAt, deadline: turnEndsAt }
      }
      if (ctx.now < h.clock.deadline) return
      if (!extendClock(t, h.clock, seat, ctx)) timeOut(t, seat, ctx)
      continue
    }

    if (t.closing) {
      close(t)
      return
    }
    // the first hand waits for Start
    if (t.handCount === 0) return
    if (t.nextHandAt !== null && ctx.now < t.nextHandAt) return
    t.nextHandAt = null
    if (!deal(t, ctx)) return
  }
  throw new Error('Table stuck in a loop')
}

/** The turn clock ran out: move to the time bank or the disconnect grace. False if neither is left */
function extendClock(t: Table, clock: Clock, seat: Seat, ctx: Context): boolean {
  if (clock.phase !== 'turn') return false
  const h = t.hand!
  if (connected(seat.playerId, ctx)) {
    if (seat.timeBankMs <= 0) return false
    clock.phase = 'bank'
    clock.deadline = clock.turnEndsAt + seat.timeBankMs
    return true
  }
  if (h.graceUsed.includes(seat.playerId)) return false
  h.graceUsed.push(seat.playerId)
  clock.phase = 'grace'
  clock.deadline = clock.turnEndsAt + t.settings.disconnectGraceSeconds * 1000
  return true
}

function timeOut(t: Table, seat: Seat, ctx: Context) {
  const clock = t.hand!.clock!
  if (clock.phase === 'bank') seat.timeBankMs = 0
  engineAct(t, seat.playerId, { type: 'timeout' })
  seat.timeouts++
  // disconnected players are sat out straight away so they don't stall every hand
  if (!connected(seat.playerId, ctx) || seat.timeouts >= TIMEOUTS_TO_SIT_OUT) seat.status = 'sitting_out'
}

function engineAct(t: Table, playerId: string, action: Action) {
  t.hand!.engine = act(t.hand!.engine, playerId, action)
  syncStacks(t)
}

function endHand(t: Table, ctx: Context) {
  const h = t.hand!
  h.finished = true
  h.clock = null
  syncStacks(t)
  for (const p of h.engine.players) {
    if (h.engine.log.some((l) => l.playerId === p.id && (l.type === 'call' || l.type === 'bet' || l.type === 'raise'))) {
      seatOf(t, p.id).handsPlayed++
    }
  }
  // top-ups first: a player can pay a mini game with money they've just put on the table
  for (const s of seated(t)) {
    s.stack += s.pendingTopUp
    s.pendingTopUp = 0
  }
  sideGames(t)
  for (const p of h.engine.players) {
    if (seatOf(t, p.id).autoShow) h.revealed[p.id] = [0, 1]
  }
  for (const s of seated(t)) if (s.leaving || s.leaveAfterHand) cashOut(s)
  t.nextHandAt = ctx.now + nextHandDelay(h.engine, h.side)
}

/** 7-2, suited or offsuit, either way round */
export function isSevenTwo(hole: Card[]): boolean {
  if (hole.length !== 2) return false
  return hole.map((c) => c[0]).sort().join('') === '27'
}

/** Pays the mini games for the hand that just ended (see the rules at the top) */
function sideGames(t: Table) {
  const h = t.hand!
  const e = h.engine
  const n = e.players.length
  // winners in a steady order: clockwise from the button's left, the same order the pot is dealt
  const winners = Array.from({ length: n }, (_, k) => e.players[(e.button + 1 + k) % n])
    .filter((p) => (e.result?.payouts[p.id] ?? 0) > 0)
  // a dice or a 7-2 bounty needs a pot won outright: a split doesn't count
  const soleWinners = winners.filter((p) => e.result!.pots.some((pot) => pot.winners.length === 1 && pot.winners[0] === p.id))

  if (h.games.sevenTwo) {
    for (const w of soleWinners) {
      if (!isSevenTwo(w.hole)) continue
      const payments = e.players.filter((p) => p.id !== w.id).map((p) => pay(t, p.id, w.id, h.games.sevenTwoStake))
      h.side.push({ type: 'seven_two', winner: w.id, cards: w.hole.slice(), payments })
      // the proof: turned over for everyone (it may have won without a showdown)
      h.revealed[w.id] = [0, 1]
    }
  }

  const round = t.nitRound
  if (h.games.nit && round) {
    // anyone who has left the table drops out, with their dice
    const stillHere = (id: string) => seatOf(t, id).status !== 'left'
    round.players = round.players.filter(stillHere)
    round.dice = round.dice.filter(stillHere)
    for (const w of soleWinners) {
      if (round.dice.length >= round.players.length - 1) break
      if (round.players.includes(w.id) && !round.dice.includes(w.id)) {
        round.dice.push(w.id)
        h.side.push({ type: 'dice', playerId: w.id })
      }
    }
    const without = round.players.filter((id) => !round.dice.includes(id))
    let over = round.players.length < 2
    if (!over && without.length === 1) {
      const loser = without[0]
      const stake = round.stake ?? SIDE_GAME_STAKE
      const payments = round.players.filter((id) => id !== loser).map((id) => pay(t, loser, id, stake))
      h.side.push({ type: 'nit_lost', loser, players: round.players.slice(), dice: round.dice.slice(), payments })
      over = true
    }
    if (over) {
      // switched off mid-round: now it's over, it's off
      if (round.last) t.sideGames.nit = false
      t.nitRound = null
    }
  }
}

/** One mini game payment. Whatever the payer's stack can't cover is added to their buy-in */
function pay(t: Table, from: string, to: string, stake: number): Payment {
  const payer = seatOf(t, from)
  const paid = Math.min(payer.stack, stake)
  const short = stake - paid
  payer.stack -= paid
  payer.boughtIn += short
  seatOf(t, to).stack += stake
  return { from, to, amount: stake, short }
}

/** What the pause after a hand depends on: a server hand or the app's PublicHand */
type EndedHand = Pick<HandState, 'result' | 'log' | 'board'>

/**
 * Long enough for the app to play out the end of the hand before the next one is dealt. The app uses
 * it too, to hold a session's last hand for as long before showing the results.
 */
export function nextHandDelay(e: EndedHand, side: SideEvent[] = []): number {
  const extra = side.some((x) => x.type !== 'dice') ? SIDE_GAME_EXTRA_MS : 0
  return extra + playDelay(e)
}

function playDelay(e: EndedHand): number {
  if (e.result?.uncontested) return NEXT_HAND_DELAY_MS
  const streetsWithAction = new Set(e.log.map((l) => l.street))
  const runout = (['flop', 'turn', 'river'] as const).filter(
    (street, i) => e.board.length >= 3 + i && !streetsWithAction.has(street),
  ).length
  return NEXT_HAND_DELAY_MS + SHOWDOWN_EXTRA_MS + runout * RUNOUT_STREET_MS
}

/** Deals the next hand if 2+ players can play. Returns false if not */
function deal(t: Table, ctx: Context): boolean {
  for (const s of seated(t)) {
    if (s.sitOutNextHand) {
      s.status = 'sitting_out'
      s.sitOutNextHand = false
    }
  }

  const ring = [...t.seats].sort((a, b) => a.order - b.order)
  const players = ring.filter((s) => s.status === 'active' && s.stack > 0)
  if (players.length < 2) return false

  // button: next player clockwise from the last button
  const last = ring.find((s) => s.playerId === t.buttonPlayer)
  let button = last ? players.findIndex((s) => s.order > last.order) : 0
  if (button === -1) button = 0

  const engine = startHand(
    { smallBlind: t.settings.smallBlind, bigBlind: t.settings.bigBlind },
    players.map((s) => ({ id: s.playerId, stack: s.stack })),
    button,
    shuffledDeck(ctx.randomInt ?? secureRandomInt),
    { returning: players.filter((s) => s.owesBigBlind).map((s) => s.playerId) },
  )
  // left with chips counts too: they carry on with them if they come back (see sit)
  for (const s of t.seats) {
    if (s.status !== 'left' || s.cashedOut > 0) s.owesBigBlind = !players.includes(s)
  }
  t.buttonPlayer = players[button].playerId
  t.handCount++
  for (const s of players) s.handsDealt++
  // a new nit round starts with everyone dealt in
  if (t.sideGames.nit && !t.nitRound) t.nitRound = { players: players.map((s) => s.playerId), dice: [], stake: t.sideGames.nitStake }
  t.hand = { id: ctx.newId(), handNo: t.handCount, engine, clock: null, graceUsed: [], finished: false, revealed: {}, side: [], games: { ...t.sideGames } }
  syncStacks(t)
  return true
}

function close(t: Table) {
  for (const s of seated(t)) cashOut(s)
  t.status = 'finished'
  t.closing = false
  t.nextHandAt = null
}

function cashOut(s: Seat) {
  s.cashedOut += s.stack + s.pendingTopUp
  Object.assign(s, {
    stack: 0,
    pendingTopUp: 0,
    status: 'left',
    sitOutNextHand: false,
    leaveAfterHand: false,
    leaving: false,
    owesBigBlind: false,
    timeouts: 0,
  })
}

// ---------------------------------------------------------------- helpers

const seated = (t: Table) => t.seats.filter((s) => s.status !== 'left')
const inProgress = (t: Table) => !!t.hand && !t.hand.finished

function seatOf(t: Table, playerId: string): Seat {
  const s = t.seats.find((x) => x.playerId === playerId)
  if (!s) throw new Error(`No seat for ${playerId}`)
  return s
}

function mySeat(t: Table, playerId: string): Seat {
  const s = t.seats.find((x) => x.playerId === playerId)
  if (!s || s.status === 'left') throw new TableError('not_seated', "You're not sitting at the table")
  return s
}

/** In the current hand and still live (not folded), so their stack can still change */
function dealtIn(t: Table, playerId: string): boolean {
  return inProgress(t) && t.hand!.engine.players.some((p) => p.id === playerId && !p.folded)
}

/** In the current hand at all (even folded): the engine owns their stack until it ends */
function inHand(t: Table, playerId: string): boolean {
  return inProgress(t) && t.hand!.engine.players.some((p) => p.id === playerId)
}

function chipsInPot(t: Table, playerId: string): number {
  if (!inProgress(t)) return 0
  return t.hand!.engine.players.find((p) => p.id === playerId)?.totalBet ?? 0
}

function connected(playerId: string, ctx: Context): boolean {
  return ctx.now - (ctx.lastSeen[playerId] ?? -Infinity) < STALE_AFTER_MS
}

/**
 * Seats show the engine's stacks while a hand is on. That includes folded players: an uncalled bet can
 * still come back to them, which is why nobody in a hand is cashed out until it ends.
 */
function syncStacks(t: Table) {
  if (!t.hand) return
  for (const p of t.hand.engine.players) {
    const s = seatOf(t, p.id)
    if (s.status !== 'left') s.stack = p.stack
  }
}

/** Chips never appear or vanish: everything bought in is on the table, in the pot, or cashed out */
export function checkChips(t: Table) {
  const inPot = t.hand && !t.hand.finished ? potTotal(t.hand.engine) : 0
  const held = t.seats.reduce((sum, s) => sum + s.stack + s.pendingTopUp + s.cashedOut, 0)
  const boughtIn = t.seats.reduce((sum, s) => sum + s.boughtIn, 0)
  if (held + inPot !== boughtIn) throw new Error(`Chip leak: bought in ${boughtIn}, but ${held} held + ${inPot} in the pot`)
}

/** Net result per player for the session (stack still on the table counts) */
export function results(t: Table): { playerId: string; boughtIn: number; net: number }[] {
  return t.seats.map((s) => ({
    playerId: s.playerId,
    boughtIn: s.boughtIn,
    net: s.cashedOut + s.stack + s.pendingTopUp - s.boughtIn,
  }))
}

/** The hand as everyone may see it: no deck, no hole cards except those shown at showdown or after the hand */
export function publicHand(h: TableHand) {
  const revealed: Record<string, (Card | null)[]> = {}
  for (const [id, which] of Object.entries(h.revealed ?? {})) {
    const hole = h.engine.players.find((p) => p.id === id)?.hole
    if (hole && which.length) revealed[id] = hole.map((card, i) => (which.includes(i) ? card : null))
  }
  return {
    handNo: h.handNo,
    finished: h.finished,
    clock: h.clock,
    graceUsed: h.graceUsed,
    /** What the player to act may do (not secret: anyone could work it out from the actions) */
    legal: h.finished ? null : legalActions(h.engine),
    ...publicView(h.engine, null),
    /** Cards shown after the hand, by choice: null for a card still face down */
    revealed,
    /** What the mini games did when the hand ended (older hands have none) */
    side: h.side ?? [],
  }
}

export type PublicHand = ReturnType<typeof publicHand>

/** When a client should next call tick (null if nothing is waiting on time) */
export function nextDeadline(t: Table): number | null {
  if (t.status !== 'open') return null
  if (t.hand && !t.hand.finished) return t.hand.clock?.deadline ?? null
  return t.nextHandAt
}
