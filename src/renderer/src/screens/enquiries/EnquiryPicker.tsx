/**
 * Finds an open enquiry by its name, who to speak to, an address, a number or
 * what they want (block 11C): the client picker's own box
 * (screens/clients/kit), with the enquiries' search (useEnquiryPicker.ts).
 * ↑ ↓ move through the results, Enter chooses. Owned by the intake domain.
 */
import { ClientPickerView } from '@renderer/screens/clients/kit/ClientKitFieldsView'
import { useEnquiryPicker, type ChosenEnquiry } from './useEnquiryPicker'

export type { ChosenEnquiry }

export function EnquiryPicker({ label, value, onChange, error }: { label: string; value: ChosenEnquiry | null; onChange: (enquiry: ChosenEnquiry | null) => void; error?: string | null }): JSX.Element {
  const picker = useEnquiryPicker(value, onChange)
  return <ClientPickerView label={label} error={error} {...picker} hint="Type a name, a contact, an email address or a number" noMatch={(query) => `No open enquiry matches “${query}”.`} />
}
