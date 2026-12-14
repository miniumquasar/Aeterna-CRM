/**
 * Licence: where the licence stands (the big validity date, the days left,
 * whose it is), the notices that apply now, entering a key, the keys
 * entered on this PC, what happens when a licence ends, how to buy or
 * renew, and this PC's machine code. Everyone sees it; partners and
 * managers enter keys. Reached from Settings → Licence, the licence banner,
 * a reminder and Go to…. Owned by the licence domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useLicenceScreen() holds
 * the licence, the keys on this PC and the machine code, and whether the
 * key box is offered; this draws LicenceScreenView with what it returns,
 * filling the key-box slot with KeyEntry while the hook offers it.
 */
import { KeyEntry } from '@renderer/components/licence/KeyEntry'
import type { ScreenProps } from '@renderer/navigation/routes'
import { LicenceScreenView } from './LicenceScreenView'
import { useLicenceScreen } from './useLicenceScreen'

export default function LicenceScreen(_props: ScreenProps): JSX.Element {
  const s = useLicenceScreen()
  return <LicenceScreenView {...s} keyEntry={s.keyBox && <KeyEntry development={s.keyBox.development} />} />
}
