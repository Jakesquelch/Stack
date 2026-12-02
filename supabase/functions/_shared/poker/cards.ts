/**
 * Cards, decks and shuffling.
 * A card is a two-character string: rank then suit, e.g. "As", "Td", "7c".
 */

export type Card = string

export const RANKS = '23456789TJQKA'
export const SUITS = 'shdc'

/** Rank as a number: 2..14 (ace high) */
export function rankOf(card: Card): number {
  return RANKS.indexOf(card[0]) + 2
}

export function suitOf(card: Card): string {
  return card[1]
}

export function isCard(value: unknown): value is Card {
  return typeof value === 'string' && value.length === 2 && RANKS.includes(value[0]) && SUITS.includes(value[1])
}

/** All 52 cards in a fixed order */
export function newDeck(): Card[] {
  const deck: Card[] = []
  for (const s of SUITS) for (const r of RANKS) deck.push(r + s)
  return deck
}

/** True if `cards` is exactly the 52-card deck in some order (no duplicates, nothing missing) */
export function isFullDeck(cards: readonly Card[]): boolean {
  if (cards.length !== 52) return false
  const seen = new Set<string>()
  for (const c of cards) {
    if (!isCard(c) || seen.has(c)) return false
    seen.add(c)
  }
  return true
}

/** Returns an integer in [0, max). Must be uniform. */
export type RandomInt = (max: number) => number

/**
 * Builds an unbiased RandomInt from a source of uniform 32-bit integers.
 * Uses rejection sampling: plain `x % max` would favour small numbers whenever 2^32 isn't a multiple of max.
 */
export function randomIntFrom(next32: () => number): RandomInt {
  return (max: number) => {
    if (!Number.isInteger(max) || max <= 0 || max > 2 ** 32) throw new Error(`Bad random range: ${max}`)
    const limit = Math.floor(2 ** 32 / max) * max
    for (;;) {
      const x = next32()
      if (x < limit) return x % max
    }
  }
}

/** Cryptographically secure RandomInt (Web Crypto: available in browsers, Deno and Node) */
export const secureRandomInt: RandomInt = randomIntFrom(() => {
  const buf = new Uint32Array(1)
  globalThis.crypto.getRandomValues(buf)
  return buf[0]
})

/** Fisher–Yates shuffle. Returns a new array; the input isn't changed. */
export function shuffle<T>(items: readonly T[], randomInt: RandomInt = secureRandomInt): T[] {
  const a = items.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** A freshly shuffled 52-card deck */
export function shuffledDeck(randomInt: RandomInt = secureRandomInt): Card[] {
  return shuffle(newDeck(), randomInt)
}
