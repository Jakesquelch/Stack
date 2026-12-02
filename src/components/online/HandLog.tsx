import type { PublicHand } from '../../lib/online'
import { handLog } from '../../lib/tableView'

/** Slides in from the right under the top bar. Shows the current (or last) hand */
export function HandLog({
  hand,
  name,
  chips,
  onClose,
}: {
  hand: PublicHand | null
  name: (id: string) => string
  chips: (n: number) => string
  onClose: () => void
}) {
  const lines = hand ? handLog(hand, name, chips) : []
  return (
    <aside
      aria-label="Hand log"
      className="absolute top-[52px] right-0 bottom-0 z-10 flex w-[320px] flex-col gap-3 border-l border-[#34363a] bg-[#141516] px-5 py-[18px] shadow-[-16px_0_40px_rgba(0,0,0,0.45)]"
    >
      <div className="flex items-center justify-between">
        <div>
          <div className="text-[16px] font-bold">Hand log</div>
          <div className="mt-0.5 text-[13px] text-[#c4c7cc]">{hand ? `Hand #${hand.handNo}` : 'No hands yet'}</div>
        </div>
        <button
          onClick={onClose}
          aria-label="Close hand log"
          className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg border border-[#3a3c40] bg-[#1b1c1e] text-[#f3f4f6]"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <path d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
      <ol className="flex flex-col gap-2 overflow-y-auto">
        {lines.map((l, i) => (
          <li
            key={i}
            className={`flex justify-between gap-2 border-b border-[#26272a] pb-2 text-[14px] ${l.heading ? 'pt-1 font-semibold text-[#f1e7b8]' : ''}`}
          >
            <span className={l.heading ? '' : 'text-[#e5e7eb]'}>{l.text}</span>
            <span className="font-semibold whitespace-nowrap text-[#f1e7b8]">{l.amount}</span>
          </li>
        ))}
      </ol>
    </aside>
  )
}
