import { useEffect, useState } from 'react'
import type { TableChat } from './online'

/** How long someone else's new message shows under the chat button while the chat is closed */
const PREVIEW_MS = 5000

/**
 * What the chat button needs to know: messages you haven't seen (sent by others since you last had the
 * chat open) and the newest of them to preview for a moment. Messages from before you arrived count as seen.
 */
export function useChatAlerts(chat: TableChat, open: boolean, myPlayerId: string) {
  const newestId = chat.messages.at(-1)?.id ?? 0
  const [seenId, setSeenId] = useState<number | null>(null)
  if (chat.loaded && seenId === null) setSeenId(newestId)
  if (open && seenId !== null && seenId < newestId) setSeenId(newestId)

  const unseen = seenId === null ? [] : chat.messages.filter((m) => m.id > seenId && m.player_id !== myPlayerId)
  const latest = unseen.at(-1) ?? null

  // by id, so a refetch (new objects, same messages) doesn't show the preview again
  const [expired, setExpired] = useState<number | null>(null)
  const latestId = latest?.id ?? null
  useEffect(() => {
    if (latestId === null) return
    const id = setTimeout(() => setExpired(latestId), PREVIEW_MS)
    return () => clearTimeout(id)
  }, [latestId])

  return { unseen: unseen.length, preview: latest && latest.id !== expired ? latest : null }
}
