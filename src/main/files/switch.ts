/**
 * The Phase 11 switches as the main process reads them (block 11B, 08 §5).
 *
 * The switches are constants (src/shared/files-and-messages.ts), off until
 * each stage's own switch-on task. Two things can stand in for them:
 *
 *   - A copy run from source can turn client folders on for itself with
 *     AETERNA_CLIENT_FOLDERS=1, for tests, the smoke test and the flows, as
 *     AETERNA_ROOT_KIND forces a kind of data root (src/main/app/paths.ts).
 *     An installed copy ignores the variable and says so once in the log.
 *   - A test sets them with setFilesSwitches(), as it sets a platform
 *     stand-in, and puts them back with setFilesSwitches(null).
 *
 * Every channel of the files domain starts with requireClientFolders(), so
 * while the switch is off the domain answers `unavailable` and looks at
 * nothing. Owned by the files domain.
 */
import { CLIENT_FOLDERS_OVERRIDE, FILES_AND_MESSAGES, type FilesAndMessagesSwitches } from '@shared/files-and-messages'
import { log } from '../app/logger'
import { runtimeInfo } from '../app/runtime'
import { UserFacingError } from '../ipc/errors'

/** The source-only override that turns client folders on for one run; named in src/shared/files-and-messages.ts. */
export { CLIENT_FOLDERS_OVERRIDE }

/** The warning logged when an installed copy finds AETERNA_CLIENT_FOLDERS set. */
export const CLIENT_FOLDERS_IGNORED_WARNING = 'AETERNA_CLIENT_FOLDERS is set but ignored: an installed copy keeps client folders switched as it was built.'

/** What a channel of the files domain answers while the switch is off. */
export const CLIENT_FOLDERS_OFF = 'Client folders aren’t switched on in this version of AETERNA CRM.'

export interface SwitchReading {
  switches: FilesAndMessagesSwitches
  /** Lines for the log: an override that is set but ignored, or not understood. */
  warnings: string[]
}

/**
 * The switches for a copy with this environment. `packaged` is true in an
 * installed copy, which ignores the variable; from source, `1` turns client
 * folders on and any other value is ignored with a warning.
 */
export function switchesFor(env: Readonly<Record<string, string | undefined>>, packaged: boolean, built: FilesAndMessagesSwitches = FILES_AND_MESSAGES): SwitchReading {
  const value = env[CLIENT_FOLDERS_OVERRIDE]?.trim()
  if (!value) return { switches: built, warnings: [] }
  if (packaged) return { switches: built, warnings: [CLIENT_FOLDERS_IGNORED_WARNING] }
  if (value === '1') return { switches: Object.freeze({ ...built, clientFolders: true }), warnings: [] }
  return { switches: built, warnings: [`${CLIENT_FOLDERS_OVERRIDE} is "${value}", which is not 1, so it is ignored.`] }
}

/** A test's stand-in, or null. */
let standIn: FilesAndMessagesSwitches | null = null
/** This run's reading of the environment, made once. */
let reading: SwitchReading | null = null

/** The switches the files domain goes by in this run. */
export function filesSwitches(): FilesAndMessagesSwitches {
  if (standIn) return standIn
  if (!reading) {
    reading = switchesFor(process.env, runtimeInfo().packaged)
    for (const warning of reading.warnings) log().warn(warning)
  }
  return reading.switches
}

/** Sets the switches (tests), one not named as it is built; null goes back to the constants and the environment, read again. */
export function setFilesSwitches(next: Partial<FilesAndMessagesSwitches> | null): void {
  standIn = next && Object.freeze({ ...FILES_AND_MESSAGES, ...next })
  reading = null
}

/** Refuses, as `unavailable`, while client folders are switched off. */
export function requireClientFolders(switches: Pick<FilesAndMessagesSwitches, 'clientFolders'> = filesSwitches()): void {
  if (!switches.clientFolders) throw new UserFacingError('unavailable', CLIENT_FOLDERS_OFF)
}
