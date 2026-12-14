/**
 * The password question before a protected action, drawn: Enter your
 * password again, what it is for, the password box and Cancel or Confirm.
 *
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useReauthDialog(). Owned by the auth domain.
 */
import { ShieldCheck } from 'lucide-react'
import { GlassButton, GlassModal } from '../ui'
import { PasswordField } from './PasswordField'
import type { ReauthDialogState } from './useReauthDialog'

export type ReauthDialogViewProps = ReauthDialogState

export function ReauthDialogView({ action, password, onPasswordChange, error, busy, onSubmit, onCancel }: ReauthDialogViewProps): JSX.Element {
  return (
    <GlassModal
      open
      onClose={onCancel}
      size="sm"
      closeOnBackdrop={false}
      title="Enter your password again"
      description={action ? `To ${action}, confirm it’s you.` : 'To carry on, confirm it’s you.'}
      onSubmit={onSubmit}
      footer={
        <>
          <GlassButton variant="ghost" onClick={onCancel}>
            Cancel
          </GlassButton>
          <GlassButton type="submit" variant="primary" icon={ShieldCheck} loading={busy}>
            Confirm
          </GlassButton>
        </>
      }
    >
      <div className="flex flex-col gap-3 pt-1">
        <PasswordField label="Your password" value={password} onChange={onPasswordChange} autoComplete="current-password" firstFocus error={error} testId="reauth-password" />
        <p className="text-xs text-fg-subtle">You won’t be asked again for the next five minutes.</p>
      </div>
    </GlassModal>
  )
}
