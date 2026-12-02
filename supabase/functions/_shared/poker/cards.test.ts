import { describe, expect, it } from 'vitest'
import { isCard, isFullDeck, newDeck, randomIntFrom, rankOf, secureRandomInt, shuffle, shuffledDeck, suitOf } from './cards.ts'
import { seededRandom } from './testing.ts'

describe('cards', () => {
  it('has 52 different valid cards', () => {
    const deck = newDeck()
    expect(deck).toHaveLength(52)
    expect(new Set(deck).size).toBe(52)
    expect(deck.every(isCard)).toBe(true)
    expect(isFullDeck(deck)).toBe(true)
  })

  it('reads ranks and suits', () => {
    expect(rankOf('2c')).toBe(2)
    expect(rankOf('Td')).toBe(10)
    expect(rankOf('As')).toBe(14)
    expect(suitOf('Kh')).toBe('h')
  })

  it('rejects things that are not cards', () => {
    for (const bad of ['', 'A', '1s', 'Ax', 'as', 'AsK', '10h', 7, null]) expect(isCard(bad)).toBe(false)
  })

  it('spots decks with a missing, extra or duplicated card', () => {
    const deck = newDeck()
    expect(isFullDeck(deck.slice(1))).toBe(false)
    expect(isFullDeck([...deck, 'As'])).toBe(false)
    expect(isFullDeck(['As', ...deck.slice(1)].map((c, i) => (i === 1 ? 'As' : c)))).toBe(false)
  })
})

describe('random numbers', () => {
  it('rejects values that would bias the result', () => {
    // with max = 3, 2^32 isn't a multiple of 3, so the top 1 value (2^32 - 1) must be thrown away
    const values = [2 ** 32 - 1, 2 ** 32 - 1, 7]
    const r = randomIntFrom(() => values.shift()!)
    expect(r(3)).toBe(7 % 3)
    expect(values).toHaveLength(0)
  })

  it('refuses bad ranges', () => {
    expect(() => secureRandomInt(0)).toThrow()
    expect(() => secureRandomInt(1.5)).toThrow()
    expect(() => secureRandomInt(-3)).toThrow()
  })

  it('secure random stays in range', () => {
    for (let i = 0; i < 2000; i++) {
      const x = secureRandomInt(52)
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x).toBeLessThan(52)
      expect(Number.isInteger(x)).toBe(true)
    }
  })
})

describe('shuffle', () => {
  it('keeps every card exactly once', () => {
    for (let i = 0; i < 200; i++) expect(isFullDeck(shuffledDeck())).toBe(true)
  })

  it("doesn't change the deck passed in", () => {
    const deck = newDeck()
    shuffle(deck)
    expect(deck).toEqual(newDeck())
  })

  it('is the same for the same seed and different for different seeds', () => {
    expect(shuffledDeck(seededRandom(42))).toEqual(shuffledDeck(seededRandom(42)))
    expect(shuffledDeck(seededRandom(42))).not.toEqual(shuffledDeck(seededRandom(43)))
  })

  /** Chi-squared statistic for card-vs-position counts over many shuffles */
  function positionChiSquared(shuffler: (deck: string[]) => string[], runs: number): number {
    const counts = Array.from({ length: 52 }, () => new Array(52).fill(0))
    const deck = newDeck()
    const index = new Map(deck.map((c, i) => [c, i]))
    for (let r = 0; r < runs; r++) shuffler(deck).forEach((c, pos) => counts[index.get(c)!][pos]++)
    const expected = runs / 52
    let chi = 0
    for (const row of counts) for (const n of row) chi += (n - expected) ** 2 / expected
    return chi
  }

  // 51*51 = 2601 degrees of freedom: a fair shuffle averages ~2601 (sd ~72)
  it('puts every card in every position about equally often (chi-squared)', () => {
    const random = seededRandom(1)
    const chi = positionChiSquared((d) => shuffle(d, random), 52_000)
    expect(chi).toBeLessThan(3000)
    expect(chi).toBeGreaterThan(2200)
  }, 60_000)

  it('a deliberately biased shuffle fails the same check (so the check can catch bias)', () => {
    const random = seededRandom(1)
    // classic mistake: swapping with any position, not just the part not yet shuffled
    const naive = (items: string[]) => {
      const a = items.slice()
      for (let i = 0; i < a.length; i++) {
        const j = random(a.length)
        ;[a[i], a[j]] = [a[j], a[i]]
      }
      return a
    }
    expect(positionChiSquared(naive, 52_000)).toBeGreaterThan(3000)
  }, 60_000)
})
