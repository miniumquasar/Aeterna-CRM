/**
 * What the Licence Desk's window may ask of its main process, and the shapes
 * that come back. The main process does all the work with the licensing
 * folder and the signing key; the window never sees the passphrase again once
 * it has been typed, nor the signing key itself.
 */

export type Result<T> = { ok: true; data: T } | { ok: false; error: string }

export interface SigningKeyInfo {
  keyId: number
  publicKey: string
  createdAt: string
}

export interface DeskStatus {
  /** The licensing folder in use. */
  home: string
  keys: SigningKeyInfo[]
  /** Whether the passphrase has been given, so keys can be signed. */
  unlocked: boolean
  /** Minutes without use after which the Desk locks itself. */
  lockMinutes: number
  registerLines: number
  /** Set when the register fails its integrity check: nothing can be issued until it is restored. */
  registerProblem: string | null
  version: string
}

/** A key just issued or shown, with what to send the firm. */
export interface IssuedKey {
  label: string
  keyId: number
  serial: number
  type: 'term' | 'clock_reset'
  firm: string
  description: string
  startsOn: string
  validUntil: string
  machineCode: string | null
  reference: string | null
  key: string
  /** The message with the key, ready for an email. */
  emailBody: string
  emailSubject: string
}

export interface IssueInput {
  firm: string
  /** "12m", "1y", "30d" … */
  term: string
  startsOn: string | null
  machine: string | null
  reference: string | null
  /** The firm already has a licence, and this really is a different firm of the same name. */
  newAccount: boolean
}

export interface RenewInput {
  serial: number
  keyId: number
  term: string
  startsOn: string | null
  reference: string | null
}

export interface ReplaceInput {
  serial: number
  keyId: number
  firm: string
  reference: string | null
}

export interface WithdrawInput {
  serial: number
  keyId: number
  reason: string
}

export interface ClockResetInput {
  machine: string
  serial: number | null
  keyId: number | null
  reference: string | null
}

export type CheckResult =
  | { ok: false; reason: 'legacy' | 'incomplete' | 'no_signing_key' | 'invalid'; message: string }
  | {
      ok: true
      label: string
      type: 'term' | 'clock_reset'
      firm: string
      termLabel: string
      issuedOn: string
      startsOn: string
      validUntil: string
      machineCode: string | null
      withdrawn: string | null
      machineMatches: boolean | null
    }

export interface FirmKeyRow {
  label: string
  keyId: number
  serial: number
  type: 'term' | 'clock_reset'
  firm: string
  issuedOn: string
  startsOn: string
  validUntil: string
  machineCode: string | null
  reference: string | null
  withdrawn: string | null
}

export interface FirmRow {
  account: string
  firm: string
  coveredUntil: string | null
  /** current: covered today or later; ended: every key's end has passed; withdrawn: no key left that counts. */
  standing: 'current' | 'ended' | 'withdrawn'
  current: { keyId: number; serial: number; label: string } | null
  keys: FirmKeyRow[]
}

export interface TrustFile {
  text: string
  signingKeys: number
  withdrawn: number
}

export interface DeskApi {
  status(): Promise<Result<DeskStatus>>
  chooseFolder(): Promise<Result<DeskStatus>>
  setUp(input: { passphrase: string; repeat: string; keyId: number }): Promise<Result<DeskStatus>>
  unlock(passphrase: string): Promise<Result<DeskStatus>>
  lock(): Promise<Result<DeskStatus>>
  issue(input: IssueInput): Promise<Result<IssuedKey>>
  renew(input: RenewInput): Promise<Result<IssuedKey & { endedOn: string | null }>>
  replace(input: ReplaceInput): Promise<Result<IssuedKey & { replaced: string }>>
  withdraw(input: WithdrawInput): Promise<Result<{ label: string; firm: string }>>
  clockReset(input: ClockResetInput): Promise<Result<IssuedKey>>
  show(input: { serial: number; keyId: number }): Promise<Result<IssuedKey & { withdrawn: string | null }>>
  check(input: { key: string; machine: string | null }): Promise<Result<CheckResult>>
  firms(filter: string): Promise<Result<FirmRow[]>>
  /** Firms whose licence ends in the next `days` days, soonest first. */
  due(days: number): Promise<Result<FirmRow[]>>
  trustFile(): Promise<Result<TrustFile>>
  saveTrustFile(): Promise<Result<{ path: string | null; signingKeys: number; withdrawn: number }>>
  copy(text: string): Promise<Result<null>>
  email(input: { to: string; subject: string; body: string }): Promise<Result<null>>
  /** Called when the Desk locks itself after a spell of no use. Returns a function that stops listening. */
  onLocked(callback: () => void): () => void
}

export const DESK_CHANNELS = [
  'desk:status', 'desk:choose-folder', 'desk:set-up', 'desk:unlock', 'desk:lock', 'desk:issue', 'desk:renew', 'desk:replace', 'desk:withdraw',
  'desk:clock-reset', 'desk:show', 'desk:check', 'desk:firms', 'desk:due', 'desk:trust-file', 'desk:save-trust-file', 'desk:copy', 'desk:email'
] as const

export type DeskChannel = (typeof DESK_CHANNELS)[number]

/** The subject of the email that carries a key. */
export const EMAIL_SUBJECT = 'Your AETERNA CRM licence key'
