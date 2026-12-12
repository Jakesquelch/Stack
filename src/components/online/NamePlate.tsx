import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import type { Tone } from '../../lib/tableStory'
import type { ClockLevel, Point } from '../../lib/tableView'
import { avatarColor } from '../../lib/tableView'
import { FlipCard } from './PlayingCard'

export type PlateInfo = {
  playerId: string
  name: string
  stack: number
  /** Cards in front of this player: null = none; nulls inside = face down */
  cards: (string | null)[] | null
  cardsFaceUp: boolean
  /** Which of the cards are part of the winning hand */
  liftCards: boolean[]
  /** Seconds to wait before each card arrives (dealing order) */
  dealDelays: number[]
  /** Where the dealer is, relative to this plate */
  dealFrom: Point
  dimmed: boolean
  badge: string | null
  lastAction: { label: string; tone: Tone } | null
  isMe: boolean
  isWinner: boolean
  /** Turn clock, when it's this player's turn */
  clock: { fraction: number; level: ClockLevel; label: string | null } | null
  handNo: number | null
}

const CLOCK = { ok: '#4ade80', amber: '#f59e0b', red: '#ef4444' }
const TONE: Record<Tone, { bg: string; fg: string }> = {
  check: { bg: '#334155', fg: '#e2e8f0' },
  call: { bg: '#166534', fg: '#dcfce7' },
  bet: { bg: '#a16207', fg: '#fef9c3' },
  allin: { bg: '#b91c1c', fg: '#fee2e2' },
  fold: { bg: '#3f3f46', fg: '#a1a1aa' },
  blind: { bg: '#27272a', fg: '#d4d4d8' },
}

/** A number that counts to its new value instead of jumping */
function useCountUp(value: number, ms = 450) {
  const [shown, setShown] = useState(value)
  const from = useRef(value)
  useEffect(() => {
    const start = performance.now()
    const begin = from.current
    if (begin === value) return
    let frame = 0
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms)
      const eased = 1 - (1 - t) ** 3
      const next = Math.round(begin + (value - begin) * eased)
      from.current = next
      setShown(next)
      if (t < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [value, ms])
  return shown
}

/** Square avatar block, name, divider, stack. A ring round the plate drains as the turn clock runs */
export function NamePlate({ at, info, chips }: { at: Point; info: PlateInfo; chips: (n: number) => string }) {
  const stack = useCountUp(info.stack)
  const border = info.isWinner ? '#f6d27a' : info.isMe ? '#e9c46a' : '#3a3c40'
  const active = !!info.clock
  return (
    <div className="absolute h-[76px] w-[214px]" style={{ left: at.x - 107, top: at.y - 38 }}>
      {/* the player's cards, tucked behind the top of the plate */}
      {!info.isMe && (
        <div className="absolute -top-[52px] left-2.5 flex gap-0.5">
          <AnimatePresence>
            {info.cards?.map((card, i) => (
              <FlipCard
                key={`${info.handNo}-${i}`}
                card={card}
                faceUp={info.cardsFaceUp}
                size="shown"
                // dealFrom is relative to the plate's top-left; this card's centre is (35 + 52i, -17) from there
                from={{ x: info.dealFrom.x - 35 - i * 52, y: info.dealFrom.y + 17 }}
                delay={info.dealDelays[i] ?? 0}
                rotate={info.cardsFaceUp ? 0 : i === 0 ? -6 : 6}
                lift={info.liftCards[i]}
                edge={info.liftCards[i] ? 'gold' : null}
              />
            ))}
          </AnimatePresence>
        </div>
      )}

      <motion.div
        className="relative flex h-[76px] w-[214px] overflow-hidden rounded-lg border-2 bg-[#1b1c1e]"
        style={{ borderColor: border }}
        animate={{
          opacity: info.dimmed ? 0.5 : 1,
          boxShadow: active
            ? ['0 0 0 0 rgba(233,196,106,0.0), 0 6px 16px rgba(0,0,0,0.4)', '0 0 22px 4px rgba(233,196,106,0.45), 0 6px 16px rgba(0,0,0,0.4)']
            : info.isWinner
              ? '0 0 26px 6px rgba(246,210,122,0.55), 0 6px 16px rgba(0,0,0,0.4)'
              : '0 6px 16px rgba(0,0,0,0.4)',
        }}
        transition={active ? { boxShadow: { duration: 0.9, repeat: Infinity, repeatType: 'reverse' } } : { duration: 0.3 }}
      >
        <div
          className="flex w-[72px] shrink-0 items-center justify-center text-[26px] font-bold text-white transition-colors"
          style={{ background: info.dimmed ? '#4b5563' : avatarColor(info.playerId) }}
          aria-hidden="true"
        >
          {info.name[0]?.toUpperCase()}
        </div>
        <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-2">
          <span className="max-w-full truncate text-[17px] font-medium text-[#f9fafb]">{info.isMe ? `${info.name} (you)` : info.name}</span>
          <span className="h-px w-4/5 bg-[#44474c]" aria-hidden="true" />
          <span className="text-[18px] font-semibold" style={{ color: info.dimmed ? '#d1d5db' : '#7fdc95' }}>
            {chips(stack)}
          </span>
        </div>
      </motion.div>

      {/* turn clock: a ring that drains round the plate */}
      {info.clock && (
        <svg className="pointer-events-none absolute -inset-[3px] h-[82px] w-[220px]" viewBox="0 0 220 82" aria-hidden="true">
          <rect
            x="1.5"
            y="1.5"
            width="217"
            height="79"
            rx="10"
            fill="none"
            stroke={CLOCK[info.clock.level]}
            strokeWidth="3"
            pathLength={100}
            strokeDasharray="100"
            strokeDashoffset={100 * (1 - info.clock.fraction)}
            style={{ transition: 'stroke-dashoffset 250ms linear, stroke 300ms' }}
          />
        </svg>
      )}

      {/* what they just did */}
      <AnimatePresence>
        {info.lastAction && (
          <motion.span
            key={info.lastAction.label}
            className="absolute -top-3 -right-2 z-10 rounded-full px-2.5 py-0.5 text-[13px] font-bold whitespace-nowrap shadow-[0_2px_8px_rgba(0,0,0,0.5)]"
            style={{ background: TONE[info.lastAction.tone].bg, color: TONE[info.lastAction.tone].fg }}
            initial={{ opacity: 0, scale: 0.5, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.8, transition: { duration: 0.2 } }}
            transition={{ type: 'spring', stiffness: 500, damping: 26 }}
          >
            {info.lastAction.label}
          </motion.span>
        )}
      </AnimatePresence>

      {(info.badge || info.clock?.label) && (
        <span className="absolute top-16 left-9 -translate-x-1/2 rounded-[5px] border border-[#5b5f66] bg-[#2b2d31] px-2 py-0.5 text-[12px] font-bold whitespace-nowrap text-[#e5e7eb]">
          {info.clock?.label ?? info.badge}
        </span>
      )}
    </div>
  )
}

/** A bet in front of a player: slides out from their plate, and into the pot when the street ends */
export function BetChip({ at, from, to, amount }: { at: Point; from: Point; to: Point; amount: string }) {
  return (
    <motion.div
      className="absolute flex items-center gap-1.5 text-[14px] font-bold"
      style={{ left: at.x - 30, top: at.y - 10 }}
      initial={{ x: from.x - at.x, y: from.y - at.y, opacity: 0 }}
      animate={{ x: 0, y: 0, opacity: 1 }}
      exit={{ x: to.x - at.x, y: to.y - at.y, opacity: 0, transition: { duration: 0.45, ease: 'easeIn' } }}
      transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}
    >
      <Chips />
      <motion.span key={amount} initial={{ scale: 1.35 }} animate={{ scale: 1 }} transition={{ duration: 0.25 }}>
        {amount}
      </motion.span>
    </motion.div>
  )
}

/** A little stack of chips */
export function Chips({ big = false }: { big?: boolean }) {
  const size = big ? 'h-5 w-5' : 'h-4 w-4'
  return (
    <span className="relative inline-flex" aria-hidden="true">
      <span className={`${size} rounded-full border-[3px] border-dashed border-[#fff7df] bg-[#e2b33c]`} />
      {big && <span className={`${size} -ml-2 rounded-full border-[3px] border-dashed border-[#fde2e2] bg-[#b91c1c]`} />}
      {big && <span className={`${size} -ml-2 rounded-full border-[3px] border-dashed border-[#e5e7eb] bg-[#111827]`} />}
    </span>
  )
}

/**
 * Chips flying to a player: the pot to a winner, or a mini game payment. A payment's amount only shows
 * once it lands, so "+50p" never sits on the payer's plate.
 */
export function PayoutChips({
  from,
  to,
  amount,
  delay,
  labelOnArrival = false,
}: {
  from: Point
  to: Point
  amount: string
  delay: number
  labelOnArrival?: boolean
}) {
  return (
    <motion.div
      className="absolute z-[4] flex items-center gap-1.5 text-[15px] font-extrabold text-[#f6d27a]"
      style={{ left: to.x - 30, top: to.y - 12 }}
      initial={{ x: from.x - to.x, y: from.y - to.y, opacity: 0, scale: 1.1 }}
      animate={{ x: [from.x - to.x, 0, 0], y: [from.y - to.y, 0, 0], opacity: [1, 1, 0], scale: [1.1, 1, 0.9] }}
      transition={{ duration: 1.5, times: [0, 0.5, 1], delay, ease: 'easeInOut' }}
    >
      <Chips big />
      <motion.span
        initial={{ opacity: labelOnArrival ? 0 : 1 }}
        animate={{ opacity: labelOnArrival ? [0, 0, 1] : 1 }}
        transition={{ duration: 0.9, times: [0, 0.8, 1], delay }}
      >
        +{amount}
      </motion.span>
    </motion.div>
  )
}

/** What a player paid out (a mini game): floats up off their plate in red, then fades */
export function PaidOut({ at, amount }: { at: Point; amount: string }) {
  return (
    <motion.div
      className="pointer-events-none absolute z-[7] -translate-x-1/2 rounded-full bg-[#7f1d1d] px-3 py-0.5 text-[17px] font-extrabold whitespace-nowrap text-[#fee2e2] shadow-[0_4px_12px_rgba(0,0,0,0.5)]"
      style={{ left: at.x, top: at.y - 14 }}
      initial={{ opacity: 0, y: 0, scale: 0.8 }}
      animate={{ opacity: [0, 1, 1, 0], y: [0, -30, -42, -54], scale: [0.8, 1.05, 1, 1] }}
      transition={{ duration: 2.6, times: [0, 0.15, 0.8, 1], ease: 'easeOut' }}
    >
      −{amount}
    </motion.div>
  )
}
