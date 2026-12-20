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
  SIDE_GAME_EXTRA_MS,
  MAX_SIDE_GAME_STAKE,
  SIDE_GAME_STAKE,
  STANDARD_SETTINGS,
  TableError,
  isSevenTwo,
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
    /** Sits players down, pressing Start the moment two can play (as if nobody waited for the rest) */
    sit(...players: string[]) {
      for (const p of players) {
        t.do(p, { type: 'sit', buyIn: 2000 })
        if (table.handCount === 0 && table.seats.filter((s) => s.status === 'active' && s.stack > 0).length >= 2) t.do(p, { type: 'start' })
      }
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

  it('nothing is dealt until someone presses Start, however many sit down', () => {
    const t = setup()
    for (const p of 'abc') t.do(p, { type: 'sit', buyIn: 2000 })
    t.tick(60_000)
    expect(t.table.hand).toBeNull()
    expect(nextDeadline(t.table)).toBeNull()
    t.do('c', { type: 'start' })
    expect(t.table.hand!.handNo).toBe(1)
    expect(t.dealt()).toEqual(['a', 'b', 'c'])
    expect(t.table.buttonPlayer).toBe('a')
  })

  it('Start needs 2 players with chips and a seat of your own', () => {
    const t = setup()
    t.do('a', { type: 'sit', buyIn: 2000 })
    rejects(() => t.do('a', { type: 'start' }), 'not_enough_players')
    t.do('b', { type: 'sit', buyIn: 2000 })
    t.do('b', { type: 'sit_out', on: true })
    rejects(() => t.do('a', { type: 'start' }), 'not_enough_players')
    t.do('b', { type: 'back' })
    rejects(() => t.do('z', { type: 'start' }), 'not_seated')
    t.do('a', { type: 'start' })
    expect(t.table.hand!.handNo).toBe(1)
  })

  it('once started, hands carry on by themselves; pressing Start again does nothing', () => {
    const t = setup()
    t.sit('a', 'b')
    t.do('b', { type: 'start' })
    expect(t.table.hand!.handNo).toBe(1)
    t.foldAround()
    t.tick(NEXT_HAND_DELAY_MS)
    expect(t.table.hand!.handNo).toBe(2)
  })

  it('ending the session before Start deals nothing', () => {
    const t = setup()
    for (const p of 'ab') t.do(p, { type: 'sit', buyIn: 2000 })
    t.do('a', { type: 'end_session' })
    expect(t.table.status).toBe('finished')
    expect(t.table.handCount).toBe(0)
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

describe('mini games', () => {
  /** Seats everyone and deals them all into the first hand, with the mini games given switched on */
  function table(players: string[], games: { nit?: boolean; sevenTwo?: boolean; nitStake?: number; sevenTwoStake?: number }) {
    const t = setup()
    for (const p of players) t.do(p, { type: 'sit', buyIn: 2000 })
    t.do(players[0], { type: 'side_games', ...games })
    t.do(players[0], { type: 'start' })
    return t
  }
  /** Everyone else folds to `id` (who checks or calls), so they win the hand */
  function winHand(t: ReturnType<typeof setup>, id: string) {
    while (t.toAct()) {
      const actor = t.toAct()!
      if (actor !== id) t.act(actor, { type: 'fold' })
      else t.act(actor, legalActions(t.table.hand!.engine)!.canCheck ? { type: 'check' } : { type: 'call' })
    }
  }
  const giveCards = (t: ReturnType<typeof setup>, id: string, hole: string[]) => {
    const p = t.table.hand!.engine.players.find((x) => x.id === id)!
    // swap with whoever has those cards, so the deck still has each card once
    for (const [i, card] of hole.entries()) {
      for (const other of t.table.hand!.engine.players) {
        const j = other.hole.indexOf(card)
        if (j >= 0) other.hole[j] = p.hole[i]
      }
      const k = t.table.hand!.engine.deck.indexOf(card)
      if (k >= 0) t.table.hand!.engine.deck[k] = p.hole[i]
      p.hole[i] = card
    }
  }
  const stacks = (t: ReturnType<typeof setup>) => Object.fromEntries(t.table.seats.map((s) => [s.playerId, s.stack]))
  const chipsOk = (t: ReturnType<typeof setup>) => expect(results(t.table).reduce((sum, r) => sum + r.net, 0)).toBe(0)

  it('knows 7-2, suited or offsuit', () => {
    expect(isSevenTwo(['7h', '2c'])).toBe(true)
    expect(isSevenTwo(['2d', '7s'])).toBe(true)
    expect(isSevenTwo(['7h', '2h'])).toBe(true)
    expect(isSevenTwo(['2s', '7s'])).toBe(true)
    expect(isSevenTwo(['7h', '3c'])).toBe(false)
    expect(isSevenTwo(['7h', '7c'])).toBe(false)
  })

  it('7-2: winning with 7-2 offsuit makes everyone else dealt in pay, and turns the cards over', () => {
    const t = table(['a', 'b', 'c'], { sevenTwo: true })
    giveCards(t, 'b', ['7h', '2c'])
    winHand(t, 'b')
    const h = t.table.hand!
    expect(h.side).toEqual([
      {
        type: 'seven_two',
        winner: 'b',
        cards: ['7h', '2c'],
        payments: ['a', 'c'].map((from) => ({ from, to: 'b', amount: SIDE_GAME_STAKE, short: 0 })),
      },
    ])
    expect(publicHand(h).revealed.b).toEqual(['7h', '2c'])
    // the hand's stacks (pot paid out), then the bounty
    const engineStack = (id: string) => h.engine.players.find((p) => p.id === id)!.stack
    expect(stacks(t)).toEqual({ a: engineStack('a') - SIDE_GAME_STAKE, b: engineStack('b') + 2 * SIDE_GAME_STAKE, c: engineStack('c') - SIDE_GAME_STAKE })
    chipsOk(t)
  })

  it('7-2: suited pays too', () => {
    const t = table(['a', 'b'], { sevenTwo: true })
    giveCards(t, 'a', ['7h', '2h'])
    winHand(t, 'a')
    expect(t.table.hand!.side).toEqual([
      { type: 'seven_two', winner: 'a', cards: ['7h', '2h'], payments: [{ from: 'b', to: 'a', amount: SIDE_GAME_STAKE, short: 0 }] },
    ])
    chipsOk(t)
  })

  for (const hole of [['7h', '2h'], ['2s', '7s'], ['7d', '2c']]) {
    it(`7-2 (${hole.join(' ')}) with the dice game on: wins a dice and the 7-2 bounty in the same hand`, () => {
      const t = table(['a', 'b', 'c'], { sevenTwo: true, nit: true })
      giveCards(t, 'b', hole)
      winHand(t, 'b')
      expect(t.table.hand!.side).toEqual([
        { type: 'seven_two', winner: 'b', cards: hole, payments: ['a', 'c'].map((from) => ({ from, to: 'b', amount: SIDE_GAME_STAKE, short: 0 })) },
        { type: 'dice', playerId: 'b' },
      ])
      chipsOk(t)
    })
  }

  it('7-2 suited with the dice game on: pays when the winner already has a dice, and when it ends the round', () => {
    const t = table(['a', 'b', 'c'], { sevenTwo: true, nit: true })
    winHand(t, 'a')
    t.tick(NEXT_HAND_DELAY_MS)
    // a already has a dice: still gets the 7-2 bounty
    giveCards(t, 'a', ['7c', '2c'])
    winHand(t, 'a')
    expect(t.table.hand!.side).toEqual([
      { type: 'seven_two', winner: 'a', cards: ['7c', '2c'], payments: ['b', 'c'].map((from) => ({ from, to: 'a', amount: SIDE_GAME_STAKE, short: 0 })) },
    ])
    t.tick(NEXT_HAND_DELAY_MS + SIDE_GAME_EXTRA_MS)
    // b takes the last dice with 7-2 suited: c loses the round, b gets the bounty too
    giveCards(t, 'b', ['2d', '7d'])
    winHand(t, 'b')
    expect(t.table.hand!.side.map((e) => e.type)).toEqual(['seven_two', 'dice', 'nit_lost'])
    expect(t.table.hand!.side[0]).toMatchObject({ winner: 'b', cards: ['2d', '7d'] })
    chipsOk(t)
  })

  it('7-2 suited wins at showdown: pays', () => {
    const t = table(['a', 'b', 'c'], { sevenTwo: true, nit: true })
    giveCards(t, 'a', ['7h', '2h'])
    giveCards(t, 'b', ['3c', '4d'])
    giveCards(t, 'c', ['5c', '9d'])
    // a makes a flush
    setBoard(t, ['Kh', '8h', '4h', 'Jc', 'Qs'])
    showdown(t)
    expect(t.table.hand!.side[0]).toMatchObject({ type: 'seven_two', winner: 'a', cards: ['7h', '2h'] })
    chipsOk(t)
  })

  it('7-2: with the game off, pays nothing', () => {
    const off = table(['a', 'b'], {})
    giveCards(off, 'a', ['7h', '2c'])
    winHand(off, 'a')
    expect(off.table.hand!.side).toEqual([])
  })

  it('a short payer pays what they have, and the rest is added to their buy-in', () => {
    const t = table(['a', 'b'], { sevenTwo: true })
    giveCards(t, 'a', ['7h', '2c'])
    // b has only 30 behind (the rest set aside, so chips still add up), then folds
    const b = t.table.hand!.engine.players.find((p) => p.id === 'b')!
    t.seat('b').cashedOut += b.stack - 30
    t.table.hand!.engine.chipsAtStart -= b.stack - 30
    b.stack = 30
    winHand(t, 'a')
    expect(t.seat('b').stack).toBe(0)
    expect(t.table.hand!.side[0]).toMatchObject({ type: 'seven_two', payments: [{ from: 'b', to: 'a', amount: SIDE_GAME_STAKE, short: 20 }] })
    expect(t.seat('b').boughtIn).toBe(2000 + 20)
    chipsOk(t)
  })

  it('nit game: one dice fewer than players; the last without one pays everyone else', () => {
    const t = table(['a', 'b', 'c', 'd'], { nit: true })
    expect(t.table.nitRound).toEqual({ players: ['a', 'b', 'c', 'd'], dice: [], stake: SIDE_GAME_STAKE })

    winHand(t, 'b')
    expect(t.table.hand!.side).toEqual([{ type: 'dice', playerId: 'b' }])
    expect(t.table.nitRound!.dice).toEqual(['b'])

    // winning again with a dice already gets nothing
    t.tick(NEXT_HAND_DELAY_MS)
    winHand(t, 'b')
    expect(t.table.hand!.side).toEqual([])

    t.tick(NEXT_HAND_DELAY_MS)
    winHand(t, 'd')
    expect(t.table.nitRound!.dice).toEqual(['b', 'd'])

    t.tick(NEXT_HAND_DELAY_MS)
    const before = stacks(t)
    winHand(t, 'a')
    const h = t.table.hand!
    expect(h.side).toEqual([
      { type: 'dice', playerId: 'a' },
      {
        type: 'nit_lost',
        loser: 'c',
        players: ['a', 'b', 'c', 'd'],
        dice: ['b', 'd', 'a'],
        payments: ['a', 'b', 'd'].map((to) => ({ from: 'c', to, amount: SIDE_GAME_STAKE, short: 0 })),
      },
    ])
    const lost = h.engine.players.find((p) => p.id === 'c')!.totalBet
    expect(stacks(t).c).toBe(before.c - lost - 3 * SIDE_GAME_STAKE)
    expect(t.table.nitRound).toBeNull()
    // a longer pause, to read who pays whom
    expect(t.table.nextHandAt! - t.clock.now).toBe(NEXT_HAND_DELAY_MS + SIDE_GAME_EXTRA_MS)
    chipsOk(t)

    // the next hand starts a new round
    t.tick(NEXT_HAND_DELAY_MS + SIDE_GAME_EXTRA_MS)
    expect(t.table.nitRound).toEqual({ players: ['a', 'b', 'c', 'd'], dice: [], stake: SIDE_GAME_STAKE })
  })

  it('nit game: players who leave drop out of the round, and newcomers wait for the next one', () => {
    const t = table(['a', 'b', 'c'], { nit: true })
    winHand(t, 'a')
    t.do('c', { type: 'leave' })
    t.sit('d')
    t.tick(NEXT_HAND_DELAY_MS)
    // a and b left in the round: a has the only dice, so b loses when the hand ends, whoever wins
    winHand(t, 'd')
    expect(t.table.hand!.side).toEqual([
      { type: 'nit_lost', loser: 'b', players: ['a', 'b'], dice: ['a'], payments: [{ from: 'b', to: 'a', amount: SIDE_GAME_STAKE, short: 0 }] },
    ])
    chipsOk(t)
  })

  /** Everyone checks or calls to the end, so the best hand (or a split) wins */
  function showdown(t: ReturnType<typeof setup>) {
    while (t.toAct()) t.act(t.toAct()!, legalActions(t.table.hand!.engine)!.canCheck ? { type: 'check' } : { type: 'call' })
  }
  /** The rest of the deck deals this board (burn cards from what's left) */
  function setBoard(t: ReturnType<typeof setup>, board: string[]) {
    const e = t.table.hand!.engine
    const held = new Set(e.players.flatMap((p) => p.hole))
    const rest = [...e.deck, ...board].filter((c, i, all) => !board.includes(c) && !held.has(c) && all.indexOf(c) === i)
    const [b1, b2, b3, ...more] = rest
    e.deck = [b1, board[0], board[1], board[2], b2, board[3], b3, board[4], ...more]
  }

  it('nit game: a split pot wins nobody a dice', () => {
    const t = table(['a', 'b', 'c'], { nit: true })
    giveCards(t, 'a', ['2c', '3d'])
    giveCards(t, 'b', ['2h', '3s'])
    giveCards(t, 'c', ['4h', '5s'])
    // everyone plays the board's straight
    setBoard(t, ['As', 'Kd', 'Qh', 'Jc', 'Ts'])
    showdown(t)
    expect(Object.keys(t.table.hand!.engine.result!.payouts)).toHaveLength(3)
    expect(t.table.hand!.side).toEqual([])
    expect(t.table.nitRound!.dice).toEqual([])
  })

  it('7-2: a split pot pays no bounty', () => {
    const t = table(['a', 'b', 'c'], { sevenTwo: true })
    giveCards(t, 'a', ['7h', '2c'])
    giveCards(t, 'b', ['2h', '3s'])
    giveCards(t, 'c', ['4h', '5s'])
    // everyone plays the board's straight
    setBoard(t, ['As', 'Kd', 'Qh', 'Jc', 'Ts'])
    showdown(t)
    expect(t.table.hand!.engine.result!.payouts.a).toBeGreaterThan(0)
    expect(Object.keys(t.table.hand!.engine.result!.payouts)).toHaveLength(3)
    expect(t.table.hand!.side).toEqual([])
    chipsOk(t)
  })

  it('nit game: switching it off before any dice are won ends it straight away', () => {
    const t = table(['a', 'b', 'c'], { nit: true })
    t.do('b', { type: 'side_games', nit: false })
    expect(t.table.nitRound).toBeNull()
    expect(t.table.sideGames).toMatchObject({ nit: false, sevenTwo: false })
    rejects(() => t.do('a', { type: 'side_games', nit: 'yes' as unknown as boolean }), 'bad_command')
    rejects(() => t.do('z', { type: 'side_games', nit: true }), 'not_seated')
  })

  it('nit game: switching it off once dice are won plays the round out, then switches off', () => {
    const t = table(['a', 'b', 'c'], { nit: true })
    winHand(t, 'a')
    t.do('b', { type: 'side_games', nit: false })
    expect(t.table.sideGames.nit).toBe(true)
    expect(t.table.nitRound).toEqual({ players: ['a', 'b', 'c'], dice: ['a'], stake: SIDE_GAME_STAKE, last: true })

    t.tick(NEXT_HAND_DELAY_MS)
    winHand(t, 'b')
    expect(t.table.hand!.side.at(-1)).toMatchObject({ type: 'nit_lost', loser: 'c' })
    expect(t.table.sideGames.nit).toBe(false)
    expect(t.table.nitRound).toBeNull()

    // no new round
    t.tick(NEXT_HAND_DELAY_MS + SIDE_GAME_EXTRA_MS)
    expect(t.table.nitRound).toBeNull()
    winHand(t, 'c')
    expect(t.table.hand!.side).toEqual([])
    chipsOk(t)
  })

  it('nit game: switching it back on before the round ends carries on as normal', () => {
    const t = table(['a', 'b', 'c'], { nit: true })
    winHand(t, 'a')
    t.do('b', { type: 'side_games', nit: false })
    t.do('c', { type: 'side_games', nit: true })
    expect(t.table.nitRound).toEqual({ players: ['a', 'b', 'c'], dice: ['a'], stake: SIDE_GAME_STAKE })
    t.tick(NEXT_HAND_DELAY_MS)
    winHand(t, 'b')
    expect(t.table.sideGames.nit).toBe(true)
    t.tick(NEXT_HAND_DELAY_MS + SIDE_GAME_EXTRA_MS)
    expect(t.table.nitRound).toEqual({ players: ['a', 'b', 'c'], dice: [], stake: SIDE_GAME_STAKE })
  })

  it('switching a mini game on or off mid-hand counts from the next hand', () => {
    // 7-2 switched off mid-hand: this hand still pays
    const off = table(['a', 'b'], { sevenTwo: true })
    giveCards(off, 'a', ['7h', '2c'])
    off.do('b', { type: 'side_games', sevenTwo: false })
    winHand(off, 'a')
    expect(off.table.hand!.side[0]).toMatchObject({ type: 'seven_two', winner: 'a' })
    off.tick(NEXT_HAND_DELAY_MS + SIDE_GAME_EXTRA_MS)
    expect(off.table.hand!.games.sevenTwo).toBe(false)

    // switched on mid-hand: this hand doesn't
    const on = table(['a', 'b'], {})
    giveCards(on, 'a', ['7h', '2c'])
    on.do('a', { type: 'side_games', sevenTwo: true, nit: true })
    winHand(on, 'a')
    expect(on.table.hand!.side).toEqual([])
    // the dice round starts with the next hand
    expect(on.table.nitRound).toBeNull()
    on.tick(NEXT_HAND_DELAY_MS)
    expect(on.table.nitRound).toEqual({ players: expect.any(Array), dice: [], stake: SIDE_GAME_STAKE })
  })

  it('7-2: pays the stake set, and a change mid-hand counts from the next hand', () => {
    const t = table(['a', 'b', 'c'], { sevenTwo: true, sevenTwoStake: 20 })
    t.do('c', { type: 'side_games', sevenTwoStake: 100 })
    giveCards(t, 'b', ['7h', '2c'])
    const engineStack = (id: string) => t.table.hand!.engine.players.find((p) => p.id === id)!.stack
    winHand(t, 'b')
    expect(t.table.hand!.side).toEqual([
      { type: 'seven_two', winner: 'b', cards: ['7h', '2c'], payments: ['a', 'c'].map((from) => ({ from, to: 'b', amount: 20, short: 0 })) },
    ])
    expect(stacks(t)).toEqual({ a: engineStack('a') - 20, b: engineStack('b') + 40, c: engineStack('c') - 20 })
    chipsOk(t)

    t.tick(NEXT_HAND_DELAY_MS + SIDE_GAME_EXTRA_MS)
    giveCards(t, 'a', ['2d', '7s'])
    winHand(t, 'a')
    expect(t.table.hand!.side[0]).toMatchObject({ payments: ['b', 'c'].map((from) => ({ from, to: 'a', amount: 100, short: 0 })) })
    chipsOk(t)
  })

  it('nit game: a round pays the stake it started with; a change counts from the next round', () => {
    const t = table(['a', 'b'], { nit: true, nitStake: 25 })
    expect(t.table.nitRound!.stake).toBe(25)
    // b is about to lose: cutting the stake now doesn't help
    t.do('b', { type: 'side_games', nitStake: 10 })
    winHand(t, 'a')
    expect(t.table.hand!.side).toEqual([
      { type: 'dice', playerId: 'a' },
      { type: 'nit_lost', loser: 'b', players: ['a', 'b'], dice: ['a'], payments: [{ from: 'b', to: 'a', amount: 25, short: 0 }] },
    ])
    chipsOk(t)
    t.tick(NEXT_HAND_DELAY_MS + SIDE_GAME_EXTRA_MS)
    expect(t.table.nitRound).toEqual({ players: ['a', 'b'], dice: [], stake: 10 })
  })

  it('stakes must be whole amounts from 1 to the most allowed, and need a seat', () => {
    const t = table(['a', 'b'], {})
    for (const bad of [0, -10, 12.5, MAX_SIDE_GAME_STAKE + 1, '50' as unknown as number]) {
      rejects(() => t.do('a', { type: 'side_games', nitStake: bad }), 'bad_amount')
      rejects(() => t.do('a', { type: 'side_games', sevenTwoStake: bad }), 'bad_amount')
    }
    rejects(() => t.do('z', { type: 'side_games', nitStake: 20 }), 'not_seated')
    t.do('b', { type: 'side_games', nitStake: MAX_SIDE_GAME_STAKE, sevenTwoStake: 1 })
    expect(t.table.sideGames).toEqual({ nit: false, sevenTwo: false, nitStake: MAX_SIDE_GAME_STAKE, sevenTwoStake: 1 })
  })
})

describe('always show my cards', () => {
  it('turns your cards over at the end of every hand you play, folded or not', () => {
    const t = setup()
    t.sit('a', 'b', 'c')
    t.do('a', { type: 'auto_show', on: true })
    t.foldAround()
    expect(t.table.hand!.revealed.a).toEqual([0, 1])
    expect(Object.keys(t.table.hand!.revealed)).toEqual(['a'])
  })

  it('switched on just after a hand, shows that hand too', () => {
    const t = setup()
    t.sit('a', 'b')
    t.foldAround()
    t.do('b', { type: 'auto_show', on: true })
    expect(t.table.hand!.revealed.b).toEqual([0, 1])
  })
})

describe('session stats', () => {
  it('counts hands dealt in, and hands played by choice (blinds alone are not playing)', () => {
    const t = setup()
    for (const p of 'abc') t.do(p, { type: 'sit', buyIn: 2000 })
    t.do('a', { type: 'start' })
    // everyone folds to the big blind
    t.foldAround()
    t.tick(NEXT_HAND_DELAY_MS)
    const first = t.toAct()!
    t.act(first, { type: 'call' })
    t.foldAround()
    for (const id of ['a', 'b', 'c']) expect(t.seat(id).handsDealt).toBe(2)
    expect(['a', 'b', 'c'].map((id) => t.seat(id).handsPlayed).reduce((x, y) => x + y)).toBe(1)
    expect(t.seat(first).handsPlayed).toBe(1)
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
              { type: 'side_games', nit: rand(3) !== 0, sevenTwo: rand(3) !== 0 },
              { type: 'auto_show', on: rand(2) === 0 },
              { type: 'start' },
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
