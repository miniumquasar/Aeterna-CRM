import { useEffect, useState, type FormEvent } from 'react'
import { Modal } from '@renderer/components/ui/Modal'

const input =
  'w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white/90 placeholder:text-white/50 focus:border-aether/50 focus:outline-none'

/** Changing your own password: the current one, then the new one twice. */
export function ChangePasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }): JSX.Element {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (!open) return
    setCurrent('')
    setNext('')
    setAgain('')
    setError(null)
    setDone(false)
  }, [open])

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setError(null)
    if (next !== again) {
      setError('The two new passwords don’t match.')
      return
    }
    setBusy(true)
    try {
      const r = await window.api.auth.changePassword(current, next)
      if (!r.success) setError(r.error ?? 'Your password couldn’t be changed.')
      else setDone(true)
    } catch {
      setError('Your password couldn’t be changed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} labelledBy="change-password-title">
      <h2 id="change-password-title" className="text-lg font-light text-white/95">
        Change your password
      </h2>
      {done ? (
        <>
          <p role="status" className="mt-3 text-sm text-white/70" data-testid="password-changed">
            Your password is changed. Use the new one next time you sign in.
          </p>
          <div className="mt-5 flex justify-end">
            <button type="button" onClick={onClose} className="rounded-xl bg-aether/90 px-4 py-2 text-sm font-medium text-black hover:bg-aether">
              Done
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={(e) => void submit(e)} className="mt-4 space-y-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-white/60">Current password</span>
            <input type="password" className={input} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-white/60">New password</span>
            <input type="password" className={input} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required />
            <span className="text-xs text-white/60">At least 10 characters. A short phrase is easier to remember.</span>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-white/60">Type the new password again</span>
            <input type="password" className={input} value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required />
          </label>
          {error && (
            <p role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-100">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="rounded-xl border border-white/15 px-4 py-2 text-sm text-white/70 hover:bg-white/[0.06]">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="rounded-xl bg-aether/90 px-4 py-2 text-sm font-medium text-black hover:bg-aether disabled:opacity-50">
              {busy ? 'One moment…' : 'Change password'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  )
}
