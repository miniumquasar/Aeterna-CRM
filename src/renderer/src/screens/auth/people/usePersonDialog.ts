/**
 * One person, opened by a partner: state and actions for PersonDialogView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * auth domain.
 *
 * The channels:
 *  - `people.update`: their name and email, checked here first (a name, and
 *    an email that looks like one or none), main's refusal put by the field
 *    it names; invalidating through PERSON_DETAILS_QUERIES;
 *  - `people.setRole` (making them a partner asks first), `people.setAccess`
 *    (turning it off asks first) and `people.unlock` (Unlock, or Clear the
 *    count), each with its toast;
 *  - `people.turnOffSecondFactor`, after asking and the partner's password
 *    again (withReauth);
 *  - `people.removalCheck`, called before a removal: a refusal is kept to
 *    show why and the way forward; otherwise `people.remove` after asking,
 *    which closes the dialog.
 *
 * Every change to the person invalidates through PEOPLE_QUERIES. The hook is
 * called once per person (the container keys it by their id), so what was
 * typed and a refused removal start afresh for each one.
 *
 *   const s = usePersonDialog(person, onClose, lockAfter)
 *   <PersonBodyView {...s} />
 */
import { useState, type FormEvent } from 'react'
import type { Person, RemovalCheck } from '@shared/contracts/auth'
import { looksLikeEmail } from '@shared/domain/auth'
import type { Role } from '@shared/domain/roles'
import type { Channel } from '@shared/ipc/contract'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { call, errorMessage, useApiMutation } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { roleNoun } from './people-ui'

/** What a change to a person makes stale: the list of people. */
export const PEOPLE_QUERIES: readonly Channel[] = ['people.list']
/** What a change to their name or email makes stale too: who work can be given to, and the signed-in person's own name. */
export const PERSON_DETAILS_QUERIES: readonly Channel[] = [...PEOPLE_QUERIES, 'people.directory', 'auth.status']

export interface PersonDetailsState {
  name: string
  setName: (v: string) => void
  email: string
  setEmail: (v: string) => void
  /** A refusal by field (`name`, `email`), or `form` for one that belongs to no field. */
  errors: Record<string, string>
  /** The name or email differs from what is saved. */
  changed: boolean
  saving: boolean
  submit: (e: FormEvent<HTMLFormElement>) => void
}

export interface PersonDialogState {
  person: Person
  /** Wrong passwords in a row before an account locks. */
  lockAfter: number
  details: PersonDetailsState
  /** Change their role; making them a partner asks first. */
  chooseRole: (role: Role) => void
  /** Turn their access on, or off after asking. */
  chooseAccess: (active: boolean) => void
  accessPending: boolean
  /** Unlock their account, or clear the count of wrong passwords. */
  unlock: () => void
  unlocking: boolean
  /** Turn off their second factor, after asking and the partner's password again. */
  turnOffSecondFactor: () => void
  turningOffSecondFactor: boolean
  /** Set a temporary password: the dialog for it is open. */
  resetOpen: boolean
  openReset: () => void
  closeReset: () => void
  /** What the last removal check found; null until one is made. */
  removal: RemovalCheck | null
  /** Check, then remove them after asking. */
  startRemove: () => void
  /** The removal is being checked or sent. */
  removing: boolean
  /** For the partner's own row: close and go to Your sign-in. */
  openOwnSignIn: () => void
}

export function usePersonDialog(person: Person, onClose: () => void, lockAfter: number): PersonDialogState {
  const confirm = useConfirm()
  const details = usePersonDetails(person)
  const [resetOpen, setResetOpen] = useState(false)
  const [removal, setRemoval] = useState<RemovalCheck | null>(null)
  const [checking, setChecking] = useState(false)
  const fail = (err: { message: string }): void => void toast.error('That didn’t change', { description: err.message })
  const setRole = useApiMutation('people.setRole', { invalidates: PEOPLE_QUERIES, onError: fail, onSuccess: (p) => toast.success(`${p.name} is now ${roleNoun(p.role)}`) })
  const setAccess = useApiMutation('people.setAccess', {
    invalidates: PEOPLE_QUERIES,
    onError: fail,
    onSuccess: (p) => toast.success(p.active ? `${p.name} can sign in again` : `${p.name}’s access is off`)
  })
  const unlock = useApiMutation('people.unlock', { invalidates: PEOPLE_QUERIES, onError: fail, onSuccess: (p) => toast.success(`${p.name}’s account is unlocked`) })
  const secondFactorOff = useApiMutation('people.turnOffSecondFactor', { invalidates: PEOPLE_QUERIES })
  const remove = useApiMutation('people.remove', {
    invalidates: PEOPLE_QUERIES,
    onError: fail,
    onSuccess: () => {
      toast.success(`${person.name} has been removed`)
      onClose()
    }
  })

  const chooseRole = async (role: Role): Promise<void> => {
    if (role === person.role) return
    if (role === 'partner') {
      const ok = await confirm({
        title: `Make ${person.name} a partner?`,
        body: 'Partners can do everything: manage people, the vault and the licence, and delete records the practice must keep.',
        confirmLabel: 'Make them a partner'
      })
      if (!ok) return
    }
    setRole.mutate({ id: person.id, role })
  }

  const chooseAccess = async (active: boolean): Promise<void> => {
    if (!active) {
      const ok = await confirm({
        title: `Turn off ${person.name}’s access?`,
        body: 'They are signed out now and can’t sign in until a partner turns it back on. Their clients and records stay exactly as they are.',
        confirmLabel: 'Turn access off',
        tone: 'danger'
      })
      if (!ok) return
    }
    setAccess.mutate({ id: person.id, active })
  }

  const turnOffSecondFactor = async (): Promise<void> => {
    const ok = await confirm({
      title: `Turn off ${person.name}’s second factor?`,
      body: 'They sign in with their password alone until they set it up again.',
      confirmLabel: 'Turn off second factor',
      tone: 'danger'
    })
    if (!ok) return
    try {
      await withReauth(() => secondFactorOff.mutateAsync({ id: person.id }), { action: `turn off ${person.name}’s second factor` })
      toast.success(`${person.name}’s second factor is off`)
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) fail({ message: errorMessage(err) })
    }
  }

  const startRemove = async (): Promise<void> => {
    setChecking(true)
    try {
      const check = await call('people.removalCheck', { id: person.id })
      setRemoval(check)
      if (!check.canRemove) return
      const ok = await confirm({
        title: `Remove ${person.name}?`,
        body: `${person.name} can no longer sign in and leaves the list of people. The audit log keeps everything they did. This can’t be undone; to stop them signing in for a while, turn their access off instead.`,
        confirmLabel: `Remove ${person.name}`,
        tone: 'danger'
      })
      if (ok) remove.mutate({ id: person.id })
    } catch (err) {
      toast.error('That couldn’t be checked', { description: errorMessage(err) })
    } finally {
      setChecking(false)
    }
  }

  return {
    person,
    lockAfter,
    details,
    chooseRole: (role) => void chooseRole(role),
    chooseAccess: (active) => void chooseAccess(active),
    accessPending: setAccess.isPending,
    unlock: () => unlock.mutate({ id: person.id }),
    unlocking: unlock.isPending,
    turnOffSecondFactor: () => void turnOffSecondFactor(),
    turningOffSecondFactor: secondFactorOff.isPending,
    resetOpen,
    openReset: () => setResetOpen(true),
    closeReset: () => setResetOpen(false),
    removal,
    startRemove: () => void startRemove(),
    removing: checking || remove.isPending,
    openOwnSignIn: () => {
      onClose()
      navigate('settings', { section: 'account' }, { replace: true })
    }
  }
}

/** Their name and email as typed, checked before they are sent. */
function usePersonDetails(person: Person): PersonDetailsState {
  const [name, setName] = useState(person.name)
  const [email, setEmail] = useState(person.email ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const update = useApiMutation('people.update', {
    invalidates: PERSON_DETAILS_QUERIES,
    onSuccess: (p) => toast.success(`${p.name}’s details saved`),
    onError: (err) => setErrors(err.field ? { [err.field]: err.message } : { form: err.message })
  })
  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault()
    const found: Record<string, string> = {}
    if (!name.trim()) found.name = 'Enter their name.'
    if (email.trim() && !looksLikeEmail(email)) found.email = 'Enter an email address like name@example.co.uk, or leave it empty.'
    setErrors(found)
    if (Object.keys(found).length === 0) update.mutate({ id: person.id, name: name.trim(), email: email.trim() || null })
  }
  return {
    name,
    setName,
    email,
    setEmail,
    errors,
    changed: name.trim() !== person.name || (email.trim() || null) !== person.email,
    saving: update.isPending,
    submit
  }
}
