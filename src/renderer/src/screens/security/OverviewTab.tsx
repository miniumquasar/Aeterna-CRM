/**
 * Security → Overview: the database, the licence, backups, the encryption
 * key's recovery sheet, the vault and the audit log at a glance, with what
 * needs attention said first; your own account and who can sign in; and the
 * sign-in history. Staff see the database, the licence, their own account
 * and their own sign-ins. Owned by the analytics domain.
 *
 * The container (03_UI_Spec §7.1): useOverviewTab() holds the query, the
 * events and where each button goes; this draws OverviewTabView with what the
 * hook returns, filling its slots with the recovery sheet's actions and the
 * sign-in history.
 */
import { RecoverySheetActions } from '@renderer/components/recovery/RecoverySheetActions'
import { OverviewTabView } from './OverviewTabView'
import { SignInHistory } from './SignInHistory'
import { useOverviewTab } from './useOverviewTab'

export default function OverviewTab(): JSX.Element {
  const overview = useOverviewTab()
  return <OverviewTabView {...overview} recoveryActions={<RecoverySheetActions size="sm" showStatus={false} />} signInHistory={<SignInHistory manager={overview.manager} />} />
}
