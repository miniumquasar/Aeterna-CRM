/**
 * Settings → HMRC (section `hmrc`, managers and partners; 07 §30.1): the
 * connection to HMRC for the practice's agent services account. A thin
 * container (CLAUDE.md, State Separation): the state and actions are
 * useHmrcSettings()'s and the drawing is HmrcSettingsView's. Owned by the
 * integrations domain.
 */
import { HmrcSettingsView } from '@renderer/screens/hmrc/settings/HmrcSettingsView'
import { useHmrcSettings } from '@renderer/screens/hmrc/settings/useHmrcSettings'

export default function HmrcSection(): JSX.Element {
  return <HmrcSettingsView {...useHmrcSettings()} />
}
