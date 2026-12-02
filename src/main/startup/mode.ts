/**
 * Start-up's choices, made in one place (07 §57.3; OD-101).
 *
 * `startupChoices(facts)` is a pure function from what start-up has found to
 * what it then does at four of its steps (src/main/index.ts). It reads no
 * file and asks nothing: the caller passes every fact as a plain value.
 *
 *   Facts                 From
 *   the data root         resolveDataRoot: AETERNA_DATA_DIR from source (`override`),
 *                         the pointer (`pointer`) or the standard folder (`default`)
 *   the root's kind       dataRootKind: `local` or `network`
 *   the data-mode reading this PC's way, as src/main/app/data-mode.ts reads it, or none
 *   the switches          SeveralPcsSwitches; `networkFolders` decides here
 *   keep-open             whether that escape file is in the data folder (§53.11)
 *
 *   Step  Choice      What it decides
 *   2     dataFolder  today's lease or the strict one (07 §58.2), and whether
 *                     this PC's folder and its identity are needed
 *   3     database    whether a database is opened at all, and its journal
 *   6     handlers    which entry installIpc gets, and its gates in their order
 *   9     jobs        whether the background jobs start here
 *
 * The choices, by the switch and the root's kind:
 *
 *   networkFolders  Root     Lease   PC folder, identity  Journal                   Gates (with keep-open)
 *   off             local    today   not needed           WAL                       closed (none)
 *   off             network  today   not needed           DELETE, synchronous FULL  closed (none)
 *   on              local    today   not needed           WAL                       closed (none)
 *   on              network  strict  both needed          DELETE, synchronous FULL  closed, lease (lease)
 *
 * With the switch off every root keeps today's choices (the journal as P6.2a
 * chose it, Part E's gate alone), and the way isn't read: a reading passed in
 * is not looked at. With it on, the reading decides first. A reading that
 * stops gives its stop. A way the root can't tell (3, `cloud-folder`; 4,
 * `client` or `host`) isn't built, so it stops with §57.2's words, naming the
 * file's `appVersion` when it gives one. Otherwise the PC is way 1 or way 2,
 * and the root's kind says which, as the reading derives it with no file: a
 * `network` root is way 2, any other way 1.
 *
 * The gates are composed in §57.4's order: `closed` (Part E's, absent with
 * `keep-open`), then `lease` (way 2's). The entry is always `local` here; a
 * way-4 client's `forward` entry, with no database and no jobs, comes with
 * that way.
 *
 * A stop is returned as `{ stop, message }`, never thrown; start-up shows the
 * message and quits, and leaves `data-mode.json` as it is. Nothing imports
 * this module yet; step 2 will (P9.49).
 */
import type { DataModeReading, DataModeStopReason, FileMode } from '../app/data-mode'
import { newerVersionMessage } from '../app/data-mode'
import type { DataRootKind } from '../app/paths'
import type { JournalChoice } from '../db/connection'
import type { SeveralPcsSwitches } from '@shared/several-pcs'

/** Where the data root came from: AETERNA_DATA_DIR in a run from source, the pointer, or the standard folder. */
export type DataRootSource = 'override' | 'pointer' | 'default'

/** The facts start-up has found, as plain values (07 §57.3). */
export interface StartupFacts {
  /** The data root's path. */
  readonly root: string
  readonly rootSource: DataRootSource
  /** The root's kind (`dataRootKind`, with the switches' `networkFolders`). */
  readonly rootKind: DataRootKind
  /** This PC's data-mode reading (P9.41), or null when it wasn't read; needed only with `networkFolders` on. */
  readonly dataMode: DataModeReading | null
  /**
   * The data-mode file's `appVersion` as written, when the reading came from
   * the file; it names the version to install in the stop for a way this
   * build doesn't have. Not given, or not a version, the stop says "Install
   * the newest version."
   */
  readonly modeFileAppVersion?: unknown
  readonly switches: SeveralPcsSwitches
  /** True when `keep-open` (KEEP_OPEN_FILE) is in the data folder. */
  readonly keepOpen: boolean
}

/** Today's lease (src/main/app/lease.ts, by computer name), or way 2's strict one (07 §58.2). */
export type StartupLease = 'today' | 'strict'

/** The gates `dispatch` asks before the database (§57.4): `closed`, Part E's; `lease`, way 2's. */
export type StartupGate = 'closed' | 'lease'

/** The entry installIpc gets: `local`, through `dispatch` on this PC. */
export type StartupEntry = 'local'

export interface StartupChoices {
  /** Step 2. */
  readonly dataFolder: {
    readonly root: string
    readonly rootSource: DataRootSource
    readonly kind: DataRootKind
    readonly lease: StartupLease
    /** This PC's folder (pcFolderFor) is needed for the lease, the key and the audit key. */
    readonly needsPcFolder: boolean
    /** This PC's identity (loadPcIdentity) is needed for the lease. */
    readonly needsPcIdentity: boolean
  }
  /** Step 3. */
  readonly database: {
    readonly open: boolean
    /** WAL on a local root; DELETE on a network one. */
    readonly journal: JournalChoice
    /** As the connection sets it: NORMAL with WAL, FULL with DELETE. */
    readonly synchronous: 'NORMAL' | 'FULL'
  }
  /** Step 6. */
  readonly handlers: {
    readonly entry: StartupEntry
    /** In the order they are composed. */
    readonly gates: readonly StartupGate[]
  }
  /** Step 9. */
  readonly jobs: {
    readonly startHere: boolean
  }
  /** Lines for the start-up log: the data-mode reading's, with the switch on. */
  readonly warnings: readonly string[]
}

/** Why start-up stops: the data-mode reading's reason, or a way this build doesn't have. */
export type StartupStopReason = DataModeStopReason | 'way-not-built'

export interface StartupStop {
  readonly stop: StartupStopReason
  /** What the person is shown before start-up quits. */
  readonly message: string
  /** Lines for the start-up log, as with the choices. */
  readonly warnings: readonly string[]
}

export type StartupDecision = StartupChoices | StartupStop

/** True for a stop. */
export function isStartupStop(decision: StartupDecision): decision is StartupStop {
  return 'stop' in decision
}

type ReadyReading = Extract<DataModeReading, { state: 'ready' }>

/** The ways the root can't tell, which this build doesn't have yet (3 and 4). */
function namesAWay(reading: ReadyReading): reading is ReadyReading & { mode: FileMode } {
  return reading.mode === 'cloud-folder' || reading.mode === 'client' || reading.mode === 'host'
}

/** Ways 1 and 2: the lease, the journal and the gates; `strict` only for way 2. */
function choicesFor(facts: StartupFacts, strict: boolean, warnings: readonly string[]): StartupChoices {
  const network = facts.rootKind === 'network'
  const gates: StartupGate[] = []
  if (!facts.keepOpen) gates.push('closed')
  if (strict) gates.push('lease')
  return {
    dataFolder: {
      root: facts.root,
      rootSource: facts.rootSource,
      kind: facts.rootKind,
      lease: strict ? 'strict' : 'today',
      needsPcFolder: strict,
      needsPcIdentity: strict
    },
    database: network ? { open: true, journal: 'delete', synchronous: 'FULL' } : { open: true, journal: 'wal', synchronous: 'NORMAL' },
    handlers: { entry: 'local', gates },
    jobs: { startHere: true },
    warnings
  }
}

/** Start-up's choices from its facts, or the stop it must make; never throws for a stop. */
export function startupChoices(facts: StartupFacts): StartupDecision {
  // Off: today's choices for every root, and the way is not read.
  if (!facts.switches.networkFolders) return choicesFor(facts, false, [])

  const reading = facts.dataMode
  const warnings = reading ? [...reading.warnings] : []
  if (reading?.state === 'stop') return { stop: reading.reason, message: reading.message, warnings }
  if (reading && namesAWay(reading)) {
    // Only the file names the version that wrote it; the source-only override names none.
    const appVersion = reading.source === 'file' ? facts.modeFileAppVersion : undefined
    return { stop: 'way-not-built', message: newerVersionMessage(appVersion), warnings }
  }
  // Way 1 or 2, by the root's kind: a network root is way 2.
  return choicesFor(facts, facts.rootKind === 'network', warnings)
}
