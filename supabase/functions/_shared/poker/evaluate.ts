/**
 * Hand evaluator: the best 5-card hand from 5, 6 or 7 cards.
 * `score` is a single number where higher always beats lower and equal means a split.
 */
import { type Card, isCard, rankOf, suitOf } from './cards.ts'

export const CATEGORIES = [
  'High card',
  'Pair',
  'Two pair',
  'Three of a kind',
  'Straight',
  'Flush',
  'Full house',
  'Four of a kind',
  'Straight flush',
] as const

export type Category = (typeof CATEGORIES)[number]

export type HandValue = {
  score: number
  category: Category
  /** The five cards that make the hand, most important first */
  best: Card[]
  /** e.g. "Full house, Kings full of Sevens" */
  name: string
}

/** category index first, then up to five tie-break ranks, packed in base 15 */
function pack(category: number, ranks: number[]): number {
  let score = category
  for (let i = 0; i < 5; i++) score = score * 15 + (ranks[i] ?? 0)
  return score
}

/** Highest card of a straight within these ranks, or 0. Handles the wheel (A-2-3-4-5 → 5). */
function straightHigh(ranks: Set<number>): number {
  for (let high = 14; high >= 5; high--) {
    let ok = true
    for (let r = high; r > high - 5; r--) {
      const need = r === 1 ? 14 : r
      if (!ranks.has(need)) {
        ok = false
        break
      }
    }
    if (ok) return high
  }
  return 0
}

/** Ranks of a straight with this top card, high to low (wheel: 5,4,3,2,A) */
function straightRanks(high: number): number[] {
  return [0, 1, 2, 3, 4].map((i) => (high - i === 1 ? 14 : high - i))
}

/** Picks one card for each requested rank (from `pool`, without reusing a card) */
function pickByRank(pool: Card[], ranks: number[]): Card[] {
  const left = pool.slice()
  return ranks.map((r) => {
    const i = left.findIndex((c) => rankOf(c) === r)
    if (i < 0) throw new Error('Evaluator bug: card not found')
    return left.splice(i, 1)[0]
  })
}

const NAMES = ['', '', 'Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines', 'Tens', 'Jacks', 'Queens', 'Kings', 'Aces']
const SINGLE = ['', '', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace']

function describe(category: number, ranks: number[]): string {
  const [a, b] = ranks
  switch (category) {
    case 8:
      return a === 14 ? 'Royal flush' : `Straight flush, ${SINGLE[a]} high`
    case 7:
      return `Four of a kind, ${NAMES[a]}`
    case 6:
      return `Full house, ${NAMES[a]} full of ${NAMES[b]}`
    case 5:
      return `Flush, ${SINGLE[a]} high`
    case 4:
      return `Straight, ${SINGLE[a]} high`
    case 3:
      return `Three of a kind, ${NAMES[a]}`
    case 2:
      return `Two pair, ${NAMES[a]} and ${NAMES[b]}`
    case 1:
      return `Pair of ${NAMES[a]}`
    default:
      return `${SINGLE[a]} high`
  }
}

function result(category: number, tiebreak: number[], best: Card[]): HandValue {
  return { score: pack(category, tiebreak), category: CATEGORIES[category], best, name: describe(category, tiebreak) }
}

export function evaluate(cards: readonly Card[]): HandValue {
  if (cards.length < 5 || cards.length > 7) throw new Error(`Need 5 to 7 cards, got ${cards.length}`)
  if (new Set(cards).size !== cards.length || !cards.every(isCard)) throw new Error(`Invalid cards: ${cards.join(' ')}`)

  const all = cards.slice()
  const counts = new Map<number, number>()
  const bySuit = new Map<string, Card[]>()
  for (const c of all) {
    counts.set(rankOf(c), (counts.get(rankOf(c)) ?? 0) + 1)
    const s = bySuit.get(suitOf(c)) ?? []
    s.push(c)
    bySuit.set(suitOf(c), s)
  }

  // ranks grouped by how many of each we hold, highest rank first
  const ranksDesc = [...counts.keys()].sort((x, y) => y - x)
  const withCount = (n: number) => ranksDesc.filter((r) => counts.get(r)! >= n)
  const exactly = (n: number) => ranksDesc.filter((r) => counts.get(r) === n)

  // flush / straight flush (at most one suit can have 5+ cards in 7)
  let flushCards: Card[] | null = null
  for (const s of bySuit.values()) if (s.length >= 5) flushCards = s.slice().sort((x, y) => rankOf(y) - rankOf(x))

  if (flushCards) {
    const sfHigh = straightHigh(new Set(flushCards.map(rankOf)))
    if (sfHigh) {
      const rs = straightRanks(sfHigh)
      return result(8, [sfHigh], pickByRank(flushCards, rs))
    }
  }

  const quads = withCount(4)
  if (quads.length) {
    const q = quads[0]
    const kicker = ranksDesc.find((r) => r !== q)!
    return result(7, [q, kicker], pickByRank(all, [q, q, q, q, kicker]))
  }

  const trips = withCount(3)
  if (trips.length) {
    const t = trips[0]
    const pairRank = ranksDesc.find((r) => r !== t && counts.get(r)! >= 2)
    if (pairRank !== undefined) {
      return result(6, [t, pairRank], pickByRank(all, [t, t, t, pairRank, pairRank]))
    }
  }

  if (flushCards) {
    const top = flushCards.slice(0, 5)
    return result(5, top.map(rankOf), top)
  }

  const high = straightHigh(new Set(ranksDesc))
  if (high) return result(4, [high], pickByRank(all, straightRanks(high)))

  if (trips.length) {
    const t = trips[0]
    const kickers = ranksDesc.filter((r) => r !== t).slice(0, 2)
    return result(3, [t, ...kickers], pickByRank(all, [t, t, t, ...kickers]))
  }

  const pairs = exactly(2)
  if (pairs.length >= 2) {
    const [p1, p2] = pairs
    const kicker = ranksDesc.find((r) => r !== p1 && r !== p2)!
    return result(2, [p1, p2, kicker], pickByRank(all, [p1, p1, p2, p2, kicker]))
  }

  if (pairs.length === 1) {
    const p = pairs[0]
    const kickers = ranksDesc.filter((r) => r !== p).slice(0, 3)
    return result(1, [p, ...kickers], pickByRank(all, [p, p, ...kickers]))
  }

  const top = ranksDesc.slice(0, 5)
  return result(0, top, pickByRank(all, top))
}
