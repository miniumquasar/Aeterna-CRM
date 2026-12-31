/**
 * The enquiries' picker's search and state (block 11C): the client picker's
 * own (screens/clients/kit), with the open enquiries searched instead. Owned
 * by the intake domain.
 */
import type { EnquiryListItem } from '@shared/contracts/intake'
import { useApiQuery } from '@renderer/lib/api'
import { usePicker, type PickerSearch } from '@renderer/screens/clients/kit/useClientKitFields'

export interface ChosenEnquiry {
  id: number
  name: string
}

/** As many as the client picker shows. */
const SHOWN = 6
const asRow = (e: EnquiryListItem): ReturnType<PickerSearch>['rows'][number] => ({ id: e.id, name: e.name, code: '', matchedOn: e.contactName ?? e.wants, noLonger: null })

const useEnquirySearch: PickerSearch = (query, wanted) => {
  const found = useApiQuery('enquiries.list', { status: 'open', text: query, page: 1 }, { enabled: wanted })
  return { rows: found.data?.rows.slice(0, SHOWN).map(asRow) ?? [], searching: found.isFetching && !found.data }
}

/** The box's state: an enquiry has no code to show, so it is given none. */
export function useEnquiryPicker(value: ChosenEnquiry | null, onChange: (enquiry: ChosenEnquiry | null) => void) {
  const shown = value && { ...value, code: '' }
  return { value: shown, ...usePicker(shown, (chosen) => onChange(chosen && { id: chosen.id, name: chosen.name }), useEnquirySearch) }
}
