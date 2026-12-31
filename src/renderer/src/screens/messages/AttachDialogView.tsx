/**
 * Attaching a held message, drawn: whoever it may be from, each with why; or
 * another client, or an open enquiry, found by its picker; where each file
 * goes; and whether to remember the sender for the client. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from useAttachDialog(). Owned by the messages domain.
 */
import { Checkbox, RadioCards, type RadioCardOption } from '@renderer/components/ui'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { FormDialog } from '@renderer/screens/clients/kit/ui'
import { EnquiryPicker } from '@renderer/screens/enquiries/EnquiryPicker'
import { FilePlaces, fromWords, offeredWords } from './messagesKit'
import type { AttachDialogState, Whom } from './useAttachDialog'

export function AttachDialogView(s: AttachDialogState): JSX.Element {
  const options: RadioCardOption<Whom>[] = [
    ...s.candidates.map((c) => ({ value: `${c.kind}-${c.id}` as Whom, label: c.name, description: `${c.kind === 'client' ? `Client ${c.code ?? ''}`.trim() : 'Open enquiry'}: ${offeredWords(c)}` })),
    { value: 'client', label: s.candidates.length > 0 ? 'Another client' : 'A client', description: 'Find them by name, code or reference' },
    { value: 'enquiry', label: s.candidates.some((c) => c.kind === 'enquiry') ? 'Another open enquiry' : 'An open enquiry', description: 'Someone who isn’t a client yet' }
  ]
  return (
    <FormDialog
      open
      onClose={s.onClose}
      title="Attach this message"
      description={`From ${fromWords(s.message)}. It goes into the client’s conversation, or onto the enquiry’s timeline.`}
      size="lg"
      what="attach messages"
      saveLabel="Attach"
      saving={s.saving}
      onSave={s.save}
      problem={s.problem}
    >
      <RadioCards label="Who it is from" value={s.whom} onChange={s.setWhom} options={options} columns={2} />
      {s.whom === 'client' && <ClientPicker label="Client" value={s.client} onChange={s.setClient} error={s.whomError} />}
      {s.whom === 'enquiry' && <EnquiryPicker label="Open enquiry" value={s.enquiry} onChange={s.setEnquiry} error={s.whomError} />}
      <FilePlaces files={s.message.files} places={s.places} setPlace={s.setPlace} withFolders={s.withFolders} />
      {s.remember !== null && <Checkbox checked={s.remember} onChange={s.setRemember} label="Remember this sender for the client" description="Their next message still waits here, with this client offered first." />}
    </FormDialog>
  )
}
