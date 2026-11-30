/**
 * Form fields the client screens share: a reference box that checks as you
 * type (a gentle note, never a refusal), a sealed value's box, the year end,
 * a person picker and a client picker. Owned by the clients domain.
 *
 * The drawn fields are in ClientKitFieldsView.tsx and the client picker's
 * search in useClientKitFields.ts; the fields are re-exported here, so
 * importers do not change. ClientPicker keeps its name and props: it takes
 * its state from the hook and draws its view.
 */
import { ClientPickerView } from './ClientKitFieldsView'
import { useClientPicker } from './useClientKitFields'

export { KEPT_ON_SAVE, PersonSelect, ReferenceField, SealedField, YearEndField, referenceAdvice } from './ClientKitFieldsView'
export type { ReferenceFieldProps } from './ClientKitFieldsView'

/**
 * Finds another client by name, code, other name or reference (the same
 * search as Go to…). ↑ ↓ move through the results, Enter chooses.
 */
export function ClientPicker({
  label,
  value,
  onChange,
  excludeId,
  error
}: {
  label: string
  value: { id: number; name: string; code: string } | null
  onChange: (client: { id: number; name: string; code: string } | null) => void
  excludeId?: number
  error?: string | null
}): JSX.Element {
  const picker = useClientPicker(value, onChange, excludeId)
  return <ClientPickerView label={label} value={value} error={error} {...picker} />
}
