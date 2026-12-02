/**
 * Random-game stress tests: thousands of hands with random stacks, blinds and actions.
 * Every hand is checked against rules that must always hold, and every payout against
 * an independent calculation. Seeded, so a failure prints a seed that replays it exactly.
 */
import { describe, expect, it } from 'vitest'
import { type RandomInt, shuffledDeck } from './cards.ts'
import { type Action, act, type HandState, legalActions, PokerError, startHand } from './engine.ts'
import { evaluate } from './evaluate.ts'
import { seededRandom } from './testing.ts'

const BLINDS = [
  { smallBlind: 10, bigBlind: 20 },
  { smallBlind: 5, bigBlind: 10 },
  { smallBlind: 1, bigBlind: 2 },
  { smallBlind: 1, bigBlind: 3 },
  { smallBlind: 25, bigBlind: 50 },
  { smallBlind: 10, bigBlind: 10 },
]

function randomStack(r: RandomInt, bb: number): number {
  const kind = r(10)
  if (kind < 3) return 1 + r(bb * 3) // tiny: often can't cover the blinds
  if (kind < 7) return bb * 5 + r(bb * 45)
  return bb * 50 + r(bb * 250)
}

/** A random legal action, biased towards the interesting ones (all-ins, min raises) */
function randomAction(r: RandomInt, state: HandState): Action {
  const legal = legalActions(state)!
  const roll = r(100)
  if (legal.canBet && roll < 12) return { type: 'bet', to: legal.maxBetTo }
  if (legal.canBet && roll < 22) return { type: 'bet', to: legal.minBetTo }
  if (legal.canBet && roll < 35) return { type: 'bet', to: legal.minBetTo + r(legal.maxBetTo - legal.minBetTo + 1) }
  if (roll < 40) return { type: 'timeout' }
  if (roll < 52 && legal.toCall > 0) return { type: 'fold' }
  if (roll < 54) return { type: 'fold' } // occasionally fold even when checking is free
  return legal.canCheck ? { type: 'check' } : { type: 'call' }
}

/** Sum of stacks plus chips bet this hand */
const chips = (s: HandState) => s.players.reduce((sum, p) => sum + p.stack + (s.phase === 'complete' ? 0 : p.totalBet), 0)

function checkWhileRunning(s: HandState, start: number) {
  expect(chips(s)).toBe(start)
  for (const p of s.players) {
    expect(p.stack).toBeGreaterThanOrEqual(0)
    expect(p.streetBet).toBeGreaterThanOrEqual(0)
    expect(p.streetBet).toBeLessThanOrEqual(p.totalBet)
    // while playing, all-in means no chips behind (once complete it records "went all-in this hand")
    if (s.phase !== 'complete') expect(p.allIn).toBe(p.stack === 0)
  }
  if (s.phase !== 'complete') {
    const p = s.players[s.toAct!]
    expect(p.folded).toBe(false)
    expect(p.allIn).toBe(false)
    const legal = legalActions(s)!
    expect(legal.toCall).toBe(s.currentBet - p.streetBet)
    if (legal.canBet) {
      expect(legal.maxBetTo).toBe(p.streetBet + p.stack)
      expect(legal.minBetTo).toBeLessThanOrEqual(legal.maxBetTo)
      expect(legal.minBetTo).toBeGreaterThan(s.currentBet)
    }
  }
}

/**
 * Independent payout calculation: walk up one chip-level at a time.
 * Each level's chips are shared (as fractions) between the best eligible hands.
 * The engine splits whole pots and hands out odd chips, so it may differ by at most 1 chip per pot.
 */
function referencePayouts(s: HandState): Record<string, number> {
  const contributed = Object.fromEntries(s.players.map((p) => [p.id, p.totalBet]))
  const live = s.players.filter((p) => !p.folded)
  const score = Object.fromEntries(
    live.map((p) => [p.id, live.length === 1 ? 0 : evaluate([...p.hole, ...s.board]).score]),
  )
  const out: Record<string, number> = Object.fromEntries(s.players.map((p) => [p.id, 0]))
  const levels = [...new Set(Object.values(contributed))].filter((x) => x > 0).sort((a, b) => a - b)
  let prev = 0
  let carry = 0
  for (const level of levels) {
    let amount = carry
    for (const p of s.players) amount += Math.min(contributed[p.id], level) - Math.min(contributed[p.id], prev)
    prev = level
    const eligible = live.filter((p) => contributed[p.id] >= level)
    if (eligible.length === 0) {
      carry = amount
      continue
    }
    carry = 0
    const best = Math.max(...eligible.map((p) => score[p.id]))
    const winners = eligible.filter((p) => score[p.id] === best)
    for (const w of winners) out[w.id] += amount / winners.length
  }
  // chips above every live player (only possible for a folder) belong to the top live level's winners
  if (carry > 0) throw new Error('reference: unclaimed chips')
  return out
}

function checkFinished(s: HandState, start: number, startStacks: Record<string, number>) {
  expect(s.phase).toBe('complete')
  expect(s.toAct).toBeNull()
  const r = s.result!
  const end = s.players.reduce((sum, p) => sum + p.stack, 0)
  expect(end).toBe(start)

  // every chip bet is paid out, to someone still in the hand
  const bet = s.players.reduce((sum, p) => sum + p.totalBet, 0)
  const paid = Object.values(r.payouts).reduce((a, b) => a + b, 0)
  expect(paid).toBe(bet)
  for (const p of s.players) {
    if (p.folded) expect(r.payouts[p.id]).toBeUndefined()
    expect(p.stack).toBe(startStacks[p.id] - p.totalBet + (r.payouts[p.id] ?? 0))
    // you can never win more from someone than you put in yourself
    const maxWin = s.players.reduce((sum, q) => sum + Math.min(q.totalBet, p.totalBet), 0)
    expect(r.payouts[p.id] ?? 0).toBeLessThanOrEqual(maxWin)
  }

  // nobody's bet is left unmatched: the top contributor is matched by someone
  const sorted = s.players.map((p) => p.totalBet).sort((a, b) => b - a)
  expect(sorted[0]).toBe(sorted[1])

  // each pot goes to the best hand among the players who can win it
  const live = s.players.filter((p) => !p.folded)
  if (live.length > 1) {
    expect(r.uncontested).toBe(false)
    expect(s.board).toHaveLength(5)
    for (const pot of r.pots) {
      const scores = pot.eligible.map((id) => r.shown[id].score)
      for (const w of pot.winners) expect(r.shown[w].score).toBe(Math.max(...scores))
      for (const id of pot.eligible) if (!pot.winners.includes(id)) expect(r.shown[id].score).toBeLessThan(Math.max(...scores))
      const shares = Object.values(pot.shares)
      expect(shares.reduce((a, b) => a + b, 0)).toBe(pot.amount)
      expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(1)
    }
  } else {
    expect(r.uncontested).toBe(true)
    expect(r.shown).toEqual({})
  }

  // matches the independent calculation (within the odd chips)
  const ref = referencePayouts(s)
  for (const p of s.players) {
    expect(Math.abs((r.payouts[p.id] ?? 0) - ref[p.id])).toBeLessThanOrEqual(r.pots.length)
  }

  // no card appears twice anywhere
  const all = [...s.players.flatMap((p) => p.hole), ...s.board, ...s.burned, ...s.deck]
  expect(new Set(all).size).toBe(52)
  expect(all).toHaveLength(52)
}

function playRandomHand(seed: number) {
  const r = seededRandom(seed)
  const blinds = BLINDS[r(BLINDS.length)]
  const n = 2 + r(8)
  const seats = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, stack: randomStack(r, blinds.bigBlind) }))
  const startStacks = Object.fromEntries(seats.map((s) => [s.id, s.stack]))
  const start = seats.reduce((sum, s) => sum + s.stack, 0)
  let s = startHand(blinds, seats, r(n), shuffledDeck(r))
  checkWhileRunning(s, start)
  let steps = 0
  while (s.phase !== 'complete') {
    const id = s.players[s.toAct!].id
    s = act(s, id, randomAction(r, s))
    checkWhileRunning(s, start)
    if (++steps > 500) throw new Error('hand never ended')
  }
  checkFinished(s, start, startStacks)
  return s
}

describe('random hands', () => {
  it('20,000 random hands keep every rule and pay out correctly', () => {
    const stats = { showdown: 0, multiPot: 0, split: 0, uncontested: 0 }
    for (let seed = 1; seed <= 20_000; seed++) {
      let s: HandState
      try {
        s = playRandomHand(seed)
      } catch (e) {
        throw new Error(`Seed ${seed} failed: ${(e as Error).message}`)
      }
      const r = s.result!
      if (r.uncontested) stats.uncontested++
      else stats.showdown++
      if (r.pots.length > 1) stats.multiPot++
      if (r.pots.some((p) => p.winners.length > 1)) stats.split++
    }
    // make sure the random games actually reached the tricky situations
    expect(stats.showdown).toBeGreaterThan(3000)
    expect(stats.multiPot).toBeGreaterThan(1000)
    expect(stats.split).toBeGreaterThan(200)
    expect(stats.uncontested).toBeGreaterThan(3000)
  }, 300_000)
})

describe('random illegal actions', () => {
  it('act() accepts exactly what legalActions() says is allowed, and a rejection changes nothing', () => {
    for (let seed = 1; seed <= 3_000; seed++) {
      const r = seededRandom(seed * 7919)
      const blinds = BLINDS[r(BLINDS.length)]
      const n = 2 + r(8)
      const seats = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, stack: randomStack(r, blinds.bigBlind) }))
      let s = startHand(blinds, seats, r(n), shuffledDeck(r))
      let steps = 0
      while (s.phase !== 'complete') {
        const legal = legalActions(s)!
        // pick any action at all, with amounts around the edges of what's allowed
        const edges = [0, 1, s.currentBet, legal.minBetTo - 1, legal.minBetTo, legal.maxBetTo, legal.maxBetTo + 1, r(5000)]
        const choices: Action[] = [
          { type: 'fold' },
          { type: 'check' },
          { type: 'call' },
          { type: 'timeout' },
          ...edges.map((to) => ({ type: 'bet' as const, to })),
        ]
        const action = choices[r(choices.length)]
        const shouldWork =
          action.type === 'fold' ||
          action.type === 'timeout' ||
          (action.type === 'check' && legal.canCheck) ||
          (action.type === 'call' && legal.toCall > 0) ||
          (action.type === 'bet' && legal.canBet && action.to >= legal.minBetTo && action.to <= legal.maxBetTo)

        // someone other than the player to act is always refused
        const other = s.players.find((_, i) => i !== s.toAct)!
        expect(() => act(s, other.id, { type: 'fold' })).toThrow(PokerError)

        const before = JSON.stringify(s)
        let next: HandState | null = null
        try {
          next = act(s, legal.playerId, action)
        } catch (e) {
          if (!(e instanceof PokerError)) throw e
        }
        if (shouldWork !== (next !== null)) {
          throw new Error(`Seed ${seed}: ${JSON.stringify(action)} should ${shouldWork ? 'work' : 'fail'}; legal ${JSON.stringify(legal)}`)
        }
        expect(JSON.stringify(s)).toBe(before)
        if (next) s = next
        if (++steps > 2000) throw new Error('hand never ended')
      }
    }
  }, 300_000)
})

describe('whole sessions', () => {
  it('chips are conserved across 300 sessions of up to 60 hands, with players busting out', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = seededRandom(seed * 104729)
      const blinds = BLINDS[r(BLINDS.length)]
      let seats = Array.from({ length: 2 + r(8) }, (_, i) => ({ id: `p${i}`, stack: randomStack(r, blinds.bigBlind) }))
      const total = seats.reduce((sum, s) => sum + s.stack, 0)
      let button = 0
      for (let hand = 0; hand < 60 && seats.length >= 2; hand++) {
        let s = startHand(blinds, seats, button % seats.length, shuffledDeck(r))
        while (s.phase !== 'complete') s = act(s, s.players[s.toAct!].id, randomAction(r, s))
        const buttonId = seats[button % seats.length].id
        // busted players leave; button moves to the next player still in
        const after = s.players.map((p) => ({ id: p.id, stack: p.stack }))
        seats = after.filter((p) => p.stack > 0)
        const oldIndex = after.findIndex((p) => p.id === buttonId)
        const next = after.slice(oldIndex + 1).concat(after.slice(0, oldIndex + 1)).find((p) => p.stack > 0)
        button = next ? seats.findIndex((p) => p.id === next.id) : 0
        expect(after.reduce((sum, p) => sum + p.stack, 0)).toBe(total)
      }
    }
  }, 300_000)
})
