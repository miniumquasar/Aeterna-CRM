/**
 * The review list (block 11C; 08 §6, 02_AppFlow §11.5): the messages from
 * people the app can't place, by email and by WhatsApp, held encrypted until
 * somebody makes an enquiry of one, attaches it, blocks its sender or
 * dismisses it. It is a tab of Communications for managers and partners while
 * the `enquiries` switch is on. Owned by the messages domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useReviewTab() holds the
 * query and the list's state; ReviewTabView draws what it returns, with the
 * message that is open beside the list, and Add a message while it is open.
 */
import { AddMessageDialog } from './AddMessageDialog'
import { HeldMessage } from './HeldMessage'
import { ReviewTabView } from './ReviewTabView'
import { useReviewTab } from './useReviewTab'

export default function ReviewTab(): JSX.Element {
  const t = useReviewTab()
  const { openId } = t
  return (
    <ReviewTabView
      {...t}
      message={openId !== null && <HeldMessage key={openId} id={openId} dealtWith={(what) => t.dealtWith(openId, what)} />}
      dialog={t.adding && <AddMessageDialog added={t.added} onClose={t.closeAdding} />}
    />
  )
}
