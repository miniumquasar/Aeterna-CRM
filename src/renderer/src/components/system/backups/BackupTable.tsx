/**
 * The backups on this PC, newest first: when each was made and by whom,
 * what it holds, its size, its latest test, and Test, Restore and Delete
 * (the last two for partners). While the practice keeps client folders it
 * also says what each holds of them, and a partner can put them back. A backup whose file isn't there (a drive
 * unplugged) says so and can only be removed from the list.
 */
import { ArchiveRestore, FlaskConical, FolderSync, Trash2 } from 'lucide-react'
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
  /** Says what each backup holds of the client folders (the `clientFolders` switch). */
  clientFolders?: boolean
  onTest: (b: BackupRecord) => void
  onRestore: (b: BackupRecord) => void
  /** Puts a backup's client folders back; left out for a person who can't, and while they are switched off. */
  onPutFoldersBack?: (b: BackupRecord) => void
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

/** What a backup holds of the client folders; nothing for one made without them, by choice or before they were there. */
function FoldersHeld({ held: { state, files, missing } }: { held: BackupRecord['clientFolders'] }): JSX.Element | null {
  if (state === 'none') return null
  if (state !== 'included') return <div className="text-xs text-warning">Client folders: {state === 'no_room' ? 'no room for them' : 'not reached'}</div>
  return (
    <>
      <div className="whitespace-nowrap text-xs text-fg-muted">Client folders: {plural(files, 'file')}</div>
      {missing > 0 && <div className="text-xs text-warning">{plural(missing, 'file')} in them couldn’t be read</div>}
    </>
  )
}

export function BackupTable({ rows, canRestore, busy, automaticTime, clientFolders = false, onTest, onRestore, onPutFoldersBack, onDelete }: BackupTableProps): JSX.Element {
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
          {clientFolders && <FoldersHeld held={b.clientFolders} />}
        </div>
      )
    },
    // With a fourth button in the row, the size gives way below 1,536 px so that every button stays in sight at 1,280.
    { id: 'size', header: 'Size', align: 'end', width: '6.5rem', sortValue: (b) => b.bytes, hideBelow: onPutFoldersBack ? '2xl' : 'lg', cell: (b) => <span className="whitespace-nowrap tabular-nums text-fg-muted">{formatBytes(b.bytes)}</span> },
    { id: 'test', header: 'Test', width: '11rem', sortValue: (b) => (b.test ? (b.test.ok ? 2 : 1) : 0), cell: (b) => <TestCell b={b} /> },
    {
      id: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'end',
      width: onPutFoldersBack ? '10.25rem' : '8rem',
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
            {onPutFoldersBack && b.clientFolders.state === 'included' && (
              <Tooltip content="Put the client folders back from this backup" describe={false}>
                <GlassButton size="sm" variant="ghost" iconOnly icon={FolderSync} aria-label={`Put the client folders back from the backup made ${when}`} disabled={busy || !b.present || b.otherKey} onClick={() => onPutFoldersBack(b)} />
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
