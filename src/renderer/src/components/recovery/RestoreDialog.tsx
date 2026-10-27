/**
 * Restoring from a backup file anywhere (a USB drive, a new PC): choose the
 * file, see what it holds, type the key from its recovery sheet when this
 * PC's key doesn't open it, then restore. On a new PC (setup) the app
 * restarts at once with the backup's records; in Settings the restore is
 * prepared and swapped in at the next start, with a safety copy. Owned by the
 * backup domain: RestoreOffer and Settings → Backups open it.
 */
import { useState } from 'react'
import { ArchiveRestore, CircleCheck, FileArchive, FolderOpen, RotateCcw } from 'lucide-react'
import type { ChosenBackupFile, RestorePrepared } from '@shared/contracts/backup'
import { parseRecoveryKey } from '@shared/contracts/backup'
import { ApiCallError, errorMessage, useApiMutation } from '../../lib/api'
import { formatDateTime, plural } from '../../lib/format'
import { ReauthCancelled, withReauth } from '../session/reauth'
import { GlassButton, GlassModal, Loading, Reference } from '../ui'
import { formatBytes } from '../system/format'
import { RecoveryKeyInput, emptyRecoveryGroups, recoveryText } from './RecoveryKeyInput'

export interface RestoreDialogProps {
  open: boolean
  onClose: () => void
  /** 'setup': a new PC, nobody signed in, restarts at once. 'settings': a partner, swapped in at the next start. */
  mode: 'setup' | 'settings'
  onPrepared?: (r: RestorePrepared) => void
}

function groupOf(err: unknown): number | null {
  const m = err instanceof ApiCallError && err.field ? /^group(\d+)$/.exec(err.field) : null
  return m ? Number(m[1]) : null
}

export function RestoreDialog({ open, onClose, mode, onPrepared }: RestoreDialogProps): JSX.Element {
  const [chosen, setChosen] = useState<ChosenBackupFile | null>(null)
  const [groups, setGroups] = useState<string[]>(emptyRecoveryGroups)
  const [error, setError] = useState<{ group: number | null; message: string } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<RestorePrepared | null>(null)
  const choose = useApiMutation('backup.chooseFile', {
    onSuccess: (r) => {
      if (!r) return
      setChosen(r)
      setGroups(emptyRecoveryGroups())
      setError(null)
      setProblem(null)
    },
    onError: (err) => setProblem(err.message)
  })
  const restore = useApiMutation('backup.restoreFile', { invalidates: ['backup.status', 'backup.list'] })

  const close = (): void => {
    if (restore.isPending || done?.restarting) return
    setChosen(null)
    setGroups(emptyRecoveryGroups())
    setError(null)
    setProblem(null)
    setDone(null)
    onClose()
  }

  const needsKey = !!chosen && !chosen.summary.ownKey
  const submit = async (): Promise<void> => {
    if (!chosen) return
    setProblem(null)
    if (needsKey) {
      const check = parseRecoveryKey(recoveryText(groups))
      if (!check.ok) {
        setError({ group: check.group, message: check.message })
        return
      }
    }
    setError(null)
    const req = { token: chosen.token, recoveryKey: needsKey ? recoveryText(groups) : null }
    try {
      const r = mode === 'settings' ? await withReauth(() => restore.mutateAsync(req), { action: 'restore a backup' }) : await restore.mutateAsync(req)
      setDone(r)
      onPrepared?.(r)
    } catch (err) {
      if (err instanceof ReauthCancelled) return
      if (err instanceof ApiCallError && (err.field === 'recoveryKey' || groupOf(err))) setError({ group: groupOf(err), message: err.message })
      else if (err instanceof ApiCallError && err.field === 'token') {
        setChosen(null)
        setProblem(err.message)
      } else setProblem(errorMessage(err))
    }
  }

  const s = chosen?.summary
  const footer = done ? (
    done.restarting ? null : (
      <GlassButton variant="primary" onClick={close}>
        Done
      </GlassButton>
    )
  ) : (
    <>
      <GlassButton variant="ghost" onClick={close} disabled={restore.isPending}>
        Cancel
      </GlassButton>
      {chosen && (
        <GlassButton variant="primary" icon={ArchiveRestore} loading={restore.isPending} onClick={() => void submit()} data-testid="restore-file-submit">
          {mode === 'setup' ? 'Restore and restart' : 'Prepare the restore'}
        </GlassButton>
      )}
    </>
  )

  return (
    <GlassModal
      open={open}
      onClose={close}
      size="lg"
      closeOnBackdrop={false}
      hideCloseButton={!!done?.restarting}
      title={done ? (done.restarting ? 'Restoring the practice' : 'The restore is ready') : 'Restore from a backup'}
      description={
        done
          ? undefined
          : mode === 'setup'
            ? 'Bring the practice onto this computer from a backup made on another one, with the key from its recovery sheet.'
            : 'A backup from anywhere — another drive, a USB stick or another PC’s backup folder.'
      }
      footer={footer}
    >
      {done ? (
        done.restarting ? (
          <div className="flex flex-col items-center py-6 text-center" role="status">
            <Loading inline label="AETERNA CRM is restarting with the backup’s records…" />
            <p className="mt-3 max-w-md text-[13px] leading-5 text-fg-muted">When it opens, sign in with your usual username and password. Enter the licence key again if AETERNA CRM asks for it.</p>
          </div>
        ) : (
          <div className="flex items-start gap-3 py-2">
            <CircleCheck size={20} className="mt-0.5 shrink-0 text-success" aria-hidden />
            <div className="text-sm leading-6">
              <p className="text-fg">
                {done.pending.fileName} is checked and ready. It is swapped in when AETERNA CRM next starts; the database as it is now is kept as a safety copy.
              </p>
              {done.warnings.map((w) => (
                <p key={w} className="text-warning">
                  {w}
                </p>
              ))}
            </div>
          </div>
        )
      ) : (
        <div className="flex flex-col gap-5 pb-2">
          {!chosen ? (
            <div className="flex flex-col items-start gap-3">
              <p className="text-[13px] leading-5 text-fg-muted">
                Choose the newest backup file, ending in <Reference>.aeterna</Reference>, from the backup folder. Keep the folder together: each backup’s documents are in the “documents” folder beside it.
              </p>
              <GlassButton icon={FolderOpen} loading={choose.isPending} onClick={() => choose.mutate(undefined)} data-testid="restore-choose-file">
                Choose a backup file…
              </GlassButton>
            </div>
          ) : (
            <>
              <div className="glass-sunken flex flex-wrap items-start gap-x-6 gap-y-3 rounded-xl px-4 py-3">
                <FileArchive size={18} strokeWidth={1.8} className="mt-0.5 shrink-0 text-accent-text" aria-hidden />
                <dl className="grid min-w-0 flex-1 grid-cols-2 gap-x-6 gap-y-1.5 text-[13px] sm:grid-cols-[minmax(10rem,1.3fr)_1fr_1.4fr_1fr]">
                  <div className="col-span-2 min-w-0 sm:col-span-4">
                    <dt className="sr-only">File</dt>
                    <dd className="truncate font-medium text-fg" title={s?.fileName}>
                      {s?.fileName}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-fg-subtle">Made</dt>
                    <dd className="whitespace-nowrap text-fg">{formatDateTime(s?.createdAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-fg-subtle">Holds</dt>
                    <dd className="text-fg">{plural(s?.clients ?? 0, 'client')}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-fg-subtle">Documents</dt>
                    <dd className="text-fg">
                      {s && s.documents > 0 ? `${s.documents.toLocaleString('en-GB')} (${s.documentsInFolder >= s.documents ? 'all beside it' : `${s.documentsInFolder.toLocaleString('en-GB')} found beside it`})` : 'None'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-fg-subtle">Size</dt>
                    <dd className="text-fg">{formatBytes(s?.bytes)}</dd>
                  </div>
                </dl>
                <GlassButton size="sm" variant="ghost" icon={RotateCcw} onClick={() => choose.mutate(undefined)} disabled={restore.isPending}>
                  Choose another
                </GlassButton>
              </div>
              {needsKey ? (
                <RecoveryKeyInput
                  groups={groups}
                  onChange={(g) => {
                    setGroups(g)
                    setError(null)
                  }}
                  error={error}
                  autoFocus
                  disabled={restore.isPending}
                  onSubmit={() => void submit()}
                  hint={`This backup needs the recovery sheet whose fingerprint is ${s?.keyFingerprint}: it is printed under the key.`}
                />
              ) : (
                <p className="text-[13px] leading-5 text-fg-muted">This PC’s own key opens this backup, so no key needs typing.</p>
              )}
              <p className="text-[13px] leading-5 text-fg-muted">
                {mode === 'setup'
                  ? 'AETERNA CRM then restarts with the backup’s records, people and settings. Sign in with your usual username and password.'
                  : 'The practice goes back to how it was when this backup was made. The restore is checked now and swapped in at the next start, with the database as it is now kept as a safety copy.'}
              </p>
            </>
          )}
          {problem && (
            <p role="alert" className="rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-[13px] leading-5 text-danger">
              {problem}
            </p>
          )}
        </div>
      )}
    </GlassModal>
  )
}
