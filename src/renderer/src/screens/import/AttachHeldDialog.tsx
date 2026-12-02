/**
 * Import corrections, **Attach to a client…** (07 §4.2, §7.3): one held row,
 * an email address or an orphan login, given to the client chosen with
 * ClientPicker. For an email address it also takes the new contact's name
 * (optional: left empty, the workbook's name on record is used) and says
 * "The address becomes a contact on the client’s file; it is no longer held
 * here."; for a login it says "The login is matched to this client the next
 * time the workbook’s passwords are previewed." **Attach** is a WriteButton:
 * attaching is refused while AETERNA CRM is read-only (P5.23). Visual only:
 * the call and all state are in useAttachHeld.ts. Owned by the import domain.
 *
 *   {row && <AttachHeldDialog row={row} onClose={() => setRow(null)} />}
 */
import { useId } from 'react'
import { Link2 } from 'lucide-react'
import type { HeldRow, HeldRowKind } from '@shared/contracts/import'
import { Field, FormProblem, GlassButton, GlassModal, Reference, TextInput } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { useAttachHeld } from './useAttachHeld'

/** The words for each kind of held row: the heading and what attaching does. */
const WORDS: Record<HeldRowKind, { title: string; does: string }> = {
  email: { title: 'Attach the email address to a client', does: 'The address becomes a contact on the client’s file; it is no longer held here.' },
  login: { title: 'Attach the login to a client', does: 'The login is matched to this client the next time the workbook’s passwords are previewed.' }
}

export interface AttachHeldDialogProps {
  /** The held row to attach: an email address or an orphan login, still held. */
  row: HeldRow
  onClose: () => void
}

export function AttachHeldDialog({ row, onClose }: AttachHeldDialogProps): JSX.Element {
  const a = useAttachHeld(row, onClose)
  const problemId = useId()
  const words = WORDS[a.kind]
  return (
    <GlassModal
      open
      onClose={a.close}
      title={words.title}
      description={<Reference>{a.sourceRef}</Reference>}
      closeOnBackdrop={false}
      onSubmit={a.attach}
      footer={
        <>
          <GlassButton variant="ghost" onClick={a.close} disabled={a.attaching}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" type="submit" icon={Link2} loading={a.attaching} aria-describedby={a.problem ? problemId : undefined} data-testid="attach-held">
            Attach
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what="attach what the import held back to a client" />
        <p className="text-fg">{words.does}</p>
        <ClientPicker label="Client" value={a.client} onChange={a.setClient} error={a.errors.client} />
        {a.asksName && (
          <Field label="Contact’s name" optional hint="Left empty, the contact takes the workbook’s name on record." error={a.errors.name}>
            <TextInput value={a.name} onChange={(e) => a.setName(e.target.value)} maxLength={a.nameMax} autoComplete="off" data-testid="attach-held-name" />
          </Field>
        )}
      </div>
      <FormProblem id={problemId}>{a.problem}</FormProblem>
    </GlassModal>
  )
}
