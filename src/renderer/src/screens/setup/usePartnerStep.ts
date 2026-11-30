/**
 * The first-run wizard's First partner step: state and actions for
 * PartnerStepView.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the auth domain.
 *
 * The channel:
 *  - `setup.createFirstPartner`: Create partner account, once the step's
 *    checks find nothing, invalidating through SETUP_QUERIES; it sends the
 *    firm's name from the wizard's draft (when one was typed), remembers the
 *    username for the sign-in page and goes on to the next step, and a
 *    refusal shows on the box it names, or as the step's alert line when it
 *    names none of the step's boxes (the firm's name belongs to the step
 *    before).
 *
 * Also here: the values (the username suggested from the name until one is
 * typed), the checks found (your name; the shared usernameProblem() and
 * passwordProblem(); an email, if given, that looks like one, by the shared
 * looksLikeEmail(); the two passwords the same), and a box's check and the
 * alert line cleared once the box changes.
 *
 *   const s = usePartnerStep({ draft, next, back })
 *   <PartnerStepView {...s} />
 */
import { useState } from 'react'
import { looksLikeEmail, passwordProblem, suggestUsername, usernameProblem } from '@shared/contracts/auth'
import { useApiMutation } from '@renderer/lib/api'
import { rememberUsername } from '@renderer/stores/session'
import type { SetupStepProps } from './steps'
import { SETUP_QUERIES } from './useFirmStep'

/** The step's boxes, as `change()` names them. */
export type PartnerField = 'name' | 'username' | 'email' | 'password' | 'confirm'

/** What the checks or a refusal found: on the box it names, or the step's alert line (`form`). */
export type PartnerStepErrors = Partial<Record<PartnerField | 'form', string>>

/** The boxes a refusal from the main process can name on this step. */
const REFUSAL_FIELDS: readonly string[] = ['name', 'username', 'email', 'password']

export interface PartnerStepState {
  /** The firm's name from the wizard's draft, trimmed; empty when none was typed. */
  firmName: string
  /** Your name, as typed. */
  name: string
  /** The username: as typed, or suggested from your name until one is typed. */
  username: string
  /** Your email, as typed; it may stay empty. */
  email: string
  password: string
  /** The password again, to be sure it is what was meant. */
  confirm: string
  errors: PartnerStepErrors
  /** The account is being created. */
  saving: boolean
  /** A box changed: its value kept, and its check and the alert line cleared. */
  change: (field: PartnerField, value: string) => void
  /** Create partner account: checks the boxes, and creates the account if nothing stops it. */
  submit: () => void
  /** Back to the step before. */
  back: () => void
}

export function usePartnerStep({ draft, next, back }: Pick<SetupStepProps, 'draft' | 'next' | 'back'>): PartnerStepState {
  const [name, setName] = useState('')
  // Until the person types a username, one is suggested from their name.
  const [typedUsername, setTypedUsername] = useState<string | null>(null)
  const username = typedUsername ?? (name.trim() ? suggestUsername(name) : '')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<PartnerStepErrors>({})
  const create = useApiMutation('setup.createFirstPartner', {
    invalidates: SETUP_QUERIES,
    onSuccess: (_data, req) => {
      rememberUsername(req.username)
      next()
    },
    onError: (err) => setErrors(err.field && REFUSAL_FIELDS.includes(err.field) ? { [err.field]: err.message } : { form: err.message })
  })

  const submit = (): void => {
    const found: PartnerStepErrors = {}
    if (!name.trim()) found.name = 'Enter your name.'
    const u = usernameProblem(username)
    if (u) found.username = u
    if (email.trim() && !looksLikeEmail(email)) found.email = 'Enter an email address like you@example.co.uk, or leave it empty.'
    const p = passwordProblem(password, { username, name })
    if (p) found.password = p
    else if (password !== confirm) found.confirm = 'The two passwords don’t match.'
    setErrors(found)
    if (Object.keys(found).length) return
    create.mutate({ firmName: draft.firmName.trim() || undefined, name: name.trim(), username: username.trim(), email: email.trim() || null, password })
  }

  const setters: Record<PartnerField, (value: string) => void> = { name: setName, username: setTypedUsername, email: setEmail, password: setPassword, confirm: setConfirm }

  const change = (field: PartnerField, value: string): void => {
    setters[field](value)
    setErrors((e) => (e[field] || e.form ? { ...e, [field]: undefined, form: undefined } : e))
  }

  return { firmName: draft.firmName.trim(), name, username, email, password, confirm, errors, saving: create.isPending, change, submit, back }
}
