/**
 * Billing's numbering and defaults: the invoice and credit note prefixes
 * and next numbers (never below one already used), the usual days to pay
 * and the usual VAT rate. Managers and partners. Owned by the work domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useBillingSettingsDialog()
 * holds the opening, useBillingSettingsForm() the form and Save, and
 * BillingSettingsDialogView draws what they return. The form is drawn only
 * once the settings have come, so what was typed starts afresh each time it
 * opens.
 */
import type { BillingSettings } from '@shared/contracts/work'
import { BillingSettingsDialogView, BillingSettingsOpeningView } from './BillingSettingsDialogView'
import { useBillingSettingsDialog, useBillingSettingsForm } from './useBillingSettingsDialog'

export function BillingSettingsDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const s = useBillingSettingsDialog(onClose)
  if (s.status !== 'ready') return <BillingSettingsOpeningView {...s} />
  return <SettingsForm settings={s.settings} onClose={onClose} />
}

function SettingsForm({ settings, onClose }: { settings: BillingSettings; onClose: () => void }): JSX.Element {
  return <BillingSettingsDialogView {...useBillingSettingsForm(settings, onClose)} />
}
