import { describe, expect, it } from 'vitest'
import { newDeck, shuffledDeck } from './cards.ts'
import { act, legalActions, PokerError, potTotal, publicView, stacks, startHand, type HandState } from './engine.ts'
import { deal, play, toActId } from './testing.ts'

/** Expects `fn` to throw a PokerError with this code */
function rejects(fn: () => unknown, code: string) {
  try {
    fn()
  } catch (e) {
    expect(e).toBeInstanceOf(PokerError)
    expect((e as PokerError).code).toBe(code)
    return
  }
  throw new Error(`Expected ${code}, but it was allowed`)
}

const total = (s: HandState) => s.players.reduce((sum, p) => sum + p.stack + (s.phase === 'complete' ? 0 : p.totalBet), 0)

const ROYAL = 'As Ks Qs Js Ts'
const BLANKS = '2h 7s 9d 3c 4h' // no flush possible; avoid giving a 'losing' hand a 2, 3, 4, 7 or 9

describe('setting up a hand', () => {
  it('rejects bad setups', () => {
    const deck = newDeck()
    const two = [{ id: 'a', stack: 100 }, { id: 'b', stack: 100 }]
    const blinds = { smallBlind: 10, bigBlind: 20 }
    rejects(() => startHand(blinds, [{ id: 'a', stack: 100 }], 0, deck), 'bad_setup')
    rejects(() => startHand(blinds, Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, stack: 100 })), 0, deck), 'bad_setup')
    rejects(() => startHand(blinds, [{ id: 'a', stack: 100 }, { id: 'a', stack: 100 }], 0, deck), 'bad_setup')
    rejects(() => startHand(blinds, [{ id: 'a', stack: 0 }, { id: 'b', stack: 100 }], 0, deck), 'bad_setup')
    rejects(() => startHand(blinds, [{ id: 'a', stack: 10.5 }, { id: 'b', stack: 100 }], 0, deck), 'bad_setup')
    rejects(() => startHand(blinds, two, 2, deck), 'bad_setup')
    rejects(() => startHand(blinds, two, 0, deck.slice(1)), 'bad_setup')
    rejects(() => startHand(blinds, two, 0, [...deck.slice(1), deck[1]]), 'bad_setup')
    rejects(() => startHand({ smallBlind: 20, bigBlind: 10 }, two, 0, deck), 'bad_setup')
    rejects(() => startHand({ smallBlind: 0, bigBlind: 10 }, two, 0, deck), 'bad_setup')
  })

  it('deals two different cards to everyone from the deck, and none of them stay in the deck', () => {
    const s = startHand({ smallBlind: 10, bigBlind: 20 }, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map((id) => ({ id, stack: 500 })), 3, shuffledDeck())
    const dealt = s.players.flatMap((p) => p.hole)
    expect(dealt).toHaveLength(18)
    expect(new Set(dealt).size).toBe(18)
    for (const c of dealt) expect(s.deck).not.toContain(c)
    expect(s.deck).toHaveLength(34)
  })

  it('deals one card at a time starting left of the button', () => {
    const deck = newDeck()
    const s = startHand({ smallBlind: 10, bigBlind: 20 }, ['a', 'b', 'c'].map((id) => ({ id, stack: 500 })), 1, deck)
    // left of button (b) is c, then a, then b
    expect(s.players[2].hole).toEqual([deck[0], deck[3]])
    expect(s.players[0].hole).toEqual([deck[1], deck[4]])
    expect(s.players[1].hole).toEqual([deck[2], deck[5]])
  })
})

describe('blinds and who acts first', () => {
  it('heads-up: button is the small blind and acts first preflop, last after', () => {
    let s = deal({ a: 1000, b: 1000 })
    expect(s.smallBlindSeat).toBe(0)
    expect(s.bigBlindSeat).toBe(1)
    expect(s.players[0].streetBet).toBe(10)
    expect(s.players[1].streetBet).toBe(20)
    expect(toActId(s)).toBe('a')
    s = play(s, [['a', 'call']])
    expect(toActId(s)).toBe('b') // big blind's option
    s = play(s, [['b', 'check']])
    expect(s.phase).toBe('flop')
    expect(toActId(s)).toBe('b') // big blind first after the flop
    s = play(s, [['b', 'check'], ['a', 'check']])
    expect(s.phase).toBe('turn')
    expect(toActId(s)).toBe('b')
  })

  it('3-handed: small blind and big blind left of the button, button acts first', () => {
    const s = deal({ a: 1000, b: 1000, c: 1000 })
    expect(s.players.map((p) => p.streetBet)).toEqual([0, 10, 20])
    expect(toActId(s)).toBe('a')
  })

  it('9-handed with the button in the middle', () => {
    const ids = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']
    const s = deal(Object.fromEntries(ids.map((id) => [id, 1000])), { button: 4 })
    expect(s.players[5].streetBet).toBe(10)
    expect(s.players[6].streetBet).toBe(20)
    expect(toActId(s)).toBe('p7')
  })

  it('blinds wrap round when the button is the last seat', () => {
    const s = deal({ a: 1000, b: 1000, c: 1000, d: 1000 }, { button: 3 })
    expect(s.players.map((p) => p.streetBet)).toEqual([10, 20, 0, 0])
    expect(toActId(s)).toBe('c')
  })

  it('after the flop the first player left of the button acts first, skipping folded players', () => {
    let s = deal({ a: 1000, b: 1000, c: 1000, d: 1000 })
    s = play(s, [['d', 'call'], ['a', 'call'], ['b', 'fold'], ['c', 'check']])
    expect(s.phase).toBe('flop')
    expect(toActId(s)).toBe('c')
  })

  it('big blind gets the option to raise when everyone limps', () => {
    let s = deal({ a: 1000, b: 1000, c: 1000 })
    s = play(s, [['a', 'call'], ['b', 'call']])
    expect(toActId(s)).toBe('c')
    expect(legalActions(s)!.canCheck).toBe(true)
    expect(legalActions(s)!.canBet).toBe(true)
    s = play(s, [['c', 60]])
    expect(s.phase).toBe('preflop')
    expect(toActId(s)).toBe('a')
  })
})

describe('bet sizes', () => {
  it('minimum raise is the size of the last full raise', () => {
    let s = deal({ a: 1000, b: 1000, c: 1000, d: 1000 })
    s = play(s, [['d', 60]]) // raise of 40
    expect(legalActions(s)!.minBetTo).toBe(100)
    rejects(() => play(s, [['a', 99]]), 'bet_too_small')
    s = play(s, [['a', 100]])
    s = play(s, [['b', 240]]) // raise of 140
    expect(legalActions(s)!.minBetTo).toBe(380)
  })

  it('minimum preflop raise is to two big blinds', () => {
    const s = deal({ a: 1000, b: 1000, c: 1000 })
    expect(legalActions(s)!.minBetTo).toBe(40)
    rejects(() => play(s, [['a', 39]]), 'bet_too_small')
    rejects(() => play(s, [['a', 20]]), 'bet_too_small')
  })

  it('minimum bet after the flop is one big blind, and the min raise resets each street', () => {
    let s = deal({ a: 1000, b: 1000 })
    s = play(s, [['a', 200], ['b', 'call']]) // preflop raise of 180
    expect(s.phase).toBe('flop')
    expect(legalActions(s)!.minBetTo).toBe(20)
    rejects(() => play(s, [['b', 19]]), 'bet_too_small')
    s = play(s, [['b', 20]])
    expect(legalActions(s)!.minBetTo).toBe(40)
  })

  it("can't bet more than your stack", () => {
    const s = deal({ a: 1000, b: 1000 })
    rejects(() => play(s, [['a', 1001]]), 'bet_too_big')
    expect(legalActions(s)!.maxBetTo).toBe(1000)
  })

  it('rejects silly amounts', () => {
    const s = deal({ a: 1000, b: 1000 })
    rejects(() => play(s, [['a', 50.5]]), 'bad_amount')
    rejects(() => play(s, [['a', -40]]), 'bad_amount')
    rejects(() => act(s, 'a', { type: 'bet', to: Number.NaN }), 'bad_amount')
    rejects(() => act(s, 'a', { type: 'bet', to: '40' as unknown as number }), 'bad_amount')
  })

  it('an all-in for less than a minimum raise is allowed', () => {
    let s = deal({ a: 1000, b: 1000, c: 50 })
    s = play(s, [['a', 40]]) // min raise to 40
    // b just calls; c is the big blind with 30 behind: all-in to 50 is less than the min raise to 60
    s = play(s, [['b', 'call']])
    expect(legalActions(s)!.minBetTo).toBe(50)
    expect(legalActions(s)!.maxBetTo).toBe(50)
    s = play(s, [['c', 50]])
    expect(s.players[2].allIn).toBe(true)
  })

  it('opening bet all-in for less than the big blind', () => {
    let s = deal({ a: 1000, b: 1000, c: 30 })
    s = play(s, [['a', 'call'], ['b', 'call'], ['c', 'check']])
    // flop: b first. b checks, c (10 left) bets all-in 10
    s = play(s, [['b', 'check'], ['c', 10]])
    expect(s.currentBet).toBe(10)
    // a hasn't acted: may raise, and the minimum is the all-in plus a full big blind
    expect(legalActions(s)!.canBet).toBe(true)
    expect(legalActions(s)!.minBetTo).toBe(30)
    s = play(s, [['a', 'call']])
    // b already checked and only faces a short bet: may call or fold, not raise
    expect(toActId(s)).toBe('b')
    expect(legalActions(s)!.canBet).toBe(false)
    rejects(() => play(s, [['b', 50]]), 'cannot_raise')
  })
})

describe('all-in raises that are not full raises', () => {
  it("don't reopen raising for a player who already acted", () => {
    let s = deal({ a: 1000, b: 150, c: 1000 })
    s = play(s, [['a', 100]]) // raise of 80
    s = play(s, [['b', 150]]) // all-in: only 50 more, not a full raise
    // c (big blind) hasn't acted: can re-raise, min is 150 + 80
    expect(toActId(s)).toBe('c')
    expect(legalActions(s)!.canBet).toBe(true)
    expect(legalActions(s)!.minBetTo).toBe(230)
    s = play(s, [['c', 'call']])
    // a already acted at 100 and only faces 50 more: call or fold only
    expect(toActId(s)).toBe('a')
    const legal = legalActions(s)!
    expect(legal.canBet).toBe(false)
    expect(legal.toCall).toBe(50)
    rejects(() => play(s, [['a', 400]]), 'cannot_raise')
    s = play(s, [['a', 'call']])
    expect(s.phase).toBe('flop')
  })

  it('two short all-ins that add up to a full raise DO reopen raising', () => {
    let s = deal({ a: 150, b: 200, c: 1000, d: 1000 })
    s = play(s, [['d', 100]]) // raise of 80
    s = play(s, [['a', 150]]) // +50, short
    s = play(s, [['b', 200]]) // +50, short. d now faces 100 more than when they acted: a full raise
    s = play(s, [['c', 'call']])
    expect(toActId(s)).toBe('d')
    expect(legalActions(s)!.canBet).toBe(true)
    expect(legalActions(s)!.minBetTo).toBe(280)
    s = play(s, [['d', 280], ['c', 'call']])
    expect(s.phase).toBe('flop')
  })

  it('a full all-in raise does reopen raising', () => {
    let s = deal({ a: 1000, b: 300, c: 1000 })
    s = play(s, [['a', 100]]) // raise of 80
    s = play(s, [['b', 300]]) // all-in raise of 200: full
    s = play(s, [['c', 'call']])
    expect(toActId(s)).toBe('a')
    expect(legalActions(s)!.canBet).toBe(true)
    expect(legalActions(s)!.minBetTo).toBe(500)
  })
})

describe('nobody left to call a raise', () => {
  it('heads-up: facing an all-in from the shorter stack is call or fold only', () => {
    let s = deal({ a: 300, b: 1000 })
    s = play(s, [['a', 300]]) // a (small blind) shoves
    expect(toActId(s)).toBe('b')
    const legal = legalActions(s)!
    expect(legal.canBet).toBe(false)
    expect(legal.callAmount).toBe(280)
    rejects(() => play(s, [['b', 1000]]), 'cannot_raise')
    s = play(s, [['b', 'call']])
    expect(s.phase).toBe('complete') // board runs out
  })

  it('after the flop too: a bet that puts the other player all-in can only be called', () => {
    let s = deal({ a: 1000, b: 200 })
    s = play(s, [['a', 'call'], ['b', 'check']])
    expect(s.phase).toBe('flop')
    s = play(s, [['b', 180]]) // b bets their last 180
    expect(legalActions(s)!.canBet).toBe(false)
  })

  it('3-handed: once one folds and the other is all-in, the last player can only call', () => {
    let s = deal({ a: 300, b: 1000, c: 1000 })
    s = play(s, [['a', 300], ['b', 'fold']]) // a (button) shoves, small blind folds
    expect(toActId(s)).toBe('c')
    expect(legalActions(s)!.canBet).toBe(false)
  })

  it('3-handed: one all-in still leaves raising open between the other two', () => {
    let s = deal({ a: 300, b: 1000, c: 1000 })
    s = play(s, [['a', 300]])
    expect(toActId(s)).toBe('b')
    expect(legalActions(s)!.canBet).toBe(true)
  })
})

describe('short blinds', () => {
  it('big blind all-in for less than a big blind: others still owe the full big blind', () => {
    let s = deal({ a: 1000, b: 1000, c: 15 }, { holes: ['Kc Kd', 'Qc Qd', 'Ac Ad'], board: BLANKS })
    expect(s.players[2].allIn).toBe(true)
    expect(s.currentBet).toBe(20)
    expect(legalActions(s)!.toCall).toBe(20)
    s = play(s, [['a', 'call'], ['b', 'call']])
    expect(s.phase).toBe('flop')
    s = play(s, [['b', 'check'], ['a', 'check'], ['b', 'check'], ['a', 'check'], ['b', 'check'], ['a', 'check']])
    expect(s.phase).toBe('complete')
    // main pot 15 x 3 = 45 to c (aces); side pot 5 + 5 = 10 to a (kings)
    expect(s.result!.pots.map((p) => [p.amount, p.winners])).toEqual([
      [45, ['c']],
      [10, ['a']],
    ])
    expect(stacks(s)).toEqual({ a: 990, b: 980, c: 45 })
  })

  it('heads-up small blind all-in posting: big blind gets the extra back and the board runs out', () => {
    const s = deal({ a: 5, b: 1000 }, { holes: ['Ac Ad', 'Kc Kd'], board: BLANKS })
    expect(s.phase).toBe('complete')
    expect(s.board).toHaveLength(5)
    expect(s.log.find((l) => l.type === 'return_uncalled')).toMatchObject({ playerId: 'b', amount: 15 })
    expect(stacks(s)).toEqual({ a: 10, b: 995 })
  })

  it('both blinds all-in posting: no betting at all', () => {
    const s = deal({ a: 10, b: 15 }, { holes: ['Jc Td', 'Ac Ad'], board: BLANKS })
    expect(s.phase).toBe('complete')
    expect(stacks(s)).toEqual({ a: 0, b: 25 })
  })

  it('small blind all-in for less than the small blind', () => {
    let s = deal({ a: 1000, b: 3, c: 1000 }, { holes: ['Kc Kd', 'Ac Ad', 'Qc Qd'], board: BLANKS })
    expect(s.players[1].streetBet).toBe(3)
    s = play(s, [['a', 'call'], ['c', 'check']])
    // flop onwards: b is all-in, c and a play on
    for (let i = 0; i < 3; i++) s = play(s, [['c', 'check'], ['a', 'check']])
    expect(s.result!.pots.map((p) => [p.amount, p.winners])).toEqual([
      [9, ['b']],
      [34, ['a']],
    ])
    expect(stacks(s)).toEqual({ a: 1014, b: 9, c: 980 })
  })
})

describe('players coming back from sitting out', () => {
  const blinds = { smallBlind: 10, bigBlind: 20 }
  const seats = (ids: string[]) => ids.map((id) => ({ id, stack: 1000 }))

  it('posts a live big blind and gets the option to check if nobody raises', () => {
    // button a, sb b, bb c, d is back
    let s = startHand(blinds, seats(['a', 'b', 'c', 'd']), 0, newDeck(), { returning: ['d'] })
    expect(s.players[3].streetBet).toBe(20)
    expect(s.log.filter((l) => l.type === 'post_bb').map((l) => l.playerId)).toEqual(['c', 'd'])
    expect(toActId(s)).toBe('d') // first to act, already matched the big blind
    expect(legalActions(s)!.canCheck).toBe(true)
    s = play(s, [['d', 'check'], ['a', 'call'], ['b', 'call'], ['c', 'check']])
    expect(s.phase).toBe('flop')
    expect(potTotal(s)).toBe(80)
  })

  it('a returning small blind tops up to a full big blind', () => {
    const s = startHand(blinds, seats(['a', 'b', 'c']), 0, newDeck(), { returning: ['b'] })
    expect(s.players[1].streetBet).toBe(20)
    expect(s.players[1].stack).toBe(980)
    expect(s.log.map((l) => [l.playerId, l.type, l.amount])).toEqual([
      ['b', 'post_sb', 10],
      ['c', 'post_bb', 20],
      ['b', 'post_bb', 10],
    ])
  })

  it('a returning big blind just posts the big blind once', () => {
    const s = startHand(blinds, seats(['a', 'b', 'c']), 0, newDeck(), { returning: ['c'] })
    expect(s.players[2].streetBet).toBe(20)
    expect(s.log).toHaveLength(2)
  })

  it('a short returning player goes all-in for what they have', () => {
    const s = startHand(blinds, [...seats(['a', 'b', 'c']), { id: 'd', stack: 15 }], 0, newDeck(), { returning: ['d'] })
    expect(s.players[3].allIn).toBe(true)
    expect(s.players[3].streetBet).toBe(15)
  })

  it('rejects a returning player who is not dealt in', () => {
    rejects(() => startHand(blinds, seats(['a', 'b']), 0, newDeck(), { returning: ['z'] }), 'bad_setup')
  })
})

describe('winning without a showdown', () => {
  it('everyone folds to the big blind', () => {
    let s = deal({ a: 1000, b: 1000, c: 1000, d: 1000 })
    s = play(s, [['d', 'fold'], ['a', 'fold'], ['b', 'fold']])
    expect(s.phase).toBe('complete')
    expect(s.result!.uncontested).toBe(true)
    expect(s.result!.shown).toEqual({})
    expect(stacks(s)).toEqual({ a: 1000, b: 990, c: 1010, d: 1000 })
    expect(s.board).toEqual([]) // no cards dealt when nobody's left to play
  })

  it('a bet nobody calls is returned and the bettor wins what was already in', () => {
    let s = deal({ a: 1000, b: 1000, c: 1000 })
    s = play(s, [['a', 'call'], ['b', 'call'], ['c', 'check']])
    s = play(s, [['b', 'check'], ['c', 500], ['a', 'fold'], ['b', 'fold']])
    expect(s.log.find((l) => l.type === 'return_uncalled')).toMatchObject({ playerId: 'c', amount: 500 })
    expect(stacks(s)).toEqual({ a: 980, b: 980, c: 1040 })
  })

  it('folding is allowed even when checking is free', () => {
    let s = deal({ a: 1000, b: 1000 })
    s = play(s, [['a', 'call'], ['b', 'check'], ['b', 'fold']])
    expect(s.phase).toBe('complete')
    expect(stacks(s)).toEqual({ a: 1020, b: 980 })
  })
})

describe('all-ins and side pots', () => {
  it('bigger stack shoves, smaller calls all-in: the uncovered part goes back', () => {
    let s = deal({ a: 1000, b: 300 }, { holes: ['Jc Td', 'Ac Ad'], board: BLANKS })
    s = play(s, [['a', 1000], ['b', 'call']])
    expect(s.phase).toBe('complete')
    expect(s.board).toHaveLength(5)
    expect(s.log.filter((l) => l.type === 'return_uncalled')).toEqual([
      expect.objectContaining({ playerId: 'a', amount: 700 }),
    ])
    expect(s.result!.pots).toHaveLength(1)
    expect(s.result!.pots[0].amount).toBe(600)
    expect(stacks(s)).toEqual({ a: 700, b: 600 })
  })

  it('calling all-in for exactly the amount to call', () => {
    let s = deal({ a: 1000, b: 100 }, { holes: ['Ac Ad', 'Kc Kd'], board: BLANKS })
    s = play(s, [['a', 100], ['b', 'call']])
    expect(s.players[1].allIn).toBe(true)
    expect(s.log.some((l) => l.type === 'return_uncalled')).toBe(false)
    expect(stacks(s)).toEqual({ a: 1100, b: 0 })
  })

  it('calling for less than the amount to call puts you all-in', () => {
    let s = deal({ a: 1000, b: 1000, c: 60 }, { holes: ['Ac Ad', '2c 7d', 'Kc Kd'], board: BLANKS })
    s = play(s, [['a', 500], ['b', 'fold']])
    expect(legalActions(s)!.toCall).toBe(480)
    expect(legalActions(s)!.callAmount).toBe(40)
    s = play(s, [['c', 'call']])
    expect(s.players[2].stack).toBe(0)
    // a gets 440 back; pot = 60 + 60 + 10
    expect(stacks(s)).toEqual({ a: 1070, b: 990, c: 0 })
  })

  it('3-way all-in: short stack wins the main pot, middle stack wins the side pot', () => {
    let s = deal({ a: 100, b: 300, c: 1000 }, { holes: ['Ac Ad', 'Kc Kd', 'Qc Qd'], board: BLANKS })
    s = play(s, [['a', 100], ['b', 300], ['c', 'call']])
    expect(s.result!.pots.map((p) => [p.amount, p.eligible, p.winners])).toEqual([
      [300, ['a', 'b', 'c'], ['a']],
      [400, ['b', 'c'], ['b']],
    ])
    expect(stacks(s)).toEqual({ a: 300, b: 400, c: 700 })
  })

  it('3-way all-in: biggest stack wins everything', () => {
    let s = deal({ a: 100, b: 300, c: 1000 }, { holes: ['Kc Kd', 'Qc Qd', 'Ac Ad'], board: BLANKS })
    s = play(s, [['a', 100], ['b', 300], ['c', 'call']])
    expect(stacks(s)).toEqual({ a: 0, b: 0, c: 1400 })
  })

  it('4-way all-in, all different stacks, royal flush on the board: everyone gets their own money back', () => {
    let s = deal({ a: 100, b: 200, c: 300, d: 400 }, { holes: ['2c 3c', '4d 5d', '6h 7h', '8c 9c'], board: ROYAL })
    s = play(s, [['d', 400], ['a', 'call'], ['b', 'call'], ['c', 'call']])
    expect(s.phase).toBe('complete')
    expect(s.log.find((l) => l.type === 'return_uncalled')).toMatchObject({ playerId: 'd', amount: 100 })
    expect(s.result!.pots.map((p) => [p.amount, p.winners.length])).toEqual([
      [400, 4],
      [300, 3],
      [200, 2],
    ])
    expect(stacks(s)).toEqual({ a: 100, b: 200, c: 300, d: 400 })
  })

  it('4-way all-in: main pot split two ways, side pot to one of the splitters', () => {
    let s = deal({ a: 100, b: 250, c: 250, d: 600 }, { holes: ['Ah Ad', 'Qh Qd', 'Jh Jd', 'Ac As'], board: '2c 3d 8h 9s Kd' })
    s = play(s, [['d', 600], ['a', 'call'], ['b', 'call'], ['c', 'call']])
    expect(s.result!.pots.map((p) => [p.amount, p.winners])).toEqual([
      [400, ['d', 'a']], // listed in odd-chip order: d is nearer the left of the button
      [450, ['d']],
    ])
    expect(stacks(s)).toEqual({ a: 200, b: 0, c: 0, d: 1000 })
  })

  it('4-way all-in: short stack wins main, two players split the side pot with an odd chip', () => {
    // stacks chosen so the side pot is odd: 3 + 251 + 251 above the 99 level... see amounts below
    let s = deal({ a: 99, b: 350, c: 350, d: 1000 }, { holes: ['Kc Ks', 'Ah 9d', 'Ad 9c', '2c 3h'], board: 'Kh Kd 7c 2s 4h' })
    // d raises, a shoves short, b and c shove, d folds after putting in 101
    s = play(s, [['d', 101], ['a', 'call'], ['b', 350], ['c', 'call'], ['d', 'fold']])
    expect(s.phase).toBe('complete')
    // contributions: a 99, b 350, c 350, d 101 (folded)
    // main 99 x 4 = 396 → a (quad kings); side: (350-99) x 2 + (101-99) = 504 → b and c tie
    expect(s.result!.pots.map((p) => [p.amount, p.winners])).toEqual([
      [396, ['a']],
      [504, ['b', 'c']],
    ])
    expect(stacks(s)).toEqual({ a: 396, b: 252, c: 252, d: 899 })
  })

  it('folded player’s chips build a side pot that is split with an odd chip to the first winner left of the button', () => {
    let s = deal({ a: 55, b: 1000, c: 1000, d: 1000 }, { holes: ['Kc Ks', 'Qc Jd', 'Ah 9d', 'Ad 9c'], board: 'Kh Kd 7c 2s 3h' })
    s = play(s, [['d', 40], ['a', 55], ['b', 'call'], ['c', 'call']])
    // d raised to 40; a's all-in to 55 was only +15 (not a full raise), so d can only call
    expect(legalActions(s)!.canBet).toBe(false)
    s = play(s, [['d', 'call']])
    s = play(s, [['b', 33], ['c', 99], ['d', 'call'], ['b', 'fold']])
    s = play(s, [['c', 'check'], ['d', 'check'], ['c', 'check'], ['d', 'check']])
    expect(s.result!.pots.map((p) => [p.amount, p.winners])).toEqual([
      [220, ['a']],
      [231, ['c', 'd']],
    ])
    // odd chip: c is before d going round from the left of the button (a)
    expect(s.result!.pots[1].shares).toEqual({ c: 116, d: 115 })
    expect(stacks(s)).toEqual({ a: 220, b: 912, c: 962, d: 961 })
  })

  it('9 players all-in with 9 different stacks', () => {
    const ids = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']
    const stackOf = (i: number) => 100 * (i + 1)
    let s = deal(Object.fromEntries(ids.map((id, i) => [id, stackOf(i)])), {
      // worst hand has the biggest stack, best hand the smallest
      holes: ['Ac Ad', 'Kc Kd', 'Qc Qd', 'Jc Jd', 'Tc Td', '9c 9d', '8c 8d', '6c 6d', '5c 5d'],
      board: '2h 3s 7h 9s Kh',
    })
    // p3 first to act (button p0, blinds p1 p2)
    for (const id of ['p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p0', 'p1', 'p2']) {
      const legal = legalActions(s)!
      expect(legal.playerId).toBe(id)
      s = legal.canBet ? play(s, [[id, legal.maxBetTo]]) : play(s, [[id, 'call']])
    }
    expect(s.phase).toBe('complete')
    // p8's extra 100 over p7 is returned uncalled, leaving 8 levels of 100 each
    expect(s.result!.pots.map((p) => [p.amount, p.winners])).toEqual([
      [900, ['p1']], // everyone: set of kings
      [800, ['p1']],
      [700, ['p5']], // p2 up: set of nines
      [600, ['p5']],
      [500, ['p5']],
      [400, ['p5']],
      [300, ['p6']], // p6 up: pair of eights
      [200, ['p7']], // p7 v p8: sixes beat fives
    ])
    expect(stacks(s)).toEqual({ p0: 0, p1: 1700, p2: 0, p3: 0, p4: 0, p5: 2200, p6: 300, p7: 200, p8: 100 })
  })
})

describe('split pots', () => {
  it('two-way split with an odd chip goes to the first winner left of the button', () => {
    let s = deal({ a: 1000, b: 1000, c: 1000 }, { sb: 5, bb: 10, holes: ['2c 3c', '4d 5d', '6h 7h'], board: ROYAL })
    s = play(s, [['a', 30], ['b', 'fold'], ['c', 'call']])
    for (let i = 0; i < 3; i++) s = play(s, [['c', 'check'], ['a', 'check']])
    // pot 30 + 30 + 5 = 65: c is left of the button before a
    expect(s.result!.pots[0].shares).toEqual({ c: 33, a: 32 })
    expect(stacks(s)).toEqual({ a: 1002, b: 995, c: 1003 })
  })

  it('three-way split with two odd chips', () => {
    let s = deal({ a: 1000, b: 1000, c: 1000, d: 1000 }, { sb: 5, bb: 10, holes: ['2c 3c', '4d 5d', '6h 7h', '8c 9c'], board: ROYAL })
    s = play(s, [['d', 30], ['a', 'call'], ['b', 'fold'], ['c', 'call']])
    for (let i = 0; i < 3; i++) s = play(s, [['c', 'check'], ['d', 'check'], ['a', 'check']])
    // pot 95 → 31 each, 2 left over: c then d (going round from b, left of the button)
    expect(s.result!.pots[0].shares).toEqual({ c: 32, d: 32, a: 31 })
  })

  it('board plays: everyone left splits', () => {
    let s = deal({ a: 1000, b: 1000 }, { holes: ['2c 3c', '2d 3d'], board: 'Ah Kh Qh Jh 9c' })
    s = play(s, [['a', 'call'], ['b', 'check']])
    for (let i = 0; i < 3; i++) s = play(s, [['b', 'check'], ['a', 'check']])
    expect(s.result!.pots[0].winners).toEqual(['b', 'a'])
    expect(stacks(s)).toEqual({ a: 1000, b: 1000 })
  })

  it('kicker breaks what looks like a tie', () => {
    let s = deal({ a: 1000, b: 1000 }, { holes: ['Ac Qd', 'Ad Jc'], board: 'As 8h 7c 4d 2s' })
    s = play(s, [['a', 'call'], ['b', 'check']])
    for (let i = 0; i < 3; i++) s = play(s, [['b', 'check'], ['a', 'check']])
    expect(s.result!.pots[0].winners).toEqual(['a'])
  })
})

describe('turn clock running out', () => {
  it('checks when checking is free', () => {
    let s = deal({ a: 1000, b: 1000 })
    s = play(s, [['a', 'call'], ['b', 'timeout']])
    expect(s.log.at(-1)).toMatchObject({ playerId: 'b', type: 'timeout_check' })
    expect(s.phase).toBe('flop')
  })

  it('folds when facing a bet', () => {
    let s = deal({ a: 1000, b: 1000 })
    s = play(s, [['a', 'timeout']])
    expect(s.log.find((l) => l.playerId === 'a' && l.type.startsWith('timeout'))).toMatchObject({ type: 'timeout_fold' })
    expect(s.phase).toBe('complete')
    expect(stacks(s)).toEqual({ a: 990, b: 1010 })
  })
})

describe('illegal actions', () => {
  it('acting out of turn', () => {
    const s = deal({ a: 1000, b: 1000, c: 1000 })
    rejects(() => play(s, [['b', 'call']]), 'not_your_turn')
  })
  it('someone not in the hand', () => {
    rejects(() => play(deal({ a: 1000, b: 1000 }), [['z', 'fold']]), 'unknown_player')
  })
  it('checking when facing a bet', () => {
    rejects(() => play(deal({ a: 1000, b: 1000 }), [['a', 'check']]), 'cannot_check')
  })
  it('calling when there is nothing to call', () => {
    const s = play(deal({ a: 1000, b: 1000 }), [['a', 'call']])
    rejects(() => play(s, [['b', 'call']]), 'nothing_to_call')
  })
  it('raising with only enough to call', () => {
    let s = deal({ a: 1000, b: 1000, c: 120 })
    s = play(s, [['a', 120], ['b', 'fold']])
    // c has 100 behind and owes 100: can only call (all-in) or fold
    expect(legalActions(s)!.canBet).toBe(false)
    rejects(() => play(s, [['c', 200]]), 'cannot_raise')
  })
  it('acting after the hand is over', () => {
    const s = play(deal({ a: 1000, b: 1000 }), [['a', 'fold']])
    rejects(() => play(s, [['b', 'check']]), 'hand_over')
    expect(legalActions(s)).toBeNull()
  })
  it('a made-up action type', () => {
    rejects(() => act(deal({ a: 1000, b: 1000 }), 'a', { type: 'muck' } as never), 'bad_action')
  })
  it('a rejected action changes nothing', () => {
    const s = deal({ a: 1000, b: 1000 })
    const before = JSON.stringify(s)
    rejects(() => play(s, [['a', 5]]), 'bet_too_small')
    expect(JSON.stringify(s)).toBe(before)
  })
})

describe('state handling', () => {
  it('never changes the state passed in', () => {
    const s = deal({ a: 1000, b: 1000 })
    const before = JSON.stringify(s)
    play(s, [['a', 'call'], ['b', 60], ['a', 'call']])
    expect(JSON.stringify(s)).toBe(before)
  })

  it('state survives a JSON round trip (so it can be stored in the database)', () => {
    let s = deal({ a: 1000, b: 1000, c: 1000 })
    s = play(s, [['a', 60]])
    const restored = JSON.parse(JSON.stringify(s)) as HandState
    expect(play(restored, [['b', 'call'], ['c', 'call']])).toEqual(play(s, [['b', 'call'], ['c', 'call']]))
  })

  it('chips are conserved after every action', () => {
    let s = deal({ a: 777, b: 1234, c: 56 })
    const start = total(s)
    for (const step of [['a', 100], ['b', 300], ['c', 'call'], ['a', 'call']] as const) {
      s = play(s, [[step[0], step[1]]])
      expect(total(s)).toBe(start)
    }
  })

  it('keeps a log of every action', () => {
    let s = deal({ a: 1000, b: 1000 })
    s = play(s, [['a', 60], ['b', 'call'], ['b', 'check'], ['a', 'fold']])
    expect(s.log.map((l) => [l.street, l.playerId, l.type, l.amount])).toEqual([
      ['preflop', 'a', 'post_sb', 10],
      ['preflop', 'b', 'post_bb', 20],
      ['preflop', 'a', 'raise', 50],
      ['preflop', 'b', 'call', 40],
      ['flop', 'b', 'check', 0],
      ['flop', 'a', 'fold', 0],
    ])
  })
})

describe('what each player can see', () => {
  it('only your own cards, never the deck', () => {
    const s = deal({ a: 1000, b: 1000, c: 1000 }, { holes: ['Ac Ad', 'Kc Kd', 'Qc Qd'] })
    const view = publicView(s, 'b')
    expect(view.players.map((p) => p.hole)).toEqual([null, ['Kc', 'Kd'], null])
    const json = JSON.stringify(view)
    expect(json).not.toContain('"deck"')
    expect(json).not.toContain('"burned"')
    for (const c of [...s.deck, 'Ac', 'Ad', 'Qc', 'Qd']) expect(json).not.toContain(`"${c}"`)
  })

  it('spectators see no hole cards', () => {
    const view = publicView(deal({ a: 1000, b: 1000 }), null)
    expect(view.players.every((p) => p.hole === null)).toBe(true)
  })

  it('hands at showdown are shown to everyone', () => {
    let s = deal({ a: 1000, b: 300, c: 1000 }, { holes: ['Ac Ad', 'Kc Kd', 'Qc Qd'], board: BLANKS })
    s = play(s, [['a', 'fold'], ['b', 300], ['c', 'call']])
    const view = publicView(s, null)
    expect(view.players.map((p) => p.hole)).toEqual([null, ['Kc', 'Kd'], ['Qc', 'Qd']])
  })

  it("the winner's cards stay hidden when everyone folds", () => {
    const s = play(deal({ a: 1000, b: 1000 }, { holes: ['Ac Ad', 'Kc Kd'] }), [['a', 60], ['b', 'fold']])
    expect(publicView(s, 'b').players[0].hole).toBeNull()
  })
})
