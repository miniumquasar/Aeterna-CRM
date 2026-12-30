/**
 * Marking an enquiry as lost, drawn: why, a note, and the sentence that says
 * what is erased and on what day. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows and does comes from useLostDialog().
 * Owned by the intake domain.
 */
import { ENQUIRY_LIMITS, LOST_REASONS, LOST_REASON_LABELS, type LostReason } from '@shared/domain/intake'
import { Field, Select, TextArea } from '@renderer/components/ui'
import { formatDate } from '@renderer/lib/format'
import { FormDialog } from '@renderer/screens/clients/kit/ui'
import type { LostDialogState } from './useLostDialog'

const REASON_OPTIONS = LOST_REASONS.map((r) => ({ value: r, label: LOST_REASON_LABELS[r] }))

export function LostDialogView({ name, reason, setReason, note, setNote, eraseOn, reasonError, noteError, problem, saving, save, onClose }: LostDialogState): JSX.Element {
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Mark ${name} as lost`}
      description={`Its details, its timeline and its folder are erased on ${formatDate(eraseOn)}, unless it is opened again before then.`}
      size="sm"
      what="change enquiries"
      saveLabel="Mark as lost"
      saving={saving}
      onSave={save}
      problem={problem}
    >
      <Field label="Why" error={reasonError}>
        <Select value={reason ?? ''} placeholder="Choose why" options={REASON_OPTIONS} onChange={(v) => setReason((v || null) as LostReason | null)} data-autofocus />
      </Field>
      <Field label="Note" optional error={noteError}>
        <TextArea value={note} rows={3} maxLength={ENQUIRY_LIMITS.lostNote} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormDialog>
  )
}
