/**
 * Settings → Backups (partners and managers): where the backups stand (the
 * last and the next, how many are kept), Back up now, the daily schedule, the
 * backup folder (another drive recommended, chosen through the system's
 * dialog), every backup with Test, Restore and Delete, a restore waiting for
 * the next start, and the recovery sheet. Backups stay open while AETERNA CRM
 * is read-only. Owned by the backup domain.
 *
 * The container (03_UI_Spec §7.1): useBackupsSection() holds the queries,
 * events and actions; this picks the loading, problem or unavailable state,
 * or BackupsSectionView with what the hook returns.
 */
import { DatabaseBackup } from 'lucide-react'
import { EmptyState, Loading, LoadProblem } from '@renderer/components/ui'
import { BackupsSectionView } from './BackupsSectionView'
import { useBackupsSection } from './useBackupsSection'

export default function BackupsSection(): JSX.Element {
  const b = useBackupsSection()
  if (b.state === 'loading') return <Loading label="Reading the backups…" />
  if (b.state === 'error') return <LoadProblem size="sm" title="The backups couldn’t be read" error={b.error} onRetry={b.retry} retrying={b.retrying} />
  if (b.state === 'unavailable') return <EmptyState size="sm" icon={DatabaseBackup} title="Backups can’t be made here" body={b.reason} />
  return <BackupsSectionView {...b} />
}
