/**
 * The Enquiries list (block 11C; 02_AppFlow §11.4): everyone who has asked
 * about the practice's services and is not a client, a page at a time; a
 * member of staff sees their own. It is the Clients screen's second tab while
 * the `enquiries` switch is on. Owned by the intake domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useEnquiriesTab() holds the
 * query and the list's state; EnquiriesTabView draws what it returns; and Add
 * an enquiry is drawn here while it is open.
 */
import { EnquiriesTabView } from './EnquiriesTabView'
import { EnquiryDialog } from './EnquiryDialog'
import { useEnquiriesTab } from './useEnquiriesTab'

export default function EnquiriesTab(): JSX.Element {
  const t = useEnquiriesTab()
  return <EnquiriesTabView {...t} dialog={t.adding && <EnquiryDialog enquiry={null} onClose={t.closeAdding} />} />
}
