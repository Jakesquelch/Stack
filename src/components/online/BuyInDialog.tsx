import { useState, type ReactNode } from 'react'

export const GOLD_BUTTON =
  'min-h-[52px] cursor-pointer rounded-[10px] border border-[#c2973f] bg-[#9b6b1c] px-5 font-bold text-white shadow-[inset_0_2px_0_rgba(255,255,255,0.22),0_4px_0_#5a3d0e] transition active:translate-y-0.5 disabled:cursor-default disabled:opacity-50'
export const PLAIN_BUTTON =
  'min-h-[52px] cursor-pointer rounded-[10px] border border-[#44474c] bg-[#26272a] px-5 font-semibold text-[#f3f4f6] disabled:opacity-50'

/** A centred dialog in the table's style. Clicking outside or Esc closes it */
export function LoungeDialog({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/55" onClick={onClose} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div
        role="dialog"
        aria-label={title}
        className="flex w-[440px] flex-col gap-4 rounded-[14px] border border-[#3a3c40] bg-[#1b1c1e] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.6)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div>
          <div className="text-[20px] font-bold">{title}</div>
          {subtitle && <div className="mt-1 text-[14px] text-[#c4c7cc]">{subtitle}</div>}
        </div>
        {children}
      </div>
    </div>
  )
}

/**
 * Pick an amount: a slider from min to max in `step`s, starting at `start`, or type an exact amount.
 * Used for sitting down and for topping up.
 */
export function BuyInDialog({
  title,
  subtitle,
  min,
  max,
  start,
  step,
  chips,
  parseChips,
  unit,
  confirmLabel,
  pending,
  onConfirm,
  onClose,
}: {
  title: string
  subtitle: string
  min: number
  max: number
  start: number
  step: number
  chips: (n: number) => string
  parseChips: (text: string) => number | null
  /** "£" in real mode */
  unit: string
  confirmLabel: (amount: string) => string
  pending: boolean
  onConfirm: (amount: number) => void
  onClose: () => void
}) {
  const [amount, setAmount] = useState(Math.min(max, Math.max(min, start)))
  const [typed, setTyped] = useState<string | null>(null)
  const parsed = typed === null ? amount : parseChips(typed)
  const valid = parsed !== null && parsed >= min && parsed <= max

  return (
    <LoungeDialog title={title} subtitle={subtitle} onClose={onClose}>
      <div className="text-center text-[40px] font-extrabold text-[#f6d27a]" aria-live="polite">
        {valid ? chips(parsed) : '—'}
      </div>
      {max > min && (
        <div>
          <label htmlFor="buyin-slider" className="sr-only">
            Amount
          </label>
          <input
            id="buyin-slider"
            type="range"
            min={min}
            max={max}
            step={step}
            value={amount}
            onChange={(e) => {
              setAmount(Number(e.target.value))
              setTyped(null)
            }}
            className="w-full accent-[#e9c46a]"
          />
          <div className="flex justify-between text-[13px] text-[#c4c7cc]">
            <span>{chips(min)}</span>
            <span>{chips(max)}</span>
          </div>
        </div>
      )}
      {max > min && (
        <div className="flex items-center gap-2.5">
          <label htmlFor="buyin-typed" className="text-[14px] text-[#d1d5db]">
            Or type an amount
          </label>
          <div className="ml-auto flex items-center gap-1 rounded-lg border border-[#5b5f66] bg-[#0e0f10] px-2.5 focus-within:border-[#e9c46a]">
            {unit && <span className="text-[#c4c7cc]">{unit}</span>}
            <input
              id="buyin-typed"
              inputMode="decimal"
              autoComplete="off"
              value={typed ?? chips(amount).replace(unit, '')}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && valid && !pending && onConfirm(parsed)}
              className="min-h-10 w-24 bg-transparent text-[16px] font-bold text-white outline-none"
            />
          </div>
        </div>
      )}
      {!valid && <p className="-mt-2 text-right text-[13px] text-[#fca5a5]">Between {chips(min)} and {chips(max)}</p>}
      <div className="mt-1 flex gap-2.5">
        <button className={`${PLAIN_BUTTON} flex-1`} onClick={onClose}>
          Cancel
        </button>
        <button className={`${GOLD_BUTTON} flex-[1.6]`} disabled={!valid || pending} onClick={() => valid && onConfirm(parsed)}>
          {confirmLabel(valid ? chips(parsed) : '')}
        </button>
      </div>
    </LoungeDialog>
  )
}
