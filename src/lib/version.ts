// Is this copy of the app the latest? Phones keep an installed app around, so after a deploy some
// people are still on the old version. Each build knows its own version, and the site serves the
// newest as /version.json (see vite.config.ts): when they differ, there's an update waiting.
import { useEffect, useState } from 'react'

export const APP_VERSION = __APP_VERSION__
export const APP_BUILT_AT = __APP_BUILT_AT__

/** How often an open app checks for a new version (it also checks when you come back to it) */
const CHECK_EVERY_MS = 5 * 60_000

/** latest: this is the newest version. outdated: a newer one is out. unknown: couldn't check (offline, or a dev build) */
export type VersionStatus = 'checking' | 'latest' | 'outdated' | 'unknown'

/** What the newest version being served means for this copy of the app */
export function versionStatus(mine: string, served: unknown): VersionStatus {
  const version = (served as { version?: unknown } | null)?.version
  if (typeof version !== 'string' || !version || version === 'unknown' || mine === 'unknown') return 'unknown'
  return version === mine ? 'latest' : 'outdated'
}

/** "20 Dec, 19:42": when this version was built, the way people would say it */
export function versionDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
}

async function check(): Promise<VersionStatus> {
  try {
    const res = await fetch('/version.json', { cache: 'no-store' })
    if (!res.ok) return 'unknown'
    return versionStatus(APP_VERSION, await res.json())
  } catch {
    return 'unknown'
  }
}

/** Whether this copy of the app is the latest. Checks on open, on coming back to the app, and every few minutes */
export function useVersionStatus(): VersionStatus {
  const [status, setStatus] = useState<VersionStatus>(import.meta.env.DEV ? 'unknown' : 'checking')
  useEffect(() => {
    // the dev server has no version.json
    if (import.meta.env.DEV) return
    let live = true
    const run = () => void check().then((s) => live && setStatus((old) => (s === 'unknown' && old !== 'checking' ? old : s)))
    run()
    const timer = setInterval(run, CHECK_EVERY_MS)
    const onVisible = () => document.visibilityState === 'visible' && run()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      live = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return status
}

/**
 * Gets the new version: asks the service worker to fetch it, waits (briefly) for it to take over, then
 * reloads. Without a service worker (a plain browser tab), the reload alone does it.
 */
export async function updateApp() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration()
    if (reg) {
      await reg.update()
      if (reg.installing || reg.waiting) {
        await new Promise<void>((done) => {
          navigator.serviceWorker.addEventListener('controllerchange', () => done(), { once: true })
          setTimeout(done, 8000)
        })
      }
    }
  } catch {
    // reload anyway
  }
  location.reload()
}
