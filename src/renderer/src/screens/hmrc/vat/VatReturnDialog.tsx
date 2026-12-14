/**
 * The VAT return dialog (07 §30.3; C9.15): a thin container (CLAUDE.md,
 * State Separation) joining useVatReturn(), which holds every call and all
 * the state, to VatReturnView, which draws it. Opened from the client file's
 * VAT section with the client and, from a period row's Prepare VAT return…,
 * the period. Owned by the integrations domain.
 *
 *   {open && <VatReturnDialog clientId={clientId} obligationId={id} onClose={() => setOpen(false)} />}
 */
import { VatReturnView } from './VatReturnView'
import { useVatReturn, type UseVatReturnArgs } from './useVatReturn'

export function VatReturnDialog(props: UseVatReturnArgs): JSX.Element {
  return <VatReturnView {...useVatReturn(props)} />
}
