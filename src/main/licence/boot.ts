/**
 * Putting the licence service together for this PC: where its copies live,
 * which signing keys it trusts, and this PC's identity. Electron-free, so
 * start-up's choices are tested; startup.ts passes in what Electron knows.
 *
 * Where the copies live (see store.ts):
 *   - the data folder:          <data folder>/licence-state.json
 *   - the database:             licence_state (migration 0201)
 *   - beside the data folder:   <appData>/.aeterna-crm-licence
 *   - outside every app folder: the registry on Windows, ~/Library/Application
 *                               Support/.uk.co.bitopi.aeternacrm on macOS,
 *                               ~/.config/.aeternacrm on Linux
 *
 * A copy run from source with AETERNA_DATA_DIR set (tests and smoke runs)
 * keeps the last two inside that data folder instead, so each run starts a
 * fresh trial and never touches the PC's own. An installed copy ignores
 * that: its copies outside the data folder are always in the real places,
 * so pointing AETERNA_DATA_DIR at a new folder can't restart the trial.
 *
 * A network folder several PCs share (way 2, 07 §56.6), with the
 * `networkFolders` switch on: the two copies in it, the data folder's file
 * and the database's row, are marked shared, so they carry licence keys
 * from PC to PC and are never checked against this PC's seal. Each PC's
 * trial and seal live in its own two copies, beside the data folder and
 * outside it. With the switch off, on a local root, and in an isolated run
 * (whose copies are all inside its own data folder), nothing is marked.
 *
 * Trust: an installed copy trusts only public-keys.ts (written by the vendor
 * tool's trust-file); a copy run from source also trusts the development key.
 */
import { join } from 'node:path'
import { SEVERAL_PCS } from '@shared/several-pcs'
import type { Logger } from '../app/logger'
import { dataRootKind, type DataRootKind } from '../app/paths'
import type { Db } from '../db/connection'
import { DEVELOPMENT_KEY_ID, DEVELOPMENT_PUBLIC_KEY } from './dev-key'
import { readMachineIdentity, type MachineIdentity } from './machine'
import { REVOKED, TRUSTED_KEYS } from './public-keys'
import { setLicenceService } from './runtime'
import { LicenceService } from './service'
import { fileSink, outsideCopy, runRegExe, type MarkerSink, type RegRunner } from './store'

export interface LicenceEnvironment {
  platform: NodeJS.Platform
  /** The person's home folder. */
  home: string
  /** The OS's application-data folder (where the default data folder lives). */
  appData: string
  /** The data folder in use. */
  dataRoot: string
  /** An installed copy (installedCopy); false when run from source. */
  packaged: boolean
  /** AETERNA_DATA_DIR is set: a test or smoke run. */
  dataDirOverridden: boolean
  reg?: RegRunner
  /**
   * The data folder's kind, as start-up worked it out (DataPaths.kind).
   * When not given, `dataRootKind(dataRoot)`'s; asked only with the switch on.
   */
  rootKind?: DataRootKind
  /** The `networkFolders` switch; `SEVERAL_PCS.networkFolders` (off until P9.59) when not given. */
  networkFolders?: boolean
}

export const DATA_FOLDER_COPY = 'licence-state.json'
export const BESIDE_COPY = '.aeterna-crm-licence'
/** Where a run from source with AETERNA_DATA_DIR keeps the copies that normally live outside the data folder. */
export const ISOLATED_FOLDER = '.licence-isolated'

/** True when this run keeps every copy inside its own data folder (run from source, AETERNA_DATA_DIR set). */
export function isolatedRun(env: Pick<LicenceEnvironment, 'packaged' | 'dataDirOverridden'>): boolean {
  return !env.packaged && env.dataDirOverridden
}

/**
 * True when the data folder's copy and the database's are shared (07 §56.6):
 * the switch is on, the root is a network folder, and this isn't an isolated
 * run. With the switch off the root's kind isn't worked out.
 */
export function sharesDataFolder(env: LicenceEnvironment): boolean {
  if (!(env.networkFolders ?? SEVERAL_PCS.networkFolders) || isolatedRun(env)) return false
  return (env.rootKind ?? dataRootKind(env.dataRoot, undefined, { networkFolders: true })) === 'network'
}

/** The copies other than the database's, in the order they are read; the data folder's is marked shared when `shared`. */
export function licenceCopies(env: LicenceEnvironment, shared: boolean = sharesDataFolder(env)): MarkerSink[] {
  const reg = env.reg ?? runRegExe
  const dataCopy = fileSink(join(env.dataRoot, DATA_FOLDER_COPY), 'data folder', { shared })
  if (isolatedRun(env)) {
    return [
      dataCopy,
      fileSink(join(env.dataRoot, ISOLATED_FOLDER, 'beside'), 'file beside the data folder'),
      fileSink(join(env.dataRoot, ISOLATED_FOLDER, 'outside'), 'outside')
    ]
  }
  return [dataCopy, fileSink(join(env.appData, BESIDE_COPY), 'file beside the data folder'), outsideCopy(env.platform, env.home, reg)]
}

/** The signing keys this copy trusts: public-keys.ts, plus the development key when run from source. */
export function trustedKeysFor(packaged: boolean, published: Readonly<Record<number, string>> = TRUSTED_KEYS): Record<number, string> {
  const trusted: Record<number, string> = {}
  for (const [id, key] of Object.entries(published)) if (Number(id) !== DEVELOPMENT_KEY_ID) trusted[Number(id)] = key
  if (!packaged) trusted[DEVELOPMENT_KEY_ID] = DEVELOPMENT_PUBLIC_KEY
  return trusted
}

export interface BootOptions {
  db: Db
  env: LicenceEnvironment
  log: Logger
  now?: () => Date
  machine?: MachineIdentity
  trustedKeys?: Readonly<Record<number, string>>
  revoked?: ReadonlySet<string>
}

/** Opens the licence service for this PC and makes it the one the gate asks. */
export function bootLicence(o: BootOptions): LicenceService {
  const machine = o.machine ?? readMachineIdentity(o.env.platform, { reg: o.env.reg })
  const shared = sharesDataFolder(o.env)
  const service = new LicenceService({
    db: o.db,
    sharedDatabase: shared,
    sinks: licenceCopies(o.env, shared),
    machine,
    trustedKeys: trustedKeysFor(o.env.packaged, o.trustedKeys),
    revoked: o.revoked ?? REVOKED,
    developmentKey: { id: DEVELOPMENT_KEY_ID, publicKey: DEVELOPMENT_PUBLIC_KEY },
    development: !o.env.packaged,
    now: o.now,
    log: o.log
  })
  setLicenceService(service)
  return service
}
