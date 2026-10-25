import { useCallback, useEffect, useState } from 'react'
import type { RecoveryStatus } from '@shared/types'
import { useUiStore } from '@renderer/stores/ui'
import { Modal } from '@renderer/components/ui/Modal'

/**
 * Keeps asking a partner to save or print the encryption key's recovery sheet
 * until it has been done for the current key. Opens by itself straight after
 * the first partner account is created.
 */
export function RecoveryPrompt({ isPartner, openNow, onClosed }: { isPartner: boolean; openNow: boolean; onClosed: () => void }): JSX.Element | null {
  const [status, setStatus] = useState<RecoveryStatus | null>(null)
  const [open, setOpen] = useState(openNow)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState<'pdf' | 'print' | null>(null)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  const load = useCallback(async () => setStatus(await window.api.recovery.getStatus()), [])
  useEffect(() => {
    if (isPartner) void load()
  }, [isPartner, load])
  useEffect(() => {
    if (openNow) setOpen(true)
  }, [openNow])
  // Opened from elsewhere (Settings → Backups).
  const askedFor = useUiStore((s) => s.recoverySheetOpen)
  useEffect(() => {
    if (askedFor) {
      setOpen(true)
      void load()
      useUiStore.getState().setRecoverySheetOpen(false)
    }
  }, [askedFor, load])

  if (!isPartner || !status?.available) return null

  const close = (): void => {
    setOpen(false)
    setPassword('')
    setMessage(null)
    onClosed()
  }

  const act = async (how: 'pdf' | 'print'): Promise<void> => {
    setBusy(how)
    setMessage(null)
    const r = how === 'pdf' ? await window.api.recovery.savePdf(password) : await window.api.recovery.print(password)
    setBusy(null)
    if (r.success) {
      setMessage({ tone: 'ok', text: how === 'pdf' ? 'Saved. Print it, then store the paper sealed and locked away.' : 'Sent to the printer. Store the sheet sealed and locked away.' })
      await load()
    } else setMessage({ tone: 'error', text: r.error ?? 'That didn’t work.' })
  }

  return (
    <>
      {!status.done && (
        <div role="status" className="relative z-40 flex flex-wrap items-center justify-between gap-3 border-b border-amber-300/30 bg-amber-400/15 px-5 py-2.5 text-sm text-amber-50">
          <span>
            <strong className="font-medium">Save or print the recovery sheet for the encryption key.</strong> Without it, a backup can’t be restored on another computer.
          </span>
          <button type="button" onClick={() => setOpen(true)} className="rounded-lg bg-amber-300/90 px-3 py-1 text-xs font-medium text-black hover:bg-amber-300">
            Save or print now
          </button>
        </div>
      )}
      <Modal open={open} onClose={busy === null ? close : undefined} labelledBy="recovery-title" width="max-w-lg" className="space-y-4 text-white">
            <h2 id="recovery-title" className="text-xl font-light">
              Recovery sheet for the encryption key
            </h2>
            <p className="text-sm text-white/65">
              The practice database and its backups are encrypted with a key kept on this computer. If the computer fails, a backup can only be restored with this key. Save the sheet as a PDF or print it, then keep the paper sealed and locked away, apart from the computer.
            </p>
            <p className="text-sm text-white/55">
              Key fingerprint <span className="font-mono text-white/85">{status.fingerprint}</span>
              {status.done && status.last && (
                <span className="block text-xs text-emerald-200/80">
                  Already {status.last.how === 'pdf' ? 'saved' : 'printed'} by {status.last.savedBy} on {new Date(status.last.savedAt).toLocaleDateString('en-GB')}.
                </span>
              )}
            </p>
            <label className="flex flex-col gap-1.5">
              <span className="text-xs text-white/60">Your password, to confirm it’s you</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm focus:border-aether/50 focus:outline-none"
              />
            </label>
            {message && (
              <p role={message.tone === 'error' ? 'alert' : undefined} className={`rounded-xl border px-3 py-2 text-sm ${message.tone === 'ok' ? 'border-emerald-300/30 bg-emerald-400/10 text-emerald-50' : 'border-rose-400/30 bg-rose-500/10 text-rose-100'}`}>
                {message.text}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={!password || busy !== null} onClick={() => void act('pdf')} className="rounded-xl bg-aether/90 px-4 py-2 text-sm font-medium text-black hover:bg-aether disabled:opacity-50">
                {busy === 'pdf' ? 'Saving…' : 'Save as PDF…'}
              </button>
              <button type="button" disabled={!password || busy !== null} onClick={() => void act('print')} className="rounded-xl border border-white/20 px-4 py-2 text-sm hover:bg-white/[0.06] disabled:opacity-50">
                {busy === 'print' ? 'Printing…' : 'Print…'}
              </button>
              <button type="button" onClick={close} className="ml-auto rounded-xl px-4 py-2 text-sm text-white/60 hover:text-white">
                {status.done ? 'Close' : 'Later'}
              </button>
            </div>
      </Modal>
    </>
  )
}
