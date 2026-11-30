/**
 * The client file's Contacts: the people at the client — directors,
 * people with significant control, payroll and bookkeeping contacts — with
 * the primary contact first and each director's or PSC's Companies House
 * identity verification. Owned by the clients domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useContactsTab() holds the
 * read and the contact open in its dialog; this picks the problem or
 * loading state, or ContactsTabView with what the hook returns.
 */
import { Loading } from '@renderer/components/ui'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientProblem } from '../kit/ui'
import { ContactsTabView } from './ContactsTabView'
import { useContactsTab } from './useContactsTab'

export default function ContactsTab({ clientId }: ClientFileTabProps): JSX.Element {
  const t = useContactsTab(clientId)
  if (t.state === 'loading') return <Loading label="Loading the contacts…" />
  if (t.state === 'error') return <ClientProblem error={t.error} onRetry={t.retry} retrying={t.retrying} what="The contacts" />
  return <ContactsTabView {...t} />
}
