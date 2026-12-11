/**
 * Settings → Your sign-in: state and actions for AccountSectionView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the auth
 * domain.
 *
 * The channels:
 *  - `account.get`: who you are signed in as, your own idle setting and your
 *    latest sign-ins; loading, the problem with Try again, or the section;
 *  - `account.changePassword` (Change password), once the form's own checks
 *    pass (the current password typed; the new one by passwordProblem(), not
 *    the current one, and typed the same twice); it empties the form with its
 *    toast, and a refusal shows on the box it names (the current password's
 *    box emptied) or as the form's problem;
 *  - `account.setIdle` (Sign me out after): the practice's setting or a
 *    shorter one, with its toasts;
 *  - the second factor's four channels, through useTotpSetup() (drawn by
 *    TotpSetupView);
 *  - on a Mac only (isMac()), `touchId.setting` and `touchId.setChoice`:
 *    Touch ID after the idle sign-out, the person's own choice on this Mac
 *    (OD-133 (b), P9.68k). Shown only where macOS can ask; turning it on asks
 *    for the password first (withReauth). Off a Mac neither channel is called
 *    and `touchId` is null, so the section is as it was.
 * Both saves invalidate through ACCOUNT_QUERIES. Open People (partners only)
 * goes to Settings → People in place of this section. The password and idle
 * rules and the sign-in words come from `@shared/domain/auth`.
 *
 *   const s = useAccountSection()
 *   if (s.state === 'ready') <AccountSectionView {...s} />
 */
import { useState } from 'react'
import type { Account } from '@shared/contracts/auth'
import { IDLE_CHOICES, MIN_PASSWORD_LENGTH, idleLabel, passwordProblem, signInFailureLabel, signInFailureNote, type PasswordContext, type SignInOutcome } from '@shared/domain/auth'
import { ROLE_LABELS, type Role } from '@shared/domain/roles'
import type { Channel } from '@shared/ipc/contract'
import { toast } from '@renderer/stores/toast'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { errorMessage, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { isMac } from '@renderer/lib/platform'
import { formatRelative } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { useTotpSetup, type TotpSetupState } from '@renderer/screens/security/useTotpSetup'

/** What a change to your sign-in makes stale: this section and the session (the title bar's name, the idle timer). */
export const ACCOUNT_QUERIES: readonly Channel[] = ['account.get', 'auth.session']

/** The words for an outcome with no label of its own in the auth domain; a wrong password or code takes `signInFailureLabel`'s (OD-75 (b)). */
const OUTCOME_LABELS: Record<SignInOutcome, string> = {
  success: 'Signed in',
  wrong_password: 'Wrong password',
  unknown_user: 'Unknown username',
  locked: 'Refused: the account was locked',
  access_off: 'Refused: access was off'
}

/** Who you are signed in as, as the top of the section shows it. */
export interface AccountYou {
  name: string
  username: string
  email: string | null
  role: Role
  /** 'Partner', 'Manager', 'Staff'. */
  roleLabel: string
  /** 'Password last changed 3 days ago.', or that it hasn't been since the account was made. */
  passwordWords: string
  /** Who changes your name, email and role. */
  whoChanges: string
  /** Open People: Settings → People in place of this section; null for anyone but a partner. */
  openPeople: (() => void) | null
}

/** What the form shows under a box, or as its own problem. */
export interface AccountPasswordErrors {
  currentPassword?: string
  newPassword?: string
  again?: string
  /** A refusal that names no box. */
  form?: string
}

/** Change your password. */
export interface AccountPasswordForm {
  current: string
  setCurrent: (value: string) => void
  next: string
  setNext: (value: string) => void
  again: string
  setAgain: (value: string) => void
  /** Your username and name, which the new password's strength guide leaves out. */
  context: PasswordContext
  /** The new password box's hint: 'At least 10 characters.' */
  nextHint: string
  errors: AccountPasswordErrors
  /** Change password: the form's checks, then `account.changePassword`. */
  submit: () => void
  changing: boolean
}

/** One choice in Sign me out after. */
export interface AccountIdleOption {
  value: string
  label: string
}

/** When you step away. */
export interface AccountIdleChoice {
  /** 'practice' for the practice's setting, or your own minutes. */
  value: string
  /** The practice's setting first, then every shorter time. */
  options: AccountIdleOption[]
  choose: (value: string) => void
  saving: boolean
  /** Where the practice's setting is changed, or who changes it. */
  whoSets: string
}

/** One of your recent sign-ins. */
export interface AccountSignIn {
  id: number
  /** When it was tried (ISO). */
  at: string
  outcome: SignInOutcome
  /** 'Signed in', 'Wrong authenticator code', 'Refused: the account was locked'. */
  label: string
  /** More to say about it, or null. */
  note: string | null
}

/** Touch ID after the idle sign-out, on this Mac (OD-133 (b)). */
export interface AccountTouchId {
  on: boolean
  /** Turns it on (after the password) or off. */
  choose: (on: boolean) => void
  saving: boolean
}

export interface AccountSectionReady {
  state: 'ready'
  you: AccountYou
  password: AccountPasswordForm
  /** The second factor at sign-in, for TotpSetupView. */
  totp: TotpSetupState
  idle: AccountIdleChoice
  /** Only on a Mac where macOS can ask for Touch ID; null everywhere else (Windows included). */
  touchId: AccountTouchId | null
  /** Your latest sign-ins, newest first. */
  signIns: AccountSignIn[]
}

export type AccountSectionState =
  | { state: 'loading' }
  | { state: 'error'; title: string; error: ApiCallError; retry: () => void; retrying: boolean }
  | AccountSectionReady

export function useAccountSection(): AccountSectionState {
  const account = useApiQuery('account.get', undefined)
  const totp = useTotpSetup()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [errors, setErrors] = useState<AccountPasswordErrors>({})
  const change = useApiMutation('account.changePassword', {
    invalidates: ACCOUNT_QUERIES,
    onSuccess: () => {
      setCurrent('')
      setNext('')
      setAgain('')
      setErrors({})
      toast.success('Password changed', { description: 'Use the new one next time you sign in.' })
    },
    onError: (err) => {
      if (err.field === 'currentPassword') setCurrent('')
      setErrors(err.field ? { [err.field]: err.message } : { form: err.message })
    }
  })
  const mac = isMac()
  const touch = useApiQuery('touchId.setting', undefined, { enabled: mac })
  const setTouch = useApiMutation('touchId.setChoice', { invalidates: ['touchId.setting'] })
  const chooseTouchId = async (on: boolean): Promise<void> => {
    try {
      const next = await withReauth(() => setTouch.mutateAsync({ on }), { action: on ? 'turn on Touch ID' : 'turn off Touch ID' })
      toast.success(next.on ? 'Touch ID turned on for this Mac' : 'Touch ID turned off for this Mac', {
        description: next.on ? 'After you’re signed out for being away, Touch ID can sign you back in. Your password always works too.' : 'Sign in with your password after a while away.'
      })
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error('That didn’t change', { description: errorMessage(err) })
    }
  }
  const save = useApiMutation('account.setIdle', {
    invalidates: ACCOUNT_QUERIES,
    onSuccess: (a) => void toast.success(`You’ll be signed out after ${idleLabel(a.idle.effectiveMinutes)} without use`),
    onError: (err) => void toast.error('That didn’t change', { description: err.message })
  })

  if (account.isPending) return { state: 'loading' }
  if (account.isError) return { state: 'error', title: 'Your sign-in couldn’t be loaded', error: account.error, retry: () => void account.refetch(), retrying: account.isFetching }
  const a: Account = account.data
  const partner = a.role === 'partner'
  const context: PasswordContext = { username: a.username, name: a.name }

  const submit = (): void => {
    const found: AccountPasswordErrors = {}
    if (!current) found.currentPassword = 'Enter your current password.'
    const problem = passwordProblem(next, context)
    if (problem) found.newPassword = problem
    else if (next === current) found.newPassword = 'That is your current password. Choose a new one.'
    else if (next !== again) found.again = 'The two passwords don’t match.'
    setErrors(found)
    if (Object.keys(found).length === 0) change.mutate({ currentPassword: current, newPassword: next })
  }

  const { practiceMinutes, ownMinutes } = a.idle
  return {
    state: 'ready',
    you: {
      name: a.name,
      username: a.username,
      email: a.email,
      role: a.role,
      roleLabel: ROLE_LABELS[a.role],
      passwordWords: a.passwordChangedAt ? `Password last changed ${formatRelative(a.passwordChangedAt)}.` : 'Password not changed since the account was made.',
      whoChanges: partner ? 'Change your name or email in People; another partner changes your role.' : 'A partner changes your name, email and role.',
      openPeople: partner ? () => navigate('settings', { section: 'people' }, { replace: true }) : null
    },
    password: {
      current,
      setCurrent,
      next,
      setNext,
      again,
      setAgain,
      context,
      nextHint: `At least ${MIN_PASSWORD_LENGTH} characters.`,
      errors,
      submit,
      changing: change.isPending
    },
    totp,
    idle: {
      value: ownMinutes === null ? 'practice' : String(ownMinutes),
      options: [
        { value: 'practice', label: `The practice’s setting: ${idleLabel(practiceMinutes)}` },
        ...IDLE_CHOICES.filter((m) => m < practiceMinutes).map((m) => ({ value: String(m), label: idleLabel(m) }))
      ],
      choose: (v) => save.mutate({ minutes: v === 'practice' ? null : Number(v) }),
      saving: save.isPending,
      whoSets: partner ? 'The practice’s setting is in Settings → People.' : 'A partner sets the practice’s longest time.'
    },
    touchId:
      mac && touch.data?.available
        ? { on: touch.data.on, choose: (on) => void chooseTouchId(on), saving: setTouch.isPending }
        : null,
    signIns: a.recentSignIns.map((e) => ({
      id: e.id,
      at: e.at,
      outcome: e.outcome,
      label: signInFailureLabel(e.outcome, e.detail) ?? OUTCOME_LABELS[e.outcome],
      note: signInFailureNote(e.outcome, e.detail)
    }))
  }
}
