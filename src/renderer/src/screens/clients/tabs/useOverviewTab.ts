/**
 * The client file's Overview: state and actions for OverviewTabView.tsx,
 * which draws what these return (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * clients domain.
 *
 * The channels:
 *  - `clients.get` (useOverviewTab): the client being read, the problem with
 *    Try again, or the client as read;
 *  - once the client is read (useClientOverview), `clients.services`,
 *    `clients.contacts` and `clients.registers` for its cards, each being
 *    read, its problem with Try again, or as read.
 *
 * Nothing here changes a record: Add a service and a service's row open the
 * service dialog, Change, Edit and Add notes the client's own dialog, and Add
 * a contact the contact dialog, which save and invalidate through
 * CLIENT_QUERIES themselves. This holds which of them is open, and the
 * container draws it in the view's dialog slot. All contacts and Registers
 * move to those tabs of the client file, so the view never reaches the
 * router. The running and ended services, their fees over a year and the
 * person to speak to first come from `@shared/domain/clients`.
 *
 *   const tab = useOverviewTab(clientId)
 *   <OverviewTabView {...tab} briefing={…} overview={tab.read.state === 'ready' && <Overview client={tab.read.client} />} />
 *
 *   const o = useClientOverview(client)
 *   <ClientOverviewView {...o} dialogs={…} />
 */
import { useMemo, useState } from 'react'
import type { Client, ClientContact, ClientRegisters, ClientService } from '@shared/contracts/clients'
import { nextYearEnd, primaryContact, serviceFees, type ServiceFees } from '@shared/domain/clients'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'

/** The client, read for the Overview. */
export type OverviewRead =
  | { state: 'loading' }
  | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean }
  | { state: 'ready'; client: Client }

export interface OverviewTabState {
  read: OverviewRead
}

export function useOverviewTab(clientId: number): OverviewTabState {
  const q = useApiQuery('clients.get', { id: clientId })
  const read: OverviewRead = q.data
    ? { state: 'ready', client: q.data }
    : q.isError
      ? { state: 'error', error: q.error, retry: () => void q.refetch(), retrying: q.isFetching }
      : { state: 'loading' }
  return { read }
}

/** One card's own read: still being read, the problem with Try again, or read (what was read is given beside it). */
export type CardRead = { state: 'loading' } | { state: 'error'; error: ApiCallError; retry: () => void } | { state: 'ready' }

/** The Contacts card: how many there are, the person to speak to first and how many others. */
export interface OverviewContacts {
  /** 0 while the contacts are being read or couldn't be. */
  count: number
  primary: ClientContact | null
  others: number
}

export interface ClientOverviewState {
  client: Client
  /** The next year end after today, when the client has a year end. */
  nextYearEndOn: CivilDate | null
  servicesRead: CardRead
  /** The services as read (none while they are being read), running first, with the running ones' fees over a year. */
  fees: ServiceFees<ClientService>
  contactsRead: CardRead
  contacts: OverviewContacts
  /** The registers as read, or null until they are (PAYE, the workplace pension and Self Assessment show placeholders). */
  registers: ClientRegisters | null
  /** The service dialog: a new service, one to change, or closed. */
  service: ClientService | 'new' | null
  openService: (service: ClientService | 'new') => void
  closeService: () => void
  /** The client's own dialog, from Key dates' Change and the notes' Edit or Add notes. */
  editing: boolean
  edit: () => void
  closeEditing: () => void
  /** The contact dialog, for a new contact, from the Contacts card's empty state. */
  addingContact: boolean
  addContact: () => void
  closeAddingContact: () => void
  /** The client file's Contacts tab (All contacts). */
  openContacts: () => void
  /** The client file's Registers tab. */
  openRegisters: () => void
}

function cardRead(q: { isPending: boolean; isError: boolean; error: ApiCallError | null; refetch: () => unknown }): CardRead {
  if (q.isPending) return { state: 'loading' }
  if (q.isError && q.error) return { state: 'error', error: q.error, retry: () => void q.refetch() }
  return { state: 'ready' }
}

export function useClientOverview(client: Client): ClientOverviewState {
  const services = useApiQuery('clients.services', { clientId: client.id })
  const contacts = useApiQuery('clients.contacts', { clientId: client.id })
  const registers = useApiQuery('clients.registers', { clientId: client.id })
  const [service, setService] = useState<ClientService | 'new' | null>(null)
  const [editing, setEditing] = useState(false)
  const [addingContact, setAddingContact] = useState(false)
  const today = useMemo(() => todayInLondon(), [])
  const openTab = (tab: string): void => navigate('clientFile', { clientId: client.id, tab }, { replace: true })

  const primary = primaryContact(contacts.data ?? [])
  return {
    client,
    nextYearEndOn: client.yearEnd ? nextYearEnd(client.yearEnd, today) : null,
    servicesRead: cardRead(services),
    fees: serviceFees(services.data ?? []),
    contactsRead: cardRead(contacts),
    contacts: { count: contacts.data?.length ?? 0, primary, others: (contacts.data?.length ?? 0) - (primary ? 1 : 0) },
    registers: registers.data ?? null,
    service,
    openService: setService,
    closeService: () => setService(null),
    editing,
    edit: () => setEditing(true),
    closeEditing: () => setEditing(false),
    addingContact,
    addContact: () => setAddingContact(true),
    closeAddingContact: () => setAddingContact(false),
    openContacts: () => openTab('contacts'),
    openRegisters: () => openTab('registers')
  }
}
