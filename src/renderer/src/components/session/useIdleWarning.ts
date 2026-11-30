/**
 * Idle sign-out: state and actions for IdleWarningView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the auth domain.
 *
 *  - `auth.session` gives the person's idle time (DEFAULT_IDLE_MINUTES until
 *    it is read).
 *  - Input (keys, the pointer, the wheel, touch) counts as using the app; it
 *    is reported through `auth.activity` at most every
 *    ACTIVITY_REPORT_SECONDS, which keeps the session open in the main
 *    process. Background reads never count. A report refused as
 *    unauthenticated invalidates through SESSION_QUERIES, so the shell turns
 *    to the sign-in screen.
 *  - IDLE_WARNING_SECONDS before the idle time runs out, the warning opens and
 *    counts down. While it shows, only Stay signed in (or Escape) keeps the
 *    person signed in; input doesn't.
 *  - At the end, or straight away after the PC wakes from sleep past it (the
 *    clock is wall-clock time), they are signed out with the reason 'idle'
 *    and the sign-in screen says why.
 *  - `session.ended`: the main process ended the session itself (idle in the
 *    background, locked, access off, expired); the sign-in screen says why.
 * The idle times and `idleLabel` come from `@shared/domain/auth`.
 *
 *   const warning = useIdleWarning()
 *   <IdleWarningView {...warning} />
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ACTIVITY_REPORT_SECONDS, DEFAULT_IDLE_MINUTES, IDLE_WARNING_SECONDS, idleLabel } from '@shared/domain/auth'
import type { Channel } from '@shared/ipc/contract'
import { invoke, useApiEvent, useApiQuery } from '@renderer/lib/api'
import { setSignOutNotice, useSignOut } from '@renderer/stores/session'

/** What a session the main process no longer holds makes stale: the sign-in state, so the shell turns to the sign-in screen. */
export const SESSION_QUERIES: readonly Channel[] = ['auth.status']

/** The input that counts as using the app. */
const INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const

/** Seconds as the warning's clock shows them: 59 → '0:59'. */
function countdown(seconds: number): string {
  const s = Math.max(0, seconds)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** What a screen reader hears as the warning counts down: a word at the start and near the end. */
function liveWordsFor(secondsLeft: number | null): string {
  if (secondsLeft === null) return ''
  if (secondsLeft > 30) return 'You’ll be signed out in under a minute.'
  if (secondsLeft <= 10) return 'Ten seconds left.'
  return ''
}

export interface IdleWarningState {
  /** Whether the warning shows: the last IDLE_WARNING_SECONDS of the person's idle time. */
  open: boolean
  /** 'For the practice’s security, AETERNA CRM signs you out after 30 minutes without use.' */
  description: string
  /** Seconds left before the sign-out; 0 while the warning is closed. */
  secondsLeft: number
  /** The whole warning in seconds: the ring's full turn. */
  warningSeconds: number
  /** The seconds left as the clock shows them: '0:59'. */
  clock: string
  /** What a screen reader hears as the warning counts down, or ''. */
  liveWords: string
  /** Stay signed in (and Escape): counts as using the app and reports it. */
  stay: () => void
  /** Sign out now. */
  leaveNow: () => void
}

export function useIdleWarning(): IdleWarningState {
  const queryClient = useQueryClient()
  const session = useApiQuery('auth.session', undefined, { staleTime: 5 * 60_000 })
  const idleMinutes = session.data?.idleMinutes ?? DEFAULT_IDLE_MINUTES
  // react-query keeps `mutate` the same function from render to render.
  const { mutate: signOut } = useSignOut()

  const lastInput = useRef(0)
  const lastReport = useRef(0)
  const reporting = useRef(false)
  const warningOpen = useRef(false)
  const signingOut = useRef(false)
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null)

  // Signing in counts as using the app.
  useEffect(() => {
    lastInput.current = Date.now()
    lastReport.current = Date.now()
  }, [])

  const report = useCallback(async (): Promise<void> => {
    if (reporting.current) return
    reporting.current = true
    lastReport.current = Date.now()
    try {
      const result = await invoke('auth.activity', undefined)
      if (!result.ok && result.error.code === 'unauthenticated') {
        for (const channel of SESSION_QUERIES) void queryClient.invalidateQueries({ queryKey: [channel] })
      }
    } finally {
      reporting.current = false
    }
  }, [queryClient])

  // Input counts as using the app (not while the warning asks the question).
  useEffect(() => {
    const onInput = (): void => {
      if (warningOpen.current) return
      const now = Date.now()
      lastInput.current = now
      if (now - lastReport.current >= ACTIVITY_REPORT_SECONDS * 1000) void report()
    }
    for (const name of INPUT_EVENTS) window.addEventListener(name, onInput, { capture: true, passive: true })
    return () => {
      for (const name of INPUT_EVENTS) window.removeEventListener(name, onInput, { capture: true })
    }
  }, [report])

  // The clock: warn, then sign out. Wall-clock time, so sleep is counted.
  useEffect(() => {
    const limit = idleMinutes * 60_000
    const tick = (): void => {
      if (signingOut.current) return
      const left = limit - (Date.now() - lastInput.current)
      if (left <= 0) {
        signingOut.current = true
        warningOpen.current = false
        setSecondsLeft(null)
        setSignOutNotice({ kind: 'idle', minutes: idleMinutes })
        signOut({ reason: 'idle' })
        return
      }
      if (left <= IDLE_WARNING_SECONDS * 1000) {
        warningOpen.current = true
        setSecondsLeft(Math.ceil(left / 1000))
      } else if (warningOpen.current) {
        warningOpen.current = false
        setSecondsLeft(null)
      }
    }
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [idleMinutes, signOut])

  // The main process ended the session itself (idle in the background, locked, access off).
  useApiEvent('session.ended', ({ reason }) => {
    if (reason === 'idle') setSignOutNotice({ kind: 'idle', minutes: idleMinutes })
    else if (reason === 'locked' || reason === 'access_removed' || reason === 'expired') setSignOutNotice({ kind: reason })
  })

  const stay = (): void => {
    lastInput.current = Date.now()
    warningOpen.current = false
    setSecondsLeft(null)
    void report()
  }

  const leaveNow = (): void => {
    signingOut.current = true
    warningOpen.current = false
    setSecondsLeft(null)
    signOut(undefined)
  }

  return {
    open: secondsLeft !== null,
    description: `For the practice’s security, AETERNA CRM signs you out after ${idleLabel(idleMinutes)} without use.`,
    secondsLeft: secondsLeft ?? 0,
    warningSeconds: IDLE_WARNING_SECONDS,
    clock: countdown(secondsLeft ?? 0),
    liveWords: liveWordsFor(secondsLeft),
    stay,
    leaveNow
  }
}
