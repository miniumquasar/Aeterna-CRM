/**
 * Loading the workbook's Credentials sheet into the vault: a preview with
 * one outcome per row and never a password, permission recorded in one step
 * for the clients waiting on it, then Load, which stores exactly what was
 * previewed through the references domain. The state and actions are
 * usePasswordsPanel()'s, the drawing PasswordsPanelView's (03_UI_Spec §7.1).
 * Owned by the import domain.
 */
import { PasswordsPanelView } from './PasswordsPanelView'
import { usePasswordsPanel } from './usePasswordsPanel'

export function PasswordsPanel({ token, compact = false }: { token: string; compact?: boolean }): JSX.Element {
  const p = usePasswordsPanel(token)
  return <PasswordsPanelView {...p} compact={compact} />
}
