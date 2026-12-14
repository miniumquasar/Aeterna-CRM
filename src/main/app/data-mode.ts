/**
 * The PC's way of keeping the practice's data (07 §55, §57.2; OD-100, OD-101).
 *
 *   Way  Mode            Where it comes from
 *   1    this-pc         derived: no data-mode.json, and a root that is not a network folder
 *   2    network-folder  derived: no data-mode.json, and a network root (`dataRootKind`)
 *   3    cloud-folder    data-mode.json, `{ version: 1, mode: 'cloud-folder', … }`
 *   4    client          data-mode.json, `{ version: 1, mode: 'client', … }`
 *   4    host            data-mode.json, `{ version: 1, mode: 'host', … }`
 *
 * `data-mode.json` lives in the PC folder (src/main/app/pc-folder.ts) and
 * names the way only where the root can't tell it. The pointer stays version
 * 1, names the root as today, and is never read or rewritten here; an older
 * build simply doesn't read this file. A way-1 or way-2 PC has no file, and
 * nothing here writes one.
 *
 * The file's other fields (the shared folder's path, the paired host) belong
 * to the tasks that use them and are ignored here, with one exception: a
 * build that writes the file records its own version in `appVersion`, so
 * that an older build can name the version to install.
 *
 *   What `readDataMode` finds                              Answer  Reason
 *   No file                                                ready   (derived)
 *   `{ version: 1, mode }` with a mode above               ready   (file)
 *   Another version or mode                                stop    newer-version
 *   Text that isn't JSON                                   stop    not-json
 *   A file that can't be read (not "no file")              stop    unreadable
 *   `client` or `host` with a network root                 stop    needs-local-root
 *
 * A stop leaves the file exactly as it was; start-up shows the message and
 * quits. The way back on one PC is to rename the file (`ADMIN-GUIDE.md`).
 *
 * In a copy run from source, AETERNA_DATA_MODE stands in for the file (tests
 * and smoke runs, 07 §57.6): it takes the file's three modes, is judged as the
 * file would be, and the file is not read. A value that is not one of them
 * stops (`unknown-override`). An installed copy ignores the variable and says
 * so in a warning line for the start-up log.
 *
 * Only start-up may read the way: `src/main/index.ts` and
 * `src/main/startup/**` are the only importers allowed, which
 * tests/main/app/data-mode.test.ts pins. Start-up's one reading of the
 * facts (`src/main/startup/mode.ts`, P9.48) takes its types and the words of
 * the newer-version stop from here; nothing calls `readDataMode` yet.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PRODUCT_NAME } from '@shared/product'
import type { DataRootKind } from './paths'

export const DATA_MODE_FILE = 'data-mode.json'

/** The modes `data-mode.json` (and AETERNA_DATA_MODE, from source) may name. */
export const FILE_MODES = ['cloud-folder', 'client', 'host'] as const
export type FileMode = (typeof FILE_MODES)[number]

/** The PC's way by name: two derived from the root, three named by the file. */
export type DataMode = 'this-pc' | 'network-folder' | FileMode

export type DataWay = 1 | 2 | 3 | 4

const WAY: Readonly<Record<DataMode, DataWay>> = { 'this-pc': 1, 'network-folder': 2, 'cloud-folder': 3, client: 4, host: 4 }

export type DataModeSource = 'derived' | 'file' | 'override'

export type DataModeStopReason = 'newer-version' | 'not-json' | 'unreadable' | 'needs-local-root' | 'unknown-override'

export type DataModeReading =
  | {
      state: 'ready'
      way: DataWay
      mode: DataMode
      /** `derived` from the root's kind, read from the `file`, or the source-only `override`. */
      source: DataModeSource
      /** The data-mode file's path, whether or not it exists. */
      file: string
      /** Lines for the start-up log: an override that is set but ignored. */
      warnings: string[]
    }
  | {
      state: 'stop'
      reason: DataModeStopReason
      /** What the person is shown before start-up quits. */
      message: string
      file: string
      warnings: string[]
    }

/** The warning for the start-up log when an installed copy finds AETERNA_DATA_MODE set. */
export const DATA_MODE_IGNORED_WARNING = 'AETERNA_DATA_MODE is set but ignored: an installed copy always reads its way from its own PC folder.'

/** The first sentence of the stop for a file from a newer version (07 §57.2). */
export const NEWER_VERSION_STOP = `This PC was set up by a newer version of ${PRODUCT_NAME}.`

const NETWORK_ROOT_STOP: Readonly<Record<'client' | 'host', string>> = {
  host: "This PC is set up as the practice's host, but its data folder is a shared network folder. The host keeps the practice's data on its own disk.",
  client:
    "This PC is set up to use the practice's host, but its data folder is a shared network folder. A PC that uses the host keeps no data of its own."
}

/** A version as `appVersion` gives it (`5.2.0`, `6.0.0-beta.1`); anything else is not repeated to the person. */
const APP_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

export function dataModeFile(pcFolder: string): string {
  return join(pcFolder, DATA_MODE_FILE)
}

function isFileMode(value: unknown): value is FileMode {
  return typeof value === 'string' && (FILE_MODES as readonly string[]).includes(value)
}

/**
 * The stop for a file from a newer version (07 §57.2): the first sentence,
 * then the version to install when `appVersion` is a version, or "Install
 * the newest version." when it isn't or there is none.
 */
export function newerVersionMessage(appVersion: unknown): string {
  const version = typeof appVersion === 'string' ? appVersion.trim() : ''
  return `${NEWER_VERSION_STOP} ${APP_VERSION.test(version) ? `Install version ${version} or later.` : 'Install the newest version.'}`
}

/**
 * This PC's way. `rootKind` is the data root's (`dataRootKind`); `packaged`
 * is true in an installed copy (installedCopy), which ignores
 * AETERNA_DATA_MODE, and false when run from source. Reads at most the one
 * file; writes nothing.
 */
export function readDataMode(
  pcFolder: string,
  rootKind: DataRootKind,
  env: Readonly<Record<string, string | undefined>>,
  packaged: boolean
): DataModeReading {
  const file = dataModeFile(pcFolder)
  const warnings: string[] = []
  const stop = (reason: DataModeStopReason, message: string): DataModeReading => ({ state: 'stop', reason, message, file, warnings })
  const ready = (mode: DataMode, source: DataModeSource): DataModeReading => {
    if ((mode === 'client' || mode === 'host') && rootKind === 'network') return stop('needs-local-root', NETWORK_ROOT_STOP[mode])
    return { state: 'ready', way: WAY[mode], mode, source, file, warnings }
  }

  const override = env.AETERNA_DATA_MODE?.trim()
  if (override && packaged) warnings.push(DATA_MODE_IGNORED_WARNING)
  if (override && !packaged) {
    if (!isFileMode(override)) return stop('unknown-override', `AETERNA_DATA_MODE is "${override}", which is not one of: ${FILE_MODES.join(', ')}.`)
    return ready(override, 'override')
  }

  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return ready(rootKind === 'network' ? 'network-folder' : 'this-pc', 'derived')
    return stop('unreadable', `${file} could not be read: ${(err as Error).message}`)
  }

  let value: unknown
  try {
    // A byte-order mark, as Notepad may save one, is not part of the JSON.
    value = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return stop('not-json', `${file} could not be read: it is not valid JSON.`)
  }
  const fields = value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  if (!fields || fields.version !== 1 || !isFileMode(fields.mode)) return stop('newer-version', newerVersionMessage(fields?.appVersion))
  return ready(fields.mode, 'file')
}
