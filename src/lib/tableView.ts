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
 * bet sits to the left of your cards.
 */
export function betPosition(seat: Point, isViewer = false): Point {
  if (isViewer) return { x: seat.x - 150, y: seat.y - 80 }
  if (seat.y < RING.cy - 80) return { x: seat.x, y: seat.y + 52 }
  if (Math.abs(seat.y - RING.cy) <= 80) return { x: seat.x < RING.cx ? seat.x + 145 : seat.x - 145, y: seat.y }
  return seat.x < RING.cx ? { x: seat.x + 60, y: seat.y - 60 } : { x: seat.x - 140, y: seat.y - 50 }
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
  return lines
}

/** A steady colour per player for their avatar block */
export function avatarColor(id: string) {
  const colors = ['#1d4ed8', '#7e22ce', '#0f766e', '#b45309', '#be123c', '#4d7c0f', '#0e7490', '#a21caf', '#9a3412']
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return colors[h % colors.length]
}
