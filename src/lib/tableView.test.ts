import { describe, expect, it } from 'vitest'
import {
  betPosition, cardFace, clampBet, betBox, clockInfo, DEALER_BUTTON_SIZE, dealerPosition, diceRow, dieAtPlate, dieSlot, DIE_SIZE, durationText, handLog, mmss,
  miniGamePayouts, miniGameTotals, namesText, nitView, payoutText, presets, seatPositions, sideAnnouncements, sidePaidOut, sidePayments, signed,
  standings, taken,
} from './tableView'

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

describe('mini games in the log and on the table', () => {
  const sevenTwo = {
    type: 'seven_two' as const,
    winner: 'a',
    cards: ['7h', '2c'],
    payments: [
      { from: 'b', to: 'a', amount: 50, short: 0 },
      { from: 'c', to: 'a', amount: 50, short: 20 },
    ],
  }

  it('logs dice won, bounties and anything added to a buy-in', () => {
    const hand = {
      board: [],
      log: [],
      players: [],
      result: null,
      side: [{ type: 'dice', playerId: 'a' }, sevenTwo],
    } as never
    const lines = handLog(hand, (id) => id.toUpperCase(), String).map((l) => l.text + (l.amount ? ` ${l.amount}` : ''))
    expect(lines).toEqual(['A wins a dice', '7-2 game  A wins with 7♥ 2♣', 'B pays A 50', 'C pays A 50', "20 of it added to C's buy-in"])
  })

  it('announces what was paid, skipping dice', () => {
    const lost = { type: 'nit_lost' as const, loser: 'b', players: ['a', 'b'], dice: ['a'], payments: [{ from: 'b', to: 'a', amount: 50, short: 0 }] }
    expect(sideAnnouncements([{ type: 'dice', playerId: 'a' }, sevenTwo, lost], (id) => id.toUpperCase(), (n) => `${n}p`)).toEqual([
      { title: '7-2! A wins with 7♥ 2♣', detail: 'Everyone in the hand pays them 50p. C was 20p short: added to their buy-in.' },
      { title: 'Dice game over: B loses', detail: 'B pays everyone else 50p.' },
    ])
  })

  it("adds up a payer's shortfall into one line", () => {
    const lost = {
      type: 'nit_lost' as const,
      loser: 'b',
      players: ['a', 'b', 'c', 'd'],
      dice: ['a', 'c', 'd'],
      payments: ['a', 'c', 'd'].map((to) => ({ from: 'b', to, amount: 50, short: to === 'a' ? 20 : 50 })),
    }
    expect(sideAnnouncements([lost], (id) => id.toUpperCase(), (n) => `${n}p`)[0].detail).toBe(
      'B pays everyone else 50p. B was 120p short: added to their buy-in.',
    )
    expect(sidePaidOut([lost])).toEqual(new Map([['b', 150]]))
    expect(sidePayments([{ type: 'dice', playerId: 'a' }, lost])).toHaveLength(3)
  })

  it('shows dice won this hand only once the pot has been paid, and a finished round until the next hand', () => {
    const table = { nit_game: true, nit_round: { players: ['a', 'b', 'c'], dice: ['a', 'b'] } }
    const hand = { side: [{ type: 'dice' as const, playerId: 'b' }] }
    expect(nitView(table, hand, false, 3)).toEqual({ count: 2, holders: ['a'] })
    expect(nitView(table, hand, true, 3)).toEqual({ count: 2, holders: ['a', 'b'] })

    const ended = { nit_game: true, nit_round: null }
    const lostHand = {
      side: [
        { type: 'dice' as const, playerId: 'b' },
        { type: 'nit_lost' as const, loser: 'c', players: ['a', 'b', 'c'], dice: ['a', 'b'], payments: [] },
      ],
    }
    expect(nitView(ended, lostHand, false, 3)).toEqual({ count: 2, holders: ['a'] })
    expect(nitView(ended, lostHand, true, 3)).toEqual({ count: 2, holders: ['a', 'b'] })
    // between rounds: dice for the players ready to play
    expect(nitView(ended, { side: [] }, true, 4)).toEqual({ count: 3, holders: [] })
    expect(nitView({ nit_game: false, nit_round: null }, null, false, 4)).toBeNull()
  })

  it('lays the dice in a row, and on the corner of a plate', () => {
    expect([0, 1, 2].map((i) => dieSlot(i, 3, { x: 640, y: 96 }).x)).toEqual([610, 640, 670])
    expect(dieAtPlate({ x: 100, y: 200 })).toEqual({ x: 188, y: 218 })
  })

  it('keeps the dice clear of plates, cards, bets, the board and the dealer button, for 2 to 9 players', () => {
    for (let n = 2; n <= 9; n++) {
      for (const seated of [true, false]) {
        const spots = seatPositions(n, seated)
        const row = diceRow(n - 1, spots, seated)
        const blocked = taken(spots, seated)
        spots.forEach((_, i) => {
          const d = dealerPosition(spots, i, seated)
          blocked.push([d.x - 13, d.y - 13, d.x + 13, d.y + 13])
        })
        for (let i = 0; i < n - 1; i++) {
          const d = dieSlot(i, n - 1, row)
          const box = [d.x - DIE_SIZE / 2, d.y - DIE_SIZE / 2, d.x + DIE_SIZE / 2, d.y + DIE_SIZE / 2]
          for (const b of blocked) {
            const apart = box[2] <= b[0] || b[2] <= box[0] || box[3] <= b[1] || b[3] <= box[1]
            expect(apart, `${n} players${seated ? '' : ' (watching)'}, dice ${i}`).toBe(true)
          }
        }
        // where it can, the row sits along the top rail
        if (n <= 7) expect(row.y, `${n} players`).toBe(96)
      }
    }
  })

})

describe('mini game history', () => {
  const up = (id: string) => id.toUpperCase()
  const pence = (n: number) => `${n}p`
  const sevenTwo = {
    type: 'seven_two' as const,
    winner: 'a',
    cards: ['7h', '2c'],
    payments: [
      { from: 'b', to: 'a', amount: 50, short: 0 },
      { from: 'c', to: 'a', amount: 50, short: 0 },
    ],
  }
  const lost = {
    type: 'nit_lost' as const,
    loser: 'c',
    players: ['a', 'b', 'c'],
    dice: ['a', 'b'],
    payments: ['a', 'b'].map((to) => ({ from: 'c', to, amount: 25, short: 0 })),
  }
  const hands = [
    { handNo: 3, side: [{ type: 'dice' as const, playerId: 'b' }] },
    { handNo: 2, side: [sevenTwo] },
    { handNo: 7, side: [{ type: 'dice' as const, playerId: 'a' }, lost] },
    { handNo: 5, side: [] },
  ]

  it('lists every payout, newest first, skipping dice won', () => {
    const payouts = miniGamePayouts(hands)
    expect(payouts.map((p) => [p.handNo, p.game, p.player, p.each])).toEqual([
      [7, 'dice', 'c', 25],
      [2, 'seven_two', 'a', 50],
    ])
    expect(payouts[1].cards).toEqual(['7h', '2c'])
  })

  it('adds up who is up and down, biggest winner first', () => {
    expect(miniGameTotals(miniGamePayouts(hands))).toEqual([
      { playerId: 'a', paid: 0, received: 125, net: 125 },
      { playerId: 'b', paid: 50, received: 25, net: -25 },
      { playerId: 'c', paid: 100, received: 0, net: -100 },
    ])
    expect(miniGameTotals([])).toEqual([])
  })

  it('says who paid whom', () => {
    const [dice, seven] = miniGamePayouts(hands)
    expect(payoutText(seven, up, pence)).toBe('B and C paid A 50p each')
    expect(payoutText(dice, up, pence)).toBe('C paid A and B 25p each')
    const headsUp = miniGamePayouts([{ handNo: 1, side: [{ ...sevenTwo, payments: [sevenTwo.payments[0]] }] }])[0]
    expect(payoutText(headsUp, up, pence)).toBe('B paid A 50p')
    expect(namesText(['a', 'b', 'c'], up)).toBe('A, B and C')
  })
})

describe('the session', () => {
  it('times the session', () => {
    expect(durationText(0)).toBe('0:00')
    expect(durationText(125)).toBe('2:05')
    expect(durationText(3725)).toBe('1:02:05')
  })

  it('ranks players by how much they are up, counting chips in the pot and what they left with', () => {
    const seat = (player_id: string, x: Partial<{ status: string; stack: number; bought_in: number; cashed_out: number; pending_top_up: number }>) => ({
      player_id,
      status: 'active',
      stack: 0,
      bought_in: 2000,
      cashed_out: 0,
      pending_top_up: 0,
      ...x,
    })
    const rows = standings(
      [
        seat('a', { stack: 1500 }),
        seat('b', { stack: 2400, pending_top_up: 500, bought_in: 2500 }),
        seat('c', { status: 'left', stack: 0, cashed_out: 2600 }),
        seat('w', { bought_in: 0 }), // never bought in: not listed
      ],
      { finished: false, players: [{ id: 'a', totalBet: 200 }] } as never,
    )
    expect(rows).toEqual([
      { playerId: 'c', boughtIn: 2000, holding: 2600, net: 600, left: true },
      { playerId: 'b', boughtIn: 2500, holding: 2900, net: 400, left: false },
      { playerId: 'a', boughtIn: 2000, holding: 1700, net: -300, left: false },
    ])
    expect([600, -300, 0].map((n) => signed(n, String))).toEqual(['+600', '−300', '0'])
  })
})
