/**
 * Entering a licence key: a box to paste it into (Paste key reads it off the
 * clipboard, even out of a whole email), a check as it is typed of its
 * characters and length, then Check key, which shows who the key names and
 * the days it covers before anything changes, then Enter key. Every refusal
 * is a sentence under the box: the wrong format, not signed by Bitopi,
 * withdrawn, its days already over, made for another PC.
 *
 * Used by the Licence screen, Settings → Licence and the setup wizard. Only
 * partners and managers see it (the screens say who can enter keys).
 *
 * The container (03_UI_Spec §7.1): useKeyEntry() holds the box, the checked
 * key, the refusals, the focus and the three channels; this draws
 * KeyEntryView with what the hook returns.
 */
import { KeyEntryView } from './KeyEntryView'
import { useKeyEntry, type KeyEntryProps } from './useKeyEntry'

export type { KeyEntryProps } from './useKeyEntry'

export function KeyEntry(props: KeyEntryProps): JSX.Element {
  return <KeyEntryView {...useKeyEntry(props)} />
}
