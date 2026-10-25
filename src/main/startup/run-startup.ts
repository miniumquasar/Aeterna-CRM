/**
 * Runs the start-up steps in their fixed order, logging each one. A step that
 * fails stops the run if it is critical; otherwise it is logged and start-up
 * carries on, so one broken background job never keeps the practice out.
 */
export interface StartupStep {
  /** Shown in the log and, if it fails, on screen. */
  name: string
  critical: boolean
  run: () => void | Promise<void>
}

export interface StartupReport {
  ok: boolean
  completed: string[]
  warnings: Array<{ step: string; error: string }>
  /** `thrown` is what the step threw, with its stack, for the problem report. */
  failed: { step: string; error: string; thrown: unknown } | null
}

export async function runStartup(
  steps: readonly StartupStep[],
  log: (line: string) => void,
  now: () => number = Date.now,
  /** Told each step as it begins, so a slow or failed start can say where it was. */
  beginning: (step: string) => void = () => undefined
): Promise<StartupReport> {
  const report: StartupReport = { ok: true, completed: [], warnings: [], failed: null }
  for (const [i, step] of steps.entries()) {
    const started = now()
    beginning(step.name)
    try {
      await step.run()
      report.completed.push(step.name)
      log(`[start ${i + 1}/${steps.length}] ${step.name} — done in ${now() - started} ms`)
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      if (step.critical) {
        report.ok = false
        report.failed = { step: step.name, error, thrown: err }
        log(`[start ${i + 1}/${steps.length}] ${step.name} — FAILED: ${error}`)
        return report
      }
      report.warnings.push({ step: step.name, error })
      log(`[start ${i + 1}/${steps.length}] ${step.name} — warning: ${error}`)
    }
  }
  return report
}
