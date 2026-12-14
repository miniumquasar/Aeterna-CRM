/**
 * The licence tests' kit: a throwaway Bitopi signing key that issues keys,
 * a clock the test moves, a licence service on an in-memory practice
 * database with copies held in memory, and the problem a refused key gave.
 */
import { generateKeyPairSync, type KeyObject } from 'node:crypto'
import type { Db } from '@main/db/connection'
import { rawPublicKey, toBase64Url } from '@main/licence/ed25519'
import type { KeyType, Term } from '@main/licence/format'
import type { MachineIdentity } from '@main/licence/machine'
import { machineCodeBytes } from '@main/licence/machine'
import { LicenceKeyError, LicenceService, type LicenceKeyProblem, type LicenceServiceOptions } from '@main/licence/service'
import { memorySink, type MarkerSink, type RegRunner } from '@main/licence/store'
import { issueKey } from '../../../tools/licence-generator/issue'
import { createTestDb } from '../../helpers/db'

export { memorySink }

export interface Vendor {
  keyId: number
  privateKey: KeyObject
  /** base64url raw public key, as public-keys.ts holds it. */
  publicKey: string
  key(o?: { serial?: number; issuedOn?: string; startsOn?: string; term?: Term; firm?: string; machine?: Uint8Array | null; type?: KeyType }): string
}

let serials = 0

/** A signing key of our own, standing in for Bitopi's. */
export function vendor(keyId = 0): Vendor {
  const { privateKey } = generateKeyPairSync('ed25519')
  return {
    keyId,
    privateKey,
    publicKey: toBase64Url(rawPublicKey(privateKey)),
    key(o = {}) {
      const issuedOn = o.issuedOn ?? '2026-10-02'
      return issueKey({
        privateKey,
        keyId,
        serial: o.serial ?? ++serials,
        type: o.type ?? 'term',
        term: o.term ?? { unit: 'months', amount: 12 },
        issuedOn,
        startsOn: o.startsOn ?? issuedOn,
        machine: o.machine ?? null,
        firm: o.firm ?? (o.type === 'clock_reset' ? '' : 'Made Up Accountants Ltd')
      })
    }
  }
}

export interface Clock {
  now: Date
  (): Date
  set(iso: string): void
  days(n: number): void
  hours(n: number): void
}

/** A clock at midday UK time on `date`, moved by the test. */
export function clock(date: string): Clock {
  const c = (() => c.now) as Clock
  c.now = new Date(`${date}T12:00:00Z`)
  c.set = (iso) => {
    c.now = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso)
  }
  c.days = (n) => {
    c.now = new Date(c.now.getTime() + n * 86_400_000)
  }
  c.hours = (n) => {
    c.now = new Date(c.now.getTime() + n * 3_600_000)
  }
  return c
}

export const PC_1: MachineIdentity = { id: 'linux:pc-one-0000000000000001', source: 'os' }
export const PC_2: MachineIdentity = { id: 'linux:pc-two-0000000000000002', source: 'os' }

/** The machine code bytes of a test PC, for keys locked to it. */
export const machineOf = (m: MachineIdentity): Uint8Array => machineCodeBytes(m.id)

export interface ServiceKit {
  db: Db
  sinks: MarkerSink[]
  service: LicenceService
  clock: Clock
}

/**
 * A licence service as start-up opens it, on a fresh practice database
 * (unless `db` is given) with three copies in memory (unless `sinks` is).
 */
export function makeService(
  o: Partial<Omit<LicenceServiceOptions, 'now'>> & { clock?: Clock; trusted?: Readonly<Record<number, string>> } = {}
): ServiceKit {
  const db = o.db ?? createTestDb().db
  const sinks = o.sinks ?? [memorySink('data folder'), memorySink('file beside the data folder'), memorySink('outside')]
  const c = o.clock ?? clock('2026-10-02')
  const service = new LicenceService({
    db,
    sinks,
    machine: o.machine ?? PC_1,
    trustedKeys: o.trusted ?? o.trustedKeys ?? {},
    revoked: o.revoked,
    developmentKey: o.developmentKey,
    development: o.development,
    now: c,
    log: o.log,
    trialDays: o.trialDays,
    reminderDays: o.reminderDays,
    graceDays: o.graceDays
  })
  return { db, sinks, service, clock: c }
}

/** The problem a refused key gave, or 'accepted'. */
export function codeOf(fn: () => unknown): LicenceKeyProblem | 'accepted' {
  try {
    fn()
    return 'accepted'
  } catch (err) {
    if (err instanceof LicenceKeyError) return err.problem
    throw err
  }
}

/** The message a refused key gave. */
export function messageOf(fn: () => unknown): string {
  try {
    fn()
  } catch (err) {
    if (err instanceof LicenceKeyError) return err.message
    throw err
  }
  throw new Error('The key was accepted.')
}

/** reg.exe as far as these copies use it: one key, values by name. */
export function fakeRegistry(): { run: RegRunner; values: Map<string, string>; calls: string[][] } {
  const values = new Map<string, string>()
  const calls: string[][] = []
  const run: RegRunner = (args) => {
    calls.push(args)
    const [verb, key] = args
    const name = args[args.indexOf('/v') + 1]
    if (verb === 'add') {
      values.set(name, args[args.indexOf('/d') + 1])
      return 'The operation completed successfully.\r\n'
    }
    if (!values.has(name)) throw new Error('ERROR: The system was unable to find the specified registry key or value.')
    return `\r\n${key}\r\n    ${name}    REG_SZ    ${values.get(name)}\r\n\r\n`
  }
  return { run, values, calls }
}

