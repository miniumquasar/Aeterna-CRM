/**
 * The files in an enquiry's folder (block 11C; 02_AppFlow §11.27): what they
 * have sent, and what is kept about them, as plain files in the practice's
 * client folders. Shown only while client folders are on, and until the
 * enquiry is a client: the folder is the client's then. Owned by the intake
 * domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useEnquiryFiles() holds the
 * list and the actions, and EnquiryFilesView draws what it returns.
 */
import type { Enquiry } from '@shared/contracts/intake'
import { EnquiryFilesView } from './EnquiryFilesView'
import { useEnquiryFiles } from './useEnquiryFiles'

export function EnquiryFiles({ enquiry }: { enquiry: Enquiry }): JSX.Element {
  return <EnquiryFilesView {...useEnquiryFiles(enquiry)} />
}
