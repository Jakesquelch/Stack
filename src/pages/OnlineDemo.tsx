// /online/demo (dev only): the real table, played in your browser against bots, with no server.
// Runs the same rules as the poker Edge Function (table.ts), so it's for getting the look and feel
// right without needing other people or a deployed function.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { legalActions, PokerError } from '../../supabase/functions/_shared/poker/engine.ts'
import { tableRow, seatRow } from '../../supabase/functions/_shared/poker/store.ts'
import {
  apply,
  type Command,
  type Context,
  newTable,
  nextDeadline,
  publicHand,
  STANDARD_SETTINGS,
  type Table,
  TableError,
} from '../../supabase/functions/_shared/poker/table.ts'
import { TableView } from '../components/online/TableView'
import { usePlayerNames } from '../lib/api'
import { type ChatMessage, type PublicHand, PokerCommandError, type TableChat } from '../lib/online'

const BOTS = [
  { id: 'demo-alice', name: 'Alice' },
  { id: 'demo-bo', name: 'Bo' },
  { id: 'demo-cy', name: 'Cy' },
]
type Style = 'normal' | 'loose' | 'shove'
const BOT_REPLIES = ['nh', 'lol', 'gg', 'unlucky', 'ship it', 'not again', 'I had it', 'wp']

const ctx = (): Context => ({
  now: Date.now(),
  lastSeen: new Proxy({}, { get: () => Date.now() }),
  newId: () => crypto.randomUUID(),
})

type Mode = 'casual' | 'real'

function freshTable(me: string, bots: number, mode: Mode): Table {
  // real money shows amounts as £ (the demo saves nothing, so its game id is made up)
  let t = newTable('demo', me, { mode, ...STANDARD_SETTINGS }, mode === 'real' ? 'demo-game' : undefined)
  // nothing is dealt until you press Start, like a real table
  t = apply(t, me, { type: 'sit', buyIn: 2000 }, ctx())
  for (const bot of BOTS.slice(0, bots)) t = apply(t, bot.id, { type: 'sit', buyIn: 2000 }, ctx())
  return t
}

/** Gives a player these hole cards (swapping with whoever had them, so the deck has each card once) */
function giveCards(t: Table, id: string, hole: string[]) {
  const e = t.hand!.engine
  const p = e.players.find((x) => x.id === id)
  if (!p) return
  for (const [i, card] of hole.entries()) {
    for (const other of e.players) {
      const j = other.hole.indexOf(card)
      if (j >= 0) other.hole[j] = p.hole[i]
    }
    const k = e.deck.indexOf(card)
    if (k >= 0) e.deck[k] = p.hole[i]
    p.hole[i] = card
  }
}

/** A bot's move: mostly sensible, sometimes not */
function botMove(t: Table, style: Style): Command | null {
  const h = t.hand
  if (!h || h.finished) return null
  const legal = legalActions(h.engine)
  if (!legal) return null
  const r = Math.random()
  const base = { type: 'act' as const, handNo: h.handNo, seq: h.engine.log.length }
  const pot = h.engine.players.reduce((sum, p) => sum + p.totalBet, 0)
  const sized = (fraction: number) =>
    Math.min(legal.maxBetTo, Math.max(legal.minBetTo, Math.round((h.engine.currentBet + fraction * (pot + legal.toCall)) / 10) * 10))
  if (style === 'shove' && legal.canBet && r < 0.5) return { ...base, action: { type: 'bet', to: legal.maxBetTo } }
  if (legal.canCheck) {
    if (legal.canBet && r < (style === 'loose' ? 0.45 : 0.25)) return { ...base, action: { type: 'bet', to: sized(0.5 + Math.random() * 0.5) } }
    return { ...base, action: { type: 'check' } }
  }
  if (r < (style === 'loose' ? 0.1 : 0.25)) return { ...base, action: { type: 'fold' } }
  if (legal.canBet && r > (style === 'loose' ? 0.75 : 0.88)) return { ...base, action: { type: 'bet', to: sized(0.75) } }
  return { ...base, action: { type: 'call' } }
}

export function OnlineDemo({ myPlayerId }: { myPlayerId: string }) {
  const navigate = useNavigate()
  const [botCount, setBotCount] = useState(3)
  const [style, setStyle] = useState<Style>('normal')
  const [latency, setLatency] = useState(150)
  const [mode, setMode] = useState<Mode>('real')
  const [table, setTable] = useState(() => freshTable(myPlayerId, 3, 'real'))
  const [game, setGame] = useState(0)
  const [startedAt, setStartedAt] = useState(() => new Date().toISOString())
  // finished hands, newest first, for the hand history (the real table reads them from the database)
  const [finished, setFinished] = useState<PublicHand[]>([])
  const chat = useDemoChat(myPlayerId)
  const latest = useRef(table)
  useEffect(() => {
    latest.current = table
  }, [table])

  // "Deal me 7-2": the next hand dealt gives you this 7-2, and the bots fold to you
  const rig = useRef<{ cards: string[]; handNo: number | null } | null>(null)
  const [rigLabel, setRigLabel] = useState<string | null>(null)

  const step = (player: string, command: Command) => {
    try {
      const next = apply(latest.current, player, command, ctx())
      const r = rig.current
      if (r && r.handNo === null && next.hand && !next.hand.finished) {
        giveCards(next, myPlayerId, r.cards)
        r.handNo = next.hand.handNo
        setRigLabel(null)
      }
      latest.current = next
      setTable(next)
      const h = next.hand
      if (h?.finished) setFinished((f) => [publicHand(h), ...f.filter((x) => x.handNo !== h.handNo)])
    } catch (e) {
      if (player === myPlayerId) throw e
    }
  }

  // timers: the turn clock and the pause between hands
  const deadline = nextDeadline(table)
  useEffect(() => {
    if (deadline === null) return
    const id = setTimeout(() => step('dealer', { type: 'tick' }), Math.max(0, deadline - Date.now()) + 50)
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadline])

  // bots: think for a moment, then act; top up when they go bust
  useEffect(() => {
    const h = table.hand
    for (const bot of BOTS) {
      const seat = table.seats.find((s) => s.playerId === bot.id && s.status !== 'left')
      if (seat && seat.stack === 0 && seat.pendingTopUp === 0 && !(h && !h.finished && h.engine.players.some((p) => p.id === bot.id))) {
        const id = setTimeout(() => step(bot.id, { type: 'top_up', amount: 2000 }), 1500)
        return () => clearTimeout(id)
      }
    }
    if (!h || h.finished || h.engine.toAct === null) return
    const actor = h.engine.players[h.engine.toAct].id
    if (!BOTS.some((b) => b.id === actor)) return
    const id = setTimeout(
      () => {
        const t = latest.current
        const rigged = rig.current?.handNo === t.hand?.handNo
        const move = rigged ? { type: 'act' as const, handNo: t.hand!.handNo, seq: t.hand!.engine.log.length, action: { type: 'fold' as const } } : botMove(t, style)
        if (move) step(actor, move)
      },
      900 + Math.random() * 1400,
    )
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table, style])

  const names = usePlayerNames([myPlayerId])
  const nameOf = (id: string) => BOTS.find((b) => b.id === id)?.name ?? names(id)
  const hand = useMemo(() => (table.hand ? publicHand(table.hand) : null), [table.hand])
  const myCards = table.hand?.engine.players.find((p) => p.id === myPlayerId)?.hole ?? null

  const reset = (bots = botCount, money = mode) => {
    const t = freshTable(myPlayerId, bots, money)
    rig.current = null
    setRigLabel(null)
    latest.current = t
    setTable(t)
    setFinished([])
    setStartedAt(new Date().toISOString())
    setGame((g) => g + 1)
  }

  return (
    <TableView
      key={game}
      table={{ ...tableRow(table), created_at: startedAt }}
      seats={table.seats.map(seatRow)}
      hand={hand}
      myPlayerId={myPlayerId}
      myCards={myCards}
      nameOf={nameOf}
      serverNow={Date.now}
      send={async (body) => {
        await new Promise((r) => setTimeout(r, latency))
        try {
          step(myPlayerId, body as Command)
        } catch (e) {
          if (e instanceof TableError || e instanceof PokerError) throw new PokerCommandError(e.code, e.message)
          throw e
        }
      }}
      onBack={() => navigate('/online')}
      history={{ hands: finished, hasMore: false, loading: false, failed: false, loadMore: () => {} }}
      miniGames={{ hands: finished.filter((h) => h.side.length > 0), loading: false, failed: false }}
      chat={chat}
      extra={
        // folds away so it doesn't cover the seat on the left (on the right it would cover the game settings panel)
        <details className="group absolute top-[64px] left-3 z-[12] w-[180px] rounded-xl border border-[#3a3c40] bg-[#141516]/90 p-3 text-[13px]">
          <summary className="cursor-pointer font-bold text-[#f6d27a] group-open:mb-2">Demo table</summary>
          <div className="flex flex-col gap-2">
            <label className="flex flex-col gap-1">
              Money
              <select
                className="rounded bg-[#26272a] px-2 py-1"
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value as Mode)
                  reset(botCount, e.target.value as Mode)
                }}
              >
                <option value="real">Real money (£)</option>
                <option value="casual">Casual (chips)</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              Bots play
              <select className="rounded bg-[#26272a] px-2 py-1" value={style} onChange={(e) => setStyle(e.target.value as Style)}>
                <option value="normal">Normally</option>
                <option value="loose">Loose (more betting)</option>
                <option value="shove">All-in a lot</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              Server delay
              <select className="rounded bg-[#26272a] px-2 py-1" value={latency} onChange={(e) => setLatency(Number(e.target.value))}>
                <option value={0}>None</option>
                <option value={150}>150 ms (typical)</option>
                <option value={600}>600 ms (slow)</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              Bots
              <select
                className="rounded bg-[#26272a] px-2 py-1"
                value={botCount}
                onChange={(e) => {
                  setBotCount(Number(e.target.value))
                  reset(Number(e.target.value))
                }}
              >
                <option value={1}>1 (heads-up)</option>
                <option value={2}>2</option>
                <option value={3}>3</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              Deal me 7-2 next hand
              <select
                className="rounded bg-[#26272a] px-2 py-1"
                value=""
                onChange={(e) => {
                  if (!e.target.value) return
                  const cards = e.target.value.split(' ')
                  rig.current = { cards, handNo: null }
                  setRigLabel(cards.join(' '))
                  // the mini games count from the next hand, so switching them on now is in time
                  const games = latest.current.sideGames
                  if (!games.sevenTwo || !games.nit) step(myPlayerId, { type: 'side_games', sevenTwo: true, nit: true })
                }}
              >
                <option value="">Choose…</option>
                <option value="7h 2h">7♥ 2♥ (suited)</option>
                <option value="2s 7s">2♠ 7♠ (suited)</option>
                <option value="7d 2c">7♦ 2♣ (offsuit)</option>
              </select>
              {rigLabel && <span className="text-[#f6d27a]">Next hand: {rigLabel}</span>}
            </label>
            <button className="mt-1 cursor-pointer rounded bg-[#26272a] py-1.5 font-semibold" onClick={() => reset()}>
              Start again
            </button>
          </div>
        </details>
      }
    />
  )
}

/** The demo's chat, kept in the browser: a bot sometimes answers you */
function useDemoChat(myPlayerId: string): TableChat {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const nextId = useRef(1)
  const say = (playerId: string, body: string) =>
    setMessages((m) => [...m, { id: nextId.current++, player_id: playerId, body, created_at: new Date().toISOString() }])
  return {
    messages,
    loaded: true,
    failed: false,
    send: async (body) => {
      say(myPlayerId, body)
      if (Math.random() < 0.6) {
        const bot = BOTS[Math.floor(Math.random() * BOTS.length)]
        setTimeout(() => say(bot.id, BOT_REPLIES[Math.floor(Math.random() * BOT_REPLIES.length)]), 1200 + Math.random() * 1500)
      }
    },
  }
}
