/**
 * Settings → Backups (partners and managers): where the backups stand (the
 * last and the next, how many are kept), Back up now, the daily schedule, the
 * backup folder (another drive recommended, chosen through the system's
 * dialog), every backup with Test, Restore and Delete, a restore waiting for
 * the next start, and the recovery sheet. Backups stay open while AETERNA CRM
 * is read-only. Owned by the backup domain.
 *
 * With the networkFolders switch on (the `networkFolders` prop, defaulting to
 * SEVERAL_PCS.networkFolders, off until P9.59), partners also see *The data
 * folder* below (07 §58.4, P6.7): DataFolderBlock.tsx, with what
 * useDataFolderBlock.ts returns. With the switch off it isn't mounted, so the
 * section renders, and calls, exactly as before.
 *
 * The container (03_UI_Spec §7.1): useBackupsSection() holds the queries,
 * events and actions; this picks the loading, problem or unavailable state,
 * or BackupsSectionView with what the hook returns.
 */
import { DatabaseBackup } from 'lucide-react'
import { SEVERAL_PCS } from '@shared/several-pcs'
import { EmptyState, Loading, LoadProblem } from '@renderer/components/ui'
import { BackupsSectionView } from './BackupsSectionView'
import { DataFolderBlock } from './DataFolderBlock'
import { useBackupsSection } from './useBackupsSection'
import { useDataFolderBlock } from './useDataFolderBlock'

export interface BackupsSectionProps {
  /** The networkFolders switch (07 Part F); `SEVERAL_PCS.networkFolders` when not given. */
  networkFolders?: boolean
}

/** *The data folder*, for partners; nothing for anyone else. */
function DataFolder(): JSX.Element | null {
  const folder = useDataFolderBlock()
  return folder.state === 'hidden' ? null : <DataFolderBlock {...folder} />
}

function Backups(): JSX.Element {
  const b = useBackupsSection()
  if (b.state === 'loading') return <Loading label="Reading the backups…" />
  if (b.state === 'error') return <LoadProblem size="sm" title="The backups couldn’t be read" error={b.error} onRetry={b.retry} retrying={b.retrying} />
  if (b.state === 'unavailable') return <EmptyState size="sm" icon={DatabaseBackup} title="Backups can’t be made here" body={b.reason} />
  return <BackupsSectionView {...b} />
}

export default function BackupsSection({ networkFolders = SEVERAL_PCS.networkFolders }: BackupsSectionProps = {}): JSX.Element {
  if (!networkFolders) return <Backups />
  return (
    <div className="flex flex-col gap-6">
      <Backups />
      <DataFolder />
    </div>
  )
}
