import { describe, expect, it } from 'vitest'
import { fromLoaded, type Loaded, seatRow, tableRow, toSave } from './store.ts'
import { apply, type Command, newTable, NEXT_HAND_DELAY_MS, STANDARD_SETTINGS, type Table } from './table.ts'
import { seededRandom } from './testing.ts'

const NOW = Date.parse('2026-12-02T20:00:00Z')
let ids = 0
const ctx = (now = NOW) => ({ now, lastSeen: {}, newId: () => `hand-${++ids}`, randomInt: seededRandom(7) })
const run = (t: Table, player: string, c: Command, now = NOW) => apply(t, player, c, ctx(now))

function twoSeated() {
  let t = newTable('t1', 'a', { mode: 'casual', ...STANDARD_SETTINGS })
  t = run(t, 'a', { type: 'sit', buyIn: 2000 })
  t = run(t, 'b', { type: 'sit', buyIn: 2000 })
  return run(t, 'b', { type: 'start' }) // deals hand 1
}

/** What poker_load would return for this table */
function load(t: Table, version = 3): Loaded {
  return {
    table: tableRow(t, version),
    seats: t.seats.map(seatRow),
    presence: { a: new Date(NOW - 5000).toISOString() },
    hand: t.hand,
    now: new Date(NOW).toISOString(),
  }
}

describe('loading', () => {
  it('round-trips a table through its rows', () => {
    const t = twoSeated()
    const l = fromLoaded(JSON.parse(JSON.stringify(load(t))))
    expect(l.table).toEqual(t)
    expect(l.version).toBe(3)
    expect(l.lastSeen).toEqual({ a: NOW - 5000 })
    expect(l.now).toBe(NOW)
  })

  it('round-trips the mini games and their round', () => {
    let t = newTable('t1', 'a', { mode: 'casual', ...STANDARD_SETTINGS })
    t = run(t, 'a', { type: 'sit', buyIn: 2000 })
    t = run(t, 'a', { type: 'side_games', nit: true, sevenTwo: true })
    t = run(t, 'a', { type: 'auto_show', on: true })
    t = run(t, 'b', { type: 'sit', buyIn: 2000 })
    t = run(t, 'b', { type: 'start' })
    expect(t.nitRound).toEqual({ players: ['a', 'b'], dice: [], stake: 50 })
    expect(fromLoaded(JSON.parse(JSON.stringify(load(t)))).table).toEqual(t)
  })

  it('reads hands saved before mini games', () => {
    const t = twoSeated()
    const old = JSON.parse(JSON.stringify(load(t)))
    delete old.hand.side
    delete old.hand.games
    old.table.seven_two_game = true
    expect(fromLoaded(old).table.hand!.side).toEqual([])
    // they play by the mini games on now
    expect(fromLoaded(old).table.hand!.games).toEqual({ nit: false, sevenTwo: true, nitStake: 50, sevenTwoStake: 50 })
  })

  it('reads tables and hands saved before stakes could change', () => {
    const t = twoSeated()
    const old = JSON.parse(JSON.stringify(load(t)))
    delete old.table.nit_stake
    delete old.table.seven_two_stake
    old.hand.games = { nit: true, sevenTwo: false }
    const l = fromLoaded(old).table
    expect(l.sideGames).toMatchObject({ nitStake: 50, sevenTwoStake: 50 })
    expect(l.hand!.games).toEqual({ nit: true, sevenTwo: false, nitStake: 50, sevenTwoStake: 50 })
  })

  it('round-trips the stakes', () => {
    let t = twoSeated()
    t = run(t, 'a', { type: 'side_games', nitStake: 20, sevenTwoStake: 100 })
    expect(fromLoaded(JSON.parse(JSON.stringify(load(t)))).table.sideGames).toMatchObject({ nitStake: 20, sevenTwoStake: 100 })
  })
})

describe('saving mini games', () => {
  it('switching one on saves the table', () => {
    const t = twoSeated()
    const save = toSave(t, run(t, 'a', { type: 'side_games', sevenTwo: true }), 3, 'a')!
    expect(save.p_table).toMatchObject({ nit_game: false, seven_two_game: true, nit_round: null })
  })

  it('changing a stake saves the table', () => {
    const t = twoSeated()
    const save = toSave(t, run(t, 'a', { type: 'side_games', nitStake: 20 }), 3, 'a')!
    expect(save.p_table).toMatchObject({ nit_stake: 20, seven_two_stake: 50 })
  })

  it('a nit round changing saves the table', () => {
    let t = twoSeated()
    t = run(t, 'a', { type: 'side_games', nit: true })
    // the round starts with the next hand
    const before = run(t, 'a', { type: 'act', action: { type: 'fold' }, handNo: 1, seq: t.hand!.engine.log.length })
    const after = run(before, 'a', { type: 'tick' }, NOW + 60_000)
    const save = toSave(before, after, 3, null)!
    expect(save.p_table.nit_round).toEqual({ players: expect.any(Array), dice: [], stake: 50 })
  })
})

describe('saving', () => {
  it('writes nothing when nothing changed', () => {
    const t = twoSeated()
    expect(toSave(t, run(t, 'a', { type: 'tick' }), 3, 'a')).toBeNull()
  })

  it('writes only the seats that changed, with the version it loaded', () => {
    const t = twoSeated()
    const after = run(t, 'a', { type: 'sit_out', on: true })
    const save = toSave(t, after, 3, 'a')!
    expect(save.p_version).toBe(3)
    expect(save.p_seats.map((s) => s.player_id)).toEqual(['a'])
    expect(save.p_hands).toEqual([])
    expect(save.p_touch).toBe('a')
  })

  it('a new hand saves every log entry; an action saves just the new ones', () => {
    let t = newTable('t1', 'a', { mode: 'casual', ...STANDARD_SETTINGS })
    t = run(t, 'a', { type: 'sit', buyIn: 2000 })
    t = run(t, 'b', { type: 'sit', buyIn: 2000 })
    const dealt = run(t, 'b', { type: 'start' })
    const first = toSave(t, dealt, 0, 'b')!
    expect(first.p_hands).toHaveLength(1)
    expect(first.p_actions.map((a) => [a.seq, a.player_id, a.action])).toEqual([
      [0, 'a', 'post_sb'],
      [1, 'b', 'post_bb'],
    ])
    expect(first.p_table.hand_count).toBe(1)

    const h = dealt.hand!
    const called = run(dealt, 'a', { type: 'act', action: { type: 'call' }, handNo: h.handNo, seq: h.engine.log.length })
    const second = toSave(dealt, called, 1, 'a')!
    expect(second.p_actions.map((a) => [a.seq, a.player_id, a.action, a.amount])).toEqual([[2, 'a', 'call', 10]])
  })

  it('the public hand state never holds the deck or hidden hole cards', () => {
    const t = twoSeated()
    const row = toSave(newTable('t1', 'a', { mode: 'casual', ...STANDARD_SETTINGS }), t, 0, null)!.p_hands[0]
    const json = JSON.stringify(row.state)
    for (const c of [...t.hand!.engine.deck, ...t.hand!.engine.players.flatMap((p) => p.hole)]) expect(json).not.toContain(`"${c}"`)
    expect(row.secret.engine.deck).toHaveLength(48)
    expect(row.action_deadline).toBe(new Date(t.hand!.clock!.deadline).toISOString())
  })

  it('a finished hand has no deadline, and the table gets its next-hand time', () => {
    const t = twoSeated()
    const h = t.hand!
    const after = run(t, 'a', { type: 'act', action: { type: 'fold' }, handNo: h.handNo, seq: h.engine.log.length })
    const save = toSave(t, after, 1, 'a')!
    expect(save.p_hands[0].finished).toBe(true)
    expect(save.p_hands[0].action_deadline).toBeNull()
    expect(save.p_table.next_hand_at).toBe(new Date(NOW + NEXT_HAND_DELAY_MS).toISOString())
  })
})

describe('real money', () => {
  const real = () => newTable('t1', 'a', { mode: 'real', ...STANDARD_SETTINGS }, 'g1')

  it('casual tables never touch the game-night tables', () => {
    expect(toSave(newTable('t1', 'a', { mode: 'casual', ...STANDARD_SETTINGS }), twoSeated(), 0, 'b')!.p_money).toBeNull()
  })

  it('a table needs a game in real mode and none in casual mode', () => {
    expect(() => newTable('t1', 'a', { mode: 'real', ...STANDARD_SETTINGS })).toThrow()
    expect(() => newTable('t1', 'a', { mode: 'casual', ...STANDARD_SETTINGS }, 'g1')).toThrow()
  })

  it('sitting down is a buy-in, and a top-up is another', () => {
    const t0 = real()
    const t1 = run(t0, 'a', { type: 'sit', buyIn: 2000 })
    expect(toSave(t0, t1, 0, 'a')!.p_money).toEqual({
      game_id: 'g1',
      players: [{ player_id: 'a', final_stack: null }],
      buy_ins: [{ player_id: 'a', amount: 2000 }],
      transfers: null,
      cancel: false,
    })
    // a top-up while out of a hand (a is alone, so nothing is dealt)
    const t2 = run(t1, 'a', { type: 'top_up', amount: 500 })
    expect(toSave(t1, t2, 1, 'a')!.p_money!.buy_ins).toEqual([{ player_id: 'a', amount: 500 }])
  })

  it('leaving and coming back the same session is not another buy-in', () => {
    let t = real()
    t = run(t, 'a', { type: 'sit', buyIn: 2000 })
    const left = run(t, 'a', { type: 'leave' })
    expect(toSave(t, left, 1, 'a')!.p_money!.players).toEqual([{ player_id: 'a', final_stack: 2000 }])
    const back = run(left, 'a', { type: 'sit', buyIn: 0 })
    const m = toSave(left, back, 2, 'a')!.p_money!
    expect(m.buy_ins).toEqual([])
    expect(m.players).toEqual([{ player_id: 'a', final_stack: null }])
    // adding more on the way back: only the extra is a buy-in
    const again = run(run(back, 'a', { type: 'leave' }), 'a', { type: 'sit', buyIn: 500 })
    expect(toSave(back, again, 3, 'a')!.p_money!.buy_ins).toEqual([{ player_id: 'a', amount: 500 }])
  })

  it('playing a hand adds no buy-ins', () => {
    let t = real()
    t = run(t, 'a', { type: 'sit', buyIn: 2000 })
    t = run(t, 'b', { type: 'sit', buyIn: 3000 })
    const dealt = run(t, 'b', { type: 'start' })
    const h = dealt.hand!
    const called = run(dealt, 'a', { type: 'act', action: { type: 'call' }, handNo: h.handNo, seq: h.engine.log.length })
    const m = toSave(dealt, called, 2, 'a')!.p_money!
    expect(m.buy_ins).toEqual([])
    expect(m.transfers).toBeNull()
  })

  it('ending the session cashes everyone out and settles who pays whom', () => {
    let t = real()
    t = run(t, 'a', { type: 'sit', buyIn: 2000 })
    t = run(t, 'b', { type: 'sit', buyIn: 2000 })
    t = run(t, 'b', { type: 'start' })
    // a folds the small blind: b wins 10
    const h = t.hand!
    t = run(t, 'a', { type: 'act', action: { type: 'fold' }, handNo: h.handNo, seq: h.engine.log.length })
    const ended = run(t, 'a', { type: 'end_session' })
    const m = toSave(t, ended, 4, 'a')!.p_money!
    expect(ended.status).toBe('finished')
    expect(m.players).toEqual([
      { player_id: 'a', final_stack: 1990 },
      { player_id: 'b', final_stack: 2010 },
    ])
    expect(m.transfers).toEqual([{ from: 'a', to: 'b', amount: 10 }])
    expect(m.cancel).toBe(false)
  })

  it('a session where no hand was dealt is cancelled, not settled', () => {
    let t = real()
    t = run(t, 'a', { type: 'sit', buyIn: 2000 })
    const ended = run(t, 'a', { type: 'end_session' })
    const m = toSave(t, ended, 1, 'a')!.p_money!
    expect(ended.handCount).toBe(0)
    expect(m.cancel).toBe(true)
    expect(m.transfers).toBeNull()
  })

  it('players who never overlapped (so no hand) also cancel', () => {
    let t = real()
    t = run(t, 'a', { type: 'sit', buyIn: 2000 })
    t = run(t, 'a', { type: 'leave' })
    t = run(t, 'b', { type: 'sit', buyIn: 2000 })
    const ended = run(t, 'b', { type: 'end_session' })
    expect(toSave(t, ended, 3, 'b')!.p_money!.cancel).toBe(true)
  })

  it('someone who left earlier still counts in the settle-up', () => {
    let t = real()
    t = run(t, 'a', { type: 'sit', buyIn: 2000 })
    t = run(t, 'b', { type: 'sit', buyIn: 2000 })
    t = run(t, 'c', { type: 'sit', buyIn: 1500 })
    t = run(t, 'c', { type: 'start' })
    const h = t.hand!
    // everyone but one folds
    while (t.hand && !t.hand.finished) {
      const e = t.hand.engine
      t = run(t, e.players[e.toAct!].id, { type: 'act', action: { type: 'fold' }, handNo: h.handNo, seq: e.log.length })
    }
    const before = t
    t = run(t, 'c', { type: 'leave' })
    const left = toSave(before, t, 5, 'c')!.p_money!
    const c = t.seats.find((s) => s.playerId === 'c')!
    expect(left.players).toEqual([{ player_id: 'c', final_stack: c.cashedOut }])

    const ended = run(t, 'a', { type: 'end_session' })
    const m = toSave(t, ended, 6, 'a')!.p_money!
    const paid = new Map<string, number>()
    for (const x of m.transfers!) {
      paid.set(x.from, (paid.get(x.from) ?? 0) - x.amount)
      paid.set(x.to, (paid.get(x.to) ?? 0) + x.amount)
    }
    for (const s of ended.seats) expect(paid.get(s.playerId) ?? 0).toBe(s.cashedOut - s.boughtIn)
  })
})
