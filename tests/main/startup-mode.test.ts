/**
 * Start-up's choices in one pure function (P9.48; 07 §57.3; OD-101).
 *
 * Every fact is a plain value, so nothing here touches a disk: the readings
 * are written out as readDataMode gives them (P9.41). The table at the end
 * runs every combination of the switch, the root's kind, the mode reading and
 * `keep-open`. The last block pins that the module reads no file and that
 * only start-up's step 2 imports it (src/main/startup/data-folder.ts, P9.49).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import {
  DATA_MODE_IGNORED_WARNING,
  NEWER_VERSION_STOP,
  type DataMode,
  type DataModeReading,
  type DataModeSource,
  type DataModeStopReason,
  type DataWay
} from '@main/app/data-mode'
import type { DataRootKind } from '@main/app/paths'
import { isStartupStop, startupChoices, type DataRootSource, type StartupChoices, type StartupDecision, type StartupFacts, type StartupStop } from '@main/startup/mode'
import { SEVERAL_PCS, type SeveralPcsSwitches } from '@shared/several-pcs'

const REPO = resolve(__dirname, '../..')

const OFF: SeveralPcsSwitches = { ...SEVERAL_PCS, networkFolders: false }
const ON: SeveralPcsSwitches = { ...SEVERAL_PCS, networkFolders: true }

const ROOTS: Readonly<Record<DataRootKind, string>> = { local: 'D:\\Practice data', network: '\\\\NAS\\Practice\\AETERNA CRM' }
const MODE_FILE = 'C:\\Users\\jane\\AppData\\Roaming\\AETERNA CRM\\data-mode.json'
const WAYS: Readonly<Record<DataMode, DataWay>> = { 'this-pc': 1, 'network-folder': 2, 'cloud-folder': 3, client: 4, host: 4 }

const NEWEST = 'This PC was set up by a newer version of AETERNA CRM. Install the newest version.'

/** A ready reading, as readDataMode gives it. */
function ready(mode: DataMode, source: DataModeSource, warnings: string[] = []): DataModeReading {
  return { state: 'ready', way: WAYS[mode], mode, source, file: MODE_FILE, warnings }
}

/** A stop, as readDataMode gives it. */
function stopped(reason: DataModeStopReason, message: string, warnings: string[] = []): DataModeReading {
  return { state: 'stop', reason, message, file: MODE_FILE, warnings }
}

function facts(kind: DataRootKind, more: Partial<StartupFacts> = {}): StartupFacts {
  return { root: ROOTS[kind], rootSource: 'pointer', rootKind: kind, dataMode: null, switches: OFF, keepOpen: false, ...more }
}

function choices(decision: StartupDecision): StartupChoices {
  if (isStartupStop(decision)) throw new Error(`expected choices, got a stop: ${decision.message}`)
  return decision
}

function stop(decision: StartupDecision): StartupStop {
  if (!isStartupStop(decision)) throw new Error('expected a stop, got choices')
  return decision
}

// ── The choices, spelled out ─────────────────────────────────────────────────

/** Today's step 2: today's lease, and neither this PC's folder nor its identity. */
const TODAY_LEASE = { lease: 'today', needsPcFolder: false, needsPcIdentity: false } as const
/** Way 2's step 2. */
const STRICT_LEASE = { lease: 'strict', needsPcFolder: true, needsPcIdentity: true } as const
const WAL = { open: true, journal: 'wal', synchronous: 'NORMAL' } as const
const DELETE_FULL = { open: true, journal: 'delete', synchronous: 'FULL' } as const
const LOCAL_ENTRY = 'local'
const JOBS_HERE = { startHere: true } as const

/** Today's choices for a root of this kind (P6.2a's journal; Part E's gate alone, none with keep-open). */
function todays(kind: DataRootKind, keepOpen: boolean, source: DataRootSource = 'pointer', warnings: string[] = []): StartupChoices {
  return {
    dataFolder: { root: ROOTS[kind], rootSource: source, kind, ...TODAY_LEASE },
    database: kind === 'network' ? DELETE_FULL : WAL,
    handlers: { entry: LOCAL_ENTRY, gates: keepOpen ? [] : ['closed'] },
    jobs: JOBS_HERE,
    warnings
  }
}

/** Way 2's choices: the strict lease, DELETE with synchronous FULL, and the gates closed then lease (lease alone with keep-open). */
function way2(keepOpen: boolean, warnings: string[] = []): StartupChoices {
  return {
    dataFolder: { root: ROOTS.network, rootSource: 'pointer', kind: 'network', ...STRICT_LEASE },
    database: DELETE_FULL,
    handlers: { entry: LOCAL_ENTRY, gates: keepOpen ? ['lease'] : ['closed', 'lease'] },
    jobs: JOBS_HERE,
    warnings
  }
}

describe('with networkFolders off', () => {
  it('gives today’s choices for a local root: today’s lease, WAL, Part E’s gate alone', () => {
    expect(startupChoices(facts('local'))).toEqual({
      dataFolder: { root: 'D:\\Practice data', rootSource: 'pointer', kind: 'local', lease: 'today', needsPcFolder: false, needsPcIdentity: false },
      database: { open: true, journal: 'wal', synchronous: 'NORMAL' },
      handlers: { entry: 'local', gates: ['closed'] },
      jobs: { startHere: true },
      warnings: []
    })
  })

  it('gives today’s choices for a network root: today’s lease, and DELETE with synchronous FULL as P6.2a', () => {
    expect(startupChoices(facts('network'))).toEqual({
      dataFolder: { root: '\\\\NAS\\Practice\\AETERNA CRM', rootSource: 'pointer', kind: 'network', lease: 'today', needsPcFolder: false, needsPcIdentity: false },
      database: { open: true, journal: 'delete', synchronous: 'FULL' },
      handlers: { entry: 'local', gates: ['closed'] },
      jobs: { startHere: true },
      warnings: []
    })
  })

  it('has no gate with keep-open in the data folder, as today', () => {
    expect(choices(startupChoices(facts('local', { keepOpen: true }))).handlers.gates).toEqual([])
    expect(choices(startupChoices(facts('network', { keepOpen: true }))).handlers.gates).toEqual([])
  })

  it('needs no data-mode reading: one that would stop, or name a later way, gives today’s choices', () => {
    for (const kind of ['local', 'network'] as const) {
      const without = startupChoices(facts(kind))
      for (const dataMode of [
        stopped('newer-version', `${NEWER_VERSION_STOP} Install version 9.0.0 or later.`),
        stopped('not-json', `${MODE_FILE} could not be read: it is not valid JSON.`, [DATA_MODE_IGNORED_WARNING]),
        ready('host', 'file'),
        ready('network-folder', 'derived', [DATA_MODE_IGNORED_WARNING])
      ]) {
        expect(startupChoices(facts(kind, { dataMode, modeFileAppVersion: '9.0.0' })), `${kind} ${JSON.stringify(dataMode)}`).toEqual(without)
      }
    }
  })

  it('names the root and where it came from at step 2, for each source', () => {
    for (const rootSource of ['override', 'pointer', 'default'] as const) {
      expect(choices(startupChoices(facts('local', { rootSource }))).dataFolder).toEqual({ root: ROOTS.local, rootSource, kind: 'local', ...TODAY_LEASE })
    }
  })
})

describe('with networkFolders on', () => {
  it('makes a local root way 1, with today’s choices', () => {
    expect(startupChoices(facts('local', { switches: ON, dataMode: ready('this-pc', 'derived') }))).toEqual(startupChoices(facts('local')))
    expect(startupChoices(facts('local', { switches: ON, dataMode: ready('this-pc', 'derived'), keepOpen: true }))).toEqual(todays('local', true))
  })

  it('makes a network root way 2: the strict lease, the PC folder and identity, DELETE with synchronous FULL, and the gates closed then lease', () => {
    expect(startupChoices(facts('network', { switches: ON, dataMode: ready('network-folder', 'derived') }))).toEqual({
      dataFolder: { root: '\\\\NAS\\Practice\\AETERNA CRM', rootSource: 'pointer', kind: 'network', lease: 'strict', needsPcFolder: true, needsPcIdentity: true },
      database: { open: true, journal: 'delete', synchronous: 'FULL' },
      handlers: { entry: 'local', gates: ['closed', 'lease'] },
      jobs: { startHere: true },
      warnings: []
    })
  })

  it('composes the lease gate alone with keep-open on a network root', () => {
    expect(choices(startupChoices(facts('network', { switches: ON, dataMode: ready('network-folder', 'derived'), keepOpen: true }))).handlers.gates).toEqual(['lease'])
  })

  it('derives the way from the root’s kind when no reading is given', () => {
    expect(startupChoices(facts('local', { switches: ON }))).toEqual(todays('local', false))
    expect(startupChoices(facts('network', { switches: ON }))).toEqual(way2(false))
  })

  it('passes the reading’s warnings on for the start-up log', () => {
    const dataMode = ready('this-pc', 'derived', [DATA_MODE_IGNORED_WARNING])
    expect(choices(startupChoices(facts('local', { switches: ON, dataMode }))).warnings).toEqual([DATA_MODE_IGNORED_WARNING])
  })

  it('gives a reading’s stop as its own, returned and not thrown', () => {
    const message = `${MODE_FILE} could not be read: it is not valid JSON.`
    const dataMode = stopped('not-json', message, [DATA_MODE_IGNORED_WARNING])
    let decision: StartupDecision | undefined
    expect(() => {
      decision = startupChoices(facts('network', { switches: ON, dataMode }))
    }).not.toThrow()
    expect(decision).toEqual({ stop: 'not-json', message, warnings: [DATA_MODE_IGNORED_WARNING] })
    const words = `${NEWER_VERSION_STOP} Install version 6.0.0 or later.`
    const newer = stopped('newer-version', words)
    expect(startupChoices(facts('local', { switches: ON, dataMode: newer }))).toEqual({ stop: 'newer-version', message: words, warnings: [] })
  })

  it('stops for a mode file naming way 3 or 4, in §57.2’s words with the file’s appVersion', () => {
    for (const mode of ['cloud-folder', 'client', 'host'] as const) {
      const dataMode = ready(mode, 'file')
      expect(startupChoices(facts('local', { switches: ON, dataMode, modeFileAppVersion: '5.4.0' })), mode).toEqual({
        stop: 'way-not-built',
        message: 'This PC was set up by a newer version of AETERNA CRM. Install version 5.4.0 or later.',
        warnings: []
      })
    }
  })

  it('says "Install the newest version." without an appVersion, or with one that is not a version', () => {
    const dataMode = ready('host', 'file')
    expect(stop(startupChoices(facts('local', { switches: ON, dataMode }))).message).toBe(NEWEST)
    for (const modeFileAppVersion of [null, '', 5, 'call 0800 000 000', { major: 6 }]) {
      expect(stop(startupChoices(facts('local', { switches: ON, dataMode, modeFileAppVersion }))).message, JSON.stringify(modeFileAppVersion)).toBe(NEWEST)
    }
    expect(stop(startupChoices(facts('local', { switches: ON, dataMode, modeFileAppVersion: ' 6.0.0-beta.1 ' }))).message).toBe(`${NEWER_VERSION_STOP} Install version 6.0.0-beta.1 or later.`)
  })

  it('names no version for a later way the source-only override gives, as only the file records one', () => {
    const dataMode = ready('cloud-folder', 'override')
    expect(startupChoices(facts('local', { switches: ON, dataMode, modeFileAppVersion: '5.4.0' }))).toEqual({ stop: 'way-not-built', message: NEWEST, warnings: [] })
  })

  it('leaves the facts as they were', () => {
    const given = facts('network', { switches: ON, dataMode: ready('network-folder', 'derived', [DATA_MODE_IGNORED_WARNING]), keepOpen: true })
    const copy = structuredClone(given)
    const decision = choices(startupChoices(given))
    expect(given).toEqual(copy)
    expect(decision.warnings).not.toBe(given.dataMode?.warnings)
  })
})

// ── Every combination ────────────────────────────────────────────────────────

const READINGS: ReadonlyArray<readonly [string, DataModeReading | null]> = [
  ['no reading', null],
  ['derived this-pc', ready('this-pc', 'derived')],
  ['derived network-folder', ready('network-folder', 'derived')],
  ['derived this-pc, override ignored', ready('this-pc', 'derived', [DATA_MODE_IGNORED_WARNING])],
  ['file cloud-folder', ready('cloud-folder', 'file')],
  ['file client', ready('client', 'file')],
  ['file host', ready('host', 'file', [DATA_MODE_IGNORED_WARNING])],
  ['override cloud-folder', ready('cloud-folder', 'override')],
  ['override client', ready('client', 'override')],
  ['override host', ready('host', 'override')],
  ['stop newer-version', stopped('newer-version', `${NEWER_VERSION_STOP} Install version 7.1.0 or later.`)],
  ['stop not-json', stopped('not-json', `${MODE_FILE} could not be read: it is not valid JSON.`)],
  ['stop unreadable', stopped('unreadable', `${MODE_FILE} could not be read: EACCES: permission denied`, [DATA_MODE_IGNORED_WARNING])],
  ['stop needs-local-root', stopped('needs-local-root', 'This PC is set up as the practice’s host, but its data folder is a shared network folder.')],
  ['stop unknown-override', stopped('unknown-override', 'AETERNA_DATA_MODE is "mirror", which is not one of: cloud-folder, client, host.')]
]

const APP_VERSION = '5.4.0'

/** What each combination must give, from the rules of 07 §57.2 and §57.3 and the choices spelled out above. */
function expected(switches: SeveralPcsSwitches, kind: DataRootKind, reading: DataModeReading | null, keepOpen: boolean): StartupDecision {
  if (!switches.networkFolders) return todays(kind, keepOpen)
  const warnings = reading?.warnings ?? []
  if (reading?.state === 'stop') return { stop: reading.reason, message: reading.message, warnings }
  if (reading && (reading.way === 3 || reading.way === 4)) {
    const message = reading.source === 'file' ? `${NEWER_VERSION_STOP} Install version ${APP_VERSION} or later.` : NEWEST
    return { stop: 'way-not-built', message, warnings }
  }
  return kind === 'network' ? way2(keepOpen, [...warnings]) : todays('local', keepOpen, 'pointer', [...warnings])
}

const COMBINATIONS = ([OFF, ON] as const).flatMap((switches) =>
  (['local', 'network'] as const).flatMap((kind) =>
    READINGS.flatMap(([name, reading]) =>
      ([false, true] as const).map((keepOpen) => ({
        label: `networkFolders ${switches.networkFolders ? 'on' : 'off'}, ${kind} root, ${name}, ${keepOpen ? 'keep-open' : 'no keep-open'}`,
        switches,
        kind,
        reading,
        keepOpen
      }))
    )
  )
)

describe('every combination of the switch, the root’s kind, the mode reading and keep-open', () => {
  it('covers each of them once', () => {
    expect(COMBINATIONS).toHaveLength(2 * 2 * READINGS.length * 2)
    expect(new Set(COMBINATIONS.map((c) => c.label)).size).toBe(COMBINATIONS.length)
  })

  it.each(COMBINATIONS)('$label', ({ switches, kind, reading, keepOpen }) => {
    const decision = startupChoices(facts(kind, { switches, dataMode: reading, keepOpen, modeFileAppVersion: APP_VERSION }))
    expect(decision).toEqual(expected(switches, kind, reading, keepOpen))
    if (isStartupStop(decision)) return
    // Whatever the way, a database is opened here, the entry is local and the jobs start here.
    expect(decision.database.open).toBe(true)
    expect(decision.handlers.entry).toBe('local')
    expect(decision.jobs.startHere).toBe(true)
    // The strict lease, and the lease gate, only for a network root with the switch on.
    const strict = switches.networkFolders && kind === 'network'
    expect(decision.dataFolder.lease).toBe(strict ? 'strict' : 'today')
    expect(decision.handlers.gates.includes('lease')).toBe(strict)
    expect(decision.handlers.gates.includes('closed')).toBe(!keepOpen)
  })
})

// ── A pure function, imported only by start-up's step 2 ──────────────────────

const MODE_MODULE = 'src/main/startup/mode'

/** Every .ts and .tsx file under a folder of the repository, as a path from its root with forward slashes. */
function sources(dir: string): string[] {
  return readdirSync(join(REPO, dir), { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`
    if (e.isDirectory()) return sources(path)
    return /\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [path] : []
  })
}

const ALIASES: ReadonlyArray<readonly [string, string]> = [
  ['@main/', 'src/main/'],
  ['@shared/', 'src/shared/'],
  ['@renderer/', 'src/renderer/src/']
]

/** What a file imports, re-exports, `import()`s or `require`s: a module as a path from the repository's root without its extension, or a package's name. */
function importsOf(file: string): string[] {
  const { importedFiles } = ts.preProcessFile(readFileSync(join(REPO, file), 'utf8'), true, true)
  return importedFiles.map(({ fileName }) => {
    const alias = ALIASES.find(([prefix]) => fileName.startsWith(prefix))
    if (alias) return (alias[1] + fileName.slice(alias[0].length)).replace(/\.(?:[cm]?[jt]sx?)$/, '')
    if (!fileName.startsWith('.')) return fileName
    return relative(REPO, resolve(REPO, dirname(file), fileName)).split(sep).join('/').replace(/\.(?:[cm]?[jt]sx?)$/, '')
  })
}

describe('the module', () => {
  it('reads no file and asks nothing: it imports no file system, OS or Electron module, and calls nothing that reads', () => {
    const imports = importsOf(`${MODE_MODULE}.ts`)
    expect(imports.filter((m) => /^(?:node:)?(?:fs|fs\/promises|os|child_process|path)$|^electron$/.test(m))).toEqual([])
    const text = readFileSync(join(REPO, `${MODE_MODULE}.ts`), 'utf8')
    expect(text).not.toMatch(/\breadDataMode\s*\(|\bdataRootKind\s*\(|\bpcFolderFor\s*\(|\bresolveDataRoot\s*\(|\bprocess\.env\b|\bexistsSync\b|\breadFileSync\b/)
  })

  it('is imported only by start-up’s step 2 (src/main/startup/data-folder.ts)', () => {
    const importers = sources('src').filter((file) => importsOf(file).includes(MODE_MODULE))
    expect(importers).toEqual(['src/main/startup/data-folder.ts'])
  })
})
