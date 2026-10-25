import { useEffect, useRef, useState } from 'react'
import { Modal } from '@renderer/components/ui/Modal'
import { signOut } from '@renderer/lib/session'

/** Use is reported at most this often; the main process keeps the clock (auth/idle.ts). */
const PING_EVERY_MS = 5_000
const USE = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

/**
 * While someone is signed in: tells the main process when the app is used, shows
 * the warning a minute before the chosen time without use runs out, and starts
 * the window afresh when the app signs out. Any key or mouse movement keeps the
 * session, as does the button.
 */
export function IdleGuard(): JSX.Element {
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null)
  const lastPing = useRef(0)

  useEffect(() => {
    const ping = (): void => {
      const now = Date.now()
      if (now - lastPing.current < PING_EVERY_MS) return
      lastPing.current = now
      window.api.session.activity()
    }
    let at = { x: -1, y: -1 }
    const onUse = (e: Event): void => {
      // A pointer "move" with the pointer where it was is the page redrawing under it, not a person.
      if (e.type === 'pointermove') {
        const { screenX: x, screenY: y } = e as PointerEvent
        if (Math.abs(x - at.x) + Math.abs(y - at.y) < 3) return
        at = { x, y }
      }
      ping()
      setSecondsLeft(null)
    }
    for (const e of USE) window.addEventListener(e, onUse, { capture: true, passive: true })
    window.api.session.activity() // signing in counts as use
    const offWarning = window.api.session.onIdleWarning(({ secondsLeft: s }) => {
      lastPing.current = 0 // the next movement reports at once
      setSecondsLeft(s)
    })
    const offSignedOut = window.api.session.onSignedOut(() => void signOut())
    return () => {
      for (const e of USE) window.removeEventListener(e, onUse, { capture: true })
      offWarning()
      offSignedOut()
    }
  }, [])

  // The countdown on screen; the main process signs out on its own clock.
  const counting = secondsLeft !== null && secondsLeft > 0
  useEffect(() => {
    if (!counting) return
    const t = window.setInterval(() => setSecondsLeft((s) => (s === null ? null : Math.max(0, s - 1))), 1000)
    return () => window.clearInterval(t)
  }, [counting])

  const stay = (): void => {
    lastPing.current = Date.now()
    window.api.session.activity()
    setSecondsLeft(null)
  }

  return (
    <Modal open={secondsLeft !== null} labelledBy="idle-title" describedBy="idle-text" role="alertdialog" initialFocus="[data-autofocus]">
      <h2 id="idle-title" className="text-lg font-light text-white/95">
        Still there?
      </h2>
      <p id="idle-text" className="mt-2 text-sm text-white/60">
        Nobody has used the app for a while, so it will sign out to keep clients’ details safe. Press any key or move the mouse to stay signed in.
      </p>
      <p className="mt-4 text-3xl font-light tabular-nums text-amber-200/90" aria-hidden data-testid="idle-countdown">
        {secondsLeft ? clock(secondsLeft) : 'Signing out…'}
      </p>
      <div className="mt-5 flex justify-end">
        <button
          type="button"
          data-autofocus
          onClick={stay}
          className="rounded-xl bg-aether/90 px-4 py-2 text-sm font-medium text-black hover:bg-aether"
          data-testid="idle-stay"
        >
          Stay signed in
        </button>
      </div>
    </Modal>
  )
}
