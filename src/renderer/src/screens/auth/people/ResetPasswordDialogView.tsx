/**
 * A temporary password for someone who has forgotten theirs, drawn: the
 * dialog's frame, then either the box with Suggest one, Cancel and Set
 * temporary password, or, once it is set, the password with Copy, what the
 * person does next and Done. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything the form shows and does comes from
 * useResetPasswordDialog(). Owned by the auth domain.
 */
import type { ReactNode } from 'react'
import { Copy, KeyRound, Sparkles } from 'lucide-react'
import type { Person } from '@shared/contracts/auth'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { GlassButton, GlassModal } from '@renderer/components/ui'
import type { ResetPasswordFormState } from './useResetPasswordDialog'

export interface ResetPasswordDialogViewProps {
  person: Person
  open: boolean
  onClose: () => void
  /** The form, mounted only while the dialog is open. */
  children: ReactNode
}

/** The dialog's frame: titled for the person, and closed only by its buttons or Escape. */
export function ResetPasswordDialogView({ person, open, onClose, children }: ResetPasswordDialogViewProps): JSX.Element {
  return (
    <GlassModal
      open={open}
      onClose={onClose}
      size="sm"
      closeOnBackdrop={false}
      title={`A temporary password for ${person.name}`}
      description="Give it to them yourself. They choose their own as soon as they sign in with it."
    >
      {children}
    </GlassModal>
  )
}

/** The box, or, once the password is set, the password and what happens next. */
export function ResetPasswordFormView(v: ResetPasswordFormState): JSX.Element {
  const { person } = v
  if (v.done) {
    return (
      <div className="flex flex-col gap-4 pt-1">
        <div className="glass-sunken flex items-center justify-between gap-3 rounded-xl px-4 py-3">
          <span className="select-all font-mono text-lg font-semibold tracking-wider text-fg">{v.password}</span>
          <GlassButton size="sm" icon={Copy} onClick={v.copy}>
            Copy
          </GlassButton>
        </div>
        <p className="text-[13px] text-fg-muted">
          {person.name} signs in with <span className="font-medium text-fg">{person.username}</span> and this password, then chooses their own. Any session they had open has ended
          {person.locked ? ', and their account is unlocked' : ''}.
        </p>
        <div className="hairline -mx-6 mt-2 flex justify-end border-t px-6 pb-4 pt-4">
          <GlassButton variant="primary" onClick={v.close} data-autofocus>
            Done
          </GlassButton>
        </div>
      </div>
    )
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-3 pt-1"
      onSubmit={(e) => {
        e.preventDefault()
        v.submit()
      }}
    >
      <PasswordField
        label="Temporary password"
        hint="At least 10 characters. Easy to read out is best: they replace it straight away."
        value={v.password}
        onChange={v.setPassword}
        autoComplete="new-password"
        firstFocus
        initiallyShown
        error={v.error}
        testId="temporary-password"
      />
      <div>
        <GlassButton variant="ghost" size="sm" icon={Sparkles} onClick={v.suggest}>
          Suggest one
        </GlassButton>
      </div>
      <div className="hairline -mx-6 mt-2 flex justify-end gap-2 border-t px-6 pb-4 pt-4">
        <GlassButton variant="ghost" onClick={v.close}>
          Cancel
        </GlassButton>
        <GlassButton type="submit" variant="primary" icon={KeyRound} loading={v.busy}>
          Set temporary password
        </GlassButton>
      </div>
    </form>
  )
}
