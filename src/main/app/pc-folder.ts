/**
 * The PC folder (07 §56.2, OD-101): what belongs to this PC and this Windows
 * or Mac account, and never travels with the practice's data.
 *
 *   <appData>/AETERNA CRM/        the PC folder (in way 1 the data folder too)
 *     the pointer                 names the data root, as today (src/main/app/paths.ts)
 *     data-mode.json              the PC's way, where the root can't tell it (data-mode.ts)
 *     pc-identity.json            the PC's identity (P9.42)
 *
 * Later tasks add a network root's database key and audit key (07 §58.3) and
 * the record of the newest data this PC has accepted.
 *
 * An installed copy always uses `<appData>/AETERNA CRM`. A copy run from
 * source (tests and smoke runs) can move it, so that two processes on one
 * machine act as two PCs (07 §57.6):
 *
 *   AETERNA_PC_DIR set                 that folder
 *   else AETERNA_DATA_DIR set          <AETERNA_DATA_DIR>/.this-pc
 *   else                               <appData>/AETERNA CRM
 *
 * An installed copy ignores both variables, as it ignores AETERNA_DATA_DIR
 * for the data root, and says so in a warning line for the start-up log.
 *
 * `pcFolderFor` only works the path out: it makes no folder, and it reads and
 * writes no file. Nothing imports it yet; start-up step 2 will (P9.46).
 */
import { isAbsolute, join, resolve } from 'node:path'
import { DATA_FOLDER_NAME } from '@shared/product'
import { dataDirOverride } from './paths'

/** The PC folder's name inside AETERNA_DATA_DIR, in a copy run from source. */
export const THIS_PC_FOLDER = '.this-pc'

/** The warning for the start-up log when an installed copy finds AETERNA_PC_DIR set. */
export const PC_DIR_IGNORED_WARNING = 'AETERNA_PC_DIR is set but ignored: an installed copy always uses its own PC folder.'

export interface PcFolder {
  /** The PC folder's full path. It may not exist yet. */
  folder: string
  /** Lines for the start-up log: an override that is set but ignored. */
  warnings: string[]
}

/**
 * This PC's folder. `packaged` is true in an installed copy (installedCopy),
 * which ignores AETERNA_PC_DIR and AETERNA_DATA_DIR, and false when run from source.
 */
export function pcFolderFor(appData: string, env: Readonly<Record<string, string | undefined>>, packaged: boolean): PcFolder {
  const standard = join(appData, DATA_FOLDER_NAME)
  const pcDir = env.AETERNA_PC_DIR?.trim()
  if (packaged) return { folder: standard, warnings: pcDir ? [PC_DIR_IGNORED_WARNING] : [] }
  if (pcDir) return { folder: isAbsolute(pcDir) ? pcDir : resolve(pcDir), warnings: [] }
  const dataDir = dataDirOverride(env, false)
  return { folder: dataDir ? join(dataDir, THIS_PC_FOLDER) : standard, warnings: [] }
}
