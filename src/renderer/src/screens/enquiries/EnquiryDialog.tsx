/**
 * Adding an enquiry, or changing one (block 11C; 02_AppFlow §13.13): a name
 * is all it needs, and the rest is filled in as it is learnt. It says when
 * this may be someone the practice knows already, and never refuses for it.
 * Owned by the intake domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useEnquiryDialog() holds the
 * form and the calls, and EnquiryDialogView draws what it returns.
 */
import { EnquiryDialogView } from './EnquiryDialogView'
import { useEnquiryDialog, type EnquiryDialogProps } from './useEnquiryDialog'

export function EnquiryDialog(props: EnquiryDialogProps): JSX.Element {
  return <EnquiryDialogView {...useEnquiryDialog(props)} />
}
