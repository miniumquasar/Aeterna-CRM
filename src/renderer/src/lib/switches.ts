/**
 * The Phase 11 switches as the page reads them (block 11B, 08 §5).
 *
 * In the app the main process tells the page's process which switches are on
 * when it makes the window, and the bridge hands them on as `info.switches`
 * (src/preload/index.ts). So the page's registries show a block's screens
 * exactly when the main process serves them, also in a copy run from source
 * that turned a switch on for itself (AETERNA_CLIENT_FOLDERS=1,
 * AETERNA_ENQUIRIES=1, AETERNA_MAILBOXES=1, AETERNA_GROUP_REMINDERS=1,
 * AETERNA_ONBOARDING=1, AETERNA_LETTERS=1 or AETERNA_MICROSOFT_MAILBOXES=1,
 * src/main/files/switch.ts).
 *
 * Where no bridge tells them (the browser preview, a test's stand-in bridge)
 * the constants stand, with one exception: under Node, where there is no
 * window at all, the same variables turn their switches on, so that the
 * smoke test's own import of the registries (e2e/smoke.mjs) agrees with the
 * app it drives. A page never reads the environment.
 *
 * This decides what the page shows and nothing else: every channel of a
 * block whose switch is off is refused in the main process, whatever a page
 * was told. Nothing here runs when the module is loaded.
 */
import { FILES_AND_MESSAGES, SWITCH_NAMES, SWITCH_OVERRIDES, type FilesAndMessagesSwitches } from '@shared/files-and-messages'
import { appInfo } from './api'

/** Node's environment, when this module runs under Node; undefined in a page. */
function nodeEnvironment(): Readonly<Record<string, string | undefined>> | undefined {
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
}

/** The switches the page goes by. */
export function currentSwitches(): FilesAndMessagesSwitches {
  const told = appInfo().switches
  if (told) return told
  if (typeof window !== 'undefined') return FILES_AND_MESSAGES
  const env = nodeEnvironment()
  const turnedOn = SWITCH_NAMES.filter((name) => env?.[SWITCH_OVERRIDES[name]]?.trim() === '1')
  if (turnedOn.length === 0) return FILES_AND_MESSAGES
  return Object.freeze({ ...FILES_AND_MESSAGES, ...Object.fromEntries(turnedOn.map((name) => [name, true])) })
}
