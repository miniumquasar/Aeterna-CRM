/**
 * The message that is open in the review list (block 11C; 08 §6, 02_AppFlow
 * §11.5): read whole, with its files, and the four things to do with it.
 * Keyed by the message, so nothing of one stays for the next. Owned by the
 * messages domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useHeldMessage() holds the
 * calls; HeldMessageView draws what it returns.
 */
import { HeldMessageView } from './HeldMessageView'
import { useHeldMessage } from './useHeldMessage'
import type { DealtWith } from './useReviewTab'

export function HeldMessage({ id, dealtWith }: { id: number; dealtWith: (what: DealtWith) => void }): JSX.Element {
  return <HeldMessageView {...useHeldMessage(id, dealtWith)} />
}
