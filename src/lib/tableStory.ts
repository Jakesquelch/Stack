// Turns a hand into a story the table can play out: deal, each action, chips sweeping into the pot,
// each street's cards, the showdown, the payout. The table shows the hand "as of" some number of beats,
// and steps through them with a pause after each, so you can follow what happened.
//
// Pure functions, so they're unit tested. The story only ever grows as the hand goes on (new actions
// and cards are added at the end), so the table can keep playing from wherever it had got to.
import type { LogEntry, Street } from '../../supabase/functions/_shared/poker/engine.ts'
import type { PublicHand } from '../../supabase/functions/_shared/poker/table.ts'

export type Beat =
  | { kind: 'deal' }
  | { kind: 'log'; entry: LogEntry }
  /** Bets at the end of a street slide into the pot */
  | { kind: 'sweep' }
  | { kind: 'board'; street: Exclude<Street, 'preflop'>; runout: boolean }
  | { kind: 'showdown' }
  | { kind: 'payout' }
  /** The mini games pay out (a 7-2 bounty, or the dice game's loser paying everyone) */
  | { kind: 'side' }

const STREETS: Street[] = ['preflop', 'flop', 'turn', 'river']
const BOARD_SIZE = { preflop: 0, flop: 3, turn: 4, river: 5 }

function streetOfBoard(cards: number): Street {
  return cards >= 5 ? 'river' : cards === 4 ? 'turn' : cards === 3 ? 'flop' : 'preflop'
}

export function beats(hand: PublicHand): Beat[] {
  const out: Beat[] = [{ kind: 'deal' }]
  let street: Street = 'preflop'
  let swept = false
  const advanceTo = (target: Street, runout: boolean) => {
    while (STREETS.indexOf(street) < STREETS.indexOf(target)) {
      if (!swept) out.push({ kind: 'sweep' })
      street = STREETS[STREETS.indexOf(street) + 1]
      out.push({ kind: 'board', street: street as Exclude<Street, 'preflop'>, runout })
      swept = true // nothing bet on the new street yet
    }
  }
  for (const entry of hand.log) {
    advanceTo(entry.street, false)
    out.push({ kind: 'log', entry })
    swept = false
  }
  // cards dealt with no action after them: the next street (waiting for its first action), or an all-in run-out
  advanceTo(streetOfBoard(hand.board.length), hand.finished)
  if (hand.finished && hand.result) {
    if (!swept) out.push({ kind: 'sweep' })
    if (!hand.result.uncontested) out.push({ kind: 'showdown' })
    out.push({ kind: 'payout' })
    if ((hand.side ?? []).some((e) => e.type !== 'dice')) out.push({ kind: 'side' })
  }
  return out
}

/** How long the table pauses after a beat before showing the next (ms) */
export function beatDuration(beat: Beat, players: number): number {
  switch (beat.kind) {
    case 'deal':
      return 300 + players * 2 * 90
    case 'log':
      if (beat.entry.type === 'post_sb' || beat.entry.type === 'post_bb') return 250
      if (beat.entry.type === 'return_uncalled') return 300
      return 550
    case 'sweep':
      return 500
    case 'board':
      return (beat.street === 'flop' ? 900 : 700) + (beat.runout ? 900 : 0)
    case 'showdown':
      return 1400
    case 'payout':
      return 1600
    case 'side':
      return 2500
  }
}

export type Tone = 'check' | 'call' | 'bet' | 'fold' | 'allin' | 'blind'

export type ScenePlayer = {
  stack: number
  streetBet: number
  folded: boolean
  allIn: boolean
  /** "Raise to 80", shown on the plate until the street ends */
  lastAction: { label: string; tone: Tone } | null
  /** Hole cards turned over (showdown) */
  showCards: boolean
  /** Chips won, once the pot has been paid out */
  won: number
}

export type Scene = {
  dealt: boolean
  players: Record<string, ScenePlayer>
  /** Chips collected in the middle (bets in front of players aren't in it yet) */
  pot: number
  board: string[]
  street: Street
  showdown: boolean
  paidOut: boolean
  /** The mini games have paid out */
  sidePaid: boolean
}

function actionLabel(e: LogEntry, chips: (n: number) => string): { label: string; tone: Tone } | null {
  const allIn = !!e.allIn
  switch (e.type) {
    case 'post_sb':
      return { label: `SB ${chips(e.amount)}`, tone: 'blind' }
    case 'post_bb':
      return { label: `BB ${chips(e.amount)}`, tone: 'blind' }
    case 'check':
      return { label: 'Check', tone: 'check' }
    case 'timeout_check':
      return { label: 'Check (time)', tone: 'check' }
    case 'fold':
      return { label: 'Fold', tone: 'fold' }
    case 'timeout_fold':
      return { label: 'Fold (time)', tone: 'fold' }
    case 'call':
      return { label: allIn ? `All-in ${chips(e.to ?? e.amount)}` : `Call ${chips(e.amount)}`, tone: allIn ? 'allin' : 'call' }
    case 'bet':
      return { label: allIn ? `All-in ${chips(e.to ?? e.amount)}` : `Bet ${chips(e.to ?? e.amount)}`, tone: allIn ? 'allin' : 'bet' }
    case 'raise':
      return { label: allIn ? `All-in ${chips(e.to ?? e.amount)}` : `Raise to ${chips(e.to ?? e.amount)}`, tone: allIn ? 'allin' : 'bet' }
    case 'return_uncalled':
      return null
  }
}

/** The table after the first `count` beats */
export function sceneAt(hand: PublicHand, count: number, chips: (n: number) => string = String): Scene {
  const all = beats(hand)
  const payouts = hand.result?.payouts ?? {}
  // stacks at the start of the hand: what's behind now, plus what went in, minus anything won
  const players: Record<string, ScenePlayer> = {}
  for (const p of hand.players) {
    players[p.id] = {
      stack: p.stack + p.totalBet - (hand.finished ? (payouts[p.id] ?? 0) : 0),
      streetBet: 0,
      folded: false,
      allIn: false,
      lastAction: null,
      showCards: false,
      won: 0,
    }
  }
  const scene: Scene = { dealt: false, players, pot: 0, board: [], street: 'preflop', showdown: false, paidOut: false, sidePaid: false }

  for (const beat of all.slice(0, count)) {
    switch (beat.kind) {
      case 'deal':
        scene.dealt = true
        break
      case 'log': {
        const e = beat.entry
        const p = players[e.playerId]
        if (!p) break
        if (e.type === 'return_uncalled') {
          p.stack += e.amount
          p.streetBet -= e.amount
          break
        }
        if (e.type === 'fold' || e.type === 'timeout_fold') p.folded = true
        if (['post_sb', 'post_bb', 'call', 'bet', 'raise'].includes(e.type)) {
          p.stack -= e.amount
          p.streetBet += e.amount
          if (e.allIn) p.allIn = true
        }
        p.lastAction = actionLabel(e, chips)
        break
      }
      case 'sweep':
        for (const p of Object.values(players)) {
          scene.pot += p.streetBet
          p.streetBet = 0
          p.lastAction = null
        }
        break
      case 'board':
        scene.street = beat.street
        scene.board = hand.board.slice(0, BOARD_SIZE[beat.street])
        break
      case 'showdown':
        scene.showdown = true
        for (const id of Object.keys(hand.result?.shown ?? {})) if (players[id]) players[id].showCards = true
        break
      case 'payout':
        scene.paidOut = true
        for (const [id, won] of Object.entries(payouts)) {
          if (!players[id]) continue
          players[id].stack += won
          players[id].won = won
        }
        scene.pot = 0
        break
      case 'side':
        scene.sidePaid = true
        for (const e of hand.side) {
          if (e.type === 'dice') continue
          for (const p of e.payments) {
            // only what came from their stack: the short part was added to their buy-in
            if (players[p.from]) players[p.from].stack -= p.amount - p.short
            if (players[p.to]) players[p.to].stack += p.amount
          }
        }
        break
    }
  }
  return scene
}

/**
 * The hand with your own action added before the server confirms it, so the table reacts the instant
 * you click. Dropped as soon as the server's version includes it (or something else happened first).
 */
export type Pending = { handNo: number; seq: number; entry: LogEntry }

export function withPending(hand: PublicHand, pending: Pending | null): PublicHand {
  if (!pending || hand.finished || hand.handNo !== pending.handNo || hand.log.length !== pending.seq) return hand
  return { ...hand, log: [...hand.log, pending.entry], legal: null }
}

/** What a click will look like in the log, worked out from the legal actions */
export function pendingEntry(
  hand: PublicHand,
  action: { type: 'fold' } | { type: 'check' } | { type: 'call' } | { type: 'bet'; to: number },
): LogEntry | null {
  const legal = hand.legal
  if (!legal || hand.phase === 'complete') return null
  const me = hand.players.find((p) => p.id === legal.playerId)
  if (!me) return null
  const street = hand.phase
  const base = { street, playerId: me.id }
  switch (action.type) {
    case 'fold':
      return { ...base, type: 'fold', amount: 0 }
    case 'check':
      return { ...base, type: 'check', amount: 0 }
    case 'call': {
      const amount = legal.callAmount
      return { ...base, type: 'call', amount, to: me.streetBet + amount, allIn: amount === me.stack || undefined }
    }
    case 'bet': {
      const amount = action.to - me.streetBet
      return {
        ...base,
        type: hand.currentBet === 0 ? 'bet' : 'raise',
        amount,
        to: action.to,
        allIn: amount === me.stack || undefined,
      }
    }
  }
}
