import { type ReactNode, useState } from 'react'
import { SIDE_GAME_STAKE, SIDE_GAME_STAKES } from '../../../supabase/functions/_shared/poker/table.ts'
import { type HandHistory, type MiniGameHistory, type PublicHand, smallChipFormatter, useNow } from '../../lib/online'
import { cardsText, durationText, handLog, miniGamePayouts, miniGameTotals, payoutText, signed, standings } from '../../lib/tableView'
import { MiniBoard } from './PlayingCard'
import type { SeatInfo, TableInfo } from './TableView'

export type PanelTab = 'hand' | 'history' | 'session' | 'mini_games' | 'settings'
const TABS: { id: PanelTab; label: string }[] = [
  { id: 'hand', label: 'Hand' },
  { id: 'history', label: 'History' },
  { id: 'session', label: 'Session' },
  { id: 'mini_games', label: 'Minis' },
  { id: 'settings', label: 'Settings' },
]

/** The game settings panel's width on the stage */
export const PANEL_WIDTH = 400

/**
 * Slides in from the right under the top bar: this hand's log, the hand history, the session (timer,
 * hands, leaderboard) and settings (mini games, always show my cards).
 */
export function GamePanel({
  tab,
  onTab,
  hand,
  board,
  history,
  miniGames,
  table,
  seats,
  myPlayerId,
  name,
  chips,
  serverNow,
  busy,
  command,
  onClose,
}: {
  tab: PanelTab
  onTab: (tab: PanelTab) => void
  /** The current (or last) hand */
  hand: PublicHand | null
  /** The board as the table is showing it (so a run-out isn't given away early) */
  board: string[]
  history: HandHistory
  miniGames: MiniGameHistory
  table: TableInfo
  seats: SeatInfo[]
  myPlayerId: string
  name: (id: string) => string
  chips: (n: number) => string
  serverNow: () => number
  busy: boolean
  command: (body: Record<string, unknown>) => void
  onClose: () => void
}) {
  return (
    <aside
      aria-label="Game settings"
      className="absolute top-[52px] right-0 bottom-0 z-10 flex flex-col border-l border-[#34363a] bg-[#141516] shadow-[-16px_0_40px_rgba(0,0,0,0.45)]"
      style={{ width: PANEL_WIDTH }}
    >
      <div className="flex items-center justify-between px-5 pt-[18px]">
        <div className="text-[17px] font-bold">Game settings</div>
        <button
          onClick={onClose}
          aria-label="Close game settings"
          className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg border border-[#3a3c40] bg-[#1b1c1e] text-[#f3f4f6]"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <path d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div role="tablist" aria-label="Game settings" className="mx-5 mt-3 flex rounded-[10px] border border-[#34363a] bg-[#0e0f10] p-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => onTab(t.id)}
            className={`min-h-10 flex-1 cursor-pointer rounded-[7px] text-[14px] font-semibold transition-colors ${
              tab === t.id ? 'bg-[#33353a] text-[#f6d27a]' : 'text-[#c4c7cc]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" className="mt-3 flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pb-5 [scrollbar-color:#3a3c40_transparent] [scrollbar-width:thin]">
        {tab === 'hand' && <HandTab hand={hand} board={board} name={name} chips={chips} />}
        {tab === 'history' && <HistoryTab history={history} current={hand} name={name} chips={chips} />}
        {tab === 'session' && <SessionTab table={table} seats={seats} hand={hand} myPlayerId={myPlayerId} name={name} chips={chips} serverNow={serverNow} />}
        {tab === 'mini_games' && <MiniGamesTab miniGames={miniGames} current={hand} myPlayerId={myPlayerId} name={name} table={table} />}
        {tab === 'settings' && <SettingsTab table={table} seats={seats} myPlayerId={myPlayerId} busy={busy} command={command} />}
      </div>
    </aside>
  )
}

const SECTION_TITLE = 'text-[13px] font-semibold tracking-[0.06em] text-[#9ca3af] uppercase'

function LogLines({ hand, name, chips }: { hand: PublicHand; name: (id: string) => string; chips: (n: number) => string }) {
  return (
    <ol className="flex flex-col gap-2">
      {handLog(hand, name, chips).map((l, i) => (
        <li
          key={i}
          className={`flex justify-between gap-2 border-b border-[#26272a] pb-2 text-[14px] ${l.heading ? 'pt-1 font-semibold text-[#f1e7b8]' : ''}`}
        >
          <span className={l.heading ? '' : 'text-[#e5e7eb]'}>{l.text}</span>
          <span className="font-semibold whitespace-nowrap text-[#f1e7b8]">{l.amount}</span>
        </li>
      ))}
    </ol>
  )
}

/** "Bo wins £1.20", "Bo and Cy split £2.40" */
function resultText(hand: PublicHand, name: (id: string) => string, chips: (n: number) => string) {
  const payouts = Object.entries(hand.result?.payouts ?? {})
  if (!payouts.length) return ''
  if (payouts.length === 1) return `${name(payouts[0][0])} wins ${chips(payouts[0][1])}`
  return `${payouts.map(([id]) => name(id)).join(' and ')} split ${chips(payouts.reduce((sum, [, n]) => sum + n, 0))}`
}

function HandTab({ hand, board, name, chips }: { hand: PublicHand | null; board: string[]; name: (id: string) => string; chips: (n: number) => string }) {
  if (!hand) return <p className="mt-2 text-[15px] text-[#c4c7cc]">No hands yet. The log fills in as the first hand is played.</p>
  return (
    <>
      <div className="flex items-baseline justify-between">
        <div className="text-[16px] font-bold">Hand #{hand.handNo}</div>
        <div className="text-[13px] font-semibold text-[#c4c7cc]">{hand.finished ? 'Finished' : 'In play'}</div>
      </div>
      <div className="mt-2.5 mb-4">
        <MiniBoard cards={board} />
      </div>
      <LogLines hand={hand} name={name} chips={chips} />
    </>
  )
}

function HistoryTab({
  history,
  current,
  name,
  chips,
}: {
  history: HandHistory
  current: PublicHand | null
  name: (id: string) => string
  chips: (n: number) => string
}) {
  const [open, setOpen] = useState<number | null>(null)
  // the latest hand can still change after it ends (cards shown): use the live copy
  const hands = history.hands.map((h) => (current?.finished && h.handNo === current.handNo ? current : h))
  if (!hands.length) {
    return (
      <p className="mt-2 text-[15px] text-[#c4c7cc]">
        {history.failed ? "Couldn't load the hand history." : history.loading ? 'Loading…' : 'Hands go here once they finish.'}
      </p>
    )
  }
  return (
    <ol className="flex flex-col gap-2.5">
      {hands.map((h) => {
        const expanded = open === h.handNo
        return (
          <li key={h.handNo} className="rounded-[10px] border border-[#2b2d31] bg-[#1b1c1e]">
            <button
              className="flex w-full cursor-pointer flex-col gap-2.5 p-3 text-left"
              aria-expanded={expanded}
              onClick={() => setOpen(expanded ? null : h.handNo)}
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="text-[15px] font-bold">#{h.handNo}</span>
                <span className="min-w-0 flex-1 truncate text-[14px] text-[#f1e7b8]">{resultText(h, name, chips)}</span>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={`shrink-0 text-[#9ca3af] transition-transform ${expanded ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                >
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </div>
              <MiniBoard cards={h.board} />
            </button>
            {expanded && (
              <div className="border-t border-[#2b2d31] px-3 pt-2.5 pb-1">
                <LogLines hand={h} name={name} chips={chips} />
              </div>
            )}
          </li>
        )
      })}
      {history.hasMore && (
        <li>
          <button
            className="min-h-11 w-full cursor-pointer rounded-[10px] border border-[#3a3c40] bg-[#1b1c1e] text-[14px] font-semibold disabled:opacity-50"
            disabled={history.loading}
            onClick={history.loadMore}
          >
            {history.loading ? 'Loading…' : 'Show older hands'}
          </button>
        </li>
      )}
    </ol>
  )
}

function Tile({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="flex flex-1 flex-col gap-0.5 rounded-[10px] border border-[#2b2d31] bg-[#1b1c1e] px-3.5 py-3">
      <span className="text-[13px] text-[#9ca3af]">{label}</span>
      <span className="text-[22px] font-bold">{value}</span>
      {detail && <span className="text-[13px] text-[#c4c7cc]">{detail}</span>}
    </div>
  )
}

function SessionTab({
  table,
  seats,
  hand,
  myPlayerId,
  name,
  chips,
  serverNow,
}: {
  table: TableInfo
  seats: SeatInfo[]
  hand: PublicHand | null
  myPlayerId: string
  name: (id: string) => string
  chips: (n: number) => string
  serverNow: () => number
}) {
  const now = useNow(serverNow, 1000)
  const mine = seats.find((s) => s.player_id === myPlayerId)
  const rows = standings(seats, hand)
  const played = mine && mine.hands_dealt ? Math.round((100 * mine.hands_played) / mine.hands_dealt) : 0
  return (
    <div className="flex flex-col gap-5">
      <div className="flex gap-2.5">
        <Tile label="Session time" value={durationText((now - Date.parse(table.created_at)) / 1000)} />
        <Tile label="Hands played" value={String(table.hand_count)} />
      </div>

      <section className="flex flex-col gap-2">
        <h3 className={SECTION_TITLE}>Your hands</h3>
        {mine && mine.hands_dealt > 0 ? (
          <div className="flex gap-2.5">
            <Tile label="Dealt in" value={String(mine.hands_dealt)} detail={`of ${table.hand_count} hands`} />
            <Tile label="Played" value={String(mine.hands_played)} detail={`${played}% · called, bet or raised`} />
          </div>
        ) : (
          <p className="text-[14px] text-[#c4c7cc]">You haven't been dealt in yet.</p>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className={SECTION_TITLE}>Leaderboard</h3>
        {rows.length ? (
          <table className="w-full text-[14px]">
            <thead>
              <tr className="text-[12px] text-[#9ca3af]">
                <th className="pb-1.5 text-left font-semibold">Player</th>
                <th className="pb-1.5 text-right font-semibold">In</th>
                <th className="pb-1.5 text-right font-semibold">Stack</th>
                <th className="pb-1.5 text-right font-semibold">+/−</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.playerId} className="border-t border-[#26272a]">
                  <td className="max-w-[120px] truncate py-2 pr-2">
                    {name(r.playerId)}
                    {r.playerId === myPlayerId && <span className="text-[#9ca3af]"> (you)</span>}
                    {r.left && <span className="text-[#9ca3af]"> · left</span>}
                  </td>
                  <td className="py-2 text-right text-[#c4c7cc]">{chips(r.boughtIn)}</td>
                  <td className="py-2 text-right">{chips(r.holding)}</td>
                  <td className="py-2 text-right font-semibold" style={{ color: r.net > 0 ? '#7fdc95' : r.net < 0 ? '#fca5a5' : '#d1d5db' }}>
                    {signed(r.net, chips)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-[14px] text-[#c4c7cc]">Nobody has bought in yet.</p>
        )}
        <p className="text-[12px] text-[#9ca3af]">Chips bet in a hand count as yours until it ends.</p>
      </section>
    </div>
  )
}

function MiniGamesTab({
  miniGames,
  current,
  myPlayerId,
  name,
  table,
}: {
  miniGames: MiniGameHistory
  current: PublicHand | null
  myPlayerId: string
  name: (id: string) => string
  table: TableInfo
}) {
  // mini game amounts as "25p" rather than "£0.25"
  const amount = smallChipFormatter(table.mode)
  // the hand that's just ended may not have reloaded yet: use the live copy
  const hands = miniGames.hands.filter((h) => h.handNo !== current?.handNo)
  if (current?.finished && current.side.length) hands.push(current)
  const payouts = miniGamePayouts(hands)
  const totals = miniGameTotals(payouts)
  if (!payouts.length) {
    return (
      <p className="mt-2 text-[15px] text-[#c4c7cc]">
        {miniGames.failed
          ? "Couldn't load the mini games."
          : miniGames.loading && !miniGames.hands.length
            ? 'Loading…'
            : 'Nobody has paid out on a mini game yet. Turn them on in Settings.'}
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-2">
        <h3 className={SECTION_TITLE}>Totals</h3>
        <table className="w-full text-[14px]">
          <thead>
            <tr className="text-[12px] text-[#9ca3af]">
              <th className="pb-1.5 text-left font-semibold">Player</th>
              <th className="pb-1.5 text-right font-semibold">Paid</th>
              <th className="pb-1.5 text-right font-semibold">Won</th>
              <th className="pb-1.5 text-right font-semibold">+/−</th>
            </tr>
          </thead>
          <tbody>
            {totals.map((r) => (
              <tr key={r.playerId} className="border-t border-[#26272a]">
                <td className="max-w-[120px] truncate py-2 pr-2">
                  {name(r.playerId)}
                  {r.playerId === myPlayerId && <span className="text-[#9ca3af]"> (you)</span>}
                </td>
                <td className="py-2 text-right text-[#c4c7cc]">{amount(r.paid)}</td>
                <td className="py-2 text-right text-[#c4c7cc]">{amount(r.received)}</td>
                <td className="py-2 text-right font-semibold" style={{ color: r.net > 0 ? '#7fdc95' : r.net < 0 ? '#fca5a5' : '#d1d5db' }}>
                  {signed(r.net, amount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="flex flex-col gap-2">
        <h3 className={SECTION_TITLE}>Payouts</h3>
        <ol className="flex flex-col gap-2.5">
          {payouts.map((p) => {
            // each payer's shortfall, added up
            const short = new Map<string, number>()
            for (const x of p.payments) if (x.short > 0) short.set(x.from, (short.get(x.from) ?? 0) + x.short)
            return (
              <li key={`${p.handNo}-${p.game}`} className="flex flex-col gap-1 rounded-[10px] border border-[#2b2d31] bg-[#1b1c1e] p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[15px] font-bold text-[#f1e7b8]">
                    {p.game === 'seven_two' ? `7-2: ${name(p.player)} won with ${cardsText(p.cards)}` : `Dice game: ${name(p.player)} lost`}
                  </span>
                  <span className="shrink-0 text-[13px] text-[#9ca3af]">Hand #{p.handNo}</span>
                </div>
                <span className="text-[14px] text-[#e5e7eb]">{payoutText(p, name, amount)}</span>
                {[...short].map(([id, n]) => (
                  <span key={id} className="text-[13px] text-[#9ca3af]">
                    {name(id)} was {amount(n)} short: added to their buy-in.
                  </span>
                ))}
              </li>
            )
          })}
        </ol>
      </section>
    </div>
  )
}

function Switch({ label, on, disabled, onChange }: { label: string; on: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className="relative h-[28px] w-[48px] shrink-0 cursor-pointer rounded-full transition-colors disabled:cursor-default disabled:opacity-50"
      style={{ background: on ? '#e9c46a' : '#3a3c40' }}
    >
      <span
        className="absolute top-[3px] left-[3px] h-[22px] w-[22px] rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.4)] transition-transform"
        style={{ transform: on ? 'translateX(20px)' : 'none' }}
      />
    </button>
  )
}

function SettingRow({ title, detail, children, below }: { title: string; detail: string; children: ReactNode; below?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-[10px] border border-[#2b2d31] bg-[#1b1c1e] p-3.5">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[15px] font-semibold">{title}</span>
          <span className="text-[13px] leading-snug text-[#c4c7cc]">{detail}</span>
        </div>
        {children}
      </div>
      {below}
    </div>
  )
}

/** What a mini game pays each player: one of the preset amounts */
function StakePicker({
  label,
  value,
  chips,
  disabled,
  onChange,
}: {
  label: string
  value: number
  chips: (n: number) => string
  disabled: boolean
  onChange: (stake: number) => void
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1.5">
      {SIDE_GAME_STAKES.map((n) => (
        <button
          key={n}
          role="radio"
          aria-checked={n === value}
          disabled={disabled}
          onClick={() => n !== value && onChange(n)}
          className="h-[34px] flex-1 cursor-pointer rounded-[8px] text-[14px] font-semibold transition-colors disabled:cursor-default disabled:opacity-50"
          style={n === value ? { background: '#e9c46a', color: '#151617' } : { background: '#2b2d31', color: '#d1d5db' }}
        >
          {chips(n)}
        </button>
      ))}
    </div>
  )
}

function SettingsTab({
  table,
  seats,
  myPlayerId,
  busy,
  command,
}: {
  table: TableInfo
  seats: SeatInfo[]
  myPlayerId: string
  busy: boolean
  command: (body: Record<string, unknown>) => void
}) {
  const me = seats.find((s) => s.player_id === myPlayerId && s.status !== 'left')
  // mini game amounts as "25p" rather than "£0.25"
  const amount = smallChipFormatter(table.mode)
  const nitStake = table.nit_stake ?? SIDE_GAME_STAKE
  const sevenTwoStake = table.seven_two_stake ?? SIDE_GAME_STAKE
  const round = table.nit_round as { players: string[]; dice: string[]; stake?: number; last?: boolean } | null
  // a round pays what it started with: a change counts from the next round
  const roundStake = round ? (round.stake ?? SIDE_GAME_STAKE) : nitStake
  const stakeNote = roundStake !== nitStake ? ` ${amount(nitStake)} from the next round.` : ''
  const nitStatus = !table.nit_game
    ? ''
    : round?.last
      ? ` ${round.dice.length} of ${round.players.length - 1} dice won. Switches off when this round ends.${stakeNote}`
      : round
        ? ` ${round.dice.length} of ${round.players.length - 1} dice won.${stakeNote}`
        : ' A round starts with the next hand.'
  const locked = !me || busy
  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-2">
        <h3 className={SECTION_TITLE}>Mini games</h3>
        <SettingRow
          title="Nit game (dice)"
          detail={`One dice fewer than players. Win a pot outright (not a split) to take one. The last player without a dice pays everyone ${amount(roundStake)}.${nitStatus}`}
          below={
            <StakePicker label="Nit game pays" value={nitStake} chips={amount} disabled={locked} onChange={(n) => command({ type: 'side_games', nitStake: n })} />
          }
        >
          <Switch label="Nit game" on={table.nit_game && !round?.last} disabled={locked} onChange={(on) => command({ type: 'side_games', nit: on })} />
        </SettingRow>
        <SettingRow
          title="7-2 game"
          detail={`Win a pot outright (not a split) with 7-2 (suited or not) and everyone in the hand pays you ${amount(sevenTwoStake)}.`}
          below={
            <StakePicker
              label="7-2 game pays"
              value={sevenTwoStake}
              chips={amount}
              disabled={locked}
              onChange={(n) => command({ type: 'side_games', sevenTwoStake: n })}
            />
          }
        >
          <Switch label="7-2 game" on={table.seven_two_game} disabled={locked} onChange={(on) => command({ type: 'side_games', sevenTwo: on })} />
        </SettingRow>
        <p className="text-[12px] text-[#9ca3af]">
          {me ? 'Changes apply to everyone at the table, from the next hand.' : 'Sit down to change these.'} Short of the money? The rest
          is added to your buy-in.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h3 className={SECTION_TITLE}>Your cards</h3>
        <SettingRow title="Always show my cards" detail="Turned over for everyone at the end of every hand you play.">
          <Switch label="Always show my cards" on={!!me?.auto_show} disabled={!me || busy} onChange={(on) => command({ type: 'auto_show', on })} />
        </SettingRow>
      </section>
    </div>
  )
}
