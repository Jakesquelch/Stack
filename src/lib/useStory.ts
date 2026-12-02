// Plays a hand's story (tableStory.ts) one beat at a time.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PublicHand } from './online'
import { type Beat, beatDuration, beats, sceneAt } from './tableStory'

/** Further behind than this (say after a laptop sleeps) and the table jumps to now instead of replaying */
const MAX_BEHIND = 12

export function useStory(hand: PublicHand | null, chips: (n: number) => string) {
  const all = useMemo(() => (hand ? beats(hand) : []), [hand])
  const handNo = hand?.handNo ?? null

  // opening the table mid-hand shows it as it is now; a hand dealt while you watch plays from the start
  const [state, setState] = useState(() => ({ handNo, cursor: all.length, jumped: true }))
  let { cursor } = state
  if (state.handNo !== handNo) {
    cursor = 0
    setState({ handNo, cursor: 0, jumped: false })
  }
  // a pending action the server refused: step back
  if (cursor > all.length) cursor = all.length
  // too far behind (a laptop waking up, a hidden tab): jump to now rather than replay it all
  if (cursor < all.length && (document.hidden || all.length - cursor > MAX_BEHIND)) {
    cursor = all.length
    setState({ handNo, cursor, jumped: true })
  }

  const shownAt = useRef(0)
  useEffect(() => {
    shownAt.current = performance.now()
  }, [cursor, handNo])

  const players = hand?.players.length ?? 2
  useEffect(() => {
    if (cursor >= all.length) return
    const wait = cursor === 0 ? 0 : beatDuration(all[cursor - 1], players)
    const id = setTimeout(
      () => setState((s) => (s.handNo === handNo ? { handNo, cursor: Math.min(s.cursor, all.length) + 1, jumped: false } : s)),
      Math.max(0, shownAt.current + wait - performance.now()),
    )
    return () => clearTimeout(id)
  }, [cursor, all, handNo, players])

  const scene = useMemo(() => (hand ? sceneAt(hand, cursor, chips) : null), [hand, cursor, chips])
  const beat: Beat | null = cursor > 0 ? all[cursor - 1] : null
  return {
    scene,
    /** The beat just shown (to play its sound), or null */
    beat: state.jumped ? null : beat,
    /** Which beat that is, so effects run once per beat */
    beatKey: `${handNo}-${cursor}`,
    /** Everything has been shown: safe to let the player act */
    settled: cursor >= all.length,
  }
}
