/**
 * One enquiry (block 11C; 02_AppFlow §11.27): someone who has asked about the
 * practice's services and is not a client. Its details, how far it has got
 * and whose it is. One that isn't there, or isn't the person's, says so
 * calmly. Shown only while the `enquiries` switch is on. Owned by the intake
 * domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useEnquiryScreen() holds the
 * enquiry and the actions, and EnquiryScreenView draws what it returns.
 */
import type { ScreenProps } from '@renderer/navigation/routes'
import { EnquiryScreenView } from './EnquiryScreenView'
import { useEnquiryScreen } from './useEnquiryScreen'

export default function EnquiryScreen({ params }: ScreenProps): JSX.Element {
  return <EnquiryScreenView {...useEnquiryScreen(params)} />
}
