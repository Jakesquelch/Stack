import { describe, expect, it } from 'vitest'
import { type Card, newDeck, rankOf, shuffledDeck, suitOf } from './cards.ts'
import { CATEGORIES, evaluate } from './evaluate.ts'
import { cards, seededRandom } from './testing.ts'

const ev = (s: string) => evaluate(cards(s))
const beats = (a: string, b: string) => expect(ev(a).score).toBeGreaterThan(ev(b).score)
const ties = (a: string, b: string) => expect(ev(a).score).toBe(ev(b).score)

describe('categories', () => {
  it.each([
    ['As Ks Qs Js Ts', 'Straight flush', 'Royal flush'],
    ['9h 8h 7h 6h 5h', 'Straight flush', 'Straight flush, Nine high'],
    ['5d 4d 3d 2d Ad', 'Straight flush', 'Straight flush, Five high'],
    ['7c 7d 7h 7s Kd', 'Four of a kind', 'Four of a kind, Sevens'],
    ['Kc Kd Kh 7s 7d', 'Full house', 'Full house, Kings full of Sevens'],
    ['Ah 9h 6h 4h 2h', 'Flush', 'Flush, Ace high'],
    ['Td 9c 8h 7s 6d', 'Straight', 'Straight, Ten high'],
    ['5c 4d 3h 2s Ad', 'Straight', 'Straight, Five high'],
    ['Ac Kd Qh Js Td', 'Straight', 'Straight, Ace high'],
    ['Qc Qd Qh 9s 2d', 'Three of a kind', 'Three of a kind, Queens'],
    ['Jc Jd 4h 4s Ad', 'Two pair', 'Two pair, Jacks and Fours'],
    ['Tc Td 8h 4s 2d', 'Pair', 'Pair of Tens'],
    ['Ac Jd 8h 4s 2d', 'High card', 'Ace high'],
  ])('%s is %s', (hand, category, name) => {
    const v = ev(hand)
    expect(v.category).toBe(category)
    expect(v.name).toBe(name)
  })

  it('category order is right', () => {
    const hands = [
      'Ac Jd 8h 4s 2d',
      'Tc Td 8h 4s 2d',
      'Jc Jd 4h 4s Ad',
      'Qc Qd Qh 9s 2d',
      '5c 4d 3h 2s Ad',
      'Ah 9h 6h 4h 2h',
      'Kc Kd Kh 7s 7d',
      '7c 7d 7h 7s Kd',
      '5d 4d 3d 2d Ad',
    ]
    for (let i = 1; i < hands.length; i++) beats(hands[i], hands[i - 1])
  })
})

describe('kickers and ties', () => {
  it('high card goes down all five cards', () => {
    beats('Ac Jd 8h 4s 3d', 'Ac Jd 8h 4s 2d')
    ties('Ac Jd 8h 4s 2d', 'Ah Js 8c 4d 2c')
  })
  it('pair: pair first, then kickers', () => {
    beats('2c 2d 3h 4s 5d', 'Ac Kd Qh Js 9d')
    beats('Tc Td Ah 4s 2d', 'Th Ts Kh Qs Jd')
    beats('Tc Td Ah 4s 3d', 'Th Ts Ac 4d 2d')
  })
  it('two pair: top pair, then second pair, then kicker', () => {
    beats('Ac Ad 2h 2s 3d', 'Kc Kd Qh Qs Ad')
    beats('Jc Jd 5h 5s 2d', 'Jh Js 4h 4s Ad')
    beats('Jc Jd 4h 4s Kd', 'Jh Js 4c 4d Qd')
  })
  it('trips kickers', () => {
    beats('8c 8d 8h As 2d', '8c 8d 8h Ks Qd')
  })
  it('the wheel is the lowest straight', () => {
    beats('6c 5d 4h 3s 2d', '5c 4d 3h 2s Ad')
  })
  it('no wrap-around straight (Q-K-A-2-3)', () => {
    expect(ev('Qc Kd Ah 2s 3d').category).toBe('High card')
  })
  it('flush compares all five cards', () => {
    beats('Ah Kh 9h 5h 3h', 'Ac Kc 9c 5c 2c')
  })
  it('full house: trips before pair', () => {
    beats('3c 3d 3h 2s 2d', '2c 2h 2s Ad Ah')
  })
  it('quads kicker', () => {
    beats('9c 9d 9h 9s Ad', '9c 9d 9h 9s Kd')
  })
  it('suits never break ties', () => {
    ties('As Kd Qh Js 9d', 'Ac Kc Qd Jd 9s')
  })
})

describe('best five from seven', () => {
  it('two sets make a full house with the higher set as trips', () => {
    const v = ev('Kc Kd Kh 7s 7d 7h 2c')
    expect(v.name).toBe('Full house, Kings full of Sevens')
  })
  it('trips + two pairs picks the higher pair', () => {
    expect(ev('5c 5d 5h Qs Qd 9h 9c').name).toBe('Full house, Fives full of Queens')
  })
  it('three pairs: best two pairs, kicker can come from the third pair', () => {
    const v = ev('Ac Ad Kh Ks 9c 9d 2h')
    expect(v.name).toBe('Two pair, Aces and Kings')
    ties('Ac Ad Kh Ks 9c 9d 2h', 'Ah As Kc Kd 9h 3c 2c')
  })
  it('flush beats straight when both are there', () => {
    expect(ev('2h 4h 6h 8h Th 7c 9d').category).toBe('Flush')
  })
  it('straight flush hiding inside a flush with a higher card', () => {
    const v = ev('Ah 9h 8h 7h 6h 5h 2c')
    expect(v.name).toBe('Straight flush, Nine high')
  })
  it('six to a flush uses the top five', () => {
    const v = ev('Ah Kh 9h 7h 4h 2h 3c')
    expect(v.best).toEqual(cards('Ah Kh 9h 7h 4h'))
  })
  it('six cards in a row: highest straight', () => {
    expect(ev('4c 5d 6h 7s 8d 9c Kd').name).toBe('Straight, Nine high')
  })
  it('wheel plus a six makes a six-high straight', () => {
    expect(ev('Ac 2d 3h 4s 5d 6c Kd').name).toBe('Straight, Six high')
  })
  it('steel wheel (A-5 straight flush) beats quads', () => {
    beats('Ad 2d 3d 4d 5d Kc Kh', 'Kc Kd Kh Ks 2c 3h 4s')
  })
  it('quads on board: kicker from hole cards decides', () => {
    beats('9c 9d 9h 9s 2c Ah 3d', '9c 9d 9h 9s 2c Kh 3d')
    ties('9c 9d 9h 9s Ac 2h 3d', '9c 9d 9h 9s Ac Kh Qd') // board ace plays for both
  })
  it('returns the five cards used', () => {
    const v = ev('Kc Kd Kh 7s 7d 2h 3c')
    expect(v.best).toHaveLength(5)
    expect(new Set(v.best).size).toBe(5)
    expect(v.best.filter((c) => c[0] === 'K')).toHaveLength(3)
    expect(v.best.filter((c) => c[0] === '7')).toHaveLength(2)
  })
  it('works with 6 cards', () => {
    expect(ev('Ac Ad Ah 2s 2d 9c').category).toBe('Full house')
  })
})

describe('bad input', () => {
  it('rejects too few, too many, duplicates and nonsense', () => {
    expect(() => ev('As Ks Qs Js')).toThrow()
    expect(() => ev('As Ks Qs Js Ts 9s 8s 7s')).toThrow()
    expect(() => ev('As As Qs Js Ts')).toThrow()
    expect(() => ev('As Ks Qs Js 1s')).toThrow()
  })
})

describe('every 5-card hand (2,598,960 of them)', () => {
  it('matches the known count of each hand type', () => {
    const deck = newDeck()
    const counts = new Map<string, number>()
    const hand: Card[] = new Array(5)
    for (let a = 0; a < 48; a++)
      for (let b = a + 1; b < 49; b++)
        for (let c = b + 1; c < 50; c++)
          for (let d = c + 1; d < 51; d++)
            for (let e = d + 1; e < 52; e++) {
              hand[0] = deck[a]
              hand[1] = deck[b]
              hand[2] = deck[c]
              hand[3] = deck[d]
              hand[4] = deck[e]
              const cat = evaluate(hand).category
              counts.set(cat, (counts.get(cat) ?? 0) + 1)
            }
    expect(Object.fromEntries(CATEGORIES.map((c) => [c, counts.get(c) ?? 0]))).toEqual({
      'Straight flush': 40,
      'Four of a kind': 624,
      'Full house': 3744,
      Flush: 5108,
      Straight: 10200,
      'Three of a kind': 54912,
      'Two pair': 123552,
      Pair: 1098240,
      'High card': 1302540,
    })
  }, 120_000)
})

/**
 * A second, simpler evaluator written a different way, to cross-check the real one.
 * Scores exactly 5 cards; for 7 cards tries all 21 ways to pick 5.
 */
function reference5(hand: Card[]): number[] {
  const ranks = hand.map(rankOf).sort((a, b) => b - a)
  const flush = new Set(hand.map(suitOf)).size === 1
  const distinct = [...new Set(ranks)]
  let straightHigh = 0
  if (distinct.length === 5) {
    if (ranks[0] - ranks[4] === 4) straightHigh = ranks[0]
    else if (ranks.join() === '14,5,4,3,2') straightHigh = 5
  }
  // groups ordered by size then rank: e.g. full house KKK77 → [[3,13],[2,7]]
  const groups = distinct
    .map((r) => [ranks.filter((x) => x === r).length, r])
    .sort((x, y) => y[0] - x[0] || y[1] - x[1])
  const shape = groups.map((g) => g[0]).join('')
  const groupRanks = groups.map((g) => g[1])

  if (straightHigh && flush) return [8, straightHigh]
  if (shape === '41') return [7, ...groupRanks]
  if (shape === '32') return [6, ...groupRanks]
  if (flush) return [5, ...ranks]
  if (straightHigh) return [4, straightHigh]
  if (shape === '311') return [3, ...groupRanks]
  if (shape === '221') return [2, ...groupRanks]
  if (shape === '2111') return [1, ...groupRanks]
  return [0, ...ranks]
}

function compareKeys(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0)
    if (d !== 0) return Math.sign(d)
  }
  return 0
}

function reference7(hand: Card[]): number[] {
  let best: number[] | null = null
  for (let skipA = 0; skipA < 7; skipA++)
    for (let skipB = skipA + 1; skipB < 7; skipB++) {
      const five = hand.filter((_, i) => i !== skipA && i !== skipB)
      const key = reference5(five)
      if (!best || compareKeys(key, best) > 0) best = key
    }
  return best!
}

describe('cross-check against a reference evaluator', () => {
  it('agrees on who wins for 30,000 random pairs of 7-card hands', () => {
    const random = seededRandom(20261202)
    for (let i = 0; i < 30_000; i++) {
      const deck = shuffledDeck(random)
      // two players sharing a board, like a real showdown
      const board = deck.slice(4, 9)
      const a = [deck[0], deck[1], ...board]
      const b = [deck[2], deck[3], ...board]
      const mine = Math.sign(evaluate(a).score - evaluate(b).score)
      const ref = compareKeys(reference7(a), reference7(b))
      if (mine !== ref) throw new Error(`Disagree on ${a.join(' ')} vs ${b.join(' ')}: mine ${mine}, ref ${ref}`)
    }
    // tens of thousands of hands: allow for a busy machine
  }, 20_000)

  it('agrees on the hand type for 30,000 random 7-card hands', () => {
    const random = seededRandom(7)
    for (let i = 0; i < 30_000; i++) {
      const hand = shuffledDeck(random).slice(0, 7)
      expect(CATEGORIES.indexOf(evaluate(hand).category)).toBe(reference7(hand)[0])
    }
  }, 20_000)

  it('the "best" cards it reports score the same as the full hand', () => {
    const random = seededRandom(99)
    for (let i = 0; i < 5_000; i++) {
      const hand = shuffledDeck(random).slice(0, 7)
      const v = evaluate(hand)
      expect(evaluate(v.best).score).toBe(v.score)
      for (const c of v.best) expect(hand).toContain(c)
    }
  })
})
