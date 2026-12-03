/**
 * Settings → People: state and actions for PeopleSectionView.tsx, which draws
 * what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the auth domain.
 *
 * The channels:
 *  - `people.list`: everyone who can sign in, the invitations waiting, how
 *    the practice signs people out and how many wrong passwords lock an
 *    account; with `auth.status` for the firm's name on an invitation;
 *  - `people.renewInvite`: a new code for an invitation (the old one stops
 *    working), shown once in the code dialog;
 *  - `people.cancelInvite`, after asking, with its toast;
 *  - `people.setIdlePolicy`: how long without use before everyone is signed
 *    out, with its toast.
 *
 * The invitations invalidate through PEOPLE_QUERIES (the auth domain's, from
 * usePersonDialog.ts); the idle policy through IDLE_POLICY_QUERIES, as it
 * changes the session and each person's own sign-in too.
 *
 *   const s = usePeopleSection()
 *   if (s.state === 'ready') <PeopleSectionView {...s} />
 */
import { useState } from 'react'
import type { InviteCreated, PendingInvite, Person } from '@shared/contracts/auth'
import { idleLabel } from '@shared/domain/auth'
import type { Channel } from '@shared/ipc/contract'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { PEOPLE_QUERIES } from '@renderer/screens/auth/people/usePersonDialog'
import { useAuthStatus } from '@renderer/stores/session'

/** What a change to the idle policy makes stale: the list, the session's sign-out time, and each person's own choice beside it. */
export const IDLE_POLICY_QUERIES: readonly Channel[] = [...PEOPLE_QUERIES, 'auth.session', 'account.get']

export interface PeopleSectionReady {
  state: 'ready'
  /** Everyone who can sign in. */
  everyone: Person[]
  /** How many of them are signed in now. */
  signedIn: number
  /** Those whose account is locked. */
  locked: Person[]
  /** The invitations waiting. */
  invites: PendingInvite[]
  /** The firm's name, for the invitation's words; null until it is known. */
  firmName: string | null
  /** Wrong passwords in a row before an account locks. */
  lockAfter: number
  /** The minutes without use before everyone is signed out. */
  practiceMinutes: number
  /** The person whose dialog is open, as last read; null while it is closed. */
  open: Person | null
  openPerson: (person: Person) => void
  closePerson: () => void
  /** The Invite someone dialog is open. */
  inviting: boolean
  openInvite: () => void
  closeInvite: () => void
  /** A new code just made for an invitation, shown once; null otherwise. */
  renewed: InviteCreated | null
  closeRenewed: () => void
  /** Make a new code for an invitation. */
  renewInvite: (invite: PendingInvite) => void
  /** The invitation whose new code is being made; null when none is. */
  renewingId: number | null
  /** Cancel an invitation, after asking. */
  cancelInvite: (invite: PendingInvite) => void
  /** Choose the minutes without use before everyone is signed out, as the select gives them. */
  chooseIdle: (value: string) => void
  savingIdle: boolean
}

export type PeopleSectionState = { state: 'loading' } | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean } | PeopleSectionReady

export function usePeopleSection(): PeopleSectionState {
  const people = useApiQuery('people.list', undefined)
  const firmName = useAuthStatus().data?.firmName ?? null
  const confirm = useConfirm()
  const [openId, setOpenId] = useState<number | null>(null)
  const [inviting, setInviting] = useState(false)
  const [renewed, setRenewed] = useState<InviteCreated | null>(null)

  const renew = useApiMutation('people.renewInvite', {
    invalidates: PEOPLE_QUERIES,
    onSuccess: (data) => setRenewed(data),
    onError: (err) => void toast.error('A new code couldn’t be made', { description: err.message })
  })
  const cancel = useApiMutation('people.cancelInvite', {
    invalidates: PEOPLE_QUERIES,
    onSuccess: () => void toast.success('Invitation cancelled'),
    onError: (err) => void toast.error('The invitation couldn’t be cancelled', { description: err.message })
  })
  const saveIdle = useApiMutation('people.setIdlePolicy', {
    invalidates: IDLE_POLICY_QUERIES,
    onSuccess: (data) => void toast.success(`Everyone is now signed out after ${idleLabel(data.idle.practiceMinutes)} without use`),
    onError: (err) => void toast.error('That didn’t change', { description: err.message })
  })

  const cancelInvite = async (invite: PendingInvite): Promise<void> => {
    const ok = await confirm({
      title: `Cancel ${invite.name}’s invitation?`,
      body: 'The code stops working. You can invite them again at any time.',
      confirmLabel: 'Cancel invitation',
      cancelLabel: 'Keep it',
      tone: 'danger'
    })
    if (ok) cancel.mutate({ id: invite.id })
  }

  if (people.isPending) return { state: 'loading' }
  if (people.isError) return { state: 'error', error: people.error, retry: () => void people.refetch(), retrying: people.isFetching }

  const { people: everyone, invites, idle, lockAfter } = people.data
  return {
    state: 'ready',
    everyone,
    signedIn: everyone.filter((p) => p.signedIn).length,
    locked: everyone.filter((p) => p.locked),
    invites,
    firmName,
    lockAfter,
    practiceMinutes: idle.practiceMinutes,
    open: everyone.find((p) => p.id === openId) ?? null,
    openPerson: (person) => setOpenId(person.id),
    closePerson: () => setOpenId(null),
    inviting,
    openInvite: () => setInviting(true),
    closeInvite: () => setInviting(false),
    renewed,
    closeRenewed: () => setRenewed(null),
    renewInvite: (invite) => renew.mutate({ id: invite.id }),
    renewingId: renew.isPending ? (renew.variables?.id ?? null) : null,
    cancelInvite: (invite) => void cancelInvite(invite),
    chooseIdle: (value) => saveIdle.mutate({ minutes: Number(value) }),
    savingIdle: saveIdle.isPending
  }
}
