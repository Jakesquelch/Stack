/** Helpers for the poker tests. Not used by the app. */
import { type Card, newDeck, type RandomInt, randomIntFrom } from './cards.ts'
import { type Action, act, type HandState, startHand } from './engine.ts'

/** Small seeded PRNG (mulberry32) so random tests can be replayed from their seed */
export function seededRandom(seed: number): RandomInt {
  let a = seed >>> 0
  return randomIntFrom(() => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return (t ^ (t >>> 14)) >>> 0
  })
}

/** "As Kd" → ["As", "Kd"] */
export const cards = (s: string): Card[] => s.trim().split(/\s+/).filter(Boolean)

/**
 * A deck arranged so the hand deals exactly these cards.
 * holes[i] = player i's two cards (by seat index, not dealing order); board = up to 5 community cards.
 * Anything not given is filled with the leftover cards. Burn cards come from the leftovers too.
 */
export function stackDeck(playerCount: number, button: number, holes: (string | null)[], board = ''): Card[] {
  const wanted = new Set<string>()
  const holeCards = holes.map((h) => (h ? cards(h) : []))
  const boardCards = cards(board)
  for (const c of [...holeCards.flat(), ...boardCards]) {
    if (wanted.has(c)) throw new Error(`Card used twice in test: ${c}`)
    wanted.add(c)
  }
  const spare = newDeck().filter((c) => !wanted.has(c))
  const take = (c: Card | undefined) => c ?? spare.shift()!

  const deck: Card[] = []
  for (let round = 0; round < 2; round++) {
    for (let k = 1; k <= playerCount; k++) deck.push(take(holeCards[(button + k) % playerCount]?.[round]))
  }
  deck.push(take(undefined)) // burn
  deck.push(take(boardCards[0]), take(boardCards[1]), take(boardCards[2]))
  deck.push(take(undefined)) // burn
  deck.push(take(boardCards[3]))
  deck.push(take(undefined)) // burn
  deck.push(take(boardCards[4]))
  deck.push(...spare)
  return deck
}

type Script = [playerId: string, action: Action | 'fold' | 'check' | 'call' | 'timeout' | number][]

/** Plays a list of actions; a number means "bet/raise to" that amount */
export function play(state: HandState, script: Script): HandState {
  for (const [id, a] of script) {
    const action: Action = typeof a === 'number' ? { type: 'bet', to: a } : typeof a === 'string' ? ({ type: a } as Action) : a
    state = act(state, id, action)
  }
  return state
}

/** Starts a hand with players named after their stacks, e.g. deal({ a: 1000, b: 500 }, ...) */
export function deal(
  stacks: Record<string, number>,
  opts: { button?: number; sb?: number; bb?: number; holes?: (string | null)[]; board?: string } = {},
): HandState {
  const seats = Object.entries(stacks).map(([id, stack]) => ({ id, stack }))
  const button = opts.button ?? 0
  const deck = stackDeck(seats.length, button, opts.holes ?? [], opts.board ?? '')
  return startHand({ smallBlind: opts.sb ?? 10, bigBlind: opts.bb ?? 20 }, seats, button, deck)
}

export function toActId(state: HandState): string | null {
  return state.toAct === null ? null : state.players[state.toAct].id
}
