/**
 * Settings → HMRC (section `hmrc`, managers and partners; 07 §30.1): the
 * connection to HMRC for the practice's agent services account, then *Sync*
 * (shadow mode, **HMRC may update deadlines**, *What HMRC would change* and
 * *Held changes*), then *Coverage* (the last look's reconciliation report and
 * the coverage tile), then its Diagnostics, its API log and, last, the Sandbox
 * tools, in §30.1's order. A thin container (CLAUDE.md, State Separation): it
 * keeps no state of its own; the state and actions are useHmrcSettings()'s,
 * useHmrcShadow()'s, useHmrcReport()'s, useHmrcDiagnostics()'s,
 * useHmrcApiLog()'s and useSandboxTools()'s, and the drawing is
 * HmrcSettingsView's, ShadowView's, ReportView's, DiagnosticsView's,
 * ApiLogView's and SandboxToolsView's. A partner's decisions (the sign-off,
 * the feed, the pilot, held changes) and a manager's read-only view are the
 * shadow hook's; the section adds none. Owned by the integrations domain.
 *
 * Whether this copy runs from source is the main process's answer (the
 * settings' `development`, false in an installed copy (installedCopy) and
 * true when run from source), the same one that decides
 * whether the `hmrcSandbox.*` channels exist, so a built copy run from source
 * (`npm run smoke`) shows the tools and an installed one doesn't. Until the
 * settings are read the tools are hidden and call nothing. The partner and
 * sandbox rules are the hook's (07 §26.5, §30.7); the section adds none.
 */
import { SandboxToolsView } from '@renderer/screens/hmrc/sandbox/SandboxToolsView'
import { useSandboxTools } from '@renderer/screens/hmrc/sandbox/useSandboxTools'
import { ApiLogView } from '@renderer/screens/hmrc/settings/ApiLogView'
import { DiagnosticsView } from '@renderer/screens/hmrc/settings/DiagnosticsView'
import { HmrcSettingsView } from '@renderer/screens/hmrc/settings/HmrcSettingsView'
import { ReportView } from '@renderer/screens/hmrc/settings/ReportView'
import { ShadowView } from '@renderer/screens/hmrc/settings/ShadowView'
import { useHmrcApiLog, useHmrcDiagnostics } from '@renderer/screens/hmrc/settings/useHmrcDiagnostics'
import { useHmrcReport } from '@renderer/screens/hmrc/settings/useHmrcReport'
import { useHmrcSettings } from '@renderer/screens/hmrc/settings/useHmrcSettings'
import { useHmrcShadow } from '@renderer/screens/hmrc/settings/useHmrcShadow'

export default function HmrcSection(): JSX.Element {
  const settings = useHmrcSettings()
  const shadow = useHmrcShadow()
  const report = useHmrcReport()
  const diagnostics = useHmrcDiagnostics()
  const apiLog = useHmrcApiLog()
  const sandboxTools = useSandboxTools(settings.state === 'ready' && settings.settings.development)
  return (
    <div className="flex flex-col gap-8">
      <HmrcSettingsView {...settings} />
      <ShadowView {...shadow} />
      <ReportView {...report} />
      <DiagnosticsView {...diagnostics} />
      <ApiLogView {...apiLog} />
      <SandboxToolsView {...sandboxTools} />
    </div>
  )
}
