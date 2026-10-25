import fs from 'node:fs'
import path from 'node:path'
import { app, dialog } from 'electron'
import type { Database as DatabaseType } from 'better-sqlite3-multiple-ciphers'

import { readLegacyDatabaseKey } from './security/legacy-keychain'
import { legacySources } from './security/legacy-sources'
import { applyPendingRestore, type RestoreOutcome } from './backup/restore'
import { applyMigrationsSafely } from './db/migrate'
import { databaseKeyFile } from './db/database-key'
import { DEV_ONLY_KEY, openPracticeDatabase, openWithKey, type KeySource } from './db/open-database'

/**
 * AETERNA Ledger (Layer A of the Triad Engine).
 *
 * Responsibilities:
 *   1. Open an encrypted SQLCipher database at the platform userData path.
 *   2. Survive filesystem permission failures by falling back to in-memory.
 *   3. Never lose the database: a file no known key can open is left
 *      untouched (the app reports it as locked); only a file that opens but
 *      fails its integrity check is set aside, WAL and SHM included.
 *      Installations still on the public development key are moved to their
 *      own random key (database-key.json). See db/open-database.ts.
 *   4. Initialize schema idempotently via PRAGMA user_version migrations.
 */

const SCHEMA_VERSION = 6

export interface LedgerHandle {
  db: DatabaseType
  mode: 'encrypted' | 'in-memory-fallback' | 'dev-only' | 'locked'
  path: string
  /** Which key opened the database (null for in-memory). */
  keySource: KeySource | null
  /** Something the user should know about this start, e.g. a damaged file set aside. */
  notice: string | null
  /** A restore applied (or refused) at this start, if one was asked for. */
  restore?: RestoreOutcome | null
}

let handle: LedgerHandle | null = null

export function getLedger(): LedgerHandle {
  if (!handle) throw new Error('Ledger not initialized. Call initializeLedger() first.')
  return handle
}

/**
 * The key from the pre-v5 keychain store — read only while this installation
 * has no key file of its own, i.e. once, during the conversion. It never
 * creates anything in the keychain.
 */
function legacyKey(keyStore: ReturnType<typeof databaseKeyFile>): string | undefined {
  if (keyStore.read()?.key) return undefined
  try {
    return readLegacyDatabaseKey(legacySources())
  } catch (err) {
    console.error('[Ledger] Could not read the pre-v5 database key:', err)
    return undefined
  }
}

let keyInUse: string | null | undefined

/**
 * The key the database is open with: a string, null for an unencrypted
 * development database, undefined when no database is open (in memory).
 * Used for field encryption, backups and the recovery sheet; never logged.
 */
export function currentDatabaseKey(): string | null | undefined {
  return keyInUse
}

function applyRuntimePragmas(db: DatabaseType): void {
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('foreign_keys = ON')
  db.pragma('cache_size = -32000') // 32MB cache
  db.pragma('busy_timeout = 5000') // wait briefly for a lock (e.g. the import CLI) instead of failing at once
}

function inMemoryLedger(mode: LedgerHandle['mode'], dbPath: string, notice: string): LedgerHandle {
  const mem = openWithKey(':memory:', null)
  applyRuntimePragmas(mem)
  migrate(mem)
  applyMigrationsSafely(mem)
  return { db: mem, mode, path: dbPath, keySource: null, notice }
}

export function initializeLedger(): LedgerHandle {
  const userDataPath = app.getPath('userData')
  const dbPath = path.join(userDataPath, 'aeterna.db')
  const legacyDbPath = path.join(userDataPath, 'data', 'crm.db')

  // --- Data Migration Hook ---
  // If aeterna.db doesn't exist but legacy crm.db does, migrate it.
  if (!fs.existsSync(dbPath) && fs.existsSync(legacyDbPath)) {
    console.warn('[Ledger] Legacy database detected. Performing autonomous migration...')
    try {
      fs.copyFileSync(legacyDbPath, dbPath)
      console.log('[Ledger] Data migration successful.')
    } catch (err) {
      console.error('[Ledger] Critical migration failure:', err)
    }
  }

  // --- Filesystem permission pre-flight check ---
  if (!canWriteTo(userDataPath)) {
    console.warn('[Ledger] Cannot write to userData. Falling back to in-memory database.')
    handle = inMemoryLedger('in-memory-fallback', ':memory:', 'The app data folder cannot be written to, so nothing will be saved this session.')
    return handle
  }

  const keyStore = databaseKeyFile(path.join(userDataPath, 'database-key.json'))

  // A restore asked for in the last session is swapped in before anything opens:
  // the database, the key file when the backup came with a key from the recovery
  // sheet, then the documents. If it won't open, everything is put back.
  const restore = applyPendingRestore(userDataPath, dbPath, path.join(userDataPath, 'documents'), keyStore, (candidate) => {
    try {
      const probe = openWithKey(candidate, process.env.AETERNA_DB_KEY || keyStore.read()?.key || null)
      const ok = String(probe.pragma('quick_check', { simple: true })) === 'ok'
      probe.close()
      return ok
    } catch {
      return false
    }
  })
  if (restore.notice) console.warn(`[Ledger] ${restore.notice}`)

  const result = openPracticeDatabase({
    path: dbPath,
    keyStore,
    envKey: process.env.AETERNA_DB_KEY || undefined,
    legacyKey: legacyKey(keyStore)
  })
  if (result.status === 'locked') {
    console.error(`[Ledger] ${result.reason}`)
    // No blocking box here: the sign-in screen explains it and unlocks the database with the recovery sheet.
    handle = inMemoryLedger('locked', dbPath, result.reason)
    return handle
  }

  const db = result.db
  applyRuntimePragmas(db)
  try {
    migrate(db)
  } catch (err) {
    // A schema problem is never treated as corruption: the data file stays where it is.
    console.error('[Ledger] Base schema migration failed; the database was left in place:', err)
  }
  // Versioned migrations (0007+). Never throw; import IPC waits for getMigrationStatus().ok.
  applyMigrationsSafely(db)
  if (result.notice) console.warn(`[Ledger] ${result.notice}`)
  if (result.setAside) dialog.showErrorBox('The practice database was damaged', result.notice ?? '')
  keyInUse =
    result.source === 'env'
      ? process.env.AETERNA_DB_KEY
      : result.source === 'dev-only'
        ? DEV_ONLY_KEY
        : result.source === 'plaintext'
          ? null
          : keyStore.read()?.key ?? undefined
  handle = {
    db,
    mode: result.source === 'dev-only' || result.source === 'plaintext' ? 'dev-only' : 'encrypted',
    path: dbPath,
    keySource: result.source,
    notice: [restore.restored ? null : restore.notice, result.notice].filter(Boolean).join(' ') || null,
    restore: restore.notice ? restore : null
  }
  return handle
}

function migrate(db: DatabaseType): void {
  const current = (db.pragma('user_version', { simple: true }) as number) ?? 0

  // Detect if the existing 'clients' table is from version 1 (missing the 'ref' column).
  const tableExists = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='clients'").get()) !== undefined
  const hasRefColumn = tableExists ? (db.prepare("PRAGMA table_info(clients)").all() as any[]).some(col => col.name === 'ref') : false

  if (current < 2 && tableExists && hasRefColumn === false) {
    console.warn('[Ledger] Migrating legacy internal clients table to CRM master schema...')
    db.exec(`ALTER TABLE clients RENAME TO clients_v1_backup;`)
  }

  // Phase 9.5: Functional Synchronization Migrations
  try { db.exec(`ALTER TABLE email_templates ADD COLUMN is_ai_generated INTEGER DEFAULT 0;`) } catch (e) {}
  try { db.exec(`ALTER TABLE email_templates ADD COLUMN tags TEXT;`) } catch (e) {}

  if (current >= SCHEMA_VERSION) return

  // Merge the massive legacy schema into the migration sequence.
  db.exec(`
    -- Master Client Register (Restored)
    CREATE TABLE IF NOT EXISTS clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ref TEXT UNIQUE,
      client_name TEXT NOT NULL,
      client_category TEXT NOT NULL DEFAULT 'company',
      client_sub_type TEXT,
      status TEXT DEFAULT 'Active',
      dormant INTEGER DEFAULT 0,
      dissolved_date TEXT,
      insolvency_status TEXT,
      industry_sector TEXT,
      business_name TEXT,
      reg_no TEXT,
      sic_code TEXT,
      inc_date TEXT,
      year_end_month TEXT,
      frs_standard TEXT,
      audit_required INTEGER DEFAULT 0,
      company_secretary TEXT,
      group_parent TEXT,
      net_assets TEXT,
      accounts_preparer TEXT,
      title TEXT,
      contact_name TEXT,
      phone TEXT,
      email TEXT,
      director TEXT,
      prev_accountant TEXT,
      utr TEXT,
      nino TEXT,
      sa_class TEXT,
      next_sa_due TEXT,
      paye_scheme TEXT,
      paye_ref TEXT,
      vat_no TEXT,
      vat_rate TEXT,
      vat_scheme TEXT,
      vat_registration_date TEXT,
      ct_ref TEXT,
      auth_code TEXT,
      mtd_vat_status TEXT DEFAULT 'not_enrolled',
      mtd_itsa_status TEXT DEFAULT 'not_applicable',
      payroll_frequency TEXT DEFAULT 'none',
      no_employees INTEGER DEFAULT 0,
      pension_provider TEXT,
      pension_staging_date TEXT,
      trust_type TEXT,
      trust_deed_date TEXT,
      iht_applicable INTEGER DEFAULT 0,
      partnership_utr TEXT,
      charity_number TEXT,
      gift_aid_registered INTEGER DEFAULT 0,
      last_accounts TEXT,
      accounts_due TEXT,
      ct_next_due TEXT,
      last_vat TEXT,
      vat_due TEXT,
      last_conf_stmt TEXT,
      conf_stmt_due TEXT,
      signed_64_8 INTEGER DEFAULT 0,
      engagement_letter INTEGER DEFAULT 0,
      assigned_to TEXT,
      sa_status TEXT,
      sa_note TEXT,
      risk_score REAL DEFAULT 0,
      risk_rating TEXT DEFAULT 'Low',
      overdue_count INTEGER DEFAULT 0,
      next_action TEXT,
      completeness_pct REAL DEFAULT 0,
      services TEXT,
      annual_fee REAL,
      last_invoice TEXT,
      payment_recd TEXT,
      payment_status TEXT,
      last_fee_review TEXT,
      last_contacted TEXT,
      remarks TEXT,
      onboarding_complete INTEGER DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_clients_ref ON clients(ref);
    CREATE INDEX IF NOT EXISTS idx_clients_status ON clients(status);

    -- Core CRM Services & Logistics
    CREATE TABLE IF NOT EXISTS client_services (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_ref TEXT NOT NULL,
      service_type TEXT NOT NULL,
      active INTEGER DEFAULT 1,
      fee REAL,
      frequency TEXT,
      last_completed TEXT,
      next_due TEXT,
      assigned_to TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(client_ref, service_type)
    );

    CREATE TABLE IF NOT EXISTS aml_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_ref TEXT NOT NULL UNIQUE,
      client_name TEXT,
      risk_level TEXT DEFAULT 'low',
      cdd_completed INTEGER DEFAULT 0,
      cdd_date TEXT,
      edd_required INTEGER DEFAULT 0,
      id_type_1 TEXT,
      id_doc_1_verified INTEGER DEFAULT 0,
      id_type_2 TEXT,
      id_doc_2_verified INTEGER DEFAULT 0,
      proof_of_address TEXT,
      poa_verified INTEGER DEFAULT 0,
      pep_check INTEGER DEFAULT 0,
      sanctions_check INTEGER DEFAULT 0,
      source_of_funds TEXT,
      review_due_date TEXT,
      notes TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS interactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      client_ref TEXT,
      type TEXT,
      summary TEXT NOT NULL,
      followup_date TEXT,
      followup_done INTEGER DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_ref TEXT,
      description TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'medium',
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      template_key TEXT NOT NULL,
      client_ref TEXT NOT NULL DEFAULT '',
      label TEXT NOT NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      channel TEXT DEFAULT 'email',
      whatsapp_body TEXT,
      is_ai_generated INTEGER DEFAULT 0,
      tags TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(template_key, client_ref)
    );

    CREATE TABLE IF NOT EXISTS hmrc_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date_submitted TEXT,
      client_ref TEXT,
      client_name TEXT,
      submission_type TEXT NOT NULL,
      tax_year TEXT,
      filed_period TEXT,
      submitted_by TEXT,
      method TEXT,
      reference_no TEXT,
      submission_ref TEXT,
      acknowledgement TEXT,
      outcome TEXT,
      hmrc_response TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS wip_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_ref TEXT,
      client_name TEXT,
      type TEXT,
      assigned_to TEXT,
      phone TEXT,
      email TEXT,
      deadline TEXT,
      status TEXT DEFAULT 'Not Started',
      due_date TEXT,
      services TEXT,
      sa_status TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      client_ref TEXT,
      metadata TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS communication_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_ref TEXT NOT NULL,
      client_name TEXT,
      channel TEXT NOT NULL CHECK(channel IN ('email','whatsapp','both')),
      template_key TEXT,
      subject TEXT,
      body_preview TEXT,
      status TEXT NOT NULL DEFAULT 'sent',
      sent_by TEXT,
      sent_at TEXT NOT NULL DEFAULT (datetime('now')),
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS payment_receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_ref TEXT NOT NULL,
      client_name TEXT,
      payment_id INTEGER,
      receipt_date TEXT NOT NULL,
      amount REAL NOT NULL,
      method TEXT,
      reference TEXT,
      notes TEXT,
      recorded_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_ref TEXT NOT NULL,
      filename TEXT NOT NULL,
      file_path TEXT NOT NULL,
      category TEXT DEFAULT 'General',
      file_size INTEGER,
      mime_type TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS firm_data (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      registration_number TEXT UNIQUE,
      address_line1 TEXT,
      address_line2 TEXT,
      city TEXT,
      postcode TEXT,
      country TEXT,
      email TEXT,
      phone TEXT,
      time_zone TEXT,
      locale TEXT,
      logo_path TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS backup_registry (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      filename    TEXT NOT NULL,
      file_path   TEXT NOT NULL,
      file_size   INTEGER,
      created_by  TEXT,
      notes       TEXT,
      created_at  TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp   TEXT NOT NULL DEFAULT (datetime('now')),
      user_id     INTEGER,
      user_name   TEXT,
      action      TEXT NOT NULL,
      table_name  TEXT,
      record_id   TEXT,
      old_value   TEXT,
      new_value   TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(timestamp);

    CREATE TABLE IF NOT EXISTS personal_info (
      client_ref                TEXT PRIMARY KEY,
      dob_encrypted             TEXT,
      ni_encrypted              TEXT,
      passport_encrypted        TEXT,
      driving_licence_encrypted TEXT,
      id_verified               INTEGER DEFAULT 0,
      id_verified_date          TEXT,
      id_verified_by            TEXT,
      notes                     TEXT,
      updated_at                TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS addresses (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      client_ref TEXT NOT NULL,
      type       TEXT DEFAULT 'residential',
      line1      TEXT,
      line2      TEXT,
      city       TEXT,
      postcode   TEXT,
      country    TEXT DEFAULT 'United Kingdom',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS logins (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      client_ref    TEXT NOT NULL,
      platform      TEXT,
      username      TEXT,
      account_id    TEXT,
      url           TEXT,
      last_accessed TEXT,
      two_fa        INTEGER DEFAULT 0,
      status        TEXT DEFAULT 'Active',
      notes         TEXT
    );

    CREATE TABLE IF NOT EXISTS gdpr_consent (
      client_ref    TEXT PRIMARY KEY,
      consent_given INTEGER DEFAULT 0,
      consent_date  TEXT,
      method        TEXT,
      marketing     INTEGER DEFAULT 0,
      notes         TEXT,
      updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS companies_house_cache (
      company_number TEXT PRIMARY KEY,
      raw_json       TEXT NOT NULL,
      fetched_at     TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Partnership / LLP Members
    CREATE TABLE IF NOT EXISTS partnership_members (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      client_ref   TEXT NOT NULL,
      member_type  TEXT DEFAULT 'partner',
      name         TEXT NOT NULL,
      utr          TEXT,
      nino         TEXT,
      share_pct    REAL,
      capital      REAL,
      appointed_on TEXT,
      resigned_on  TEXT,
      notes        TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_pmem_ref ON partnership_members(client_ref);

    -- Trust Members
    CREATE TABLE IF NOT EXISTS trust_members (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      client_ref   TEXT NOT NULL,
      member_type  TEXT DEFAULT 'trustee',
      name         TEXT NOT NULL,
      nino         TEXT,
      dob          TEXT,
      share_pct    REAL,
      appointed_on TEXT,
      resigned_on  TEXT,
      notes        TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_tmem_ref ON trust_members(client_ref);

    -- Payments & Invoicing
    CREATE TABLE IF NOT EXISTS payments (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      client_ref   TEXT,
      client_name  TEXT,
      invoice_date TEXT,
      invoice_no   TEXT,
      amount       REAL,
      vat_amount   REAL DEFAULT 0,
      status       TEXT DEFAULT 'pending' CHECK(status IN ('pending','paid','overdue','cancelled')),
      due_date     TEXT,
      paid_date    TEXT,
      payment_method TEXT,
      notes        TEXT,
      created_at   TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_payments_client ON payments(client_ref);

    -- Onboarding Observations
    CREATE TABLE IF NOT EXISTS onboarding_observations (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      client_ref   TEXT NOT NULL,
      field_name   TEXT NOT NULL,
      label        TEXT NOT NULL,
      status       TEXT NOT NULL DEFAULT 'missing' CHECK(status IN ('missing','provided','waived')),
      notes        TEXT,
      resolved_at  TEXT,
      created_at   TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(client_ref, field_name)
    );
    CREATE INDEX IF NOT EXISTS idx_obs_ref ON onboarding_observations(client_ref);
  `)

  db.pragma(`user_version = ${SCHEMA_VERSION}`)
}

function canWriteTo(dir: string): boolean {
  try {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
    const probe = path.join(dir, `.write-probe-${process.pid}`)
    fs.writeFileSync(probe, 'ok')
    fs.unlinkSync(probe)
    return true
  } catch (err) {
    console.error(`[Ledger] Filesystem write-test failed for ${dir}:`, err)
    return false
  }
}

export function closeLedger(): void {
  if (handle) {
    try {
      handle.db.close()
    } catch (err) {
      console.error('[Ledger] Error closing database:', err)
    }
    handle = null
  }
}
