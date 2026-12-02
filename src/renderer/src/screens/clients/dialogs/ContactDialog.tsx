/**
 * Adding or changing one of the people at a client: their role, how to
 * reach them, whether they are the primary contact, and for a director or
 * PSC their Companies House personal code and identity verification.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useContactDialog() holds the
 * form, its checks, the save and the removal, and ContactDialogView draws
 * what it returns.
 */
import { ContactDialogView } from './ContactDialogView'
import { useContactDialog, type ContactDialogProps } from './useContactDialog'

export type { ContactDialogProps } from './useContactDialog'

export function ContactDialog(props: ContactDialogProps): JSX.Element {
  return <ContactDialogView {...useContactDialog(props)} />
}
