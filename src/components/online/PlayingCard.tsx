import { motion } from 'motion/react'
import { useState } from 'react'
import { cardFace } from '../../lib/tableView'

const CARD_SIZES = {
  board: { w: 76, h: 106, rank: 34, small: 20, big: 56 },
  mine: { w: 84, h: 118, rank: 38, small: 22, big: 62 },
  shown: { w: 50, h: 70, rank: 22, small: 13, big: 34 },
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
      className="relative h-full w-full overflow-hidden rounded-lg bg-[#fdfdfb]"
      style={{ color: face.red ? '#c0262d' : '#111827' }}
    >
      <div className="absolute top-[5px] left-[7px] flex flex-col items-center leading-none" aria-hidden="true">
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
      <motion.div
        className="relative h-full w-full"
        style={{ transformStyle: 'preserve-3d' }}
        initial={{ rotateY: 180 }}
        animate={{ rotateY: showFront ? 0 : 180 }}
        transition={{ delay: showFront ? wait + 0.2 : 0, duration: 0.4, ease: 'easeOut' }}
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
      </motion.div>
    </motion.div>
  )
}

/** An empty spot on the board */
export function CardSpace() {
  return <div aria-hidden="true" className="h-[106px] w-[76px] shrink-0 rounded-lg bg-black/15" />
}
