/**
 * The licence service: checks keys, enters them, and says where the
 * licence stands. Electron-free (the copies, the clock and this PC's
 * identity are passed in), so it is fully unit-tested.
 *
 * The state is read once, when the service opens: every copy (the
 * database's and the ones in sinks) is read, merged (store.ts) and written
 * back to any copy that is missing or out of date, so a deleted data folder
 * gets its state back from the copy outside it. From then on it lives in
 * memory and is written only when it changes: a key entered, a reminder
 * given, or the latest time seen moving on by an hour. Working out the
 * status is pure and cheap, so the IPC gate can ask on every write.
 */
import { createHash, type KeyObject } from 'node:crypto'
import type { LicenceActivation, LicenceKeyPreview, LicenceKeyRecord, LicenceKeyStanding, LicenceStatus } from '@shared/contracts/licence'
import { GRACE_DAYS, REMINDER_DAYS, TRIAL_DAYS } from '@shared/contracts/licence'
import { addDays, formatCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import { DOWNLOAD_PAGE, SUPPORT_EMAIL, SUPPORT_PHONE } from '@shared/product'
import { recordChange } from '../access/audit'
import { completeSubject } from '../access/notify'
import { nullLogger, type Logger } from '../app/logger'
import type { Db } from '../db/connection'
import { getSetting, setSetting } from '../db/settings'
import type { ErrorCode } from '@shared/ipc/result'
import { UserFacingError } from '../ipc/errors'
import { fromBase64Url, publicKeyFromRaw, verifyEd25519 } from './ed25519'
import { computeStatus, endOf, timeline, type EngineStatus, type Interval, type TermKey } from './engine'
import {
  FORMAT_VERSION,
  decodePayload,
  formatMachineCode,
  isLegacyKey,
  keyIdOf,
  serialLabel,
  signingInput,
  splitKey,
  termLabel,
  type KeyParts,
  type LicencePayload
} from './format'
import { machineCodeBytes, type MachineIdentity } from './machine'
import { EMPTY_MARKERS, TRIAL_FORFEITED, dbSink, merge, open, seal, stateKey, type MarkerSink, type Markers } from './store'

/** The PC's clock may run this far behind the latest time seen before the Licence screen says so. */
const CLOCK_TOLERANCE_HOURS = 48
const HOUR_MS = 3_600_000
/** Notifications about the licence running out share this subject, so a new key marks them done. */
export const RENEWAL_SUBJECT = 'licence:renewal'

// ── Why a key can't be used ─────────────────────────────────────────────────

export type LicenceKeyProblem =
  | 'format'
  | 'older_format'
  | 'not_bitopi'
  | 'unknown_signer'
  | 'development_key'
  | 'not_configured'
  | 'newer_version'
  | 'other_product'
  | 'unreadable'
  | 'revoked'
  | 'other_pc'
  | 'clock_reset_needs_pc'
  | 'already_entered'
  | 'serial_conflict'
  | 'ended'
  | 'storage'

const SUPPORT = `${SUPPORT_EMAIL} or ${SUPPORT_PHONE}`
const SITE = DOWNLOAD_PAGE.replace(/^https?:\/\//, '').replace(/\/$/, '')

/** What some messages name: this PC's machine code, and the days a key covered. */
export interface ProblemDetail {
  machineCode: string
  coveredFrom?: CivilDate
  coveredTo?: CivilDate
}

function problemMessage(problem: LicenceKeyProblem, detail: ProblemDetail): string {
  const machineCode = detail.machineCode
  switch (problem) {
    case 'format':
      return 'That isn’t a whole licence key. Paste the full key from Bitopi’s email; spaces, dashes and line breaks don’t matter.'
    case 'older_format':
      return 'This key is in an older format that doesn’t name the firm. Ask Bitopi for a replacement key; it costs nothing.'
    case 'not_bitopi':
      return 'This key wasn’t issued by Bitopi, or it has been changed since. Check it was copied exactly, or ask Bitopi to send it again.'
    case 'unknown_signer':
      return `This key was signed with a Bitopi signing key this version of AETERNA CRM doesn’t know yet. Install the latest version from ${SITE}, then enter it again.`
    case 'development_key':
      return 'This is a development key, made for testing AETERNA CRM, and an installed copy doesn’t accept it. Enter the key Bitopi sent the firm.'
    case 'not_configured':
      return `This copy of AETERNA CRM can’t check licence keys yet. Contact Bitopi on ${SUPPORT}.`
    case 'newer_version':
      return `This key needs a newer version of AETERNA CRM. Install the latest version from ${SITE}, then enter it again.`
    case 'other_product':
      return 'This key is for a different Bitopi product, not AETERNA CRM.'
    case 'unreadable':
      return `This key can’t be read by this version of AETERNA CRM. Contact Bitopi on ${SUPPORT}.`
    case 'revoked':
      return `Bitopi has withdrawn this key (it was refunded, replaced or reported lost), so it no longer works. Enter the firm’s current key, or contact Bitopi on ${SUPPORT}.`
    case 'other_pc':
      return `This key was made for a different PC. This PC’s machine code is ${machineCode}: send it to Bitopi for a key that works here.`
    case 'clock_reset_needs_pc':
      return `A clock reset key is made for one PC. Send Bitopi this PC’s machine code, ${machineCode}, for one that works here.`
    case 'already_entered':
      return 'This key is already entered on this PC, so there’s nothing more to do.'
    case 'serial_conflict':
      return `A different key with the same licence number is already entered on this PC. Contact Bitopi on ${SUPPORT}.`
    case 'ended': {
      const span = detail.coveredFrom && detail.coveredTo ? `covered ${formatCivilDate(detail.coveredFrom)} to ${formatCivilDate(detail.coveredTo)}` : 'has run its course'
      return `This key ${span}, so its days ended before it was entered here and it can’t add any time. Enter the firm’s current key: if the firm has renewed, it is in Bitopi’s latest email.`
    }
    case 'storage':
      return 'The licence couldn’t be saved on this PC. Check there is free disk space, then try again.'
  }
}

const PROBLEM_CODE: Partial<Record<LicenceKeyProblem, ErrorCode>> = {
  already_entered: 'conflict',
  serial_conflict: 'conflict',
  not_configured: 'unavailable',
  storage: 'unavailable'
}

/** A key that can't be used, with why. The registry turns it into its Result (field 'key'). */
export class LicenceKeyError extends UserFacingError {
  readonly problem: LicenceKeyProblem

  constructor(problem: LicenceKeyProblem, detail: ProblemDetail) {
    super(PROBLEM_CODE[problem] ?? 'invalid', problemMessage(problem, detail), 'key')
    this.name = 'LicenceKeyError'
    this.problem = problem
  }
}

// ── The service ─────────────────────────────────────────────────────────────

export interface LicenceServiceOptions {
  /** The practice database: it holds one copy of the state and the key history. */
  db: Db
  /**
   * The database is in a folder several PCs share (a network root with the
   * `networkFolders` switch on, 07 §56.6): its copy is marked shared, so it
   * carries licence keys only and is never checked against this PC's seal.
   * Off by default.
   */
  sharedDatabase?: boolean
  /** The other copies: the data folder's file, the file beside it, and the marker outside every app folder. */
  sinks: MarkerSink[]
  machine: MachineIdentity
  /** Signing-key id → base64url raw Ed25519 public key. */
  trustedKeys: Readonly<Record<number, string>>
  /** `${signingKeyId}:${serial}` of withdrawn keys. */
  revoked?: ReadonlySet<string>
  /** The development key (id and public key), so its keys are named as such even where it isn't trusted. */
  developmentKey?: { id: number; publicKey: string } | null
  /** A copy run from source, which trusts the development key too. */
  development?: boolean
  now?: () => Date
  log?: Logger
  trialDays?: number
  reminderDays?: number
  graceDays?: number
}

interface VerifiedKey {
  id: string
  canonical: string
  payload: LicencePayload
  development: boolean
}

type Verification = { ok: true; key: VerifiedKey } | { ok: false; problem: LicenceKeyProblem }

interface Evaluation {
  engine: EngineStatus
  today: CivilDate
  effective: Date
  clockWarning: boolean
}

const FIRM_WORDS: Record<string, string> = { and: '', limited: 'ltd', company: 'co', 'l.l.p': 'llp', 'l.l.p.': 'llp', 'p.l.c': 'plc', 'p.l.c.': 'plc' }

/**
 * A firm's name reduced to what tells firms apart, so 'Alder & Birch Limited'
 * and 'Alder and Birch Ltd' compare equal: case, accents' composition,
 * punctuation, '&' or 'and', 'Limited' or 'Ltd', 'Company' or 'Co'.
 */
export function comparableFirmName(name: string): string {
  return name
    .normalize('NFC')
    .toLocaleLowerCase('en-GB')
    .replace(/&/g, ' and ')
    .split(/\s+/)
    .map((w) => FIRM_WORDS[w] ?? w)
    .join('')
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

/** The start of the hour: the latest time seen is kept to the hour, so it is saved at most hourly. */
export const hourOf = (d: Date): string => new Date(Math.floor(d.getTime() / HOUR_MS) * HOUR_MS).toISOString()

const later = (a: string | null, b: string): string => (a && Date.parse(a) > Date.parse(b) ? a : b)

export class LicenceService {
  readonly machineCode: string
  readonly development: boolean
  private readonly db: Db
  private readonly machine: Uint8Array
  private readonly sealKey: Buffer
  private readonly signers = new Map<number, KeyObject>()
  private readonly devVerifier: { id: number; key: KeyObject } | null
  private readonly revoked: ReadonlySet<string>
  private readonly now: () => Date
  private readonly log: Logger
  private readonly trialDays: number
  private readonly reminderDays: number
  private readonly graceDays: number
  private readonly sinks: MarkerSink[]
  /** What each copy held when last read or written, so an unchanged copy isn't written again. */
  private readonly lastSeen = new Map<string, string | null>()
  private readonly verified = new Map<string, Verification>()
  private markers: Markers = { ...EMPTY_MARKERS, keys: [] }
  /** This PC's identity couldn't be read and no copy's seal could be checked: copies are left as they are. */
  private holdWrites = false
  private snapshot: string | null = null

  constructor(private readonly opts: LicenceServiceOptions) {
    this.db = opts.db
    this.machine = machineCodeBytes(opts.machine.id)
    this.machineCode = formatMachineCode(this.machine)
    this.sealKey = stateKey(opts.machine.id)
    this.revoked = opts.revoked ?? new Set()
    this.now = opts.now ?? (() => new Date())
    this.log = opts.log ?? nullLogger
    this.trialDays = opts.trialDays ?? TRIAL_DAYS
    this.reminderDays = opts.reminderDays ?? REMINDER_DAYS
    this.graceDays = opts.graceDays ?? GRACE_DAYS
    this.development = opts.development ?? false
    this.sinks = [dbSink(opts.db, { shared: opts.sharedDatabase === true }), ...opts.sinks]
    for (const [id, key] of Object.entries(opts.trustedKeys)) {
      try {
        this.signers.set(Number(id), publicKeyFromRaw(fromBase64Url(key)))
      } catch {
        this.log.warn(`Trusted signing key ${id} isn’t a valid Ed25519 public key, so it was ignored.`)
      }
    }
    let dev: { id: number; key: KeyObject } | null = null
    if (opts.developmentKey) {
      try {
        dev = { id: opts.developmentKey.id, key: publicKeyFromRaw(fromBase64Url(opts.developmentKey.publicKey)) }
      } catch {
        dev = null
      }
    }
    this.devVerifier = dev
    if (this.development && dev && !this.signers.has(dev.id)) this.signers.set(dev.id, dev.key)
    this.load()
  }

  // ── Reading and writing the copies ────────────────────────────────────────

  private load(): void {
    const now = this.now()
    const copies = this.sinks.map((s) => {
      try {
        const text = s.read()
        this.lastSeen.set(s.name, text)
        return open(text, this.sealKey, s)
      } catch (err) {
        this.log.warn(`The licence state in the ${s.name} couldn’t be read.`, err)
        this.lastSeen.delete(s.name)
        return null
      }
    })
    const fallback = this.opts.machine.source === 'fallback'
    const merged = merge(copies, { trustUnsealed: fallback })
    if (merged.tampered) this.log.warn('A copy of the licence state failed its seal check (edited, or copied from another PC), so it was ignored.')
    if (fallback) this.log.warn('This PC’s identity couldn’t be read from the operating system; a fallback was used.')
    this.holdWrites = fallback && merged.present > 0 && merged.valid === 0
    const m = merged.markers
    if (!m.trialStartedOn) {
      const firstDay = todayInLondon(new Date(Math.max(now.getTime(), m.highWater ? Date.parse(m.highWater) || 0 : 0)))
      m.trialStartedOn = firstDay
      this.log.info(`First run on this PC: the free trial starts on ${firstDay}.`)
    }
    m.highWater = later(m.highWater, hourOf(now))
    this.markers = m
    for (const k of m.keys) this.verified.set(k, this.verification(k))
    this.persist()
    this.snapshot = this.snapshotOf(this.evaluate(now))
  }

  /** Writes the state to every copy that doesn't already hold it. Returns how many copies hold it afterwards. */
  private persist(options: { skip?: string } = {}): number {
    const text = seal(this.markers, this.sealKey)
    let holding = 0
    for (const s of this.sinks) {
      if (this.lastSeen.get(s.name) === text) {
        holding += 1
        continue
      }
      if (this.holdWrites || s.name === options.skip) continue
      try {
        s.write(text)
        this.lastSeen.set(s.name, text)
        holding += 1
      } catch (err) {
        this.log.warn(`The licence state couldn’t be saved in the ${s.name}.`, err)
      }
    }
    return holding
  }

  // ── Checking keys ─────────────────────────────────────────────────────────

  private problem(problem: LicenceKeyProblem, covered?: { from: CivilDate; to: CivilDate }): LicenceKeyError {
    return new LicenceKeyError(problem, { machineCode: this.machineCode, coveredFrom: covered?.from, coveredTo: covered?.to })
  }

  private verification(input: string): Verification {
    try {
      return { ok: true, key: this.verify(input) }
    } catch (err) {
      if (err instanceof LicenceKeyError) return { ok: false, problem: err.problem }
      throw err
    }
  }

  /** The key, verified, or a LicenceKeyError saying why it can't be used. */
  verify(input: string): VerifiedKey {
    const parts = splitKey(input)
    if (!parts) throw this.problem(isLegacyKey(input) ? 'older_format' : 'format')
    const signingKeyId = parts.payload[0] & 15
    const signed = signingInput(parts.payload)
    const dev = this.devVerifier && this.devVerifier.id === signingKeyId && verifyEd25519(this.devVerifier.key, signed, parts.signature)
    if (dev && !this.development) throw this.problem('development_key')
    if (this.signers.size === 0) throw this.problem('not_configured')
    const signer = this.signers.get(signingKeyId)
    if (!signer) throw this.problem(parts.payload[0] >> 4 === FORMAT_VERSION ? 'unknown_signer' : 'not_bitopi')
    if (!verifyEd25519(signer, signed, parts.signature)) throw this.problem('not_bitopi')
    // Only authentic keys reach the content checks, so a typing slip never gives a misleading message.
    const decoded = decodePayload(parts.payload)
    if ('problem' in decoded) {
      if (decoded.problem === 'unsupported_version') throw this.problem('newer_version')
      if (decoded.problem === 'wrong_product') throw this.problem('other_product')
      throw this.problem('unreadable')
    }
    const payload = decoded.payload
    const id = `${payload.signingKeyId}:${payload.serial}`
    if (this.revoked.has(id)) throw this.problem('revoked')
    if (payload.machine && !payload.machine.every((b, i) => b === this.machine[i])) throw this.problem('other_pc')
    return { id, canonical: parts.canonical, payload, development: !!dev }
  }

  private storedIds(): Map<string, string> {
    const ids = new Map<string, string>()
    for (const k of this.markers.keys) {
      const p = splitKey(k)
      if (p) ids.set(keyIdOf(p.payload), p.canonical)
    }
    return ids
  }

  private refuseIfEntered(key: VerifiedKey): void {
    const existing = this.storedIds()
    if (existing.has(key.id)) throw this.problem(existing.get(key.id) === key.canonical ? 'already_entered' : 'serial_conflict')
  }

  /**
   * What stops an authentic key being entered here: entered already, a clock
   * reset key made for no PC in particular, or a licence key whose days were
   * all over before it was entered (it would add nothing).
   */
  private refuseUnusable(key: VerifiedKey, now: Date): void {
    this.refuseIfEntered(key)
    const p = key.payload
    if (p.type === 'clock_reset') {
      if (!p.machine) throw this.problem('clock_reset_needs_pc')
      return
    }
    const lastDay = addDays(endOf(p.startsOn, p.term), -1)
    if (lastDay < this.evaluate(now).today) throw this.problem('ended', { from: p.startsOn, to: lastDay })
  }

  // ── Working out the status ────────────────────────────────────────────────

  private termKeys(extra?: VerifiedKey): TermKey[] {
    const keys: VerifiedKey[] = []
    for (const v of this.verified.values()) if (v.ok && v.key.payload.type === 'term') keys.push(v.key)
    if (extra && extra.payload.type === 'term') keys.push(extra)
    return keys.map((k) => ({
      id: k.id,
      signingKeyId: k.payload.signingKeyId,
      serial: k.payload.serial,
      term: k.payload.term,
      issuedOn: k.payload.issuedOn,
      startsOn: k.payload.startsOn,
      machineBound: k.payload.machine !== null,
      firm: k.payload.firm
    }))
  }

  private evaluate(now: Date, options: { extra?: VerifiedKey; highWater?: string | null } = {}): Evaluation {
    const sealed = options.highWater !== undefined ? options.highWater : this.markers.highWater
    const highWater = sealed ? Date.parse(sealed) : Number.NaN
    const effective = new Date(Number.isFinite(highWater) ? Math.max(now.getTime(), highWater) : now.getTime())
    const clockWarning = Number.isFinite(highWater) && highWater - now.getTime() > CLOCK_TOLERANCE_HOURS * HOUR_MS
    const today = todayInLondon(effective)
    const engine = computeStatus({
      keys: this.termKeys(options.extra),
      trialStartedOn: this.markers.trialStartedOn,
      today,
      trialDays: this.trialDays,
      reminderDays: this.reminderDays,
      graceDays: this.graceDays
    })
    return { engine, today, effective, clockWarning }
  }

  private snapshotOf(e: Evaluation): string {
    return [e.engine.state, e.engine.active, e.engine.remind, e.today, e.engine.validUntil, e.engine.licensedTo].join('|')
  }

  private toStatus(e: Evaluation): LicenceStatus {
    const forfeited = this.markers.trialStartedOn === TRIAL_FORFEITED
    return {
      state: e.engine.state,
      readOnly: !e.engine.active,
      validUntil: e.engine.validUntil,
      daysRemaining: e.engine.daysRemaining,
      periodDays: e.engine.periodDays,
      remind: e.engine.remind,
      trialStartedOn: forfeited ? null : e.engine.trialStartedOn,
      trialEndsOn: forfeited ? null : e.engine.trialEndsOn,
      pendingFrom: e.engine.pendingFrom,
      graceEndsOn: e.engine.graceEndsOn,
      licensedTo: e.engine.licensedTo,
      today: e.today,
      clockWarning: e.clockWarning,
      trialForfeited: forfeited,
      configured: this.signers.size > 0,
      development: this.development,
      trialChosenAt: this.trialChosenAt()
    }
  }

  /** Where the licence stands now. */
  status(now: Date = this.now()): LicenceStatus {
    return this.toStatus(this.evaluate(now))
  }

  /** For the IPC gate on every write: pure, no I/O. */
  isReadOnly(now: Date = this.now()): boolean {
    return !this.evaluate(now).engine.active
  }

  /** The firm the licence names (current, last or next), or null when no key has been entered. */
  holder(now: Date = this.now()): string | null {
    return this.evaluate(now).engine.licensedTo
  }

  /** At least one key that counts here has been entered. */
  hasLicenceKey(): boolean {
    return this.termKeys().length > 0
  }

  /**
   * The SHA-256 hex of the canonical licence key that applies now, for
   * HMRC's Gov-Vendor-License-IDs header (07 §26.4, C7.9), or null on the
   * trial before any key is entered. Only the hash leaves the service for
   * the headers; the key itself goes to one place only, main's HMRC
   * settings, through activeKeyText (gate.ts, currentLicenceKey).
   */
  activeKeyHash(now: Date = this.now()): string | null {
    const key = this.activeKey(now)
    return key ? createHash('sha256').update(key.canonical, 'utf8').digest('hex') : null
  }

  /**
   * The canonical text of the licence key that applies now (the one
   * activeKeyHash hashes), the form the vendor's tool seals an HMRC block
   * to and openHmrcBlock opens it against (OD-32 (a), C7.1a), or null on
   * the trial before any key is entered. Its one caller is main's HMRC
   * settings (enterLicenceSecret, through gate.ts's currentLicenceKey); it
   * is never sent to the renderer, logged or audited.
   */
  activeKeyText(now: Date = this.now()): string | null {
    return this.activeKey(now)?.canonical ?? null
  }

  /**
   * The key the licence names now, chosen as the engine chooses the firm
   * (licensedTo): the newest key covering today; otherwise, on the trial,
   * the next key to start, or the last to end; otherwise the last to end,
   * or the next to start.
   */
  private activeKey(now: Date): VerifiedKey | null {
    const byId = new Map<string, VerifiedKey>()
    for (const v of this.verified.values()) if (v.ok && v.key.payload.type === 'term') byId.set(v.key.id, v.key)
    if (byId.size === 0) return null
    const e = this.evaluate(now)
    const today = e.today
    const intervals = timeline(this.termKeys())
    const newest = (list: Interval[]): VerifiedKey | null =>
      list
        .map((i) => byId.get(i.keyId))
        .filter((k): k is VerifiedKey => !!k)
        .sort((a, b) => b.payload.issuedOn.localeCompare(a.payload.issuedOn) || b.payload.signingKeyId - a.payload.signingKeyId || b.payload.serial - a.payload.serial)[0] ?? null
    const covering = intervals.filter((i) => i.start <= today && today < i.end)
    if (covering.length) return newest(covering)
    const ended = intervals.filter((i) => i.end <= today)
    const lastEnd = ended.map((i) => i.end).sort().at(-1)
    const last = newest(ended.filter((i) => i.end === lastEnd))
    const pending = intervals.filter((i) => i.start > today)
    const next = newest(pending.filter((i) => i.start === pending[0]?.start))
    return e.engine.state === 'trial' || e.engine.state === 'trial_expired' ? (next ?? last) : (last ?? next)
  }

  private trialChosenAt(): string | null {
    try {
      const v = getSetting<{ at?: unknown }>(this.db, 'licence', 'trialChosen')
      return v && typeof v.at === 'string' ? v.at : null
    } catch {
      return null
    }
  }

  // ── Entering a key ────────────────────────────────────────────────────────

  private describe(key: VerifiedKey): Omit<LicenceKeyPreview, 'validUntilAfter' | 'startsLater' | 'firmNameDiffers' | 'firmOnRecord'> {
    const p = key.payload
    return {
      id: key.id,
      serial: serialLabel(p.signingKeyId, p.serial),
      kind: p.type,
      firm: p.firm,
      term: p.type === 'term' ? termLabel(p.term) : 'Clock reset',
      issuedOn: p.issuedOn,
      startsOn: p.startsOn,
      validUntil: p.type === 'term' ? addDays(endOf(p.startsOn, p.term), -1) : p.issuedOn,
      machineBound: p.machine !== null,
      development: key.development
    }
  }

  private firmDiffers(keyFirm: string, firmOnRecord: string | null): boolean {
    if (!keyFirm || !firmOnRecord) return false
    return comparableFirmName(keyFirm) !== comparableFirmName(firmOnRecord)
  }

  /** What a key says and what entering it would do, or a LicenceKeyError saying why it can't be used. */
  check(input: string, firmOnRecord: string | null = null, now: Date = this.now()): LicenceKeyPreview {
    const key = this.verify(input)
    this.refuseUnusable(key, now)
    const after =
      key.payload.type === 'clock_reset' ? this.evaluate(now, { highWater: hourOf(now) }) : this.evaluate(now, { extra: key })
    const differs = key.payload.type === 'term' && this.firmDiffers(key.payload.firm, firmOnRecord)
    return {
      ...this.describe(key),
      validUntilAfter: after.engine.validUntil,
      startsLater: key.payload.type === 'term' && key.payload.startsOn > after.today,
      firmNameDiffers: differs,
      firmOnRecord: differs ? firmOnRecord : null
    }
  }

  /**
   * Enters a key on this PC: the database's copy, the key's history row, the
   * audit entry (and marking renewal reminders done) in one transaction,
   * then the other copies.
   */
  activate(input: string, actor: Actor, firmOnRecord: string | null = null, now: Date = this.now()): LicenceActivation {
    const key = this.verify(input)
    this.refuseUnusable(key, now)
    const before = this.toStatus(this.evaluate(now))
    const previous: Markers = { ...this.markers, keys: [...this.markers.keys] }
    this.markers = {
      ...this.markers,
      keys: [...this.markers.keys, key.canonical].sort(),
      highWater: key.payload.type === 'clock_reset' ? hourOf(now) : this.markers.highWater
    }
    this.verified.set(key.canonical, { ok: true, key })
    const afterEval = this.evaluate(now)
    const after = this.toStatus(afterEval)
    const described = this.describe(key)
    const text = seal(this.markers, this.sealKey)
    try {
      this.db.transaction(() => {
        dbSink(this.db).write(text)
        this.db
          .prepare(
            `INSERT INTO licence_keys (key_id, serial, kind, firm, term, issued_on, starts_on, valid_until, machine_bound, entered_at, entered_by, entered_by_name)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (key_id) DO UPDATE SET entered_at = excluded.entered_at, entered_by = excluded.entered_by, entered_by_name = excluded.entered_by_name`
          )
          .run(
            key.id,
            described.serial,
            described.kind,
            described.firm,
            described.term,
            described.issuedOn,
            described.startsOn,
            described.validUntil,
            described.machineBound ? 1 : 0,
            now.toISOString(),
            actor.id,
            actor.name
          )
        if (!after.readOnly && !after.remind) completeSubject(this.db, RENEWAL_SUBJECT, now)
        recordChange(
          this.db,
          actor,
          {
            action: 'licence.activate',
            entity: 'licence_key',
            entityId: key.id,
            summary:
              key.payload.type === 'clock_reset'
                ? `Entered clock reset key ${described.serial}`
                : `Entered licence key ${described.serial} for ${described.firm}, covering ${formatCivilDate(described.startsOn)} to ${formatCivilDate(described.validUntil)}`,
            before: { state: before.state, validUntil: before.validUntil, licensedTo: before.licensedTo },
            after: {
              serial: described.serial,
              firm: described.firm,
              term: described.term,
              startsOn: described.startsOn,
              validUntil: described.validUntil,
              state: after.state,
              licenceValidUntil: after.validUntil
            }
          },
          now
        )
      })()
    } catch (err) {
      this.markers = previous
      this.verified.delete(key.canonical)
      this.log.error('A licence key couldn’t be saved in the database.', err)
      throw this.problem('storage')
    }
    this.lastSeen.set('database', text)
    this.persist()
    this.snapshot = this.snapshotOf(afterEval)
    const differs = key.payload.type === 'term' && this.firmDiffers(key.payload.firm, firmOnRecord)
    return {
      kind: key.payload.type,
      added: key.payload.type === 'clock_reset' ? 'Clock check reset' : termLabel(key.payload.term),
      previousValidUntil: before.state === 'licensed' || before.state === 'grace' ? before.validUntil : null,
      newValidUntil: after.validUntil,
      licensedTo: key.payload.type === 'term' ? key.payload.firm : after.licensedTo,
      firmNameDiffers: differs,
      status: after
    }
  }

  /** The setup wizard's choice: carry on with the free trial for now. */
  chooseTrial(actor: Actor, now: Date = this.now()): LicenceStatus {
    const s = this.status(now)
    if (s.state !== 'trial') {
      const message =
        s.state === 'trial_expired'
          ? `The free trial on this PC ${s.trialEndsOn ? `ended on ${formatCivilDate(s.trialEndsOn)}` : 'has already been used'}. Enter the firm’s licence key to make changes.`
          : 'A licence key is already entered on this PC, so there’s no need for the trial.'
      throw new UserFacingError('conflict', message)
    }
    if (s.trialChosenAt) return s
    this.db.transaction(() => {
      setSetting(this.db, 'licence', 'trialChosen', { at: now.toISOString(), by: actor.id }, actor.id)
      recordChange(
        this.db,
        actor,
        {
          action: 'licence.chooseTrial',
          entity: 'licence',
          summary: `Chose the free trial, which runs until ${formatCivilDate(s.validUntil)}`,
          after: { trialStartedOn: s.trialStartedOn, trialEndsOn: s.trialEndsOn }
        },
        now
      )
    })()
    return this.status(now)
  }

  // ── Keeping time and reminders ────────────────────────────────────────────

  /**
   * Seals the latest time seen (to the hour) and says whether anything the
   * screens show has changed since the last look: a new day, the trial or
   * licence ending, grace beginning.
   */
  tick(now: Date = this.now()): { changed: boolean; status: LicenceStatus } {
    const hour = hourOf(now)
    if (!this.markers.highWater || Date.parse(hour) > Date.parse(this.markers.highWater)) {
      this.markers = { ...this.markers, highWater: hour }
      this.persist()
    }
    const e = this.evaluate(now)
    const snap = this.snapshotOf(e)
    const changed = snap !== this.snapshot
    this.snapshot = snap
    return { changed, status: this.toStatus(e) }
  }

  /** The status once a day while a reminder is due (30 days or fewer left, or in grace), otherwise null. */
  takeReminder(now: Date = this.now()): LicenceStatus | null {
    const s = this.status(now)
    if (!s.remind || s.readOnly || this.markers.lastReminderOn === s.today) return null
    this.markers = { ...this.markers, lastReminderOn: s.today }
    this.persist()
    return s
  }

  // ── The key history ───────────────────────────────────────────────────────

  private noteFor(problem: LicenceKeyProblem): { standing: LicenceKeyStanding; note: string } {
    switch (problem) {
      case 'revoked':
        return { standing: 'withdrawn', note: 'Bitopi has withdrawn this key (refunded, replaced or reported lost), so it no longer counts.' }
      case 'development_key':
        return { standing: 'not_accepted', note: 'A development key: only copies run from source accept it.' }
      case 'other_pc':
        return { standing: 'not_accepted', note: 'Made for a different PC, so it doesn’t count here.' }
      case 'unknown_signer':
        return { standing: 'not_accepted', note: 'Signed with a Bitopi signing key this version doesn’t know. Install the latest version.' }
      case 'not_configured':
        return { standing: 'not_accepted', note: 'This copy can’t check licence keys yet.' }
      default:
        return { standing: 'not_accepted', note: 'This version of AETERNA CRM can’t use this key.' }
    }
  }

  /** Every key held on this PC, newest first, with who entered it and whether it counts. */
  keys(now: Date = this.now()): LicenceKeyRecord[] {
    const today = this.evaluate(now).today
    const rows = this.db
      .prepare('SELECT key_id, entered_at, entered_by_name, u.name AS current_name FROM licence_keys k LEFT JOIN users u ON u.id = k.entered_by')
      .all() as Array<{ key_id: string; entered_at: string; entered_by_name: string | null; current_name: string | null }>
    const entered = new Map(rows.map((r) => [r.key_id, r]))
    const out: LicenceKeyRecord[] = []
    for (const canonical of this.markers.keys) {
      const parts: KeyParts | null = splitKey(canonical)
      if (!parts) continue
      const decoded = decodePayload(parts.payload)
      if ('problem' in decoded) continue
      const p = decoded.payload
      const v = this.verified.get(canonical) ?? this.verification(canonical)
      const id = `${p.signingKeyId}:${p.serial}`
      const validUntil = p.type === 'term' ? addDays(endOf(p.startsOn, p.term), -1) : p.issuedOn
      let standing: LicenceKeyStanding
      let note: string | null = null
      if (!v.ok) ({ standing, note } = this.noteFor(v.problem))
      else if (p.type === 'clock_reset') standing = 'clock_reset'
      else standing = p.startsOn > today ? 'upcoming' : validUntil < today ? 'ended' : 'current'
      const row = entered.get(id)
      out.push({
        id,
        serial: serialLabel(p.signingKeyId, p.serial),
        kind: p.type,
        firm: p.firm,
        term: p.type === 'term' ? termLabel(p.term) : 'Clock reset',
        issuedOn: p.issuedOn,
        startsOn: p.startsOn,
        validUntil,
        machineBound: p.machine !== null,
        standing,
        note,
        enteredAt: row?.entered_at ?? null,
        enteredBy: row ? (row.current_name ?? row.entered_by_name) : null,
        development: v.ok ? v.key.development : v.problem === 'development_key'
      })
    }
    return out.sort((a, b) => b.startsOn.localeCompare(a.startsOn) || b.issuedOn.localeCompare(a.issuedOn) || b.id.localeCompare(a.id))
  }
}
