// Online poker: reading the table, live updates, heartbeats, clock correction and sending commands.
// The server (supabase/functions/poker) makes every change; this file only reads and asks.
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PublicHand } from '../../supabase/functions/_shared/poker/table.ts'
import type { Tables } from './database.types'
import { formatPence } from './money'
import { must, supabase } from './supabase'

export type { PublicHand }
export type OnlineTable = Tables<'online_tables'>
export type OnlineSeat = Tables<'online_seats'>
export type OnlineHand = Omit<Tables<'online_hands'>, 'state'> & { state: PublicHand }

/** How often the app says "still here". The server counts you as gone after 20s without one */
const HEARTBEAT_MS = 10_000
/** Fallback refresh in case a live update is missed */
const POLL_MS = 15_000

/** Chips as text: £ in real mode, plain numbers in casual mode */
export function chipFormatter(mode: string | undefined) {
  return mode === 'real' ? formatPence : (n: number) => n.toLocaleString('en-GB')
}

/** Like chipFormatter, but real-money amounts under £1 read as pence: "25p" rather than "£0.25" */
export function smallChipFormatter(mode: string | undefined) {
  const chips = chipFormatter(mode)
  return (n: number) => (mode === 'real' && n < 100 ? `${n}p` : chips(n))
}

/** "10p / 20p" or "10 / 20" */
export function stakes(table: Pick<OnlineTable, 'mode' | 'small_blind' | 'big_blind'>) {
  const f = smallChipFormatter(table.mode)
  return `${f(table.small_blind)} / ${f(table.big_blind)}`
}

// ---------------------------------------------------------------- commands

export class PokerCommandError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

/** Sends a command to the poker Edge Function. Throws PokerCommandError with the server's message */
export async function pokerCommand<T = { ok: true; serverNow: string; nextDeadline: string | null }>(
  body: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await supabase.functions.invoke('poker', { body })
  if (error) {
    const context = (error as { context?: Response }).context
    const detail = await context?.json?.().catch(() => null)
    if (detail?.error) throw new PokerCommandError(detail.error.code, detail.error.message)
    throw error
  }
  return data as T
}

// ---------------------------------------------------------------- reading

/** The open table, if there is one (for the Game tab and the lobby) */
export function useOpenTable() {
  return useQuery({
    queryKey: ['online', 'open'],
    queryFn: async () =>
      must(await supabase.from('online_tables').select('*').eq('status', 'open').maybeSingle()) as OnlineTable | null,
    refetchInterval: POLL_MS,
  })
}

/**
 * The open table once someone has sat down at it: until then it isn't live (for the Game tab and the lobby).
 * Opening a new table closes one nobody sat down at
 */
export function useLiveTable() {
  const open = useOpenTable()
  const tableId = open.data?.id
  const seats = useQuery({
    queryKey: ['online', tableId, 'lobby-seats'],
    enabled: !!tableId,
    queryFn: async () =>
      must(await supabase.from('online_seats').select('player_id, status').eq('table_id', tableId!)),
    refetchInterval: POLL_MS,
  })
  return {
    isPending: open.isPending || (!!tableId && seats.isPending),
    isError: open.isError || seats.isError,
    table: open.data && seats.data?.length ? open.data : null,
    /** Who's sitting down now */
    playing: (seats.data ?? []).filter((s) => s.status !== 'left'),
  }
}

/** Everything about one table, kept live with Realtime */
export function useTable(tableId: string) {
  const queryClient = useQueryClient()

  const table = useQuery({
    queryKey: ['online', tableId, 'table'],
    queryFn: async () => must(await supabase.from('online_tables').select('*').eq('id', tableId).single()) as OnlineTable,
    refetchInterval: POLL_MS,
  })
  const seats = useQuery({
    queryKey: ['online', tableId, 'seats'],
    queryFn: async () =>
      must(await supabase.from('online_seats').select('*').eq('table_id', tableId).order('seat_order')) as OnlineSeat[],
    refetchInterval: POLL_MS,
  })
  const hand = useQuery({
    queryKey: ['online', tableId, 'hand'],
    queryFn: async () =>
      must(
        await supabase
          .from('online_hands')
          .select('*')
          .eq('table_id', tableId)
          .order('hand_no', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ) as OnlineHand | null,
    refetchInterval: POLL_MS,
  })

  useEffect(() => {
    const refetchAll = () => queryClient.invalidateQueries({ queryKey: ['online', tableId] })
    const channel = supabase
      .channel(`online-${tableId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'online_tables', filter: `id=eq.${tableId}` }, (p) => {
        if (p.new && 'id' in p.new) queryClient.setQueryData(['online', tableId, 'table'], p.new as OnlineTable)
        queryClient.invalidateQueries({ queryKey: ['online', 'open'] })
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'online_seats', filter: `table_id=eq.${tableId}` }, (p) => {
        const row = p.new as OnlineSeat
        if (!row?.player_id) return
        queryClient.setQueryData(['online', tableId, 'seats'], (old: OnlineSeat[] | undefined) =>
          [...(old ?? []).filter((s) => s.player_id !== row.player_id), row].sort((a, b) => a.seat_order - b.seat_order),
        )
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'online_hands', filter: `table_id=eq.${tableId}` }, (p) => {
        const row = p.new as OnlineHand
        if (!row?.id) return
        // ignore an update to an older hand arriving after a newer one
        queryClient.setQueryData(['online', tableId, 'hand'], (old: OnlineHand | null | undefined) =>
          old && old.hand_no > row.hand_no ? old : row,
        )
      })
      // after (re)connecting, catch up on anything missed while away
      .subscribe((status) => status === 'SUBSCRIBED' && refetchAll())
    return () => {
      supabase.removeChannel(channel)
    }
  }, [tableId, queryClient])

  return { table, seats, hand }
}

/** How many finished hands the hand history loads at a time */
export const HISTORY_PAGE = 10

/** Finished hands for the hand history, newest first, a page at a time (see TableView's `history`) */
export type HandHistory = { hands: PublicHand[]; hasMore: boolean; loading: boolean; failed: boolean; loadMore: () => void }

/**
 * The table's finished hands, newest first. `latestFinished` is the newest finished hand number the
 * table knows of: when it changes the history starts again from the top, so a hand appears as it ends.
 */
export function useHandHistory(tableId: string, latestFinished: number | null): HandHistory {
  const q = useInfiniteQuery({
    queryKey: ['online', tableId, 'history', latestFinished],
    enabled: latestFinished !== null,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) =>
      (
        must(
          await supabase
            .from('online_hands')
            .select('state')
            .eq('table_id', tableId)
            .eq('finished', true)
            .order('hand_no', { ascending: false })
            .range(pageParam, pageParam + HISTORY_PAGE - 1),
        ) as { state: PublicHand }[]
      ).map((r) => r.state),
    getNextPageParam: (last, pages) => (last.length < HISTORY_PAGE ? undefined : pages.length * HISTORY_PAGE),
    // finished hands never change
    staleTime: Infinity,
  })
  return {
    hands: q.data?.pages.flat() ?? [],
    hasMore: !!q.hasNextPage,
    loading: q.isFetching,
    failed: q.isError,
    loadMore: () => void q.fetchNextPage(),
  }
}

/** The most hands the mini games history loads: far more than a session's mini game payouts */
const MINI_GAMES_KEEP = 500

/** Finished hands where a mini game did something, newest first (see TableView's `miniGames`) */
export type MiniGameHistory = { hands: PublicHand[]; loading: boolean; failed: boolean }

/**
 * The table's finished hands with mini game events (dice won, 7-2 wins, dice games lost), newest first.
 * Reloads when `latestFinished` changes, so a payout appears as its hand ends.
 */
export function useMiniGameHistory(tableId: string, latestFinished: number | null): MiniGameHistory {
  const q = useQuery({
    queryKey: ['online', tableId, 'mini-games', latestFinished],
    enabled: latestFinished !== null,
    queryFn: async () =>
      (
        must(
          await supabase
            .from('online_hands')
            .select('state')
            .eq('table_id', tableId)
            .eq('finished', true)
            // hands from before mini games have no side at all, which this leaves out too
            .neq('state->side', '[]')
            .order('hand_no', { ascending: false })
            .limit(MINI_GAMES_KEEP),
        ) as { state: PublicHand }[]
      ).map((r) => r.state),
    // keep showing the last list while the next loads
    placeholderData: (previous) => previous,
    staleTime: Infinity,
  })
  return { hands: q.data ?? [], loading: q.isFetching, failed: q.isError }
}

// ---------------------------------------------------------------- chat

/** The longest chat message (the database refuses longer) */
export const CHAT_MAX = 200
/** How many recent messages the chat shows */
const CHAT_KEEP = 50

export type ChatMessage = Pick<Tables<'online_chat'>, 'id' | 'player_id' | 'body' | 'created_at'>
/** The table chat, oldest first (see TableView's `chat`). `send` throws if the message is refused */
export type TableChat = { messages: ChatMessage[]; loaded: boolean; failed: boolean; send: (body: string) => Promise<void> }

const keepLatest = (messages: ChatMessage[]) => messages.sort((a, b) => a.id - b.id).slice(-CHAT_KEEP)

/** The table's chat: the latest messages, kept live with Realtime */
export function useChat(tableId: string): TableChat {
  const queryClient = useQueryClient()
  // its own key, so the refetch after every poker command leaves the chat alone
  const queryKey = ['online-chat', tableId]
  const q = useQuery({
    queryKey,
    queryFn: async () =>
      keepLatest(
        must(
          await supabase
            .from('online_chat')
            .select('id, player_id, body, created_at')
            .eq('table_id', tableId)
            .order('id', { ascending: false })
            .limit(CHAT_KEEP),
        ) as ChatMessage[],
      ),
  })

  useEffect(() => {
    const key = ['online-chat', tableId]
    const channel = supabase
      .channel(`online-chat-${tableId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'online_chat', filter: `table_id=eq.${tableId}` }, (p) => {
        const row = p.new as ChatMessage
        if (!row?.id) return
        queryClient.setQueryData(key, (old: ChatMessage[] | undefined) =>
          old?.some((m) => m.id === row.id) ? old : keepLatest([...(old ?? []), row]),
        )
      })
      // after (re)connecting, catch up on anything missed while away
      .subscribe((status) => status === 'SUBSCRIBED' && queryClient.invalidateQueries({ queryKey: key }))
    return () => {
      supabase.removeChannel(channel)
    }
  }, [tableId, queryClient])

  return {
    messages: q.data ?? [],
    loaded: q.isSuccess,
    failed: q.isError,
    send: async (body) => {
      must(await supabase.rpc('send_chat', { table_id: tableId, body }))
      // shows straight away, even if the live update is slow
      void queryClient.invalidateQueries({ queryKey })
    },
  }
}

/** My two cards for a hand (null if I'm not in it) */
export function useMyCards(handId: string | undefined, inHand: boolean) {
  return useQuery({
    queryKey: ['online', 'cards', handId],
    enabled: !!handId && inHand,
    queryFn: async () => (must(await supabase.rpc('my_hole_cards', { hand_id: handId! })) as string[] | null) ?? null,
    staleTime: Infinity,
  })
}

// ---------------------------------------------------------------- time

/**
 * Says "still here" every 10s and works out how far this device's clock is from the server's.
 * Returns a function giving the server's time now, in ms.
 */
export function useServerClock(tableId: string) {
  const offset = useRef(0)
  useEffect(() => {
    let stopped = false
    const beat = async () => {
      const sent = Date.now()
      const { data } = await supabase.rpc('poker_heartbeat', { table_id: tableId })
      const received = Date.now()
      if (!stopped && typeof data === 'string') offset.current = Date.parse(data) - (sent + received) / 2
    }
    beat()
    const id = setInterval(beat, HEARTBEAT_MS)
    // a laptop waking from sleep: say hello straight away
    const onVisible = () => document.visibilityState === 'visible' && beat()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [tableId])
  return useCallback(() => Date.now() + offset.current, [])
}

/** Re-renders every `ms` while `active`, for countdowns */
export function useNow(serverNow: () => number, ms = 250, active = true) {
  const [now, setNow] = useState(serverNow)
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setNow(serverNow()), ms)
    return () => clearInterval(id)
  }, [serverNow, ms, active])
  return now
}

/**
 * Nobody runs a server clock, so when a deadline passes (turn clock, next hand) the phones ask the
 * server to "tick". It checks the time itself, so an early or duplicate tick does nothing.
 */
export function useTicker(tableId: string, deadline: string | null, serverNow: () => number) {
  useEffect(() => {
    if (!deadline) return
    let timer: ReturnType<typeof setTimeout>
    let stopped = false
    const due = Date.parse(deadline)
    const fire = async () => {
      if (stopped) return
      await pokerCommand({ type: 'tick', tableId }).catch(() => {})
      // still the same deadline a moment later? (clock skew, or the update was missed) Try again
      timer = setTimeout(fire, 2000)
    }
    // spread phones out a little so they don't all tick at once
    timer = setTimeout(fire, Math.max(0, due - serverNow()) + 150 + Math.random() * 350)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [tableId, deadline, serverNow])
}
