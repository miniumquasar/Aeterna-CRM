import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createMemoryLogger } from '@main/app/logger'
import { openMemoryDatabase, type Db } from '@main/db/connection'
import { compareMigrationIds, migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { RANGE_0001_0399_INSTANTS } from '@main/db/migrations/0300_backup/0302_instant_shape'
import { dateCheck, instantTriggers } from '@main/db/sql'
import { HMRC_AUTHORISATION_TEMPLATE } from '@shared/contracts/comms'
import { addClient, createTestDb } from '../helpers/db'

/** The root page of a table or index, which EXPLAIN's Open opcodes name. */
function rootPageOf(db: Db, type: 'table' | 'index', name: string): number | undefined {
  return db.prepare('SELECT rootpage FROM sqlite_schema WHERE type = ? AND name = ?').pluck().get(type, name) as number | undefined
}

/**
 * The root pages a statement seeks into and the ones it scans from the start,
 * foreign-key actions included. EXPLAIN lists the main program, then each
 * foreign-key action as a sub-program whose addresses start again at 0. A SET
 * NULL rewrites the column, so its sub-program opens the column's index to
 * maintain it either way: what shows the look-up uses the index is a seek on a
 * cursor opened on it, and no Rewind (a full scan) on one opened on the table.
 */
function seeksAndScans(db: Db, statement: string): { seeks: number[]; scans: number[] } {
  const ops = db.prepare(`EXPLAIN ${statement}`).all(1) as Array<{ addr: number; opcode: string; p1: number; p2: number; p3: number }>
  const programs: Array<typeof ops> = []
  for (const op of ops) {
    if (op.addr === 0) programs.push([])
    programs[programs.length - 1].push(op)
  }
  const seeks: number[] = []
  const scans: number[] = []
  for (const program of programs) {
    // Cursor numbers are a program's own and may be opened again on something else, so follow them in order.
    const cursorRoot = new Map<number, number>()
    for (const op of program) {
      if ((op.opcode === 'OpenRead' || op.opcode === 'OpenWrite') && op.p3 === 0) cursorRoot.set(op.p1, op.p2)
      else if (op.opcode.startsWith('Open')) cursorRoot.delete(op.p1)
      const root = cursorRoot.get(op.p1)
      if (root === undefined) continue
      if (op.opcode.startsWith('Seek')) seeks.push(root)
      if (op.opcode === 'Rewind') scans.push(root)
    }
  }
  return { seeks, scans }
}

describe('the core schema', () => {
  it('refuses values the CHECK constraints rule out', () => {
    const { db } = createTestDb()
    expect(() => db.prepare("INSERT INTO clients (code, name, type) VALUES ('X1', 'A', 'spaceship')").run()).toThrow(/CHECK/)
    expect(() => db.prepare("INSERT INTO clients (code, name, incorporation_date) VALUES ('X2', 'A', '2026-02-30')").run()).toThrow(/CHECK/)
    expect(() => db.prepare("INSERT INTO clients (code, name, fee_pence) VALUES ('X3', 'A', -1)").run()).toThrow(/CHECK/)
    expect(() => db.prepare("INSERT INTO clients (code, name, year_end_month) VALUES ('X4', 'A', 3)").run()).toThrow(/CHECK/)
    expect(() => db.prepare("INSERT INTO clients (code, name, year_end_month, year_end_day) VALUES ('X5', 'A', 2, 30)").run()).toThrow(/CHECK/)
    expect(() => db.prepare("INSERT INTO clients (code, name, nino_enc) VALUES ('X6', 'A', 'AB123456C')").run()).toThrow(/CHECK/)
    expect(() => db.prepare("INSERT INTO clients (code, name, fee_pence) VALUES ('X7', 'A', '12.50')").run()).toThrow()
  })

  it('keeps client codes unique regardless of case, and never empty', () => {
    const { db } = createTestDb()
    addClient(db, { code: 'CL0001' })
    expect(() => addClient(db, { code: 'cl0001' })).toThrow(/UNIQUE/)
    expect(() => addClient(db, { code: '  ' })).toThrow(/CHECK/)
  })

  it('allows one primary contact per client', () => {
    const { db } = createTestDb()
    const id = addClient(db)
    db.prepare('INSERT INTO client_contacts (client_id, name, is_primary) VALUES (?, ?, 1)').run(id, 'First')
    expect(() => db.prepare('INSERT INTO client_contacts (client_id, name, is_primary) VALUES (?, ?, 1)').run(id, 'Second')).toThrow(/UNIQUE/)
  })

  it('refuses removing a person who still has clients', () => {
    const { db, users } = createTestDb()
    addClient(db, { assignedTo: users.staff.id })
    expect(() => db.prepare('DELETE FROM users WHERE id = ?').run(users.staff.id)).toThrow(/FOREIGN KEY/)
  })

  it('keeps the audit log append-only', () => {
    const { db } = createTestDb()
    db.prepare(
      "INSERT INTO audit_log (actor_kind, actor_name, action, entity, prev_hash, hash, created_at) VALUES ('system', 'x', 'a.b', 'e', ?, ?, '2026-10-20T15:36:18.992Z')"
    ).run('0'.repeat(64), '1'.repeat(64))
    expect(() => db.prepare("UPDATE audit_log SET action = 'c.d'").run()).toThrow(/only be added to/)
    expect(() => db.prepare('DELETE FROM audit_log').run()).toThrow(/only be added to/)
  })

  it('records an install id', () => {
    const { db } = createTestDb()
    const row = db.prepare("SELECT value FROM app_meta WHERE key = 'install_id'").get() as { value: string }
    expect(row.value).toMatch(/^[0-9a-f]{32}$/)
  })
})

/**
 * Deleting a client deletes its notifications (ON DELETE CASCADE), and SQLite
 * finds them by client_id. Without 1102_notification_client's index that
 * scans the whole table on every client delete (GAP-SC-03, R-11).
 */
describe('the index a client delete walks', () => {
  it("finds a client's notifications through notifications_client", () => {
    const { db } = createTestDb()
    const plan = db.prepare('EXPLAIN QUERY PLAN SELECT id FROM notifications WHERE client_id = ?').all(1) as Array<{ detail: string }>
    expect(plan.map((step) => step.detail)).toEqual([expect.stringMatching(/^SEARCH notifications USING (COVERING )?INDEX notifications_client \(client_id=\?\)$/)])
  })

  it('opens that index in the foreign-key action of DELETE FROM clients', () => {
    const { db } = createTestDb()
    const root = db.prepare("SELECT rootpage FROM sqlite_schema WHERE type = 'index' AND name = 'notifications_client'").pluck().get() as number | undefined
    expect(root, 'the index notifications_client exists').toBeGreaterThan(0)
    // EXPLAIN lists the delete's foreign-key actions as sub-programs, each opening the tables and indexes it reads by root page.
    const program = db.prepare('EXPLAIN DELETE FROM clients WHERE id = ?').all(1) as Array<{ opcode: string; p2: number; p3: number }>
    const opened = program.filter((op) => (op.opcode === 'OpenRead' || op.opcode === 'OpenWrite') && op.p3 === 0).map((op) => op.p2)
    expect(opened).toContain(root)
  })
})

/**
 * Deleting a client clears the client link of its assistant conversations
 * (ON DELETE SET NULL), and SQLite finds them by client_id. Without
 * 1203_conversation_client's index that scans the whole table on every
 * client delete (GAP-SC-03, R-11).
 */
describe('the conversation index a client delete walks', () => {
  it("finds a client's conversations through assistant_conversations_client", () => {
    const { db } = createTestDb()
    const plan = db.prepare('EXPLAIN QUERY PLAN SELECT id FROM assistant_conversations WHERE client_id = ?').all(1) as Array<{ detail: string }>
    expect(plan.map((step) => step.detail)).toEqual([
      expect.stringMatching(/^SEARCH assistant_conversations USING (COVERING )?INDEX assistant_conversations_client \(client_id=\?\)$/)
    ])
  })

  it('searches that index, and never scans the table, in DELETE FROM clients', () => {
    const { db } = createTestDb()
    const index = rootPageOf(db, 'index', 'assistant_conversations_client')
    const table = rootPageOf(db, 'table', 'assistant_conversations')
    expect(index, 'the index assistant_conversations_client exists').toBeGreaterThan(0)
    const { seeks, scans } = seeksAndScans(db, 'DELETE FROM clients WHERE id = ?')
    expect(seeks).toContain(index)
    expect(scans).not.toContain(table)
  })

  it('keeps the conversation and clears its client link when the client goes', () => {
    const { db, users } = createTestDb()
    const clientId = addClient(db)
    const id = Number(db.prepare('INSERT INTO assistant_conversations (user_id, client_id, title) VALUES (?, ?, ?)').run(users.staff.id, clientId, 'About the client').lastInsertRowid)
    db.prepare('DELETE FROM clients WHERE id = ?').run(clientId)
    expect(db.prepare('SELECT client_id FROM assistant_conversations WHERE id = ?').pluck().get(id)).toBeNull()
  })
})

/**
 * Removing a contact clears it as the payroll contact of the client's PAYE
 * schemes (ON DELETE SET NULL), and SQLite finds them by payroll_contact_id.
 * Without 0411_payroll_contact_index's index that scans the whole table on
 * every contact delete (R-11).
 */
describe('the PAYE scheme index a contact delete walks', () => {
  it("finds a contact's PAYE schemes through payroll_schemes_contact", () => {
    const { db } = createTestDb()
    const plan = db.prepare('EXPLAIN QUERY PLAN SELECT id FROM payroll_schemes WHERE payroll_contact_id = ?').all(1) as Array<{ detail: string }>
    expect(plan.map((step) => step.detail)).toEqual([
      expect.stringMatching(/^SEARCH payroll_schemes USING (COVERING )?INDEX payroll_schemes_contact \(payroll_contact_id=\?\)$/)
    ])
  })

  it('searches that index, and never scans the table, in DELETE FROM client_contacts', () => {
    const { db } = createTestDb()
    const index = rootPageOf(db, 'index', 'payroll_schemes_contact')
    const table = rootPageOf(db, 'table', 'payroll_schemes')
    expect(index, 'the index payroll_schemes_contact exists').toBeGreaterThan(0)
    const { seeks, scans } = seeksAndScans(db, 'DELETE FROM client_contacts WHERE id = ?')
    expect(seeks).toContain(index)
    expect(scans).not.toContain(table)
  })

  it('keeps the scheme and clears its payroll contact when the contact goes', () => {
    const { db } = createTestDb()
    const clientId = addClient(db)
    const contactId = Number(db.prepare('INSERT INTO client_contacts (client_id, name) VALUES (?, ?)').run(clientId, 'Payroll Clerk').lastInsertRowid)
    const id = Number(
      db.prepare('INSERT INTO payroll_schemes (client_id, paye_reference, payroll_contact_id) VALUES (?, ?, ?)').run(clientId, '123/AB45678', contactId).lastInsertRowid
    )
    db.prepare('DELETE FROM client_contacts WHERE id = ?').run(contactId)
    expect(db.prepare('SELECT payroll_contact_id FROM payroll_schemes WHERE id = ?').pluck().get(id)).toBeNull()
  })
})

/**
 * 0801_comms is released, yet it seeds the built-in templates from
 * DEFAULT_TEMPLATES in @shared/contracts/comms rather than from data written
 * into the migration (GAP-SC-02). It stays exactly as it shipped (OD-59 (b));
 * this test pins what it writes against a literal copy, so editing the
 * constant fails here instead of quietly changing a fresh install.
 */
describe("migration 0801's template seed", () => {
  const FIXTURE = 'tests/fixtures/email-templates-0801.json'
  const WHY =
    'DEFAULT_TEMPLATES (src/shared/contracts/comms.ts) feeds the released migration 0801_comms, whose seed must stay as it shipped ' +
    `(${FIXTURE}). New wording for a built-in template is a new migration in the comms range (0800-0899), never an edit of 0801 or of the constant it seeds from.`

  interface SeedRow {
    key: string
    name: string
    channel: string
    subject: string
    body: string
  }

  it('writes exactly the released templates, in seed order, each built in', () => {
    const released = JSON.parse(readFileSync(resolve(process.cwd(), FIXTURE), 'utf8')) as SeedRow[]
    // Up to and including 0801 only, so a later migration that rewords a template (the right way) can't disturb the pin.
    const db = openMemoryDatabase()
    migrate(db, MIGRATIONS.filter((m) => compareMigrationIds(m.id, '0801_comms') <= 0))
    const rows = db.prepare('SELECT id, key, name, channel, subject, body, built_in FROM email_templates ORDER BY id').all() as Array<
      SeedRow & { id: number; built_in: number }
    >

    expect(released.length, `${FIXTURE} is empty`).toBeGreaterThan(0)
    expect(rows.length, `${WHY} It seeds ${rows.length} templates; it shipped with ${released.length}`).toBe(released.length)
    rows.forEach((row, i) => {
      const was = released[i]!
      for (const field of ['key', 'name', 'channel', 'subject', 'body'] as const) {
        expect(row[field], `${WHY} Template ${i + 1} (${was.key}): ${field} differs`).toBe(was[field])
      }
      expect(row.built_in, `${WHY} Template ${i + 1} (${was.key}) must be built in`).toBe(1)
    })
  })
})

/**
 * 0802_hmrc_authorisation_template seeds the HMRC authorisation request with
 * its wording written into the migration (§4.3 rule 7). Pinned here against
 * a literal copy, as 0801's seed is, and held to the contract's wording
 * (HMRC_AUTHORISATION_TEMPLATE, which templates.reset puts back), so the two
 * can't drift apart on a fresh install.
 */
describe("migration 0802's template seed", () => {
  const KEY = 'hmrc_authorisation_request'
  const SEEDED = {
    key: KEY,
    name: 'HMRC authorisation request',
    channel: 'email',
    subject: 'Please authorise {firm_name} with HMRC',
    body: [
      '{greeting}',
      '',
      'So that we can deal with HMRC on your behalf through our software, HMRC needs you to authorise us as your agent. Please open the link below and sign in with your HMRC (Government Gateway) user ID:',
      '',
      '{hmrc_authorisation_link}',
      '',
      'Once you have authorised us, we can see what HMRC holds for you for that tax, such as your obligations, returns and payments, and send your returns to HMRC for you. You can remove our authorisation at any time in your HMRC online account.',
      '',
      'The link works until {hmrc_authorisation_expires_on}. If you have any questions, just reply to this email or call us on {firm_phone}.',
      '',
      'Kind regards',
      '',
      '{your_name}',
      '{firm_name}',
      '{firm_phone}'
    ].join('\n'),
    built_in: 1
  }

  const upTo = (id: string): typeof MIGRATIONS => MIGRATIONS.filter((m) => compareMigrationIds(m.id, id) <= 0)
  const templateRow = (db: Db): unknown => db.prepare('SELECT key, name, channel, subject, body, built_in FROM email_templates WHERE key = ?').get(KEY)

  it('adds the HMRC authorisation request, built in, after the templates 0801 seeds', () => {
    const db = openMemoryDatabase()
    migrate(db, upTo('0801_comms'))
    const before = db.prepare('SELECT count(*) FROM email_templates').pluck().get() as number
    expect(templateRow(db), '0801 must not seed the HMRC template').toBeUndefined()
    migrate(db, upTo('0802_hmrc_authorisation_template'))
    expect(templateRow(db)).toEqual(SEEDED)
    expect(db.prepare('SELECT count(*) FROM email_templates').pluck().get()).toBe(before + 1)
  })

  it("matches the contract's wording on a fresh database", () => {
    const { db } = createTestDb()
    expect(templateRow(db)).toEqual({ ...HMRC_AUTHORISATION_TEMPLATE, built_in: 1 })
  })

  it('leaves a template the practice already has under that key as it is', () => {
    const db = openMemoryDatabase()
    migrate(db, upTo('0801_comms'))
    db.prepare("INSERT INTO email_templates (key, name, channel, subject, body, built_in) VALUES (?, 'Our own wording', 'both', 'Hello', 'Please authorise us.', 0)").run(KEY)
    migrate(db, upTo('0802_hmrc_authorisation_template'))
    expect(templateRow(db)).toEqual({ key: KEY, name: 'Our own wording', channel: 'both', subject: 'Hello', body: 'Please authorise us.', built_in: 0 })
    expect(db.prepare('SELECT count(*) FROM email_templates WHERE key = ?').pluck().get(KEY)).toBe(1)
  })
})

/**
 * import_batches.plan_date is a civil date that 1001_import left unchecked
 * (GAP-SC-06). 1002_plan_date_check's triggers refuse a new plan date unless
 * dateCheck()'s condition holds, and leave the rows already there alone.
 */
describe("an import's plan date", () => {
  const REFUSED = /plan date must be a real calendar day/

  function addBatch(db: Db, planDate: string | null, uid = `b-${String(planDate)}`): number {
    return Number(
      db
        .prepare(
          `INSERT INTO import_batches (batch_uid, adapter_id, adapter_version, source_system, file_name, file_sha256, file_size, plan_date, plan_fingerprint, status)
           VALUES (?, 'workbook', '1', 'master', 'clients.xlsx', ?, 1, ?, ?, 'committed')`
        )
        .run(uid, 'f'.repeat(64), planDate, 'a'.repeat(64)).lastInsertRowid
    )
  }

  /** dateCheck()'s condition on one value: 1 or 0. */
  function dateCheckSays(db: Db, value: string): number | null {
    const condition = dateCheck('v').replace(/^CHECK /, '')
    return db.prepare(`SELECT ${condition} FROM (SELECT ? AS v)`).pluck().get(value) as number | null
  }

  const VALUES = ['2026-10-20', '2024-02-29', '0001-01-01', '9999-12-31', '2026-02-30', '2025-02-29', '2026-13-01', '2026-00-10', '2026-01-00', '2026-01-32', '2026-1-01', '20-10-2026', '2026-10-20T00:00:00Z', 'today', '']

  it('accepts a new plan date exactly when dateCheck() says it is a real calendar day', () => {
    const { db } = createTestDb()
    for (const value of VALUES) {
      const real = dateCheckSays(db, value) === 1
      if (real) expect(() => addBatch(db, value), value).not.toThrow()
      else expect(() => addBatch(db, value), value).toThrow(REFUSED)
    }
    // dateCheck()'s condition is never NULL, so a month or day out of range is a plain 0.
    expect(dateCheckSays(db, '2026-13-01')).toBe(0)
    expect(db.prepare('SELECT plan_date FROM import_batches ORDER BY id').pluck().all()).toEqual(['2026-10-20', '2024-02-29', '0001-01-01', '9999-12-31'])
  })

  it('leaves a missing plan date to the NOT NULL rule', () => {
    const { db } = createTestDb()
    expect(() => addBatch(db, null)).toThrow(/NOT NULL/)
  })

  it('refuses changing a plan date to one that is not a real calendar day, and checks no other change', () => {
    const { db } = createTestDb()
    const id = addBatch(db, '2026-10-20')
    expect(() => db.prepare('UPDATE import_batches SET plan_date = ? WHERE id = ?').run('2026-02-30', id)).toThrow(REFUSED)
    expect(() => db.prepare('UPDATE import_batches SET plan_date = ? WHERE id = ?').run('2026-13-01', id)).toThrow(REFUSED)
    db.prepare('UPDATE import_batches SET plan_date = ? WHERE id = ?').run('2026-10-21', id)
    expect(db.prepare('SELECT plan_date FROM import_batches WHERE id = ?').pluck().get(id)).toBe('2026-10-21')
  })

  it('leaves plan dates already written alone, and lets such an import be undone', () => {
    const db = openMemoryDatabase()
    migrate(db, MIGRATIONS.filter((m) => compareMigrationIds(m.id, '1001_import') <= 0))
    const id = addBatch(db, '2026-02-30')
    migrate(db, MIGRATIONS)
    expect(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '1002_plan_date_check'").pluck().get()).toBe(1)
    expect(db.prepare('SELECT plan_date FROM import_batches WHERE id = ?').pluck().get(id)).toBe('2026-02-30')
    db.prepare("UPDATE import_batches SET status = 'undone', undone_at = ? WHERE id = ?").run('2026-10-21T09:00:00.000Z', id)
    expect(db.prepare('SELECT status FROM import_batches WHERE id = ?').pluck().get(id)).toBe('undone')
    // Writing the plan date again, even unchanged, is a new write and is checked.
    expect(() => db.prepare('UPDATE import_batches SET plan_date = plan_date WHERE id = ?').run(id)).toThrow(REFUSED)
  })

  it('logs how many plan dates already written fail the rule, through the log migrate() was given', () => {
    const LINE = 'Migration 1002_plan_date_check:'
    const fresh = createMemoryLogger()
    migrate(openMemoryDatabase(), MIGRATIONS, fresh)
    expect(fresh.lines.filter((l) => l.includes(LINE))).toEqual([expect.stringMatching(/ INFO Migration 1002_plan_date_check: 0 existing import\(s\) /)])

    const db = openMemoryDatabase()
    migrate(db, MIGRATIONS.filter((m) => compareMigrationIds(m.id, '1001_import') <= 0))
    for (const planDate of ['2026-02-30', '2026-13-01', '2026-10-20']) addBatch(db, planDate)
    const log = createMemoryLogger()
    migrate(db, MIGRATIONS, log)
    expect(log.lines.filter((l) => l.includes(LINE))).toEqual([expect.stringMatching(/ WARN Migration 1002_plan_date_check: 2 existing import\(s\) /)])
    expect(db.prepare('SELECT count(*) FROM import_batches').pluck().get()).toBe(3)
  })
})

/**
 * 0410_client_registers checks a tax year's shape only, so '2026-99' passed
 * (GAP-SC-06). 0412_tax_year_rule's triggers refuse a new tax year on every
 * column 0410 built with TAX_YEAR() unless its second year follows the first,
 * and leave the rows already there alone.
 */
describe("a tax year on the client's registers", () => {
  const REFUSED = /tax year must run from one year to the next/
  const RUNS_ON = ['2025-26', '2026-27', '2006-07', '2099-00', '1999-00', '0000-01']
  const DOES_NOT = ['2026-99', '2025-25', '2025-27', '2026-07', '2099-01', '1999-01', '2025-2026', '2025/26', '25-26', 'abcd-ef', '2025-26 ', '']

  function addScheme(db: Db): number {
    return Number(db.prepare('INSERT INTO payroll_schemes (client_id, paye_reference) VALUES (?, ?)').run(addClient(db), '123/AB45678').lastInsertRowid)
  }

  function addYear(db: Db, schemeId: number, taxYear: string | null): number {
    return Number(db.prepare('INSERT INTO payroll_scheme_years (scheme_id, tax_year) VALUES (?, ?)').run(schemeId, taxYear).lastInsertRowid)
  }

  function addRegistration(db: Db, first: string | null, last: string | null): number {
    return Number(db.prepare('INSERT INTO sa_registrations (client_id, first_year_on_file, last_year_on_file) VALUES (?, ?, ?)').run(addClient(db), first, last).lastInsertRowid)
  }

  it('accepts a new payroll year exactly when its second year follows the first', () => {
    const { db } = createTestDb()
    const scheme = addScheme(db)
    for (const value of RUNS_ON) expect(() => addYear(db, scheme, value), value).not.toThrow()
    for (const value of DOES_NOT) expect(() => addYear(db, scheme, value), value).toThrow(REFUSED)
    expect(db.prepare('SELECT tax_year FROM payroll_scheme_years ORDER BY id').pluck().all()).toEqual(RUNS_ON)
    expect(() => addYear(db, scheme, null)).toThrow(/NOT NULL/)
  })

  it('accepts a first or last year on file exactly when it runs on, or is blank', () => {
    const { db } = createTestDb()
    for (const value of RUNS_ON) {
      expect(() => addRegistration(db, value, null), `first ${value}`).not.toThrow()
      expect(() => addRegistration(db, null, value), `last ${value}`).not.toThrow()
    }
    for (const value of DOES_NOT) {
      expect(() => addRegistration(db, value, null), `first ${value}`).toThrow(REFUSED)
      expect(() => addRegistration(db, null, value), `last ${value}`).toThrow(REFUSED)
    }
    expect(() => addRegistration(db, '2024-25', '2026-27')).not.toThrow()
    expect(() => addRegistration(db, '2024-25', '2026-99')).toThrow(REFUSED)
    expect(db.prepare('SELECT count(*) FROM sa_registrations').pluck().get()).toBe(RUNS_ON.length * 2 + 1)
  })

  it('refuses changing a tax year to one that does not run on, and checks no other change', () => {
    const { db } = createTestDb()
    const year = addYear(db, addScheme(db), '2025-26')
    expect(() => db.prepare('UPDATE payroll_scheme_years SET tax_year = ? WHERE id = ?').run('2025-99', year)).toThrow(REFUSED)
    db.prepare('UPDATE payroll_scheme_years SET tax_year = ? WHERE id = ?').run('2026-27', year)
    expect(db.prepare('SELECT tax_year FROM payroll_scheme_years WHERE id = ?').pluck().get(year)).toBe('2026-27')

    const sa = addRegistration(db, '2024-25', '2025-26')
    expect(() => db.prepare('UPDATE sa_registrations SET first_year_on_file = ? WHERE id = ?').run('2024-26', sa)).toThrow(REFUSED)
    expect(() => db.prepare('UPDATE sa_registrations SET last_year_on_file = ? WHERE id = ?').run('2026-28', sa)).toThrow(REFUSED)
    db.prepare('UPDATE sa_registrations SET first_year_on_file = ?, last_year_on_file = ? WHERE id = ?').run('2023-24', null, sa)
    expect(db.prepare('SELECT first_year_on_file, last_year_on_file FROM sa_registrations WHERE id = ?').get(sa)).toEqual({ first_year_on_file: '2023-24', last_year_on_file: null })
  })

  it('leaves tax years already written alone, and checks only the columns an update writes', () => {
    const db = openMemoryDatabase()
    migrate(db, MIGRATIONS.filter((m) => compareMigrationIds(m.id, '0411_payroll_contact_index') <= 0))
    const year = addYear(db, addScheme(db), '2026-99')
    const sa = addRegistration(db, '2024-26', '2025-27')
    migrate(db, MIGRATIONS)
    expect(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '0412_tax_year_rule'").pluck().get()).toBe(1)
    expect(db.prepare('SELECT tax_year FROM payroll_scheme_years WHERE id = ?').pluck().get(year)).toBe('2026-99')
    expect(db.prepare('SELECT first_year_on_file, last_year_on_file FROM sa_registrations WHERE id = ?').get(sa)).toEqual({ first_year_on_file: '2024-26', last_year_on_file: '2025-27' })

    db.prepare('UPDATE payroll_scheme_years SET employees = 3 WHERE id = ?').run(year)
    db.prepare("UPDATE sa_registrations SET notes = 'checked' WHERE id = ?").run(sa)
    // Correcting one year on file isn't held up by the other, which the update doesn't write.
    db.prepare('UPDATE sa_registrations SET first_year_on_file = ? WHERE id = ?').run('2024-25', sa)
    expect(db.prepare('SELECT first_year_on_file, last_year_on_file, notes FROM sa_registrations WHERE id = ?').get(sa)).toEqual({ first_year_on_file: '2024-25', last_year_on_file: '2025-27', notes: 'checked' })
    // Writing a year again, even unchanged, is a new write and is checked.
    expect(() => db.prepare('UPDATE payroll_scheme_years SET tax_year = tax_year WHERE id = ?').run(year)).toThrow(REFUSED)
    expect(() => db.prepare('UPDATE sa_registrations SET last_year_on_file = last_year_on_file WHERE id = ?').run(sa)).toThrow(REFUSED)
  })

  it('logs how many tax years already written fail the rule, through the log migrate() was given', () => {
    const LINE = 'Migration 0412_tax_year_rule:'
    const fresh = createMemoryLogger()
    migrate(openMemoryDatabase(), MIGRATIONS, fresh)
    expect(fresh.lines.filter((l) => l.includes(LINE))).toEqual([
      expect.stringMatching(
        / INFO Migration 0412_tax_year_rule: 0 existing tax year\(s\) .*\(payroll_scheme_years\.tax_year 0, sa_registrations\.first_year_on_file 0, sa_registrations\.last_year_on_file 0\)/
      )
    ])

    const db = openMemoryDatabase()
    migrate(db, MIGRATIONS.filter((m) => compareMigrationIds(m.id, '0411_payroll_contact_index') <= 0))
    const scheme = addScheme(db)
    for (const taxYear of ['2026-99', '2025-25', '2025-26']) addYear(db, scheme, taxYear)
    addRegistration(db, '2024-26', null)
    addRegistration(db, '2024-25', '2025-27')
    addRegistration(db, null, null)
    const log = createMemoryLogger()
    migrate(db, MIGRATIONS, log)
    expect(log.lines.filter((l) => l.includes(LINE))).toEqual([
      expect.stringMatching(
        / WARN Migration 0412_tax_year_rule: 4 existing tax year\(s\) .*\(payroll_scheme_years\.tax_year 2, sa_registrations\.first_year_on_file 1, sa_registrations\.last_year_on_file 1\), left as they are/
      )
    ])
    expect(db.prepare('SELECT count(*) FROM payroll_scheme_years').pluck().get()).toBe(3)
    expect(db.prepare('SELECT count(*) FROM sa_registrations').pluck().get()).toBe(3)
  })
})

/**
 * 0410_client_registers gave a partner's or member's capital no sign rule
 * (GAP-SC-07), and OD-9 says it may not be below zero. 0413_capital_sign's
 * triggers refuse a new capital below zero and leave the rows already there
 * alone.
 */
describe("a partner's or member's capital", () => {
  const REFUSED = /capital account can’t be below zero/
  const KEPT = [0, 1, 50_025, 120_000, 100_000_000_000, null]
  const BELOW = [-1, -50_025, -120_000, -100_000_000_000]

  function addMember(db: Db, capitalPence: number | null, clientId = addClient(db, { type: 'partnership' })): number {
    return Number(db.prepare("INSERT INTO client_members (client_id, kind, name, capital_pence) VALUES (?, 'partner', 'Jo Bloggs', ?)").run(clientId, capitalPence).lastInsertRowid)
  }

  it('accepts a new capital exactly when it is not below zero, or is blank', () => {
    const { db } = createTestDb()
    const client = addClient(db, { type: 'partnership' })
    for (const value of KEPT) expect(() => addMember(db, value, client), String(value)).not.toThrow()
    for (const value of BELOW) expect(() => addMember(db, value, client), String(value)).toThrow(REFUSED)
    expect(db.prepare('SELECT capital_pence FROM client_members ORDER BY id').pluck().all()).toEqual(KEPT)
  })

  it('refuses changing a capital to one below zero', () => {
    const { db } = createTestDb()
    const member = addMember(db, 50_025)
    expect(() => db.prepare('UPDATE client_members SET capital_pence = ? WHERE id = ?').run(-1, member)).toThrow(REFUSED)
    db.prepare('UPDATE client_members SET capital_pence = ? WHERE id = ?').run(0, member)
    expect(db.prepare('SELECT capital_pence FROM client_members WHERE id = ?').pluck().get(member)).toBe(0)
    db.prepare('UPDATE client_members SET capital_pence = NULL WHERE id = ?').run(member)
    expect(db.prepare('SELECT capital_pence FROM client_members WHERE id = ?').pluck().get(member)).toBeNull()
  })

  it('leaves capitals already written alone, and checks only the updates that write one', () => {
    const db = openMemoryDatabase()
    migrate(db, MIGRATIONS.filter((m) => compareMigrationIds(m.id, '0412_tax_year_rule') <= 0))
    const member = addMember(db, -120_000)
    migrate(db, MIGRATIONS)
    expect(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '0413_capital_sign'").pluck().get()).toBe(1)
    expect(db.prepare('SELECT capital_pence FROM client_members WHERE id = ?').pluck().get(member)).toBe(-120_000)

    // A change to the notes or dates doesn't write the capital, so it isn't checked.
    db.prepare("UPDATE client_members SET notes = 'Drawings over the year', appointed_on = '2018-04-06' WHERE id = ?").run(member)
    expect(db.prepare('SELECT capital_pence, notes FROM client_members WHERE id = ?').get(member)).toEqual({ capital_pence: -120_000, notes: 'Drawings over the year' })
    // Writing the capital again, even unchanged, is a new write and is checked; one not below zero puts it right.
    expect(() => db.prepare('UPDATE client_members SET capital_pence = capital_pence WHERE id = ?').run(member)).toThrow(REFUSED)
    db.prepare('UPDATE client_members SET capital_pence = 0 WHERE id = ?').run(member)
    expect(db.prepare('SELECT capital_pence FROM client_members WHERE id = ?').pluck().get(member)).toBe(0)
  })

  it('logs how many capitals already written are below zero, through the log migrate() was given', () => {
    const LINE = 'Migration 0413_capital_sign:'
    const fresh = createMemoryLogger()
    migrate(openMemoryDatabase(), MIGRATIONS, fresh)
    expect(fresh.lines.filter((l) => l.includes(LINE))).toEqual([expect.stringMatching(/ INFO Migration 0413_capital_sign: 0 existing capital account\(s\) below zero, left as they are/)])

    const db = openMemoryDatabase()
    migrate(db, MIGRATIONS.filter((m) => compareMigrationIds(m.id, '0412_tax_year_rule') <= 0))
    const client = addClient(db, { type: 'partnership' })
    for (const capital of [-120_000, -1, 0, 50_025, null]) addMember(db, capital, client)
    const log = createMemoryLogger()
    migrate(db, MIGRATIONS, log)
    expect(log.lines.filter((l) => l.includes(LINE))).toEqual([expect.stringMatching(/ WARN Migration 0413_capital_sign: 2 existing capital account\(s\) below zero, left as they are/)])
    expect(db.prepare('SELECT count(*) FROM client_members').pluck().get()).toBe(5)
  })
})

/**
 * 0501_compliance checks a tax year's shape only, so '2026-99' passed
 * (GAP-SC-06). 0502_tax_year_rule's triggers refuse a new tax year on every
 * column 0501 built with TAX_YEAR() unless its second year follows the first,
 * and leave the rows already there alone.
 */
describe('a tax year on a deadline or an HMRC submission', () => {
  const REFUSED = /tax year must run from one year to the next/
  const RUNS_ON = ['2025-26', '2026-27', '2006-07', '2099-00', '1999-00', '0000-01']
  const DOES_NOT = ['2026-99', '2025-25', '2025-27', '2026-07', '2099-01', '1999-01', '2025-2026', '2025/26', '25-26', 'abcd-ef', '2025-26 ', '']
  const BEFORE_0502 = (id: string): boolean => id !== '0502_tax_year_rule'

  let periods = 0
  function addDeadline(db: Db, clientId: number, taxYear: string | null): number {
    // Each deadline its own period end, so none trips the UNIQUE key.
    const periodEnd = new Date(Date.UTC(2000, 0, 1 + periods++)).toISOString().slice(0, 10)
    return Number(
      db
        .prepare("INSERT INTO deadlines (client_id, kind, period_end, tax_year, due_date, basis) VALUES (?, 'self_assessment', ?, ?, '2027-01-31', 'Due 31 January after the tax year.')")
        .run(clientId, periodEnd, taxYear).lastInsertRowid
    )
  }

  function addSubmission(db: Db, clientId: number, taxYear: string | null): number {
    return Number(db.prepare("INSERT INTO hmrc_submission_log (client_id, kind, tax_year, submitted_on) VALUES (?, 'self_assessment', ?, '2026-10-20')").run(clientId, taxYear).lastInsertRowid)
  }

  it('accepts a new deadline exactly when its tax year runs on, or is blank', () => {
    const { db } = createTestDb()
    const client = addClient(db)
    for (const value of RUNS_ON) expect(() => addDeadline(db, client, value), value).not.toThrow()
    for (const value of DOES_NOT) expect(() => addDeadline(db, client, value), value).toThrow(REFUSED)
    expect(() => addDeadline(db, client, null)).not.toThrow()
    expect(db.prepare('SELECT tax_year FROM deadlines ORDER BY id').pluck().all()).toEqual([...RUNS_ON, null])
  })

  it('accepts a new HMRC submission exactly when its tax year runs on, or is blank', () => {
    const { db } = createTestDb()
    const client = addClient(db)
    for (const value of RUNS_ON) expect(() => addSubmission(db, client, value), value).not.toThrow()
    for (const value of DOES_NOT) expect(() => addSubmission(db, client, value), value).toThrow(REFUSED)
    expect(() => addSubmission(db, client, null)).not.toThrow()
    expect(db.prepare('SELECT tax_year FROM hmrc_submission_log ORDER BY id').pluck().all()).toEqual([...RUNS_ON, null])
  })

  it('refuses changing a tax year to one that does not run on', () => {
    const { db } = createTestDb()
    const client = addClient(db)
    const deadline = addDeadline(db, client, '2025-26')
    expect(() => db.prepare('UPDATE deadlines SET tax_year = ? WHERE id = ?').run('2025-99', deadline)).toThrow(REFUSED)
    db.prepare('UPDATE deadlines SET tax_year = ? WHERE id = ?').run('2026-27', deadline)
    expect(db.prepare('SELECT tax_year FROM deadlines WHERE id = ?').pluck().get(deadline)).toBe('2026-27')
    db.prepare('UPDATE deadlines SET tax_year = NULL WHERE id = ?').run(deadline)
    expect(db.prepare('SELECT tax_year FROM deadlines WHERE id = ?').pluck().get(deadline)).toBeNull()

    const submission = addSubmission(db, client, '2025-26')
    expect(() => db.prepare('UPDATE hmrc_submission_log SET tax_year = ? WHERE id = ?').run('2025-27', submission)).toThrow(REFUSED)
    db.prepare('UPDATE hmrc_submission_log SET tax_year = ? WHERE id = ?').run('2024-25', submission)
    expect(db.prepare('SELECT tax_year FROM hmrc_submission_log WHERE id = ?').pluck().get(submission)).toBe('2024-25')
  })

  it('leaves tax years already written alone, and checks only the updates that write one', () => {
    const db = openMemoryDatabase()
    // Every migration but 0502, which then runs after 0503 as it would on a database that already has 0503.
    migrate(db, MIGRATIONS.filter((m) => BEFORE_0502(m.id)))
    const client = addClient(db)
    const deadline = addDeadline(db, client, '2026-99')
    const submission = addSubmission(db, client, '2025-27')
    migrate(db, MIGRATIONS)
    expect(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '0502_tax_year_rule'").pluck().get()).toBe(1)
    expect(db.prepare('SELECT tax_year FROM deadlines WHERE id = ?').pluck().get(deadline)).toBe('2026-99')
    expect(db.prepare('SELECT tax_year FROM hmrc_submission_log WHERE id = ?').pluck().get(submission)).toBe('2025-27')

    // Closing the deadline, or changing the submission's notes, doesn't write the tax year, so it isn't checked.
    db.prepare("UPDATE deadlines SET status = 'filed', done_on = '2026-10-20', done_at = '2026-10-20T09:00:00.000Z', note = 'filed' WHERE id = ?").run(deadline)
    db.prepare("UPDATE hmrc_submission_log SET notes = 'checked' WHERE id = ?").run(submission)
    expect(db.prepare('SELECT status, tax_year FROM deadlines WHERE id = ?').get(deadline)).toEqual({ status: 'filed', tax_year: '2026-99' })
    expect(db.prepare('SELECT notes, tax_year FROM hmrc_submission_log WHERE id = ?').get(submission)).toEqual({ notes: 'checked', tax_year: '2025-27' })
    // Writing a tax year again, even unchanged, is a new write and is checked; one that runs on puts it right.
    expect(() => db.prepare('UPDATE deadlines SET tax_year = tax_year WHERE id = ?').run(deadline)).toThrow(REFUSED)
    expect(() => db.prepare('UPDATE hmrc_submission_log SET tax_year = tax_year WHERE id = ?').run(submission)).toThrow(REFUSED)
    db.prepare("UPDATE deadlines SET tax_year = '2025-26' WHERE id = ?").run(deadline)
    expect(db.prepare('SELECT tax_year FROM deadlines WHERE id = ?').pluck().get(deadline)).toBe('2025-26')
  })

  it('logs how many tax years already written fail the rule, through the log migrate() was given', () => {
    const LINE = 'Migration 0502_tax_year_rule:'
    const fresh = createMemoryLogger()
    migrate(openMemoryDatabase(), MIGRATIONS, fresh)
    expect(fresh.lines.filter((l) => l.includes(LINE))).toEqual([
      expect.stringMatching(/ INFO Migration 0502_tax_year_rule: 0 existing tax year\(s\) .*\(deadlines\.tax_year 0, hmrc_submission_log\.tax_year 0\)/)
    ])

    const db = openMemoryDatabase()
    migrate(db, MIGRATIONS.filter((m) => compareMigrationIds(m.id, '0501_compliance') <= 0))
    const client = addClient(db)
    for (const taxYear of ['2026-99', '2025-25', '2025-26', null]) addDeadline(db, client, taxYear)
    for (const taxYear of ['2024-26', '2024-25', null]) addSubmission(db, client, taxYear)
    const log = createMemoryLogger()
    migrate(db, MIGRATIONS, log)
    expect(log.lines.filter((l) => l.includes(LINE))).toEqual([
      expect.stringMatching(/ WARN Migration 0502_tax_year_rule: 3 existing tax year\(s\) .*\(deadlines\.tax_year 2, hmrc_submission_log\.tax_year 1\), left as they are/)
    ])
    expect(db.prepare('SELECT count(*) FROM deadlines').pluck().get()).toBe(4)
    expect(db.prepare('SELECT count(*) FROM hmrc_submission_log').pluck().get()).toBe(3)
  })
})

/**
 * OD-35 (a): 0414_vat_registered_on gives clients a nullable civil date for
 * the VAT registration date, checked like every other civil date. Clients
 * already there read null.
 */
describe('the VAT registration date on a client', () => {
  it('accepts a real date written YYYY-MM-DD, or null, and refuses anything else', () => {
    const { db } = createTestDb()
    const client = addClient(db)
    const set = (value: string | null): unknown => db.prepare('UPDATE clients SET vat_registered_on = ? WHERE id = ?').run(value, client)
    for (const value of ['2019-04-01', '2024-02-29', null]) {
      set(value)
      expect(db.prepare('SELECT vat_registered_on FROM clients WHERE id = ?').pluck().get(client)).toBe(value)
    }
    for (const value of ['2023-02-29', '2019-04-31', '01/04/2019', '2019-4-1', '2019-04-01 ', '']) expect(() => set(value), value).toThrow(/CHECK constraint/)
  })

  it('leaves clients already there reading null', () => {
    const db = openMemoryDatabase()
    migrate(db, MIGRATIONS.filter((m) => compareMigrationIds(m.id, '0413_capital_sign') <= 0))
    const client = addClient(db)
    migrate(db, MIGRATIONS)
    expect(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '0414_vat_registered_on'").pluck().get()).toBe(1)
    expect(db.prepare('SELECT vat_registered_on FROM clients WHERE id = ?').pluck().get(client)).toBeNull()
  })
})

/**
 * OD-46 part 4 (§36.5): 0415_client_stop_dates gives clients two nullable
 * civil dates, ceased_on and trading_ceased_on, checked like every other civil
 * date and separate from relationship_ended_on and company_status. Clients
 * already there read null in both.
 */
describe('the stop dates on a client', () => {
  it('accepts a real date written YYYY-MM-DD, or null, in each, and refuses anything else', () => {
    const { db } = createTestDb()
    const client = addClient(db)
    for (const column of ['ceased_on', 'trading_ceased_on']) {
      const set = (value: string | null): unknown => db.prepare(`UPDATE clients SET ${column} = ? WHERE id = ?`).run(value, client)
      for (const value of ['2026-12-31', '2024-02-29', null]) {
        set(value)
        expect(db.prepare(`SELECT ${column} FROM clients WHERE id = ?`).pluck().get(client)).toBe(value)
      }
      for (const value of ['2023-02-29', '2026-13-01', '31/12/2026', '2026-12-31 ', '']) expect(() => set(value), `${column} ${value}`).toThrow(/CHECK constraint/)
    }
  })

  it('keeps them apart from relationship_ended_on and company_status', () => {
    const { db } = createTestDb()
    const client = addClient(db)
    db.prepare("UPDATE clients SET ceased_on = '2026-10-31', trading_ceased_on = '2026-06-30' WHERE id = ?").run(client)
    const row = db.prepare('SELECT ceased_on, trading_ceased_on, relationship_ended_on, company_status FROM clients WHERE id = ?').get(client)
    expect(row).toEqual({ ceased_on: '2026-10-31', trading_ceased_on: '2026-06-30', relationship_ended_on: null, company_status: null })
  })

  it('leaves clients already there reading null', () => {
    const db = openMemoryDatabase()
    migrate(db, MIGRATIONS.filter((m) => compareMigrationIds(m.id, '0414_vat_registered_on') <= 0))
    const client = addClient(db)
    migrate(db, MIGRATIONS)
    expect(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '0415_client_stop_dates'").pluck().get()).toBe(1)
    expect(db.prepare('SELECT ceased_on, trading_ceased_on FROM clients WHERE id = ?').get(client)).toEqual({ ceased_on: null, trading_ceased_on: null })
  })
})

/**
 * GAP-SC-17: SQLite's date() is NULL for a month or day out of range, and a
 * CHECK passes a NULL result, so dateCheck() compares with IS, which is never
 * NULL. A CHECK it builds refuses every impossible date of the right shape.
 */
describe("dateCheck()'s CHECK", () => {
  const IMPOSSIBLE = ['2024-13-01', '2026-00-10', '2026-01-32', '2026-02-30']
  const TAKEN = ['2024-02-29', null]

  it('compares with IS, so its condition is never NULL', () => {
    expect(dateCheck('c')).toBe("CHECK (c IS NULL OR (c GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(c) IS c))")
  })

  it('refuses a month or day out of range on a table it is built into, and takes a real date or NULL', () => {
    const db = openMemoryDatabase()
    db.exec(`CREATE TABLE scratch (c TEXT ${dateCheck('c')})`)
    const insert = db.prepare('INSERT INTO scratch (c) VALUES (?)')
    for (const value of IMPOSSIBLE) expect(() => insert.run(value), value).toThrow(/CHECK constraint/)
    for (const value of TAKEN) insert.run(value)
    expect(db.prepare('SELECT c FROM scratch ORDER BY rowid').pluck().all()).toEqual(TAKEN)
  })

  it('refuses them on a civil-date column of a freshly migrated database', () => {
    const { db } = createTestDb()
    const client = addClient(db)
    const set = (value: string | null): unknown => db.prepare('UPDATE clients SET vat_registered_on = ? WHERE id = ?').run(value, client)
    for (const value of IMPOSSIBLE) expect(() => set(value), value).toThrow(/CHECK constraint/)
    for (const value of TAKEN) {
      set(value)
      expect(db.prepare('SELECT vat_registered_on FROM clients WHERE id = ?').pluck().get(client)).toBe(value)
    }
  })
})

/**
 * OD-9, GAP-SC-06: instantTriggers() writes the two triggers that refuse a new
 * instant not shaped 'YYYY-MM-DDTHH:MM:SS.mmmZ' or not a real instant. No
 * migration uses it yet (P1.41b to P1.41g); here it is tried on a scratch table.
 */
describe('instantTriggers()', () => {
  const GOOD = '2026-10-20T15:36:18.992Z'
  const BAD: Array<[string, unknown]> = [
    ['a civil date', '2026-10-20'],
    ['no Z', '2026-10-20T15:36:18.992'],
    ['no milliseconds', '2026-10-20T15:36:18Z'],
    ['month 13', '2026-13-20T15:36:18.992Z'],
    ['text', 'yesterday'],
    ['30 February', '2026-02-30T15:36:18.992Z'],
    ['a number', 20261020]
  ]

  function scratch(): Db {
    const db = openMemoryDatabase()
    db.exec('CREATE TABLE scratch (id INTEGER PRIMARY KEY, note TEXT, created_at TEXT, done_at TEXT)')
    db.exec(instantTriggers('scratch', ['created_at', 'done_at']))
    return db
  }

  it('makes a BEFORE INSERT and a BEFORE UPDATE OF trigger named after the table', () => {
    const db = scratch()
    const triggers = db.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'trigger' ORDER BY name").all() as Array<{ name: string; sql: string }>
    expect(triggers.map((t) => t.name)).toEqual(['scratch_instant_insert', 'scratch_instant_update'])
    expect(triggers[0].sql).toMatch(/BEFORE INSERT ON scratch/)
    expect(triggers[1].sql).toMatch(/BEFORE UPDATE OF created_at, done_at ON scratch/)
  })

  it('takes a good instant and NULL, on insert and update', () => {
    const db = scratch()
    db.prepare('INSERT INTO scratch (id, created_at, done_at) VALUES (1, ?, NULL)').run(GOOD)
    db.prepare('UPDATE scratch SET done_at = ? WHERE id = 1').run('2024-02-29T23:59:59.999Z')
    db.prepare('UPDATE scratch SET done_at = NULL WHERE id = 1').run()
    expect(db.prepare('SELECT created_at, done_at FROM scratch').get()).toEqual({ created_at: GOOD, done_at: null })
  })

  it('refuses each bad shape on insert and on update, in either column', () => {
    const db = scratch()
    db.prepare('INSERT INTO scratch (id, created_at) VALUES (1, ?)').run(GOOD)
    for (const [what, value] of BAD) {
      expect(() => db.prepare('INSERT INTO scratch (created_at) VALUES (?)').run(value), what).toThrow(/must be a real instant/)
      expect(() => db.prepare('INSERT INTO scratch (created_at, done_at) VALUES (?, ?)').run(GOOD, value), what).toThrow(/must be a real instant/)
      expect(() => db.prepare('UPDATE scratch SET done_at = ? WHERE id = 1').run(value), what).toThrow(/must be a real instant/)
    }
    expect(db.prepare('SELECT count(*) FROM scratch').pluck().get()).toBe(1)
    expect(db.prepare('SELECT done_at FROM scratch').pluck().get()).toBeNull()
  })

  it('leaves a row written before alone, and lets its other columns change', () => {
    const db = openMemoryDatabase()
    db.exec('CREATE TABLE scratch (id INTEGER PRIMARY KEY, note TEXT, created_at TEXT, done_at TEXT)')
    db.prepare("INSERT INTO scratch (id, created_at) VALUES (1, '2026-10-20 15:36:18')").run()
    db.exec(instantTriggers('scratch', ['created_at', 'done_at']))
    db.prepare("UPDATE scratch SET note = 'kept' WHERE id = 1").run()
    db.prepare('UPDATE scratch SET done_at = ? WHERE id = 1').run(GOOD)
    expect(() => db.prepare("UPDATE scratch SET created_at = '2026-10-21' WHERE id = 1").run()).toThrow(/must be a real instant/)
    expect(db.prepare('SELECT created_at FROM scratch').pluck().get()).toBe('2026-10-20 15:36:18')
  })

  it('refuses a name that is not a plain SQL name, or no columns', () => {
    expect(() => instantTriggers('scratch; DROP TABLE x', ['created_at'])).toThrow(/plain table name/)
    expect(() => instantTriggers('scratch', ["created_at'"])).toThrow(/plain column name/)
    expect(() => instantTriggers('scratch', [])).toThrow(/at least one/)
  })
})

/**
 * 1231_hmrc_identity_fp keeps the fingerprint an HMRC identity confirmation
 * was given for on its relationship (OD-72 (b)): the settings map
 * `identity_confirmations` moves to the rows and goes, and triggers tie the
 * confirmation time and the pilot list to the fingerprint.
 */
describe("an HMRC identity confirmation's fingerprint", () => {
  const FP = 'a'.repeat(64)
  const OTHER = 'b'.repeat(64)
  const AT = '2026-11-01T09:00:00.000Z'
  const NO_FINGERPRINT = /needs the fingerprint of the number it was given for/
  const NOT_CONFIRMED = /before its identity is confirmed for the number it has now/
  const MAP = `SELECT value FROM settings WHERE "group" = 'hmrc' AND key = 'identity_confirmations'`

  interface Rel {
    environment?: string
    service?: string
    fp?: string | null
    at?: string | null
    feeds?: number
  }
  function addRelationship(db: Db, clientId: number, r: Rel = {}): number {
    const fp = r.fp === undefined ? FP : r.fp
    return Number(
      db
        .prepare(
          `INSERT INTO hmrc_relationships (environment, client_id, service, identifier_fp, state, state_since, identity_confirmed_at, feeds_deadlines) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(r.environment ?? 'sandbox', clientId, r.service ?? 'MTD-VAT', fp, fp === null ? 'unknown' : 'ok', AT, r.at ?? null, r.feeds ?? 0).lastInsertRowid
    )
  }
  const row = (db: Db, id: number): unknown =>
    db.prepare('SELECT identity_confirmed_at AS at, identity_confirmed_fp AS fp, feeds_deadlines AS feeds FROM hmrc_relationships WHERE id = ?').get(id)

  it('carries every stored confirmation over to its relationship, and removes the map', () => {
    const db = openMemoryDatabase()
    migrate(db, MIGRATIONS.filter((m) => compareMigrationIds(m.id, '1230_vat_return_drafts') <= 0))
    const [a, b, c, d] = [addClient(db), addClient(db), addClient(db), addClient(db)]
    const sandboxVat = addRelationship(db, a, { at: AT, feeds: 1 })
    const productionVat = addRelationship(db, a, { environment: 'production', fp: OTHER, at: AT })
    // Confirmed for the number it had before: the confirmation moves as it was given.
    const changedNumber = addRelationship(db, b, { fp: OTHER, at: AT, feeds: 1 })
    const incomeTax = addRelationship(db, b, { service: 'MTD-IT', at: AT })
    // Never confirmed, though the map names its client: nothing to carry.
    const unconfirmed = addRelationship(db, c)
    // Confirmed, with no entry in the map: asked again.
    const noEntry = addRelationship(db, d, { at: AT, feeds: 1 })
    db.prepare(`INSERT INTO settings ("group", key, value) VALUES ('hmrc', 'identity_confirmations', ?), ('hmrc', 'vat_filers', ?)`).run(
      JSON.stringify({
        [`sandbox:${a}:MTD-VAT`]: FP,
        [`production:${a}:MTD-VAT`]: OTHER,
        [`sandbox:${b}:MTD-VAT`]: FP,
        [`sandbox:${b}:MTD-IT`]: FP,
        [`sandbox:${c}:MTD-VAT`]: FP,
        'sandbox:999999:MTD-VAT': FP,
        [`sandbox:${d}:MTD-VAT`]: 'not a fingerprint'
      }),
      JSON.stringify({ sandbox: { [FP]: a } })
    )

    const log = createMemoryLogger()
    migrate(db, MIGRATIONS, log)

    expect(row(db, sandboxVat)).toEqual({ at: AT, fp: FP, feeds: 1 })
    expect(row(db, productionVat)).toEqual({ at: AT, fp: OTHER, feeds: 0 })
    expect(row(db, changedNumber)).toEqual({ at: AT, fp: FP, feeds: 1 })
    expect(row(db, incomeTax)).toEqual({ at: AT, fp: FP, feeds: 0 })
    expect(row(db, unconfirmed)).toEqual({ at: null, fp: null, feeds: 0 })
    expect(row(db, noEntry)).toEqual({ at: null, fp: null, feeds: 0 })
    expect(db.prepare(MAP).get()).toBeUndefined()
    expect(JSON.parse(db.prepare(`SELECT value FROM settings WHERE "group" = 'hmrc' AND key = 'vat_filers'`).pluck().get() as string)).toEqual({ sandbox: { [FP]: a } })
    expect(log.lines.filter((l) => l.includes('Migration 1231_hmrc_identity_fp:'))).toEqual([
      expect.stringMatching(/ WARN Migration 1231_hmrc_identity_fp: 4 HMRC identity confirmation\(s\) moved to their relationship; 3 with no confirmed relationship dropped; 1 confirmed relationship\(s\) with no stored fingerprint cleared/)
    ])
  })

  it('upgrades a database with no map, or one that is not a map, and says nothing was moved', () => {
    for (const value of [undefined, '"gone"', 'null', '[]']) {
      const db = openMemoryDatabase()
      migrate(db, MIGRATIONS.filter((m) => compareMigrationIds(m.id, '1230_vat_return_drafts') <= 0))
      if (value !== undefined) db.prepare(`INSERT INTO settings ("group", key, value) VALUES ('hmrc', 'identity_confirmations', ?)`).run(value)
      const log = createMemoryLogger()
      migrate(db, MIGRATIONS, log)
      expect(db.prepare(MAP).get(), String(value)).toBeUndefined()
      expect(log.lines.filter((l) => l.includes('Migration 1231_hmrc_identity_fp:'))).toEqual([expect.stringMatching(/ INFO Migration 1231_hmrc_identity_fp: 0 HMRC identity confirmation\(s\) moved/)])
    }
  })

  it('takes a keyed fingerprint or nothing', () => {
    const { db } = createTestDb()
    const id = addRelationship(db, addClient(db), { at: AT })
    const set = db.prepare('UPDATE hmrc_relationships SET identity_confirmed_fp = ? WHERE id = ?')
    for (const value of ['abc', 'A'.repeat(64), 'g'.repeat(64), 'a'.repeat(63)]) expect(() => set.run(value, id), value).toThrow(/CHECK constraint/)
    set.run(OTHER, id)
    expect(row(db, id)).toEqual({ at: AT, fp: OTHER, feeds: 0 })
  })

  it('never keeps a confirmation time without its fingerprint', () => {
    const { db } = createTestDb()
    const client = addClient(db)
    // A time given with no fingerprint confirms the number the row holds.
    const added = addRelationship(db, client, { at: AT })
    expect(row(db, added)).toEqual({ at: AT, fp: FP, feeds: 0 })
    const later = addRelationship(db, client, { service: 'MTD-IT' })
    expect(row(db, later)).toEqual({ at: null, fp: null, feeds: 0 })
    db.prepare('UPDATE hmrc_relationships SET identity_confirmed_at = ? WHERE id = ?').run(AT, later)
    expect(row(db, later)).toEqual({ at: AT, fp: FP, feeds: 0 })
    // The number changes: the confirmation stays the old number's until it is given again.
    db.prepare('UPDATE hmrc_relationships SET identifier_fp = ? WHERE id = ?').run(OTHER, later)
    expect(row(db, later)).toEqual({ at: AT, fp: FP, feeds: 0 })
    db.prepare('UPDATE hmrc_relationships SET identity_confirmed_at = ? WHERE id = ?').run(AT, later)
    expect(row(db, later)).toEqual({ at: AT, fp: OTHER, feeds: 0 })
    // Written together, the fingerprint given is the one kept.
    db.prepare('UPDATE hmrc_relationships SET identity_confirmed_at = ?, identity_confirmed_fp = ? WHERE id = ?').run(AT, FP, later)
    expect(row(db, later)).toEqual({ at: AT, fp: FP, feeds: 0 })

    // With no number there is nothing to confirm, and a fingerprint is never cleared under a time.
    const other = addClient(db)
    expect(() => addRelationship(db, other, { fp: null, at: AT })).toThrow(NO_FINGERPRINT)
    const blank = addRelationship(db, other, { fp: null })
    expect(() => db.prepare('UPDATE hmrc_relationships SET identity_confirmed_at = ? WHERE id = ?').run(AT, blank)).toThrow(NO_FINGERPRINT)
    expect(() => db.prepare('UPDATE hmrc_relationships SET identity_confirmed_fp = NULL WHERE id = ?').run(added)).toThrow(NO_FINGERPRINT)
    db.prepare('UPDATE hmrc_relationships SET identity_confirmed_at = NULL, identity_confirmed_fp = NULL WHERE id = ?').run(added)
    expect(row(db, added)).toEqual({ at: null, fp: null, feeds: 0 })
  })

  it('puts a row on the pilot list only when it is confirmed for the number it holds', () => {
    const { db } = createTestDb()
    const client = addClient(db)
    const feed = db.prepare('UPDATE hmrc_relationships SET feeds_deadlines = ? WHERE id = ?')
    const id = addRelationship(db, client, { at: AT })
    feed.run(1, id)
    expect(row(db, id)).toEqual({ at: AT, fp: FP, feeds: 1 })

    // The number changes: the row stays listed, and can't be listed again until it is confirmed again.
    db.prepare('UPDATE hmrc_relationships SET identifier_fp = ?, state = ? WHERE id = ?').run(OTHER, 'ok', id)
    expect(row(db, id)).toEqual({ at: AT, fp: FP, feeds: 1 })
    feed.run(0, id)
    expect(() => feed.run(1, id)).toThrow(NOT_CONFIRMED)
    db.prepare('UPDATE hmrc_relationships SET identity_confirmed_at = ? WHERE id = ?').run(AT, id)
    feed.run(1, id)
    expect(row(db, id)).toEqual({ at: AT, fp: OTHER, feeds: 1 })

    // A new row is held to the same rule.
    expect(row(db, addRelationship(db, client, { service: 'MTD-IT', at: AT, feeds: 1 }))).toEqual({ at: AT, fp: FP, feeds: 1 })
    const insert = db.prepare(
      `INSERT INTO hmrc_relationships (environment, client_id, service, identifier_fp, state, state_since, identity_confirmed_at, identity_confirmed_fp, feeds_deadlines) VALUES ('production', ?, 'MTD-VAT', ?, 'ok', ?, ?, ?, 1)`
    )
    expect(() => insert.run(client, FP, AT, AT, OTHER)).toThrow(NOT_CONFIRMED)
    insert.run(client, FP, AT, AT, FP)
  })

  it('goes with its client', () => {
    const { db } = createTestDb()
    const client = addClient(db)
    addRelationship(db, client, { at: AT })
    db.prepare('DELETE FROM clients WHERE id = ?').run(client)
    expect(db.prepare('SELECT count(*) FROM hmrc_relationships').pluck().get()).toBe(0)
  })
})

/**
 * OD-9, GAP-SC-06: 0302_instant_shape gives every table of core, auth, licence
 * and backup (0001–0399) the triggers instantTriggers() writes, so a new
 * instant must be NULL or shaped 'YYYY-MM-DDTHH:MM:SS.mmmZ', and leaves the
 * rows already there alone.
 */
describe("the shape of new instants in core, auth, licence and backup", () => {
  const REFUSED = /must be a real instant, written YYYY-MM-DDTHH:MM:SS.mmmZ/
  const GOOD = "2026-10-20T15:36:18.992Z"
  const BAD = ["2026-10-20", "2026-10-20T15:36:18.992", "2026-10-20T15:36:18Z", "2026-13-01T00:00:00.000Z", "yesterday"]
  const upTo = (id: string): typeof MIGRATIONS => MIGRATIONS.filter((m) => compareMigrationIds(m.id, id) <= 0)
  const RANGE = upTo("0399_end")

  function instantColumns(db: Db, table: string): string[] {
    return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name).filter((n) => n.endsWith("_at"))
  }

  it("names every *_at column of every table the range makes, and gives each table both triggers", () => {
    const db = openMemoryDatabase()
    migrate(db, RANGE)
    const withInstants = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").pluck().all() as string[]).filter((t) => t !== "schema_migrations" && instantColumns(db, t).length > 0)
    expect(Object.keys(RANGE_0001_0399_INSTANTS).sort()).toEqual(withInstants)
    const triggers = db.prepare("SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'trigger' AND name GLOB '*_instant_*'").all() as Array<{ name: string; tbl_name: string; sql: string }>
    for (const table of withInstants) {
      const columns = instantColumns(db, table)
      expect(RANGE_0001_0399_INSTANTS[table], table).toEqual(columns)
      const own = triggers.filter((t) => t.tbl_name === table).sort((a, b) => a.name.localeCompare(b.name))
      expect(own.map((t) => t.name)).toEqual([`${table}_instant_insert`, `${table}_instant_update`])
      expect(own[1].sql).toContain(`BEFORE UPDATE OF ${columns.join(", ")} ON ${table}`)
    }
  })

  it("refuses a badly shaped instant on insert, in each domain of the range, and takes a good one or NULL", () => {
    const db = openMemoryDatabase()
    migrate(db, MIGRATIONS)
    const user = (at: string | null) => db.prepare("INSERT INTO users (username, name, role, locked_at) VALUES (?, 'Jo Bloggs', 'staff', ?)").run(`jo${Math.random().toString(36).slice(2, 8)}`, at)
    const totp = (userId: number, at: string) => db.prepare("INSERT INTO user_totp (user_id, secret_enc, confirmed_at, reference) VALUES (?, 'v1:abc', ?, ?)").run(userId, at, "r".repeat(32))
    const key = (n: number, at: string) => db.prepare("INSERT INTO licence_keys (key_id, serial, kind, firm, term, issued_on, starts_on, valid_until, entered_at) VALUES (?, ?, 'term', 'Firm', '1y', '2026-01-01', '2026-01-01', '2027-01-01', ?)").run(`0:${n}`, String(n), at)
    const sheet = (at: string) => db.prepare("INSERT INTO recovery_sheets (key_fingerprint, method, user_name, created_at) VALUES ('AB12-CD34', 'pdf', 'Jo Bloggs', ?)").run(at)
    for (const bad of BAD) {
      expect(() => user(bad), bad).toThrow(REFUSED)
      expect(() => key(1, bad), bad).toThrow(REFUSED)
      expect(() => sheet(bad), bad).toThrow(REFUSED)
    }
    const id = Number(user(GOOD).lastInsertRowid)
    user(null)
    for (const bad of BAD) expect(() => totp(id, bad), bad).toThrow(REFUSED)
    totp(id, GOOD)
    key(1, GOOD)
    sheet(GOOD)
    expect(db.prepare("SELECT count(*) FROM users").pluck().get()).toBe(2)
    expect(db.prepare("SELECT confirmed_at FROM user_totp").pluck().get()).toBe(GOOD)
    // The NOW default is itself the stored shape.
    db.prepare("INSERT INTO sign_in_events (username, outcome) VALUES ('jobloggs', 'wrong_password')").run()
    expect(db.prepare("SELECT count(*) FROM sign_in_events").pluck().get()).toBe(1)
  })

  it("refuses changing an instant to a badly shaped one", () => {
    const db = openMemoryDatabase()
    migrate(db, MIGRATIONS)
    db.prepare("INSERT INTO users (id, username, name, role) VALUES (1, 'jobloggs', 'Jo Bloggs', 'staff')").run()
    db.prepare("INSERT INTO sessions (id, user_id) VALUES (?, 1)").run("s".repeat(32))
    db.prepare("INSERT INTO licence_state (id, sealed) VALUES (1, '{}')").run()
    for (const bad of BAD) {
      expect(() => db.prepare("UPDATE sessions SET second_factor_at = ?").run(bad), bad).toThrow(REFUSED)
      expect(() => db.prepare("UPDATE users SET last_sign_in_at = ? WHERE id = 1").run(bad), bad).toThrow(REFUSED)
      expect(() => db.prepare("UPDATE licence_state SET updated_at = ?").run(bad), bad).toThrow(REFUSED)
    }
    db.prepare("UPDATE sessions SET second_factor_at = ?, ended_at = ?, end_reason = 'signed_out'").run(GOOD, GOOD)
    expect(db.prepare("SELECT second_factor_at FROM sessions").pluck().get()).toBe(GOOD)
  })

  it("leaves instants already written alone, and checks only the ones an update changes", () => {
    const db = openMemoryDatabase()
    migrate(db, upTo("0301_backups"))
    db.prepare("INSERT INTO users (id, username, name, role, created_at, locked_at) VALUES (1, 'jobloggs', 'Jo Bloggs', 'staff', '2026-10-20 15:36:18', '2026-10-20')").run()
    db.prepare("INSERT INTO backup_document_hashes (rel, size, mtime_ms, ctime_ms, sha256, created_at) VALUES ('a.pdf', 1, 0, 0, ?, 'last week')").run("0".repeat(64))
    const log = createMemoryLogger()
    migrate(db, MIGRATIONS, log)
    expect(log.lines.filter((l) => l.includes("Migration 0302_instant_shape:"))).toEqual([expect.stringMatching(/ WARN Migration 0302_instant_shape: 2 existing row\(s\) .* left as they are/)])
    expect(db.prepare("SELECT created_at, locked_at FROM users WHERE id = 1").get()).toEqual({ created_at: "2026-10-20 15:36:18", locked_at: "2026-10-20" })
    expect(db.prepare("SELECT created_at FROM backup_document_hashes").pluck().get()).toBe("last week")

    // A change to other columns, or to another instant, leaves the old values alone.
    db.prepare("UPDATE users SET name = 'Jo Bloggs-Smith', updated_at = ? WHERE id = 1").run(GOOD)
    db.prepare("UPDATE users SET locked_at = locked_at WHERE id = 1").run()
    expect(db.prepare("SELECT name, locked_at FROM users WHERE id = 1").get()).toEqual({ name: "Jo Bloggs-Smith", locked_at: "2026-10-20" })
    // Changing one to another bad shape is refused; to a good one or NULL, taken.
    expect(() => db.prepare("UPDATE users SET locked_at = '2026-10-21' WHERE id = 1").run()).toThrow(REFUSED)
    db.prepare("UPDATE users SET locked_at = NULL WHERE id = 1").run()
    expect(db.prepare("SELECT locked_at FROM users WHERE id = 1").pluck().get()).toBeNull()

    const fresh = createMemoryLogger()
    migrate(openMemoryDatabase(), MIGRATIONS, fresh)
    expect(fresh.lines.filter((l) => l.includes("Migration 0302_instant_shape:"))).toEqual([expect.stringMatching(/ INFO Migration 0302_instant_shape: 0 existing row\(s\)/)])
  })
})

/**
 * docs/07_Onboarding_Corrections.md §7.1 (P5.1, import migration 1003): a row
 * the import held back keeps its value sealed only while it is held, is
 * resolved with a time, is held once per source row and goes with its client.
 */
describe('a row the import held back', () => {
  const SEALED = 'v1:sealed-value'
  const RESOLVED = '2026-11-23T10:00:00.000Z'
  const insert = (db: Db, values: { key?: string; kind?: string; status?: string; payload?: string | null; resolvedAt?: string | null; clientId?: number | null } = {}): number =>
    Number(
      db
        .prepare(
          `INSERT INTO import_held_rows (source_system, external_key, kind, source_sheet, source_row, source_id, payload_enc, status, expires_on, client_id, resolved_at)
           VALUES ('master_workbook', ?, ?, 'Email_Directory', 212, 'EM-0457', ?, ?, '2027-02-21', ?, ?)`
        )
        .run(values.key ?? 'email:EM-0457', values.kind ?? 'email', values.payload === undefined ? SEALED : values.payload, values.status ?? 'held', values.clientId ?? null, values.resolvedAt ?? null).lastInsertRowid
    )

  it('takes each kind and state its CHECKs allow, and refuses any other', () => {
    const { db } = createTestDb()
    insert(db, { key: 'email:EM-1', kind: 'email' })
    insert(db, { key: 'login:CR-1', kind: 'login' })
    for (const status of ['attributed', 'discarded', 'expired']) insert(db, { key: `email:${status}`, status, payload: null, resolvedAt: RESOLVED })
    expect(() => insert(db, { key: 'phone:1', kind: 'phone' })).toThrow(/CHECK/)
    expect(() => insert(db, { key: 'email:EM-2', status: 'pending' })).toThrow(/CHECK/)
    expect(() => insert(db, { key: 'email:EM-3', payload: 'plain@example.test' })).toThrow(/CHECK/)
    expect(() => db.prepare("INSERT INTO import_held_rows (source_system, external_key, kind, source_sheet, source_row, source_id, payload_enc, expires_on) VALUES ('master_workbook', 'email:EM-4', 'email', 'Email_Directory', 1, 'EM-4', ?, '2027-02-30')").run(SEALED)).toThrow(/CHECK/)
    expect(db.prepare('SELECT count(*) FROM import_held_rows').pluck().get()).toBe(5)
  })

  it('keeps the sealed value and no resolution time exactly while the row is held', () => {
    const { db } = createTestDb()
    expect(() => insert(db, { key: 'email:a', payload: null })).toThrow(/CHECK/)
    expect(() => insert(db, { key: 'email:b', status: 'attributed', payload: SEALED, resolvedAt: RESOLVED })).toThrow(/CHECK/)
    expect(() => insert(db, { key: 'email:c', resolvedAt: RESOLVED })).toThrow(/CHECK/)
    expect(() => insert(db, { key: 'email:d', status: 'discarded', payload: null, resolvedAt: null })).toThrow(/CHECK/)
    // Resolving a held row takes the value away and records the time in one change; either alone is refused.
    const id = insert(db, { key: 'email:e' })
    expect(() => db.prepare("UPDATE import_held_rows SET status = 'discarded' WHERE id = ?").run(id)).toThrow(/CHECK/)
    expect(() => db.prepare("UPDATE import_held_rows SET status = 'discarded', payload_enc = NULL WHERE id = ?").run(id)).toThrow(/CHECK/)
    expect(() => db.prepare("UPDATE import_held_rows SET status = 'discarded', resolved_at = ? WHERE id = ?").run(RESOLVED, id)).toThrow(/CHECK/)
    db.prepare("UPDATE import_held_rows SET status = 'discarded', payload_enc = NULL, resolved_at = ? WHERE id = ?").run(RESOLVED, id)
    expect(db.prepare('SELECT status, payload_enc, resolved_at FROM import_held_rows WHERE id = ?').get(id)).toEqual({ status: 'discarded', payload_enc: null, resolved_at: RESOLVED })
  })

  it('holds a source row once', () => {
    const { db } = createTestDb()
    insert(db, { key: 'email:EM-0457' })
    expect(() => insert(db, { key: 'email:EM-0457' })).toThrow(/UNIQUE/)
    expect(() => insert(db, { key: 'email:EM-0457', status: 'expired', payload: null, resolvedAt: RESOLVED })).toThrow(/UNIQUE/)
    insert(db, { key: 'login:EM-0457', kind: 'login' })
    expect(db.prepare('SELECT count(*) FROM import_held_rows').pluck().get()).toBe(2)
  })

  it('goes with its client, and leaves other clients’ rows and unattributed ones alone', () => {
    const { db } = createTestDb()
    const gone = addClient(db, { name: 'Alder Ltd' })
    const kept = addClient(db, { name: 'Birch Ltd' })
    insert(db, { key: 'email:1', status: 'attributed', payload: null, resolvedAt: RESOLVED, clientId: gone })
    insert(db, { key: 'email:2', status: 'attributed', payload: null, resolvedAt: RESOLVED, clientId: kept })
    insert(db, { key: 'email:3' })
    db.prepare('DELETE FROM clients WHERE id = ?').run(gone)
    expect(db.prepare('SELECT external_key FROM import_held_rows ORDER BY external_key').pluck().all()).toEqual(['email:2', 'email:3'])
  })
})
