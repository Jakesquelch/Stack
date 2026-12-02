import { describe, expect, it } from 'vitest'
import { awardPots, buildPots } from './pots.ts'

const c = (id: string, amount: number, folded = false) => ({ id, amount, folded })

describe('buildPots', () => {
  it('one pot when everyone put in the same', () => {
    expect(buildPots([c('a', 100), c('b', 100), c('c', 100)])).toEqual([{ amount: 300, eligible: ['a', 'b', 'c'] }])
  })

  it('folded chips go in the pot but the folder can’t win', () => {
    expect(buildPots([c('a', 100), c('b', 100), c('c', 40, true)])).toEqual([{ amount: 240, eligible: ['a', 'b'] }])
  })

  it('one short all-in makes a main pot and a side pot', () => {
    expect(buildPots([c('a', 50), c('b', 200), c('c', 200)])).toEqual([
      { amount: 150, eligible: ['a', 'b', 'c'] },
      { amount: 300, eligible: ['b', 'c'] },
    ])
  })

  it('four different all-in sizes make four pots', () => {
    expect(buildPots([c('a', 100), c('b', 250), c('c', 400), c('d', 1000)])).toEqual([
      { amount: 400, eligible: ['a', 'b', 'c', 'd'] }, // 100 x 4
      { amount: 450, eligible: ['b', 'c', 'd'] }, // 150 x 3
      { amount: 300, eligible: ['c', 'd'] }, // 150 x 2
      { amount: 600, eligible: ['d'] }, // only d: normally returned as uncalled before this point
    ])
  })

  it('a folder who put in more than an all-in player feeds the side pot', () => {
    // a all-in 50; b bet 200; c called 200 then... d folded after putting in 120
    expect(buildPots([c('a', 50), c('b', 200), c('c', 200), c('d', 120, true)])).toEqual([
      { amount: 200, eligible: ['a', 'b', 'c'] }, // 50 x 4
      { amount: 370, eligible: ['b', 'c'] }, // 150+150+70
    ])
  })

  it('merges levels that have the same players', () => {
    // folded player's 30 is a level, but b and c are eligible either side of it
    expect(buildPots([c('a', 30, true), c('b', 100), c('c', 100)])).toEqual([{ amount: 230, eligible: ['b', 'c'] }])
  })

  it('two players all-in for the same amount share a level', () => {
    expect(buildPots([c('a', 80), c('b', 80), c('c', 300), c('d', 300)])).toEqual([
      { amount: 320, eligible: ['a', 'b', 'c', 'd'] },
      { amount: 440, eligible: ['c', 'd'] },
    ])
  })

  it('chips above every live player go to the pot below (never lost)', () => {
    const pots = buildPots([c('a', 100), c('b', 100), c('c', 150, true)])
    expect(pots).toEqual([{ amount: 350, eligible: ['a', 'b'] }])
  })

  it('total of the pots always equals what went in', () => {
    const contributions = [c('a', 13), c('b', 999), c('c', 400, true), c('d', 400), c('e', 1, true)]
    const total = buildPots(contributions).reduce((s, p) => s + p.amount, 0)
    expect(total).toBe(13 + 999 + 400 + 400 + 1)
  })

  it('ignores players who put nothing in', () => {
    expect(buildPots([c('a', 0, true), c('b', 20), c('c', 20)])).toEqual([{ amount: 40, eligible: ['b', 'c'] }])
  })

  it('rejects negative or fractional amounts', () => {
    expect(() => buildPots([c('a', -1)])).toThrow()
    expect(() => buildPots([c('a', 1.5)])).toThrow()
  })
})

describe('awardPots', () => {
  const order = ['a', 'b', 'c', 'd'] // clockwise from left of the button

  it('best hand takes the pot', () => {
    const [pot] = awardPots([{ amount: 300, eligible: ['a', 'b'] }], { a: 5, b: 9 }, order)
    expect(pot.winners).toEqual(['b'])
    expect(pot.shares).toEqual({ b: 300 })
  })

  it('a tie splits evenly', () => {
    const [pot] = awardPots([{ amount: 300, eligible: ['a', 'b', 'c'] }], { a: 9, b: 9, c: 9 }, order)
    expect(pot.shares).toEqual({ a: 100, b: 100, c: 100 })
  })

  it('odd chip goes to the first winner left of the button', () => {
    const [pot] = awardPots([{ amount: 301, eligible: ['c', 'a'] }], { a: 9, c: 9 }, order)
    expect(pot.shares).toEqual({ a: 151, c: 150 })
  })

  it('two odd chips from a 3-way split go to the first two winners clockwise', () => {
    const order2 = ['c', 'd', 'a', 'b']
    const [pot] = awardPots([{ amount: 302, eligible: ['a', 'b', 'c'] }], { a: 1, b: 1, c: 1 }, order2)
    expect(pot.shares).toEqual({ c: 101, a: 101, b: 100 })
  })

  it('4-way split of 1p leaves three players with nothing extra', () => {
    const [pot] = awardPots([{ amount: 1, eligible: order }], { a: 1, b: 1, c: 1, d: 1 }, order)
    expect(pot.shares).toEqual({ a: 1, b: 0, c: 0, d: 0 })
  })

  it('each pot is judged only among its own eligible players', () => {
    // d has the best hand but only played for the side pot level... no: d is short and only in the main pot
    const pots = [
      { amount: 400, eligible: ['a', 'b', 'c', 'd'] },
      { amount: 300, eligible: ['a', 'b', 'c'] },
      { amount: 200, eligible: ['a', 'b'] },
    ]
    const results = awardPots(pots, { a: 1, b: 2, c: 3, d: 4 }, order)
    expect(results.map((r) => r.winners)).toEqual([['d'], ['c'], ['b']])
  })

  it('a pot with only one eligible player needs no hand score', () => {
    const [pot] = awardPots([{ amount: 50, eligible: ['a'] }], {}, order)
    expect(pot.shares).toEqual({ a: 50 })
  })

  it('throws if a contender has no score (rather than guessing)', () => {
    expect(() => awardPots([{ amount: 50, eligible: ['a', 'b'] }], { a: 1 }, order)).toThrow()
  })
})
