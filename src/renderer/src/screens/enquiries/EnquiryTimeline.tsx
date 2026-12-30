/**
 * An enquiry's timeline (block 11C; 02_AppFlow §11.27): the messages, calls,
 * meetings and notes there have been with them, and the enquiry's own steps,
 * the newest first. While the enquiry is open a person can add to it, and
 * change what they logged. Owned by the intake domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useEnquiryTimeline() holds the
 * entries and the actions; EnquiryTimelineView draws what it returns; and the
 * dialog to log or change an entry is drawn here while it is open.
 */
import type { Enquiry } from '@shared/contracts/intake'
import { EnquiryTimelineView } from './EnquiryTimelineView'
import { EntryDialog } from './EntryDialog'
import { useEnquiryTimeline } from './useEnquiryTimeline'

export function EnquiryTimeline({ enquiry }: { enquiry: Enquiry }): JSX.Element {
  const t = useEnquiryTimeline(enquiry)
  return <EnquiryTimelineView {...t} dialog={t.logging && <EntryDialog enquiryId={enquiry.id} kind={t.logging.kind} entry={t.logging.entry} onClose={t.closeLogging} />} />
}
