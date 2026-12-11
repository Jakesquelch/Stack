import { describe, expect, it } from 'vitest'
import { legalActions, PokerError } from './engine.ts'
import {
  apply,
  type Command,
  type Context,
  NEXT_HAND_DELAY_MS,
  RUNOUT_STREET_MS,
  SHOWDOWN_EXTRA_MS,
  newTable,
  nextDeadline,
  publicHand,
  results,
  STANDARD_SETTINGS,
  TableError,
} from './table.ts'
import { seededRandom } from './testing.ts'

const SETTINGS = { mode: 'casual' as const, ...STANDARD_SETTINGS }
const TURN = SETTINGS.turnSeconds * 1000
const BANK = SETTINGS.timeBankSeconds * 1000
const GRACE = SETTINGS.disconnectGraceSeconds * 1000

/** A test table with a controllable clock. Everyone counts as connected unless `away` */
function setup(seed = 1) {
  let ids = 0
  const away = new Set<string>()
  const clock = { now: 1_000_000 }
  let table = newTable('t1', 'a', SETTINGS)
  const ctx = (): Context => ({
    now: clock.now,
    lastSeen: new Proxy({}, { get: (_, id: string) => (away.has(id) ? 0 : clock.now) }),
    newId: () => `h${++ids}`,
    randomInt: seededRandom(seed + ids),
  })
  const t = {
    get table() {
      return table
    },
    away,
    clock,
    do(player: string, command: Command) {
      table = apply(table, player, command, ctx())
      return table
    },
    sit(...players: string[]) {
      for (const p of players) t.do(p, { type: 'sit', buyIn: 2000 })
      return table
    },
    /** Acts for whoever's turn it is (or the given player) */
    act(player: string, action: Extract<Command, { type: 'act' }>['action']) {
      const h = table.hand!
      return t.do(player, { type: 'act', action, handNo: h.handNo, seq: h.engine.log.length })
    },
    tick(ms = 0) {
      clock.now += ms
      return t.do('a', { type: 'tick' })
    },
    toAct() {
      const e = table.hand?.engine
      return e && e.toAct !== null && !table.hand!.finished ? e.players[e.toAct].id : null
    },
    seat(id: string) {
      return table.seats.find((s) => s.playerId === id)!
    },
    dealt() {
      return table.hand!.engine.players.map((p) => p.id)
    },
    /** Everyone folds to one player so the hand ends */
    foldAround() {
      while (t.toAct()) t.act(t.toAct()!, { type: 'fold' })
    },
  }
  return t
}

/** Pretend a player who has left walked away with `amount` (bought in the same, so chips still add up) */
function leftWith(t: ReturnType<typeof setup>, id: string, amount: number) {
  Object.assign(t.seat(id), { cashedOut: amount, boughtIn: amount })
}

function rejects(fn: () => unknown, code: string) {
  try {
    fn()
  } catch (e) {
    expect(e instanceof TableError || e instanceof PokerError).toBe(true)
    expect((e as TableError).code).toBe(code)
    return
  }
  throw new Error(`Expected ${code}, but it was allowed`)
}

describe('creating a table', () => {
  it('rejects bad settings', () => {
    rejects(() => newTable('t', 'a', { ...SETTINGS, bigBlind: 5 }), 'bad_command')
    rejects(() => newTable('t', 'a', { ...SETTINGS, maxBuyIn: 1000 }), 'bad_command')
    rejects(() => newTable('t', 'a', { ...SETTINGS, minBuyIn: 10 }), 'bad_command')
    rejects(() => newTable('t', 'a', { ...SETTINGS, turnSeconds: 2 }), 'bad_command')
    rejects(() => newTable('t', 'a', { ...SETTINGS, smallBlind: 1.5 }), 'bad_command')
  })
})

describe('sitting down', () => {
  it('checks the buy-in is in range and whole', () => {
    const t = setup()
    rejects(() => t.do('a', { type: 'sit', buyIn: 1499 }), 'bad_buy_in')
    rejects(() => t.do('a', { type: 'sit', buyIn: 3001 }), 'bad_buy_in')
    rejects(() => t.do('a', { type: 'sit', buyIn: 2000.5 }), 'bad_buy_in')
    t.do('a', { type: 'sit', buyIn: 1500 })
    rejects(() => t.do('a', { type: 'sit', buyIn: 1500 }), 'already_seated')
  })

  it('one player waits; the second starts the first hand straight away', () => {
    const t = setup()
    t.sit('a')
    expect(t.table.hand).toBeNull()
    t.sit('b')
    expect(t.table.hand!.handNo).toBe(1)
    expect(t.dealt()).toEqual(['a', 'b'])
    expect(t.table.buttonPlayer).toBe('a')
  })

  it('seats at most 9', () => {
    const t = setup()
    t.sit(...'abcdefghi')
    rejects(() => t.do('j', { type: 'sit', buyIn: 2000 }), 'table_full')
  })

  it('sits a newcomer directly to the right of the button, dealt in from the next hand', () => {
    const t = setup()
    t.sit('a', 'b', 'c') // hand 1 dealt to a, b on b joining; c waits
    expect(t.dealt()).toEqual(['a', 'b'])
    t.foldAround()
    t.tick(NEXT_HAND_DELAY_MS)
    // hand 2: order a, c, b? c joined right of the button (a), so order is c, a, b
    const order = [...t.table.seats].sort((x, y) => x.order - y.order).map((s) => s.playerId)
    expect(order).toEqual(['c', 'a', 'b'])
    expect(t.dealt()).toEqual(['c', 'a', 'b'])
    expect(t.table.buttonPlayer).toBe('b') // moved one left of a
    t.sit('d') // right of b
    expect([...t.table.seats].sort((x, y) => x.order - y.order).map((s) => s.playerId)).toEqual(['c', 'a', 'd', 'b'])
  })
})

describe('hand after hand', () => {
  it('waits after a hand ends, then deals the next with the button moved on', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    t.foldAround()
    t.tick(NEXT_HAND_DELAY_MS)
    const first = t.table.buttonPlayer
    t.foldAround()
    expect(t.table.hand!.finished).toBe(true)
    expect(nextDeadline(t.table)).toBe(t.clock.now + NEXT_HAND_DELAY_MS)
    t.tick(NEXT_HAND_DELAY_MS - 1)
    expect(t.table.hand!.finished).toBe(true)
    t.tick(1)
    expect(t.table.hand!.finished).toBe(false)
    expect(t.table.buttonPlayer).not.toBe(first)
  })

  it('waits longer after a showdown, and longer still for each street of an all-in run-out', () => {
    const t = setup()
    t.sit('a', 'b')
    // heads-up all-in preflop: the whole board is run out
    t.act('a', { type: 'bet', to: 2000 })
    t.act('b', { type: 'call' })
    expect(t.table.hand!.finished).toBe(true)
    expect(t.table.nextHandAt).toBe(t.clock.now + NEXT_HAND_DELAY_MS + SHOWDOWN_EXTRA_MS + 3 * RUNOUT_STREET_MS)
  })

  it('rejects an action made against an old view of the table', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    const h = t.table.hand!
    const seq = h.engine.log.length
    t.act(t.toAct()!, { type: 'call' })
    rejects(() => t.do(t.toAct()!, { type: 'act', action: { type: 'call' }, handNo: h.handNo, seq }), 'state_changed')
    rejects(() => t.do(t.toAct()!, { type: 'act', action: { type: 'call' }, handNo: 99, seq: seq + 1 }), 'state_changed')
  })

  it('stacks on the seats follow the hand', () => {
    const t = setup()
    t.sit('a', 'b')
    // heads-up: a is button and small blind
    expect(t.seat('a').stack).toBe(1990)
    expect(t.seat('b').stack).toBe(1980)
    t.act('a', { type: 'fold' })
    expect(t.seat('b').stack).toBe(2010)
  })

  it('does not deal to a busted player', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    // all-in until someone busts
    for (let i = 0; i < 50 && t.table.seats.every((s) => s.stack > 0); i++) {
      while (t.toAct()) {
        const legal = legalActions(t.table.hand!.engine)!
        t.act(t.toAct()!, legal.canBet ? { type: 'bet', to: legal.maxBetTo } : { type: 'call' })
      }
      t.tick(NEXT_HAND_DELAY_MS)
    }
    const busted = t.table.seats.find((s) => s.stack === 0)
    expect(busted).toBeDefined()
    if (t.table.hand && !t.table.hand.finished) expect(t.dealt()).not.toContain(busted!.playerId)
  })
})

describe('the turn clock', () => {
  it('uses the time bank once the turn clock runs out, and only charges what was used', () => {
    const t = setup()
    t.sit('a', 'b')
    expect(t.table.hand!.clock).toMatchObject({ playerId: 'a', phase: 'turn' })
    t.tick(TURN)
    expect(t.table.hand!.clock).toMatchObject({ playerId: 'a', phase: 'bank', deadline: t.clock.now + BANK })
    t.clock.now += 15_000
    t.act('a', { type: 'call' })
    expect(t.seat('a').timeBankMs).toBe(BANK - 15_000)
    expect(t.table.hand!.clock).toMatchObject({ playerId: 'b', phase: 'turn' })
  })

  it('checks or folds when the time bank runs out too, and sits you out after two in a row', () => {
    const t = setup()
    t.sit('a', 'b')
    t.tick(TURN + BANK) // a: small blind facing the big blind, so folds
    expect(t.table.hand!.engine.log.at(-2)).toMatchObject({ playerId: 'a', type: 'timeout_fold' })
    expect(t.seat('a').timeBankMs).toBe(0)
    expect(t.seat('a').timeouts).toBe(1)
    expect(t.seat('a').status).toBe('active')

    t.tick(NEXT_HAND_DELAY_MS) // hand 2: b is button and acts first
    t.act('b', { type: 'call' })
    t.tick(TURN) // a is big blind, can check: no time bank left
    expect(t.table.hand!.engine.log.at(-1)).toMatchObject({ playerId: 'a', type: 'timeout_check' })
    expect(t.seat('a').status).toBe('sitting_out')
    // and from now on a is checked/folded at once, without waiting for the clock
    t.act('b', { type: 'bet', to: 40 })
    expect(t.table.hand!.finished).toBe(true)
    expect(t.table.hand!.engine.log.at(-2)).toMatchObject({ playerId: 'a', type: 'timeout_fold' })
  })

  it('acting resets the timeouts in a row', () => {
    const t = setup()
    t.sit('a', 'b')
    t.tick(TURN + BANK)
    expect(t.seat('a').timeouts).toBe(1)
    t.tick(NEXT_HAND_DELAY_MS)
    t.act('b', { type: 'call' })
    t.act('a', { type: 'check' })
    expect(t.seat('a').timeouts).toBe(0)
  })

  it('gives a disconnected player one grace period per hand, then sits them out', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    const first = t.toAct()!
    t.away.add(first)
    t.tick(TURN)
    expect(t.table.hand!.clock).toMatchObject({ playerId: first, phase: 'grace', deadline: t.clock.now + GRACE })
    expect(t.table.hand!.graceUsed).toEqual([first])
    t.tick(GRACE)
    expect(t.seat(first).status).toBe('sitting_out')
    expect(t.seat(first).timeBankMs).toBe(BANK) // grace doesn't touch the time bank
  })

  it('a player who comes back during the grace period takes their turn', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    const first = t.toAct()!
    t.away.add(first)
    t.tick(TURN + 10_000)
    t.away.delete(first)
    t.act(first, { type: 'call' })
    expect(t.seat(first).status).toBe('active')
    expect(t.seat(first).timeBankMs).toBe(BANK)
  })

  it('catches up on a late tick: turn clock, time bank and the fold all at once', () => {
    const t = setup()
    t.sit('a', 'b')
    t.tick(TURN + BANK + 30_000)
    expect(t.table.hand!.finished).toBe(true)
  })
})

describe('sitting out and coming back', () => {
  it('sits out at once between hands, or after the hand if dealt in', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    t.do('a', { type: 'sit_out', on: true })
    expect(t.seat('a').status).toBe('active')
    expect(t.seat('a').sitOutNextHand).toBe(true)
    t.foldAround()
    t.tick(NEXT_HAND_DELAY_MS)
    expect(t.seat('a').status).toBe('sitting_out')
    expect(t.dealt()).not.toContain('a')
  })

  it('a returning player posts the big blind', () => {
    const t = setup()
    t.sit('a', 'b', 'c', 'd')
    t.do('d', { type: 'sit_out', on: true })
    t.foldAround()
    t.tick(NEXT_HAND_DELAY_MS)
    expect(t.seat('d').owesBigBlind).toBe(true)
    t.do('d', { type: 'back' })
    t.foldAround()
    t.tick(NEXT_HAND_DELAY_MS)
    expect(t.dealt()).toContain('d')
    const posts = t.table.hand!.engine.log.filter((l) => l.type === 'post_bb').map((l) => l.playerId)
    expect(posts).toContain('d')
    expect(t.seat('d').owesBigBlind).toBe(false)
  })

  it('coming back before a hand is missed costs nothing', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    t.do('c', { type: 'sit_out', on: true }) // c wasn't dealt in, so out at once
    expect(t.seat('c').status).toBe('sitting_out')
    t.do('c', { type: 'back' })
    expect(t.seat('c').owesBigBlind).toBe(false)
  })

  it('stays out, hand after hand, until they come back', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    t.do('c', { type: 'sit_out', on: true })
    for (let i = 0; i < 3; i++) {
      t.foldAround()
      t.tick(NEXT_HAND_DELAY_MS)
      expect(t.seat('c').status).toBe('sitting_out')
      expect(t.dealt()).not.toContain('c')
    }
    t.do('c', { type: 'back' })
    t.foldAround()
    t.tick(NEXT_HAND_DELAY_MS)
    expect(t.dealt()).toContain('c')
  })

  it('pays no blinds while sitting out', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    t.do('c', { type: 'sit_out', on: true })
    t.foldAround()
    t.tick(NEXT_HAND_DELAY_MS)
    expect(t.seat('c').status).toBe('sitting_out')
    const stack = t.seat('c').stack
    for (let i = 0; i < 4; i++) {
      t.foldAround()
      t.tick(NEXT_HAND_DELAY_MS)
    }
    expect(t.seat('c').stack).toBe(stack)
  })

  it('can change their mind before the hand ends', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    t.do('a', { type: 'sit_out', on: true })
    expect(t.seat('a').sitOutNextHand).toBe(true)
    t.do('a', { type: 'sit_out', on: false })
    t.foldAround()
    t.tick(NEXT_HAND_DELAY_MS)
    expect(t.seat('a').status).toBe('active')
    expect(t.dealt()).toContain('a')
  })

  it("can't come back with no chips", () => {
    const t = setup()
    t.sit('a', 'b')
    t.do('a', { type: 'sit_out', on: true })
    t.table.seats[0].stack = 0 // pretend a lost everything
    rejects(() => t.do('a', { type: 'back' }), 'no_chips')
  })
})

describe('top-ups', () => {
  it('is capped at the max buy-in, counting chips in the pot', () => {
    const t = setup()
    t.sit('a', 'b')
    rejects(() => t.do('a', { type: 'top_up', amount: 1001 }), 'top_up_too_big') // 1990 behind + 10 in
    rejects(() => t.do('a', { type: 'top_up', amount: 0 }), 'bad_amount')
    t.do('a', { type: 'top_up', amount: 1000 })
    expect(t.seat('a').pendingTopUp).toBe(1000) // in a hand: waits for it to end
    expect(t.seat('a').stack).toBe(1990)
    t.act('a', { type: 'fold' })
    expect(t.seat('a').stack).toBe(2990)
    expect(t.seat('a').boughtIn).toBe(3000)
  })

  it('a folded player tops up for after the hand too', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    t.foldAround()
    t.tick(NEXT_HAND_DELAY_MS) // hand 2 has all three
    const folder = t.toAct()!
    t.act(folder, { type: 'fold' })
    t.do(folder, { type: 'top_up', amount: 500 })
    const before = t.seat(folder).stack
    expect(t.seat(folder).pendingTopUp).toBe(500)
    t.foldAround()
    expect(t.seat(folder).stack).toBe(before + 500)
  })
})

describe('leaving', () => {
  it('mid-hand: folds when their turn comes, cashed out when the hand ends', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    t.sit('d') // waits for the next hand
    const leaver = t.dealt().find((id) => id !== t.toAct())!
    t.do(leaver, { type: 'leave' })
    expect(t.seat(leaver).leaving).toBe(true)
    while (t.toAct()) t.act(t.toAct()!, t.toAct() === leaver ? { type: 'fold' } : { type: 'call' })
    expect(t.table.hand!.engine.players.find((p) => p.id === leaver)!.folded).toBe(true)
    expect(t.seat(leaver).status).toBe('left')
    expect(t.seat(leaver).stack).toBe(0)
  })

  it('a folded player who leaves still gets an uncalled bet back before cashing out', () => {
    const t = setup()
    t.sit('a', 'b') // hand 1: a is button
    t.foldAround()
    // a cashes most of their chips out, leaving 9: next hand they're the big blind, all-in for less than b's small blind
    const a = t.table.seats.find((s) => s.playerId === 'a')!
    a.cashedOut += a.stack - 9
    a.stack = 9
    t.tick(NEXT_HAND_DELAY_MS) // hand 2: b is button and small blind (10), a big blind all-in for 9
    expect(t.toAct()).toBe('b')
    t.do('b', { type: 'leave' }) // b's turn, so folds at once, then gets 1 back as uncalled
    expect(t.table.hand!.engine.log.at(-2)).toMatchObject({ playerId: 'b', type: 'fold' })
    expect(t.table.hand!.engine.log.at(-1)).toMatchObject({ playerId: 'b', type: 'return_uncalled', amount: 1 })
    expect(t.seat('b').status).toBe('left')
    expect(results(t.table).reduce((sum, r) => sum + r.net, 0)).toBe(0)
  })

  it('not in the hand: leaves at once with their stack', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    t.do('c', { type: 'leave' })
    expect(t.seat('c')).toMatchObject({ status: 'left', stack: 0, cashedOut: 2000 })
    rejects(() => t.do('c', { type: 'top_up', amount: 100 }), 'not_seated')
  })

  it('sitting down again carries on with the chips they left with, not a rebuy', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    t.do('c', { type: 'leave' })
    t.seat('c').timeBankMs = 12_000
    t.do('c', { type: 'sit', buyIn: 0 })
    expect(t.seat('c')).toMatchObject({ status: 'active', stack: 2000, boughtIn: 2000, cashedOut: 0, timeBankMs: 12_000 })
  })

  it('can add more when coming back, up to the max buy-in in total; only that is new money', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    t.do('c', { type: 'leave' })
    leftWith(t, 'c', 1800)
    rejects(() => t.do('c', { type: 'sit', buyIn: 1201 }), 'bad_buy_in') // 3001 in total
    rejects(() => t.do('c', { type: 'sit', buyIn: -1 }), 'bad_buy_in')
    t.do('c', { type: 'sit', buyIn: 1200 })
    expect(t.seat('c')).toMatchObject({ stack: 3000, boughtIn: 3000, cashedOut: 0 })
  })

  it('comes back with everything they left with, even below the min or above the max buy-in', () => {
    const t = setup()
    t.sit('a', 'b', 'c', 'd')
    t.do('c', { type: 'leave' })
    t.do('d', { type: 'leave' })
    leftWith(t, 'c', 300)
    leftWith(t, 'd', 5000)
    t.do('c', { type: 'sit', buyIn: 0 })
    rejects(() => t.do('d', { type: 'sit', buyIn: 1 }), 'bad_buy_in')
    t.do('d', { type: 'sit', buyIn: 0 })
    expect(t.seat('c').stack).toBe(300)
    expect(t.seat('d').stack).toBe(5000)
  })

  it('left with nothing: a normal buy-in', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    t.do('c', { type: 'leave' })
    leftWith(t, 'c', 0) // busted
    rejects(() => t.do('c', { type: 'sit', buyIn: 0 }), 'bad_buy_in')
    t.do('c', { type: 'sit', buyIn: 1500 })
    expect(t.seat('c')).toMatchObject({ stack: 1500, boughtIn: 1500 })
  })

  it('posts the big blind if hands were dealt while they were away, like sitting out', () => {
    const t = setup()
    t.sit('a', 'b', 'c', 'd')
    t.do('d', { type: 'leave' }) // d waited for hand 2, so isn't in hand 1
    t.foldAround()
    t.tick(NEXT_HAND_DELAY_MS) // hand 2 dealt without d
    t.do('d', { type: 'sit', buyIn: 0 })
    expect(t.seat('d').owesBigBlind).toBe(true)
    t.foldAround()
    t.tick(NEXT_HAND_DELAY_MS)
    const posts = t.table.hand!.engine.log.filter((l) => l.type === 'post_bb').map((l) => l.playerId)
    expect(posts).toContain('d')
  })

  it('back before another hand is dealt: no big blind owed', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    t.do('c', { type: 'leave' })
    t.do('c', { type: 'sit', buyIn: 0 })
    expect(t.seat('c').owesBigBlind).toBe(false)
  })

  it('leave after this hand', () => {
    const t = setup()
    t.sit('a', 'b')
    t.do('a', { type: 'leave_after_hand', on: true })
    expect(t.seat('a').status).toBe('active')
    t.foldAround()
    expect(t.seat('a').status).toBe('left')
    t.tick(NEXT_HAND_DELAY_MS)
    expect(t.table.hand!.finished).toBe(true) // only b left: no new hand
  })
})

describe('ending the session', () => {
  it('between hands: cashes everyone out and closes', () => {
    const t = setup()
    t.sit('a', 'b')
    t.foldAround()
    t.do('b', { type: 'end_session' })
    expect(t.table.status).toBe('finished')
    expect(t.table.seats.every((s) => s.status === 'left' && s.stack === 0)).toBe(true)
    expect(results(t.table).reduce((sum, r) => sum + r.net, 0)).toBe(0)
    expect(t.tick(NEXT_HAND_DELAY_MS).hand!.handNo).toBe(1) // ticks do nothing now
    rejects(() => t.do('c', { type: 'sit', buyIn: 2000 }), 'table_closed')
  })

  it('during a hand: finishes the hand first, then closes', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    t.do('a', { type: 'end_session' })
    expect(t.table.status).toBe('open')
    expect(t.table.closing).toBe(true)
    rejects(() => t.do('d', { type: 'sit', buyIn: 2000 }), 'table_closed')
    t.foldAround()
    expect(t.table.status).toBe('finished')
  })
})

describe('what everyone can see', () => {
  it('the public hand has no deck and no hole cards until showdown', () => {
    const t = setup()
    t.sit('a', 'b')
    const view = publicHand(t.table.hand!)
    const json = JSON.stringify(view)
    expect(view).not.toHaveProperty('deck')
    expect(view).not.toHaveProperty('burned')
    expect(view.players.every((p) => p.hole === null)).toBe(true)
    for (const p of t.table.hand!.engine.players) for (const c of p.hole) expect(json).not.toContain(`"${c}"`)
    for (const c of t.table.hand!.engine.deck) expect(json).not.toContain(`"${c}"`)
  })
})

describe('showing your cards after the hand', () => {
  const hole = (t: ReturnType<typeof setup>, id: string) => t.table.hand!.engine.players.find((p) => p.id === id)!.hole

  it('shows one card, then the other, to everyone, and nothing else', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    t.foldAround()
    const winner = t.dealt().find((id) => !t.table.hand!.engine.players.find((p) => p.id === id)!.folded)!
    const [first, second] = hole(t, winner)

    t.do(winner, { type: 'show', cards: [1] })
    let view = publicHand(t.table.hand!)
    expect(view.revealed).toEqual({ [winner]: [null, second] })
    expect(JSON.stringify(view)).not.toContain(`"${first}"`)

    t.do(winner, { type: 'show', cards: [0] })
    view = publicHand(t.table.hand!)
    expect(view.revealed).toEqual({ [winner]: [first, second] })
    // the other players' cards stay hidden
    for (const id of t.dealt().filter((x) => x !== winner)) {
      for (const c of hole(t, id)) expect(JSON.stringify(view)).not.toContain(`"${c}"`)
    }
  })

  it('shows both at once, and showing again changes nothing', () => {
    const t = setup()
    t.sit('a', 'b')
    t.foldAround()
    const [p] = t.dealt()
    t.do(p, { type: 'show', cards: [0, 1] })
    t.do(p, { type: 'show', cards: [1] })
    expect(t.table.hand!.revealed).toEqual({ [p]: [0, 1] })
    expect(publicHand(t.table.hand!).revealed[p]).toEqual(hole(t, p))
  })

  it('anyone dealt in can show, including players who folded', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    const folder = t.toAct()!
    t.foldAround()
    t.do(folder, { type: 'show', cards: [0] })
    expect(publicHand(t.table.hand!).revealed[folder]).toEqual([hole(t, folder)[0], null])
  })

  it('only after the hand, only by players who were in it, and not once the next hand is dealt', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    t.sit('d') // waits for the next hand
    rejects(() => t.do('a', { type: 'show', cards: [0] }), 'no_hand')
    t.foldAround()
    rejects(() => t.do('d', { type: 'show', cards: [0] }), 'no_hand')
    rejects(() => t.do('a', { type: 'show', cards: [] }), 'bad_command')
    rejects(() => t.do('a', { type: 'show', cards: [2] }), 'bad_command')
    t.tick(NEXT_HAND_DELAY_MS)
    expect(t.table.hand!.finished).toBe(false)
    expect(t.table.hand!.revealed).toEqual({})
    rejects(() => t.do('a', { type: 'show', cards: [0] }), 'no_hand')
  })

  it("doesn't delay the next hand", () => {
    const t = setup()
    t.sit('a', 'b')
    t.foldAround()
    const before = t.table.nextHandAt
    t.do('a', { type: 'show', cards: [0, 1] })
    expect(t.table.nextHandAt).toBe(before)
  })
})

describe('random sessions', () => {
  it('chips are conserved and the table never gets stuck', () => {
    const ids = 'abcdefghij'.split('')
    for (let seed = 1; seed <= 150; seed++) {
      const rand = seededRandom(seed)
      const t = setup(seed)
      const pick = <T,>(xs: T[]) => xs[rand(xs.length)]
      for (let step = 0; step < 400; step++) {
        const actor = t.toAct()
        const r = rand(100)
        try {
          if (actor && r < 70) {
            const legal = legalActions(t.table.hand!.engine)!
            const options: Extract<Command, { type: 'act' }>['action'][] = [{ type: 'fold' }]
            options.push(legal.canCheck ? { type: 'check' } : { type: 'call' })
            if (legal.canBet) options.push({ type: 'bet', to: legal.minBetTo + rand(legal.maxBetTo - legal.minBetTo + 1) })
            t.act(actor, pick(options))
          } else if (r < 78) {
            t.tick(pick([1000, NEXT_HAND_DELAY_MS, TURN, BANK, GRACE]))
          } else {
            const who = pick(ids)
            if (rand(4) === 0) {
              if (t.away.has(who)) t.away.delete(who)
              else t.away.add(who)
            }
            const commands: Command[] = [
              { type: 'sit', buyIn: 1500 + rand(1501) },
              { type: 'sit', buyIn: rand(3) === 0 ? 0 : rand(1001) },
              { type: 'top_up', amount: 1 + rand(1000) },
              { type: 'sit_out', on: rand(2) === 0 },
              { type: 'leave_after_hand', on: rand(3) === 0 },
              { type: 'back' },
              { type: 'leave' },
              { type: 'show', cards: pick([[0], [1], [0, 1]]) },
            ]
            t.do(who, pick(commands))
          }
        } catch (e) {
          // rule refusals are fine; anything else (chip leak, stuck loop) fails the test
          if (!(e instanceof TableError || e instanceof PokerError)) throw new Error(`seed ${seed} step ${step}: ${e}`)
        }
        for (const s of t.table.seats) expect(s.stack, `seed ${seed}`).toBeGreaterThanOrEqual(0)
        // whenever a hand is waiting on someone, there's a deadline to tick on
        if (t.toAct()) expect(nextDeadline(t.table)).not.toBeNull()
      }
      t.do('a', { type: 'end_session' })
      for (let i = 0; i < 100 && t.table.status === 'open'; i++) t.tick(TURN + BANK + GRACE)
      expect(t.table.status, `seed ${seed}`).toBe('finished')
      expect(results(t.table).reduce((sum, r) => sum + r.net, 0)).toBe(0)
    }
    // 60,000 commands: well over vitest's 5s default on a busy machine (fuzz.test.ts does the same)
  }, 120_000)
})
