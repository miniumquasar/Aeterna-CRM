/**
 * Converting an enquiry to a client, drawn: whom it may be already; the type and the
 * code; and what will happen: the status, who looks after them, and what goes
 * with it. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1):
 * everything it shows and does comes from useConvertDialog(). Owned by the
 * intake domain.
 */
import { CLIENT_TYPES, CLIENT_TYPE_LABELS, type ClientType } from '@shared/domain/clients'
import { CLIENT_STATUS_LABELS } from '@shared/domain/client-status'
import { Field, Select, TextInput } from '@renderer/components/ui'
import { FormDialog, Pair } from '@renderer/screens/clients/kit/ui'
import { DuplicateLines } from './enquiriesKit'
import type { ConvertDialogState } from './useConvertDialog'

const TYPE_OPTIONS = CLIENT_TYPES.map((t) => ({ value: t, label: CLIENT_TYPE_LABELS[t] }))

export function ConvertDialogView({ name, type, setType, code, setCode, nextCode, carer, goesWithIt, withFolder, found, openMatch, typeError, codeError, problem, saving, save, onClose }: ConvertDialogState): JSX.Element {
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Convert ${name} to a client`}
      description="This is done once. The enquiry stays on the list as won, and leads to the client."
      what="add clients"
      saveLabel="Convert and open"
      saving={saving}
      onSave={save}
      problem={problem}
    >
      <Pair>
        <Field label="Type of client" error={typeError}>
          <Select value={type ?? ''} placeholder="Choose the type" options={TYPE_OPTIONS} onChange={(v) => setType((v || null) as ClientType | null)} data-autofocus />
        </Field>
        <Field label="Client code" optional hint={nextCode ? `Leave empty for the next code, ${nextCode}` : 'Leave empty for the next code'} error={codeError}>
          <TextInput value={code} onChange={(e) => setCode(e.target.value)} placeholder={nextCode} className="ref-figures" autoComplete="off" />
        </Field>
      </Pair>
      <DuplicateLines found={found} open={openMatch} />
      <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-fg-muted">
        <li>
          Their status is {CLIENT_STATUS_LABELS.onboarding}, and {carer ? `${carer} looks after them` : 'nobody looks after them until you choose who does'}.
        </li>
        <li>{goesWithIt === null ? 'Everything the practice has of them goes with it.' : `Its details go with it, and ${goesWithIt}.`}</li>
        {withFolder && <li>Its folder becomes the client’s. Close any of its files that are open first.</li>}
      </ul>
    </FormDialog>
  )
}
