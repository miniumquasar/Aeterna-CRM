/**
 * Inviting someone to the practice: their name, email if wanted, role and
 * how long the invitation lasts; then the code to give them, shown once.
 * InviteCodeDialog shows a renewed code the same way. Owned by the auth
 * domain.
 *
 * The container: useInviteForm() and useInviteCode() hold the form, its
 * checks, the invitation's making and the ways to pass the code on, and
 * InviteDialogView.tsx draws them (03_UI_Spec §7.1, OD-2 strict). The form is
 * mounted only while the dialog is open, so it starts afresh each time.
 */
import type { InviteCreated } from '@shared/contracts/auth'
import { InviteCodeDialogView, InviteCodeView, InviteDialogView, InviteFormView } from './InviteDialogView'
import { useInviteCode, useInviteForm } from './useInviteDialog'

export function InviteDialog({ open, onClose, firmName }: { open: boolean; onClose: () => void; firmName: string | null }): JSX.Element {
  return (
    <InviteDialogView open={open} onClose={onClose}>
      {open && <InviteForm onClose={onClose} firmName={firmName} />}
    </InviteDialogView>
  )
}

function InviteForm({ onClose, firmName }: { onClose: () => void; firmName: string | null }): JSX.Element {
  const form = useInviteForm()
  if (form.created) return <InviteCode created={form.created} firmName={firmName} onDone={onClose} />
  return <InviteFormView {...form} onCancel={onClose} />
}

/** The code, shown once, with ways to pass it on. */
export function InviteCode({ created, firmName, onDone }: { created: InviteCreated; firmName: string | null; onDone: () => void }): JSX.Element {
  return <InviteCodeView {...useInviteCode(created, firmName)} onDone={onDone} />
}

/** A renewed code, in its own dialog. */
export function InviteCodeDialog({ created, firmName, onClose }: { created: InviteCreated | null; firmName: string | null; onClose: () => void }): JSX.Element {
  return (
    <InviteCodeDialogView open={created !== null} onClose={onClose}>
      {created && <InviteCode created={created} firmName={firmName} onDone={onClose} />}
    </InviteCodeDialogView>
  )
}
