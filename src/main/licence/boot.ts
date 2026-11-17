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
 * Trust: an installed copy trusts only public-keys.ts (written by the vendor
 * tool's trust-file); a copy run from source also trusts the development key.
 */
import { join } from 'node:path'
import type { Logger } from '../app/logger'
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
}

export const DATA_FOLDER_COPY = 'licence-state.json'
export const BESIDE_COPY = '.aeterna-crm-licence'
/** Where a run from source with AETERNA_DATA_DIR keeps the copies that normally live outside the data folder. */
export const ISOLATED_FOLDER = '.licence-isolated'

/** True when this run keeps every copy inside its own data folder (run from source, AETERNA_DATA_DIR set). */
export function isolatedRun(env: Pick<LicenceEnvironment, 'packaged' | 'dataDirOverridden'>): boolean {
  return !env.packaged && env.dataDirOverridden
}

/** The copies other than the database's, in the order they are read. */
export function licenceCopies(env: LicenceEnvironment): MarkerSink[] {
  const reg = env.reg ?? runRegExe
  const dataCopy = fileSink(join(env.dataRoot, DATA_FOLDER_COPY), 'data folder')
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
  const service = new LicenceService({
    db: o.db,
    sinks: licenceCopies(o.env),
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
