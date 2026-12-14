/**
 * The client file's Contacts, drawn: the people at the client (directors,
 * people with significant control, payroll and bookkeeping contacts) in a
 * table with the primary contact first and each director's or PSC's
 * Companies House identity verification, with Add a contact; the empty
 * state for a client with none yet; and ContactDialog open over it. Visual
 * only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows
 * and does comes from useContactsTab(). Owned by the clients domain.
 */
import { Star, UserPlus, Users } from 'lucide-react'
import type { ClientContact, IdvStatus } from '@shared/contracts/clients'
import { CONTACT_ROLE_LABELS, IDV_STATUS_LABELS, identityVerificationApplies } from '@shared/domain/clients'
import { EmptyState, GlassBadge, GlassTable, Reference, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { plural } from '@renderer/lib/format'
import { ContactDialog } from '../dialogs/ContactDialog'
import { CopyButton, NoteMark } from '../kit/ui'
import type { ContactsTabReady } from './useContactsTab'

const IDV_TONE: Record<IdvStatus, 'success' | 'info' | 'neutral' | 'warning'> = { verified: 'success', code_held: 'info', not_required: 'neutral', unknown: 'warning' }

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
      !identityVerificationApplies(c.role, c.chPersonalCode) ? (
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

export function ContactsTabView(t: ContactsTabReady): JSX.Element {
  const list = t.contacts
  const add = (
    <WriteButton variant="primary" icon={UserPlus} onClick={t.add}>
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
          <GlassTable caption="Contacts" columns={COLUMNS} rows={list} rowKey={(c) => c.id} onRowClick={t.openContact} rowLabel={(c) => `Open ${c.name}`} />
        </>
      )}
      {t.open && <ContactDialog clientId={t.clientId} contact={t.open === 'new' ? null : t.open} onClose={t.closeDialog} />}
    </div>
  )
}
