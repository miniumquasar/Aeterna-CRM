/**
 * What the vendor can do with licence keys, as plain functions over the
 * licensing folder: set up a signing key, issue, renew, replace, withdraw,
 * show, check, list, and write the trust file for the app's next release.
 *
 * Both front ends use these, so they behave identically and share one folder:
 *   - the commands (cli.ts, `npm run licence -- …`), for scripts;
 *   - the Licence Desk (tools/licence-desk), the desktop app.
 *
 * Nothing here prompts or prints. The passphrase is given by the caller; a
 * signing key is opened only for the moment it signs, and every new key is
 * checked against the public key before it is recorded.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { addDays, daysBetween } from '../../src/main/import/core/rules'
import { fromBase64Url, publicKeyFromRaw, verifyEd25519 } from '../../src/main/licence/ed25519'
import { endOf } from '../../src/main/licence/engine'
import {
  cleanFirmName, decodePayload, firmBytes, formatMachineCode, isLegacyKey, MAX_FIRM_BYTES, parseMachineCode, signingInput, splitKey, termLabel, type Term
} from '../../src/main/licence/format'
import { COMPANY, SUPPORT_EMAIL, SUPPORT_PHONE } from '../../src/shared/product'
import { issueKey } from './issue'
import {
  accountKeys, appendKey, appendRevocation, isKey, isLegacy, nextSerial, readRegister, revocations, type KeyRecord, type LegacyRecord, type RegisterRecord
} from './register'
import { createVault, openVault, type VaultFile } from './vault'

// ── The folder ───────────────────────────────────────────────────────────────

/** The licensing folder: LICENCE_HOME, or .aeterna-licensing in the user's home folder. */
export const defaultHome = (): string => process.env.LICENCE_HOME ?? join(homedir(), '.aeterna-licensing')

export function ensureHome(dir: string): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

export const vaultPath = (dir: string, keyId: number): string => join(dir, `signing-key-${keyId}.json`)
export const registerPath = (dir: string): string => join(dir, 'register.jsonl')

/** Signing keys present in the folder, by id. */
export function signingKeyIds(dir: string): number[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .map((f) => /^signing-key-(\d{1,2})\.json$/.exec(f))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => Number(m[1]))
    .filter((n) => n >= 0 && n <= 15)
    .sort((a, b) => a - b)
}

export function checkKeyId(id: number): number {
  if (!Number.isInteger(id) || id < 0 || id > 15) throw new Error('A signing key id is a whole number from 0 to 15')
  return id
}

/** The signing key to use: the one asked for, or the newest. */
export function keyIdOrNewest(dir: string, keyId?: number): number {
  if (keyId !== undefined) return checkKeyId(keyId)
  const ids = signingKeyIds(dir)
  if (!ids.length) throw new Error(`No signing key in ${dir}. Set one up first.`)
  return ids[ids.length - 1]
}

export function loadVault(dir: string, keyId: number): VaultFile {
  const p = vaultPath(dir, keyId)
  if (!existsSync(p)) throw new Error(`No signing key ${keyId} in ${dir}. Set one up first.`)
  return JSON.parse(readFileSync(p, 'utf8')) as VaultFile
}

export const readRecords = (dir: string): RegisterRecord[] => readRegister(registerPath(dir))

// ── Setting up ───────────────────────────────────────────────────────────────

/** Creates signing key `keyId`, sealed with the passphrase. Never overwrites one. */
export function createSigningKey(dir: string, keyId: number, passphrase: string): { keyId: number; path: string; publicKey: string } {
  checkKeyId(keyId)
  ensureHome(dir)
  const p = vaultPath(dir, keyId)
  if (existsSync(p)) throw new Error(`Signing key ${keyId} already exists (${p}). To rotate, use a new key id.`)
  const vault = createVault(keyId, passphrase)
  writeFileSync(p, JSON.stringify(vault, null, 2), { mode: 0o600, flag: 'wx' })
  return { keyId, path: p, publicKey: vault.publicKey }
}

/** Throws "Wrong passphrase…" unless the passphrase opens the signing key. */
export function checkPassphrase(dir: string, keyId: number, passphrase: string): void {
  openVault(loadVault(dir, keyId), passphrase)
}

// ── Words ────────────────────────────────────────────────────────────────────

export const longDate = (iso: string): string =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
export const serialLabel = (keyId: number, serial: number): string => `${keyId ? `${keyId}/` : ''}${String(serial).padStart(6, '0')}`
export const lastDay = (startsOn: string, term: Term): string => addDays(endOf(startsOn, term), -1)

/** A firm's name as it will show in the app; throws when it can't go in a key. */
export function firmName(raw: string): string {
  const firm = cleanFirmName(raw ?? '')
  if (firm.length < 2) throw new Error('Give the firm’s name, exactly as it should show in the app')
  if (firmBytes(firm) > MAX_FIRM_BYTES) throw new Error(`The firm’s name is too long for a key (${MAX_FIRM_BYTES} bytes at most)`)
  return firm
}

/** A machine code from the firm's Licence screen; null for none. */
export function machineCode(text: string | null | undefined): Uint8Array | null {
  if (!text || !text.trim()) return null
  const m = parseMachineCode(text)
  if (!m) throw new Error('That machine code is not valid — check it against the Licence screen')
  return m
}

/** The email for the firm: what to do, and the key. */
export function messageFor(r: KeyRecord): string {
  return [
    '--- message for the firm ---',
    `Your AETERNA CRM licence key for ${r.firm} covers ${longDate(r.startsOn)} to ${longDate(r.validUntil)}.`,
    '',
    'To enter it: open AETERNA CRM, choose Licence in the sidebar, paste the whole key below and press "Activate key".',
    r.machineCode ? `This key works only on the computer with machine code ${r.machineCode}.` : 'Use the same key on every PC in your firm.',
    '',
    r.key,
    '',
    `Questions, or help with the licence: ${SUPPORT_EMAIL} or ${SUPPORT_PHONE}.`,
    COMPANY,
    '--- end ---'
  ].join('\n')
}

/** The message without the cut marks, for an email body. */
export const emailBody = (r: KeyRecord): string =>
  messageFor(r).split('\n').filter((l) => !/^--- (message for the firm|end) ---$/.test(l)).join('\n').trim()

export function describe(r: KeyRecord): string {
  const scope = r.machineCode ? `this computer only (${r.machineCode})` : 'any computer'
  return r.type === 'clock_reset'
    ? `Clock reset ${serialLabel(r.keyId, r.serial)} · issued ${r.issuedOn} · ${scope}`
    : `Licence ${serialLabel(r.keyId, r.serial)} for ${r.firm} · ${termLabel(r.term)} · covers ${longDate(r.startsOn)} – ${longDate(r.validUntil)} · ${scope}`
}

// ── Finding keys ─────────────────────────────────────────────────────────────

/** A firm already holds a licence: renew it rather than issue a new one. */
export class ExistingFirmError extends Error {
  constructor(readonly existing: KeyRecord) {
    super(`${existing.firm} already has licence ${serialLabel(existing.keyId, existing.serial)}`)
  }
}

/** The key record with this serial (and signing key, when several share the serial). */
export function findKey(records: readonly RegisterRecord[], serial: number, keyId?: number): KeyRecord {
  if (!Number.isInteger(serial) || serial < 1) throw new Error('Give the licence number (its serial), as the list shows it')
  const matches = records.filter((r): r is KeyRecord => isKey(r) && r.serial === serial && (keyId === undefined || r.keyId === keyId))
  if (!matches.length) {
    const legacy = records.some((r) => isLegacy(r) && r.serial === serial)
    throw new Error(legacy
      ? `Licence ${serial} is an older-format key. Issue the firm a new key covering the same dates.`
      : `No licence ${serial} in the register`)
  }
  if (matches.length > 1) throw new Error(`More than one signing key issued serial ${serial}: say which signing key`)
  return matches[0]
}

/** The latest day an account is covered to, ignoring withdrawn keys. */
export function accountEnd(records: readonly RegisterRecord[], account: string): string | null {
  const withdrawn = revocations(records)
  return accountKeys(records, account)
    .filter((r) => r.type === 'term' && !withdrawn.has(`${r.keyId}:${r.serial}`))
    .map((r) => r.validUntil)
    .sort()
    .at(-1) ?? null
}

/** The account's current name: the newest key's. */
export const accountFirm = (records: readonly RegisterRecord[], account: string): string => accountKeys(records, account).at(-1)?.firm ?? ''

// ── Signing ──────────────────────────────────────────────────────────────────

interface Signing {
  dir: string
  passphrase: string
  keyId: number
  type: 'term' | 'clock_reset'
  term: Term
  issuedOn: string
  startsOn: string
  machine: Uint8Array | null
  firm: string
  account: string | null
  replaces: number | null
  reference: string | null
}

/** Signs a key, checks it against the public key, and records it. Nothing is recorded if the check fails. */
function sign(i: Signing): KeyRecord {
  const vault = loadVault(i.dir, i.keyId)
  const privateKey = openVault(vault, i.passphrase)
  const verifier = publicKeyFromRaw(fromBase64Url(vault.publicKey))
  const records = readRecords(i.dir)
  const serial = nextSerial(records, i.keyId)
  const key = issueKey({ privateKey, keyId: i.keyId, serial, type: i.type, term: i.term, issuedOn: i.issuedOn, startsOn: i.startsOn, machine: i.machine, firm: i.firm })
  const parts = splitKey(key)
  const decoded = parts ? decodePayload(parts.payload) : null
  if (!parts || !verifyEd25519(verifier, signingInput(parts.payload), parts.signature) || !decoded || 'problem' in decoded || decoded.payload.firm !== i.firm) {
    throw new Error('Self-check failed: the new key does not verify. Nothing was recorded.')
  }
  return appendKey(registerPath(i.dir), {
    keyId: i.keyId, serial, type: i.type, term: i.term, issuedOn: i.issuedOn, startsOn: i.startsOn,
    validUntil: i.type === 'term' ? lastDay(i.startsOn, i.term) : i.issuedOn,
    machineCode: i.machine ? formatMachineCode(i.machine) : null, firm: i.firm, account: i.account ?? `${i.keyId}:${serial}`,
    replaces: i.replaces, reference: i.reference, key, createdAt: new Date().toISOString()
  })
}

export interface Signer {
  dir: string
  passphrase: string
}

/** The newest licence already issued to a firm of this name, if any. */
export function existingLicence(dir: string, firm: string): KeyRecord | null {
  const name = firmName(firm).toLowerCase()
  return readRecords(dir).filter((r): r is KeyRecord => isKey(r) && r.firm.toLowerCase() === name).at(-1) ?? null
}

/** A new firm's first licence. Throws ExistingFirmError when the firm already has one, unless newAccount. */
export function issueLicence(s: Signer, o: {
  firm: string; term: Term; issuedOn: string; startsOn?: string; machine?: Uint8Array | null; reference?: string | null; keyId?: number; newAccount?: boolean
}): KeyRecord {
  const firm = firmName(o.firm)
  const existing = existingLicence(s.dir, firm)
  if (existing && !o.newAccount) throw new ExistingFirmError(existing)
  return sign({
    dir: s.dir, passphrase: s.passphrase, keyId: keyIdOrNewest(s.dir, o.keyId), type: 'term', term: o.term, issuedOn: o.issuedOn,
    startsOn: o.startsOn ?? o.issuedOn, machine: o.machine ?? null, firm, account: null, replaces: null, reference: o.reference ?? null
  })
}

/**
 * The next term for a firm, starting the day after its current licence ends
 * (the renewal rule), unless another start is given. `endedOn` is set when the
 * licence had already been over for more than 30 days, so the caller can say so.
 */
export function renewLicence(s: Signer, o: {
  serial: number; keyId?: number; term: Term; issuedOn: string; startsOn?: string; machine?: Uint8Array | null; reference?: string | null
}): { record: KeyRecord; endedOn: string | null } {
  const records = readRecords(s.dir)
  const from = findKey(records, o.serial, o.keyId)
  if (from.type !== 'term') throw new Error('That is a clock reset key; give the serial of the firm’s licence')
  const end = accountEnd(records, from.account)
  const startsOn = o.startsOn ?? (end ? addDays(end, 1) : o.issuedOn)
  const endedOn = !o.startsOn && end && daysBetween(addDays(end, 1), o.issuedOn) > 30 ? end : null
  const machine = o.machine !== undefined ? o.machine : from.machineCode ? parseMachineCode(from.machineCode) : null
  const record = sign({
    dir: s.dir, passphrase: s.passphrase, keyId: keyIdOrNewest(s.dir, o.keyId), type: 'term', term: o.term, issuedOn: o.issuedOn, startsOn,
    machine, firm: accountFirm(records, from.account), account: from.account, replaces: null, reference: o.reference ?? null
  })
  return { record, endedOn }
}

/** A replacement with the same dates: after a change of name, or under a new signing key. The old key is withdrawn. */
export function replaceLicence(s: Signer, o: {
  serial: number; keyId?: number; firm?: string; issuedOn: string; reference?: string | null
}): { record: KeyRecord; replaced: KeyRecord } {
  const records = readRecords(s.dir)
  const from = findKey(records, o.serial, o.keyId)
  if (from.type !== 'term') throw new Error('Only a licence key can be replaced')
  if (revocations(records).has(`${from.keyId}:${from.serial}`)) throw new Error(`Licence ${serialLabel(from.keyId, from.serial)} has already been withdrawn`)
  const firm = o.firm !== undefined ? firmName(o.firm) : from.firm
  const keyId = keyIdOrNewest(s.dir, o.keyId)
  if (firm === from.firm && keyId === from.keyId) throw new Error('Give the firm’s new name (or choose a new signing key)')
  const record = sign({
    dir: s.dir, passphrase: s.passphrase, keyId, type: 'term', term: from.term, issuedOn: o.issuedOn, startsOn: from.startsOn,
    machine: from.machineCode ? parseMachineCode(from.machineCode) : null, firm, account: from.account, replaces: from.serial, reference: o.reference ?? null
  })
  appendRevocation(registerPath(s.dir), {
    keyId: from.keyId, serial: from.serial, reason: `replaced by ${serialLabel(record.keyId, record.serial)}`, createdAt: new Date().toISOString()
  })
  return { record, replaced: from }
}

/** Withdraws a key. It stops working once the firm installs a release built after the trust file is written again. */
export function withdrawKey(dir: string, o: { serial: number; keyId?: number; reason: string }): KeyRecord {
  const records = readRecords(dir)
  const from = findKey(records, o.serial, o.keyId)
  const reason = (o.reason ?? '').trim()
  if (!reason) throw new Error('Give the reason (refund, leaked, issued in error…); it goes in the register')
  if (revocations(records).has(`${from.keyId}:${from.serial}`)) throw new Error('That key is already withdrawn')
  appendRevocation(registerPath(dir), { keyId: from.keyId, serial: from.serial, reason, createdAt: new Date().toISOString() })
  return from
}

/** A one-day key for one computer whose clock ran far ahead and has been put right. */
export function clockResetKey(s: Signer, o: {
  machine: Uint8Array | null; serial?: number; keyId?: number; firm?: string; issuedOn: string; reference?: string | null
}): KeyRecord {
  if (!o.machine) throw new Error('A clock reset key is for one computer: give its machine code (from the firm’s Licence screen)')
  const records = readRecords(s.dir)
  const account = o.serial !== undefined ? findKey(records, o.serial, o.keyId).account : null
  const firm = account ? accountFirm(records, account) : o.firm ? firmName(o.firm) : ''
  return sign({
    dir: s.dir, passphrase: s.passphrase, keyId: keyIdOrNewest(s.dir, o.keyId), type: 'clock_reset', term: { unit: 'days', amount: 1 },
    issuedOn: o.issuedOn, startsOn: o.issuedOn, machine: o.machine, firm, account, replaces: null, reference: o.reference ?? null
  })
}

/** A key again, for a firm that lost it, and whether it was withdrawn. */
export function showKey(dir: string, o: { serial: number; keyId?: number }): { record: KeyRecord; withdrawn: string | null } {
  const records = readRecords(dir)
  const record = findKey(records, o.serial, o.keyId)
  return { record, withdrawn: revocations(records).get(`${record.keyId}:${record.serial}`) ?? null }
}

// ── Checking a key ───────────────────────────────────────────────────────────

export type KeyCheck =
  | { ok: false; reason: 'legacy' | 'incomplete' | 'no_signing_key' | 'invalid'; keyId?: number }
  | {
      ok: true
      type: 'term' | 'clock_reset'
      keyId: number
      serial: number
      firm: string
      term: Term
      termLabel: string
      issuedOn: string
      startsOn: string
      validUntil: string
      machineCode: string | null
      withdrawn: string | null
      /** Whether the key is locked to the machine code given; null when no code was given or the key isn't locked. */
      machineMatches: boolean | null
    }

export function checkKey(dir: string, input: string, machineText?: string): KeyCheck {
  if (isLegacyKey(input)) return { ok: false, reason: 'legacy' }
  const parts = splitKey(input)
  if (!parts) return { ok: false, reason: 'incomplete' }
  const keyId = parts.payload[0] & 15
  if (!existsSync(vaultPath(dir, keyId))) return { ok: false, reason: 'no_signing_key', keyId }
  const verified = verifyEd25519(publicKeyFromRaw(fromBase64Url(loadVault(dir, keyId).publicKey)), signingInput(parts.payload), parts.signature)
  const decoded = decodePayload(parts.payload)
  if (!verified || 'problem' in decoded) return { ok: false, reason: 'invalid', keyId }
  const p = decoded.payload
  const machineCodeText = p.machine ? formatMachineCode(p.machine) : null
  let machineMatches: boolean | null = null
  if (machineText && p.machine) {
    const m = parseMachineCode(machineText)
    machineMatches = Boolean(m && m.every((b, i) => b === p.machine![i]))
  }
  return {
    ok: true, type: p.type, keyId: p.signingKeyId, serial: p.serial, firm: p.firm, term: p.term, termLabel: termLabel(p.term),
    issuedOn: p.issuedOn, startsOn: p.startsOn, validUntil: p.type === 'term' ? lastDay(p.startsOn, p.term) : p.issuedOn,
    machineCode: machineCodeText, withdrawn: revocations(readRecords(dir)).get(`${p.signingKeyId}:${p.serial}`) ?? null, machineMatches
  }
}

// ── The register ─────────────────────────────────────────────────────────────

export type ListedKey = { kind: 'key'; record: KeyRecord; withdrawn: string | null } | { kind: 'legacy'; record: LegacyRecord }

/** Every key issued, oldest first; `filter` matches part of a firm's name. */
export function listKeys(dir: string, filter?: string): { keys: ListedKey[]; lines: number } {
  const records = readRecords(dir)
  const withdrawn = revocations(records)
  const f = filter?.trim().toLowerCase()
  const keys: ListedKey[] = []
  for (const r of records) {
    if (isKey(r)) {
      if (f && !r.firm.toLowerCase().includes(f)) continue
      keys.push({ kind: 'key', record: r, withdrawn: withdrawn.get(`${r.keyId}:${r.serial}`) ?? null })
    } else if (isLegacy(r)) {
      if (f && !r.customer.toLowerCase().includes(f)) continue
      keys.push({ kind: 'legacy', record: r })
    }
  }
  return { keys, lines: records.length }
}

export interface FirmSummary {
  account: string
  firm: string
  /** The last day covered by a key that hasn't been withdrawn; null when every key was withdrawn. */
  coveredUntil: string | null
  /** The newest licence key not withdrawn: the one to renew or show. */
  current: KeyRecord | null
  keys: Array<{ record: KeyRecord; withdrawn: string | null }>
}

/** One line per firm (account), newest activity first, with its keys oldest first. */
export function firms(dir: string, filter?: string): FirmSummary[] {
  const records = readRecords(dir)
  const withdrawn = revocations(records)
  const byAccount = new Map<string, KeyRecord[]>()
  for (const r of records) if (isKey(r)) byAccount.set(r.account, [...(byAccount.get(r.account) ?? []), r])
  const f = filter?.trim().toLowerCase()
  const out: FirmSummary[] = []
  for (const [account, keys] of byAccount) {
    const firm = accountFirm(records, account)
    if (f && !keys.some((k) => k.firm.toLowerCase().includes(f)) && !keys.some((k) => String(k.serial) === f || serialLabel(k.keyId, k.serial) === f)) continue
    const live = keys.filter((k) => k.type === 'term' && !withdrawn.has(`${k.keyId}:${k.serial}`))
    out.push({
      account, firm, coveredUntil: accountEnd(records, account), current: live.at(-1) ?? null,
      keys: keys.map((record) => ({ record, withdrawn: withdrawn.get(`${record.keyId}:${record.serial}`) ?? null }))
    })
  }
  return out.sort((a, b) => b.keys.at(-1)!.record.seq - a.keys.at(-1)!.record.seq)
}

// ── The trust file ───────────────────────────────────────────────────────────

const TRUST_HEADER = `/**
 * Trusted licence signing keys, and withdrawn licence keys.
 *
 * Written by the vendor tool:
 *   npm run licence -- trust-file --write src/main/licence/public-keys.ts
 * Only PUBLIC keys belong here — the private key never leaves the computer
 * licences are issued from. A withdrawn key stops working on a firm's PCs once
 * they install a release built with it listed here.
 *
 * Rotating: "init --key-id 1", ship both ids, issue new keys under 1, give
 * every firm a replacement key under 1, and only then drop id 0 (keys signed
 * with a dropped id stop counting, including ones already entered).
 */`

/** src/main/licence/public-keys.ts for the app's next build: the public keys, and every withdrawn key. */
export function trustFileText(dir: string): { text: string; signingKeys: number; withdrawn: number } {
  const ids = signingKeyIds(dir)
  const trusted = ids.map((id) => `  ${id}: '${loadVault(dir, id).publicKey}',`)
  const revoked = revocations(readRecords(dir))
  const withdrawn = [...revoked.entries()]
    .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
    .map(([id, reason]) => `  '${id}', // ${reason.replace(/[\r\n*/]/g, ' ').slice(0, 80)}`)
  const text = [
    TRUST_HEADER,
    'export const TRUSTED_KEYS: Readonly<Record<number, string>> = {',
    ...trusted,
    '}',
    '',
    '/** Withdrawn keys (refunds, replaced keys, leaks), as `${signingKeyId}:${serial}`. */',
    `export const REVOKED: ReadonlySet<string> = new Set<string>([${withdrawn.length ? '' : '])'}`,
    ...(withdrawn.length ? [...withdrawn, '])'] : []),
    ''
  ].join('\n')
  return { text, signingKeys: ids.length, withdrawn: revoked.size }
}
