/**
 * The Licence Desk's work, without Electron (docs/04_TRD.md §12.9): main.ts
 * wires it to the window, and the tests call it directly. For Bitopi only.
 *
 * It holds no rule of its own about a key. An action becomes the arguments
 * of one command of the vendor's licence tool, and runLicenceTool
 * (tools/licence-generator/commands.ts), the function the command line
 * calls, does the rest; what it refuses, the Desk refuses in its words. The
 * list comes from readRegister, which checks the register's integrity on
 * every read.
 *
 *   the folder      the tool's own (--home), so the Desk and the commands
 *                   share one register
 *   the secrets     the passphrase, and the HMRC secret, reach the tool for
 *                   one call through the names it reads for scripted use,
 *                   and are kept nowhere
 *   the arguments   only the fields contract.ts lists for the action; a
 *                   value that starts with two dashes is refused, because
 *                   the tool would read it as an option; a licence number
 *                   written as the list writes it under a later signing
 *                   key ("1/000012") is sent as the number and that key
 */
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DEVELOPMENT_KEY_ID } from '../../src/main/licence/dev-key'
import { serialLabel } from '../../src/main/licence/format'
import { formatCivilDate } from '../../src/shared/domain/dates'
import { ToolError, runLicenceTool } from '../licence-generator/commands'
import { isHmrcSecret, isKey, isLegacy, readRegister, revocations, type KeyRecord, type RegisterRecord } from '../licence-generator/register'
import { ACTIONS, MIN_PASSPHRASE, type Action, type DeskStatus, type LicenceList, type LicenceRow, type RowState, type RunRequest, type RunResult } from './contract'

const REGISTER = 'register.jsonl'
const MESSAGE_START = '--- message for the firm ---'
const MESSAGE_END = '--- end ---'

const fail = (error: string): RunResult => ({ ok: false, error })

/** The signing keys in the folder, by number: the files the tool itself would list (never the development key's). */
function signingKeys(home: string): number[] {
  if (!existsSync(home)) return []
  return readdirSync(home)
    .map((f) => /^signing-key-(\d{1,2})\.json$/.exec(f))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => Number(m[1]))
    .filter((n) => n >= 0 && n <= 15 && n !== DEVELOPMENT_KEY_ID)
    .sort((a, b) => a - b)
}

/** The folder, its signing keys and whether its register can be trusted. */
export function deskStatus(home: string, version: string): DeskStatus {
  let register: DeskStatus['register']
  try {
    register = { ok: true, lines: readRegister(join(home, REGISTER)).length }
  } catch (err) {
    register = { ok: false, error: (err as Error).message }
  }
  return { home, signingKeys: signingKeys(home), register, version }
}

const long = (date: string): string => formatCivilDate(date, 'long')

function stateOf(r: KeyRecord, withdrawn: string | undefined, today: string): RowState {
  if (withdrawn !== undefined) return 'withdrawn'
  if (today < r.startsOn) return 'starts-later'
  return today > r.validUntil ? 'ended' : 'current'
}

function rowOf(r: RegisterRecord, records: readonly RegisterRecord[], withdrawn: ReadonlyMap<string, string>, today: string): LicenceRow | null {
  const base = { id: String(r.seq), label: serialLabel(r.keyId, r.serial), serial: r.serial, keyId: r.keyId }
  if (isKey(r)) {
    const reason = withdrawn.get(`${r.keyId}:${r.serial}`)
    const term = r.type === 'term'
    return {
      ...base,
      kind: term ? 'licence' : 'clock-reset',
      firm: r.firm,
      covers: term ? `${long(r.startsOn)} to ${long(r.validUntil)}` : `Clock reset, issued ${long(r.issuedOn)}`,
      machineCode: r.machineCode,
      reference: r.reference,
      state: term ? stateOf(r, reason, today) : reason !== undefined ? 'withdrawn' : null,
      withdrawn: reason ?? null
    }
  }
  if (isHmrcSecret(r)) {
    const firm = records.filter((k): k is KeyRecord => isKey(k) && k.account === r.account).at(-1)?.firm ?? ''
    return { ...base, kind: 'hmrc-block', firm, covers: `HMRC block, generation ${r.generation}, issued ${long(r.issuedOn)}`, machineCode: null, reference: null, state: null, withdrawn: null }
  }
  if (isLegacy(r)) {
    return { ...base, kind: 'older-format', firm: r.customer, covers: `Older format, issued ${long(r.issuedOn)}: issue a new key`, machineCode: r.machineCode, reference: r.reference, state: null, withdrawn: null }
  }
  return null // a withdrawal shows on its key's row
}

/** The register as rows, newest first; or why it can't be trusted. `today` is the day in the UK, YYYY-MM-DD. */
export function licenceRows(home: string, today: string): LicenceList {
  let records: RegisterRecord[]
  try {
    records = readRegister(join(home, REGISTER))
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
  const withdrawn = revocations(records)
  const rows = records.map((r) => rowOf(r, records, withdrawn, today)).filter((row): row is LicenceRow => row !== null)
  return { ok: true, rows: rows.reverse() }
}

/** The command's arguments from the action's own fields, or the reason a value is refused. */
function argumentsFor(action: Action, home: string, values: RunRequest['values']): string[] | string {
  for (const name of Object.keys(values)) {
    if (!action.fields.some((f) => f.name === name)) return `“${action.title}” has no field called “${name}”.`
  }
  const named: string[] = []
  const unnamed: string[] = []
  for (const field of action.fields) {
    const raw = values[field.name]
    if (field.kind === 'tick') {
      if (raw !== undefined && typeof raw !== 'boolean') return `“${field.label}” is either on or off.`
      if (raw === true) named.push(`--${field.name}`)
      continue
    }
    if (raw !== undefined && typeof raw !== 'string') return `${field.label} must be text.`
    // A key may be pasted over several lines; the tool ignores its spaces.
    const text = field.kind === 'key' ? (raw ?? '').replace(/\s+/g, '') : (raw ?? '').trim()
    if (!text) {
      if (field.required) return `${field.label} is needed.`
      continue
    }
    if (text.startsWith('--')) return `${field.label} can’t start with two dashes.`
    // A licence number as the list writes it under a later signing key, "1/000012": the key's number, then the licence's.
    const underKey = field.name === 'serial' ? /^(\d{1,2})\/(\d+)$/.exec(text) : null
    if (underKey) named.push('--serial', underKey[2], '--key-id', underKey[1])
    else if (field.kind === 'key') unnamed.push(text)
    else named.push(`--${field.name}`, text)
  }
  return [action.command, ...unnamed, '--home', home, ...named]
}

/** A secret as typed; anything that isn't text counts as not typed (the handler passes on whatever the window sent). */
const typed = (value: unknown): string => (typeof value === 'string' ? value : '')

/** What the tool is to read in place of asking, or the reason a secret is refused. */
function secretsFor(action: Action, request: RunRequest): Record<string, string> | string {
  if (action.secret === 'none') return {}
  const passphrase = typed(request.passphrase)
  if (action.secret === 'new-passphrase') {
    if (passphrase.length < MIN_PASSPHRASE) return `Choose a passphrase of ${MIN_PASSPHRASE} or more characters. Nothing was created.`
    if (typed(request.passphraseAgain) !== passphrase) return 'The two passphrases didn’t match. Nothing was created.'
    return { LICENCE_PASSPHRASE: passphrase }
  }
  if (!passphrase) return 'Type the signing key’s passphrase.'
  if (action.secret === 'passphrase') return { LICENCE_PASSPHRASE: passphrase }
  const secret = typed(request.hmrcSecret).trim()
  if (!secret) return 'Type the production client secret from the HMRC Developer Hub.'
  if (typed(request.hmrcSecretAgain).trim() !== secret) return 'The two secrets didn’t match. Nothing was issued.'
  return { LICENCE_PASSPHRASE: passphrase, HMRC_PRODUCTION_SECRET: secret }
}

/**
 * What the tool printed, in parts: the message for the firm, the key it ends
 * with (not for an HMRC block, whose message holds two), and the summary,
 * which is everything outside the message's block.
 */
function parts(action: Action | null, output: string): { summary: string; message: string | null; key: string | null } {
  const start = output.indexOf(MESSAGE_START)
  const end = output.indexOf(MESSAGE_END, start)
  if (start < 0 || end < 0) return { summary: output, message: null, key: null }
  const message = output.slice(start + MESSAGE_START.length, end).trim()
  const summary = `${output.slice(0, start)}${output.slice(end + MESSAGE_END.length)}`.trim()
  return { summary, message, key: action?.id === 'hmrc-block' ? null : (message.split('\n').at(-1) ?? null) }
}

async function runTool(argv: readonly string[], env: Record<string, string>, now?: () => Date): Promise<{ code: number; output: string }> {
  const printed: string[] = []
  const code = await runLicenceTool(argv, { env, out: (text) => void printed.push(text), now })
  return { code, output: printed.join('\n') }
}

function refusal(err: unknown): RunResult {
  if (err instanceof ToolError) return fail(err.message)
  return fail(`The licence tool stopped unexpectedly: ${err instanceof Error ? err.message : String(err)}`)
}

/** Runs one action through the licence tool. The secrets in `request` are used for this call and kept nowhere. */
export async function runAction(home: string, request: RunRequest, opts: { now?: () => Date } = {}): Promise<RunResult> {
  const action = ACTIONS.find((a) => a.id === request?.action)
  if (!action) return fail('The Licence Desk has no such action.')
  if (action.id === 'trust-file') return fail('The trust file is saved with “Save trust file…”, which asks where to put it.')
  const values = request.values ?? {}
  if (typeof values !== 'object' || Array.isArray(values)) return fail('The fields weren’t sent as the Licence Desk expects.')
  const argv = argumentsFor(action, home, values)
  if (typeof argv === 'string') return fail(argv)
  const env = secretsFor(action, request)
  if (typeof env === 'string') return fail(env)
  try {
    const { code, output } = await runTool(argv, env, opts.now)
    // The tool prints its answer and returns 2 for a key or block that fails its check.
    return code === 0 ? { ok: true, output, ...parts(action, output) } : fail(output || 'The licence tool refused that.')
  } catch (err) {
    return refusal(err)
  }
}

/** Writes the trust file (public-keys.ts) to `target`, as `trust-file --write <target>` does. */
export async function saveTrustFile(home: string, target: string): Promise<RunResult> {
  if (!target || target.startsWith('--')) return fail('Choose where to save the trust file.')
  try {
    const { output } = await runTool(['trust-file', '--home', home, '--write', target], {})
    return { ok: true, output, ...parts(null, output) }
  } catch (err) {
    return refusal(err)
  }
}
