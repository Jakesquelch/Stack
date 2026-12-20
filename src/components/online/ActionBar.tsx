import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PublicHand } from '../../lib/online'
import { cardsText, clampBet, presets } from '../../lib/tableView'

export type BetAction = { type: 'fold' } | { type: 'check' } | { type: 'call' } | { type: 'bet'; to: number }

const RAISED =
  'flex-1 min-h-16 rounded-[10px] border text-white font-bold leading-tight cursor-pointer transition active:translate-y-0.5 disabled:opacity-50 disabled:cursor-default'
const RED = `${RAISED} border-[#a33a3a] bg-[#7f2121] shadow-[inset_0_2px_0_rgba(255,255,255,0.18),0_4px_0_#4a1212]`
const GOLD = `${RAISED} border-[#c2973f] bg-[#9b6b1c] shadow-[inset_0_2px_0_rgba(255,255,255,0.22),0_4px_0_#5a3d0e]`

/** How long after your turn appears before the bet buttons take taps */
const TAP_GUARD_MS = 500

function Key({ k }: { k: string }) {
  return <span className="ml-1.5 rounded border border-white/30 px-1 text-[11px] font-semibold text-white/70">{k}</span>
}

/**
 * Your turn: quick bets, amount box, slider, then Fold / Call / Raise.
 * Keys: F fold, C check/call, R raise (then arrows adjust, Enter confirms), Esc cancels.
 */
export function ActionBar({
  hand,
  chips,
  parseChips,
  pending,
  status,
  onAct,
}: {
  hand: PublicHand
  chips: (n: number) => string
  parseChips: (text: string) => number | null
  pending: boolean
  /** "18s left · time bank 1:00" */
  status: string
  onAct: (action: BetAction) => void
}) {
  const legal = hand.legal!
  const quick = presets(hand)
  const [amount, setAmount] = useState(() => legal.minBetTo)
  const [typed, setTyped] = useState<string | null>(null)
  const [raising, setRaising] = useState(false)
  const amountBox = useRef<HTMLInputElement>(null)
  const isBet = hand.currentBet === 0
  const step = hand.blinds.bigBlind

  // a new turn starts at the minimum
  const turnKey = `${hand.handNo}-${hand.log.length}`
  const [lastTurn, setLastTurn] = useState(turnKey)
  if (lastTurn !== turnKey) {
    setLastTurn(turnKey)
    setAmount(legal.minBetTo)
    setTyped(null)
    setRaising(false)
  }

  // the bar slides in where the Check / Fold box was: ignore taps for a moment so a tap
  // aimed at the box (or anything else that was there) can't land on Raise by accident
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const id = setTimeout(() => setReady(true), TAP_GUARD_MS)
    return () => clearTimeout(id)
  }, [])

  const set = (to: number) => {
    setAmount(clampBet(to, legal))
    setTyped(null)
  }
  const commitTyped = () => {
    if (typed === null) return amount
    const parsed = parseChips(typed)
    const to = parsed === null ? amount : clampBet(parsed, legal)
    setAmount(to)
    setTyped(null)
    return to
  }

  const fold = () => onAct({ type: 'fold' })
  const checkOrCall = () => onAct(legal.canCheck ? { type: 'check' } : { type: 'call' })
  const raise = () => onAct({ type: 'bet', to: commitTyped() })

  // keep the latest handlers for the key listener without re-adding it every render
  const keys = useRef({ fold, checkOrCall, raise, set, amount, raising })
  useLayoutEffect(() => {
    keys.current = { fold, checkOrCall, raise, set, amount, raising }
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (pending || e.metaKey || e.ctrlKey || e.altKey) return
      const k = keys.current
      const inBox = e.target === amountBox.current
      if (e.target instanceof HTMLInputElement && !inBox && e.target.type !== 'range') return
      const key = e.key.toLowerCase()
      if (k.raising) {
        if (e.key === 'Enter') {
          e.preventDefault()
          k.raise()
        } else if (e.key === 'Escape') {
          setRaising(false)
          amountBox.current?.blur()
        } else if (!inBox && (e.key === 'ArrowUp' || e.key === 'ArrowRight')) {
          e.preventDefault()
          k.set(k.amount + step)
        } else if (!inBox && (e.key === 'ArrowDown' || e.key === 'ArrowLeft')) {
          e.preventDefault()
          k.set(k.amount - step)
        }
        return
      }
      if (inBox) return
      if (key === 'f') k.fold()
      else if (key === 'c') k.checkOrCall()
      else if (key === 'r' && legal.canBet) {
        e.preventDefault()
        setRaising(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pending, step, legal.canBet])

  const callLabel = legal.canCheck
    ? 'Check'
    : legal.callAmount < legal.toCall || legal.callAmount === hand.players.find((p) => p.id === legal.playerId)?.stack
      ? `Call all-in\n${chips(legal.callAmount)}`
      : `Call\n${chips(legal.callAmount)}`
  const allIn = amount === legal.maxBetTo

  return (
    <div
      className="flex w-[470px] flex-col gap-2"
      onClickCapture={(e) => {
        if (ready) return
        e.preventDefault()
        e.stopPropagation()
      }}
      onPointerDownCapture={(e) => {
        // stops the slider and the amount box too
        if (ready) return
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      {legal.canBet && (
        <>
          <div className="flex items-center gap-1.5">
            {quick.map((p) => (
              <button
                key={p.label}
                onClick={() => set(p.to)}
                disabled={pending}
                className="min-h-9 cursor-pointer rounded-md border px-2.5 text-[13px] font-semibold whitespace-nowrap text-[#f3f4f6]"
                style={{ background: amount === p.to ? '#5a4318' : '#26272a', borderColor: amount === p.to ? '#e9c46a' : '#44474c' }}
              >
                {p.label}
              </button>
            ))}
            <label htmlFor="raise-amount" className="sr-only">
              {isBet ? 'Bet amount' : 'Raise to'}
            </label>
            <input
              id="raise-amount"
              ref={amountBox}
              value={typed ?? chips(amount)}
              onFocus={(e) => {
                setRaising(true)
                e.target.select()
              }}
              onChange={(e) => setTyped(e.target.value)}
              onBlur={commitTyped}
              inputMode="decimal"
              autoComplete="off"
              className="min-h-9 w-[86px] rounded-md border border-[#5b5f66] bg-[#0e0f10] text-center text-[15px] font-bold text-white outline-none focus:border-[#e9c46a]"
            />
          </div>
          <label htmlFor="raise-slider" className="sr-only">
            Raise amount
          </label>
          <input
            id="raise-slider"
            type="range"
            min={legal.minBetTo}
            max={legal.maxBetTo}
            step={1}
            value={amount}
            onChange={(e) => {
              setRaising(true)
              set(Number(e.target.value))
            }}
            className="w-full accent-[#e9c46a]"
          />
        </>
      )}
      <div className="flex gap-2">
        <button className={`${RED} text-[18px]`} disabled={pending} onClick={fold}>
          Fold
          <Key k="F" />
        </button>
        <button className={`${RED} text-[17px] whitespace-pre-line`} disabled={pending} onClick={checkOrCall}>
          {callLabel}
          <Key k="C" />
        </button>
        {legal.canBet && (
          <button
            className={`${GOLD} text-[17px] ${raising ? 'ring-2 ring-[#f6d27a]' : ''}`}
            disabled={pending}
            onClick={raise}
          >
            {allIn ? 'All-in' : isBet ? 'Bet' : 'Raise to'}
            <br />
            {chips(amount)}
            <Key k={raising ? '↵' : 'R'} />
          </button>
        )}
      </div>
      <div className="mt-0.5 text-right text-[12px] text-[#d1d5db]">{status}</div>
    </div>
  )
}

/**
 * While waiting for your turn: decide up front to check if you can, otherwise fold.
 * A big tap target so it's easy to hit on a phone.
 */
export function CheckFoldBox({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className="flex w-[470px] justify-end">
      <label
        className="flex min-h-12 cursor-pointer items-center gap-3 rounded-[10px] border px-4 text-[16px] font-semibold select-none"
        style={{ background: checked ? '#5a4318' : '#1b1c1e', borderColor: checked ? '#e9c46a' : '#44474c' }}
      >
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="h-5 w-5 cursor-pointer accent-[#e9c46a]"
        />
        Check / Fold
      </label>
    </div>
  )
}

/**
 * After the hand: show one of your cards, or both, to the table. Only cards still face down get a button.
 * Same place and size as the bet buttons, so it's easy to hit on a phone.
 */
export function ShowBar({
  cards,
  hidden,
  pending,
  onShow,
}: {
  /** Your two cards */
  cards: string[]
  /** Which of them (0, 1) are still face down to everyone else */
  hidden: number[]
  pending: boolean
  onShow: (cards: number[]) => void
}) {
  return (
    <div className="flex w-[470px] flex-col gap-2">
      <div className="flex gap-2">
        {hidden.map((i) => (
          <button key={i} className={`${GOLD} text-[17px]`} disabled={pending} onClick={() => onShow([i])}>
            Show {cardsText([cards[i]])}
          </button>
        ))}
        {hidden.length === 2 && (
          <button className={`${GOLD} text-[17px]`} disabled={pending} onClick={() => onShow([0, 1])}>
            Show both
          </button>
        )}
      </div>
      <div className="mt-0.5 text-right text-[12px] text-[#d1d5db]">Let the table see your cards</div>
    </div>
  )
}
