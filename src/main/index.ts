/**
 * AETERNA CRM — main process entry: the problem guard first, then the app.
 *
 * Only Electron, Node and the problem-report modules load here. The rest of
 * the app (app.ts, and everything it brings in) loads after, so if part of it
 * can't load — a damaged installation, a part built for a different kind of
 * computer — the person still sees what went wrong, and can email a detailed
 * report to debug support, instead of the app silently not opening.
 */
import { app } from 'electron'
import { writeSync } from 'node:fs'
import { installProblemGuard, launchFailed } from './system/problems'

// Packaging check (scripts/asar-tamper-check.mjs): show that the app's own code ran,
// then stop at once — before any data folder, database or window is touched.
if (process.env.AETERNA_CHECK_APP_STARTS === '1') {
  writeSync(1, 'AETERNA-APP-CODE-RAN\n')
  process.exit(0)
}

// British English, whatever language the computer is set to: date boxes read
// day/month/year, as the practice writes dates. (Many UK computers run in US English.)
app.commandLine.appendSwitch('lang', 'en-GB')

installProblemGuard()

import('./app').catch((err: unknown) => launchFailed('Loading AETERNA CRM', err))
