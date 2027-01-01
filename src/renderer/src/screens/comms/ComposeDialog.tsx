/**
 * Writing to a client: by email (through the mail app, or sent from the app
 * as Settings → Email says) or by WhatsApp. Pick a template, filled from the
 * client's record, or ask which one suits the client now (Suggest one, which
 * says why); fill in the blanks; choose who it goes to from the client's
 * record and contacts; set a follow-up. Owned by the comms domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useComposeDialog() reads
 * what the message starts from, and this shows Loading or LoadProblem in the
 * dialog until it is read; then useComposeForm() holds the form and
 * ComposeDialogView draws what it returns.
 */
import type { Communication, MergeInput } from '@shared/contracts/comms'
import { GlassModal, Loading, LoadProblem } from '@renderer/components/ui'
import { AttachedFilesView } from './AttachedFilesView'
import { ComposeDialogView } from './ComposeDialogView'
import { composeTitle, useComposeDialog, useComposeForm, type ComposeMode, type ComposeStart } from './useComposeDialog'

export type { ComposeMode } from './useComposeDialog'

export interface ComposeDialogProps {
  clientId: number
  mode: ComposeMode
  /** A template to start from. */
  templateKey?: string | null
  /** What the template is filled with that no record holds. */
  values?: MergeInput['values']
  /** An email of the client's to answer. */
  answers?: Communication
  /** Told once it has gone, or has been handed to the mail app or WhatsApp. */
  onSent?: () => void
  onClose: () => void
}

export function ComposeDialog({ clientId, mode, templateKey, values, answers, onSent, onClose }: ComposeDialogProps): JSX.Element {
  const opening = useComposeDialog(clientId, templateKey, values)
  if (opening.state !== 'ready') {
    return (
      <GlassModal open onClose={onClose} title={composeTitle(mode)} size="lg">
        {opening.state === 'error' ? <LoadProblem size="sm" title="The message couldn’t be started" error={opening.error} onRetry={opening.retry} /> : <Loading label="Opening…" />}
      </GlassModal>
    )
  }
  return <ComposeForm start={{ ...opening.start, answers: answers ?? null }} mode={mode} onSent={onSent} onClose={onClose} />
}

/** The form, once what it starts from is read: its state starts afresh from that. */
function ComposeForm({ start, mode, onSent, onClose }: { start: ComposeStart; mode: ComposeMode; onSent?: () => void; onClose: () => void }): JSX.Element {
  const form = useComposeForm(start, mode, onClose, onSent)
  return <ComposeDialogView {...form} attached={form.attached && <AttachedFilesView {...form.attached} />} />
}
