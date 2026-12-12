import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { showError } from '../../lib/errors'
import { CHAT_MAX, type ChatMessage, type TableChat } from '../../lib/online'

const ICON = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 12a8 8 0 01-11.6 7.1L4 20l1-4.6A8 8 0 1121 12z" />
  </svg>
)

/** The top bar's chat button: a dot with the count of messages you haven't seen */
export function ChatButton({ open, unseen, onClick }: { open: boolean; unseen: number; onClick: () => void }) {
  return (
    <button
      aria-label={unseen ? `Chat, ${unseen} new` : 'Chat'}
      aria-expanded={open}
      onClick={onClick}
      className="relative flex h-11 w-11 cursor-pointer items-center justify-center rounded-[10px] border text-[#e5e7eb]"
      style={{ background: open ? '#33353a' : '#1a1b1d', borderColor: open ? '#e9c46a' : '#3a3c40' }}
    >
      {ICON}
      {unseen > 0 && (
        <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#e9c46a] px-1 text-[11px] font-bold text-[#141516]">
          {unseen > 9 ? '9+' : unseen}
        </span>
      )}
    </button>
  )
}

/** Someone else's new message, shown for a moment under the chat button. Clicking it opens the chat */
export function ChatPreview({ message, name, onOpen }: { message: ChatMessage | null; name: (id: string) => string; onOpen: () => void }) {
  return (
    <AnimatePresence>
      {message && (
        <motion.button
          key={message.id}
          onClick={onOpen}
          className="absolute top-[60px] left-2 z-[16] max-w-[340px] cursor-pointer truncate rounded-xl border border-[#3a3c40] bg-[#141516]/95 px-3.5 py-2 text-left text-[14px] shadow-[0_10px_30px_rgba(0,0,0,0.5)]"
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, transition: { duration: 0.2 } }}
          aria-live="polite"
        >
          <span className="font-semibold text-[#f6d27a]">{name(message.player_id)}:</span> <span className="text-[#e5e7eb]">{message.body}</span>
        </motion.button>
      )}
    </AnimatePresence>
  )
}

/** The chat: recent messages and a box to type in. Drops down under the top bar on the left */
export function ChatPanel({
  chat,
  name,
  myPlayerId,
  onClose,
}: {
  chat: TableChat
  name: (id: string) => string
  myPlayerId: string
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => input.current?.focus(), [])
  // keep the newest message in view
  const newestId = chat.messages.at(-1)?.id
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
  }, [newestId])

  const body = text.trim()
  const send = async () => {
    if (!body || sending) return
    setSending(true)
    try {
      await chat.send(body)
      setText('')
    } catch (e) {
      showError(e)
    } finally {
      setSending(false)
      input.current?.focus()
    }
  }

  return (
    <motion.div
      role="dialog"
      aria-label="Table chat"
      className="absolute top-[60px] left-2 z-[16] flex w-[340px] flex-col rounded-xl border border-[#3a3c40] bg-[#141516]/95 shadow-[0_16px_40px_rgba(0,0,0,0.6)]"
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
      transition={{ duration: 0.15 }}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <div className="flex items-center justify-between pl-3.5">
        <span className="text-[13px] font-semibold tracking-wide text-[#9ca3af] uppercase">Table chat</span>
        <button aria-label="Close chat" onClick={onClose} className="flex h-11 w-11 cursor-pointer items-center justify-center text-[#9ca3af] hover:text-[#e5e7eb]">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      <div ref={list} className="flex max-h-[220px] min-h-[72px] flex-col gap-1.5 overflow-y-auto px-3.5 pb-2 text-[14px] leading-snug" aria-live="polite">
        {chat.failed && !chat.messages.length ? (
          <p className="m-auto text-[#fca5a5]">Couldn't load the chat.</p>
        ) : !chat.messages.length ? (
          <p className="m-auto text-[#9ca3af]">No messages yet</p>
        ) : (
          chat.messages.map((m) => (
            <p key={m.id} className="break-words" title={new Date(m.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}>
              <span className={`font-semibold ${m.player_id === myPlayerId ? 'text-[#9ca3af]' : 'text-[#f6d27a]'}`}>{name(m.player_id)}:</span>{' '}
              <span className="text-[#e5e7eb]">{m.body}</span>
            </p>
          ))
        )}
      </div>
      <form
        className="flex items-center gap-1.5 border-t border-[#2b2d31] p-1.5"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={CHAT_MAX}
          placeholder="Message the table"
          aria-label="Message"
          enterKeyHint="send"
          autoComplete="off"
          className="h-11 min-w-0 flex-1 rounded-lg bg-[#1f2023] px-3 text-[16px] text-[#f3f4f6] outline-none placeholder:text-[#6b7280] focus:ring-1 focus:ring-[#e9c46a]/60"
        />
        <button
          type="submit"
          aria-label="Send"
          disabled={!body || sending}
          className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[#e9c46a] disabled:cursor-default disabled:text-[#4b4d52]"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </button>
      </form>
    </motion.div>
  )
}
