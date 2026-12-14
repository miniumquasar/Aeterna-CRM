/**
 * Restoring from a backup file anywhere (a USB drive, a new PC): choose the
 * file, see what it holds, type the key from its recovery sheet when this
 * PC's key doesn't open it, then restore. On a new PC (setup) the app
 * restarts at once with the backup's records; in Settings the restore is
 * prepared and swapped in at the next start, with a safety copy. Owned by the
 * backup domain: RestoreOffer and Settings → Backups open it.
 *
 * The container (03_UI_Spec §7.1): useRestoreDialog() holds the file chosen,
 * the key, the problems and the restore; this draws RestoreDialogView with
 * what the hook returns.
 */
import type { RestorePrepared } from '@shared/contracts/backup'
import { RestoreDialogView } from './RestoreDialogView'
import { useRestoreDialog, type RestoreMode } from './useRestoreDialog'

export interface RestoreDialogProps {
  open: boolean
  onClose: () => void
  /** 'setup': a new PC, nobody signed in, restarts at once. 'settings': a partner, swapped in at the next start. */
  mode: RestoreMode
  onPrepared?: (r: RestorePrepared) => void
}

export function RestoreDialog({ open, onClose, mode, onPrepared }: RestoreDialogProps): JSX.Element {
  const dialog = useRestoreDialog({ mode, onClose, onPrepared })
  return <RestoreDialogView open={open} mode={mode} {...dialog} />
}
