/**
 * The client file's Contacts: state and actions for ContactsTabView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * clients domain.
 *
 * The tab's one query, `clients.contacts` for the client (the people at the
 * client, the primary contact first, as main orders them), with a problem
 * and Try again while it can't be read. The tab saves nothing itself:
 * ContactDialog adds, saves and removes a contact, invalidating through
 * CLIENT_QUERIES, so nothing invalidates here.
 *
 * Also here: the contact open in ContactDialog over the tab (one opened from
 * the table, or a new one from Add a contact), and closing it.
 *
 *   const t = useContactsTab(clientId)
 *   if (t.state === 'ready') <ContactsTabView {...t} />
 */
import { useState } from 'react'
import type { ClientContact } from '@shared/contracts/clients'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'

/** What ContactsTabView draws, and what it calls back, once the contacts have come. */
export interface ContactsTabReady {
  state: 'ready'
  /** The client whose contacts these are, for ContactDialog. */
  clientId: number
  /** The people at the client, the primary contact first. */
  contacts: ClientContact[]
  /** The contact open in ContactDialog, 'new' for Add a contact, or null when the dialog is closed. */
  open: ClientContact | 'new' | null
  /** Add a contact: open the dialog empty. */
  add: () => void
  /** Open a contact from the table. */
  openContact: (contact: ClientContact) => void
  /** Close the dialog. */
  closeDialog: () => void
}

export type ContactsTabState = { state: 'loading' } | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean } | ContactsTabReady

export function useContactsTab(clientId: number): ContactsTabState {
  const q = useApiQuery('clients.contacts', { clientId })
  const [open, setOpen] = useState<ClientContact | 'new' | null>(null)

  if (q.isPending) return { state: 'loading' }
  if (q.isError) return { state: 'error', error: q.error, retry: () => void q.refetch(), retrying: q.isFetching }

  return {
    state: 'ready',
    clientId,
    contacts: q.data,
    open,
    add: () => setOpen('new'),
    openContact: (contact) => setOpen(contact),
    closeDialog: () => setOpen(null)
  }
}
