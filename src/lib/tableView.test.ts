import { describe, expect, it } from 'vitest'
import { betPosition, cardFace, clampBet, betBox, clockInfo, DEALER_BUTTON_SIZE, dealerPosition, handLog, mmss, presets, seatPositions } from './tableView'

describe('seat positions', () => {
  it('puts the viewer at the bottom centre and goes clockwise (left, then top)', () => {
    const [me, left, top, right] = seatPositions(4, true)
    expect(me).toEqual({ x: 640, y: 600 })
    expect(left.x).toBeLessThan(400)
    expect(top.y).toBeLessThan(200)
    expect(right.x).toBeGreaterThan(880)
  })

  it('leaves the bottom free for watchers', () => {
    const spots = seatPositions(3, false)
    expect(spots.every((p) => p.y < 600)).toBe(true)
  })

  it('nine plates (214px wide) never overlap', () => {
    const spots = seatPositions(9, true)
    for (const a of spots) {
      for (const b of spots) {
        if (a === b) continue
        expect(Math.abs(a.x - b.x) >= 214 || Math.abs(a.y - b.y) >= 76).toBe(true)
      }
    }
  })

  it('bets and the dealer button never cover a plate, anyone\'s cards, the board or another bet (2-9 players, seated or watching)', () => {
    type Box = [number, number, number, number]
    const overlap = (a: Box, b: Box) => !(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1])
    for (let n = 2; n <= 9; n++) {
      for (const seated of [true, false]) {
        const spots = seatPositions(n, seated)
        const obstacles: [string, Box][] = [['board', [434, 236, 846, 342]]]
        if (seated) obstacles.push(['my cards', [559, 466, 721, 584]])
        spots.forEach((p, i) => {
          obstacles.push([`plate ${i}`, [p.x - 107, p.y - 38, p.x + 107, p.y + 38]])
          if (!seated || i > 0) obstacles.push([`cards ${i}`, [p.x - 97, p.y - 90, p.x + 5, p.y - 20]])
        })
        const chips: Box[] = []
        spots.forEach((p, i) => {
          const bet = betPosition(p, seated && i === 0)
          const chip: Box = betBox(bet)
          for (const [name, box] of obstacles) expect(overlap(chip, box), `${n} players, seat ${i} bet hits ${name}`).toBe(false)
          for (const other of chips) expect(overlap(chip, other), `${n} players, seat ${i} bet hits another bet`).toBe(false)
          chips.push(chip)
        })
        // the dealer button keeps at least 4px clear of all of the above and every bet
        spots.forEach((_, i) => {
          const c = dealerPosition(spots, i, seated)
          const r = DEALER_BUTTON_SIZE / 2 + 4
          const d: Box = [c.x - r, c.y - r, c.x + r, c.y + r]
          for (const [name, box] of obstacles) expect(overlap(d, box), `${n} players, seat ${i} dealer button hits ${name}`).toBe(false)
          for (const chip of chips) expect(overlap(d, chip), `${n} players, seat ${i} dealer button hits a bet`).toBe(false)
        })
      }
    }
  })
})

describe('cards', () => {
  it('shows ten as 10, with suit symbols and colours', () => {
    expect(cardFace('Td')).toEqual({ rank: '10', suit: '♦', red: true, label: '10 of diamonds' })
    expect(cardFace('As')).toEqual({ rank: 'A', suit: '♠', red: false, label: 'Ace of spades' })
  })
})

describe('bet presets', () => {
  const legal = { playerId: 'a', canFold: true, canCheck: false, toCall: 40, callAmount: 40, canBet: true, minBetTo: 100, maxBetTo: 1960 }

  it('a pot raise is call plus the pot after calling', () => {
    // pot 140 (blinds 30 + a raise to 60 + a call 50), facing 60 having put in 20
    const p = presets({ pot: 140, currentBet: 60, legal, blinds: { smallBlind: 10, bigBlind: 20 } })
    expect(p.map((x) => x.label)).toEqual(['⅓ Pot', '½ Pot', '¾ Pot', 'Pot', 'All-in'])
    expect(p[3].to).toBe(60 + 180)
    expect(p[4].to).toBe(1960)
  })

  it('never goes below the minimum raise or above all-in', () => {
    const p = presets({ pot: 30, currentBet: 20, legal: { ...legal, maxBetTo: 150 }, blinds: { smallBlind: 10, bigBlind: 20 } })
    expect(p[0].to).toBe(100)
    expect(Math.max(...p.map((x) => x.to))).toBe(150)
  })

  it('none when raising is closed', () => {
    expect(presets({ pot: 30, currentBet: 20, legal: { ...legal, canBet: false }, blinds: { smallBlind: 10, bigBlind: 20 } })).toEqual([])
  })

  it('clamps typed amounts', () => {
    expect(clampBet(5, legal)).toBe(100)
    expect(clampBet(99999, legal)).toBe(1960)
  })
})

describe('the clock', () => {
  const clock = { playerId: 'a', seq: 2, phase: 'turn' as const, turnEndsAt: 30_000, deadline: 30_000 }
  it('turns amber at 10s and red at 5s', () => {
    expect(clockInfo(clock, 0, 30)).toMatchObject({ secondsLeft: 30, level: 'ok', fraction: 1 })
    expect(clockInfo(clock, 20_500, 30)!.level).toBe('amber')
    expect(clockInfo(clock, 25_500, 30)!.level).toBe('red')
    expect(clockInfo(clock, 40_000, 30)).toMatchObject({ secondsLeft: 0, fraction: 0 })
  })
  it('time bank shows as amber', () => {
    const bank = { ...clock, phase: 'bank' as const, deadline: 90_000 }
    expect(clockInfo(bank, 40_000, 30)).toMatchObject({ phase: 'bank', secondsLeft: 50, level: 'amber' })
  })
  it('formats minutes and seconds', () => {
    expect(mmss(42)).toBe('0:42')
    expect(mmss(60)).toBe('1:00')
  })
})

describe('hand log', () => {
  it('adds street headings and the result', () => {
    const hand = {
      board: ['Qh', 'Js', '4d', '2c', '9s'],
      log: [
        { street: 'preflop', playerId: 'a', type: 'post_sb', amount: 10, to: 10 },
        { street: 'preflop', playerId: 'b', type: 'post_bb', amount: 20, to: 20 },
        { street: 'preflop', playerId: 'a', type: 'raise', amount: 1990, to: 2000, allIn: true },
        { street: 'preflop', playerId: 'b', type: 'call', amount: 1980, to: 2000, allIn: true },
      ],
      players: [
        { id: 'a', hole: ['As', 'Ah'] },
        { id: 'b', hole: ['Kd', 'Kc'] },
      ],
      result: { uncontested: false, pots: [], payouts: { a: 4000 }, shown: { a: { name: 'Pair of Aces' }, b: { name: 'Pair of Kings' } } },
    } as never
    const lines = handLog(hand, (id) => id.toUpperCase(), String).map((l) => l.text + (l.amount ? ` ${l.amount}` : ''))
    expect(lines).toEqual([
      'A posts small blind 10',
      'B posts big blind 20',
      'A raises all-in to 2000',
      'B calls (all-in) 1980',
      'Flop  Q♥ J♠ 4♦',
      'Turn  2♣',
      'River  9♠',
      'A shows A♠ A♥: Pair of Aces',
      'B shows K♦ K♣: Pair of Kings',
      'A wins 4000',
    ])
  })

  it('adds cards shown by choice after the hand', () => {
    const hand = {
      board: [],
      log: [
        { street: 'preflop', playerId: 'a', type: 'post_sb', amount: 10, to: 10 },
        { street: 'preflop', playerId: 'b', type: 'post_bb', amount: 20, to: 20 },
        { street: 'preflop', playerId: 'a', type: 'fold', amount: 0 },
        { street: 'preflop', playerId: 'b', type: 'return_uncalled', amount: 10 },
      ],
      players: [
        { id: 'a', hole: null },
        { id: 'b', hole: null },
      ],
      result: { uncontested: true, pots: [], payouts: { b: 20 }, shown: {} },
      revealed: { b: [null, 'Kc'], a: ['7d', '2c'] },
    } as never
    const lines = handLog(hand, (id) => id.toUpperCase(), String).map((l) => l.text + (l.amount ? ` ${l.amount}` : ''))
    expect(lines.slice(-3)).toEqual(['B wins 20', 'B shows K♣', 'A shows 7♦ 2♣'])
  })
})
