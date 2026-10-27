/**
 * Settings → Backups (partners and managers): where the backups stand (the
 * last and the next, how many are kept), Back up now, the daily schedule, the
 * backup folder (another drive recommended, chosen through the system's
 * dialog), every backup with Test, Restore and Delete, a restore waiting for
 * the next start, and the recovery sheet. Backups stay open while AETERNA CRM
 * is read-only. Owned by the backup domain.
 */
import { useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ArchiveRestore, CalendarClock, CircleAlert, DatabaseBackup, FolderInput, FolderOpen, HardDrive, History, RotateCw, Undo2 } from 'lucide-react'
import { BACKUP_TIME_CHOICES, type BackupActivity, type BackupOverview, type BackupRecord } from '@shared/contracts/backup'
import { RecoverySheetActions } from '@renderer/components/recovery/RecoverySheetActions'
import { RestoreDialog } from '@renderer/components/recovery/RestoreDialog'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { Banner } from '@renderer/components/system/Banner'
import { BackupProgress } from '@renderer/components/system/backups/BackupProgress'
import { BackupTable } from '@renderer/components/system/backups/BackupTable'
import { formatBytes } from '@renderer/components/system/format'
import { EmptyState, Field, GlassBadge, GlassButton, Loading, LoadProblem, Select, StatTile, Toggle, toast, useConfirm } from '@renderer/components/ui'
import { errorMessage, useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatDateTime, formatRelative, plural } from '@renderer/lib/format'

function Block({ id, title, description, actions, children }: { id: string; title: string; description?: string; actions?: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <section aria-labelledby={id} className="hairline border-t pt-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={id} className="font-display text-[15px] font-semibold text-fg">
            {title}
          </h3>
          {description && <p className="mt-0.5 max-w-2xl text-[13px] leading-5 text-fg-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  )
}

const ALL = ['backup.status', 'backup.list', 'system.databaseStatus'] as const

/** 'Today at 12:30', 'Tomorrow at 12:30', or the date and time. */
function whenNext(iso: string, nowMs: number): string {
  const now = new Date(nowMs)
  const at = new Date(iso)
  // Within a minute counts as now: the overview's clock is a moment older than the screen's.
  if (at.getTime() <= now.getTime() + 60_000) return 'Due now'
  const day = (d: Date): string => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  const time = formatDateTime(at).split(', ')[1] ?? ''
  if (day(at) === day(now)) return `Today at ${time}`
  if (day(at) === day(tomorrow)) return `Tomorrow at ${time}`
  return formatDateTime(at)
}

export default function BackupsSection(): JSX.Element {
  const queryClient = useQueryClient()
  const status = useApiQuery('backup.status', undefined, { staleTime: 10_000 })
  const list = useApiQuery('backup.list', undefined, { staleTime: 10_000 })
  const [activity, setActivity] = useState<BackupActivity | null>(null)
  useApiEvent('backup.progressed', (a) => setActivity(a))
  useApiEvent('backup.changed', () => {
    for (const c of ALL) void queryClient.invalidateQueries({ queryKey: [c] })
  })

  if (status.isPending) return <Loading label="Reading the backups…" />
  if (status.isError) return <LoadProblem size="sm" title="The backups couldn’t be read" error={status.error} onRetry={() => void status.refetch()} retrying={status.isFetching} />
  const o = status.data
  if (!o.available) {
    return <EmptyState size="sm" icon={DatabaseBackup} title="Backups can’t be made here" body={o.unavailableReason ?? 'Backups aren’t available on this PC.'} />
  }
  return <Backups overview={o} rows={list.data} listError={list.isError ? list.error : null} onRetryList={() => void list.refetch()} activity={activity ?? o.running} />
}

interface BackupsProps {
  overview: BackupOverview
  rows: BackupRecord[] | undefined
  listError: unknown
  onRetryList: () => void
  activity: BackupActivity | null
}

function Backups({ overview: o, rows, listError, onRetryList, activity }: BackupsProps): JSX.Element {
  const confirm = useConfirm()
  const [restoreOpen, setRestoreOpen] = useState(false)
  // The moment the section opened, for "today" and "how long ago" (the figures re-read when backups change).
  const [now] = useState(() => Date.now())
  const failed = (title: string) => (err: unknown) => toast.error(title, { description: errorMessage(err) })

  const create = useApiMutation('backup.create', {
    invalidates: ALL,
    onSuccess: (r) =>
      toast.success('Backup made', {
        description: r.fellBack ?? `${plural(r.backup.clients, 'client')} and ${plural(r.backup.documents, 'document')}, checked as it was written.`
      }),
    onError: failed('No backup was made')
  })
  const test = useApiMutation('backup.test', {
    invalidates: ALL,
    onSuccess: (b) => {
      if (b.test?.ok) toast.success('The backup restores', { description: b.test.summary })
      else toast.warning('The backup has problems', { description: b.test?.summary, durationMs: 12_000 })
    },
    onError: failed('The backup couldn’t be tested')
  })
  const remove = useApiMutation('backup.delete', { invalidates: ALL, onSuccess: () => toast.success('Backup deleted'), onError: failed('The backup wasn’t deleted') })
  const save = useApiMutation('backup.saveSettings', { invalidates: ALL, onError: failed('The backup settings weren’t saved') })
  const chooseFolder = useApiMutation('backup.chooseFolder', {
    invalidates: ALL,
    onSuccess: (r) => {
      if (r) toast.success('Backups now go to the folder you chose', { description: 'Back up now to make the first one there.' })
    },
    onError: failed('That folder can’t be used')
  })
  const openFolder = useApiMutation('backup.openFolder', { onError: failed('The folder couldn’t be opened') })
  const restore = useApiMutation('backup.restore', { invalidates: ALL })
  const cancelRestore = useApiMutation('backup.cancelRestore', { invalidates: ALL, onSuccess: () => toast.info('The restore was cancelled', { description: 'Nothing was changed.' }), onError: failed('The restore wasn’t cancelled') })
  const restart = useApiMutation('backup.restartToRestore', {
    onSuccess: () => toast.info('AETERNA CRM is restarting to restore the backup'),
    onError: failed('AETERNA CRM didn’t restart')
  })

  const busy = !!activity || create.isPending || test.isPending || restore.isPending
  const s = o.settings
  const lastAge = o.lastBackup ? (now - new Date(o.lastBackup.at).getTime()) / 86_400_000 : null

  const restoreListed = async (b: BackupRecord): Promise<void> => {
    const ok = await confirm({
      title: 'Restore this backup?',
      body: `The practice goes back to how it was on ${formatDateTime(b.createdAt)}: everything changed since then is replaced.\n\nThe backup is checked now and swapped in when AETERNA CRM next starts. The database as it is now is kept as a safety copy, and documents changed since are kept aside, never overwritten.`,
      confirmLabel: 'Prepare the restore'
    })
    if (!ok) return
    try {
      const r = await withReauth(() => restore.mutateAsync({ id: b.id }), { action: 'restore a backup' })
      toast.success('The restore is ready', { description: r.warnings[0] ?? 'Restart AETERNA CRM to swap it in, now or later.' })
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error('The restore wasn’t prepared', { description: errorMessage(err) })
    }
  }

  const deleteListed = async (b: BackupRecord): Promise<void> => {
    const ok = await confirm({
      title: b.present ? 'Delete this backup?' : 'Remove this backup from the list?',
      body: b.present
        ? `The backup made ${formatDateTime(b.createdAt)} is deleted from ${b.folder}. Documents it shares with other backups stay with them.`
        : `The backup made ${formatDateTime(b.createdAt)} isn’t where it was saved, so only its place in the list goes.`,
      confirmLabel: b.present ? 'Delete backup' : 'Remove from the list',
      tone: 'danger'
    })
    if (ok) remove.mutate({ id: b.id })
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <StatTile
            label="Last backup"
            icon={History}
            tone={lastAge === null ? 'warning' : lastAge < 2 ? 'success' : 'warning'}
            value={o.lastBackup ? formatRelative(o.lastBackup.at) : 'None yet'}
            hint={o.lastBackup ? `${o.lastBackup.kind === 'automatic' ? 'Automatic' : 'Backed up by hand'} · ${formatDateTime(o.lastBackup.at)}` : 'Back up now to make the first.'}
            countUp={false}
          />
          <StatTile
            label="Next automatic backup"
            icon={CalendarClock}
            tone={s.automatic ? 'neutral' : 'warning'}
            value={s.automatic && o.nextDue ? whenNext(o.nextDue, now) : 'Off'}
            hint={s.automatic ? `Every day at ${s.time}` : 'Turn automatic backups on below.'}
            countUp={false}
          />
          <StatTile
            label="Backups kept"
            icon={HardDrive}
            value={o.count.toLocaleString('en-GB')}
            hint={`${formatBytes(o.totalBytes)} in all · the newest ${o.keep} automatic`}
            countUp={false}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <GlassButton variant="primary" icon={DatabaseBackup} loading={create.isPending} disabled={busy && !create.isPending} onClick={() => create.mutate(undefined)} data-testid="backup-now">
            Back up now
          </GlassButton>
          {o.canRestore && (
            <GlassButton icon={ArchiveRestore} disabled={busy} onClick={() => setRestoreOpen(true)}>
              Restore from a file…
            </GlassButton>
          )}
          <GlassButton variant="ghost" icon={FolderOpen} loading={openFolder.isPending} onClick={() => openFolder.mutate(undefined)}>
            Open the backup folder
          </GlassButton>
        </div>
        {activity && <BackupProgress activity={activity} />}
      </div>

      {o.pendingRestore && (
        <Banner
          tone="accent"
          icon={ArchiveRestore}
          label="A restore is waiting"
          title={`A restore is waiting: the backup made ${o.pendingRestore.backupMadeAt ? formatDateTime(o.pendingRestore.backupMadeAt) : 'earlier'}`}
          body={`It is swapped in when AETERNA CRM next starts${o.pendingRestore.requestedBy ? ` (prepared by ${o.pendingRestore.requestedBy})` : ''}. Everyone signed in on this PC is signed out, and the database as it is now is kept as a safety copy.`}
          actions={
            o.canRestore ? (
              <>
                <GlassButton size="sm" variant="primary" icon={RotateCw} loading={restart.isPending} onClick={() => restart.mutate(undefined)}>
                  Restart now
                </GlassButton>
                <GlassButton size="sm" variant="ghost" icon={Undo2} loading={cancelRestore.isPending} onClick={() => cancelRestore.mutate(undefined)}>
                  Cancel the restore
                </GlassButton>
              </>
            ) : undefined
          }
        />
      )}
      {o.lastError && (
        <Banner tone="danger" icon={CircleAlert} label="The last automatic backup" title={`The automatic backup on ${formatDateTime(o.lastError.at)} didn’t work`} body={`${o.lastError.message} It is tried again an hour later; Back up now tries at once.`} />
      )}
      {o.folder.problem && <Banner tone="warning" icon={FolderInput} label="Backup folder" title="The backup folder isn’t available" body={o.folder.problem} />}

      <Block id="backups-automatic" title="Automatic backups" description={`The newest ${o.keep} automatic backups are kept. Backups made with Back up now stay until a partner deletes them.`}>
        <div className="flex max-w-2xl flex-col gap-4">
          <Toggle
            checked={s.automatic}
            onChange={(automatic) => save.mutate({ automatic })}
            label="Back up automatically once a day"
            description="A backup missed while the PC was off is made the next time AETERNA CRM starts."
            disabled={save.isPending}
          />
          <Field label="Time of day" hint="This PC’s time. Choose a time the PC is usually on.">
            <Select value={s.time} onChange={(time) => save.mutate({ time })} options={BACKUP_TIME_CHOICES.map((t) => ({ value: t, label: t }))} disabled={!s.automatic || save.isPending} className="w-36" />
          </Field>
        </div>
      </Block>

      <Block
        id="backups-folder"
        title="Where backups go"
        description="Everything in a backup is encrypted with the database key, so a lost drive gives nothing away. The key itself is never in a backup."
        actions={
          <>
            <GlassButton size="sm" icon={FolderInput} loading={chooseFolder.isPending} onClick={() => chooseFolder.mutate(undefined)}>
              Choose a folder…
            </GlassButton>
            {o.folder.chosen && (
              <GlassButton size="sm" variant="ghost" onClick={() => save.mutate({ folder: null })} disabled={save.isPending}>
                Use AETERNA CRM’s own folder
              </GlassButton>
            )}
          </>
        }
      >
        <div className="glass-sunken flex flex-col gap-2 rounded-xl px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            {o.folder.isDefault ? (
              <GlassBadge tone="warning" dot>
                AETERNA CRM’s own folder
              </GlassBadge>
            ) : o.folder.sameDriveAsData ? (
              <GlassBadge tone="warning" dot>
                Same drive as the practice’s data
              </GlassBadge>
            ) : (
              <GlassBadge tone="success" dot>
                Another drive
              </GlassBadge>
            )}
          </div>
          <p className="break-all font-mono text-[12.5px] leading-5 text-fg" translate="no">
            {o.folder.path}
          </p>
          {(o.folder.isDefault || o.folder.sameDriveAsData) && (
            <p className="text-[13px] leading-5 text-fg-muted">
              If this PC’s drive fails or the PC is stolen, backups on it go too. Choose a folder on another drive, a NAS or a USB drive kept away from the PC.
            </p>
          )}
        </div>
      </Block>

      <Block id="backups-list" title="Backups" description="Test any backup now and then: a trial restore that opens it with the key and checks every document, changing nothing.">
        {listError ? (
          <LoadProblem size="sm" title="The list of backups couldn’t be read" error={listError} onRetry={onRetryList} />
        ) : !rows ? (
          <Loading label="Reading the list of backups…" />
        ) : (
          <BackupTable
            rows={rows}
            canRestore={o.canRestore}
            busy={busy}
            automaticTime={s.automatic ? s.time : null}
            onTest={(b) => test.mutate({ id: b.id })}
            onRestore={(b) => void restoreListed(b)}
            onDelete={(b) => void deleteListed(b)}
          />
        )}
      </Block>

      <Block id="backups-recovery" title="Recovery sheet" description="The database key on one page. A new PC needs a backup and this sheet; keep the paper sealed and locked away, apart from the PC and its backups.">
        <RecoverySheetActions />
      </Block>

      <RestoreDialog open={restoreOpen} onClose={() => setRestoreOpen(false)} mode="settings" />
    </div>
  )
}
