/**
 * The client file's Contacts: the people at the client — directors,
 * people with significant control, payroll and bookkeeping contacts — with
 * the primary contact first and each director's or PSC's Companies House
 * identity verification. Owned by the clients domain.
 */
import { useState } from 'react'
import { Star, UserPlus, Users } from 'lucide-react'
import type { ClientContact, IdvStatus } from '@shared/contracts/clients'
import { CONTACT_ROLE_LABELS, IDV_STATUS_LABELS } from '@shared/domain/clients'
import { EmptyState, GlassBadge, GlassTable, Loading, Reference, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ContactDialog } from '../dialogs/ContactDialog'
import { ClientProblem, CopyButton, NoteMark } from '../kit/ui'

const IDV_TONE: Record<IdvStatus, 'success' | 'info' | 'neutral' | 'warning'> = { verified: 'success', code_held: 'info', not_required: 'neutral', unknown: 'warning' }
const NEEDS_IDV = new Set(['director', 'psc', 'secretary', 'member', 'partner'])

const COLUMNS: readonly Column<ClientContact>[] = [
  {
    id: 'name',
    header: 'Name',
    sortValue: (c) => c.name,
    cell: (c) => (
      <span className="block min-w-0">
        <span className="flex items-center gap-2">
          <span className="truncate font-medium text-fg">{c.name}</span>
          {c.isPrimary && (
            <GlassBadge size="sm" tone="accent" icon={Star}>
              Primary
            </GlassBadge>
          )}
        </span>
        {c.position && <span className="block truncate text-xs text-fg-muted">{c.position}</span>}
      </span>
    )
  },
  { id: 'role', header: 'Role', width: '12rem', sortValue: (c) => CONTACT_ROLE_LABELS[c.role], cell: (c) => <span className="text-fg-muted">{CONTACT_ROLE_LABELS[c.role]}</span> },
  {
    id: 'reach',
    header: 'Email and phone',
    hideBelow: 'md',
    cell: (c) =>
      c.email || c.phone || c.mobile ? (
        <span className="block min-w-0 text-[13px]">
          {c.email && <span className="block truncate">{c.email}</span>}
          {(c.phone || c.mobile) && <span className="block truncate text-fg-muted">{[c.phone, c.mobile].filter(Boolean).join(' · ')}</span>}
        </span>
      ) : (
        <span className="text-fg-subtle">None held</span>
      )
  },
  {
    id: 'idv',
    header: 'Companies House identity',
    width: '15rem',
    hideBelow: 'lg',
    cell: (c) =>
      !NEEDS_IDV.has(c.role) && !c.chPersonalCode ? (
        <span className="text-fg-subtle">Not needed</span>
      ) : (
        <span className="flex flex-wrap items-center gap-1.5">
          <GlassBadge size="sm" tone={IDV_TONE[c.idvStatus]} dot>
            {IDV_STATUS_LABELS[c.idvStatus]}
          </GlassBadge>
          {c.chPersonalCode && (
            <>
              <Reference className="text-[13px]">{c.chPersonalCode}</Reference>
              {c.referenceNotes.chPersonalCode && <NoteMark note={c.referenceNotes.chPersonalCode} />}
              <CopyButton value={c.chPersonalCode} what="Personal code" />
            </>
          )}
        </span>
      )
  }
]

export default function ContactsTab({ clientId }: ClientFileTabProps): JSX.Element {
  const contacts = useApiQuery('clients.contacts', { clientId })
  const [open, setOpen] = useState<ClientContact | 'new' | null>(null)

  if (contacts.isPending) return <Loading label="Loading the contacts…" />
  if (contacts.isError) return <ClientProblem error={contacts.error} onRetry={() => void contacts.refetch()} retrying={contacts.isFetching} what="The contacts" />

  const list = contacts.data
  const add = (
    <WriteButton variant="primary" icon={UserPlus} onClick={() => setOpen('new')}>
      Add a contact
    </WriteButton>
  )
  return (
    <div className="flex flex-col gap-3">
      {list.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No contacts yet"
          body="Add the directors, the people with significant control, and whoever you speak to about the payroll or the books. The first one added is the primary contact."
          action={add}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-fg-muted">{plural(list.length, 'person', 'people')} at this client</p>
            {add}
          </div>
          <GlassTable caption="Contacts" columns={COLUMNS} rows={list} rowKey={(c) => c.id} onRowClick={(c) => setOpen(c)} rowLabel={(c) => `Open ${c.name}`} />
        </>
      )}
      {open && <ContactDialog clientId={clientId} contact={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </div>
  )
}
