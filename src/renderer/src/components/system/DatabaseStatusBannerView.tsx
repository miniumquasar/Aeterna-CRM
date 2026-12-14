/**
 * The database status banner, drawn (02_AppFlow §8.3): a stack of banners
 * at the top of every screen, each only when there is something to say:
 *
 *   unchecked  three checks in a row have failed: a quiet line that the
 *              status couldn't be checked, with Check again (GAP-AF-13)
 *   health     locked or not saving — urgent; low on space — a warning;
 *              each with Check again
 *   notices    from this start, each put away until AETERNA CRM next starts
 *   backups    for partners and managers: the backups need a look, with
 *              Open Backups
 *
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useDatabaseStatusBanner(). Owned by the backup
 * domain; the shell renders it.
 */
import { DatabaseBackup, DatabaseZap, HardDrive, Info, RefreshCw, TriangleAlert } from 'lucide-react'
import { GlassButton } from '../ui'
import { Banner } from './Banner'
import type { DatabaseHealthLine, DatabaseStatusBannerState } from './useDatabaseStatusBanner'

const HEALTH_TITLE: Record<DatabaseHealthLine['health'], string> = {
  locked: 'Changes can’t be saved just now',
  not_saving: 'Changes may not be saved',
  low_space: 'Space is running low'
}

export type DatabaseStatusBannerViewProps = DatabaseStatusBannerState

export function DatabaseStatusBannerView({ unchecked, healthLine, notices, dismiss, backupProblem, checkAgain, checking, openBackups }: DatabaseStatusBannerViewProps): JSX.Element {
  const checkAgainButton = (
    <GlassButton size="sm" onClick={checkAgain} loading={checking}>
      Check again
    </GlassButton>
  )
  return (
    <div className="flex flex-col gap-3" data-database-status>
      {unchecked && <Banner tone="info" icon={RefreshCw} label="Database status" title="The database’s status couldn’t be checked" actions={checkAgainButton} />}
      {healthLine && (
        <Banner
          tone={healthLine.health === 'low_space' ? 'warning' : 'danger'}
          icon={healthLine.health === 'locked' ? DatabaseZap : HardDrive}
          label="Database status"
          urgent={healthLine.health !== 'low_space'}
          title={HEALTH_TITLE[healthLine.health]}
          body={healthLine.message}
          actions={checkAgainButton}
        />
      )}
      {notices.map((n) => (
        <Banner
          key={n.id}
          tone={n.level === 'warning' ? 'warning' : 'info'}
          icon={n.level === 'warning' ? TriangleAlert : Info}
          label="Notice from start-up"
          title={n.level === 'warning' ? 'Something needed a look when AETERNA CRM started' : 'When AETERNA CRM started'}
          body={n.message}
          onDismiss={() => dismiss(n)}
          dismissLabel="Hide until AETERNA CRM next starts"
        />
      ))}
      {backupProblem && (
        <Banner
          tone="warning"
          icon={DatabaseBackup}
          label="Backups"
          title="The backups need a look"
          body={backupProblem}
          actions={
            <GlassButton size="sm" onClick={openBackups}>
              Open Backups
            </GlassButton>
          }
        />
      )}
    </div>
  )
}
