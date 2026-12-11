/**
 * Malformed input (GAP-TRD-09): every channel in the contract is called, as
 * a partner, with what a broken or hostile screen could send: `undefined`,
 * `null`, `{}`, `[]`, `'x'`, `1`, and objects whose known fields have the
 * wrong type. Each answer must be `ok` or a refusal a person can act on
 * (a UserFacingError's code); never `internal`, and nothing may throw or
 * hang.
 *
 * The known fields come from the contract itself: the TypeScript checker
 * reads each channel's request type (src/shared/contracts/), and each field
 * is given a value its type doesn't allow (a number for text, text for a
 * number, an array for an object…). Two such objects are sent: one with each
 * field's first wrong kind, one with its last.
 *
 * Every channel gets a fresh practice (the seeded people, a client, the firm)
 * and a fresh sign-in before each call, the password just given, so one call's damage can't hide the
 * next one's answer. Dialogs, the browser, the printer and the network are
 * stand-ins: a dialog is cancelled, and anything that would leave this PC is
 * refused before it connects.
 *
 * EXCEPTIONS listed the channels that failed when this test was written
 * (P2.2); P2.3 emptied it, and it stays empty (docs/06_Plan.md, rule 8): a
 * new channel must pass from the start, with the helpers in
 * src/main/ipc/input.ts.
 *
 * Security → Overview's Mac tile asks fileVaultState(), which on a Mac runs
 * /usr/bin/fdesetup; this sweep tests input handling, not the tile, so it
 * stands in as 'not-mac' and nothing is run on any machine (P9.76m, pass 361).
 */
import { mkdtempSync, rmSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ts from 'typescript'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type * as FileVault from '@main/app/filevault'
import { CHANNELS, type Channel } from '@shared/ipc/contract'
import { dataPathsFor, ensureDataFolders, setDataPaths } from '@main/app/paths'
import { clearAllReauth, grantReauth } from '@main/auth/reauth'
import { createSession } from '@main/auth/service'
import { setBackupPlatform, type BackupPlatform } from '@main/backup/platform'
import { setImportPlatform } from '@main/import/platform'
import { setCompaniesHouseWatch } from '@main/integrations/companies-house'
import { setHmrcPlatform, type HmrcPlatform } from '@main/integrations/hmrc/platform'
import { bindSession, clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { setClipboardReader, setDesktopNotifier } from '@main/licence/runtime'
import { setCommsPlatform, type CommsPlatform } from '@main/records/comms/platform'
import { setNotifierPlatform } from '@main/services/notifier'
import { actorFor, addClient, createTestDb } from '../helpers/db'
import { createTestIpc, registerAllForTest } from '../helpers/ipc'

vi.mock('@main/app/filevault', async (importOriginal) => ({ ...(await importOriginal<typeof FileVault>()), fileVaultState: () => 'not-mac' }))

/**
 * The channels that answer some malformed input with `internal` (or throw)
 * today, in the contract's order. It may only shrink.
 */
const EXCEPTIONS: readonly Channel[] = []

/** EXCEPTIONS' length. Lower it in the commit that shortens the list; never raise it. */
const EXCEPTIONS_BASELINE = 0

/** The longest one call may take before it counts as hung. */
const CALL_TIMEOUT_MS = 10_000

const ALL_CHANNELS = Object.keys(CHANNELS) as Channel[]

/** What every channel is sent, whatever it expects. */
const ANY_CHANNEL: ReadonlyArray<{ label: string; value: unknown }> = [
  { label: 'undefined', value: undefined },
  { label: 'null', value: null },
  { label: '{}', value: {} },
  { label: '[]', value: [] },
  { label: "'x'", value: 'x' },
  { label: '1', value: 1 }
]

type Kind = 'number' | 'string' | 'boolean' | 'array' | 'object'

/** A value of each kind, in the order a wrong one is looked for. */
const OF_KIND: ReadonlyArray<{ kind: Kind; make: () => unknown }> = [
  { kind: 'number', make: () => 1 },
  { kind: 'string', make: () => 'x' },
  { kind: 'boolean', make: () => true },
  { kind: 'array', make: () => [] },
  { kind: 'object', make: () => ({}) }
]

const ALL_KINDS: readonly Kind[] = OF_KIND.map((k) => k.kind)

/** The kinds of value a type allows; every kind for `any` and `unknown`. Null and undefined allow none. */
function kindsAllowed(checker: ts.TypeChecker, type: ts.Type): Set<Kind> {
  const kinds = new Set<Kind>()
  const visit = (t: ts.Type): void => {
    if (t.isUnionOrIntersection()) return t.types.forEach(visit)
    if (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter)) return ALL_KINDS.forEach((k) => kinds.add(k))
    if (t.flags & ts.TypeFlags.StringLike) kinds.add('string')
    else if (t.flags & (ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike)) kinds.add('number')
    else if (t.flags & ts.TypeFlags.BooleanLike) kinds.add('boolean')
    else if (checker.isArrayType(t) || checker.isTupleType(t)) kinds.add('array')
    else if (t.flags & (ts.TypeFlags.Object | ts.TypeFlags.NonPrimitive)) kinds.add('object')
  }
  visit(type)
  return kinds
}

/** A request's named fields, each with the kinds its type allows. Nothing for a request that isn't an object. */
function fieldsOf(checker: ts.TypeChecker, req: ts.Type): Map<string, Set<Kind>> {
  const fields = new Map<string, Set<Kind>>()
  const visit = (t: ts.Type): void => {
    if (t.isUnionOrIntersection()) return t.types.forEach(visit)
    if (!(t.flags & ts.TypeFlags.Object) || checker.isArrayType(t) || checker.isTupleType(t)) return
    for (const property of checker.getPropertiesOfType(t)) {
      const allowed = kindsAllowed(checker, checker.getTypeOfSymbol(property))
      const known = fields.get(property.name) ?? new Set<Kind>()
      allowed.forEach((k) => known.add(k))
      fields.set(property.name, known)
    }
  }
  visit(req)
  return fields
}

/**
 * For every channel, the objects whose known fields have the wrong type:
 * read from the contract's types, so a new field is covered when it is
 * declared. A channel with no named fields, or whose fields allow anything,
 * has none.
 */
function wrongTypedRequests(): Map<string, Array<{ label: string; value: unknown }>> {
  const configFile = ts.findConfigFile(process.cwd(), ts.sys.fileExists, 'tsconfig.node.json')
  if (!configFile) throw new Error('tsconfig.node.json wasn’t found: run the tests from the repository’s root.')
  const config = ts.parseJsonConfigFileContent(ts.readConfigFile(configFile, ts.sys.readFile).config, ts.sys, process.cwd())
  const contractFile = join(process.cwd(), 'src/shared/ipc/contract.ts')
  const program = ts.createProgram([contractFile], { ...config.options, noEmit: true, incremental: false, tsBuildInfoFile: undefined })
  const checker = program.getTypeChecker()
  const source = program.getSourceFile(contractFile)
  const contract = source && checker.getSymbolAtLocation(source) ? checker.getExportsOfModule(checker.getSymbolAtLocation(source)!).find((s) => s.name === 'ApiContract') : undefined
  if (!contract) throw new Error('ApiContract wasn’t found in src/shared/ipc/contract.ts.')
  const requests = new Map<string, Array<{ label: string; value: unknown }>>()
  for (const channel of checker.getPropertiesOfType(checker.getDeclaredTypeOfSymbol(contract))) {
    const req = checker.getPropertyOfType(checker.getTypeOfSymbol(channel), 'req')
    if (!req) throw new Error(`${channel.name} has no req in the contract.`)
    const first: Record<string, unknown> = {}
    const last: Record<string, unknown> = {}
    for (const [name, allowed] of fieldsOf(checker, checker.getTypeOfSymbol(req))) {
      const wrong = OF_KIND.filter((k) => !allowed.has(k.kind))
      if (wrong.length === 0) continue
      first[name] = wrong[0]!.make()
      last[name] = wrong[wrong.length - 1]!.make()
    }
    const made: Array<{ label: string; value: unknown }> = []
    if (Object.keys(first).length > 0) {
      made.push({ label: JSON.stringify(first), value: first })
      if (JSON.stringify(last) !== JSON.stringify(first)) made.push({ label: JSON.stringify(last), value: last })
    }
    requests.set(channel.name, made)
  }
  return requests
}

/** Dialogs are cancelled, nothing opens, and nothing is drawn or printed. */
const backupStandIn: BackupPlatform = {
  chooseFolder: async () => null,
  chooseBackupFile: async () => null,
  chooseSavePath: async () => null,
  openPath: async () => '',
  renderPdf: async () => Buffer.from('%PDF-1.4'),
  printHtml: async () => false,
  notify: () => undefined,
  relaunch: () => undefined
}

class NoNetwork extends Error {
  constructor() {
    super('This test never reaches the network.')
    this.name = 'NoNetwork'
  }
}

const commsStandIn: CommsPlatform = {
  chooseDocuments: async () => null,
  openPath: async () => '',
  showInFolder: async () => undefined,
  openExternal: async () => undefined,
  openBrowser: async () => undefined,
  copyToClipboard: () => undefined,
  fetch: async () => {
    throw new NoNetwork()
  }
}

const hmrcStandIn: HmrcPlatform = {
  request: async () => {
    throw new NoNetwork()
  },
  openBrowser: async () => undefined,
  displays: async () => [],
  windowSize: async () => null,
  networkInterfaces: () => ({}),
  utcOffsetMinutes: () => 0,
  osUser: () => null,
  os: () => ({ family: 'Windows_NT', version: '10.0.0', maker: null, model: null }),
  deviceId: () => '00000000-0000-4000-8000-000000000000'
}

interface Failure {
  channel: Channel
  input: string
  /** `internal`, `threw: …` or `hung`, with what the log said. */
  what: string
}

const failures: Failure[] = []
let wrongTyped = new Map<string, Array<{ label: string; value: unknown }>>()
const dataRoot = mkdtempSync(join(tmpdir(), 'aeterna-malformed-input-'))

const hung = Symbol('hung')

async function callEveryChannel(): Promise<void> {
  for (const channel of ALL_CHANNELS) {
    const { db } = createTestDb()
    addClient(db, { name: 'Alder Malformed Ltd', assignedTo: actorFor('staff').id })
    const ipc = createTestIpc(db, { register: false })
    for (const input of [...ANY_CHANNEL, ...(wrongTyped.get(channel) ?? [])]) {
      // Signed in afresh, the password just given: a channel that asks for it again gets as far as its input.
      const session = createSession(db, actorFor('partner').id)
      bindSession(ipc.senderId, session)
      grantReauth(session)
      ipc.log.lines.length = 0
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        const r = await Promise.race([
          ipc.call(channel, input.value as never),
          new Promise<typeof hung>((resolve) => {
            timer = setTimeout(() => resolve(hung), CALL_TIMEOUT_MS)
          })
        ])
        if (r === hung) failures.push({ channel, input: input.label, what: 'hung' })
        else if (!r.ok && r.error.code === 'internal') failures.push({ channel, input: input.label, what: `internal: ${ipc.log.lines.join(' | ').slice(0, 300)}` })
      } catch (err) {
        failures.push({ channel, input: input.label, what: `threw: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300) })
      } finally {
        clearTimeout(timer)
      }
    }
    db.close()
  }
}

beforeAll(async () => {
  const paths = dataPathsFor(dataRoot)
  ensureDataFolders(paths)
  setDataPaths(paths)
  setBackupPlatform(backupStandIn)
  setCommsPlatform(commsStandIn)
  setHmrcPlatform(hmrcStandIn)
  setImportPlatform({ chooseWorkbook: async () => null })
  setNotifierPlatform({ signedIn: () => null, isFocused: () => true, showDesktop: () => false, focusApp: () => undefined })
  setDesktopNotifier(() => false)
  setClipboardReader(() => '')
  setCompaniesHouseWatch(null)
  vi.stubGlobal('fetch', async () => {
    throw new NoNetwork()
  })
  // Anything that opens a socket itself (SMTP, the assistant) is refused before it connects.
  vi.spyOn(net.Socket.prototype, 'connect').mockImplementation(function (this: net.Socket) {
    queueMicrotask(() => this.destroy(new NoNetwork()))
    return this
  })
  wrongTyped = wrongTypedRequests()
  registerAllForTest()
  await callEveryChannel()
}, 600_000)

afterAll(() => {
  vi.unstubAllGlobals()
  clearHandlers()
  clearJobs()
  clearSessionBindings()
  clearAllReauth()
  setBackupPlatform(null)
  setCommsPlatform(null)
  setHmrcPlatform(null)
  setImportPlatform(null)
  setNotifierPlatform(null)
  setDesktopNotifier(null)
  setClipboardReader(null)
  rmSync(dataRoot, { recursive: true, force: true })
})

describe('malformed input', () => {
  it('has a wrong-typed request for every channel whose request names fields', () => {
    expect([...wrongTyped.keys()].sort()).toEqual([...ALL_CHANNELS].sort())
    // Most channels take an object with named fields; if the checker stopped seeing them, this test would prove little.
    expect([...wrongTyped.values()].filter((made) => made.length > 0).length).toBeGreaterThan(ALL_CHANNELS.length / 2)
  })

  it('is answered by every channel with ok or a refusal a person can act on, never internal', () => {
    const failing = new Set(failures.map((f) => f.channel))
    const unexpected = failures.filter((f) => !EXCEPTIONS.includes(f.channel)).map((f) => `${f.channel} sent ${f.input}: ${f.what}`)
    expect(unexpected, 'refuse these with an invalid UserFacingError (src/main/ipc/input.ts)').toEqual([])
    expect(EXCEPTIONS.filter((c) => !failing.has(c)), 'these pass now: take them out of EXCEPTIONS').toEqual([])
  })

  it('keeps an exceptions list that only shrinks', () => {
    expect(EXCEPTIONS.filter((c, i) => EXCEPTIONS.indexOf(c) !== i), 'listed in EXCEPTIONS twice').toEqual([])
    expect(EXCEPTIONS.filter((c) => !ALL_CHANNELS.includes(c)), 'in EXCEPTIONS but not in the contract').toEqual([])
    expect(EXCEPTIONS.length, 'lower EXCEPTIONS_BASELINE as EXCEPTIONS shrinks; never raise it').toBe(EXCEPTIONS_BASELINE)
  })
})
