/**
 * Loading the master workbook's passwords into the vault: the import
 * domain's later job. It reads the Credentials sheet (the rows with a user
 * ID, a password or both, with the file's sha256) and hands them here, so
 * no password is shown and nothing is stored that wasn't previewed.
 *
 *   flags     a password with no user ID, or a user ID with no password, is
 *             flagged (never refused). A password used on several rows is
 *             normal and is never flagged.
 *   plan      each row gets one outcome: load, already stored, waiting for
 *             permission, switch off, unknown client, duplicate (the same
 *             client, platform and user ID as an earlier row). A login
 *             already held without a password takes the row's password.
 *   preview   previewWorkbookLogins(db, actor, source, now): outcomes and
 *             counts only, never a password, plus a fingerprint of the file
 *             hash, the switch and every row's outcome.
 *   permission
 *             recordConsents (vault.ts, the vault.recordConsents channel):
 *             permission in one step for the clients whose sign-ins wait on it.
 *   commit    loadWorkbookLogins(db, actor, source, fingerprint, now)
 *             re-plans, refuses if the fingerprint differs, and stores each
 *             password through the vault (same rules, sealing and audit as
 *             adding one by hand), all in one transaction; a second run
 *             finds them already stored and has nothing to load.
 *
 * Government sign-ins (all of the workbook's, as it happens) still need the
 * practice's switch on and each client's permission on record.
 */
import { createHash } from 'node:crypto'
import type { WorkbookLoginLoadResult, WorkbookLoginOutcome, WorkbookLoginPreview, WorkbookLoginPreviewRow, WorkbookLoginRow } from '@shared/contracts/references'
import type { LoginFlag } from '@shared/domain/reference-types'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { requireRole } from '../access/policy'
import type { Db } from '../db/connection'
import { conflict, invalid } from '../ipc/errors'
import { LIMITS, nowIso } from './common'
import { activeConsent, governmentSignInAllowed, loginKindFor, sealSecret, storeLogin, vaultKey, vaultUnlocked } from './vault'

/** What the import domain hands over: the rows and the sha256 of the file they were read from. */
export interface WorkbookLoginSource {
  sha256: string
  rows: readonly WorkbookLoginRow[]
}

interface ClientLite {
  id: number
  code: string
  name: string
}

interface Existing {
  id: number
  has_password: number
}

interface Action {
  index: number
  client: ClientLite
  platform: string
  loginId: string | null
  existing: Existing | null
}

interface Plan {
  preview: WorkbookLoginPreview
  actions: Action[]
}

const tidy = (v: string | null | undefined, max: number): string | null => {
  const t = (v ?? '').trim()
  return t ? t.slice(0, max) : null
}

const emptyCounts = (): Record<WorkbookLoginOutcome, number> => ({ load: 0, stored: 0, needs_permission: 0, switch_off: 0, unknown_client: 0, duplicate: 0 })

function plan(db: Db, source: WorkbookLoginSource): Plan {
  const switchOn = governmentSignInAllowed(db)
  const byId = db.prepare('SELECT id, code, name FROM clients WHERE id = ?')
  const findExisting = db.prepare(
    `SELECT v.id, EXISTS (SELECT 1 FROM credential_secrets s WHERE s.credential_id = v.id AND s.field = 'password' AND s.label = '') AS has_password
     FROM credential_vault v WHERE v.owner = 'client' AND v.client_id = ? AND lower(v.platform) = lower(?) AND lower(coalesce(v.login_id, '')) = lower(?) ORDER BY v.id LIMIT 1`
  )
  const consent = new Map<number, boolean>()
  const hasConsent = (id: number): boolean => {
    if (!consent.has(id)) consent.set(id, activeConsent(db, id) !== null)
    return consent.get(id) as boolean
  }
  const rows: WorkbookLoginPreviewRow[] = []
  const rowExisting: Array<number | null> = []
  const actions: Action[] = []
  const seen = new Set<string>()
  const counts = emptyCounts()
  const waiting = new Map<number, { client: ClientLite; logins: number }>()
  const flagged: Record<LoginFlag, number> = { no_user_id: 0, no_password: 0 }

  source.rows.forEach((r, index) => {
    const client = r.clientId !== null ? ((byId.get(r.clientId) as ClientLite | undefined) ?? null) : null
    const platform = tidy(r.platform, LIMITS.platform) ?? 'Unknown system'
    const loginId = tidy(r.loginId, LIMITS.loginId)
    const kind = loginKindFor(platform, tidy(r.url, LIMITS.url))
    const flags: LoginFlag[] = []
    if (loginId === null) flags.push('no_user_id')
    if (r.password === null || r.password === '') flags.push('no_password')
    for (const f of flags) flagged[f] += 1
    let outcome: WorkbookLoginOutcome
    let existing: Existing | null = null
    if (!client) outcome = 'unknown_client'
    else {
      const key = `${client.id}\u0000${platform.toLowerCase()}\u0000${(loginId ?? '').toLowerCase()}`
      if (seen.has(key)) outcome = 'duplicate'
      else {
        seen.add(key)
        existing = (findExisting.get(client.id, platform, loginId ?? '') as Existing | undefined) ?? null
        // A login already in the vault: done if it has a password, or if the row brings none.
        if (existing && (existing.has_password || !r.password)) outcome = 'stored'
        else if (kind === 'government_sign_in' && !switchOn) outcome = 'switch_off'
        else if (kind === 'government_sign_in' && !hasConsent(client.id)) outcome = 'needs_permission'
        else outcome = 'load'
      }
    }
    counts[outcome] += 1
    if (outcome === 'needs_permission' && client) {
      const w = waiting.get(client.id) ?? { client, logins: 0 }
      w.logins += 1
      waiting.set(client.id, w)
    }
    if (outcome === 'load' && client) actions.push({ index, client, platform, loginId, existing })
    rowExisting.push(outcome === 'load' ? (existing?.id ?? null) : null)
    rows.push({ index, credId: r.credId, client, clientRef: r.clientRef, platform, loginId, kind, flags, outcome })
  })

  const fingerprint = createHash('sha256')
    .update(JSON.stringify({ file: source.sha256, switchOn, rows: rows.map((r, i) => [r.credId, r.client?.id ?? null, r.outcome, rowExisting[i]]) }))
    .digest('hex')
  return {
    preview: {
      rows,
      rowsRead: source.rows.length,
      passwordRows: source.rows.filter((r) => r.password !== null && r.password !== '').length,
      switchOn,
      counts,
      flagged,
      clientsNeedingPermission: [...waiting.values()].map((w) => ({ ...w.client, logins: w.logins })).sort((a, b) => a.name.localeCompare(b.name)),
      fingerprint
    },
    actions
  }
}

export function previewWorkbookLogins(db: Db, actor: Actor, source: WorkbookLoginSource, now: Date): WorkbookLoginPreview {
  requireRole(actor, 'manager', 'load passwords')
  void now
  return plan(db, source).preview
}

const notesFor = (r: WorkbookLoginRow): string | null =>
  [`Loaded from the master workbook (${r.credId}).`, r.lastVerified ? `Last verified there on ${r.lastVerified}.` : null, tidy(r.notes, LIMITS.notes)].filter(Boolean).join('\n') || null

/** Stores every planned password through the vault, in one transaction. */
export function loadWorkbookLogins(db: Db, actor: Actor, source: WorkbookLoginSource, fingerprint: string, now: Date): WorkbookLoginLoadResult {
  requireRole(actor, 'manager', 'load passwords')
  const planned = plan(db, source)
  if (planned.preview.fingerprint !== fingerprint) throw conflict('Something changed since the preview: the file, a permission or the switch. Preview again before loading.')
  if (planned.actions.length === 0) throw invalid('There is nothing to load.')
  const withPassword = planned.actions.filter((a) => !!source.rows[a.index].password).length
  if (withPassword > 0 && !vaultUnlocked(db, now)) vaultKey(db, now)
  const update = db.prepare('UPDATE credential_vault SET updated_at = ?, updated_by = ? WHERE id = ?')
  return db.transaction((): WorkbookLoginLoadResult => {
    for (const a of planned.actions) {
      const r = source.rows[a.index]
      const password = r.password ? r.password.slice(0, LIMITS.secret) : null
      if (a.existing && password) {
        // The login is held without a password: the row's password joins it.
        const { sealed, keyVersion } = sealSecret(db, a.existing.id, 'password', '', password, now)
        db.prepare(
          `INSERT INTO credential_secrets (credential_id, field, label, secret_enc, key_version, created_at, updated_at) VALUES (?, 'password', '', ?, ?, ?, ?)
           ON CONFLICT (credential_id, field, label) DO UPDATE SET secret_enc = excluded.secret_enc, key_version = excluded.key_version, updated_at = excluded.updated_at`
        ).run(a.existing.id, sealed, keyVersion, nowIso(now), nowIso(now))
        update.run(nowIso(now), actor.id, a.existing.id)
        recordChange(db, actor, { action: 'vault.saveLogin', entity: 'credential', entityId: a.existing.id, clientId: a.client.id, summary: `Loaded the workbook’s password into the stored login for ${a.platform} (${a.client.name})`, after: { platform: a.platform, fields: ['password'] } }, now)
        continue
      }
      storeLogin(
        db,
        actor,
        { owner: 'client', clientId: a.client.id, platform: a.platform, loginId: a.loginId, url: tidy(r.url, LIMITS.url), notes: notesFor(r), secrets: password ? [{ field: 'password', label: '', value: password }] : [] },
        now,
        'Loaded from the workbook'
      )
    }
    recordChange(
      db,
      actor,
      { action: 'vault.loadWorkbook', entity: 'credential', entityId: 'workbook', summary: `Loaded ${planned.actions.length.toLocaleString('en-GB')} login${planned.actions.length === 1 ? '' : 's'} from the master workbook (${withPassword} with a password)`, after: { file_sha256: source.sha256, loaded: planned.actions.length, with_password: withPassword, ...planned.preview.counts } },
      now
    )
    return { loaded: planned.actions.length, withPassword, counts: planned.preview.counts }
  })()
}
