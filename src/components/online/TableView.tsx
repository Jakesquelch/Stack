import { AnimatePresence, motion } from 'motion/react'
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import type { LogEntry } from '../../../supabase/functions/_shared/poker/engine.ts'
import { DEFAULT_BUY_IN, nextHandDelay } from '../../../supabase/functions/_shared/poker/table.ts'
import { showError } from '../../lib/errors'
import { parsePounds } from '../../lib/money'
import {
  chipFormatter,
  type HandHistory,
  type MiniGameHistory,
  type OnlineSeat,
  type OnlineTable,
  PokerCommandError,
  type PublicHand,
  stakes,
  type TableChat,
  useNow,
} from '../../lib/online'
import { isMuted, play, setMuted, unlockSound } from '../../lib/sounds'
import { type Pending, pendingEntry, withPending } from '../../lib/tableStory'
import {
  betPosition,
  clockInfo,
  DEALER_BUTTON_SIZE,
  dealerPosition,
  DIE_SIZE,
  diceRow,
  dieAtPlate,
  dieSlot,
  mmss,
  nitView,
  type Point,
  seatPositions,
  sideAnnouncements,
  sidePaidOut,
  sidePayments,
  STAGE,
} from '../../lib/tableView'
import { useChatAlerts } from '../../lib/useChatAlerts'
import { useStory } from '../../lib/useStory'
import { ActionBar, type BetAction, CheckFoldBox, ShowBar } from './ActionBar'
import { ChatButton, ChatPanel, ChatPreview } from './Chat'
import { BuyInDialog, GOLD_BUTTON, LoungeDialog, PLAIN_BUTTON } from './BuyInDialog'
import { VersionNote } from '../VersionNote'
import { GamePanel, PANEL_WIDTH, type PanelTab } from './GamePanel'
import { BetChip, NamePlate, PaidOut, PayoutChips, type PlateInfo } from './NamePlate'
import { CardSpace, FlipCard } from './PlayingCard'

const MAX_SEATS = 9
/** The options drawer's buttons (Sit out, Top up) */
const DRAWER_BUTTON =
  'min-h-11 cursor-pointer rounded-lg border border-[#44474c] bg-[#1b1c1e] px-[18px] text-[15px] font-semibold disabled:cursor-default disabled:opacity-50'
/** Where the dealer sits (cards fly from here) and where the pot is */
const DEALER: Point = { x: 640, y: 300 }
const POT: Point = { x: 640, y: 367 }

export type TableInfo = Pick<
  OnlineTable,
  | 'mode'
  | 'small_blind'
  | 'big_blind'
  | 'min_buy_in'
  | 'max_buy_in'
  | 'turn_seconds'
  | 'status'
  | 'closing'
  | 'next_hand_at'
  | 'hand_count'
  | 'game_id'
  | 'nit_game'
  | 'seven_two_game'
  | 'nit_stake'
  | 'seven_two_stake'
  | 'nit_round'
  | 'created_at'
>
export type SeatInfo = Pick<
  OnlineSeat,
  | 'player_id'
  | 'seat_order'
  | 'stack'
  | 'status'
  | 'time_bank_ms'
  | 'bought_in'
  | 'cashed_out'
  | 'pending_top_up'
  | 'sit_out_next_hand'
  | 'leave_after_hand'
  | 'leaving'
  | 'auto_show'
  | 'hands_dealt'
  | 'hands_played'
>

/** The charcoal room: a fixed 1280×800 stage, scaled to fill the window */
export function Room({ children }: { children: ReactNode }) {
  const [scale, setScale] = useState(1)
  useLayoutEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / STAGE.width, window.innerHeight / STAGE.height))
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])
  return (
    <div className="fixed inset-0 overflow-hidden bg-[#26272a] font-[Inter,system-ui,sans-serif] text-[#f3f4f6] tabular-nums">
      <div
        className="absolute top-1/2 left-1/2 origin-center"
        style={{ width: STAGE.width, height: STAGE.height, transform: `translate(-50%, -50%) scale(${scale})` }}
      >
        {children}
      </div>
    </div>
  )
}

function parserFor(mode: string) {
  return mode === 'real'
    ? parsePounds
    : (text: string) => {
        const t = text.trim().replace(/,/g, '')
        return /^\d+$/.test(t) ? Number(t) : null
      }
}

/** Plays the sound for a beat of the story */
function playBeat(beat: NonNullable<ReturnType<typeof useStory>['beat']>, iWon: boolean) {
  switch (beat.kind) {
    case 'deal': // dealt in silence (the card-slide sound was too much)
      break
    case 'log': {
      const t = beat.entry.type
      if (t === 'check' || t === 'timeout_check') play('check')
      else if (t === 'fold' || t === 'timeout_fold') play('fold')
      else if (t !== 'return_uncalled' && t !== 'post_sb' && t !== 'post_bb') play('chips')
      break
    }
    case 'sweep': // bets go into the pot in silence
      break
    case 'board': // the flop, turn and river are dealt in silence
      break
    case 'payout':
      // only your own wins make a sound
      if (iWon) play('win')
      break
    case 'side': // the mini games paying out
      play('chips')
      break
  }
}

export function TableView({
  table: t,
  seats: liveSeats,
  hand: serverHand,
  myPlayerId,
  myCards,
  nameOf,
  serverNow,
  send,
  onBack,
  history,
  miniGames,
  chat,
  extra,
}: {
  table: TableInfo
  seats: SeatInfo[]
  hand: PublicHand | null
  myPlayerId: string
  myCards: string[] | null
  nameOf: (id: string) => string
  serverNow: () => number
  /** Sends a command; throws PokerCommandError if refused */
  send: (body: Record<string, unknown>) => Promise<unknown>
  onBack: () => void
  /** Finished hands for the game settings panel's hand history */
  history: HandHistory
  /** Finished hands where a mini game did something, for the panel's mini games history */
  miniGames: MiniGameHistory
  /** The table chat */
  chat: TableChat
  /** Anything else to draw on the stage (the demo's controls) */
  extra?: ReactNode
}) {
  const chips = useMemo(() => chipFormatter(t.mode), [t.mode])
  const parseChips = parserFor(t.mode)

  // ---- your action shows the moment you click; the server's version replaces it
  const [pending, setPending] = useState<Pending | null>(null)
  const [busy, setBusy] = useState(false)
  const shownHand = useMemo(() => (serverHand ? withPending(serverHand, pending) : null), [serverHand, pending])
  const { scene, beat, beatKey, settled } = useStory(shownHand, chips)

  const run = async (body: Record<string, unknown>, optimistic?: LogEntry) => {
    if (optimistic && serverHand) setPending({ handNo: serverHand.handNo, seq: serverHand.log.length, entry: optimistic })
    setBusy(true)
    try {
      await send(body)
      return true
    } catch (e) {
      setPending(null)
      // someone else acted first: the live update shows what happened
      if (!(e instanceof PokerCommandError && e.code === 'state_changed')) showError(e)
      return false
    } finally {
      setBusy(false)
    }
  }
  // the server has caught up with the pending action (or moved on without it)
  if (pending && serverHand && (serverHand.handNo !== pending.handNo || serverHand.log.length > pending.seq)) setPending(null)

  // ---- session ended mid-hand: the server finishes the table (and cashes everyone out) the moment
  // that hand ends, so hold the table, with its seats as they were, for as long as the pause before a
  // next hand would have been (counted from when the hand ended, like the server's)
  const [endedMidHand, setEndedMidHand] = useState(false)
  if (t.closing && !endedMidHand) setEndedMidHand(true)
  const cashedOut = endedMidHand && liveSeats.every((s) => s.status === 'left')
  const [heldSeats, setHeldSeats] = useState(liveSeats)
  if (!cashedOut && heldSeats !== liveSeats) setHeldSeats(liveSeats)
  const ended = t.status === 'finished'
  const lastHand = endedMidHand && serverHand?.finished ? serverHand : null
  const [resultsDue, setResultsDue] = useState(false)
  useEffect(() => {
    if (!lastHand) return
    const id = setTimeout(() => setResultsDue(true), nextHandDelay(lastHand, lastHand.side))
    return () => clearTimeout(id)
    // timed from the hand ending, not restarted by later updates to it (someone showing their cards)
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [lastHand?.handNo])
  // and never before the hand has finished playing out
  const showResults = ended && (!endedMidHand || !serverHand || (resultsDue && settled))
  const allSeats = cashedOut ? heldSeats : liveSeats

  const seated = allSeats.filter((s) => s.status !== 'left')
  const me = seated.find((s) => s.player_id === myPlayerId) ?? null
  // left earlier this session with chips: sitting down again carries on with them (see sit in table.ts)
  const carryOn = me ? 0 : (allSeats.find((s) => s.player_id === myPlayerId)?.cashed_out ?? 0)
  const h = shownHand
  const handLive = !!h && !h.finished
  const inHandPlayer = h?.players.find((p) => p.id === myPlayerId) ?? null
  const myTurn = handLive && settled && !pending && h.legal?.playerId === myPlayerId
  const now = useNow(serverNow, 250, handLive || !!t.next_hand_at)
  const clock = h && settled ? clockInfo(h.clock, now, t.turn_seconds) : null

  const [dialog, setDialog] = useState<null | 'sit' | 'top_up' | 'menu' | 'end' | 'leave'>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const [panelTab, setPanelTab] = useState<PanelTab>('hand')
  const [drawerOpen, setDrawerOpen] = useState(true)
  const [muted, setMutedState] = useState(isMuted)
  const [chatOpen, setChatOpen] = useState(false)
  const chatAlerts = useChatAlerts(chat, chatOpen, myPlayerId)

  // ---- sounds: browsers only allow them after a click, so any click on the table unlocks them
  useEffect(() => {
    window.addEventListener('pointerdown', unlockSound, { once: true })
    return () => window.removeEventListener('pointerdown', unlockSound)
  }, [])

  // ---- sounds: each beat as it's shown, your turn, 10s left; and the tab title
  const iWon = (scene?.players[myPlayerId]?.won ?? 0) > 0
  const lastBeat = useRef<string | null>(null)
  useEffect(() => {
    if (beat && beatKey !== lastBeat.current) playBeat(beat, iWon)
    lastBeat.current = beatKey
  }, [beat, beatKey, iWon])
  // your turn has no sound (the action bar sliding up and the glow are the cue)
  const turnKey = myTurn ? `${h!.handNo}-${h!.log.length}` : null
  const ticked = useRef<string | null>(null)
  useEffect(() => {
    if (turnKey && clock && clock.playerId === myPlayerId && clock.secondsLeft <= 10 && clock.secondsLeft > 0 && ticked.current !== turnKey) {
      ticked.current = turnKey
      play('tick')
    }
  }, [turnKey, clock, myPlayerId])
  useEffect(() => {
    if (!myTurn) {
      document.title = 'Stack'
      return
    }
    let on = false
    const id = setInterval(() => {
      on = !on && document.hidden
      document.title = on ? '● Your turn' : 'Stack'
    }, 1000)
    return () => {
      clearInterval(id)
      document.title = 'Stack'
    }
  }, [myTurn])

  const act = (action: BetAction) => {
    if (!h) return
    play('press')
    void run({ type: 'act', handNo: h.handNo, seq: h.log.length, action }, pendingEntry(h, action) ?? undefined)
  }

  // ---- Check / Fold ticked in advance: the moment it's your turn, check if you can, otherwise fold.
  // One go only (it unticks once it acts), and it's for this hand only.
  const [checkFoldHand, setCheckFoldHand] = useState<number | null>(null)
  const checkFold = !!h && checkFoldHand === h.handNo
  // not while your own action is on its way: the pending fold or all-in is only in the log, not in players yet
  const canPreAct = handLive && !myTurn && !pending && !!inHandPlayer && !inHandPlayer.folded && !inHandPlayer.allIn
  useEffect(() => {
    if (!myTurn || !checkFold || busy || !h?.legal) return
    // your turn arriving comes from the server, so this has to be an effect, not a click handler
    // oxlint-disable-next-line react/set-state-in-effect
    setCheckFoldHand(null)
    act(h.legal.canCheck ? { type: 'check' } : { type: 'fold' })
    // only reacts to your turn arriving (act reads the latest hand)
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [myTurn, checkFold, busy])

  if (showResults) return <Results table={t} seats={liveSeats} name={nameOf} chips={chips} myPlayerId={myPlayerId} />

  // ---- seats round the table, starting from me (or leaving the bottom free for watchers)
  const start = me ? seated.indexOf(me) : 0
  const ring = seated.map((_, i) => seated[(start + i) % seated.length])
  const spots = seatPositions(ring.length, !!me)
  const spotOf = (id: string) => spots[ring.findIndex((s) => s.player_id === id)]
  const buttonId = h ? h.players[h.button]?.id : null
  const buttonSpot = ring.findIndex((s) => s.player_id === buttonId)
  const dealerAt = buttonSpot >= 0 ? dealerPosition(spots, buttonSpot, !!me) : null
  const n = h?.players.length ?? 0
  /** Seconds until each of a player's two cards arrives: one at a time, starting left of the button */
  const dealDelays = (id: string) => {
    if (!h) return [0, 0]
    const k = (h.players.findIndex((p) => p.id === id) - h.button - 1 + n) % n
    return [k * 0.09, (n + k) * 0.09]
  }
  const winners = scene?.paidOut ? Object.entries(h?.result?.payouts ?? {}) : []
  const winningCards = new Set(
    scene?.paidOut && h?.result && !h.result.uncontested ? winners.flatMap(([id]) => h.result!.shown[id]?.best ?? []) : [],
  )

  const plateFor = (s: SeatInfo, at: Point): PlateInfo => {
    const p = h?.players.find((x) => x.id === s.player_id)
    const sp = p ? scene?.players[p.id] : undefined
    const isMe = s.player_id === myPlayerId
    const won = sp?.won ?? 0
    const shown = h?.result?.shown[s.player_id]
    const playerClock = clock && handLive && clock.playerId === s.player_id ? clock : null
    const atShowdown = !!sp?.showCards && !!p?.hole
    // shown by choice after the hand: null for a card still face down (older hands have no `revealed`)
    const revealed = scene?.paidOut ? h?.revealed?.[s.player_id] : undefined
    const hasCards = !!p && !!scene?.dealt && (!sp?.folded || atShowdown || !!revealed)
    const faceUp = atShowdown || !!revealed
    let badge: string | null = null
    if (won > 0) badge = shown && scene?.showdown ? `Wins ${chips(won)} · ${shown.name}` : `Wins ${chips(won)}`
    else if (shown && sp?.showCards) badge = shown.name
    else if (s.leaving || s.leave_after_hand) badge = 'Leaving'
    else if (s.status === 'sitting_out') badge = 'Sitting out'
    else if (sp?.allIn && handLive) badge = 'All-in'
    else if (s.stack === 0 && !p) badge = 'Out of chips'
    return {
      playerId: s.player_id,
      name: nameOf(s.player_id),
      stack: sp ? sp.stack : s.stack,
      cards: hasCards ? (atShowdown ? p!.hole! : (revealed ?? [null, null])) : null,
      cardsFaceUp: faceUp,
      liftCards: atShowdown ? p!.hole!.map((c) => winningCards.has(c)) : [false, false],
      dealDelays: dealDelays(s.player_id),
      dealFrom: { x: DEALER.x - (at.x - 107), y: DEALER.y - (at.y - 38) },
      dimmed: s.status === 'sitting_out' || (!!sp?.folded && handLive) || (s.stack === 0 && !p),
      badge,
      lastAction: sp?.lastAction ?? null,
      isMe,
      isWinner: won > 0,
      clock: playerClock
        ? {
            fraction: playerClock.fraction,
            level: playerClock.level,
            label:
              playerClock.phase === 'bank'
                ? `Time bank ${mmss(playerClock.secondsLeft)}`
                : playerClock.phase === 'grace'
                  ? `Reconnecting… ${mmss(playerClock.secondsLeft)}`
                  : null,
          }
        : null,
      handNo: h?.handNo ?? null,
    }
  }

  const nextHandIn = t.next_hand_at ? Math.max(0, Math.ceil((Date.parse(t.next_hand_at) - now) / 1000)) : null
  const readyCount = seated.filter((s) => s.status === 'active' && s.stack > 0).length
  // the first hand waits for someone seated to press Start, so players can wait for the rest to sit down
  const notStarted = t.status === 'open' && !t.closing && t.hand_count === 0
  const canStart = notStarted && readyCount >= 2
  const nit = nitView(t, h, !!scene?.paidOut, readyCount)
  const announcements = scene?.sidePaid && h ? sideAnnouncements(h.side, nameOf, chips) : []
  const payments = scene?.sidePaid && h ? sidePayments(h.side) : []
  const paidOut = scene?.sidePaid && h ? [...sidePaidOut(h.side)] : []
  const myStatus = (() => {
    if (!clock || clock.playerId !== myPlayerId) return ''
    const bank = me ? ` · time bank ${mmss(me.time_bank_ms / 1000)}` : ''
    return clock.phase === 'bank' ? `Using time bank: ${mmss(clock.secondsLeft)} left` : `${clock.secondsLeft}s left${bank} · keys F / C / R`
  })()
  const waitingText = (() => {
    if (ended) return settled ? 'Session over: the results are next' : 'The session ends after this hand'
    if (t.closing) return 'The session ends after this hand'
    if (handLive) return settled && h.legal && h.legal.playerId !== myPlayerId ? `Waiting for ${nameOf(h.legal.playerId)}…` : ''
    if (scene && !settled) return ''
    if (notStarted && readyCount >= 2) return me ? "Start the game once everyone's sat down" : 'Waiting for the game to start'
    if (nextHandIn !== null && readyCount >= 2) return nextHandIn > 0 ? `Next hand in ${nextHandIn}s` : 'Dealing…'
    if (readyCount < 2) {
      if (seated.length < 2) return 'Waiting for another player to sit down'
      const broke = seated.filter((s) => s.stack === 0 && s.pending_top_up === 0 && s.player_id !== myPlayerId)
      if (broke.length) return `Waiting for ${broke.map((s) => nameOf(s.player_id)).join(' and ')} to top up`
      // you're the one out of chips: the Top up prompt says so
      if (me && me.stack === 0 && me.pending_top_up === 0) return ''
      return 'Waiting for players to come back'
    }
    return ''
  })()

  const maxTopUp = me ? t.max_buy_in - me.stack - me.pending_top_up - (handLive ? (inHandPlayer?.totalBet ?? 0) : 0) : 0
  const command =(body: Record<string, unknown>, after?: () => void) => {
    void run(body).then((ok) => ok && after?.())
  }
  const potText = (() => {
    if (!h) return 'Waiting for the first hand'
    if (scene?.paidOut)
      return winners.map(([id, won]) => `${id === myPlayerId ? 'You win' : `${nameOf(id)} wins`} ${chips(won)}`).join(' · ')
    return scene && scene.pot > 0 ? `Pot: ${chips(scene.pot)}` : ''
  })()
  const myScene = scene?.players[myPlayerId]
  // once the hand is over (and you've seen it play out), you can show cards that aren't face up yet
  const myRevealed = h?.revealed?.[myPlayerId] ?? []
  const myHidden = [0, 1].filter((i) => !myRevealed[i])
  /**
   * My cards once the pot is paid: if I won, both move forward, gold if they're in the winning hand (both
   * when nobody else was left, as there's no hand to compare). A card I chose to show has a red edge
   * instead, as feedback that the table can see it.
   */
  const myEdge = (i: number): 'gold' | 'red' | null => {
    if (myRevealed[i]) return 'red'
    if (iWon && (h?.result?.uncontested || winningCards.has(myCards?.[i] ?? ''))) return 'gold'
    return null
  }
  const canShow = !!h?.finished && !!inHandPlayer && !!scene?.paidOut && settled && !!myCards && !h.result?.shown[myPlayerId] && myHidden.length > 0

  return (
    <Room>
      {/* top bar */}
      <div className="absolute inset-x-0 top-0 z-[15] flex h-[52px] items-center justify-between border-b border-[#34363a] bg-[#0e0f10] pr-3 pl-2">
        <div className="flex items-center gap-2">
          <button
            aria-label="Menu"
            aria-expanded={dialog === 'menu'}
            onClick={() => {
              setDialog(dialog === 'menu' ? null : 'menu')
              setChatOpen(false)
            }}
            className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border-2 border-[#e5e7eb] text-[#e5e7eb]"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <button
            aria-label={muted ? 'Turn sounds on' : 'Mute sounds'}
            aria-pressed={muted}
            onClick={() => {
              setMuted(!muted)
              setMutedState(!muted)
              unlockSound()
            }}
            className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-[10px] border border-[#3a3c40] bg-[#1a1b1d] text-[#e5e7eb]"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M11 5L6 9H2v6h4l5 4V5z" />
              {muted ? <path d="M22 9l-6 6M16 9l6 6" /> : <path d="M15.5 8.5a5 5 0 010 7" />}
            </svg>
          </button>
          <ChatButton
            open={chatOpen}
            unseen={chatAlerts.unseen}
            onClick={() => {
              setChatOpen(!chatOpen)
              if (dialog === 'menu') setDialog(null)
            }}
          />
        </div>
        <div className="text-[17px] font-semibold text-[#f9fafb]">
          Stack Online · {stakes(t)}
          {t.mode === 'casual' && <span className="ml-2 text-[13px] font-medium text-[#c4c7cc]">casual</span>}
        </div>
        <button
          onClick={() => setPanelOpen(!panelOpen)}
          aria-pressed={panelOpen}
          className="flex min-h-11 cursor-pointer items-center gap-2 rounded-[10px] border px-3.5 text-[14px] font-semibold"
          style={{ background: panelOpen ? '#33353a' : '#1a1b1d', borderColor: panelOpen ? '#e9c46a' : '#3a3c40' }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
            <circle cx="16" cy="6" r="2" />
            <circle cx="10" cy="12" r="2" />
            <circle cx="18" cy="18" r="2" />
          </svg>
          Game settings
        </button>
      </div>

      <AnimatePresence>
        {chatOpen && <ChatPanel chat={chat} name={nameOf} myPlayerId={myPlayerId} onClose={() => setChatOpen(false)} />}
      </AnimatePresence>
      {!chatOpen && dialog !== 'menu' && <ChatPreview message={chatAlerts.preview} name={nameOf} onOpen={() => setChatOpen(true)} />}

      {dialog === 'menu' && (
        <div className="absolute top-[56px] left-2 z-[16] flex w-60 flex-col rounded-xl border border-[#3a3c40] bg-[#1b1c1e] p-1.5 shadow-[0_16px_40px_rgba(0,0,0,0.6)]" role="menu">
          <button role="menuitem" className="min-h-11 cursor-pointer rounded-lg px-3 text-left hover:bg-[#26272a]" onClick={onBack}>
            Back to Stack
          </button>
          {me && (
            <button role="menuitem" className="min-h-11 cursor-pointer rounded-lg px-3 text-left hover:bg-[#26272a]" onClick={() => setDialog('leave')}>
              Leave table
            </button>
          )}
          <button role="menuitem" className="min-h-11 cursor-pointer rounded-lg px-3 text-left text-[#fca5a5] hover:bg-[#26272a]" onClick={() => setDialog('end')}>
            End session
          </button>
          <div className="mt-1 border-t border-[#2b2d31] px-1 pt-2 pb-1">
            <VersionNote table />
          </div>
        </div>
      )}

      {/* the table */}
      <div className="absolute top-[82px] left-[190px] h-[460px] w-[900px] rounded-[230px] bg-[#151617] shadow-[0_0_0_1px_#3a3c40,0_20px_50px_rgba(0,0,0,0.45)]">
        <div className="absolute inset-5 rounded-[210px] bg-[#1d7a3a]" />
        <div className="absolute inset-[52px] rounded-[178px] bg-[radial-gradient(ellipse_at_50%_40%,#1f7a3b_0%,#186a32_55%,#145a2a_100%)] shadow-[0_0_0_1px_rgba(255,255,255,0.06),inset_0_0_40px_rgba(0,0,0,0.25)]" />
        {/* centred between the pot and your cards */}
        <div className="pointer-events-none absolute inset-x-0 top-[305px] flex flex-col items-center gap-1.5" aria-hidden="true">
          {/* your dealer button sits between the T and the A: change BETWEEN_T_AND_A (tableView.ts) with this */}
          <div className="text-[48px] font-extrabold tracking-[0.18em] text-black/25">STACK</div>
          {/* hidden behind your cards when you're seated (the stakes are in the header anyway) */}
          {!me && <div className="text-[16px] font-medium text-white/15">No Limit Hold'em · {stakes(t)}</div>}
        </div>
      </div>

      {/* the board, then the pot under it */}
      <div className="absolute inset-x-0 top-[236px] flex flex-col items-center gap-2.5">
        <div className="relative flex gap-2">
          {Array.from({ length: 5 }, (_, i) => (
            <CardSpace key={i} />
          ))}
          <div className="absolute inset-0 flex gap-2">
            <AnimatePresence>
              {scene?.board.map((card, i) => (
                <FlipCard
                  key={`${h!.handNo}-${card}`}
                  card={card}
                  faceUp
                  size="board"
                  from={{ x: DEALER.x - (448 + i * 84), y: -40 }}
                  delay={i < 3 ? i * 0.14 : 0}
                  lift={winningCards.has(card)}
                  edge={winningCards.has(card) ? 'gold' : null}
                />
              ))}
            </AnimatePresence>
          </div>
        </div>
        <motion.div
          key={potText}
          className="min-h-[30px] rounded-full bg-black/30 px-3.5 py-1 text-[15px] font-semibold text-[#f1e7b8] empty:invisible"
          initial={{ scale: 0.92, opacity: 0.6 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 0.25 }}
          aria-live="polite"
        >
          {potText}
        </motion.div>
      </div>

      {/* the dealer button, on the felt in front of whoever has it; slides round as it moves */}
      {dealerAt && (
        <motion.div
          className="absolute flex items-center justify-center rounded-full bg-white text-[12px] font-extrabold text-[#111827] shadow-[0_2px_6px_rgba(0,0,0,0.5)]"
          style={{ width: DEALER_BUTTON_SIZE, height: DEALER_BUTTON_SIZE }}
          initial={false}
          animate={{ left: dealerAt.x - DEALER_BUTTON_SIZE / 2, top: dealerAt.y - DEALER_BUTTON_SIZE / 2 }}
          transition={{ duration: 0.5, ease: 'easeInOut' }}
          aria-label="Dealer button"
        >
          D
        </motion.div>
      )}

      {/* the nit game's dice: along the top rail until won, then on the winner's plate by their stack */}
      {nit &&
        Array.from({ length: nit.count }, (_, i) => {
          const holder = nit.holders[i]
          const onRail = Array.from({ length: nit.count }, (_, j) => j).filter((j) => !(nit.holders[j] && spotOf(nit.holders[j])))
          // the row stays where the full set fits, with the dice still to be won centred in it
          const at = onRail.includes(i)
            ? dieSlot(onRail.indexOf(i), onRail.length, diceRow(nit.count, spots, !!me))
            : dieAtPlate(spotOf(holder))
          return (
            <motion.div
              key={`die-${i}`}
              className="absolute z-[3]"
              style={{ width: DIE_SIZE, height: DIE_SIZE }}
              initial={false}
              animate={{ left: at.x - DIE_SIZE / 2, top: at.y - DIE_SIZE / 2, rotate: !onRail.includes(i) ? 0 : -8 + (i % 3) * 8 }}
              transition={{ duration: 0.7, ease: [0.3, 0.9, 0.3, 1] }}
              aria-label={onRail.includes(i) ? 'A dice still to be won' : `${nameOf(holder)} has a dice`}
              role="img"
            >
              <Die face={(i % 6) + 1} />
            </motion.div>
          )
        })}

      {/* the mini games paying out: chips fly from each payer to each player they pay */}
      <AnimatePresence>
        {payments.map((p, i) =>
          spotOf(p.from) && spotOf(p.to) ? (
            <PayoutChips key={`side-${h!.handNo}-${i}`} from={spotOf(p.from)} to={spotOf(p.to)} amount={chips(p.amount)} delay={0.3 + i * 0.18} labelOnArrival />
          ) : null,
        )}
      </AnimatePresence>
      {paidOut.map(([id, amount]) =>
        spotOf(id) ? <PaidOut key={`paid-${h!.handNo}-${id}`} at={spotOf(id)} amount={chips(amount)} /> : null,
      )}

      {/* the mini games paying out: who pays whom */}
      <AnimatePresence>
        {announcements.length > 0 && (
          <motion.div
            key={`side-${h!.handNo}`}
            className="absolute top-[388px] left-1/2 z-[6] flex w-[660px] -translate-x-1/2 flex-col gap-1.5"
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.2 } }}
            transition={{ type: 'spring', stiffness: 380, damping: 28 }}
            aria-live="polite"
          >
            {announcements.map((a, i) => (
              <div key={i} className="rounded-xl border border-[#e9c46a] bg-[#141516]/95 px-4 py-2 text-center shadow-[0_12px_30px_rgba(0,0,0,0.55)]">
                <div className="text-[17px] font-bold text-[#f6d27a]">{a.title}</div>
                <div className="mt-0.5 text-[14px] text-[#e5e7eb]">{a.detail}</div>
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {/* bets in front of players: out from the plate, then into the pot */}
      <AnimatePresence>
        {scene &&
          ring.map((s, i) => {
            const bet = scene.players[s.player_id]?.streetBet ?? 0
            if (bet <= 0) return null
            const at = betPosition(spots[i], !!me && i === 0)
            return <BetChip key={`${h!.handNo}-${scene.street}-${s.player_id}`} at={at} from={spots[i]} to={POT} amount={chips(bet)} />
          })}
      </AnimatePresence>

      {/* the pot going to the winner(s) */}
      <AnimatePresence>
        {winners.map(([id, won], i) =>
          spotOf(id) ? <PayoutChips key={`${h!.handNo}-${id}`} from={POT} to={spotOf(id)} amount={chips(won)} delay={i * 0.25} /> : null,
        )}
      </AnimatePresence>

      {/* my cards, fanned behind my plate */}
      {me && (
        <div className="absolute flex" style={{ left: spots[0].x - 81, top: spots[0].y - 134 }}>
          <AnimatePresence>
            {inHandPlayer &&
              scene?.dealt &&
              [0, 1].map((i) => (
                <FlipCard
                  key={`${h!.handNo}-mine-${i}`}
                  card={myCards?.[i] ?? null}
                  faceUp
                  size="mine"
                  from={{ x: DEALER.x - (spots[0].x - 81 + 42 + i * 84), y: DEALER.y - (spots[0].y - 134 + 59) }}
                  delay={dealDelays(myPlayerId)[i]}
                  rotate={i === 0 ? -6 : 6}
                  lift={iWon}
                  edge={myEdge(i)}
                  dim={!!myScene?.folded}
                />
              ))}
          </AnimatePresence>
        </div>
      )}

      {ring.map((s, i) => (
        <NamePlate key={s.player_id} at={spots[i]} info={plateFor(s, spots[i])} chips={chips} />
      ))}

      {/* status line under the table */}
      <AnimatePresence>
        {waitingText && !myTurn && me && (
          <motion.div
            key={waitingText}
            className="absolute inset-x-0 top-[650px] text-center text-[15px] text-[#d1d5db]"
            aria-live="polite"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            {waitingText}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ===== seated (nothing to do once the session is over and its last hand is playing out) ===== */}
      {me && !ended && (
        <>
          <div
            className="absolute z-[5] flex flex-col items-end gap-2 transition-[right,bottom] duration-300"
            style={{ bottom: drawerOpen ? 80 : 16, right: panelOpen ? PANEL_WIDTH + 16 : 16 }}
          >
            <AnimatePresence mode="wait">
              {myTurn && h && !checkFold ? (
                <motion.div
                  key={`turn-${h.handNo}-${h.log.length}`}
                  initial={{ y: 40, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: 24, opacity: 0, transition: { duration: 0.15 } }}
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                >
                  <ActionBar hand={h} chips={chips} parseChips={parseChips} pending={busy} status={myStatus} onAct={act} />
                </motion.div>
              ) : canPreAct || checkFold ? (
                <motion.div
                  key="check-fold"
                  initial={{ y: 40, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: 24, opacity: 0, transition: { duration: 0.15 } }}
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                >
                  <CheckFoldBox checked={checkFold} onChange={(on) => setCheckFoldHand(on && h ? h.handNo : null)} />
                </motion.div>
              ) : canShow && h ? (
                <motion.div
                  key={`show-${h.handNo}`}
                  initial={{ y: 40, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: 24, opacity: 0, transition: { duration: 0.15 } }}
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                >
                  <ShowBar
                    cards={myCards!}
                    hidden={myHidden}
                    pending={busy}
                    onShow={(cards) => {
                      play('press')
                      command({ type: 'show', cards })
                    }}
                  />
                </motion.div>
              ) : canStart ? (
                <motion.div key="start" initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 24, opacity: 0, transition: { duration: 0.15 } }}>
                  <button
                    className={`${GOLD_BUTTON} min-h-16 min-w-[260px] text-[19px]`}
                    disabled={busy}
                    onClick={() => {
                      play('press')
                      command({ type: 'start' })
                    }}
                  >
                    Start game
                  </button>
                </motion.div>
              ) : me.status === 'sitting_out' || (me.stack === 0 && me.pending_top_up === 0 && !(handLive && inHandPlayer)) ? (
                <motion.div key="away" className="flex w-[470px] flex-col items-end gap-2" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                  <p className="text-[15px] text-[#d1d5db]">
                    {me.stack === 0 ? "You're out of chips. Top up to keep playing." : "You're sitting out. You'll post the big blind when you come back."}
                  </p>
                  {me.stack === 0 ? (
                    <button className={GOLD_BUTTON} onClick={() => setDialog('top_up')}>
                      Top up
                    </button>
                  ) : (
                    <button className={GOLD_BUTTON} disabled={busy} onClick={() => command({ type: 'back' })}>
                      I'm back
                    </button>
                  )}
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>

          <button
            onClick={() => setDrawerOpen(!drawerOpen)}
            aria-label={drawerOpen ? 'Hide table options' : 'Show table options'}
            aria-expanded={drawerOpen}
            className="absolute left-5 z-[5] flex h-12 w-12 cursor-pointer items-center justify-center text-[#f3f4f6]"
            style={{ bottom: drawerOpen ? 78 : 12 }}
          >
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {drawerOpen ? (
                <>
                  <path d="M6 5l6 6 6-6" />
                  <path d="M6 11l6 6 6-6" />
                </>
              ) : (
                <>
                  <path d="M6 13l6-6 6 6" />
                  <path d="M6 19l6-6 6 6" />
                </>
              )}
            </svg>
          </button>

          <AnimatePresence>
            {drawerOpen && (
              <motion.div
                className="absolute inset-x-0 bottom-0 z-[5] flex h-[68px] items-center gap-8 border-t border-[#34363a] bg-[#0e0f10] px-7"
                initial={{ y: 68 }}
                animate={{ y: 0 }}
                exit={{ y: 68 }}
                transition={{ duration: 0.25, ease: 'easeOut' }}
              >
                {me.status !== 'sitting_out' && (
                  <button
                    className={`${DRAWER_BUTTON} ${me.sit_out_next_hand ? 'border-[#e9c46a] text-[#e9c46a]' : ''}`}
                    aria-pressed={me.sit_out_next_hand}
                    disabled={busy}
                    onClick={() => command({ type: 'sit_out', on: !me.sit_out_next_hand })}
                  >
                    {me.sit_out_next_hand ? 'Sitting out after this hand' : 'Sit out'}
                  </button>
                )}
                <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[16px]">
                  <input
                    type="checkbox"
                    checked={me.leave_after_hand}
                    disabled={busy}
                    onChange={() => command({ type: 'leave_after_hand', on: !me.leave_after_hand })}
                    className="m-0 h-[22px] w-[22px] accent-[#e9c46a]"
                  />
                  Leave after this hand
                </label>
                <button
                  className={`ml-auto ${DRAWER_BUTTON}`}
                  disabled={maxTopUp <= 0}
                  onClick={() => setDialog('top_up')}
                >
                  {me.pending_top_up > 0 ? `Top up (+${chips(me.pending_top_up)} next hand)` : 'Top up'}
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </>
      )}

      {/* ===== watching ===== */}
      {!me && (
        <div className="absolute inset-x-0 bottom-9 flex flex-col items-center gap-2.5">
          {waitingText && (
            <p className="mb-3 text-[15px] text-[#d1d5db]" aria-live="polite">
              {waitingText}
            </p>
          )}
          <button
            className={`${GOLD_BUTTON} min-h-16 min-w-[260px] text-[19px]`}
            disabled={seated.length >= MAX_SEATS || t.closing || ended}
            onClick={() => {
              unlockSound()
              setDialog('sit')
            }}
          >
            {carryOn > 0 ? `Carry on with ${chips(carryOn)}` : 'Sit down'}
          </button>
          <div className="text-[14px] text-[#d1d5db]">
            Watching · {seated.length} of {MAX_SEATS} seats taken ·{' '}
            {carryOn > 0 ? `you left with ${chips(carryOn)}` : `buy-in ${chips(t.min_buy_in)}–${chips(t.max_buy_in)}`}
          </div>
        </div>
      )}

      {extra}

      <AnimatePresence>
        {panelOpen && (
          <motion.div
            className="absolute inset-0 z-10"
            style={{ pointerEvents: 'none' }}
            initial={{ x: PANEL_WIDTH + 20 }}
            animate={{ x: 0 }}
            exit={{ x: PANEL_WIDTH + 20 }}
            transition={{ duration: 0.25, ease: 'easeOut' }}
          >
            <div style={{ pointerEvents: 'auto' }}>
              <GamePanel
                tab={panelTab}
                onTab={setPanelTab}
                hand={h}
                board={scene?.board ?? []}
                history={history}
                miniGames={miniGames}
                table={t}
                seats={allSeats}
                myPlayerId={myPlayerId}
                name={nameOf}
                chips={chips}
                serverNow={serverNow}
                busy={busy}
                command={(body) => command(body)}
                onClose={() => setPanelOpen(false)}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {dialog === 'sit' && carryOn > 0 && (
        <BuyInDialog
          title="Carry on"
          subtitle={
            carryOn < t.max_buy_in
              ? `You left with ${chips(carryOn)} · add more if you like, up to ${chips(t.max_buy_in)}`
              : `You left with ${chips(carryOn)}`
          }
          min={carryOn}
          max={Math.max(carryOn, t.max_buy_in)}
          start={carryOn}
          step={100}
          chips={chips}
          parseChips={parseChips}
          unit={t.mode === 'real' ? '£' : ''}
          confirmLabel={(a) => `Sit down with ${a}`}
          pending={busy}
          onConfirm={(total) => command({ type: 'sit', buyIn: total - carryOn }, () => setDialog(null))}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'sit' && carryOn === 0 && (
        <BuyInDialog
          title="Buy in"
          subtitle={`${stakes(t)} · between ${chips(t.min_buy_in)} and ${chips(t.max_buy_in)}`}
          min={t.min_buy_in}
          max={t.max_buy_in}
          start={DEFAULT_BUY_IN}
          step={100}
          chips={chips}
          parseChips={parseChips}
          unit={t.mode === 'real' ? '£' : ''}
          confirmLabel={(a) => `Sit down for ${a}`}
          pending={busy}
          onConfirm={(buyIn) => command({ type: 'sit', buyIn }, () => setDialog(null))}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'top_up' && me && (
        <BuyInDialog
          title="Top up"
          subtitle={`Up to ${chips(t.max_buy_in)} in total${handLive && inHandPlayer ? ' · added when this hand ends' : ''}`}
          min={Math.min(100, maxTopUp)}
          max={maxTopUp}
          start={maxTopUp}
          step={100}
          chips={chips}
          parseChips={parseChips}
          unit={t.mode === 'real' ? '£' : ''}
          confirmLabel={(a) => `Top up ${a}`}
          pending={busy}
          onConfirm={(amount) => command({ type: 'top_up', amount }, () => setDialog(null))}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'leave' && me && (
        <LoungeDialog
          title="Leave the table?"
          subtitle={inHandPlayer && handLive && !inHandPlayer.folded ? "You'll fold this hand, then leave with your stack." : `You'll leave with ${chips(me.stack)}.`}
          onClose={() => setDialog(null)}
        >
          <div className="flex gap-2.5">
            <button className={`${PLAIN_BUTTON} flex-1`} onClick={() => setDialog(null)}>
              Stay
            </button>
            <button className={`${GOLD_BUTTON} flex-1`} disabled={busy} onClick={() => command({ type: 'leave' }, () => setDialog(null))}>
              Leave table
            </button>
          </div>
        </LoungeDialog>
      )}
      {dialog === 'end' && (
        <LoungeDialog
          title="End the session?"
          subtitle={
            seated.length
              ? `Everyone still seated (${seated.map((s) => nameOf(s.player_id)).join(', ')}) is cashed out${handLive ? ' when this hand ends' : ''}.`
              : 'The table closes.'
          }
          onClose={() => setDialog(null)}
        >
          <div className="flex gap-2.5">
            <button className={`${PLAIN_BUTTON} flex-1`} onClick={() => setDialog(null)}>
              Keep playing
            </button>
            <button
              className="min-h-[52px] flex-1 cursor-pointer rounded-[10px] border border-[#a33a3a] bg-[#7f2121] font-bold text-white disabled:opacity-50"
              disabled={busy}
              onClick={() => command({ type: 'end_session' }, () => setDialog(null))}
            >
              End session
            </button>
          </div>
        </LoungeDialog>
      )}
    </Room>
  )
}

const PIPS: Record<number, [number, number][]> = {
  1: [[11, 11]],
  2: [[6.5, 6.5], [15.5, 15.5]],
  3: [[6, 6], [11, 11], [16, 16]],
  4: [[6.5, 6.5], [15.5, 6.5], [6.5, 15.5], [15.5, 15.5]],
  5: [[6, 6], [16, 6], [11, 11], [6, 16], [16, 16]],
  6: [[6.5, 5.5], [15.5, 5.5], [6.5, 11], [15.5, 11], [6.5, 16.5], [15.5, 16.5]],
}

/** A dice for the nit game */
function Die({ face }: { face: number }) {
  return (
    <svg width={DIE_SIZE} height={DIE_SIZE} viewBox="0 0 22 22" aria-hidden="true" className="drop-shadow-[0_2px_3px_rgba(0,0,0,0.55)]">
      <rect x="0.5" y="0.5" width="21" height="21" rx="5" fill="#fdfdfb" stroke="#c9c9c4" />
      {PIPS[face].map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r="2" fill={face === 1 ? '#c0262d' : '#111827'} />
      ))}
    </svg>
  )
}

/** Who's up and who's down. Real mode goes on to the settle-up (saved to History); casual saves nothing */
function Results({
  table,
  seats,
  name,
  chips,
  myPlayerId,
}: {
  table: TableInfo
  seats: SeatInfo[]
  name: (id: string) => string
  chips: (n: number) => string
  myPlayerId: string
}) {
  const rows = seats
    .map((s) => ({ id: s.player_id, net: s.cashed_out + s.stack + s.pending_top_up - s.bought_in }))
    .sort((a, b) => b.net - a.net)
  const sign = (n: number) => (n > 0 ? `+${chips(n)}` : n < 0 ? `−${chips(-n)}` : chips(0))
  return (
    <Room>
      <div className="absolute inset-0 flex items-center justify-center">
        <motion.div
          className="w-[480px] rounded-[14px] border border-[#3a3c40] bg-[#1b1c1e] p-7 shadow-[0_24px_60px_rgba(0,0,0,0.6)]"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <h1 className="text-[22px] font-bold">Session over</h1>
          <p className="mt-1 text-[14px] text-[#c4c7cc]">
            {stakes(table)} · {table.hand_count} hands{table.mode === 'casual' ? ' · casual, nothing owed' : ''}
          </p>
          <ol className="mt-5 flex flex-col">
            {rows.map((r, i) => (
              <motion.li
                key={r.id}
                className="flex items-center justify-between border-b border-[#2b2d31] py-2.5 text-[16px]"
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.15 + i * 0.08 }}
              >
                <span>{r.id === myPlayerId ? `${name(r.id)} (you)` : name(r.id)}</span>
                <span className="font-semibold" style={{ color: r.net > 0 ? '#7fdc95' : r.net < 0 ? '#fca5a5' : '#d1d5db' }}>
                  {sign(r.net)}
                </span>
              </motion.li>
            ))}
          </ol>
          {table.game_id && table.hand_count === 0 && (
            <p className="mt-4 text-[14px] text-[#c4c7cc]">No hands were played, so nothing is owed or saved.</p>
          )}
          {table.game_id && table.hand_count > 0 ? (
            <Link to={`/history/${table.game_id}`} className={`${GOLD_BUTTON} mt-6 flex w-full items-center justify-center`}>
              Who pays whom
            </Link>
          ) : (
            <Link to="/" className={`${GOLD_BUTTON} mt-6 flex w-full items-center justify-center`}>
              Back to Stack
            </Link>
          )}
        </motion.div>
      </div>
    </Room>
  )
}
