/**
 * The start-up probe: how the release tamper check
 * (scripts/release/asar-tamper-check.mjs) asks a packaged copy whether its
 * own code runs, without the app ever reaching a data folder.
 *
 * Started with `--aeterna-startup-probe=<token>`, the app writes one line
 * holding the token to its standard output and stops, before start-up step 1:
 * no single-instance lock, no data folder, no database, no licence state and
 * no window. An installed copy answers it too, which is the point; it opens
 * no data folder and writes nothing while doing so. AETERNA_DATA_DIR is not
 * involved: an installed copy still ignores it (paths.ts).
 *
 * The line never holds the product's name. The tamper check edits the first
 * copy of the name in the main bundle, and an edited copy that does run (on
 * Linux, which has no integrity check) must answer in the same words.
 */
import { writeSync } from 'node:fs'

export const STARTUP_PROBE_SWITCH = '--aeterna-startup-probe'

/** The exit code of an answered probe, and of one whose value was not a token. */
export const STARTUP_PROBE_ANSWERED = 0
export const STARTUP_PROBE_REFUSED = 2

/** A token is 16 to 64 letters and digits, so nothing else is ever written back. */
const TOKEN = /^[A-Za-z0-9]{16,64}$/

/** True when the arguments hold the probe switch, whatever its value. */
export function startupProbeAsked(argv: readonly string[]): boolean {
  return argv.some((arg) => arg === STARTUP_PROBE_SWITCH || arg.startsWith(`${STARTUP_PROBE_SWITCH}=`))
}

/** The token the probe switch carries, or null when there is no switch or its value is not a token. */
export function startupProbeToken(argv: readonly string[]): string | null {
  const prefix = `${STARTUP_PROBE_SWITCH}=`
  const arg = argv.find((a) => a.startsWith(prefix))
  if (!arg) return null
  const token = arg.slice(prefix.length)
  return TOKEN.test(token) ? token : null
}

/** The one line the app answers a probe with. */
export function startupProbeLine(token: string): string {
  return `aeterna-startup-probe: ${token}`
}

/** Standard output, written at once: the app stops straight afterwards, so nothing may be left waiting to be sent. */
function writeToStdout(text: string): void {
  try {
    writeSync(1, text)
  } catch {
    // A windowed program opened without an output pipe has nowhere to write. console.log copes with
    // that where writeSync can't, and the app stops either way.
    console.log(text.trimEnd())
  }
}

export interface StartupProbeDeps {
  /** Stops the app with this exit code (Electron's `app.exit`). */
  exit: (code: number) => void
  argv?: readonly string[]
  write?: (text: string) => void
}

/**
 * Answers a start-up probe and stops the app. False when the app was not
 * started with the probe switch; true when it was, and then the caller must
 * start nothing. A switch whose value is not a token gets no answer, but the
 * app still stops rather than start up.
 */
export function answerStartupProbe(deps: StartupProbeDeps): boolean {
  const argv = deps.argv ?? process.argv
  if (!startupProbeAsked(argv)) return false
  const token = startupProbeToken(argv)
  if (token) {
    try {
      ;(deps.write ?? writeToStdout)(`${startupProbeLine(token)}\n`)
    } catch {
      // No answer could be written; the app stops all the same.
    }
  }
  deps.exit(token ? STARTUP_PROBE_ANSWERED : STARTUP_PROBE_REFUSED)
  return true
}
