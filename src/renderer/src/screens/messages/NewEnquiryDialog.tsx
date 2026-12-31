/**
 * Making a new enquiry of a held message (block 11C; 02_AppFlow §13.13): the
 * enquiry form filled in from the message, so that it can be accepted as it
 * stands, and where each of its files goes. Somebody the practice may know
 * already can be attached to instead. Owned by the messages domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useNewEnquiryDialog() and
 * useEnquiryDialog() hold the calls; the enquiry form's own view and
 * FilePlaces draw what they return.
 */
import { Link2 } from 'lucide-react'
import type { HeldMessageDetail } from '@shared/contracts/messages'
import type { EnquiryMatch } from '@shared/contracts/intake'
import { EnquiryDialogView } from '@renderer/screens/enquiries/EnquiryDialogView'
import { useEnquiryDialog } from '@renderer/screens/enquiries/useEnquiryDialog'
import { FilePlaces } from './messagesKit'
import { useNewEnquiryDialog } from './useNewEnquiryDialog'

const WORDS = { title: 'New enquiry from this message', description: 'The message goes onto the enquiry’s timeline. Check what is filled in, and change what isn’t right.', save: 'Make the enquiry' }
const ATTACH = { label: 'Attach instead', icon: Link2, of: (name: string) => `Attach instead to ${name}` }

export interface NewEnquiryDialogProps {
  message: HeldMessageDetail
  /** It is an enquiry now. */
  done: () => void
  /** The person would rather attach it to somebody it may be from. */
  attachTo: (match: EnquiryMatch) => void
  onClose: () => void
}

export function NewEnquiryDialog({ message, done, attachTo, onClose }: NewEnquiryDialogProps): JSX.Element {
  const { startWith, saveWith, ...files } = useNewEnquiryDialog(message, done)
  const form = useEnquiryDialog({ enquiry: null, startWith, saveWith, onClose })
  return <EnquiryDialogView {...form} openMatch={attachTo} words={WORDS} matchAction={ATTACH} extra={<FilePlaces files={message.files} {...files} />} />
}
