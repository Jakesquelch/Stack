import { motion } from 'motion/react'
import { useLayoutEffect, useRef, useState } from 'react'
import { cardFace } from '../../lib/tableView'

const CARD_SIZES = {
  board: { w: 76, h: 106, rank: 34, small: 20, big: 56, pad: [5, 7] },
  mine: { w: 84, h: 118, rank: 38, small: 22, big: 62, pad: [5, 7] },
  shown: { w: 50, h: 70, rank: 22, small: 13, big: 34, pad: [5, 7] },
  /** The game settings panel's hand pictures */
  mini: { w: 40, h: 56, rank: 18, small: 11, big: 26, pad: [3, 4] },
}
export type CardSize = keyof typeof CARD_SIZES

const EDGE = { gold: '#f6d27a', red: '#ef4444' }

/** A face-up card: big rank top-left with a small suit under it, large suit bottom-right */
export function PlayingCard({ card, size = 'board' }: { card: string; size?: CardSize }) {
  const s = CARD_SIZES[size]
  const face = cardFace(card)
  return (
    <div
      role="img"
      aria-label={face.label}
      className={`relative h-full w-full overflow-hidden bg-[#fdfdfb] ${size === 'mini' ? 'rounded-[5px]' : 'rounded-lg'}`}
      style={{ color: face.red ? '#c0262d' : '#111827' }}
    >
      <div className="absolute flex flex-col items-center leading-none" style={{ top: s.pad[0], left: s.pad[1] }} aria-hidden="true">
        <span className="font-extrabold tracking-[-0.04em]" style={{ fontSize: s.rank }}>
          {face.rank}
        </span>
        <span className="mt-px" style={{ fontSize: s.small }}>
          {face.suit}
        </span>
      </div>
      <span className="absolute right-[5px] bottom-0 leading-none" style={{ fontSize: s.big }} aria-hidden="true">
        {face.suit}
      </span>
    </div>
  )
}

/** The back of a card */
export function CardBackFace() {
  return (
    <div
      aria-hidden="true"
      className="h-full w-full rounded-[6px] border-[3px] border-[#fdfdfb]"
      style={{
        backgroundColor: '#9b1c1c',
        backgroundImage: 'repeating-linear-gradient(45deg, rgba(255,255,255,0.16) 0 2px, transparent 2px 6px)',
      }}
    />
  )
}

/**
 * A card that flies in from `from` (an offset in px, e.g. the dealer) and flips face up when `card` is
 * known and `faceUp` is true. `lift` moves it forward (a winner's card); `edge` outlines it:
 * gold for a card in the winning hand, red for one of your own cards you chose to show.
 * The deal delay is only for flying in: once a card has arrived, it lifts and flips straight away, so
 * cards that change together (a winning hand, a showdown) move together.
 */
export function FlipCard({
  card,
  faceUp,
  size,
  from = { x: 0, y: 0 },
  delay = 0,
  rotate = 0,
  lift = false,
  edge = null,
  dim = false,
}: {
  card: string | null
  faceUp: boolean
  size: CardSize
  from?: { x: number; y: number }
  delay?: number
  rotate?: number
  lift?: boolean
  edge?: 'gold' | 'red' | null
  dim?: boolean
}) {
  const s = CARD_SIZES[size]
  const showFront = faceUp && !!card
  const [arrived, setArrived] = useState(false)
  const wait = arrived ? 0 : delay
  // The flip is a CSS transition, not a Motion animation: Motion's flip never finished for a card
  // dealt while the tab was hidden (tabbed out mid-game), leaving your own cards face down.
  // It starts face down, then turns over once the browser has drawn it that way.
  const flipper = useRef<HTMLDivElement>(null)
  const [mounted, setMounted] = useState(false)
  useLayoutEffect(() => {
    // reading the style makes the browser settle "face down" first, so the change animates
    if (flipper.current) void getComputedStyle(flipper.current).transform
    // deliberate: the card has to be drawn face down once before it can turn over
    // oxlint-disable-next-line react/set-state-in-effect
    setMounted(true)
  }, [])
  return (
    <motion.div
      className="relative shrink-0"
      style={{ width: s.w, height: s.h, perspective: 600 }}
      initial={{ x: from.x, y: from.y, opacity: 0, rotate: 0, scale: 0.6 }}
      animate={{ x: 0, y: lift ? -14 : 0, opacity: dim ? 0.45 : 1, rotate, scale: 1 }}
      exit={{ opacity: 0, y: -16, scale: 0.9, transition: { duration: 0.25 } }}
      transition={{ delay: wait, duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}
      onAnimationComplete={() => setArrived(true)}
    >
      <div
        ref={flipper}
        className="relative h-full w-full"
        style={{
          transformStyle: 'preserve-3d',
          transform: `rotateY(${showFront && mounted ? 0 : 180}deg)`,
          transition: `transform 0.4s ease-out ${showFront ? wait + 0.2 : 0}s`,
        }}
      >
        <div
          className="absolute inset-0 rounded-lg shadow-[0_4px_10px_rgba(0,0,0,0.35)]"
          style={{
            backfaceVisibility: 'hidden',
            boxShadow: edge ? `0 0 0 3px ${EDGE[edge]}, 0 8px 18px rgba(0,0,0,0.5)` : undefined,
            transition: 'box-shadow 300ms',
          }}
        >
          {card && <PlayingCard card={card} size={size} />}
        </div>
        <div className="absolute inset-0 shadow-[0_2px_6px_rgba(0,0,0,0.4)]" style={{ backfaceVisibility: 'hidden', transform: 'rotateY(180deg)' }}>
          <CardBackFace />
        </div>
      </div>
    </motion.div>
  )
}

/** An empty spot on the board */
export function CardSpace() {
  return <div aria-hidden="true" className="h-[106px] w-[76px] shrink-0 rounded-lg bg-black/15" />
}

/** A board as small pictures: dealt cards face up, the rest as empty spots */
export function MiniBoard({ cards }: { cards: string[] }) {
  const s = CARD_SIZES.mini
  return (
    <div className="flex gap-1">
      {Array.from({ length: 5 }, (_, i) =>
        cards[i] ? (
          <div key={i} className="shrink-0 shadow-[0_2px_5px_rgba(0,0,0,0.35)]" style={{ width: s.w, height: s.h }}>
            <PlayingCard card={cards[i]} size="mini" />
          </div>
        ) : (
          <div key={i} aria-hidden="true" className="shrink-0 rounded-[5px] border border-dashed border-[#3a3c40]" style={{ width: s.w, height: s.h }} />
        ),
      )}
    </div>
  )
}
