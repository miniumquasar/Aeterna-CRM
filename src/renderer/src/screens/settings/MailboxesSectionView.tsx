/**
 * Settings → Mailboxes, drawn: when they were last checked and Check now,
 * what stands in the way, and the mailboxes themselves, each with how it
 * stands. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1):
 * everything it shows and does comes from useMailboxesSection(). Owned by the
 * messages domain.
 */
import { MailPlus, Mailbox as MailboxIcon, RefreshCw, TriangleAlert } from 'lucide-react'
import type { Mailbox } from '@shared/contracts/mailboxes'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { EmptyState, GlassBadge, GlassButton, GlassTable, type Column } from '@renderer/components/ui'
import { formatDateTime, formatRelative, plural } from '@renderer/lib/format'
import { MailboxDialog } from './MailboxDialog'
import { MicrosoftMailboxDialog } from './MicrosoftMailboxDialog'
import type { MailboxesSectionReady } from './useMailboxesSection'

/** How a mailbox stands, in a word or two. */
function Standing({ mailbox: m }: { mailbox: Mailbox }): JSX.Element {
  if (m.paused) return <GlassBadge tone="neutral">Paused</GlassBadge>
  if (m.problem) return <GlassBadge tone="warning">Needs a look</GlassBadge>
  return m.lastReadAt ? <GlassBadge tone="success">Read</GlassBadge> : <GlassBadge tone="neutral">Not read yet</GlassBadge>
}

const COLUMNS: Array<Column<Mailbox>> = [
  {
    id: 'mailbox',
    header: 'Mailbox',
    sortValue: (m) => m.name.toLowerCase(),
    cell: (m) => (
      <span className="block min-w-0">
        <span className="block truncate font-medium text-fg">{m.name}</span>
        <span className="block truncate text-xs text-fg-muted">{m.address}</span>
        {m.problem && !m.paused && <span className="mt-0.5 block text-xs text-warning">{m.problem}</span>}
      </span>
    )
  },
  { id: 'folders', header: 'What is read', hideBelow: 'md', width: '11rem', cell: (m) => <span className="text-fg-muted">{m.readsSent ? 'Inbox and Sent' : 'Inbox alone'}</span> },
  { id: 'standing', header: 'State', width: '8rem', cell: (m) => <Standing mailbox={m} /> },
  {
    id: 'last',
    header: 'Last read to the end',
    hideBelow: 'lg',
    width: '11rem',
    sortValue: (m) => m.lastReadAt ?? '',
    cell: (m) => (m.lastReadAt ? <span title={formatDateTime(m.lastReadAt)}>{formatRelative(m.lastReadAt)}</span> : <span className="text-fg-subtle">Not yet</span>)
  }
]

export function MailboxesSectionView(props: MailboxesSectionReady): JSX.Element {
  const { mailboxes, mayChange, status, checking, checkNow, add, addMicrosoft, open, dialog, closeDialog } = props
  const addButton = (
    <span className="flex flex-wrap items-center gap-2">
      <GlassButton variant="primary" icon={MailPlus} onClick={add} data-testid="mailbox-add">
        Add a mailbox
      </GlassButton>
      {addMicrosoft && (
        <GlassButton icon={MailPlus} onClick={addMicrosoft} data-testid="mailbox-add-microsoft">
          Add one at Microsoft 365
        </GlassButton>
      )}
    </span>
  )
  return (
    <section aria-labelledby="mailboxes-heading" className="flex flex-col gap-4">
      <h3 id="mailboxes-heading" className="sr-only">
        The mailboxes that are read
      </h3>
      <ReadOnlyNote what="read or change the mailboxes" />
      <p className="max-w-2xl text-sm text-fg-muted">
        Mailboxes are read shortly after somebody signs in, and once an hour while anyone is signed in. What a client sends, and what you send them, goes on their record with its
        files; what can’t be placed waits on the review list. Nothing on the mail server is moved, marked or deleted.
      </p>
      {mailboxes.length === 0 ? (
        <EmptyState
          size="sm"
          icon={MailboxIcon}
          title="No mailbox is read yet"
          body={mayChange ? `Add the practice’s own mailbox, with the server and the password its provider gives for a mail app${addMicrosoft ? ', or one at Microsoft 365 by signing in there' : ''}.` : 'A partner adds the practice’s mailbox here.'}
          action={mayChange ? addButton : undefined}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-fg-muted" role="status">
              <span className="font-medium text-fg">{plural(mailboxes.length, 'mailbox', 'mailboxes')}</span>
              {` · ${checking ? 'checking now' : (status?.lastCheckedAt ?? null) ? `last checked ${formatRelative(status?.lastCheckedAt as string)}` : 'not checked yet'}`}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <WriteButton icon={RefreshCw} loading={checking} disabled={!!status?.stopped || !status?.mailboxes} onClick={checkNow} data-testid="mailboxes-check">
                Check now
              </WriteButton>
              {mayChange && addButton}
            </div>
          </div>
          {status?.stopped && (
            <p role="status" className="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2 text-[13px] text-fg">
              <TriangleAlert size={15} aria-hidden className="mt-0.5 shrink-0 text-warning" />
              {status.stopped}
            </p>
          )}
          <GlassTable caption="Mailboxes" columns={COLUMNS} rows={mailboxes} rowKey={(m) => m.id} initialSort={null} {...(mayChange ? { onRowClick: open, rowLabel: (m: Mailbox) => `Change ${m.name}` } : {})} />
        </>
      )}
      {dialog?.service === 'imap' && <MailboxDialog key={dialog.mailbox?.id ?? 'new'} mailbox={dialog.mailbox} onClose={closeDialog} />}
      {dialog?.service === 'microsoft365' && <MicrosoftMailboxDialog key={dialog.mailbox?.id ?? 'new'} mailbox={dialog.mailbox} onClose={closeDialog} />}
    </section>
  )
}
