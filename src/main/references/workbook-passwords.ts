/**
 * Loads the passwords from the master workbook's Credentials sheet into the
 * vault — the 225 the importer deliberately left behind — together with the
 * rows that hold only a user ID, so every login lives in one place.
 *
 *   read      the file is hashed and parsed from the same bytes, so what is
 *             checked is what is read.
 *   flags     a password with no user ID, or a user ID with no password, is
 *             flagged (never refused). A password used on several rows is normal.
 *   plan      each row gets one outcome (load, already stored, waiting
 *             for permission, switch off, unknown client, duplicate). Clients
 *             are found through the importer's own mapping (external_ids), so
 *             a client code renamed since the import still matches.
 *   preview   outcomes and counts only — never a password — plus a fingerprint
 *             of the file hash and every row's outcome.
 *   commit    re-plans, refuses if the fingerprint differs, and stores each
 *             password through the vault (same rules, encryption and audit as
 *             adding one by hand), all in one transaction.
 *
 * Government sign-ins (all of the workbook's, as it happens) still need the
 * practice switch on and each client's permission on record.
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import type { Database } from 'better-sqlite3-multiple-ciphers'
import type { LoginFlag, WorkbookPasswordOutcome, WorkbookPasswordPreview, WorkbookPasswordResult, WorkbookPasswordRow } from '../../shared/types'
import { isGovernmentSignIn } from '../../shared/references'
import { readSheet } from '../import/core/xlsx'
import { SOURCE_SYSTEM } from '../import/adapters/dynamic-master-v2.vocab'
import { canManage, UserFacingError, type Actor, type AuditFn } from './service'
import type { CredentialVault } from './vault'

export interface WorkbookCredential {
  credId: string
  sheetRow: number
  clientKey: string
  system: string
  userId: string | null
  /** Exactly as in the cell; null when the row has a user ID but no password. */
  password: string | null
  lastVerified: string | null
  notes: string | null
}

export interface WorkbookCredentials {
  sha256: string
  credentials: WorkbookCredential[]
}

const cellText = (v: unknown): string | null => {
  if (v === null || v === undefined) return null
  const s = (v instanceof Date ? v.toISOString().slice(0, 10) : String(v)).trim()
  return s.length ? s : null
}

/** Rows of the Credentials sheet with a user ID, a password, or both. */
export async function readWorkbookCredentials(path: string): Promise<WorkbookCredentials> {
  const bytes = await readFile(path)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const wb = new ExcelJS.Workbook()
  try {
    // exceljs types its input as an ArrayBuffer; hand it exactly the bytes that were hashed
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  } catch {
    throw new UserFacingError('That file can’t be read as an Excel workbook.')
  }
  const sheet = readSheet(wb, 'Credentials', 'CRED_ID')
  if (!sheet) throw new UserFacingError('This workbook has no Credentials sheet, so there are no passwords to load.')
  for (const col of ['CLIENT_ID', 'SYSTEM', 'USER_ID', 'PASSWORD']) {
    if (!sheet.headers.includes(col)) throw new UserFacingError(`The Credentials sheet has no ${col} column.`)
  }
  const credentials: WorkbookCredential[] = []
  for (const rec of sheet.records) {
    const v = rec.values
    const raw = v.PASSWORD
    const text = raw === null || raw === undefined ? '' : raw instanceof Date ? raw.toISOString() : String(raw)
    const password = text.trim() === '' ? null : text
    const credId = cellText(v.CRED_ID)
    const userId = cellText(v.USER_ID)
    if (!credId || (password === null && userId === null)) continue
    credentials.push({
      credId,
      sheetRow: rec.row,
      clientKey: cellText(v.CLIENT_ID) ?? '',
      system: cellText(v.SYSTEM) ?? 'Unknown system',
      userId,
      password,
      lastVerified: cellText(v.LAST_VERIFIED),
      notes: cellText(v.NOTES)
    })
  }
  return { sha256, credentials }
}

interface Existing {
  id: number
  platform: string
  login_id: string | null
  url: string | null
  notes: string | null
  has_password: number
}

interface Action {
  credential: WorkbookCredential
  clientRef: string
  existing: Existing | null
}

export interface PasswordLoadPlan {
  preview: Omit<WorkbookPasswordPreview, 'fileName'>
  actions: Action[]
}

const emptyCounts = (): Record<WorkbookPasswordOutcome, number> => ({
  load: 0, stored: 0, needs_permission: 0, switch_off: 0, unknown_client: 0, duplicate: 0
})

export function planPasswordLoad(db: Database, vault: CredentialVault, source: WorkbookCredentials): PasswordLoadPlan {
  const switchOn = vault.governmentSignIn().allowed
  const byExternal = db.prepare(
    `SELECT c.ref, c.client_name FROM external_ids e JOIN clients c ON c.id = e.entity_id
     WHERE e.source_system = ? AND e.entity_table = 'clients' AND e.external_key = ?`
  )
  const byRef = db.prepare('SELECT ref, client_name FROM clients WHERE ref = ?')
  const findExisting = db.prepare(
    `SELECT v.id, v.platform, v.login_id, v.url, v.notes,
            EXISTS (SELECT 1 FROM credential_secrets s WHERE s.credential_id = v.id AND s.field = 'password' AND s.label = '') AS has_password
     FROM credential_vault v
     WHERE v.owner = 'client' AND v.client_ref = ? AND lower(v.platform) = lower(?) AND lower(coalesce(v.login_id, '')) = lower(?)
     ORDER BY v.id LIMIT 1`
  )
  const consent = new Map<string, boolean>()
  const hasConsent = (ref: string): boolean => {
    if (!consent.has(ref)) consent.set(ref, vault.activeConsent(ref) !== null)
    return consent.get(ref) as boolean
  }

  const rows: WorkbookPasswordRow[] = []
  const rowExisting: Array<number | null> = []
  const actions: Action[] = []
  const seen = new Set<string>()
  const counts = emptyCounts()
  const waiting = new Map<string, { clientRef: string; clientName: string; logins: number }>()
  // Flags, not errors: a password with no user ID beside it, or a user ID with no password.
  // The same password appearing on several rows is normal and is not flagged.
  const flagged: Record<LoginFlag, number> = { no_user_id: 0, no_password: 0 }

  for (const c of source.credentials) {
    const client = (byExternal.get(SOURCE_SYSTEM, c.clientKey) ?? byRef.get(c.clientKey)) as { ref: string; client_name: string } | undefined
    const government = isGovernmentSignIn(c.system)
    const flags: LoginFlag[] = []
    if (c.userId === null) flags.push('no_user_id')
    if (c.password === null) flags.push('no_password')
    for (const f of flags) flagged[f] += 1
    let outcome: WorkbookPasswordOutcome
    let existing: Existing | null = null
    if (!client) {
      outcome = 'unknown_client'
    } else {
      const key = `${client.ref}\u0000${c.system.toLowerCase()}\u0000${(c.userId ?? '').toLowerCase()}`
      if (seen.has(key)) {
        outcome = 'duplicate'
      } else {
        seen.add(key)
        existing = (findExisting.get(client.ref, c.system, c.userId ?? '') as Existing | undefined) ?? null
        // a login already in the vault: done if it has a password, or if the row brings none
        if (existing && (existing.has_password || c.password === null)) outcome = 'stored'
        else if (government && !switchOn) outcome = 'switch_off'
        else if (government && !hasConsent(client.ref)) outcome = 'needs_permission'
        else outcome = 'load'
      }
    }
    counts[outcome] += 1
    if (outcome === 'needs_permission' && client) {
      const w = waiting.get(client.ref) ?? { clientRef: client.ref, clientName: client.client_name, logins: 0 }
      w.logins += 1
      waiting.set(client.ref, w)
    }
    if (outcome === 'load' && client) actions.push({ credential: c, clientRef: client.ref, existing })
    rowExisting.push(outcome === 'load' ? (existing?.id ?? null) : null)
    rows.push({
      credId: c.credId,
      sheetRow: c.sheetRow,
      clientRef: client?.ref ?? null,
      clientName: client?.client_name ?? null,
      platform: c.system,
      loginId: c.userId,
      government,
      outcome,
      flags
    })
  }

  const fingerprint = createHash('sha256')
    .update(JSON.stringify({ file: source.sha256, switchOn, rows: rows.map((r, i) => [r.credId, r.clientRef, r.outcome, rowExisting[i]]) }))
    .digest('hex')

  return {
    preview: {
      fingerprint,
      rowsRead: source.credentials.length,
      passwordRows: source.credentials.filter((c) => c.password !== null).length,
      switchOn,
      counts,
      flagged,
      clientsNeedingPermission: [...waiting.values()].sort((a, b) => a.clientName.localeCompare(b.clientName)),
      rows
    },
    actions
  }
}

const notesFor = (c: WorkbookCredential): string =>
  [`Loaded from the master workbook (${c.credId}).`, c.lastVerified ? `Last verified there on ${c.lastVerified}.` : null, c.notes]
    .filter(Boolean)
    .join('\n')

/** Stores every planned password through the vault, in one transaction. */
export function commitPasswordLoad(
  db: Database,
  vault: CredentialVault,
  plan: PasswordLoadPlan,
  actor: Actor,
  audit: AuditFn,
  file: { name: string; sha256: string }
): WorkbookPasswordResult {
  if (!canManage(actor)) throw new UserFacingError('Only partners and managers can load passwords.')
  if (plan.actions.length === 0) throw new UserFacingError('There is nothing to load.')
  const withPassword = plan.actions.filter((a) => a.credential.password !== null).length
  if (withPassword > 0 && !vault.status(actor).unlocked) throw new UserFacingError('The vault is locked. Unlock it with the vault passphrase first.')
  db.transaction(() => {
    for (const a of plan.actions) {
      vault.save(
        {
          id: a.existing?.id,
          owner: 'client',
          clientRef: a.clientRef,
          platform: a.existing?.platform ?? a.credential.system,
          loginId: a.existing ? a.existing.login_id : a.credential.userId,
          url: a.existing?.url ?? null,
          notes: a.existing ? a.existing.notes : notesFor(a.credential),
          secrets: a.credential.password !== null ? [{ field: 'password', value: a.credential.password }] : []
        },
        actor,
        audit
      )
    }
    audit('Loaded passwords from the master workbook', 'credential_vault', 'workbook', null, {
      file_name: file.name,
      file_sha256: file.sha256,
      loaded: plan.actions.length,
      with_password: withPassword,
      ...plan.preview.counts
    })
  })()
  return { loaded: plan.actions.length, withPassword, counts: plan.preview.counts }
}
