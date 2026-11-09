/**
 * Settings → HMRC (section `hmrc`, managers and partners; 07 §30.1): the
 * connection to HMRC for the practice's agent services account, then its
 * Diagnostics and its API log, in §30.1's order. A thin container (CLAUDE.md,
 * State Separation): it keeps no state of its own; the state and actions are
 * useHmrcSettings()'s, useHmrcDiagnostics()'s and useHmrcApiLog()'s, and the
 * drawing is HmrcSettingsView's, DiagnosticsView's and ApiLogView's. Owned by
 * the integrations domain.
 */
import { ApiLogView } from '@renderer/screens/hmrc/settings/ApiLogView'
import { DiagnosticsView } from '@renderer/screens/hmrc/settings/DiagnosticsView'
import { HmrcSettingsView } from '@renderer/screens/hmrc/settings/HmrcSettingsView'
import { useHmrcApiLog, useHmrcDiagnostics } from '@renderer/screens/hmrc/settings/useHmrcDiagnostics'
import { useHmrcSettings } from '@renderer/screens/hmrc/settings/useHmrcSettings'

export default function HmrcSection(): JSX.Element {
  const settings = useHmrcSettings()
  const diagnostics = useHmrcDiagnostics()
  const apiLog = useHmrcApiLog()
  return (
    <div className="flex flex-col gap-8">
      <HmrcSettingsView {...settings} />
      <DiagnosticsView {...diagnostics} />
      <ApiLogView {...apiLog} />
    </div>
  )
}
