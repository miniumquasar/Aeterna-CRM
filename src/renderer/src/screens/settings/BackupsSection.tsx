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
 * On a Mac, partners also see *Remove AETERNA from this Mac* (P9.73s, P9.73t;
 * M-187): RemoveMac() calls useRemoveMac() and draws RemoveMacBlockView with
 * what it returns, or nothing when the hook says hidden (anyone but a
 * partner); off a Mac RemoveMac() draws nothing before the hook is mounted
 * (P9.73aa). It is mounted whatever networkFolders says: with
 * the switch off after the backups, spaced from them, and with it on after
 * *The data folder* in the same column. Off a Mac it draws nothing and calls
 * nothing, so the section is as before.
 *
 * The container (03_UI_Spec §7.1): useBackupsSection() holds the queries,
 * events and actions; this picks the loading, problem or unavailable state,
 * or BackupsSectionView with what the hook returns.
 */
import { DatabaseBackup } from 'lucide-react'
import { SEVERAL_PCS } from '@shared/several-pcs'
import { EmptyState, Loading, LoadProblem } from '@renderer/components/ui'
import { isMac } from '@renderer/lib/platform'
import { BackupsSectionView } from './BackupsSectionView'
import { DataFolderBlock } from './DataFolderBlock'
import { RemoveMacBlockView } from './RemoveMacBlockView'
import { useBackupsSection } from './useBackupsSection'
import { useDataFolderBlock } from './useDataFolderBlock'
import { useRemoveMac } from './useRemoveMac'

export interface BackupsSectionProps {
  /** The networkFolders switch (07 Part F); `SEVERAL_PCS.networkFolders` when not given. */
  networkFolders?: boolean
}

/** *The data folder*, for partners; nothing for anyone else. */
function DataFolder(): JSX.Element | null {
  const folder = useDataFolderBlock()
  return folder.state === 'hidden' ? null : <DataFolderBlock {...folder} />
}

/**
 * *Remove AETERNA from this Mac*, for partners on a Mac; nothing for anyone else. `spaced` sets it off from the backups
 * above. Off a Mac the hook isn't mounted at all, so the section asks main for nothing it didn't ask for before
 * (P9.73aa): useRemoveMac reads the person and the licence before it can say hidden.
 */
function RemoveMac({ spaced = false }: { spaced?: boolean }): JSX.Element | null {
  // Read in the component's body, never at module scope (lib/platform.ts).
  if (!isMac()) return null
  return <RemoveMacOnAMac spaced={spaced} />
}

function RemoveMacOnAMac({ spaced }: { spaced: boolean }): JSX.Element | null {
  const remove = useRemoveMac()
  if (remove.state === 'hidden') return null
  const block = <RemoveMacBlockView {...remove} />
  return spaced ? <div className="mt-6">{block}</div> : block
}

function Backups(): JSX.Element {
  const b = useBackupsSection()
  if (b.state === 'loading') return <Loading label="Reading the backups…" />
  if (b.state === 'error') return <LoadProblem size="sm" title="The backups couldn’t be read" error={b.error} onRetry={b.retry} retrying={b.retrying} />
  if (b.state === 'unavailable') return <EmptyState size="sm" icon={DatabaseBackup} title="Backups can’t be made here" body={b.reason} />
  return <BackupsSectionView {...b} />
}

export default function BackupsSection({ networkFolders = SEVERAL_PCS.networkFolders }: BackupsSectionProps = {}): JSX.Element {
  if (!networkFolders)
    return (
      <>
        <Backups />
        <RemoveMac spaced />
      </>
    )
  return (
    <div className="flex flex-col gap-6">
      <Backups />
      <DataFolder />
      <RemoveMac />
    </div>
  )
}
