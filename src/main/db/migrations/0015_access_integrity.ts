import type { Database } from 'better-sqlite3-multiple-ciphers'
import type { Migration } from '../migrate'
import { MAX_PENCE, parsePounds } from '../../../shared/money'
import { checkNino, isGovernmentSignIn } from '../../../shared/references'

/**
 * 0015 — access and integrity.
 *
 *   money        the six money columns hold whole pence (integers) instead of
 *                floating-point pounds: clients.annual_fee, client_services.fee,
 *                payments.amount and .vat_amount, payment_receipts.amount and
 *                partnership_members.capital become *_pence. A value that can't be
 *                read as money (text pasted from a spreadsheet, say) is never
 *                guessed: it is left empty and listed, with the original text, in
 *                the data-issue register. So is a value rounded to the penny.
 *   logins       every row of the older `logins` list moves into stored logins
 *                (credential_vault) as a login with no password — which the app
 *                flags "No password" — keeping account id, 2-step, status, last
 *                access and notes in the login's notes. An HMRC or GOV.UK sign-in
 *                for a client with no permission on record is moved too, never
 *                dropped, and listed for the practice to record the permission.
 *                The table then goes.
 *   NINO         kept once: on the client record, inside the encrypted database,
 *                masked on screen. personal_info.ni_encrypted, which nothing
 *                writes, goes; any value found there moves to the client record
 *                when that is empty. One that differs is kept in that client's
 *                identity-details notes (which go with the client) and listed;
 *                the append-only audit log only ever holds it masked.
 *   names        two accounts sharing one name would see each other's clients
 *                (work is assigned by name): any such pair is listed.
 *   audit log    append-only, like the import journal: rows can be added, never
 *                changed or deleted.
 *   assistant    each conversation message records who had it.
 *   indexes      for the lookups every staff-scoped screen makes.
 */

const MONEY: ReadonlyArray<{ table: string; from: string; to: string; label: string; negative: boolean }> = [
  { table: 'clients', from: 'annual_fee', to: 'annual_fee_pence', label: 'annual fee', negative: false },
  { table: 'client_services', from: 'fee', to: 'fee_pence', label: 'service fee', negative: false },
  { table: 'payments', from: 'amount', to: 'amount_pence', label: 'invoice amount', negative: false },
  { table: 'payments', from: 'vat_amount', to: 'vat_pence', label: 'invoice VAT', negative: false },
  { table: 'payment_receipts', from: 'amount', to: 'amount_pence', label: 'receipt amount', negative: true },
  { table: 'partnership_members', from: 'capital', to: 'capital_pence', label: 'partner’s capital', negative: true }
]

const integerCheck = (column: string): string => `INTEGER CHECK (${column} IS NULL OR typeof(${column}) = 'integer')`

/** What one row of each table is, for the messages in the data-issue register. */
const ROW_NOUN: Readonly<Record<string, string>> = {
  clients: 'client', client_services: 'service', payments: 'invoice', payment_receipts: 'receipt', partnership_members: 'partner record'
}

const q = (name: string): string => `"${name.replace(/"/g, '""')}"`

/**
 * What this migration removes exists only in databases from earlier versions, so
 * statements naming it are built from these constants rather than written as
 * plain SQL text (tests/contract checks plain SQL against the current schema).
 */
const OLD_LOGINS = 'logins'
const OLD_NINO = 'ni_encrypted'

function hasColumn(db: Database, table: string, column: string): boolean {
  return (db.prepare(`PRAGMA table_info(${q(table)})`).all() as Array<{ name: string }>).some((c) => c.name === column)
}

function hasTable(db: Database, table: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined
}

function issue(
  db: Database,
  i: { key: string; severity: 'medium' | 'low'; type: string; table: string; clientRef: string | null; field: string; description: string; action: string }
): void {
  db.prepare(`INSERT OR IGNORE INTO data_issues (issue_key, severity, issue_type, entity_table, client_ref, field, description,
      suggested_action, status, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', 'migration 0015')`)
    .run(i.key, i.severity, i.type, i.table, i.clientRef, i.field, i.description, i.action)
}

function audit(db: Database, action: string, table: string, recordId: string | number | null, oldValue: unknown, newValue: unknown): number {
  return Number(
    db.prepare(`INSERT INTO audit_log (user_name, action, table_name, record_id, old_value, new_value) VALUES ('system', ?, ?, ?, ?, ?)`)
      .run(action, table, recordId === null ? null : String(recordId), oldValue === undefined ? null : JSON.stringify(oldValue),
        newValue === undefined ? null : JSON.stringify(newValue)).lastInsertRowid
  )
}

const pounds = (pence: number): string => `£${(pence / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Converts one money column to whole pence and drops the old column. */
function convertMoney(db: Database, m: (typeof MONEY)[number]): { converted: number; issues: number } {
  if (!hasTable(db, m.table) || !hasColumn(db, m.table, m.from)) return { converted: 0, issues: 0 }
  const hasClient = hasColumn(db, m.table, 'client_ref')
  const rows = db.prepare(`SELECT rowid AS rid, ${q(m.from)} AS v, typeof(${q(m.from)}) AS t${hasClient ? ', client_ref' : m.table === 'clients' ? ', ref AS client_ref' : ''}
      FROM ${q(m.table)} WHERE ${q(m.from)} IS NOT NULL`).all() as Array<{ rid: number; v: unknown; t: string; client_ref?: string | null }>
  const set = db.prepare(`UPDATE ${q(m.table)} SET ${q(m.to)} = ? WHERE rowid = ?`)
  let converted = 0
  let issues = 0
  for (const r of rows) {
    const clientRef = r.client_ref ?? null
    const where = m.table === 'clients' ? `client ${clientRef ?? r.rid}` : `${ROW_NOUN[m.table] ?? m.table} #${r.rid}`
    if (r.t === 'integer' || r.t === 'real') {
      const n = Number(r.v)
      const scaled = n * 100
      const pence = Math.round(scaled)
      if (!Number.isFinite(n) || Math.abs(pence) > MAX_PENCE || (!m.negative && pence < 0)) {
        issues += 1
        issue(db, {
          key: `MIG0015:money:${m.table}:${m.from}:${r.rid}`, severity: 'medium', type: 'migration:money', table: m.table, clientRef, field: m.to,
          description: `The ${m.label} on ${where} was ${String(r.v)}, which isn’t an amount the app accepts. It was left empty.`,
          action: 'Enter the right amount again.'
        })
        continue
      }
      set.run(pence === 0 ? 0 : pence, r.rid)
      converted += 1
      if (Math.abs(scaled - pence) > 1e-6) {
        issues += 1
        issue(db, {
          key: `MIG0015:rounded:${m.table}:${m.from}:${r.rid}`, severity: 'low', type: 'migration:money', table: m.table, clientRef, field: m.to,
          description: `The ${m.label} on ${where} was ${String(r.v)}, with more than two decimal places. It is now ${pounds(pence)}.`,
          action: 'No action needed unless that rounding is wrong.'
        })
      }
      continue
    }
    // Text — typically pasted from a spreadsheet ("1,200", "£95"). Read it as a person would; never guess.
    const parsed = parsePounds(String(r.v), { allowNegative: m.negative, label: `The ${m.label}` })
    if (parsed.ok && parsed.pence !== null) {
      set.run(parsed.pence, r.rid)
      converted += 1
      continue
    }
    if (parsed.ok) continue // only spaces: nothing to keep
    issues += 1
    issue(db, {
      key: `MIG0015:money:${m.table}:${m.from}:${r.rid}`, severity: 'medium', type: 'migration:money', table: m.table, clientRef, field: m.to,
      description: `The ${m.label} on ${where} was the text “${String(r.v).slice(0, 80)}”, which couldn’t be read as money. It was left empty.`,
      action: 'Enter the amount again in pounds and pence.'
    })
  }
  db.exec(`ALTER TABLE ${q(m.table)} DROP COLUMN ${q(m.from)}`)
  return { converted, issues }
}

interface LoginRow {
  id: number
  client_ref: string
  platform: string | null
  username: string | null
  account_id: string | null
  url: string | null
  last_accessed: string | null
  two_fa: number | null
  status: string | null
  notes: string | null
}

const clean = (v: unknown): string | null => {
  const t = v === null || v === undefined ? '' : String(v).trim()
  return t ? t : null
}

/** Moves the older logins list into stored logins, then drops it. */
function moveLogins(db: Database): { moved: number; merged: number } {
  if (!hasTable(db, OLD_LOGINS)) return { moved: 0, merged: 0 }
  const rows = db.prepare(`SELECT * FROM ${OLD_LOGINS} ORDER BY id`).all() as LoginRow[]
  const find = db.prepare(`SELECT id, notes FROM credential_vault WHERE owner = 'client' AND client_ref = ?
      AND lower(platform) = lower(?) AND lower(coalesce(login_id, '')) = lower(?) ORDER BY id LIMIT 1`)
  const insert = db.prepare(`INSERT INTO credential_vault (owner, client_ref, kind, platform, login_id, url, notes)
      VALUES ('client', ?, ?, ?, ?, ?, ?)`)
  const setNotes = db.prepare("UPDATE credential_vault SET notes = ?, updated_at = datetime('now') WHERE id = ?")
  // An imported login keeps its link to the workbook row, so a re-import finds it instead of adding it again.
  const ext = hasTable(db, 'external_ids')
  const mapped = ext
    ? db.prepare("SELECT id, snapshot_json FROM external_ids WHERE entity_table = 'logins' AND entity_id = ?")
    : null
  const remap = ext
    ? db.prepare("UPDATE OR IGNORE external_ids SET entity_table = 'credential_vault', entity_id = ?, snapshot_json = ?, updated_at = datetime('now') WHERE id = ?")
    : null
  const governmentByClient = new Map<string, number>()
  let moved = 0
  let merged = 0
  for (const r of rows) {
    const platform = (clean(r.platform) ?? 'Unknown platform').slice(0, 120)
    const username = clean(r.username)
    const accountId = clean(r.account_id)
    const loginId = (username ?? accountId)?.slice(0, 200) ?? null
    const rawUrl = clean(r.url)
    const url = rawUrl && /^https:\/\//i.test(rawUrl) && rawUrl.length <= 500 ? rawUrl : null
    const kind = isGovernmentSignIn(platform) || (rawUrl !== null && isGovernmentSignIn(rawUrl)) ? 'government_sign_in' : 'other'
    const extra = [
      username && accountId && accountId !== username ? `Account ID: ${accountId}` : null,
      rawUrl && !url ? `Web address as recorded: ${rawUrl}` : null,
      r.two_fa ? '2-step verification: on' : null,
      clean(r.status) && clean(r.status) !== 'Active' ? `Status: ${clean(r.status)}` : null,
      clean(r.last_accessed) ? `Last accessed: ${clean(r.last_accessed)}` : null,
      clean(r.notes)
    ].filter((x): x is string => x !== null)
    const existing = find.get(r.client_ref, platform, loginId ?? '') as { id: number; notes: string | null } | undefined
    let vaultId: number
    if (existing) {
      const add = extra.filter((line) => !(existing.notes ?? '').includes(line))
      if (add.length) setNotes.run([existing.notes, ...add].filter(Boolean).join('\n').slice(0, 2000), existing.id)
      vaultId = existing.id
      merged += 1
    } else {
      const notes = [...extra, 'Moved from the older logins list (no password was ever kept there).'].join('\n').slice(0, 2000)
      vaultId = Number(insert.run(r.client_ref, kind, platform, loginId, url, notes).lastInsertRowid)
      moved += 1
    }
    for (const e of (mapped?.all(r.id) ?? []) as Array<{ id: number; snapshot_json: string }>) {
      let before: Record<string, unknown> = {}
      try {
        before = JSON.parse(e.snapshot_json) as Record<string, unknown>
      } catch {
        before = {}
      }
      const snapshot = { owner: 'client', client_ref: before.client_ref ?? r.client_ref, kind, platform: before.platform ?? platform, login_id: before.username ?? loginId, notes: before.notes ?? null }
      remap?.run(vaultId, JSON.stringify(snapshot), e.id)
    }
    if (kind === 'government_sign_in') governmentByClient.set(r.client_ref, (governmentByClient.get(r.client_ref) ?? 0) + 1)
  }
  const consent = db.prepare('SELECT 1 FROM credential_consents WHERE client_ref = ? AND withdrawn_on IS NULL')
  for (const [clientRef, n] of governmentByClient) {
    if (consent.get(clientRef)) continue
    issue(db, {
      key: `MIG0015:sign-in-permission:${clientRef}`, severity: 'medium', type: 'migration:sign_in_permission', table: 'credential_vault', clientRef, field: 'login_id',
      description: `${n} HMRC or GOV.UK sign-in${n === 1 ? ' was' : 's were'} moved from the older logins list into this client’s stored logins, with no permission on record to hold them.`,
      action: 'Record the client’s permission (Client references → Permission to hold sign-in details), or remove those logins.'
    })
  }
  if (rows.length) audit(db, 'Moved the older logins list into stored logins', 'credential_vault', null, { logins_rows: rows.length }, { added: moved, merged_into_existing: merged })
  if (ext) db.exec("DELETE FROM external_ids WHERE entity_table = 'logins'") // links that pointed at a login merged into one already linked
  db.exec(`DROP TABLE ${OLD_LOGINS}`)
  return { moved, merged }
}

const tidyNino = (v: string): string => v.replace(/[\s-]+/g, '').toUpperCase()
/** As the screens show a NINO: only the last two characters. */
const maskNino = (v: string): string => `•••••••${tidyNino(v).slice(-2)}`

/** Keeps the NINO once, on the client record; drops the second copy column. */
function keepNinoOnce(db: Database): number {
  if (!hasTable(db, 'personal_info') || !hasColumn(db, 'personal_info', OLD_NINO)) return 0
  const rows = db.prepare(`SELECT client_ref, ${OLD_NINO} AS v FROM personal_info WHERE ${OLD_NINO} IS NOT NULL AND trim(${OLD_NINO}) <> ''`)
    .all() as Array<{ client_ref: string; v: string }>
  let handled = 0
  for (const r of rows) {
    handled += 1
    const value = String(r.v).trim()
    const client = db.prepare('SELECT nino FROM clients WHERE ref = ?').get(r.client_ref) as { nino: string | null } | undefined
    const checked = checkNino(value)
    if (checked.ok && client && !client.nino) {
      db.prepare("UPDATE clients SET nino = ?, updated_at = datetime('now') WHERE ref = ?").run(checked.value, r.client_ref)
      audit(db, 'Moved the National Insurance number onto the client record', 'clients', r.client_ref, { nino: null }, { nino: maskNino(checked.value) })
      continue
    }
    if (client?.nino && tidyNino(client.nino) === tidyNino(value)) continue // the same number twice: one copy goes
    // Different, or unreadable: kept with the client's identity details, which are removed with the
    // client — never in full in the audit log, which can't be changed or cleared.
    const note = `Second National Insurance number found when the app was upgraded: ${value}. The client record has ${client?.nino ? maskNino(client.nino) : 'none'}.`
    db.prepare(`UPDATE personal_info SET notes = CASE WHEN notes IS NULL OR trim(notes) = '' THEN ? ELSE notes || char(10) || ? END,
        updated_at = datetime('now') WHERE client_ref = ?`).run(note, note, r.client_ref)
    audit(db, 'Kept a second National Insurance number in the identity-details notes', 'personal_info', r.client_ref, { ni_encrypted: maskNino(value) }, { notes: 'second number added' })
    issue(db, {
      key: `MIG0015:nino:${r.client_ref}`, severity: 'medium', type: 'migration:nino', table: 'clients', clientRef: client ? r.client_ref : null, field: 'nino',
      description: 'The older identity details held a second National Insurance number for this client that differs from the client record, or couldn’t be read. It is kept in the notes of the client’s identity details.',
      action: 'Check which number is right and correct it on the client record.'
    })
  }
  db.exec(`ALTER TABLE personal_info DROP COLUMN ${OLD_NINO}`)
  return handled
}

/** Clients and work are assigned by name, so two accounts sharing a name would see each other's. */
function flagSharedNames(db: Database): number {
  if (!hasTable(db, 'users')) return 0
  const groups = db.prepare(`SELECT lower(trim(name)) AS k, min(trim(name)) AS shown, COUNT(*) AS n FROM users
      GROUP BY lower(trim(name)) HAVING COUNT(*) > 1`).all() as Array<{ k: string; shown: string; n: number }>
  for (const g of groups) {
    issue(db, {
      key: `MIG0015:shared-name:${g.k}`, severity: 'medium', type: 'migration:shared-name', table: 'users', clientRef: null, field: 'name',
      description: `${g.n} accounts share the name “${g.shown}”. Clients and work are assigned by name, so each of them sees what is assigned to the other.`,
      action: 'In Settings → User Management, turn off any of these accounts no longer used. If two people really share the name, turn one off, invite them again with an initial or surname added, and assign their clients to the new name.'
    })
  }
  return groups.length
}

export const migration0015: Migration = {
  id: '0015_access_integrity',
  description: 'Money in whole pence; older logins moved into stored logins; NINO kept once; audit log append-only; who had each assistant conversation',
  addColumns: [
    ...MONEY.map((m) => ({ table: m.table, column: m.to, definition: integerCheck(m.to) })),
    { table: 'ai_conversations', column: 'user_id', definition: 'INTEGER' },
    { table: 'ai_conversations', column: 'user_name', definition: 'TEXT' }
  ],
  up: `
CREATE TRIGGER IF NOT EXISTS trg_audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

CREATE INDEX IF NOT EXISTS idx_clients_assigned_to      ON clients(assigned_to);
CREATE INDEX IF NOT EXISTS idx_tasks_assigned_to        ON tasks(assigned_to);
CREATE INDEX IF NOT EXISTS idx_audit_log_table_record   ON audit_log(table_name, record_id);
CREATE INDEX IF NOT EXISTS idx_ai_conversations_session ON ai_conversations(session_id);
`,
  run: {
    version: '1',
    apply: (db: Database): void => {
      const money = MONEY.map((m) => convertMoney(db, m))
      const logins = moveLogins(db)
      const ninos = keepNinoOnce(db)
      const sharedNames = flagSharedNames(db)
      const converted = money.reduce((n, r) => n + r.converted, 0)
      const listed = money.reduce((n, r) => n + r.issues, 0)
      if (converted || listed || logins.moved || logins.merged || ninos || sharedNames) {
        audit(db, 'Upgraded the database: money in whole pence, logins and NINO kept once', 'schema_migrations', '0015_access_integrity', null, {
          money_values_converted: converted, money_values_listed: listed, logins_added: logins.moved, logins_merged: logins.merged, nino_copies_handled: ninos,
          shared_names_listed: sharedNames
        })
      }
    }
  }
}
