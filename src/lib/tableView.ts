// Pure helpers for drawing the online table. No React, so they're unit tested.
import type { PublicHand } from '../../supabase/functions/_shared/poker/table.ts'

/** The table is drawn on a fixed 1280×800 stage, scaled to fit the window */
export const STAGE = { width: 1280, height: 800 }
/** Seats sit on this ellipse around the felt */
const RING = { cx: 640, cy: 372, rx: 452, ry: 228 }

export type Point = { x: number; y: number }

/**
 * Where each player's name plate goes (its centre), in seat order starting from the viewer.
 * Clockwise round the table, which on screen is bottom → left → top → right.
 * Watchers leave the bottom spot empty for the Sit down button.
 */
export function seatPositions(count: number, viewerSeated: boolean): Point[] {
  const slots = viewerSeated ? count : count + 1
  const first = viewerSeated ? 0 : 1
  return Array.from({ length: count }, (_, i) => {
    const angle = Math.PI / 2 + ((i + first) * 2 * Math.PI) / slots
    return { x: Math.round(RING.cx + RING.rx * Math.cos(angle)), y: Math.round(RING.cy + RING.ry * Math.sin(angle)) }
  })
}

/**
 * Where a player's bet sits, clear of every plate, everyone's cards and the board (checked in the tests
 * for 2 to 9 players). Seats at the top bet just below their plate, seats at the sides bet beside it,
 * seats at the bottom bet above it (away from the cards tucked behind its left side), and your own
 * bet sits to the left of your cards. A bet grows to the right as its amount gets longer (see betBox).
 */
export function betPosition(seat: Point, isViewer = false): Point {
  if (isViewer) return { x: seat.x - 150, y: seat.y - 80 }
  // along the top, a little lower: room for the dealer button beside the bet, clear of the plate
  if (seat.y < RING.cy - 80) return { x: seat.x, y: seat.y + (seat.y < RING.cy - 150 ? 57 : 52) }
  if (Math.abs(seat.y - RING.cy) <= 80) return { x: seat.x < RING.cx ? seat.x + 145 : seat.x - 175, y: seat.y }
  return seat.x < RING.cx ? { x: seat.x + 60, y: seat.y - 60 } : { x: seat.x - 160, y: seat.y - 50 }
}

export type Box = [left: number, top: number, right: number, bottom: number]
const overlaps = (a: Box, b: Box) => !(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1])

/**
 * The space a bet takes: BetChip starts 30px left of its point and grows right. 90px fits "£1,234.50"
 * (84px, measured in the browser), more than anyone can have when top-ups bring new money in.
 */
export function betBox(bet: Point): Box {
  return [bet.x - 30, bet.y - 10, bet.x + 60, bet.y + 10]
}

/** The dealer button is 26px round */
export const DEALER_BUTTON_SIZE = 26

/** Plates, everyone's cards, the board and every bet: what the dealer button must stay off */
export function taken(spots: Point[], viewerSeated: boolean): Box[] {
  const boxes: Box[] = [[434, 236, 846, 342]]
  spots.forEach((p, i) => {
    boxes.push([p.x - 107, p.y - 38, p.x + 107, p.y + 38])
    const mine = viewerSeated && i === 0
    // my cards fan above my plate; everyone else's are tucked behind the top left of theirs
    boxes.push(mine ? [p.x - 81, p.y - 134, p.x + 81, p.y - 16] : [p.x - 97, p.y - 90, p.x + 5, p.y - 20])
    boxes.push(betBox(betPosition(p, mine)))
  })
  return boxes
}

/**
 * Your dealer button: on the STACK written on the felt, between the T and the A, under the T's bar.
 * Measured in the browser (Inter 800, 48px, 0.18em tracking): T ends at 608, A starts at 613, letters
 * run from 405 to 439. Move this if that text moves or changes (TableView.tsx, "the table").
 */
const BETWEEN_T_AND_A: Point = { x: 610, y: 426 }

/**
 * Where the dealer button sits (its centre) for the player in `spots[i]`: on the felt in front of them.
 * Yours goes on the STACK on the felt, in front of your cards. Everyone else's goes beside their bet: towards the middle
 * if that's clear, else the other side, else above or below it. Checked for 2 to 9 players in the tests.
 */
export function dealerPosition(spots: Point[], i: number, viewerSeated: boolean): Point {
  const seat = spots[i]
  if (viewerSeated && i === 0) return BETWEEN_T_AND_A
  const bet = betPosition(seat)
  const [l, t, r, b] = betBox(bet)
  const gap = 10 + DEALER_BUTTON_SIZE / 2
  const inward = seat.x < RING.cx ? 1 : -1
  // beside the bet, towards the middle first, then the far side; nudged out or up/down if that's crowded
  const beside: Point[] = []
  for (const side of [inward, -inward]) {
    for (const [out, dy] of [[6, 0], [6, 10], [6, -10], [16, 10], [16, -10]]) {
      beside.push({ x: side > 0 ? r + gap + out : l - gap - out, y: bet.y + dy })
    }
  }
  const mid = (l + r) / 2
  // bets don't grow up or down, so above and below can sit closer
  const near = 6 + DEALER_BUTTON_SIZE / 2
  const candidates = [...beside, { x: mid, y: t - near }, { x: mid, y: b + near }]
  const blocked = taken(spots, viewerSeated)
  // with some space round it so it never looks squashed: 6px if there's room, at least 4px (the tests check)
  const clear = (space: number) => (c: Point) => {
    const half = DEALER_BUTTON_SIZE / 2 + space
    return !blocked.some((box) => overlaps([c.x - half, c.y - half, c.x + half, c.y + half], box))
  }
  return candidates.find(clear(6)) ?? candidates.find(clear(4)) ?? candidates[0]
}

const SUITS: Record<string, { symbol: string; name: string; red: boolean }> = {
  s: { symbol: '♠', name: 'spades', red: false },
  h: { symbol: '♥', name: 'hearts', red: true },
  d: { symbol: '♦', name: 'diamonds', red: true },
  c: { symbol: '♣', name: 'clubs', red: false },
}
const RANK_NAMES: Record<string, string> = { A: 'Ace', K: 'King', Q: 'Queen', J: 'Jack', T: '10' }

/** "Td" → { rank: "10", suit: "♦", red: true, label: "10 of diamonds" } */
export function cardFace(card: string) {
  const rank = card[0] === 'T' ? '10' : card[0]
  const suit = SUITS[card[1]]
  return { rank, suit: suit.symbol, red: suit.red, label: `${RANK_NAMES[card[0]] ?? rank} of ${suit.name}` }
}

/** "As Kd" for the log */
export function cardsText(cards: string[]) {
  return cards.map((c) => cardFace(c).rank + cardFace(c).suit).join(' ')
}

export type Preset = { label: string; to: number }

/**
 * Quick bet sizes: ⅓, ½, ¾ and full pot, then all-in. A pot-sized raise is "call, then bet the pot":
 * to = current bet + fraction × (everything in the middle + what you'd call).
 * Rounded to the small blind and kept within the legal range.
 */
export function presets(hand: Pick<PublicHand, 'pot' | 'currentBet' | 'legal' | 'blinds'>): Preset[] {
  const legal = hand.legal
  if (!legal?.canBet) return []
  const step = hand.blinds.smallBlind
  const size = (fraction: number) => {
    const raw = hand.currentBet + fraction * (hand.pot + legal.toCall)
    const rounded = Math.round(raw / step) * step
    return Math.min(legal.maxBetTo, Math.max(legal.minBetTo, rounded))
  }
  return [
    { label: '⅓ Pot', to: size(1 / 3) },
    { label: '½ Pot', to: size(1 / 2) },
    { label: '¾ Pot', to: size(3 / 4) },
    { label: 'Pot', to: size(1) },
    { label: 'All-in', to: legal.maxBetTo },
  ]
}

/** Keeps a typed or slid amount legal */
export function clampBet(to: number, legal: NonNullable<PublicHand['legal']>) {
  return Math.min(legal.maxBetTo, Math.max(legal.minBetTo, Math.round(to)))
}

export type ClockLevel = 'ok' | 'amber' | 'red'

/** The turn clock as the table shows it */
export function clockInfo(clock: PublicHand['clock'], now: number, turnSeconds: number) {
  if (!clock) return null
  const msLeft = Math.max(0, clock.deadline - now)
  const secondsLeft = Math.ceil(msLeft / 1000)
  const total = clock.phase === 'turn' ? turnSeconds * 1000 : Math.max(1, clock.deadline - clock.turnEndsAt)
  const fraction = Math.min(1, msLeft / total)
  const level: ClockLevel = clock.phase !== 'turn' || secondsLeft <= 5 ? (secondsLeft <= 5 ? 'red' : 'amber') : secondsLeft <= 10 ? 'amber' : 'ok'
  return { playerId: clock.playerId, phase: clock.phase, secondsLeft, fraction, level }
}

/** 42 → "0:42" */
export function mmss(seconds: number) {
  const s = Math.max(0, Math.ceil(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

type Log = PublicHand['log'][number]

/** 3725 → "1:02:05", 125 → "2:05" */
export function durationText(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

type StandingSeat = { player_id: string; status: string; stack: number; bought_in: number; cashed_out: number; pending_top_up: number }

/**
 * The session leaderboard: everything each player has bought in, everything they hold now (on the table,
 * waiting to be added, or taken away when they left), and the difference. Chips in the middle of a hand
 * still count as theirs, so it shows where everyone stood at the start of the hand, and moves when it ends.
 */
export function standings(seats: StandingSeat[], hand: Pick<PublicHand, 'finished' | 'players'> | null) {
  return seats
    .filter((s) => s.bought_in > 0)
    .map((s) => {
      const inPot = hand && !hand.finished ? (hand.players.find((p) => p.id === s.player_id)?.totalBet ?? 0) : 0
      const holding = s.cashed_out + (s.status === 'left' ? 0 : s.stack + s.pending_top_up + inPot)
      return { playerId: s.player_id, boughtIn: s.bought_in, holding, net: holding - s.bought_in, left: s.status === 'left' }
    })
    .sort((a, b) => b.net - a.net || b.holding - a.holding)
}

/** +£1.20, −£3.00, £0.00 */
export function signed(n: number, chips: (n: number) => string) {
  return n > 0 ? `+${chips(n)}` : n < 0 ? `−${chips(-n)}` : chips(0)
}

/** The nit game's dice are 22px, 8px apart */
export const DIE_SIZE = 22
const DIE_STEP = DIE_SIZE + 8

/** Is this point on the table (felt or rail)? It's a rounded rectangle 900×460 at (190, 82) */
function onTable(x: number, y: number) {
  const cx = Math.min(Math.max(x, 420), 860)
  return (x - cx) ** 2 / 450 ** 2 + (y - 312) ** 2 / 230 ** 2 <= 1 && y >= 84 && y <= 540
}

const diceRows = new Map<string, Point>()

/**
 * Where the row of dice still to be won goes (its centre): on the table, clear of every plate, everyone's
 * cards, the board, the bets, the dealer button and the pot, as close as it can be to the middle of the top
 * rail. Worked out once per table layout. Checked for 2 to 9 players in the tests.
 */
export function diceRow(count: number, spots: Point[], viewerSeated: boolean): Point {
  const key = `${count}-${spots.length}-${viewerSeated}`
  const cached = diceRows.get(key)
  if (cached) return cached
  const halfW = (count * DIE_STEP - 8) / 2
  const half = DIE_SIZE / 2
  const space = 6
  const blocked = taken(spots, viewerSeated)
  spots.forEach((_, i) => {
    const d = dealerPosition(spots, i, viewerSeated)
    blocked.push([d.x - DEALER_BUTTON_SIZE / 2, d.y - DEALER_BUTTON_SIZE / 2, d.x + DEALER_BUTTON_SIZE / 2, d.y + DEALER_BUTTON_SIZE / 2])
  })
  blocked.push(POT_BOX)
  let best: Point = { x: 640, y: 96 }
  let bestDistance = Infinity
  for (let y = 96; y < 540; y += 2) {
    for (let x = 200; x < 1080; x += 2) {
      const distance = Math.hypot(x - 640, (y - 96) * 2)
      if (distance >= bestDistance) continue
      const [l, t, r, b] = [x - halfW, y - half, x + halfW, y + half]
      if (![[l, t], [r, t], [l, b], [r, b]].every(([px, py]) => onTable(px, py))) continue
      const box: Box = [l - space, t - space, r + space, b + space]
      if (blocked.some((other) => overlaps(box, other))) continue
      best = { x, y }
      bestDistance = distance
    }
  }
  diceRows.set(key, best)
  return best
}

/** The pot amount under the board ("Pot: £1.20", or who won) */
const POT_BOX: Box = [520, 352, 760, 384]

/** Dice i of `count` in the row centred on `row` */
export function dieSlot(i: number, count: number, row: Point): Point {
  return { x: Math.round(row.x + (i - (count - 1) / 2) * DIE_STEP), y: row.y }
}
/** A dice someone has won sits in their name plate, at the right end of the line with their stack */
export function dieAtPlate(seat: Point): Point {
  return { x: seat.x + 88, y: seat.y + 18 }
}

type NitView = { count: number; holders: string[] }

/**
 * The dice to draw, and who holds each (holders[i] has dice i; the rest are still on the rail).
 * Dice won in this hand stay on the rail until the table has shown the pot being paid, and a round that
 * ended this hand stays as it ended until the next hand starts a new one. Between rounds (or before the
 * first hand) the dice for the players ready to play are laid out.
 */
export function nitView(
  table: { nit_game: boolean; nit_round: unknown },
  hand: Pick<PublicHand, 'side'> | null,
  paidOut: boolean,
  ready: number,
): NitView | null {
  if (!table.nit_game) return null
  const side = hand?.side ?? []
  const lost = side.find((e) => e.type === 'nit_lost')
  const round = lost ?? (table.nit_round as { players: string[]; dice: string[] } | null)
  if (!round) return { count: Math.max(0, ready - 1), holders: [] }
  const wonNow = new Set(side.flatMap((e) => (e.type === 'dice' ? [e.playerId] : [])))
  return {
    count: Math.max(0, round.players.length - 1),
    holders: paidOut ? round.dice : round.dice.filter((id) => !wonNow.has(id)),
  }
}

type Side = PublicHand['side'][number]

/** What a mini game did, for the announcement on the table: a headline and a line under it */
export function sideAnnouncements(side: Side[], name: (id: string) => string, chips: (n: number) => string) {
  const out: { title: string; detail: string }[] = []
  for (const e of side) {
    if (e.type === 'dice') continue
    const each = chips(e.payments[0]?.amount ?? 0)
    // each payer's shortfall, added up (one line however many people they had to pay)
    const short = new Map<string, number>()
    for (const p of e.payments) if (p.short > 0) short.set(p.from, (short.get(p.from) ?? 0) + p.short)
    const shortText = [...short].map(([id, n]) => ` ${name(id)} was ${chips(n)} short: added to their buy-in.`).join('')
    if (e.type === 'seven_two') {
      out.push({ title: `7-2! ${name(e.winner)} wins with ${cardsText(e.cards)}`, detail: `Everyone in the hand pays them ${each}.${shortText}` })
    } else {
      out.push({ title: `Dice game over: ${name(e.loser)} loses`, detail: `${name(e.loser)} pays everyone else ${each}.${shortText}` })
    }
  }
  return out
}

/** Every mini game payment in a hand, in order, for the chips that fly from payer to payee */
export function sidePayments(side: Side[]) {
  return side.flatMap((e) => (e.type === 'dice' ? [] : e.payments))
}

/** What each player paid out of their stack in a hand's mini games (the short part went on their buy-in) */
export function sidePaidOut(side: Side[]) {
  const paid = new Map<string, number>()
  for (const p of sidePayments(side)) paid.set(p.from, (paid.get(p.from) ?? 0) + p.amount)
  return paid
}

/** The mini games' lines for the hand log */
function sideLines(side: Side[], name: (id: string) => string, chips: (n: number) => string) {
  const lines: { text: string; amount: string; heading?: boolean }[] = []
  for (const e of side) {
    if (e.type === 'dice') {
      lines.push({ text: `${name(e.playerId)} wins a dice`, amount: '' })
      continue
    }
    lines.push({
      text: e.type === 'seven_two' ? `7-2 game  ${name(e.winner)} wins with ${cardsText(e.cards)}` : `Dice game  ${name(e.loser)} loses`,
      amount: '',
      heading: true,
    })
    for (const p of e.payments) {
      lines.push({ text: `${name(p.from)} pays ${name(p.to)}`, amount: chips(p.amount) })
      if (p.short) lines.push({ text: `${chips(p.short)} of it added to ${name(p.from)}'s buy-in`, amount: '' })
    }
  }
  return lines
}

/** One hand log line: "Bo raises to" + "60p" */
export function logLine(entry: Log, name: (id: string) => string, chips: (n: number) => string): { text: string; amount: string } {
  const who = name(entry.playerId)
  const allIn = entry.allIn ? ' (all-in)' : ''
  switch (entry.type) {
    case 'post_sb':
      return { text: `${who} posts small blind${allIn}`, amount: chips(entry.amount) }
    case 'post_bb':
      return { text: `${who} posts big blind${allIn}`, amount: chips(entry.amount) }
    case 'fold':
      return { text: `${who} folds`, amount: '' }
    case 'timeout_fold':
      return { text: `${who} ran out of time: folds`, amount: '' }
    case 'check':
      return { text: `${who} checks`, amount: '' }
    case 'timeout_check':
      return { text: `${who} ran out of time: checks`, amount: '' }
    case 'call':
      return { text: `${who} calls${allIn}`, amount: chips(entry.amount) }
    case 'bet':
      return { text: `${who} bets${allIn}`, amount: chips(entry.to ?? entry.amount) }
    case 'raise':
      return { text: entry.allIn ? `${who} raises all-in to` : `${who} raises to`, amount: chips(entry.to ?? entry.amount) }
    case 'return_uncalled':
      return { text: `${chips(entry.amount)} returned to ${who}`, amount: '' }
  }
}

/** The log with street headings ("Flop  Q♥ J♠ 4♦") and the result at the end */
export function handLog(hand: PublicHand, name: (id: string) => string, chips: (n: number) => string) {
  const lines: { text: string; amount: string; heading?: boolean }[] = []
  const boardAt: Record<string, string[]> = {
    flop: hand.board.slice(0, 3),
    turn: hand.board.slice(3, 4),
    river: hand.board.slice(4, 5),
  }
  let street = 'preflop'
  for (const entry of hand.log) {
    if (entry.street !== street) {
      street = entry.street
      lines.push({ text: `${street[0].toUpperCase()}${street.slice(1)}  ${cardsText(boardAt[street])}`, amount: '', heading: true })
    }
    lines.push(logLine(entry, name, chips))
  }
  // streets dealt with nobody left to act (all-in run-outs) have no log entries of their own
  for (const s of ['flop', 'turn', 'river'] as const) {
    if (boardAt[s].length && !lines.some((l) => l.heading && l.text.startsWith(s[0].toUpperCase() + s.slice(1)))) {
      lines.push({ text: `${s[0].toUpperCase()}${s.slice(1)}  ${cardsText(boardAt[s])}`, amount: '', heading: true })
    }
  }
  if (hand.result) {
    for (const [id, value] of Object.entries(hand.result.shown)) {
      lines.push({ text: `${name(id)} shows ${cardsText(hand.players.find((p) => p.id === id)?.hole ?? [])}: ${value.name}`, amount: '' })
    }
    for (const [id, won] of Object.entries(hand.result.payouts)) lines.push({ text: `${name(id)} wins`, amount: chips(won) })
  }
  // shown by choice after the hand (older hands have no `revealed`)
  for (const [id, cards] of Object.entries(hand.revealed ?? {})) {
    if (hand.result?.shown[id]) continue
    lines.push({ text: `${name(id)} shows ${cardsText(cards.filter((c) => c !== null))}`, amount: '' })
  }
  lines.push(...sideLines(hand.side ?? [], name, chips))
  return lines
}

/** A steady colour per player for their avatar block */
export function avatarColor(id: string) {
  const colors = ['#1d4ed8', '#7e22ce', '#0f766e', '#b45309', '#be123c', '#4d7c0f', '#0e7490', '#a21caf', '#9a3412']
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return colors[h % colors.length]
}

/** A mini game that paid out: a 7-2 win, or the dice game's loser paying the rest of the round */
export type MiniGamePayout = {
  handNo: number
  game: 'seven_two' | 'dice'
  /** 7-2: the winner. Dice game: the loser */
  player: string
  /** 7-2: the winning cards */
  cards: string[]
  /** What each payment was */
  each: number
  payments: { from: string; to: string; amount: number; short: number }[]
}

/** Every mini game payout in these hands, newest first (a hand can have both a 7-2 and a dice game payout) */
export function miniGamePayouts(hands: Pick<PublicHand, 'handNo' | 'side'>[]): MiniGamePayout[] {
  const out: MiniGamePayout[] = []
  for (const h of [...hands].sort((a, b) => b.handNo - a.handNo)) {
    for (const e of h.side ?? []) {
      if (e.type === 'dice') continue
      out.push({
        handNo: h.handNo,
        game: e.type === 'seven_two' ? 'seven_two' : 'dice',
        player: e.type === 'seven_two' ? e.winner : e.loser,
        cards: e.type === 'seven_two' ? e.cards : [],
        each: e.payments[0]?.amount ?? 0,
        payments: e.payments,
      })
    }
  }
  return out
}

/** Who's up and down on the mini games: what they were paid less what they paid, biggest winner first */
export function miniGameTotals(payouts: MiniGamePayout[]): { playerId: string; paid: number; received: number; net: number }[] {
  const totals = new Map<string, { paid: number; received: number }>()
  const of = (id: string) => totals.get(id) ?? (totals.set(id, { paid: 0, received: 0 }), totals.get(id)!)
  for (const p of payouts) {
    for (const x of p.payments) {
      of(x.from).paid += x.amount
      of(x.to).received += x.amount
    }
  }
  return [...totals]
    .map(([playerId, t]) => ({ playerId, ...t, net: t.received - t.paid }))
    .sort((a, b) => b.net - a.net || a.playerId.localeCompare(b.playerId))
}

/** "Alice, Bo and Cy" */
export function namesText(ids: string[], name: (id: string) => string): string {
  const names = ids.map(name)
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** One payout as a line: "Alice and Cy paid Bo 50p each", "Cy paid Alice, Bo and Dee 50p each" */
export function payoutText(p: MiniGamePayout, name: (id: string) => string, chips: (n: number) => string): string {
  const each = p.payments.length > 1 ? ' each' : ''
  return p.game === 'seven_two'
    ? `${namesText(p.payments.map((x) => x.from), name)} paid ${name(p.player)} ${chips(p.each)}${each}`
    : `${name(p.player)} paid ${namesText(p.payments.map((x) => x.to), name)} ${chips(p.each)}${each}`
}
