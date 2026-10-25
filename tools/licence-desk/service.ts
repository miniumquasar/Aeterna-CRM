/**
 * The Licence Desk's work, without Electron: everything the window can ask
 * for, over the licensing folder, using the same operations as the commands
 * (tools/licence-generator/operations.ts). main.ts wires it to the window;
 * tests drive it directly.
 *
 *   the folder      ~/.aeterna-licensing unless another is chosen; the same
 *                   one the commands use, so both share one register
 *   the passphrase  held only here, while unlocked, and dropped on lock; the
 *                   window never sees it again once typed, nor the key itself
 *   locking         after `lockMinutes` without use, or by hand
 *   dates           "today" comes from the clock, or from the caller in tests
 */
import { addDays, isIsoDate, todayIso } from '../../src/main/import/core/rules'
import { parseTerm } from '../licence-generator/issue'
import type { KeyRecord } from '../licence-generator/register'
import {
  checkKey,
  checkPassphrase,
  clockResetKey,
  createSigningKey,
  describe,
  emailBody,
  ExistingFirmError,
  firms,
  issueLicence,
  keyIdOrNewest,
  loadVault,
  longDate,
  machineCode,
  readRecords,
  renewLicence,
  replaceLicence,
  serialLabel,
  showKey,
  signingKeyIds,
  trustFileText,
  withdrawKey
} from '../licence-generator/operations'
import {
  EMAIL_SUBJECT,
  type CheckResult,
  type ClockResetInput,
  type DeskStatus,
  type FirmRow,
  type IssuedKey,
  type IssueInput,
  type RenewInput,
  type ReplaceInput,
  type Result,
  type TrustFile,
  type WithdrawInput
} from './api'

export const MIN_PASSPHRASE = 12

export interface DeskOptions {
  home: string
  version: string
  lockMinutes?: number
  /** Today, as YYYY-MM-DD; the clock's date unless given. */
  today?: () => string
}

const ok = <T>(data: T): Result<T> => ({ ok: true, data })
const fail = (error: string): Result<never> => ({ ok: false, error })

/** Runs `fn`, turning a thrown error into a message for the window. */
function attempt<T>(fn: () => T): Result<T> {
  try {
    return ok(fn())
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err))
  }
}

const text = (v: string | null | undefined): string | null => (v && v.trim() ? v.trim() : null)

function dateOrNull(v: string | null | undefined, what: string): string | null {
  const t = text(v)
  if (t === null) return null
  if (!isIsoDate(t)) throw new Error(`${what} isn’t a date`)
  return t
}

function whole(n: unknown, what: string): number {
  const v = typeof n === 'number' ? n : Number(n)
  if (!Number.isInteger(v) || v < 1) throw new Error(`Give ${what}`)
  return v
}

export const issuedKey = (r: KeyRecord): IssuedKey => ({
  label: serialLabel(r.keyId, r.serial),
  keyId: r.keyId,
  serial: r.serial,
  type: r.type,
  firm: r.firm,
  description: describe(r),
  startsOn: r.startsOn,
  validUntil: r.validUntil,
  machineCode: r.machineCode,
  reference: r.reference,
  key: r.key,
  emailBody: emailBody(r),
  emailSubject: EMAIL_SUBJECT
})

export class DeskService {
  home: string
  private passphrase: string | null = null
  readonly lockMinutes: number
  private readonly version: string
  private readonly today: () => string

  constructor(o: DeskOptions) {
    this.home = o.home
    this.version = o.version
    this.lockMinutes = o.lockMinutes ?? 10
    this.today = o.today ?? (() => todayIso())
  }

  get unlocked(): boolean {
    return this.passphrase !== null
  }

  status(): Result<DeskStatus> {
    return attempt(() => {
      const keys = signingKeyIds(this.home).map((keyId) => {
        const v = loadVault(this.home, keyId)
        return { keyId, publicKey: v.publicKey, createdAt: v.createdAt }
      })
      let registerLines = 0
      let registerProblem: string | null = null
      try {
        registerLines = readRecords(this.home).length
      } catch (err) {
        registerProblem = err instanceof Error ? err.message : String(err)
      }
      return { home: this.home, keys, unlocked: this.unlocked, lockMinutes: this.lockMinutes, registerLines, registerProblem, version: this.version }
    })
  }

  /** Another folder (a backup drive, say). Locks, since its key may need another passphrase. */
  useFolder(dir: string): Result<DeskStatus> {
    this.home = dir
    this.lock()
    return this.status()
  }

  setUp(input: { passphrase: string; repeat: string; keyId: number }): Result<DeskStatus> {
    const r = attempt(() => {
      if ((input.passphrase ?? '').length < MIN_PASSPHRASE) throw new Error(`Choose a passphrase of at least ${MIN_PASSPHRASE} characters`)
      if (input.passphrase !== input.repeat) throw new Error('The two passphrases don’t match')
      createSigningKey(this.home, input.keyId, input.passphrase)
      this.passphrase = input.passphrase
    })
    return r.ok ? this.status() : r
  }

  unlock(passphrase: string): Result<DeskStatus> {
    const r = attempt(() => {
      checkPassphrase(this.home, keyIdOrNewest(this.home), passphrase ?? '')
      this.passphrase = passphrase
    })
    return r.ok ? this.status() : r
  }

  lock(): Result<DeskStatus> {
    this.passphrase = null
    return this.status()
  }

  private signer(): { dir: string; passphrase: string } {
    if (this.passphrase === null) throw new Error('The Desk is locked. Enter the passphrase to issue keys.')
    return { dir: this.home, passphrase: this.passphrase }
  }

  issue(input: IssueInput): Result<IssuedKey> {
    return attempt(() => {
      try {
        const r = issueLicence(this.signer(), {
          firm: input.firm,
          term: parseTerm(input.term || '12m'),
          issuedOn: this.today(),
          startsOn: dateOrNull(input.startsOn, 'The start date') ?? undefined,
          machine: machineCode(input.machine),
          reference: text(input.reference),
          newAccount: input.newAccount
        })
        return issuedKey(r)
      } catch (err) {
        if (err instanceof ExistingFirmError) {
          const e = err.existing
          throw new Error(
            `${e.firm} already has licence ${serialLabel(e.keyId, e.serial)}, covering ${longDate(e.startsOn)} to ${longDate(e.validUntil)}. ` +
              'Renew it from Firms, or tick “A different firm with the same name”.'
          )
        }
        throw err
      }
    })
  }

  renew(input: RenewInput): Result<IssuedKey & { endedOn: string | null }> {
    return attempt(() => {
      const { record, endedOn } = renewLicence(this.signer(), {
        serial: whole(input.serial, 'the licence number'),
        keyId: input.keyId,
        term: parseTerm(input.term || '12m'),
        issuedOn: this.today(),
        startsOn: dateOrNull(input.startsOn, 'The start date') ?? undefined,
        reference: text(input.reference)
      })
      return { ...issuedKey(record), endedOn }
    })
  }

  replace(input: ReplaceInput): Result<IssuedKey & { replaced: string }> {
    return attempt(() => {
      const { record, replaced } = replaceLicence(this.signer(), {
        serial: whole(input.serial, 'the licence number'),
        keyId: input.keyId,
        firm: input.firm,
        issuedOn: this.today(),
        reference: text(input.reference)
      })
      return { ...issuedKey(record), replaced: serialLabel(replaced.keyId, replaced.serial) }
    })
  }

  /** Withdrawing needs no signing key, but the Desk must be unlocked: it changes the register. */
  withdraw(input: WithdrawInput): Result<{ label: string; firm: string }> {
    return attempt(() => {
      this.signer()
      const r = withdrawKey(this.home, { serial: whole(input.serial, 'the licence number'), keyId: input.keyId, reason: input.reason })
      return { label: serialLabel(r.keyId, r.serial), firm: r.firm }
    })
  }

  clockReset(input: ClockResetInput): Result<IssuedKey> {
    return attempt(() =>
      issuedKey(
        clockResetKey(this.signer(), {
          machine: machineCode(input.machine),
          serial: input.serial ?? undefined,
          keyId: input.keyId ?? undefined,
          issuedOn: this.today(),
          reference: text(input.reference)
        })
      )
    )
  }

  show(input: { serial: number; keyId: number }): Result<IssuedKey & { withdrawn: string | null }> {
    return attempt(() => {
      this.signer()
      const { record, withdrawn } = showKey(this.home, { serial: whole(input.serial, 'the licence number'), keyId: input.keyId })
      return { ...issuedKey(record), withdrawn }
    })
  }

  check(input: { key: string; machine: string | null }): Result<CheckResult> {
    return attempt((): CheckResult => {
      const c = checkKey(this.home, input.key ?? '', text(input.machine) ?? undefined)
      if (!c.ok) {
        const message = {
          legacy: 'This is a key from the first version of the licensing (128 characters). The app refuses it: issue a new key covering the same dates.',
          incomplete: 'This isn’t a whole key. Paste all of it: about 170 characters, in groups of 8.',
          no_signing_key: `This key was signed with signing key ${c.keyId}, which isn’t in this folder.`,
          invalid: 'This key fails its signature check: it was changed after it was issued, or wasn’t issued by you.'
        }[c.reason]
        return { ok: false, reason: c.reason, message }
      }
      return {
        ok: true, label: serialLabel(c.keyId, c.serial), type: c.type, firm: c.firm, termLabel: c.termLabel, issuedOn: c.issuedOn,
        startsOn: c.startsOn, validUntil: c.validUntil, machineCode: c.machineCode, withdrawn: c.withdrawn, machineMatches: c.machineMatches
      }
    })
  }

  firms(filter: string): Result<FirmRow[]> {
    return attempt(() => {
      this.signer()
      const today = this.today()
      return firms(this.home, filter).map((f): FirmRow => ({
        account: f.account,
        firm: f.firm,
        coveredUntil: f.coveredUntil,
        standing: f.coveredUntil === null ? 'withdrawn' : f.coveredUntil >= today ? 'current' : 'ended',
        current: f.current ? { keyId: f.current.keyId, serial: f.current.serial, label: serialLabel(f.current.keyId, f.current.serial) } : null,
        keys: f.keys.map(({ record: r, withdrawn }) => ({
          label: serialLabel(r.keyId, r.serial), keyId: r.keyId, serial: r.serial, type: r.type, firm: r.firm, issuedOn: r.issuedOn,
          startsOn: r.startsOn, validUntil: r.validUntil, machineCode: r.machineCode, reference: r.reference, withdrawn
        }))
      }))
    })
  }

  trustFile(): Result<TrustFile> {
    return attempt(() => trustFileText(this.home))
  }

  /** Firms whose licence ends within `days` (and hasn't been renewed beyond it), soonest first. */
  dueForRenewal(days = 30): Result<FirmRow[]> {
    const all = this.firms('')
    if (!all.ok) return all
    const today = this.today()
    const until = addDays(today, days)
    return ok(all.data.filter((f) => f.coveredUntil !== null && f.coveredUntil >= today && f.coveredUntil <= until)
      .sort((a, b) => (a.coveredUntil ?? '').localeCompare(b.coveredUntil ?? '')))
  }
}
