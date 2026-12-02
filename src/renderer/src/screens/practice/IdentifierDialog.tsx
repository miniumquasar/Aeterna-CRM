/**
 * One reference, the practice's own or a client's: the kind (by category),
 * the value checked as it is typed with the catalogue's own rule for that
 * kind (a gentle note, never a refusal), who issued it, what it relates to,
 * the dates the kind asks for, whether it is still in use, and notes.
 * Owned by the references domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useIdentifierDialog() holds
 * the saves, Remove and the form, and IdentifierDialogView draws what it
 * returns.
 */
import { IdentifierDialogView } from './IdentifierDialogView'
import { useIdentifierDialog, type IdentifierDialogProps } from './useIdentifierDialog'

export type { IdentifierDialogProps } from './useIdentifierDialog'

export function IdentifierDialog(props: IdentifierDialogProps): JSX.Element {
  return <IdentifierDialogView {...useIdentifierDialog(props)} />
}
