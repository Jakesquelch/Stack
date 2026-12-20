import { useState } from 'react'
import { APP_BUILT_AT, APP_VERSION, updateApp, useVersionStatus, versionDate } from '../lib/version'

/**
 * A quiet line saying whether this is the latest version of the app, so "have you got the new
 * change?" has an easy answer. When a newer version is out it becomes a button that gets it.
 * `table`: the online table's charcoal colours, instead of the main app's.
 */
export function VersionNote({ table = false, className = '' }: { table?: boolean; className?: string }) {
  const status = useVersionStatus()
  const [updating, setUpdating] = useState(false)
  const built = versionDate(APP_BUILT_AT)
  const muted = table ? 'text-[#9ca3af]' : 'text-slate-500'

  if (status === 'outdated') {
    return (
      <button
        className={`flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-lg text-sm font-semibold disabled:opacity-60 ${
          table ? 'bg-[#33353a] text-[#f6d27a]' : 'bg-amber-500/15 text-amber-300'
        } ${className}`}
        disabled={updating}
        onClick={() => {
          setUpdating(true)
          void updateApp()
        }}
      >
        <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${table ? 'bg-[#f6d27a]' : 'bg-amber-400'}`} />
        {updating ? (
          'Updating…'
        ) : table ? (
          // the table menu is narrow: two lines
          <span className="flex flex-col py-1.5 leading-tight">
            New version available
            <span className="text-xs font-medium">Tap to update</span>
          </span>
        ) : (
          'New version available · Tap to update'
        )}
      </button>
    )
  }

  return (
    <p className={`flex items-center justify-center gap-1.5 text-xs ${muted} ${className}`} title={`Version ${APP_VERSION}`}>
      {status === 'latest' && (
        <svg viewBox="0 0 24 24" className={`h-3.5 w-3.5 ${table ? 'text-[#7fdc95]' : 'text-emerald-400'}`} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 12l5 5L20 7" />
        </svg>
      )}
      {/* the dev server can't check for updates (it has no version.json): say so, rather than look broken */}
      {import.meta.env.DEV ? 'Local dev version' : status === 'latest' ? 'Up to date' : 'Version'}
      {built && <span>· {built}</span>}
    </p>
  )
}
