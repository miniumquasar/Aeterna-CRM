/**
 * The backups on this PC, newest first: when each was made and by whom,
 * what it holds, its size, its latest test, and Test, Restore and Delete
 * (the last two for partners). A backup whose file isn't there (a drive
 * unplugged) says so and can only be removed from the list.
 */
import { ArchiveRestore, FlaskConical, Trash2 } from 'lucide-react'
import type { BackupRecord } from '@shared/contracts/backup'
import { formatDateTime, formatRelative, plural } from '../../../lib/format'
import { EmptyState, GlassBadge, GlassButton, GlassTable, Tooltip, type Column } from '../../ui'
import { formatBytes } from '../format'

export interface BackupTableProps {
  rows: readonly BackupRecord[]
  canRestore: boolean
  /** A job is running: the actions wait. */
  busy: boolean
  automaticTime: string | null
  onTest: (b: BackupRecord) => void
  onRestore: (b: BackupRecord) => void
  onDelete: (b: BackupRecord) => void
}

function TestCell({ b }: { b: BackupRecord }): JSX.Element {
  if (!b.present) {
    return (
      <Tooltip content={`The file isn’t in ${b.folder} just now. If it is on a drive that’s unplugged, plug it back in.`}>
        {/* Takes focus so the keyboard can show the hint, which Tooltip adds by cloning this element, out of the rule's sight. */}
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
        <span tabIndex={0} className="inline-flex rounded-full outline-none focus-visible:shadow-focus">
          <GlassBadge tone="warning" dot>
            File not found
          </GlassBadge>
        </span>
      </Tooltip>
    )
  }
  if (!b.test) return <GlassBadge dot>Not tested</GlassBadge>
  return (
    <Tooltip content={`${b.test.summary}${b.test.testedBy ? ` Tested by ${b.test.testedBy}.` : ''}`}>
      {/* Takes focus so the keyboard can show the hint, which Tooltip adds by cloning this element, out of the rule's sight. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <span tabIndex={0} className="inline-flex flex-col items-start gap-0.5 rounded-md outline-none focus-visible:shadow-focus">
        <GlassBadge tone={b.test.ok ? 'success' : 'danger'} dot>
          {b.test.ok ? 'Restores' : 'Has problems'}
        </GlassBadge>
        <span className="text-[11px] leading-4 text-fg-subtle">{formatRelative(b.test.at)}</span>
      </span>
    </Tooltip>
  )
}

export function BackupTable({ rows, canRestore, busy, automaticTime, onTest, onRestore, onDelete }: BackupTableProps): JSX.Element {
  const columns: Column<BackupRecord>[] = [
    {
      id: 'made',
      header: 'Made',
      sortValue: (b) => b.createdAt,
      cell: (b) => (
        <div className="min-w-0 py-1">
          <div className="font-medium tabular-nums text-fg">{formatDateTime(b.createdAt)}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-fg-muted">
            <span>{b.kind === 'automatic' ? 'Automatic' : `Backed up by ${b.madeBy ?? 'hand'}`}</span>
            {b.note && <span className="max-w-[16rem] truncate">· {b.note}</span>}
            {b.otherKey && <span className="text-warning">· another key ({b.keyFingerprint})</span>}
          </div>
        </div>
      )
    },
    {
      id: 'holds',
      header: 'Holds',
      sortValue: (b) => b.clients,
      hideBelow: 'md',
      width: '13rem',
      cell: (b) => (
        <div className="text-[13px] leading-5">
          <div className="whitespace-nowrap text-fg">
            {plural(b.clients, 'client')} · {plural(b.documents, 'document')}
          </div>
          {b.documentsMissing > 0 && <div className="text-xs text-warning">{plural(b.documentsMissing, 'document')} couldn’t be read</div>}
        </div>
      )
    },
    { id: 'size', header: 'Size', align: 'end', width: '6.5rem', sortValue: (b) => b.bytes, hideBelow: 'lg', cell: (b) => <span className="whitespace-nowrap tabular-nums text-fg-muted">{formatBytes(b.bytes)}</span> },
    { id: 'test', header: 'Test', width: '11rem', sortValue: (b) => (b.test ? (b.test.ok ? 2 : 1) : 0), cell: (b) => <TestCell b={b} /> },
    {
      id: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'end',
      width: '8rem',
      cell: (b) => {
        const when = formatDateTime(b.createdAt)
        return (
          <div className="flex items-center justify-end gap-1">
            <Tooltip content="Test: a trial restore that changes nothing" describe={false}>
              <GlassButton size="sm" variant="ghost" iconOnly icon={FlaskConical} aria-label={`Test the backup made ${when}`} disabled={busy || !b.present || b.otherKey} onClick={() => onTest(b)} />
            </Tooltip>
            {canRestore && (
              <Tooltip content="Restore this backup at the next start" describe={false}>
                <GlassButton size="sm" variant="ghost" iconOnly icon={ArchiveRestore} aria-label={`Restore the backup made ${when}`} disabled={busy || !b.present || b.otherKey} onClick={() => onRestore(b)} />
              </Tooltip>
            )}
            {canRestore && (
              <Tooltip content={b.present ? 'Delete this backup' : 'Remove it from the list'} describe={false}>
                <GlassButton size="sm" variant="ghost" iconOnly icon={Trash2} aria-label={`Delete the backup made ${when}`} disabled={busy} onClick={() => onDelete(b)} />
              </Tooltip>
            )}
          </div>
        )
      }
    }
  ]
  return (
    <GlassTable
      caption="Backups on this PC"
      columns={columns}
      rows={rows}
      rowKey={(b) => b.id}
      initialSort={{ columnId: 'made', direction: 'desc' }}
      maxHeight="28rem"
      empty={
        <EmptyState
          size="sm"
          title="No backups yet"
          body={automaticTime ? `Back up now to make the first. After that, one is made automatically every day at ${automaticTime}.` : 'Back up now to make the first. Automatic backups are off.'}
        />
      }
    />
  )
}
