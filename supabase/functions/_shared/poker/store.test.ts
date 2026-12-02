import { describe, expect, it } from 'vitest'
import { fromLoaded, type Loaded, seatRow, tableRow, toSave } from './store.ts'
import { apply, type Command, newTable, STANDARD_SETTINGS, type Table } from './table.ts'
import { seededRandom } from './testing.ts'

const NOW = Date.parse('2026-12-02T20:00:00Z')
let ids = 0
const ctx = (now = NOW) => ({ now, lastSeen: {}, newId: () => `hand-${++ids}`, randomInt: seededRandom(7) })
const run = (t: Table, player: string, c: Command, now = NOW) => apply(t, player, c, ctx(now))

function twoSeated() {
  let t = newTable('t1', 'a', { mode: 'casual', ...STANDARD_SETTINGS })
  t = run(t, 'a', { type: 'sit', buyIn: 2000 })
  t = run(t, 'b', { type: 'sit', buyIn: 2000 }) // deals hand 1
  return t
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
})

describe('saving', () => {
  it('writes nothing when nothing changed', () => {
    const t = twoSeated()
    expect(toSave(t, run(t, 'a', { type: 'tick' }), 3, 'a')).toBeNull()
  })

  it('writes only the seats that changed, with the version it loaded', () => {
    const t = twoSeated()
    const after = run(t, 'a', { type: 'sit_out_next_bb', on: true })
    const save = toSave(t, after, 3, 'a')!
    expect(save.p_version).toBe(3)
    expect(save.p_seats.map((s) => s.player_id)).toEqual(['a'])
    expect(save.p_hands).toEqual([])
    expect(save.p_touch).toBe('a')
  })

  it('a new hand saves every log entry; an action saves just the new ones', () => {
    let t = newTable('t1', 'a', { mode: 'casual', ...STANDARD_SETTINGS })
    t = run(t, 'a', { type: 'sit', buyIn: 2000 })
    const dealt = run(t, 'b', { type: 'sit', buyIn: 2000 })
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
    expect(save.p_table.next_hand_at).toBe(new Date(NOW + 5000).toISOString())
  })
})
