/**
 * The client file's References tab: state and actions for
 * ClientReferencesTabView.tsx, which draws what this returns (03_UI_Spec
 * §7.1, OD-2 strict). Owned by the references domain.
 *
 * The channels:
 *  - `references.forClient`: the client's reference sheet (the record's
 *    references, the worked-out ones, the further references, the agent
 *    authorisations, the permission and the stored logins);
 *  - `vault.withdrawConsent`: withdraws the client's permission for the
 *    practice to hold their government sign-in, after asking first, with its
 *    own toast, invalidating through REFERENCE_QUERIES and VAULT_QUERIES.
 *
 * The dialogs (a reference, an authorisation, the permission) open from here;
 * each dialog runs its own saves.
 *
 * The client file's `recordId` (a data issue's way to its record, P5.35)
 * names one of the client's further references: the table marks that row and
 * brings it into view. A `recordId` naming none of them is ignored.
 *
 *   const t = useClientReferencesTab(clientId)
 *   if (t.state === 'ready') <ClientReferencesTabView {...t} />
 */
import { useState } from 'react'
import type { AgentAuthorisation, ClientIdentifier, ClientReferenceSheet } from '@shared/contracts/references'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { useRoute } from '@renderer/stores/router'
import { REFERENCE_QUERIES, VAULT_QUERIES } from './kit'

/** A dialog that opens on a row, or empty to add one. */
export interface OpenDialog<T> {
  open: true
  item: T | null
}

export interface ClientReferencesTabReady {
  state: 'ready'
  sheet: ClientReferenceSheet
  /** The client as the authorisation and permission dialogs take it. */
  client: { id: number; name: string; type: ClientReferenceSheet['client']['type'] }
  /** The record's references that are held (a value, or a sealed one set). */
  held: ClientReferenceSheet['core']
  /** The record's references that are not held. */
  missing: ClientReferenceSheet['core']
  /** The further reference the route's `recordId` points at, to mark and bring into view; null when it names none of them. */
  highlight: number | null
  /** The reference dialog, open on a reference or to add one; null when shut. */
  identifier: OpenDialog<ClientIdentifier> | null
  openIdentifier: (identifier: ClientIdentifier | null) => void
  closeIdentifier: () => void
  /** The authorisation dialog, open on an authorisation or to record one; null when shut. */
  authorisation: OpenDialog<AgentAuthorisation> | null
  openAuthorisation: (authorisation: AgentAuthorisation | null) => void
  closeAuthorisation: () => void
  /** Whether the permission dialog is open. */
  consent: boolean
  openConsent: () => void
  closeConsent: () => void
  /** Asks first, then withdraws the permission (deleting the stored government sign-ins). */
  withdraw: () => Promise<void>
  withdrawing: boolean
}

export type ClientReferencesTabState = { state: 'loading' } | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean } | ClientReferencesTabReady

export function useClientReferencesTab(clientId: number): ClientReferencesTabState {
  const q = useApiQuery('references.forClient', { clientId })
  const route = useRoute()
  const [identifier, setIdentifier] = useState<OpenDialog<ClientIdentifier> | null>(null)
  const [authorisation, setAuthorisation] = useState<OpenDialog<AgentAuthorisation> | null>(null)
  const [consent, setConsent] = useState(false)
  const confirm = useConfirm()
  const withdrawConsent = useApiMutation('vault.withdrawConsent', {
    invalidates: [...REFERENCE_QUERIES, ...VAULT_QUERIES],
    onSuccess: (r) => toast.success('Permission withdrawn', { description: r.removedLogins ? `${plural(r.removedLogins, 'stored government sign-in')} deleted at once.` : 'No government sign-ins were stored for this client.' }),
    onError: (err) => toast.error('The permission wasn’t withdrawn', { description: err.message })
  })

  if (q.isError) return { state: 'error', error: q.error, retry: () => void q.refetch(), retrying: q.isFetching }
  if (!q.data) return { state: 'loading' }
  const d = q.data
  const government = d.logins.filter((l) => l.kind === 'government_sign_in').length
  // Only this client's file points at one of its references.
  const asked = route.id === 'clientFile' && route.params.clientId === clientId ? route.params.recordId : undefined

  const withdraw = async (): Promise<void> => {
    const what = government === 0 ? 'No HMRC or GOV.UK sign-ins are stored for this client.' : `This deletes ${plural(government, 'stored HMRC or GOV.UK sign-in')} for this client at once.`
    const ok = await confirm({ title: `Withdraw ${d.client.name}’s permission?`, body: `${what} The permission record is kept, marked withdrawn. It works even while the vault is locked.`, confirmLabel: 'Withdraw permission', tone: 'danger' })
    if (ok) withdrawConsent.mutate({ clientId: d.client.id })
  }

  return {
    state: 'ready',
    sheet: d,
    client: { id: d.client.id, name: d.client.name, type: d.client.type },
    held: d.core.filter((c) => c.value || c.sealed?.set),
    missing: d.core.filter((c) => !c.value && !c.sealed?.set),
    highlight: typeof asked === 'number' && d.identifiers.some((i) => i.id === asked) ? asked : null,
    identifier,
    openIdentifier: (item) => setIdentifier({ open: true, item }),
    closeIdentifier: () => setIdentifier(null),
    authorisation,
    openAuthorisation: (item) => setAuthorisation({ open: true, item }),
    closeAuthorisation: () => setAuthorisation(null),
    consent,
    openConsent: () => setConsent(true),
    closeConsent: () => setConsent(false),
    withdraw,
    withdrawing: withdrawConsent.isPending
  }
}
