/**
 * The password question's hooks: state and actions for ReauthDialogView.tsx,
 * which draws what they return (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * auth domain; <ReauthHost /> is mounted once by the signed-in shell
 * (IdleWarning) and once by the setup wizard.
 *
 *  - useReauthHost(): the question that is waiting in the reauth store
 *    (reauth.ts asks it), if any, with its answer, which closes it and tells
 *    the screen that asked whether the password was confirmed;
 *  - useReauthDialog(action, onAnswer): the password as typed, the dialog's
 *    own check (a password), `auth.reauth` with the busy state, and main's
 *    refusal under the box. A session that has ended (locked, or no longer
 *    signed in) answers "no" and invalidates through SESSION_QUERIES, so the
 *    shell turns to the sign-in screen, which says why when it was locked.
 *
 *   const question = useReauthHost()
 *   question ? <ReauthQuestion key={question.id} … /> : null
 *   const dialog = useReauthDialog(action, onAnswer)
 *   <ReauthDialogView {...dialog} />
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Channel } from '@shared/ipc/contract'
import { ApiCallError, invoke } from '../../lib/api'
import { setSignOutNotice } from '../../stores/session'
import { useReauthStore } from './reauth'

/** What a session the main process no longer holds makes stale: the sign-in state, so the shell turns to the sign-in screen. */
export const SESSION_QUERIES: readonly Channel[] = ['auth.status']

/** The question waiting to be answered. */
export interface ReauthQuestion {
  /** The question's own id: the dialog starts afresh for each question. */
  id: number
  /** Finishes "To …, confirm it’s you.": 'print the recovery sheet'. */
  action?: string
  /** Closes the question and tells the screen that asked whether the password was confirmed. */
  answer: (confirmed: boolean) => void
}

/** The question that is waiting in the reauth store, or null when there is none. */
export function useReauthHost(): ReauthQuestion | null {
  const pending = useReauthStore((s) => s.pending)
  const close = useReauthStore((s) => s.close)
  if (!pending) return null
  return {
    id: pending.id,
    action: pending.options.action,
    answer: (confirmed) => {
      close(pending.id)
      pending.resolve(confirmed)
    }
  }
}

/** What ReauthDialogView draws, and what it calls back. */
export interface ReauthDialogState {
  /** Finishes "To …, confirm it’s you."; without it, "To carry on, confirm it’s you." */
  action?: string
  /** The password as typed. */
  password: string
  /** Takes the password as typed, clearing the refusal under the box. */
  onPasswordChange: (value: string) => void
  /** The dialog's own check or main's refusal, under the box; null when there is none. */
  error: string | null
  /** The password is being checked: Confirm shows as busy. */
  busy: boolean
  /** Confirm (and Enter): checks the password. */
  onSubmit: () => void
  /** Cancel (and Escape): answers "no". */
  onCancel: () => void
}

export function useReauthDialog(action: string | undefined, onAnswer: (confirmed: boolean) => void): ReauthDialogState {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const queryClient = useQueryClient()

  const submit = async (): Promise<void> => {
    if (!password) {
      setError('Enter your password.')
      return
    }
    setBusy(true)
    const result = await invoke('auth.reauth', { password })
    setBusy(false)
    if (result.ok) {
      onAnswer(true)
      return
    }
    setPassword('')
    if (result.error.code === 'locked' || result.error.code === 'unauthenticated') {
      // The session has ended: back to sign-in, saying why.
      if (result.error.code === 'locked') setSignOutNotice({ kind: 'locked' })
      onAnswer(false)
      for (const c of SESSION_QUERIES) void queryClient.invalidateQueries({ queryKey: [c] })
      return
    }
    setError(new ApiCallError(result.error, 'auth.reauth').message)
  }

  return {
    action,
    password,
    onPasswordChange: (value) => {
      setPassword(value)
      setError(null)
    },
    error,
    busy,
    onSubmit: () => void submit(),
    onCancel: () => onAnswer(false)
  }
}
