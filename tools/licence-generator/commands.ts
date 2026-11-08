/**
 * The vendor's licence tool, as functions (cli.ts is the command line; the
 * tests call runLicenceTool directly). For Bitopi only: it never ships
 * inside the app.
 *
 *   init         [--key-id 0]
 *   issue        --firm "Firm Ltd" [--term 12m] [--starts YYYY-MM-DD] [--machine CODE] [--reference INV-1042] [--new-account]
 *   renew        --serial 12 [--term 12m] [--starts YYYY-MM-DD] [--machine CODE] [--reference INV-1101]
 *   replace      --serial 12 --firm "New Name Ltd" [--key-id 1] [--reference …]
 *   revoke       --serial 12 --reason "refund"
 *   clock-reset  --machine CODE [--serial 12 | --firm "Firm Ltd"] [--reference …]
 *   show         --serial 12          (the key and the message again, for a firm that lost it)
 *   hmrc-secret  --serial 12 --generation 1   (the HMRC block for licence 12, OD-32 (a))
 *   verify       <KEY or HMRC BLOCK> [--machine CODE]
 *   list         [--firm text]
 *   trust-file   [--write [path]]     (default path: src/main/licence/public-keys.ts)
 *   public-key   [--key-id 0]
 *
 * Common options: --issued YYYY-MM-DD (default today, UK time), --key-id N
 * (default: the newest signing key), --home DIR (default LICENCE_HOME, or
 * ~/.aeterna-licensing). The folder lives outside the repository so the
 * signing key and the register can never be committed. The passphrase is
 * asked for, or read from LICENCE_PASSPHRASE for scripted use.
 *
 * hmrc-secret asks for the production HMRC client secret without echoing it
 * (or reads HMRC_PRODUCTION_SECRET for scripted use), seals it into a block
 * bound to the licence key and signed with the licence's own signing key,
 * and prints the block under the key. The register records only which
 * licence and generation; the secret is never written anywhere.
 *
 * --dev signs with the DEVELOPMENT key committed in dev/ (no passphrase) and
 * keeps its own register in <home>/development/, for test keys that only
 * copies run from source accept: `npm run licence -- issue --dev --firm "Made Up Ltd"`.
 */
import { createPrivateKey, type KeyObject } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { addDays, daysBetween, formatCivilDate, isCivilDate, todayInLondon } from '../../src/shared/domain/dates'
import { DEVELOPMENT_KEY_ID, DEVELOPMENT_PUBLIC_KEY } from '../../src/main/licence/dev-key'
import { fromBase64Url, publicKeyFromRaw, rawPublicKey, toBase64Url, verifyEd25519 } from '../../src/main/licence/ed25519'
import { endOf } from '../../src/main/licence/engine'
import {
  HMRC_BLOCK_KIND,
  HMRC_BLOCK_VERSION,
  MAX_FIRM_BYTES,
  cleanFirmName,
  decodePayload,
  firmBytes,
  formatMachineCode,
  hmrcSigningInput,
  isLegacyKey,
  openHmrcBlock,
  parseMachineCode,
  serialLabel,
  signingInput,
  splitHmrcBlock,
  splitKey,
  termLabel,
  type KeyType,
  type Term
} from '../../src/main/licence/format'
import { issueHmrcSecret, issueKey, parseTerm } from './issue'
import {
  accountKeys,
  appendHmrcSecret,
  appendKey,
  appendRevocation,
  hmrcGeneration,
  isHmrcSecret,
  isKey,
  isLegacy,
  nextSerial,
  readRegister,
  revocations,
  type KeyRecord,
  type RegisterRecord
} from './register'
import { MIN_PASSPHRASE_LENGTH, createVault, openVault, type VaultFile } from './vault'

/** Where the tool reads and writes: the environment, its output, and (for the passphrase) a hidden prompt. */
export interface ToolIo {
  env: Readonly<Record<string, string | undefined>>
  /** One block of output for the person running the tool. */
  out: (text: string) => void
  /** Asks without echoing (the passphrase, the HMRC secret). Absent: LICENCE_PASSPHRASE (and HMRC_PRODUCTION_SECRET) must be set. */
  ask?: (question: string) => Promise<string>
  now?: () => Date
  /** The repository: where `trust-file --write` writes by default, and where the development key is. */
  repoRoot?: string
}

/** A mistake the person running the tool can fix; the command line prints its message. */
export class ToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ToolError'
  }
}

const REPO_ROOT = resolve(__dirname, '..', '..')
export const TRUST_FILE = join('src', 'main', 'licence', 'public-keys.ts')
export const DEVELOPMENT_KEY_FILE = join('tools', 'licence-generator', 'dev', 'development-signing-key.json')

type Opts = Record<string, string | true>

const COMMON = ['home', 'issued', 'dev']
const OPTIONS: Record<string, readonly string[]> = {
  help: [],
  init: ['home', 'key-id'],
  issue: [...COMMON, 'key-id', 'firm', 'customer', 'term', 'starts', 'machine', 'reference', 'new-account'],
  renew: [...COMMON, 'key-id', 'serial', 'term', 'starts', 'machine', 'reference'],
  replace: [...COMMON, 'key-id', 'serial', 'firm', 'customer', 'reference'],
  revoke: [...COMMON, 'key-id', 'serial', 'reason'],
  'clock-reset': [...COMMON, 'key-id', 'serial', 'firm', 'machine', 'reference'],
  show: [...COMMON, 'key-id', 'serial'],
  'hmrc-secret': [...COMMON, 'key-id', 'serial', 'generation'],
  verify: [...COMMON, 'machine'],
  list: [...COMMON, 'firm'],
  'trust-file': ['home', 'write'],
  'public-key': ['home', 'key-id']
}

export const HELP = `AETERNA CRM licence tool (for Bitopi only)

  npm run licence -- <command> [options]

  init         [--key-id 0]                       a new signing key, sealed with a passphrase
  issue        --firm "Firm Ltd" [--term 12m] [--starts YYYY-MM-DD] [--machine CODE] [--reference INV-1]
  renew        --serial N [--term 12m] [--starts YYYY-MM-DD] [--reference INV-2]
  replace      --serial N --firm "New Name Ltd"   same dates under a new name; the old key is withdrawn
  revoke       --serial N --reason "refund"       withdrawn at the next release
  clock-reset  --machine CODE [--serial N]        for a PC whose clock ran far ahead
  show         --serial N                         the key and its message again
  hmrc-secret  --serial N --generation G          the HMRC block for licence N (asks for the secret)
  verify       <KEY or HMRC BLOCK> [--machine CODE]
  list         [--firm text]
  trust-file   [--write [path]]                   writes src/main/licence/public-keys.ts
  public-key   [--key-id N]

  --issued YYYY-MM-DD   the issue date (default today)
  --home DIR            the signing keys and the register (default LICENCE_HOME, or ~/.aeterna-licensing)
  --dev                 sign with the DEVELOPMENT key: only copies run from source accept its keys

The runbook is tools/licence-generator/README.md.`

/** Options that are switches: they never take the next argument as a value. */
const SWITCHES = new Set(['dev', 'new-account'])

function parseArgs(argv: readonly string[]): { cmd: string; positional: string[]; opt: Opts } {
  const [cmd = 'help', ...rest] = argv
  const opt: Opts = {}
  const positional: string[] = []
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i]
    if (!a.startsWith('--')) {
      positional.push(a)
      continue
    }
    const next = rest[i + 1]
    if (SWITCHES.has(a.slice(2)) || next === undefined || next.startsWith('--')) opt[a.slice(2)] = true
    else {
      opt[a.slice(2)] = next
      i += 1
    }
  }
  return { cmd, positional, opt }
}

const str = (o: Opts, k: string): string | undefined => (typeof o[k] === 'string' ? (o[k] as string) : undefined)

// ── Wording ────────────────────────────────────────────────────────────────

const longDate = (iso: string): string => formatCivilDate(iso, 'long')
const lastDay = (startsOn: string, term: Term): string => addDays(endOf(startsOn, term), -1)

function describe(r: KeyRecord): string {
  const scope = r.machineCode ? `this computer only (${r.machineCode})` : 'any computer'
  return r.type === 'clock_reset'
    ? `Clock reset ${serialLabel(r.keyId, r.serial)} · issued ${r.issuedOn} · ${scope}`
    : `Licence ${serialLabel(r.keyId, r.serial)} for ${r.firm} · ${termLabel(r.term)} · covers ${longDate(r.startsOn)} – ${longDate(r.validUntil)} · ${scope}`
}

/** What to email the firm: what the key covers, how to enter it, and the key. */
export function messageFor(r: KeyRecord): string {
  const lines =
    r.type === 'clock_reset'
      ? [
          '--- message for the firm ---',
          'This key resets the clock check on one of your computers, so AETERNA CRM counts days from today’s date again.',
          '',
          'To enter it: open AETERNA CRM on that computer, go to Settings → Licence, paste the whole key below into the key box, choose “Check key”, then “Enter key”.',
          `It works only on the computer with machine code ${r.machineCode ?? ''}.`
        ]
      : [
          '--- message for the firm ---',
          `Your AETERNA CRM licence key for ${r.firm} covers ${longDate(r.startsOn)} to ${longDate(r.validUntil)}.`,
          '',
          'To enter it: open AETERNA CRM, go to Settings → Licence, paste the whole key below into the key box, choose “Check key”, then “Enter key”.',
          r.machineCode ? `This key works only on the computer with machine code ${r.machineCode}.` : 'Use the same key on every PC in your firm.'
        ]
  return [...lines, '', r.key, '--- end ---'].join('\n')
}

/** What to email the firm with an HMRC block: the licence key it goes with, then the block. */
export function hmrcMessageFor(r: KeyRecord, generation: number, block: string): string {
  return [
    '--- message for the firm ---',
    `This HMRC block lets AETERNA CRM for ${r.firm} connect to HMRC. It goes with your licence key below and works only with that key.`,
    '',
    'To enter it: open AETERNA CRM, go to Settings → HMRC, paste the whole block into the HMRC block box and choose “Enter block”. Enter the licence key in Settings → Licence first if you haven’t already.',
    `It replaces any earlier block; this is generation ${generation}.`,
    '',
    'Licence key:',
    r.key,
    '',
    'HMRC block:',
    block,
    '--- end ---'
  ].join('\n')
}

const DEV_BANNER = 'DEVELOPMENT KEY: accepted only by copies of AETERNA CRM run from source (npm run dev, the smoke test), never by an installed app.'

// ── The trust file ─────────────────────────────────────────────────────────

const TRUST_HEADER = `/**
 * Trusted licence signing keys, and withdrawn licence keys.
 *
 * Written by the vendor tool; never edit it by hand:
 *   npm run licence -- trust-file --write
 * Only PUBLIC keys belong here: the private key never leaves the computer
 * licences are issued from. A withdrawn key stops working on a firm's PCs once
 * they install a release built with it listed here.
 *
 * Until the vendor runs \`init\` (RELEASE_PLAN.md, Level 3) there is no key
 * here: an installed copy can't check keys, so every installation stays on
 * its trial. The development key (tools/licence-generator/dev/) is never
 * written here; only copies run from source trust it.
 *
 * Rotating: "init --key-id 1", ship both ids, issue new keys under 1, give
 * every firm a replacement key under 1, and only then drop id 0 (keys signed
 * with a dropped id stop counting, including ones already entered).
 */`

/** public-keys.ts for these signing keys and withdrawals. */
export function trustFileText(trusted: ReadonlyArray<{ keyId: number; publicKey: string }>, withdrawn: ReadonlyMap<string, string>): string {
  const keys = [...trusted].sort((a, b) => a.keyId - b.keyId).map((k) => `  ${k.keyId}: '${k.publicKey}'`)
  const ids = [...withdrawn.entries()].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
  const revoked = ids.map(([id, reason], i) => `  '${id}'${i < ids.length - 1 ? ',' : ''} // ${reason.replace(/[\r\n]+/g, ' ').replace(/\*\//g, '* /').slice(0, 80)}`)
  return [
    TRUST_HEADER,
    keys.length ? `export const TRUSTED_KEYS: Readonly<Record<number, string>> = {\n${keys.join(',\n')}\n}` : 'export const TRUSTED_KEYS: Readonly<Record<number, string>> = {}',
    '',
    '/** Withdrawn keys (refunds, replaced keys, leaks), as `${signingKeyId}:${serial}`. */',
    revoked.length ? `export const REVOKED: ReadonlySet<string> = new Set<string>([\n${revoked.join('\n')}\n])` : 'export const REVOKED: ReadonlySet<string> = new Set<string>([])',
    ''
  ].join('\n')
}

// ── The tool ───────────────────────────────────────────────────────────────

interface Signer {
  keyId: number
  privateKey: KeyObject
  publicKey: string
  development: boolean
}

class Tool {
  private readonly now: () => Date
  private readonly repoRoot: string
  readonly dev: boolean
  readonly home: string

  constructor(
    private readonly io: ToolIo,
    private readonly opt: Opts
  ) {
    this.now = io.now ?? (() => new Date())
    this.repoRoot = io.repoRoot ?? REPO_ROOT
    this.dev = opt.dev === true
    this.home = resolve(str(opt, 'home') ?? io.env.LICENCE_HOME ?? join(homedir(), '.aeterna-licensing'))
  }

  // ── Places ──
  private folder(): string {
    const dir = this.dev ? join(this.home, 'development') : this.home
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    return dir
  }
  vaultPath(keyId: number): string {
    return join(this.home, `signing-key-${keyId}.json`)
  }
  registerPath(): string {
    return join(this.folder(), 'register.jsonl')
  }
  records(): RegisterRecord[] {
    try {
      return readRegister(this.registerPath())
    } catch (err) {
      throw new ToolError((err as Error).message)
    }
  }

  /** Signing keys in the folder, by id (never the development key's). */
  signingKeyIds(): number[] {
    if (!existsSync(this.home)) return []
    return readdirSync(this.home)
      .map((f) => /^signing-key-(\d{1,2})\.json$/.exec(f))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => Number(m[1]))
      .filter((n) => n >= 0 && n <= 15 && n !== DEVELOPMENT_KEY_ID)
      .sort((a, b) => a - b)
  }

  keyId(): number {
    const given = str(this.opt, 'key-id')
    if (this.dev) {
      if (given !== undefined && Number(given) !== DEVELOPMENT_KEY_ID) throw new ToolError(`--dev always signs with the development key, id ${DEVELOPMENT_KEY_ID}; leave out --key-id.`)
      return DEVELOPMENT_KEY_ID
    }
    if (given === undefined) {
      const ids = this.signingKeyIds()
      if (!ids.length) throw new ToolError(`There is no signing key in ${this.home}. Run "init" first (or add --dev for a development key).`)
      return ids[ids.length - 1]
    }
    const id = Number(given)
    if (!Number.isInteger(id) || id < 0 || id > 15) throw new ToolError('--key-id must be a whole number from 0 to 15.')
    if (id === DEVELOPMENT_KEY_ID) throw new ToolError(`Signing key id ${DEVELOPMENT_KEY_ID} belongs to the development key: use --dev, or another id.`)
    return id
  }

  loadVault(keyId: number): VaultFile {
    const p = this.vaultPath(keyId)
    if (!existsSync(p)) throw new ToolError(`There is no signing key ${keyId} in ${this.home}. Run "init${keyId ? ` --key-id ${keyId}` : ''}" first.`)
    try {
      return JSON.parse(readFileSync(p, 'utf8')) as VaultFile
    } catch {
      throw new ToolError(`${p} isn’t a signing key file the tool can read. Restore it from one of your backups.`)
    }
  }

  async passphrase(confirm: boolean): Promise<string> {
    const fromEnv = this.io.env.LICENCE_PASSPHRASE
    if (fromEnv) return fromEnv
    if (!this.io.ask) throw new ToolError('There is no terminal to ask for the passphrase. Set LICENCE_PASSPHRASE.')
    const first = await this.io.ask(confirm ? `New passphrase (${MIN_PASSPHRASE_LENGTH} or more characters): ` : 'Passphrase: ')
    if (confirm && (await this.io.ask('The same passphrase again: ')) !== first) throw new ToolError('The two passphrases didn’t match. Nothing was created.')
    return first
  }

  /** The development key's private half, from the repository. */
  developmentSigner(): Signer {
    const path = join(this.repoRoot, DEVELOPMENT_KEY_FILE)
    let privateKey: KeyObject
    try {
      const file = JSON.parse(readFileSync(path, 'utf8')) as { privateKeyPkcs8?: string }
      privateKey = createPrivateKey({ key: Buffer.from(String(file.privateKeyPkcs8), 'base64'), format: 'der', type: 'pkcs8' })
    } catch {
      throw new ToolError(`The development key (${path}) couldn’t be read.`)
    }
    const publicKey = toBase64Url(rawPublicKey(privateKey))
    if (publicKey !== DEVELOPMENT_PUBLIC_KEY) throw new ToolError(`${path} doesn’t match the development public key in src/main/licence/dev-key.ts.`)
    return { keyId: DEVELOPMENT_KEY_ID, privateKey, publicKey, development: true }
  }

  async signer(keyId: number): Promise<Signer> {
    if (this.dev) return this.developmentSigner()
    const vault = this.loadVault(keyId)
    let privateKey: KeyObject
    try {
      privateKey = openVault(vault, await this.passphrase(false))
    } catch (err) {
      if (err instanceof ToolError) throw err
      throw new ToolError(`${(err as Error).message}. Nothing was issued.`)
    }
    return { keyId, privateKey, publicKey: vault.publicKey, development: false }
  }

  /** The production client secret: asked for without echoing, or HMRC_PRODUCTION_SECRET. Never stored. */
  async hmrcSecret(): Promise<string> {
    const fromEnv = this.io.env.HMRC_PRODUCTION_SECRET
    if (fromEnv) return fromEnv.trim()
    if (!this.io.ask) throw new ToolError('There is no terminal to ask for the HMRC client secret. Set HMRC_PRODUCTION_SECRET.')
    const first = (await this.io.ask('Production client secret, from the HMRC Developer Hub (not shown): ')).trim()
    if ((await this.io.ask('The same secret again: ')).trim() !== first) throw new ToolError('The two secrets didn’t match. Nothing was issued.')
    return first
  }

  // ── Options ──
  today(): string {
    return todayInLondon(this.now())
  }
  issuedOn(): string {
    return this.date('issued') ?? this.today()
  }
  date(name: string): string | undefined {
    const v = str(this.opt, name)
    if (this.opt[name] === true || (v !== undefined && !isCivilDate(v))) throw new ToolError(`--${name} must be a date written YYYY-MM-DD.`)
    return v
  }
  reference(): string | null {
    return str(this.opt, 'reference')?.trim() || null
  }
  term(): Term {
    try {
      return parseTerm(str(this.opt, 'term') ?? '12m')
    } catch (err) {
      throw new ToolError((err as Error).message)
    }
  }
  firm(): string {
    const raw = str(this.opt, 'firm') ?? str(this.opt, 'customer') // --customer: the first version's name for it
    const firm = raw ? cleanFirmName(raw) : ''
    if (firm.length < 2) throw new ToolError('--firm is required: the firm’s name exactly as it should show in the app.')
    if (firmBytes(firm) > MAX_FIRM_BYTES) throw new ToolError(`The firm’s name is too long for a key (${MAX_FIRM_BYTES} bytes at most).`)
    return firm
  }
  firmGiven(): boolean {
    return str(this.opt, 'firm') !== undefined || str(this.opt, 'customer') !== undefined
  }
  machine(): Uint8Array | null {
    if (this.opt.machine === true) throw new ToolError('--machine needs the machine code from the firm’s Licence screen.')
    const text = str(this.opt, 'machine')
    if (!text) return null
    const m = parseMachineCode(text)
    if (!m) throw new ToolError('That machine code isn’t valid. Check it against the firm’s Licence screen: it is 14 characters, like ABCDE-FGHJK-MNPQ.')
    return m
  }

  /** The key record with this serial (and signing key, when several share the serial). */
  findKey(records: readonly RegisterRecord[]): KeyRecord {
    const serial = Number(str(this.opt, 'serial'))
    if (!Number.isInteger(serial) || serial < 1) throw new ToolError('--serial is required: the licence number, as `list` shows it.')
    const keyId = str(this.opt, 'key-id')
    const matches = records.filter((r): r is KeyRecord => isKey(r) && r.serial === serial && (keyId === undefined || r.keyId === Number(keyId)))
    if (!matches.length) {
      const legacy = records.some((r) => isLegacy(r) && r.serial === serial)
      throw new ToolError(
        legacy
          ? `Licence ${serial} is an older-format key. Issue the firm a new key with "issue --firm … --starts …" covering the same dates.`
          : `There is no licence ${serial} in the ${this.dev ? 'development ' : ''}register.`
      )
    }
    if (matches.length > 1) throw new ToolError(`More than one signing key issued serial ${serial}: add --key-id.`)
    return matches[0]
  }

  // ── Issuing ──
  /** Signs a key, checks it against the public key, and records it. Nothing is recorded if the check fails. */
  async issue(i: {
    keyId: number
    type: KeyType
    term: Term
    issuedOn: string
    startsOn: string
    machine: Uint8Array | null
    firm: string
    account: string | null
    replaces: number | null
    reference: string | null
  }): Promise<KeyRecord> {
    const signer = await this.signer(i.keyId)
    const records = this.records()
    const serial = nextSerial(records, i.keyId)
    const key = issueKey({ privateKey: signer.privateKey, keyId: i.keyId, serial, type: i.type, term: i.term, issuedOn: i.issuedOn, startsOn: i.startsOn, machine: i.machine, firm: i.firm })
    const parts = splitKey(key)
    const decoded = parts ? decodePayload(parts.payload) : null
    const verifier = publicKeyFromRaw(fromBase64Url(signer.publicKey))
    if (!parts || !verifyEd25519(verifier, signingInput(parts.payload), parts.signature) || !decoded || 'problem' in decoded || decoded.payload.firm !== i.firm) {
      throw new ToolError('The new key failed its own check, so nothing was recorded. Check the signing key file against your backups.')
    }
    return appendKey(this.registerPath(), {
      keyId: i.keyId,
      serial,
      type: i.type,
      term: i.term,
      issuedOn: i.issuedOn,
      startsOn: i.startsOn,
      validUntil: i.type === 'term' ? lastDay(i.startsOn, i.term) : i.issuedOn,
      machineCode: i.machine ? formatMachineCode(i.machine) : null,
      firm: i.firm,
      account: i.account ?? `${i.keyId}:${serial}`,
      replaces: i.replaces,
      reference: i.reference,
      key,
      createdAt: this.now().toISOString()
    })
  }

  printIssued(r: KeyRecord, extra: string[] = []): void {
    this.io.out([...(r.keyId === DEVELOPMENT_KEY_ID ? [DEV_BANNER, ''] : []), describe(r), ...extra, '', messageFor(r)].join('\n'))
  }
}

/** The latest day an account is covered to, leaving out withdrawn keys. */
function accountEnd(records: readonly RegisterRecord[], account: string): string | null {
  const withdrawn = revocations(records)
  return (
    accountKeys(records, account)
      .filter((r) => r.type === 'term' && !withdrawn.has(`${r.keyId}:${r.serial}`))
      .map((r) => r.validUntil)
      .sort()
      .at(-1) ?? null
  )
}

/** The account's current name: its newest key's. */
const accountFirm = (records: readonly RegisterRecord[], account: string): string => accountKeys(records, account).at(-1)?.firm ?? ''

const sameFirm = (a: string, b: string): boolean => cleanFirmName(a).toLocaleLowerCase('en-GB') === cleanFirmName(b).toLocaleLowerCase('en-GB')

/**
 * Runs one command. Returns the exit code (0, or 2 when `verify` finds the
 * key invalid); throws a ToolError for anything the person can put right.
 */
export async function runLicenceTool(argv: readonly string[], io: ToolIo): Promise<number> {
  const { cmd, positional, opt } = parseArgs(argv)
  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    io.out(HELP)
    return 0
  }
  const allowed = OPTIONS[cmd]
  if (!allowed) throw new ToolError(`There is no "${cmd}" command. Run "npm run licence -- help" for the list.`)
  for (const name of Object.keys(opt)) {
    if (!allowed.includes(name)) throw new ToolError(`"${cmd}" doesn’t take --${name}. Run "npm run licence -- help" for its options.`)
  }
  const tool = new Tool(io, opt)

  switch (cmd) {
    case 'init': {
      const given = str(opt, 'key-id')
      const keyId = given === undefined ? 0 : Number(given)
      if (!Number.isInteger(keyId) || keyId < 0 || keyId > 15) throw new ToolError('--key-id must be a whole number from 0 to 15.')
      if (keyId === DEVELOPMENT_KEY_ID) throw new ToolError(`Signing key id ${DEVELOPMENT_KEY_ID} is kept for the development key. Choose another id.`)
      mkdirSync(tool.home, { recursive: true, mode: 0o700 })
      const p = tool.vaultPath(keyId)
      if (existsSync(p)) throw new ToolError(`Signing key ${keyId} already exists (${p}). To rotate, use a new --key-id.`)
      let vault: VaultFile
      try {
        vault = createVault(keyId, await tool.passphrase(true), undefined, io.now?.())
      } catch (err) {
        if (err instanceof ToolError) throw err
        throw new ToolError(`${(err as Error).message}. Nothing was created.`)
      }
      writeFileSync(p, JSON.stringify(vault, null, 2), { mode: 0o600, flag: 'wx' })
      io.out(
        [
          `Signing key ${keyId} created: ${p}`,
          '',
          'Next, put the public key into the app:',
          '  npm run licence -- trust-file --write',
          'then commit src/main/licence/public-keys.ts and build the release from it.',
          '',
          `Back up the folder ${tool.home} and the passphrase, separately: two offline copies of each.`,
          'Without both you can’t issue keys this app accepts; with both, anyone can.'
        ].join('\n')
      )
      return 0
    }

    case 'public-key': {
      const v = tool.loadVault(tool.keyId())
      io.out(`  ${v.keyId}: '${v.publicKey}'`)
      return 0
    }

    case 'trust-file': {
      const ids = tool.signingKeyIds()
      if (!ids.length) throw new ToolError(`There is no signing key in ${tool.home}. Run "init" first.`)
      const records = tool.records()
      const text = trustFileText(
        ids.map((id) => ({ keyId: id, publicKey: tool.loadVault(id).publicKey })),
        revocations(records)
      )
      if (opt.write === undefined) {
        io.out(text)
        return 0
      }
      const target = opt.write === true ? join(io.repoRoot ?? REPO_ROOT, TRUST_FILE) : resolve(opt.write)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, text)
      io.out(`Wrote ${target}: ${ids.length} signing key${ids.length === 1 ? '' : 's'}, ${revocations(records).size} withdrawn key${revocations(records).size === 1 ? '' : 's'}. Commit it, then build and release the app from it.`)
      return 0
    }

    case 'issue': {
      const firm = tool.firm()
      const records = tool.records()
      const existing = records.filter((r): r is KeyRecord => isKey(r) && r.type === 'term' && sameFirm(r.firm, firm))
      if (existing.length && opt['new-account'] !== true) {
        const last = existing.at(-1) as KeyRecord
        throw new ToolError(
          `${firm} already has licence ${serialLabel(last.keyId, last.serial)}. To add a year, use: renew --serial ${last.serial}` +
            ' (or add --new-account if this really is a different firm).'
        )
      }
      const issuedOn = tool.issuedOn()
      const r = await tool.issue({
        keyId: tool.keyId(),
        type: 'term',
        term: tool.term(),
        issuedOn,
        startsOn: tool.date('starts') ?? issuedOn,
        machine: tool.machine(),
        firm,
        account: null,
        replaces: null,
        reference: tool.reference()
      })
      tool.printIssued(r)
      return 0
    }

    case 'renew': {
      const records = tool.records()
      const from = tool.findKey(records)
      if (from.type !== 'term') throw new ToolError('That is a clock reset key. Give the serial of one of the firm’s licences.')
      const issuedOn = tool.issuedOn()
      const end = accountEnd(records, from.account)
      // The renewal rule: the later of the day after the current licence ends and the issue date.
      const dayAfter = end ? addDays(end, 1) : null
      const ruleStart = dayAfter && dayAfter > issuedOn ? dayAfter : issuedOn
      const startsOn = tool.date('starts') ?? ruleStart
      const notes: string[] = []
      if (!str(opt, 'starts') && dayAfter && dayAfter < issuedOn) {
        notes.push(
          `Note: ${accountFirm(records, from.account)}’s licence ended on ${longDate(end as string)} (${daysBetween(dayAfter, issuedOn)} days before this renewal), so the new year starts on the issue date and the firm gets a full year. Add --starts YYYY-MM-DD to choose another date.`
        )
      }
      const machine = opt.machine !== undefined ? tool.machine() : from.machineCode ? parseMachineCode(from.machineCode) : null
      const r = await tool.issue({
        keyId: tool.keyId(),
        type: 'term',
        term: tool.term(),
        issuedOn,
        startsOn,
        machine,
        firm: accountFirm(records, from.account),
        account: from.account,
        replaces: null,
        reference: tool.reference()
      })
      tool.printIssued(r, notes)
      return 0
    }

    case 'replace': {
      const records = tool.records()
      const from = tool.findKey(records)
      if (from.type !== 'term') throw new ToolError('Only a licence key can be replaced.')
      if (revocations(records).has(`${from.keyId}:${from.serial}`)) throw new ToolError(`Licence ${serialLabel(from.keyId, from.serial)} has already been withdrawn.`)
      const firm = tool.firmGiven() ? tool.firm() : from.firm
      const keyId = tool.dev ? DEVELOPMENT_KEY_ID : str(opt, 'key-id') !== undefined ? tool.keyId() : from.keyId
      if (firm === from.firm && keyId === from.keyId) throw new ToolError('Give the firm’s new name with --firm (or a new signing key with --key-id).')
      const r = await tool.issue({
        keyId,
        type: 'term',
        term: from.term,
        issuedOn: tool.issuedOn(),
        startsOn: from.startsOn,
        machine: from.machineCode ? parseMachineCode(from.machineCode) : null,
        firm,
        account: from.account,
        replaces: from.serial,
        reference: tool.reference()
      })
      appendRevocation(tool.registerPath(), {
        keyId: from.keyId,
        serial: from.serial,
        reason: `replaced by ${serialLabel(r.keyId, r.serial)}`,
        createdAt: (io.now?.() ?? new Date()).toISOString()
      })
      tool.printIssued(r, [
        `Replaces licence ${serialLabel(from.keyId, from.serial)}: same dates, no extra time.`,
        'The old key is withdrawn in the register; run "trust-file --write" before the next release so it stops working.'
      ])
      return 0
    }

    case 'revoke': {
      const records = tool.records()
      const from = tool.findKey(records)
      const reason = str(opt, 'reason')?.trim()
      if (!reason) throw new ToolError('--reason is required (refund, leaked, issued in error…): it goes in the register.')
      if (revocations(records).has(`${from.keyId}:${from.serial}`)) throw new ToolError('That key is already withdrawn.')
      appendRevocation(tool.registerPath(), { keyId: from.keyId, serial: from.serial, reason, createdAt: (io.now?.() ?? new Date()).toISOString() })
      io.out(
        [
          `Withdrew ${describe(from)}.`,
          'It stops working on the firm’s PCs once they install a release built after:',
          '  npm run licence -- trust-file --write'
        ].join('\n')
      )
      return 0
    }

    case 'clock-reset': {
      const machine = tool.machine()
      if (!machine) throw new ToolError('A clock reset key is for one computer: add --machine with the code from the firm’s Licence screen.')
      const records = tool.records()
      const account = str(opt, 'serial') ? tool.findKey(records).account : null
      const firm = account ? accountFirm(records, account) : tool.firmGiven() ? tool.firm() : ''
      const issuedOn = tool.issuedOn()
      const r = await tool.issue({ keyId: tool.keyId(), type: 'clock_reset', term: { unit: 'days', amount: 1 }, issuedOn, startsOn: issuedOn, machine, firm, account, replaces: null, reference: tool.reference() })
      tool.printIssued(r)
      return 0
    }

    case 'show': {
      const records = tool.records()
      const r = tool.findKey(records)
      const withdrawn = revocations(records).get(`${r.keyId}:${r.serial}`)
      tool.printIssued(r, withdrawn ? [`WITHDRAWN: ${withdrawn}. Don’t send this key again.`] : [])
      return 0
    }

    case 'hmrc-secret': {
      const records = tool.records()
      const from = tool.findKey(records)
      if (from.type !== 'term') throw new ToolError('That is a clock reset key. An HMRC block goes with one of the firm’s licences: give its serial.')
      const withdrawn = revocations(records).get(`${from.keyId}:${from.serial}`)
      if (withdrawn) throw new ToolError(`Licence ${serialLabel(from.keyId, from.serial)} has been withdrawn (${withdrawn}). Issue the block with the firm’s current licence.`)
      const given = str(opt, 'generation')
      const generation = Number(given)
      if (given === undefined || !/^\d+$/.test(given) || generation < 1 || generation > 0xffff)
        throw new ToolError('--generation is required: 1 for the first secret, one more each time the secret is changed at the Developer Hub (1–65535).')
      const highest = hmrcGeneration(records, from.account)
      if (generation < highest)
        throw new ToolError(`${accountFirm(records, from.account)} already has an HMRC block of generation ${highest}. Use generation ${highest} (the same secret) or higher (a new one); the app refuses an older one.`)
      const signer = await tool.signer(from.keyId)
      const secret = await tool.hmrcSecret()
      const issuedOn = tool.issuedOn()
      let block: string
      try {
        block = issueHmrcSecret({ privateKey: signer.privateKey, licenceKey: from.key, generation, issuedOn, secret })
      } catch (err) {
        throw new ToolError(`${(err as Error).message}. Nothing was issued.`)
      }
      const verifier = publicKeyFromRaw(fromBase64Url(signer.publicKey))
      const opened = openHmrcBlock(block, from.key, (id) => (id === from.keyId ? verifier : null))
      if (!('block' in opened) || opened.block.secret !== secret || opened.block.generation !== generation || opened.block.serial !== from.serial) {
        throw new ToolError('The new block failed its own check, so nothing was recorded. Check the signing key file against your backups.')
      }
      appendHmrcSecret(tool.registerPath(), { keyId: from.keyId, serial: from.serial, account: from.account, generation, issuedOn, createdAt: (io.now?.() ?? new Date()).toISOString() })
      const notes =
        generation === highest
          ? [`Generation ${generation} again: the same secret, now bound to this licence key (for a renewal or a lost email).`]
          : highest
            ? [`Generation ${generation} replaces generation ${highest} in the firm’s app when the block is entered.`]
            : []
      io.out(
        [
          ...(signer.development ? [DEV_BANNER, ''] : []),
          `HMRC block, generation ${generation}, for licence ${serialLabel(from.keyId, from.serial)} (${from.firm}) · issued ${issuedOn}`,
          ...notes,
          'The secret is not kept: the register records only the licence and the generation.',
          '',
          hmrcMessageFor(from, generation, block)
        ].join('\n')
      )
      return 0
    }

    case 'verify': {
      const input = positional.join('')
      if (!input) throw new ToolError('Give the key to check: verify <KEY>.')
      const blockParts = splitHmrcBlock(input)
      if (blockParts && blockParts.body[0] >> 4 === HMRC_BLOCK_VERSION && (blockParts.body[1] & 15) === HMRC_BLOCK_KIND) {
        const b = blockParts.body
        const keyId = b[0] & 15
        const serial = (b[2] << 16) | (b[3] << 8) | b[4]
        const generation = (b[5] << 8) | b[6]
        const development = keyId === DEVELOPMENT_KEY_ID
        const publicKey = development ? DEVELOPMENT_PUBLIC_KEY : existsSync(tool.vaultPath(keyId)) ? tool.loadVault(keyId).publicKey : null
        if (!publicKey) throw new ToolError(`There is no signing key ${keyId} in ${tool.home} to check the block against.`)
        const verifier = publicKeyFromRaw(fromBase64Url(publicKey))
        const invalid = `INVALID: this HMRC block wasn’t issued with ${development ? 'the development key' : `signing key ${keyId}`}, or it has been altered.`
        if (!verifyEd25519(verifier, hmrcSigningInput(b), blockParts.signature)) {
          io.out(invalid)
          return 2
        }
        const registerTool = development ? new Tool(io, { ...opt, dev: true }) : tool
        const registered = registerTool.records()
        const licence = registered.find((r): r is KeyRecord => isKey(r) && r.keyId === keyId && r.serial === serial)
        const lines = [...(development ? [DEV_BANNER] : [])]
        if (!licence) {
          lines.push(`Signed HMRC block, generation ${generation}, for licence ${serialLabel(keyId, serial)}, which isn’t in the ${development ? 'development ' : ''}register, so it couldn’t be opened.`)
        } else {
          const opened = openHmrcBlock(input, licence.key, (id) => (id === keyId ? verifier : null))
          if (!('block' in opened)) {
            io.out(invalid)
            return 2
          }
          lines.push(`Valid HMRC block, generation ${generation}, for licence ${serialLabel(keyId, serial)} (${licence.firm}) · issued ${opened.block.issuedOn}`)
          const withdrawn = revocations(registered).get(`${keyId}:${serial}`)
          if (withdrawn) lines.push(`Its licence is WITHDRAWN in the register: ${withdrawn}`)
        }
        io.out(lines.join('\n'))
        return 0
      }
      if (isLegacyKey(input)) throw new ToolError('That is an older-format key (format 1), which the app no longer accepts. Issue the firm a new key.')
      const parts = splitKey(input)
      if (!parts) throw new ToolError('That isn’t a whole licence key. Copy the whole key; dashes and spaces don’t matter.')
      const keyId = parts.payload[0] & 15
      const development = keyId === DEVELOPMENT_KEY_ID
      const publicKey = development ? DEVELOPMENT_PUBLIC_KEY : existsSync(tool.vaultPath(keyId)) ? tool.loadVault(keyId).publicKey : null
      if (!publicKey) throw new ToolError(`There is no signing key ${keyId} in ${tool.home} to check it against.`)
      const ok = verifyEd25519(publicKeyFromRaw(fromBase64Url(publicKey)), signingInput(parts.payload), parts.signature)
      const decoded = decodePayload(parts.payload)
      if (!ok || 'problem' in decoded) {
        io.out(`INVALID: this key wasn’t issued with ${development ? 'the development key' : `signing key ${keyId}`}, or it has been altered.`)
        return 2
      }
      const p = decoded.payload
      const lines = [
        ...(development ? [DEV_BANNER] : []),
        p.type === 'term'
          ? `Valid licence ${serialLabel(p.signingKeyId, p.serial)} for ${p.firm} · ${termLabel(p.term)} · covers ${longDate(p.startsOn)} – ${longDate(lastDay(p.startsOn, p.term))} · issued ${p.issuedOn}`
          : `Valid clock reset ${serialLabel(p.signingKeyId, p.serial)} · issued ${p.issuedOn}`,
        p.machine ? `Locked to machine ${formatMachineCode(p.machine)}` : 'Works on any computer'
      ]
      const registerTool = development ? new Tool(io, { ...opt, dev: true }) : tool
      const withdrawn = revocations(registerTool.records()).get(`${p.signingKeyId}:${p.serial}`)
      if (withdrawn) lines.push(`WITHDRAWN in the register: ${withdrawn}`)
      const check = str(opt, 'machine')
      if (check && p.machine) {
        const m = parseMachineCode(check)
        lines.push(m && m.every((b, i) => b === p.machine?.[i]) ? 'Matches the machine code given.' : 'Does NOT match the machine code given.')
      }
      io.out(lines.join('\n'))
      return 0
    }

    case 'list': {
      const records = tool.records()
      const withdrawn = revocations(records)
      const filter = str(opt, 'firm')?.toLocaleLowerCase('en-GB')
      const lines: string[] = []
      for (const r of records) {
        if (isKey(r)) {
          if (filter && !r.firm.toLocaleLowerCase('en-GB').includes(filter)) continue
          const status = withdrawn.get(`${r.keyId}:${r.serial}`)
          lines.push(
            [
              serialLabel(r.keyId, r.serial).padEnd(9),
              r.type === 'term' ? `${r.startsOn} → ${r.validUntil}` : `clock reset ${r.issuedOn}  `,
              (r.machineCode ?? 'any computer').padEnd(16),
              r.firm,
              r.reference ?? '',
              status ? `[withdrawn: ${status}]` : ''
            ]
              .join('  ')
              .trimEnd()
          )
        } else if (isHmrcSecret(r)) {
          const firm = accountFirm(records, r.account)
          if (filter && !firm.toLocaleLowerCase('en-GB').includes(filter)) continue
          lines.push(`${serialLabel(r.keyId, r.serial).padEnd(9)}  HMRC block generation ${r.generation}, issued ${r.issuedOn}  ${firm}`)
        } else if (isLegacy(r)) {
          if (filter && !r.customer.toLocaleLowerCase('en-GB').includes(filter)) continue
          lines.push(`${serialLabel(r.keyId, r.serial).padEnd(9)}  issued ${r.issuedOn}  ${r.customer}  [older format: issue a new key]`)
        }
      }
      if (!lines.length) lines.push(filter ? 'No keys for that firm.' : 'No keys issued yet.')
      lines.push('', `${records.length} register line${records.length === 1 ? '' : 's'} · integrity verified${tool.dev ? ' · development register' : ''}`)
      io.out(lines.join('\n'))
      return 0
    }
  }
  throw new ToolError(`There is no "${cmd}" command. Run "npm run licence -- help" for the list.`)
}
