/**
 * Inviting someone to the practice, drawn: the dialog's frame, then the form
 * (their name, email if wanted, role and how long the invitation lasts, the
 * alert line, Cancel and Create invitation), or, once it is made, the code
 * shown once with the ways to pass it on; and the frame for a renewed code.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything the
 * form and the code show and do comes from useInviteForm() and
 * useInviteCode(). Owned by the auth domain.
 */
import type { ReactNode } from 'react'
import { Check, Copy, Mail, UserPlus } from 'lucide-react'
import { INVITE_EXPIRY_CHOICES, ROLE_DESCRIPTIONS } from '@shared/domain/auth'
import { ROLE_LABELS, ROLES } from '@shared/domain/roles'
import { Field, GlassButton, GlassModal, Segmented, Select, TextInput } from '@renderer/components/ui'
import { roleNoun } from './people-ui'
import type { InviteCodeState, InviteFormState } from './useInviteDialog'

const EXPIRY_OPTIONS = INVITE_EXPIRY_CHOICES.map((d) => ({ value: String(d), label: d === 1 ? '1 day' : `${d} days` }))
const ROLE_OPTIONS = ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))

export interface InviteDialogFrameProps {
  open: boolean
  onClose: () => void
  /** The form or the code, mounted only while the dialog is open. */
  children: ReactNode
}

/** The invitation dialog's frame, closed only by its buttons or Escape. */
export function InviteDialogView({ open, onClose, children }: InviteDialogFrameProps): JSX.Element {
  return (
    <GlassModal open={open} onClose={onClose} title="Invite someone" description="They set up their own sign-in on this PC with the code you give them." size="md" closeOnBackdrop={false}>
      {children}
    </GlassModal>
  )
}

export interface InviteFormViewProps extends InviteFormState {
  /** Cancel: closes the dialog without inviting anyone. */
  onCancel: () => void
}

/** The form: their name, email, role and how long the invitation lasts. */
export function InviteFormView(v: InviteFormViewProps): JSX.Element {
  return (
    <form
      noValidate
      className="flex flex-col gap-4 pt-1"
      onSubmit={(e) => {
        e.preventDefault()
        v.submit()
      }}
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Field label="Their name" hint="As the practice should show it." error={v.errors.name} required>
          <TextInput value={v.name} onChange={(e) => v.setName(e.target.value)} data-autofocus autoComplete="off" data-testid="invite-name" />
        </Field>
        <Field label="Email" optional hint="To send them the code from your mail app." error={v.errors.email}>
          <TextInput type="email" value={v.email} onChange={(e) => v.setEmail(e.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium text-fg" aria-hidden>
          Role
        </span>
        <Segmented label="Role" value={v.role} onChange={v.setRole} options={ROLE_OPTIONS} fullWidth />
        <p className="text-xs text-fg-subtle">{ROLE_DESCRIPTIONS[v.role]}.</p>
      </div>
      <Field label="The invitation lasts" hint="After that the code stops working; you can make a new one." className="md:max-w-xs">
        <Select value={v.days} onChange={v.setDays} options={EXPIRY_OPTIONS} />
      </Field>
      {v.errors.form && (
        <p role="alert" className="text-sm text-danger">
          {v.errors.form}
        </p>
      )}
      <div className="hairline -mx-6 mt-2 flex justify-end gap-2 border-t px-6 pb-4 pt-4">
        <GlassButton variant="ghost" onClick={v.onCancel}>
          Cancel
        </GlassButton>
        <GlassButton type="submit" variant="primary" icon={UserPlus} loading={v.saving}>
          Create invitation
        </GlassButton>
      </div>
    </form>
  )
}

export interface InviteCodeViewProps extends InviteCodeState {
  /** Done: closes the dialog. */
  onDone: () => void
}

/** The code, shown once, with ways to pass it on. */
export function InviteCodeView(v: InviteCodeViewProps): JSX.Element {
  const { created } = v
  return (
    <div className="flex flex-col gap-4 pt-1" data-testid="invite-created">
      <p className="text-sm text-fg">
        Give this code to <strong className="font-semibold">{created.invite.name}</strong>. It makes them {roleNoun(created.invite.role)}.
      </p>
      <div className="glass-sunken flex flex-col items-center gap-3 rounded-2xl px-4 py-5">
        <p className="select-all font-mono text-[26px] font-semibold tracking-[0.22em] text-fg" data-testid="invite-code-shown" aria-label={`Invitation code ${created.code.split('').join(' ')}`}>
          {created.code}
        </p>
        <GlassButton size="sm" icon={Copy} onClick={v.copyCode}>
          Copy code
        </GlassButton>
      </div>
      <p className="text-[13px] text-fg-muted">
        On this PC, they choose <span className="font-medium text-fg">I have an invitation code</span> on the sign-in page and type it in, then choose their own username and password. It works once, until {v.until}.
      </p>
      <p className="rounded-xl bg-warning/10 px-3 py-2 text-xs text-fg-muted">The code isn’t shown again. If it’s lost, make a new one from the list of invitations.</p>
      <div className="hairline -mx-6 mt-2 flex flex-wrap justify-end gap-2 border-t px-6 pb-4 pt-4">
        <GlassButton variant="ghost" icon={Copy} onClick={v.copyInvitation}>
          Copy the invitation
        </GlassButton>
        {v.emailIt && (
          <GlassButton variant="secondary" icon={Mail} onClick={v.emailIt}>
            Email it
          </GlassButton>
        )}
        <GlassButton variant="primary" icon={Check} onClick={v.onDone} data-autofocus>
          Done
        </GlassButton>
      </div>
    </div>
  )
}

/** A renewed code's dialog frame. */
export function InviteCodeDialogView({ open, onClose, children }: InviteDialogFrameProps): JSX.Element {
  return (
    <GlassModal open={open} onClose={onClose} title="A new invitation code" description="The old code no longer works." size="md">
      {children}
    </GlassModal>
  )
}
