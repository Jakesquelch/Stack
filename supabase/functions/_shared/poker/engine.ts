/**
 * No-Limit Texas Hold'em: one hand, from blinds to payout.
 *
 * Pure functions with no I/O. The state is plain JSON so it can be stored as-is.
 * `act()` never changes the state passed in; it returns a new one or throws a PokerError.
 * All amounts are integer chips (pence in real mode).
 *
 * Rules (see docs/online-plan.md §6):
 * - Heads-up: the button posts the small blind and acts first preflop, last after the flop.
 * - Short blinds post what they have (all-in). Callers still owe the full big blind.
 * - A bet/raise must be at least the last full bet/raise, unless it's all-in.
 * - An all-in that isn't a full raise doesn't reopen raising for players who have already acted,
 *   unless the short raises add up to a full raise for them (TDA rule).
 * - Uncalled chips are returned at the end of each betting round.
 * - Split pots: odd chips go one at a time to winners from the left of the button.
 */
import { type Card, isFullDeck } from './cards.ts'
import { evaluate, type HandValue } from './evaluate.ts'
import { awardPots, buildPots, type PotResult } from './pots.ts'

export const MIN_PLAYERS = 2
export const MAX_PLAYERS = 9

export type Street = 'preflop' | 'flop' | 'turn' | 'river'
export type Phase = Street | 'complete'

export type Blinds = { smallBlind: number; bigBlind: number }

export type SeatInput = { id: string; stack: number }

export type HandPlayer = {
  id: string
  /** Chips behind (not yet bet) */
  stack: number
  hole: Card[]
  /** Chips put in on the current street */
  streetBet: number
  /** Chips put in during the whole hand */
  totalBet: number
  folded: boolean
  allIn: boolean
  /** Has made a voluntary action on this street (posting a blind doesn't count) */
  acted: boolean
  /** The bet to match right after this player last acted on this street */
  lastActedBet: number
}

export type LogType =
  | 'post_sb'
  | 'post_bb'
  | 'fold'
  | 'check'
  | 'call'
  | 'bet'
  | 'raise'
  | 'timeout_fold'
  | 'timeout_check'
  | 'return_uncalled'

export type LogEntry = {
  street: Street
  playerId: string
  type: LogType
  /** Chips moved by this action (into the pot, or back to the player for return_uncalled) */
  amount: number
  /** Player's street total after the action (for bets, raises, calls and blinds) */
  to?: number
  allIn?: boolean
}

export type HandResult = {
  /** True if everyone else folded, so no cards were shown */
  uncontested: boolean
  pots: PotResult[]
  /** Total won per player (players who won nothing are left out) */
  payouts: Record<string, number>
  /** Hands shown at showdown */
  shown: Record<string, HandValue>
}

export type HandState = {
  blinds: Blinds
  /** Players dealt in, in seat order (clockwise) */
  players: HandPlayer[]
  button: number
  smallBlindSeat: number
  bigBlindSeat: number
  /** Cards still to come, top first. Secret. */
  deck: Card[]
  burned: Card[]
  board: Card[]
  phase: Phase
  /** Index into players of whose turn it is, or null */
  toAct: number | null
  /** Street total everyone must match */
  currentBet: number
  /** Size of the last full bet/raise this street: the next raise must be at least this much */
  minRaise: number
  log: LogEntry[]
  result: HandResult | null
  /** Sum of all stacks at the start, for checking nothing was created or lost */
  chipsAtStart: number
}

export type Action =
  | { type: 'fold' }
  | { type: 'check' }
  | { type: 'call' }
  /** Bet, or raise, so that your total for this street becomes `to` */
  | { type: 'bet'; to: number }
  /** Turn clock ran out: check if free, otherwise fold */
  | { type: 'timeout' }

export type ErrorCode =
  | 'bad_setup'
  | 'hand_over'
  | 'not_your_turn'
  | 'unknown_player'
  | 'cannot_check'
  | 'nothing_to_call'
  | 'cannot_raise'
  | 'bet_too_small'
  | 'bet_too_big'
  | 'bad_amount'
  | 'bad_action'

export class PokerError extends Error {
  code: ErrorCode
  constructor(code: ErrorCode, message: string) {
    super(message)
    this.code = code
    this.name = 'PokerError'
  }
}

const isChips = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

// ---------------------------------------------------------------- starting a hand

/**
 * Deals a new hand.
 * @param seats players being dealt in, clockwise, all with chips
 * @param button index into `seats` of the dealer button
 * @param deck a shuffled full deck (use shuffledDeck()); tests pass a stacked one
 * @param options.returning players coming back from sitting out. Each posts a live big blind
 *   (topping up a small blind to a big one) so sitting out never dodges the blinds
 */
export function startHand(
  blinds: Blinds,
  seats: readonly SeatInput[],
  button: number,
  deck: readonly Card[],
  options: { returning?: readonly string[] } = {},
): HandState {
  const { smallBlind, bigBlind } = blinds
  if (!isChips(smallBlind) || !isChips(bigBlind) || smallBlind <= 0 || bigBlind < smallBlind) {
    throw new PokerError('bad_setup', `Bad blinds ${smallBlind}/${bigBlind}`)
  }
  if (seats.length < MIN_PLAYERS || seats.length > MAX_PLAYERS) {
    throw new PokerError('bad_setup', `Need ${MIN_PLAYERS}-${MAX_PLAYERS} players, got ${seats.length}`)
  }
  if (new Set(seats.map((s) => s.id)).size !== seats.length) throw new PokerError('bad_setup', 'Duplicate player')
  for (const s of seats) {
    if (!isChips(s.stack) || s.stack <= 0) throw new PokerError('bad_setup', `${s.id} has no chips`)
  }
  if (!Number.isInteger(button) || button < 0 || button >= seats.length) throw new PokerError('bad_setup', 'Bad button')
  if (!isFullDeck(deck)) throw new PokerError('bad_setup', 'Deck must be a full 52-card deck')
  const returning = options.returning ?? []
  for (const id of returning) {
    if (!seats.some((s) => s.id === id)) throw new PokerError('bad_setup', `${id} is returning but isn't dealt in`)
  }

  const n = seats.length
  const state: HandState = {
    blinds: { smallBlind, bigBlind },
    players: seats.map((s) => ({
      id: s.id,
      stack: s.stack,
      hole: [],
      streetBet: 0,
      totalBet: 0,
      folded: false,
      allIn: false,
      acted: false,
      lastActedBet: 0,
    })),
    button,
    smallBlindSeat: n === 2 ? button : (button + 1) % n,
    bigBlindSeat: n === 2 ? (button + 1) % n : (button + 2) % n,
    deck: deck.slice(),
    burned: [],
    board: [],
    phase: 'preflop',
    toAct: null,
    currentBet: bigBlind,
    minRaise: bigBlind,
    log: [],
    result: null,
    chipsAtStart: seats.reduce((sum, s) => sum + s.stack, 0),
  }

  // two cards each, one at a time, starting left of the button
  for (let round = 0; round < 2; round++) {
    for (let k = 1; k <= n; k++) state.players[(button + k) % n].hole.push(state.deck.shift()!)
  }

  post(state, state.smallBlindSeat, smallBlind, 'post_sb')
  post(state, state.bigBlindSeat, bigBlind, 'post_bb')
  // returning players post a live big blind: like the big blind, they get the option if nobody raises
  state.players.forEach((p, seat) => {
    if (returning.includes(p.id) && seat !== state.bigBlindSeat) post(state, seat, bigBlind, 'post_bb')
  })

  // first to act preflop: heads-up the button (small blind), otherwise left of the big blind
  const first = n === 2 ? button : (state.bigBlindSeat + 1) % n
  advance(state, first)
  return state
}

/** Brings the player's bet up to `blind` (or all-in if they have less) */
function post(state: HandState, seat: number, blind: number, type: LogType) {
  const p = state.players[seat]
  const amount = Math.min(blind - p.streetBet, p.stack)
  if (amount <= 0) return
  commit(p, amount)
  state.log.push({ street: 'preflop', playerId: p.id, type, amount, to: p.streetBet, allIn: p.allIn || undefined })
}

function commit(p: HandPlayer, amount: number) {
  p.stack -= amount
  p.streetBet += amount
  p.totalBet += amount
  if (p.stack === 0) p.allIn = true
}

// ---------------------------------------------------------------- what can the player do

export type LegalActions = {
  playerId: string
  canFold: boolean
  canCheck: boolean
  /** Chips needed to call (0 if nothing to call). If more than the stack, calling puts them all-in for less */
  toCall: number
  /** Chips a call actually puts in */
  callAmount: number
  /** Can bet/raise at all */
  canBet: boolean
  /** Smallest legal `to` for a bet/raise (equal to maxBetTo when only an all-in is possible) */
  minBetTo: number
  /** Largest `to`: all-in */
  maxBetTo: number
}

export function legalActions(state: HandState): LegalActions | null {
  if (state.phase === 'complete' || state.toAct === null) return null
  const p = state.players[state.toAct]
  const toCall = state.currentBet - p.streetBet
  const maxBetTo = p.streetBet + p.stack
  const canBet = mayRaise(state, p) && p.stack > toCall
  const fullMin = state.currentBet + state.minRaise
  return {
    playerId: p.id,
    canFold: true,
    canCheck: toCall === 0,
    toCall,
    callAmount: Math.min(toCall, p.stack),
    canBet,
    minBetTo: canBet ? Math.min(fullMin, maxBetTo) : 0,
    maxBetTo: canBet ? maxBetTo : 0,
  }
}

/**
 * Raising is open to a player who hasn't acted yet this street, or who now faces at least a full raise since they did.
 * Never when everyone else still in the hand is all-in: nobody could call it, so it's call or fold.
 */
function mayRaise(state: HandState, p: HandPlayer): boolean {
  if (!state.players.some((o) => o !== p && canAct(o))) return false
  return !p.acted || state.currentBet - p.lastActedBet >= state.minRaise
}

// ---------------------------------------------------------------- acting

export function act(previous: HandState, playerId: string, action: Action): HandState {
  if (previous.phase === 'complete') throw new PokerError('hand_over', 'The hand is over')
  if (!previous.players.some((p) => p.id === playerId)) throw new PokerError('unknown_player', `${playerId} isn't in this hand`)
  if (previous.toAct === null || previous.players[previous.toAct].id !== playerId) {
    throw new PokerError('not_your_turn', "It's not your turn")
  }

  const state: HandState = structuredClone(previous)
  const seat = state.toAct!
  const p = state.players[seat]
  const street = state.phase as Street
  const toCall = state.currentBet - p.streetBet

  let resolved: Action = action
  let timedOut = false
  if (action.type === 'timeout') {
    resolved = toCall === 0 ? { type: 'check' } : { type: 'fold' }
    timedOut = true
  }

  switch (resolved.type) {
    case 'fold':
      p.folded = true
      state.log.push({ street, playerId: p.id, type: timedOut ? 'timeout_fold' : 'fold', amount: 0 })
      break

    case 'check':
      if (toCall !== 0) throw new PokerError('cannot_check', `You can't check, it's ${toCall} to call`)
      state.log.push({ street, playerId: p.id, type: timedOut ? 'timeout_check' : 'check', amount: 0 })
      break

    case 'call': {
      if (toCall === 0) throw new PokerError('nothing_to_call', 'Nothing to call: check instead')
      const amount = Math.min(toCall, p.stack)
      commit(p, amount)
      state.log.push({ street, playerId: p.id, type: 'call', amount, to: p.streetBet, allIn: p.allIn || undefined })
      break
    }

    case 'bet': {
      const to = resolved.to
      if (!isChips(to)) throw new PokerError('bad_amount', `Bad amount: ${to}`)
      if (!state.players.some((o) => o !== p && canAct(o))) {
        throw new PokerError('cannot_raise', 'Everyone else is all-in: call or fold')
      }
      if (!mayRaise(state, p)) {
        throw new PokerError('cannot_raise', "Raising isn't open to you: the all-in wasn't a full raise")
      }
      const maxTo = p.streetBet + p.stack
      if (p.stack <= toCall) throw new PokerError('cannot_raise', "You don't have enough to raise: call instead")
      if (to > maxTo) throw new PokerError('bet_too_big', `You only have ${maxTo} in total`)
      if (to <= state.currentBet) throw new PokerError('bet_too_small', `Must be more than ${state.currentBet}`)
      const minTo = state.currentBet + state.minRaise
      if (to < minTo && to !== maxTo) throw new PokerError('bet_too_small', `Minimum is ${minTo} (or all-in)`)

      const wasBet = state.currentBet === 0
      const raiseBy = to - state.currentBet
      if (raiseBy >= state.minRaise) state.minRaise = raiseBy // a full bet/raise sets the new minimum
      state.currentBet = to
      const amount = to - p.streetBet
      commit(p, amount)
      state.log.push({ street, playerId: p.id, type: wasBet ? 'bet' : 'raise', amount, to, allIn: p.allIn || undefined })
      break
    }

    default:
      throw new PokerError('bad_action', `Unknown action ${(resolved as { type: string }).type}`)
  }

  p.acted = true
  p.lastActedBet = state.currentBet

  advance(state, (seat + 1) % state.players.length)
  return state
}

// ---------------------------------------------------------------- moving the hand along

const live = (state: HandState) => state.players.filter((p) => !p.folded)
const canAct = (p: HandPlayer) => !p.folded && !p.allIn

function needsAction(state: HandState, p: HandPlayer): boolean {
  if (!canAct(p)) return false
  if (p.streetBet < state.currentBet) return true
  if (p.acted) return false
  // hasn't acted and isn't facing a bet: only worth asking if someone else could still bet against them
  return state.players.some((q) => q !== p && canAct(q))
}

/** Finds the next player to act starting from `from`, or ends the betting round */
function advance(state: HandState, from: number) {
  if (live(state).length === 1) {
    endRound(state)
    return
  }
  const n = state.players.length
  for (let k = 0; k < n; k++) {
    const i = (from + k) % n
    if (needsAction(state, state.players[i])) {
      state.toAct = i
      return
    }
  }
  endRound(state)
}

function endRound(state: HandState) {
  state.toAct = null
  returnUncalled(state)

  if (live(state).length === 1) {
    finish(state)
    return
  }

  // more betting only if 2+ players still have chips; otherwise run the board out
  while (state.phase !== 'river') {
    nextStreet(state)
    if (state.players.filter(canAct).length >= 2) {
      // first to act after the flop: first player left of the button still in with chips
      advance(state, (state.button + 1) % state.players.length)
      return
    }
  }
  finish(state)
}

/** If one player bet more than anyone else put in this street, give them the extra back */
function returnUncalled(state: HandState) {
  const sorted = state.players.map((p) => p.streetBet).sort((a, b) => b - a)
  const [top, second = 0] = sorted
  if (top === second) return
  const p = state.players.find((q) => q.streetBet === top)!
  const extra = top - second
  p.stack += extra
  p.streetBet -= extra
  p.totalBet -= extra
  p.allIn = p.stack === 0
  state.log.push({ street: state.phase as Street, playerId: p.id, type: 'return_uncalled', amount: extra })
}

function nextStreet(state: HandState) {
  const next: Record<string, Street> = { preflop: 'flop', flop: 'turn', turn: 'river' }
  state.phase = next[state.phase]
  state.burned.push(state.deck.shift()!)
  const count = state.phase === 'flop' ? 3 : 1
  for (let i = 0; i < count; i++) state.board.push(state.deck.shift()!)
  for (const p of state.players) {
    p.streetBet = 0
    p.acted = false
    p.lastActedBet = 0
  }
  state.currentBet = 0
  state.minRaise = state.blinds.bigBlind
}

function finish(state: HandState) {
  const remaining = live(state)
  const uncontested = remaining.length === 1
  const n = state.players.length
  const oddChipOrder = Array.from({ length: n }, (_, k) => state.players[(state.button + 1 + k) % n].id)

  const pots = buildPots(state.players.map((p) => ({ id: p.id, amount: p.totalBet, folded: p.folded })))
  const shown: Record<string, HandValue> = {}
  const scores: Record<string, number> = {}
  if (!uncontested) {
    for (const p of remaining) {
      shown[p.id] = evaluate([...p.hole, ...state.board])
      scores[p.id] = shown[p.id].score
    }
  }
  const results = awardPots(pots, scores, oddChipOrder)

  const payouts: Record<string, number> = {}
  for (const pot of results) {
    for (const [id, chips] of Object.entries(pot.shares)) if (chips > 0) payouts[id] = (payouts[id] ?? 0) + chips
  }
  for (const p of state.players) p.stack += payouts[p.id] ?? 0

  state.phase = 'complete'
  state.toAct = null
  state.result = { uncontested, pots: results, payouts, shown }

  const total = state.players.reduce((sum, p) => sum + p.stack, 0)
  if (total !== state.chipsAtStart) {
    throw new Error(`Chip leak: started with ${state.chipsAtStart}, ended with ${total}`)
  }
}

// ---------------------------------------------------------------- helpers for the server

/** Final stacks after the hand (only meaningful once complete) */
export function stacks(state: HandState): Record<string, number> {
  return Object.fromEntries(state.players.map((p) => [p.id, p.stack]))
}

/** Chips in the middle right now */
export function potTotal(state: HandState): number {
  if (state.phase === 'complete') return 0
  return state.players.reduce((sum, p) => sum + p.totalBet, 0)
}

/**
 * What one person is allowed to see. Never includes the deck or burned cards.
 * Hole cards: only the viewer's own, plus hands shown at showdown.
 * Pass viewerId = null for a spectator.
 */
export function publicView(state: HandState, viewerId: string | null) {
  const shownIds = state.result ? Object.keys(state.result.shown) : []
  return {
    blinds: state.blinds,
    button: state.button,
    smallBlindSeat: state.smallBlindSeat,
    bigBlindSeat: state.bigBlindSeat,
    board: state.board.slice(),
    phase: state.phase,
    toAct: state.toAct,
    currentBet: state.currentBet,
    minRaise: state.minRaise,
    pot: potTotal(state),
    log: state.log.slice(),
    result: state.result,
    players: state.players.map((p) => ({
      id: p.id,
      stack: p.stack,
      streetBet: p.streetBet,
      totalBet: p.totalBet,
      folded: p.folded,
      allIn: p.allIn,
      hole: p.id === viewerId || shownIds.includes(p.id) ? p.hole.slice() : null,
    })),
  }
}
