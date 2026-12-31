/**
 * The message that is open in the review list (block 11C; 08 §6, 02_AppFlow
 * §11.5): read whole, with its files, and the four things to do with it.
 * Keyed by the message, so nothing of one stays for the next. Owned by the
 * messages domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useHeldMessage() holds the
 * calls; HeldMessageView draws what it returns, with New enquiry or Attach
 * beside it while one is open, so that it stays whatever becomes of the view.
 */
import { AttachDialog } from './AttachDialog'
import { HeldMessageView } from './HeldMessageView'
import { NewEnquiryDialog } from './NewEnquiryDialog'
import { useHeldMessage } from './useHeldMessage'
import type { DealtWith } from './useReviewTab'

export function HeldMessage({ id, dealtWith }: { id: number; dealtWith: (what: DealtWith) => void }): JSX.Element {
  const m = useHeldMessage(id, dealtWith)
  const { about, done, closeDialog } = m
  return (
    <>
      <HeldMessageView {...m} />
      {about && m.asked === 'enquiry' && <NewEnquiryDialog message={about} done={done} attachTo={m.attachTo} onClose={closeDialog} />}
      {about && m.asked === 'attach' && <AttachDialog message={about} candidates={m.candidates} chosen={m.chosen} done={done} onClose={closeDialog} />}
    </>
  )
}
