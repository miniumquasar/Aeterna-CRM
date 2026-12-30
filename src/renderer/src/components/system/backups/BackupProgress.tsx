/**
 * The backup job running now — making, testing, preparing a restore, putting
 * the client folders back or tidying — as a labelled bar that fills as it goes.
 */
import type { BackupActivity } from '@shared/contracts/backup'

const STAGE: Record<string, Record<string, string>> = {
  backup: {
    starting: 'Starting the backup',
    database: 'Copying the database',
    documents: 'Storing documents',
    clientFolders: 'Storing client-folder files',
    writing: 'Writing the backup file',
    checking: 'Reading it back to check it',
    tidying: 'Tidying older backups'
  },
  test: { starting: 'Starting the test', database: 'Opening the database with the key and checking it', documents: 'Reading back every document', clientFolders: 'Reading back every client-folder file' },
  restore: { starting: 'Starting', database: 'Preparing the database', documents: 'Preparing the documents' },
  putBack: { starting: 'Starting', clientFolders: 'Putting files back' },
  tidy: { starting: 'Tidying older backups', tidying: 'Tidying older backups' }
}

const WHAT: Record<BackupActivity['activity'], string> = {
  backup: 'Making a backup',
  test: 'Testing a backup',
  restore: 'Preparing a restore',
  putBack: 'Putting the client folders back',
  tidy: 'Tidying the backup folder'
}

/** The stages that go file by file, and say which they are at. */
const COUNTED = new Set(['documents', 'clientFolders'])

export function activityWords(a: BackupActivity): string {
  const stage = STAGE[a.activity]?.[a.stage] ?? WHAT[a.activity]
  return COUNTED.has(a.stage) && a.total > 0 ? `${stage}: ${Math.min(a.done + 1, a.total).toLocaleString('en-GB')} of ${a.total.toLocaleString('en-GB')}` : stage
}

export function BackupProgress({ activity }: { activity: BackupActivity }): JSX.Element {
  const fraction = activity.total > 0 ? Math.max(0.04, Math.min(1, activity.done / activity.total)) : null
  const words = activityWords(activity)
  return (
    <div className="glass-sunken rounded-xl px-4 py-3" data-backup-progress>
      <div className="flex items-center justify-between gap-3 text-[13px] leading-5">
        <span className="font-medium text-fg">{WHAT[activity.activity]}</span>
        <span className="text-fg-muted" aria-live="polite">
          {words}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={WHAT[activity.activity]}
        aria-valuetext={words}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={fraction === null ? undefined : Math.round(fraction * 100)}
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-fg/[0.08]"
      >
        <div
          className={fraction === null ? 'h-full w-1/3 animate-pulse rounded-full bg-accent-text' : 'h-full rounded-full bg-accent-text transition-[width] duration-300 ease-glass'}
          style={fraction === null ? undefined : { width: `${fraction * 100}%` }}
        />
      </div>
    </div>
  )
}
