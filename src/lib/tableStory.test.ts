import { describe, expect, it } from 'vitest'
import { shuffledDeck } from '../../supabase/functions/_shared/poker/cards.ts'
import { act, type HandState, legalActions, startHand } from '../../supabase/functions/_shared/poker/engine.ts'
import { publicHand } from '../../supabase/functions/_shared/poker/table.ts'
import { deal, play, seededRandom } from '../../supabase/functions/_shared/poker/testing.ts'
import { beats, pendingEntry, sceneAt, withPending } from './tableStory'

const view = (engine: HandState, handNo = 1) =>
  publicHand({ id: 'h', handNo, engine, clock: null, graceUsed: [], finished: engine.phase === 'complete', revealed: {}, side: [], games: { nit: false, sevenTwo: false, nitStake: 50, sevenTwoStake: 50 } })

const kinds = (hand: ReturnType<typeof view>) =>
  beats(hand).map((b) => (b.kind === 'log' ? `${b.entry.playerId}:${b.entry.type}` : b.kind === 'board' ? `board:${b.street}` : b.kind))

/** The scene after every beat should agree with the engine */
function expectSceneMatches(engine: HandState) {
  const hand = view(engine)
  const scene = sceneAt(hand, beats(hand).length)
  for (const p of engine.players) {
    expect(scene.players[p.id].stack, p.id).toBe(p.stack)
    if (engine.phase !== 'complete') expect(scene.players[p.id].streetBet, p.id).toBe(p.streetBet)
    expect(scene.players[p.id].folded).toBe(p.folded)
  }
  const bets = engine.players.reduce((sum, p) => sum + p.streetBet, 0)
  expect(scene.pot).toBe(engine.phase === 'complete' ? 0 : hand.pot - bets)
  expect(scene.board).toEqual(engine.board)
}

describe('mini games in the story', () => {
  it('pays the mini games after the pot, taking only what came from the stack', () => {
    const s = play(deal({ a: 1000, b: 1000, c: 1000 }), [
      ['a', 'fold'],
      ['b', 'fold'],
    ])
    const hand = {
      ...view(s),
      side: [
        { type: 'seven_two' as const, winner: 'c', cards: ['7h', '2c'], payments: [
          { from: 'a', to: 'c', amount: 50, short: 0 },
          { from: 'b', to: 'c', amount: 50, short: 30 },
        ] },
      ],
    }
    expect(kinds(hand).slice(-2)).toEqual(['payout', 'side'])
    const before = sceneAt(hand, beats(hand).length - 1)
    const after = sceneAt(hand, beats(hand).length)
    expect(before.sidePaid).toBe(false)
    expect(after.sidePaid).toBe(true)
    expect(after.players.a.stack - before.players.a.stack).toBe(-50)
    expect(after.players.b.stack - before.players.b.stack).toBe(-20)
    expect(after.players.c.stack - before.players.c.stack).toBe(100)
  })

  it('a dice alone adds no beat', () => {
    const s = play(deal({ a: 1000, b: 1000 }), [['a', 'fold']])
    expect(kinds({ ...view(s), side: [{ type: 'dice', playerId: 'a' }] }).at(-1)).toBe('payout')
  })
})

describe('the story of a hand', () => {
  it('everyone folds: deal, blinds, fold, chips back, sweep, payout', () => {
    const s = play(deal({ a: 1000, b: 1000, c: 1000 }), [
      ['a', 'fold'],
      ['b', 'fold'],
    ])
    expect(kinds(view(s))).toEqual(['deal', 'b:post_sb', 'c:post_bb', 'a:fold', 'b:fold', 'c:return_uncalled', 'sweep', 'payout'])
    expectSceneMatches(s)
  })

  it('streets: bets sweep into the pot before the next cards', () => {
    let s = deal({ a: 1000, b: 1000 })
    s = play(s, [
      ['a', 'call'],
      ['b', 'check'],
    ])
    const hand = view(s)
    expect(kinds(hand)).toEqual(['deal', 'a:post_sb', 'b:post_bb', 'a:call', 'b:check', 'sweep', 'board:flop'])
    // just before the sweep, the bets are still in front of the players
    expect(sceneAt(hand, 5).players.a.streetBet).toBe(20)
    expect(sceneAt(hand, 5).pot).toBe(0)
    expect(sceneAt(hand, 5).board).toEqual([])
    expect(sceneAt(hand, 6).pot).toBe(40)
    expect(sceneAt(hand, 7).board).toHaveLength(3)
    expectSceneMatches(s)
  })

  it('all-in run-out: each street is its own beat, then showdown and payout', () => {
    const s = play(deal({ a: 500, b: 500 }, { holes: ['As Ah', 'Kd Kc'], board: '2h 7s 9d 3c 4h' }), [
      ['a', 500],
      ['b', 'call'],
    ])
    expect(kinds(view(s))).toEqual([
      'deal',
      'a:post_sb',
      'b:post_bb',
      'a:raise',
      'b:call',
      'sweep',
      'board:flop',
      'board:turn',
      'board:river',
      'showdown',
      'payout',
    ])
    const runout = beats(view(s)).filter((b) => b.kind === 'board')
    expect(runout.every((b) => b.kind === 'board' && b.runout)).toBe(true)
    const hand = view(s)
    const before = sceneAt(hand, beats(hand).length - 1)
    expect(before.showdown).toBe(true)
    expect(before.players.a.showCards).toBe(true)
    expect(before.players.a.stack).toBe(0)
    expect(before.pot).toBe(1000)
    expectSceneMatches(s)
  })

  it('labels the last action on each plate until the street ends', () => {
    const s = play(deal({ a: 1000, b: 1000, c: 1000 }), [
      ['a', 60],
      ['b', 'call'],
    ])
    const scene = sceneAt(view(s), beats(view(s)).length)
    expect(scene.players.a.lastAction).toEqual({ label: 'Raise to 60', tone: 'bet' })
    expect(scene.players.b.lastAction).toEqual({ label: 'Call 50', tone: 'call' })
    expect(scene.players.c.lastAction).toEqual({ label: 'BB 20', tone: 'blind' })
  })
})

describe('the story only grows', () => {
  it('each update starts with the beats already shown, and the end always matches the engine', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const rand = seededRandom(seed)
      const n = 2 + rand(5)
      let s = startHand(
        { smallBlind: 10, bigBlind: 20 },
        Array.from({ length: n }, (_, i) => ({ id: `p${i}`, stack: 50 + rand(2000) })),
        rand(n),
        shuffledDeck(rand),
      )
      let previous = kinds(view(s))
      expectSceneMatches(s)
      while (s.phase !== 'complete') {
        const legal = legalActions(s)!
        const options = [{ type: 'fold' as const }, legal.canCheck ? { type: 'check' as const } : { type: 'call' as const }]
        if (legal.canBet) options.push({ type: 'bet', to: legal.minBetTo + rand(legal.maxBetTo - legal.minBetTo + 1) } as never)
        s = act(s, legal.playerId, options[rand(options.length)])
        const next = kinds(view(s))
        expect(next.slice(0, previous.length), `seed ${seed}`).toEqual(previous)
        previous = next
        expectSceneMatches(s)
      }
    }
  })
})

describe('your own action shows straight away', () => {
  it('adds the pending action until the server has it', () => {
    const s = deal({ a: 1000, b: 1000, c: 1000 })
    const hand = view(s)
    const entry = pendingEntry(hand, { type: 'bet', to: 80 })!
    expect(entry).toMatchObject({ playerId: 'a', type: 'raise', amount: 80, to: 80 })
    const pending = { handNo: 1, seq: hand.log.length, entry }
    const shown = withPending(hand, pending)
    expect(shown.log.at(-1)).toBe(entry)
    expect(shown.legal).toBeNull()
    expect(sceneAt(shown, beats(shown).length).players.a.lastAction?.label).toBe('Raise to 80')

    // the server's version arrives with the action in it: the pending copy is dropped
    const confirmed = view(act(s, 'a', { type: 'bet', to: 80 }))
    expect(withPending(confirmed, pending)).toBe(confirmed)
  })

  it('calling everything is shown as all-in', () => {
    const s = play(deal({ a: 1000, b: 1000, c: 100 }, { button: 2 }), [['c', 'call']])
    // a (sb) raises all-in, b folds, c has 80 left facing 980 more
    const t = play(s, [
      ['a', 1000],
      ['b', 'fold'],
    ])
    const entry = pendingEntry(view(t), { type: 'call' })!
    expect(entry).toMatchObject({ playerId: 'c', type: 'call', amount: 80, allIn: true })
  })
})
