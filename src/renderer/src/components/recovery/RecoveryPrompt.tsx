/**
 * The recovery sheet prompt at the top of every screen, for partners, until
 * the current database key's sheet is saved or printed: after setup if it was
 * left for later, after an upgrade from a build that didn't keep the record,
 * and whenever the key changes. It can't be put away: without the sheet no
 * backup can be restored on another computer. Settings → Backups, which says
 * the same in full, doesn't repeat it. Owned by the backup domain; the shell
 * renders it.
 */
import { KeyRound } from 'lucide-react'
import { useRoute } from '../../stores/router'
import { Banner } from '../system/Banner'
import { RecoverySheetActions } from './RecoverySheetActions'
import { useRecoverySheet } from './useRecoverySheet'

export function RecoveryPrompt(): JSX.Element | null {
  const { status } = useRecoverySheet()
  const route = useRoute()
  const s = status.data
  if (!s || !s.needed || !s.canPrint) return null
  if (route.id === 'settings' && route.params.section === 'backups') return null
  return (
    <Banner
      tone="warning"
      icon={KeyRound}
      label="Recovery sheet"
      testId="recovery-prompt"
      title={s.keyChanged ? 'The database key has changed: save or print its new recovery sheet' : 'Save or print the recovery sheet'}
      body="Without it, no backup can be restored on another computer, and a lost key file can’t be unlocked. Keep the paper sealed and locked away."
      actions={<RecoverySheetActions size="sm" showStatus={false} />}
    />
  )
}
