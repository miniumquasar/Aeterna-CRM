import { useEffect, useState } from 'react'
import type { SystemStatus } from '@shared/types'

/**
 * Persistent warning when the practice database is not being saved (locked,
 * or the data folder is read-only), or when startup had something to report
 * (a damaged file set aside, an interrupted key change undone).
 */
export function DatabaseStatusBanner(): JSX.Element | null {
  const [status, setStatus] = useState<SystemStatus | null>(null)
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let alive = true
    const load = async (): Promise<void> => {
      try {
        const r = await window.api.getSystemStatus()
        if (alive && r.ok) setStatus(r.data)
      } catch {
        /* status is advisory; nothing to show if it cannot be read */
      }
    }
    void load()
    return () => {
      alive = false
    }
  }, [])

  if (!status) return null
  const unsaved = status.mode === 'locked' || status.mode === 'in-memory-fallback'
  if (status.restore?.restored && !unsaved && !status.notice) {
    return (
      <div className="px-10 pt-4">
        <div role="status" className="flex items-center justify-between gap-6 rounded-2xl border border-emerald-300/30 bg-emerald-400/[0.08] px-5 py-3 text-sm text-emerald-100" data-testid="restored-banner">
          <p>{status.restore.message}</p>
          <button type="button" onClick={() => setStatus(null)} className="shrink-0 rounded-xl border border-current/30 px-3 py-1.5 text-xs font-medium hover:bg-white/[0.06]">
            OK
          </button>
        </div>
      </div>
    )
  }
  if (!unsaved && !status.notice) return null

  const headline =
    status.mode === 'locked'
      ? 'The practice database could not be opened, so nothing you enter now will be saved.'
      : status.mode === 'in-memory-fallback'
        ? 'The app data folder cannot be written to, so nothing you enter now will be saved.'
        : status.notice
  const steps =
    status.mode === 'locked'
      ? ['Close the app and start it again.', 'On the sign-in screen, type the key from the recovery sheet to unlock the database.',
          'No recovery sheet? Copy database-key.json from an older copy of the app data folder into the app data folder. Your database file has not been changed.']
      : status.mode === 'in-memory-fallback'
        ? ['Close the app.', 'Check there is free disk space and that your user account can write to the app data folder.', 'Start the app again.']
        : ['Restore your most recent backup if anything is missing.', 'The earlier file was kept in the app data folder; your supplier can recover data from it.']
  const folder = status.path.replace(/[\\/][^\\/]*$/, '')
  const tone = unsaved ? 'border-rose-400/30 bg-rose-500/[0.08] text-rose-200' : 'border-divine/30 bg-divine/[0.08] text-divine'

  const copyFolder = async (): Promise<void> => {
    await navigator.clipboard.writeText(folder)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="px-10 pt-4">
      <div role={unsaved ? 'alert' : 'status'} className={`rounded-2xl border px-5 py-3 text-sm ${tone}`}>
        <div className="flex items-center justify-between gap-6">
          <p>{headline}</p>
          <div className="flex shrink-0 gap-2">
            <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}
              className="rounded-xl border border-current/30 px-3 py-1.5 text-xs font-medium hover:bg-white/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
              {open ? 'Hide steps' : 'What to do'}
            </button>
            <button type="button" onClick={() => void copyFolder()}
              className="rounded-xl border border-current/30 px-3 py-1.5 text-xs font-medium hover:bg-white/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
              {copied ? 'Copied' : 'Copy data folder path'}
            </button>
          </div>
        </div>
        {open && (
          <ol className="mt-3 list-decimal space-y-1 pl-5 text-white/70">
            {steps.map((s) => <li key={s}>{s}</li>)}
          </ol>
        )}
      </div>
    </div>
  )
}
