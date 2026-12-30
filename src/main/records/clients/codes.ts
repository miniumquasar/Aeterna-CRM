/**
 * Client codes. Every client has one (CL0001), given automatically when the
 * client is added: the next number after the highest ever given, so a
 * deleted client's code is never handed out again. A manager or partner can
 * change a code (to the practice's own scheme, say), but never remove it,
 * since the client's records are kept under it. Codes are kept in capitals
 * and are unique whatever their case.
 */
import { CLIENT_LIMITS, codeProblem } from '@shared/domain/clients'
import { seesAllClients, type Actor } from '../../access/policy'
import type { Db } from '../../db/connection'
import { conflict, invalid } from '../../ipc/errors'

/** Where the highest number given so far is kept (migration 0410 seeds it). */
const LAST_NUMBER_KEY = 'clients_last_code_number'

const PREFIX = 'CL'

export const formatClientCode = (n: number): string => `${PREFIX}${String(n).padStart(4, '0')}`

/** The number in a code in the app's own scheme ('CL0042' → 42), or null. */
export function codeNumber(code: string): number | null {
  const m = /^CL(\d{1,9})$/i.exec(code.trim())
  return m ? Number(m[1]) : null
}

function lastNumber(db: Db): number {
  const row = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(LAST_NUMBER_KEY) as { value: string } | undefined
  const stored = row ? Number(row.value) : 0
  // Codes added by an import or another route still count, so nothing is handed out twice.
  const highest = db.prepare("SELECT max(CAST(substr(code, 3) AS INTEGER)) AS n FROM clients WHERE upper(code) GLOB 'CL[0-9]*' AND substr(code, 3) NOT GLOB '*[^0-9]*'").get() as {
    n: number | null
  }
  return Math.max(Number.isFinite(stored) ? stored : 0, highest.n ?? 0)
}

interface CodeHolder {
  id: number
  name: string
  code: string
  assigned_to: number | null
}

const taken = (db: Db, code: string, exceptId: number | null = null): CodeHolder | undefined =>
  db.prepare('SELECT id, name, code, assigned_to FROM clients WHERE code = ? COLLATE NOCASE AND id IS NOT ?').get(code, exceptId) as CodeHolder | undefined

/** The code the next client added will get, without taking it. */
export function peekNextCode(db: Db): string {
  let n = lastNumber(db) + 1
  while (taken(db, formatClientCode(n))) n += 1
  return formatClientCode(n)
}

/** Takes the next code (inside the caller's transaction). */
export function takeNextCode(db: Db, now: Date): string {
  const code = peekNextCode(db)
  remember(db, codeNumber(code) ?? 0, now)
  return code
}

function remember(db: Db, n: number, now: Date): void {
  if (n <= 0) return
  const at = now.toISOString()
  db.prepare(
    `INSERT INTO app_meta (key, value, created_at, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
     WHERE CAST(app_meta.value AS INTEGER) < CAST(excluded.value AS INTEGER)`
  ).run(LAST_NUMBER_KEY, String(n), at, at)
}

/**
 * A code a person typed, tidied and checked: capitals, no spaces at the
 * ends, letters and digits (with - / . between), and not another client's.
 * A clash names the client holding the code only to someone who may see
 * that client (a manager, a partner, or the member of staff it is assigned
 * to); anyone else is told another client has it. Nothing is written.
 */
export function checkedCode(db: Db, actor: Actor, raw: unknown, exceptId: number | null): string {
  const text = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim().toUpperCase() : ''
  const problem = codeProblem(text)
  if (problem) throw invalid(problem, 'code')
  if (text.length > CLIENT_LIMITS.code) throw invalid(`A client code can be at most ${CLIENT_LIMITS.code} characters.`, 'code')
  const other = taken(db, text, exceptId)
  if (other) {
    const whose = seesAllClients(actor) || other.assigned_to === actor.id ? other.name : 'another client'
    throw conflict(`The code ${other.code} is already used by ${whose}. Choose another.`, 'code')
  }
  return text
}

/** Takes a code a person typed, checked by checkedCode(). One in the app's own scheme moves the counter on, so it isn't given again. */
export function chosenCode(db: Db, actor: Actor, raw: unknown, exceptId: number | null, now: Date): string {
  const text = checkedCode(db, actor, raw, exceptId)
  const n = codeNumber(text)
  if (n !== null) remember(db, n, now)
  return text
}
