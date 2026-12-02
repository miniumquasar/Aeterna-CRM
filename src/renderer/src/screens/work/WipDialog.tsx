/**
 * One work in progress entry: time at an hourly rate or a fixed fee, for a
 * client and (optionally) a service, who did it, and whether it is
 * billable. An entry already on an invoice is shown, not changed. Owned by
 * the work domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useWipDialog() reads the
 * client a new entry starts from, and this shows Opening… in the dialog
 * until it is read; an entry already on an invoice is drawn by
 * BilledEntryView, and otherwise useWipForm() holds the form and
 * WipDialogView draws what it returns.
 */
import { WorkFormDialog } from './kit'
import { BilledEntryView, WipDialogView } from './WipDialogView'
import { useWipDialog, useWipForm, type WipDialogProps, type WipFormInput } from './useWipDialog'

export type { WipDialogProps } from './useWipDialog'

export function WipDialog(props: WipDialogProps): JSX.Element {
  const opening = useWipDialog(props)
  if (opening.state === 'opening') {
    return (
      <WorkFormDialog open onClose={props.onClose} title="Record time" saveLabel="Record" saving={false} onSave={() => undefined} what="record work">
        <p className="text-sm text-fg-muted">Opening…</p>
      </WorkFormDialog>
    )
  }
  if (opening.state === 'billed') return <BilledEntryView {...opening.billed} />
  return <WipForm entry={props.entry} startClient={opening.startClient} onClose={props.onClose} />
}

/** The form, once the client it starts from is read: its state starts afresh from that. */
function WipForm(props: WipFormInput): JSX.Element {
  return <WipDialogView {...useWipForm(props)} />
}
