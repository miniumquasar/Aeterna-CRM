/**
 * The person's own second factor at sign-in (an authenticator app's code):
 * state and actions for TotpSetupView.tsx, which draws what this returns.
 * Owned by the auth domain (C13.5c; OD-33 (b)).
 *
 * The channels (P8.95f):
 *  - `account.secondFactor`: whether it is on, or being set up;
 *  - `account.beginSecondFactor`: a new secret, shown this once (held here
 *    only, never stored by the renderer); needs the password confirmed, so
 *    it runs through withReauth();
 *  - `account.confirmSecondFactor`: the first code from the app turns it on;
 *  - `account.turnOffSecondFactor`: turns it off, or stops a setup; asks
 *    first when it is on, and needs the password confirmed too.
 *
 *   const totp = useTotpSetup()
 *   <TotpSetupView {...totp} />
 *
 * On a Mac, Copy setup link clears the clipboard SETUP_LINK_CLEAR_SECONDS
 * (30) after the last copy (P9.76g, M-023): the link holds the secret. The
 * clear is unconditional, as copySecret's ends in practice (usePracticeKit.ts):
 * the page may write to the clipboard but not read it (main/index.ts allows
 * only clipboard-sanitized-write), so it can't check what is there first.
 * Off a Mac the copy is as before, with no timer.
 *
 * useSecondFactorSignIn() is the sign-in screen's code step: after the
 * right password, when `auth.signIn` answered that the code is needed, it
 * sends the password again with the code.
 */
import { useRef, useState } from 'react'
import type { SecondFactorNeeded, SecondFactorStatus } from '@shared/contracts/auth'
import { formatTotpSecret, normaliseTotpCode, TOTP_DIGITS } from '@shared/domain/auth'
import { isMac } from '@renderer/lib/platform'
import { confirmAction } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { errorMessage, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { rememberUsername, setSignOutNotice } from '@renderer/stores/session'

/** A setup just started: what the person types or copies into their app. Held only while the screen is open. */
export interface TotpNewSecret {
  /** In groups of four, for typing: 'ABCD EFGH …'. */
  secret: string
  /** The otpauth:// link, for an app that takes one. */
  otpauthUri: string
}

export interface TotpReady {
  state: 'ready'
  status: SecondFactorStatus
  /** The secret from the setup started on this screen, or null (it is shown once only). */
  newSecret: TotpNewSecret | null
  code: string
  setCode: (code: string) => void
  /** What's wrong with the code typed, under its box. */
  codeError: string | null
  /** A refusal that isn't about the code. */
  error: string | null
  begin: () => void
  beginning: boolean
  confirm: () => void
  confirming: boolean
  /** Turns the second factor off (asks first), or stops a setup. */
  turnOff: () => void
  turningOff: boolean
  copyLink: () => void
}

export type TotpSetupState =
  | { state: 'loading' }
  | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean }
  | TotpReady

const INVALIDATES = ['account.secondFactor', 'account.get'] as const

/**
 * How long the Mac keeps a copied setup link on the clipboard: the vault's
 * CLIPBOARD_CLEAR_SECONDS (shared/domain/reference-types.ts), 30, which
 * tests/renderer/auth/totp.test.tsx holds this to. Not imported from there:
 * the sign-in screen loads this file at start, and the import would bring
 * every reference type into the entry chunk (about 39 KB, over its budget).
 */
export const SETUP_LINK_CLEAR_SECONDS = 30

export function useTotpSetup(): TotpSetupState {
  const status = useApiQuery('account.secondFactor', undefined)
  const [newSecret, setNewSecret] = useState<TotpNewSecret | null>(null)
  const [code, setCodeValue] = useState('')
  const [codeError, setCodeError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const begin = useApiMutation('account.beginSecondFactor', { invalidates: INVALIDATES })
  const confirm = useApiMutation('account.confirmSecondFactor', { invalidates: INVALIDATES })
  const turnOff = useApiMutation('account.turnOffSecondFactor', { invalidates: INVALIDATES })
  // The Mac's clipboard clear after the last copy. Kept when the screen closes, so the link is still cleared.
  const clearTimer = useRef<number | null>(null)

  if (status.isPending) return { state: 'loading' }
  if (status.isError) return { state: 'error', error: status.error, retry: () => void status.refetch(), retrying: status.isFetching }

  const clear = (): void => {
    setCodeValue('')
    setCodeError(null)
    setError(null)
  }

  const runBegin = async (): Promise<void> => {
    clear()
    try {
      const setup = await withReauth(() => begin.mutateAsync(undefined), { action: 'set up your second factor' })
      setNewSecret({ secret: formatTotpSecret(setup.secret), otpauthUri: setup.otpauthUri })
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) setError(errorMessage(err))
    }
  }

  const runConfirm = (): void => {
    const typed = normaliseTotpCode(code)
    if (!typed) {
      setCodeError(`Enter the ${TOTP_DIGITS}-digit code your authenticator app shows.`)
      return
    }
    setCodeError(null)
    setError(null)
    confirm.mutate(
      { code: typed },
      {
        onSuccess: () => {
          setNewSecret(null)
          clear()
          toast.success('Second factor on', { description: 'From now on, signing in asks for the code from your authenticator app.' })
        },
        onError: (err) => {
          if (err.field === 'code') {
            setCodeError(err.message)
            setCodeValue('')
          } else setError(err.message)
        }
      }
    )
  }

  const runTurnOff = async (): Promise<void> => {
    const on = status.data.on
    if (
      on &&
      !(await confirmAction({
        title: 'Turn off your second factor?',
        body: 'Signing in will ask for your password only. You can set it up again at any time.',
        confirmLabel: 'Turn off',
        tone: 'danger'
      }))
    )
      return
    clear()
    try {
      await withReauth(() => turnOff.mutateAsync(undefined), { action: on ? 'turn off your second factor' : 'stop setting up your second factor' })
      setNewSecret(null)
      if (on) toast.success('Second factor off', { description: 'Signing in asks for your password only.' })
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) setError(errorMessage(err))
    }
  }

  const copyLink = async (): Promise<void> => {
    if (!newSecret) return
    try {
      await navigator.clipboard.writeText(newSecret.otpauthUri)
      if (!isMac()) {
        toast.success('Setup link copied')
        return
      }
      toast.success('Setup link copied', { description: `The clipboard is cleared in ${SETUP_LINK_CLEAR_SECONDS} seconds.` })
      if (clearTimer.current !== null) window.clearTimeout(clearTimer.current)
      clearTimer.current = window.setTimeout(() => {
        clearTimer.current = null
        void navigator.clipboard.writeText('').catch(() => undefined)
      }, SETUP_LINK_CLEAR_SECONDS * 1000)
    } catch {
      toast.error('The setup link couldn’t be copied', { description: 'Type the key into your authenticator app instead.' })
    }
  }

  return {
    state: 'ready',
    status: status.data,
    newSecret,
    code,
    setCode: (value) => {
      setCodeValue(value)
      if (codeError) setCodeError(null)
    },
    codeError,
    error,
    begin: () => void runBegin(),
    beginning: begin.isPending,
    confirm: runConfirm,
    confirming: confirm.isPending,
    turnOff: () => void runTurnOff(),
    turningOff: turnOff.isPending,
    copyLink: () => void copyLink()
  }
}

// ── The code at sign-in ─────────────────────────────────────────────────────

export interface SecondFactorSignInState {
  code: string
  setCode: (code: string) => void
  /** What's wrong with the code, under its box. */
  codeError: string | null
  /** A refusal that stops signing in (the account locked, access off): shown as a notice. */
  blocked: { locked: boolean; message: string } | null
  /** Any other refusal. */
  error: string | null
  submit: () => void
  submitting: boolean
}

/** The code step of signing in, for `person` whose password was right. */
export function useSecondFactorSignIn(person: SecondFactorNeeded, password: string): SecondFactorSignInState {
  const [code, setCodeValue] = useState('')
  const [codeError, setCodeError] = useState<string | null>(null)
  const [blocked, setBlocked] = useState<SecondFactorSignInState['blocked']>(null)
  const [error, setError] = useState<string | null>(null)
  const signIn = useApiMutation('auth.signIn', {
    invalidates: ['auth.status'],
    onSuccess: (data) => {
      if (data.signedIn) {
        rememberUsername(person.username)
        setSignOutNotice(null)
      } else setError('That didn’t sign you in. Go back to the sign-in page and try again.')
    },
    onError: (err) => {
      setCodeValue('')
      if (err.code === 'locked' || err.code === 'forbidden') setBlocked({ locked: err.code === 'locked', message: err.message })
      else if (err.field === 'code') setCodeError(err.message)
      else setError(err.message)
    }
  })

  const submit = (): void => {
    if (blocked) return
    const typed = normaliseTotpCode(code)
    if (!typed) {
      setCodeError(`Enter the ${TOTP_DIGITS}-digit code your authenticator app shows.`)
      return
    }
    setCodeError(null)
    setError(null)
    signIn.mutate({ username: person.username, password, code: typed })
  }

  return {
    code,
    setCode: (value) => {
      setCodeValue(value)
      if (codeError) setCodeError(null)
    },
    codeError,
    blocked,
    error,
    submit,
    submitting: signIn.isPending
  }
}
